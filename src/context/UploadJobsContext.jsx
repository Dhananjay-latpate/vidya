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

const normalizeStoredJobs = (jobs) =>
  jobs.map((job) => {
    if (job.phase !== "uploading") return job;
    if (job.lectureId) {
      return {
        ...job,
        phase: "processing",
        message: "Checking upload status after refresh…",
      };
    }
    return {
      ...job,
      phase: "failed",
      message: "Upload was interrupted — select the video again",
    };
  });

const loadJobs = () => {
  try {
    let raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const legacy = sessionStorage.getItem(STORAGE_KEY);
      if (legacy) {
        localStorage.setItem(STORAGE_KEY, legacy);
        sessionStorage.removeItem(STORAGE_KEY);
        raw = legacy;
      }
    }
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    const list = Array.isArray(parsed) ? parsed : [];
    return normalizeStoredJobs(list);
  } catch {
    return [];
  }
};

const saveJobs = (jobs) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(jobs));
};

const UploadJobsContext = createContext(null);

const uploadFileToR2 = async (file, init, onProgress, signal) => {
  const {
    partSize,
    partCount,
    parts: legacyParts,
    presignBatchSize = 32,
    uploadConcurrency = 4,
    uploadId,
    objectKey,
    lectureId,
    courseId,
  } = init;

  const presignAndUploadPart = async (partNumber, url) => {
    const start = (partNumber - 1) * partSize;
    const end = Math.min(start + partSize, file.size);
    const blob = file.slice(start, end);
    const response = await fetch(url, { method: "PUT", body: blob, signal });
    if (!response.ok) {
      throw new Error(
        `Cloud part ${partNumber} failed (${response.status}). Check R2 CORS in docs.`,
      );
    }
    return blob.size;
  };

  let uploaded = 0;
  const report = (delta) => {
    uploaded += delta;
    onProgress(Math.round((uploaded / file.size) * 100));
  };

  if (Array.isArray(legacyParts) && legacyParts.length > 0) {
    for (const { partNumber, url } of legacyParts) {
      const delta = await presignAndUploadPart(partNumber, url);
      report(delta);
    }
  } else {
    const batchSize = Math.max(1, presignBatchSize);
    const concurrency = Math.max(1, uploadConcurrency);
    const partNumbers = Array.from({ length: partCount }, (_, i) => i + 1);
    const urlByPart = new Map();

    for (let offset = 0; offset < partNumbers.length; offset += batchSize) {
      const batch = partNumbers.slice(offset, offset + batchSize);
      const { data } = await axios.post(
        `/api/studio/courses/${courseId}/lectures/upload/parts`,
        { lectureId, uploadId, objectKey, partNumbers: batch },
        { withCredentials: true, signal },
      );
      for (const row of data.parts || []) {
        urlByPart.set(row.partNumber, row.url);
      }
    }

    let nextIndex = 0;
    const worker = async () => {
      while (nextIndex < partNumbers.length) {
        const partNumber = partNumbers[nextIndex];
        nextIndex += 1;
        const url = urlByPart.get(partNumber);
        if (!url) {
          throw new Error(`Missing presigned URL for part ${partNumber}`);
        }
        const delta = await presignAndUploadPart(partNumber, url);
        report(delta);
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, partCount) }, () => worker()),
    );
  }

  const { data } = await axios.post(
    `/api/studio/courses/${courseId}/lectures/upload/complete`,
    {
      lectureId,
      uploadId,
      objectKey,
      expectedPartCount: partCount || legacyParts?.length,
    },
    { withCredentials: true, signal },
  );
  return data;
};

const mediaStatusLabel = (status) => {
  switch (status) {
    case "uploading":
      return "Registering cloud upload";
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
  const abortControllers = useRef(new Map());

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

      const abortController = new AbortController();
      abortControllers.current.set(jobId, abortController);
      const { signal } = abortController;

      try {
        const initBody = {
          title: title || "Lecture",
          originalFilename: file.name,
          sectionId,
          fileSize: file.size,
          contentType: file.type || "video/mp4",
        };

        const { data: initData } = await axios.post(
          `/api/studio/courses/${courseId}/lectures/upload/init`,
          initBody,
          { withCredentials: true },
        );

        let data;
        if (initData?.mode === "r2-multipart") {
          updateJob(jobId, {
            message: "Uploading to Cloudflare R2…",
            lectureId: initData.lectureId,
            uploadId: initData.uploadId,
            objectKey: initData.objectKey,
          });
          data = await uploadFileToR2(
            file,
            { ...initData, courseId },
            (percent) =>
              updateJob(jobId, {
                uploadPercent: percent,
                message: `Uploading to cloud… ${percent}%`,
              }),
            signal,
          );
        } else {
          const form = new FormData();
          form.append("file", file);
          form.append("title", title || "Lecture");
          form.append("originalFilename", file.name);
          if (sectionId) form.append("sectionId", sectionId);

          const legacy = await axios.post(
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
                  message: `Uploading to server… ${percent}%`,
                });
              },
            },
          );
          data = legacy.data;
        }

        updateJob(jobId, {
          phase: "processing",
          uploadPercent: 100,
          lectureId: data.lectureId || initData?.lectureId || null,
          mediaStatus: data.mediaStatus || "pending",
          message: data.processing || mediaStatusLabel(data.mediaStatus),
        });

        return data;
      } catch (error) {
        if (error?.name === "AbortError") {
          updateJob(jobId, {
            phase: "failed",
            message: "Upload cancelled",
          });
          return null;
        }
        updateJob(jobId, {
          phase: "failed",
          message:
            error.response?.data?.message || "Upload failed. Try again.",
        });
        throw error;
      } finally {
        abortControllers.current.delete(jobId);
      }
    },
    [persist, updateJob],
  );

  const cancelJob = useCallback(
    async (jobId) => {
      const controller = abortControllers.current.get(jobId);
      if (controller) {
        controller.abort();
        abortControllers.current.delete(jobId);
      }

      const job = jobs.find((item) => item.id === jobId);
      if (job?.lectureId) {
        try {
          await axios.post(
            `/api/studio/lectures/${job.lectureId}/cancel-upload`,
            {
              uploadId: job.uploadId,
              objectKey: job.objectKey,
            },
            { withCredentials: true },
          );
        } catch (error) {
          console.error(error);
        }
      }

      persist((prev) => prev.filter((item) => item.id !== jobId));
    },
    [jobs, persist],
  );

  const pollProcessing = useCallback(async () => {
    const active = jobs.filter((job) => {
      if (!job.lectureId) return false;
      if (job.phase === "uploading") return true;
      if (job.phase !== "processing") return false;
      return job.mediaStatus !== "ready" && job.mediaStatus !== "failed";
    });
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
          } else if (mediaStatus === "uploading") {
            updateJob(job.id, {
              phase: "uploading",
              mediaStatus,
              message: "Cloud upload still in progress on another device",
            });
          } else if (mediaStatus === "failed") {
            updateJob(job.id, {
              phase: "failed",
              mediaStatus,
              message: data.processingError || "Processing failed",
            });
          } else {
            updateJob(job.id, {
              phase: "processing",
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
    () => ({ jobs, startUpload, clearFinished, cancelJob }),
    [jobs, startUpload, clearFinished, cancelJob],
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