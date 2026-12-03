import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import axios from "../api/axiosInstance";

const STORAGE_KEY = "vidya-upload-jobs";

const loadJobs = () => {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const saveJobs = (jobs) => {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify(jobs));
};

const UploadJobsContext = createContext(null);

const mediaStatusLabel = (status) => {
  switch (status) {
    case "pending":
      return "Queued for cloud processing";
    case "processing":
      return "Encoding for mobile streaming";
    case "ready":
      return "Ready for students";
    case "failed":
      return "Processing failed";
    default:
      return "Preparing";
  }
};

export const UploadJobsProvider = ({ children }) => {
  const [jobs, setJobs] = useState(loadJobs);
  const pollRef = useRef(null);

  const persist = useCallback((updater) => {
    setJobs((prev) => {
      const next = typeof updater === "function" ? updater(prev) : updater;
      saveJobs(next);
      return next;
    });
  }, []);

  const updateJob = useCallback(
    (jobId, patch) => {
      persist((prev) =>
        prev.map((job) => (job.id === jobId ? { ...job, ...patch } : job)),
      );
    },
    [persist],
  );

  const startUpload = useCallback(
    async ({ courseId, file, title, sectionId }) => {
      const jobId = crypto.randomUUID();
      const job = {
        id: jobId,
        courseId,
        fileName: file.name,
        title: title || file.name,
        phase: "uploading",
        uploadPercent: 0,
        mediaStatus: null,
        lectureId: null,
        message: "Uploading to server…",
        updatedAt: Date.now(),
      };
      persist((prev) => [job, ...prev]);

      const form = new FormData();
      form.append("file", file);
      form.append("title", title || "Lecture");
      form.append("originalFilename", file.name);
      if (sectionId) form.append("sectionId", sectionId);

      try {
        const { data } = await axios.post(
          `/api/studio/courses/${courseId}/lectures`,
          form,
          {
            withCredentials: true,
            headers: { "Content-Type": "multipart/form-data" },
            onUploadProgress: (event) => {
              if (!event.total) return;
              const percent = Math.round((event.loaded / event.total) * 100);
              updateJob(jobId, {
                uploadPercent: percent,
                message: `Uploading… ${percent}%`,
              });
            },
          },
        );

        updateJob(jobId, {
          phase: "processing",
          uploadPercent: 100,
          lectureId: data.lectureId || null,
          mediaStatus: data.mediaStatus || "pending",
          message: data.processing || mediaStatusLabel(data.mediaStatus),
        });

        return data;
      } catch (error) {
        updateJob(jobId, {
          phase: "failed",
          message:
            error.response?.data?.message || "Upload failed. Try again.",
        });
        throw error;
      }
    },
    [persist, updateJob],
  );

  const pollProcessing = useCallback(async () => {
    const active = jobs.filter(
      (job) =>
        job.phase === "processing" &&
        job.lectureId &&
        job.mediaStatus !== "ready" &&
        job.mediaStatus !== "failed",
    );
    if (!active.length) return;

    await Promise.all(
      active.map(async (job) => {
        try {
          const { data } = await axios.get(
            `/api/studio/lectures/${job.lectureId}/status`,
            { withCredentials: true },
          );
          const mediaStatus = data.mediaStatus;
          if (mediaStatus === "ready") {
            updateJob(job.id, {
              phase: "ready",
              mediaStatus,
              message: "Ready for students",
            });
          } else if (mediaStatus === "failed") {
            updateJob(job.id, {
              phase: "failed",
              mediaStatus,
              message: data.processingError || "Processing failed",
            });
          } else {
            updateJob(job.id, {
              mediaStatus,
              message: mediaStatusLabel(mediaStatus),
            });
          }
        } catch (error) {
          console.error(error);
        }
      }),
    );
  }, [jobs, updateJob]);

  useEffect(() => {
    pollRef.current = setInterval(pollProcessing, 5000);
    pollProcessing();
    return () => clearInterval(pollRef.current);
  }, [pollProcessing]);

  const clearFinished = useCallback(() => {
    persist((prev) =>
      prev.filter((job) => job.phase === "uploading" || job.phase === "processing"),
    );
  }, [persist]);

  const value = useMemo(
    () => ({ jobs, startUpload, clearFinished }),
    [jobs, startUpload, clearFinished],
  );

  return (
    <UploadJobsContext.Provider value={value}>
      {children}
    </UploadJobsContext.Provider>
  );
};

export const useUploadJobs = () => {
  const ctx = useContext(UploadJobsContext);
  if (!ctx) {
    throw new Error("useUploadJobs must be used within UploadJobsProvider");
  }
  return ctx;
};