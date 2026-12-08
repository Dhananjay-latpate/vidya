import { useEffect, useRef, useState } from "react";
import { motion } from "framer-motion";
import axios from "../../api/axiosInstance";
import Toast from "../Toast/Toast";
import { useUploadJobs } from "../../context/UploadJobsContext";

const roleLabel = (role) => {
  if (role === "admin") return "Admin";
  if (role === "teacher") return "Teacher";
  return "Student";
};

const copyText = async (value) => {
  if (!value) return false;
  try {
    await navigator.clipboard.writeText(value);
    return true;
  } catch {
    return false;
  }
};

const mediaBadgeClass = (status) => {
  switch (status) {
    case "ready":
      return "teaching-badge teaching-badge--ready";
    case "processing":
      return "teaching-badge teaching-badge--processing";
    case "pending":
      return "teaching-badge teaching-badge--pending";
    case "uploading":
      return "teaching-badge teaching-badge--uploading";
    case "live":
      return "teaching-badge teaching-badge--live";
    case "failed":
      return "teaching-badge teaching-badge--failed";
    default:
      return "teaching-badge";
  }
};

const mediaBadgeLabel = (status, lecture) => {
  switch (status) {
    case "ready":
      return "Ready";
    case "processing":
      return lecture?.storageProvider === "stream" ||
        lecture?.qualityMetadata?.liveSessionId ||
        lecture?.qualityMetadata?.streamVideoId
        ? "Saving"
        : "Encoding";
    case "pending":
      return lecture?.qualityMetadata?.archive ? "Archiving" : "Queued";
    case "uploading":
      return "Uploading";
    case "live":
      return "Live";
    case "failed":
      return "Failed";
    default:
      return status || "Local";
  }
};

const isLocalDiskLecture = (lecture) =>
  lecture?.storageProvider !== "stream" &&
  !lecture?.hlsManifestKey &&
  lecture?.mediaStatus !== "uploading" &&
  lecture?.mediaStatus !== "pending" &&
  lecture?.mediaStatus !== "processing" &&
  lecture?.mediaStatus !== "live";

const storageBadgeLabel = (lecture) => {
  if (lecture?.storageProvider === "stream") {
    if (lecture.mediaStatus === "live") return "Stream Live";
    if (lecture.mediaStatus === "processing") return "Stream";
    if (lecture.qualityMetadata?.archive?.status === "queued") {
      return "Stream → R2";
    }
    return "Stream";
  }
  if (lecture?.hlsManifestKey) return "Cloud HLS";
  if (isLocalDiskLecture(lecture)) return "Local disk";
  return null;
};

const formatLectureDuration = (seconds) => {
  const value = Number(seconds) || 0;
  if (value <= 0) return null;
  if (value < 60) return `${Math.round(value)}s`;
  return `${(value / 60).toFixed(1)}min`;
};

const canRetryMedia = (status) =>
  status === "failed" || status === "pending";

const countLocalDiskLectures = (course) =>
  course.sections?.reduce(
    (sum, section) =>
      sum +
      (section.lectures || []).filter((lecture) => isLocalDiskLecture(lecture))
        .length,
    0,
  ) || 0;

const CourseStudio = ({ mode = "teaching" } = {}) => {
  const liveFocus = mode === "live";
  const [courses, setCourses] = useState([]);
  const [mediaRoot, setMediaRoot] = useState("");
  const [courseTitle, setCourseTitle] = useState("");
  const [sectionTitle, setSectionTitle] = useState("Introduction");
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState("");
  const [toastType, setToastType] = useState("success");
  const { startUpload, jobs } = useUploadJobs();
  const activeUploads = jobs.filter((job) => job.phase === "uploading");
  const [lectureTitle, setLectureTitle] = useState("Lecture");
  const [sectionSelections, setSectionSelections] = useState({});
  const [loading, setLoading] = useState(true);
  const [liveLectureEnabled, setLiveLectureEnabled] = useState(false);
  const [streamDevMock, setStreamDevMock] = useState(false);
  const [streamProbeMessage, setStreamProbeMessage] = useState("");
  const [liveBusyCourseId, setLiveBusyCourseId] = useState(null);
  const [broadcastInfo, setBroadcastInfo] = useState(null);
  const [activeLiveSessions, setActiveLiveSessions] = useState([]);
  const broadcastPanelRef = useRef(null);

  const refreshActiveLiveSessions = async () => {
    try {
      const { data } = await axios.get("/api/studio/live-sessions/active", {
        withCredentials: true,
      });
      setActiveLiveSessions(data.sessions || []);
    } catch (error) {
      console.error(error);
      setActiveLiveSessions([]);
    }
  };

  const refreshCourses = async () => {
    setLoading(true);
    try {
      const [{ data }, status] = await Promise.all([
        axios.get("/api/studio/courses", { withCredentials: true }),
        axios
          .get("/api/studio/stream-status", { withCredentials: true })
          .catch(() => null),
      ]);
      setCourses(data.courses || []);
      setMediaRoot(data.mediaRoot || "");
      setLiveLectureEnabled(Boolean(data.features?.liveLecture));
      setStreamDevMock(Boolean(data.features?.streamDevMock));
      if (status?.data?.probe?.message) {
        setStreamProbeMessage(status.data.probe.message);
      }
      await refreshActiveLiveSessions();
    } catch (error) {
      console.error(error);
      setToastType("error");
      setToastMessage("Could not load courses");
      setShowToast(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refreshCourses();
  }, []);

  useEffect(() => {
    const jobsBusy = jobs.some(
      (job) => job.phase === "uploading" || job.phase === "processing",
    );
    const catalogBusy = courses.some((course) =>
      course.sections?.some((section) =>
        section.lectures?.some((lecture) =>
          ["uploading", "pending", "processing", "failed", "live"].includes(
            lecture.mediaStatus,
          ),
        ),
      ),
    );
    if (!jobsBusy && !catalogBusy) return undefined;
    const timer = setInterval(() => {
      refreshCourses();
    }, 12000);
    return () => clearInterval(timer);
  }, [jobs, courses]);

  const migrateLecture = async (lectureId, name) => {
    try {
      await axios.post(
        `/api/studio/lectures/${lectureId}/migrate`,
        {},
        { withCredentials: true },
      );
      setToastType("success");
      setToastMessage(
        `Migrating “${name || "lecture"}” to cloud — worker will encode HLS`,
      );
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Could not start migration",
      );
      setShowToast(true);
    }
  };

  const migrateCourseLegacy = async (courseId, courseName) => {
    try {
      const { data } = await axios.post(
        `/api/studio/courses/${courseId}/migrate`,
        { limit: 10 },
        { withCredentials: true },
      );
      setToastType(data.queued > 0 ? "success" : "error");
      setToastMessage(
        data.message ||
          `Queued ${data.queued} lecture(s) in ${courseName || "course"}`,
      );
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Batch migration failed",
      );
      setShowToast(true);
    }
  };

  const retryProcessing = async (lectureId, name) => {
    try {
      await axios.patch(
        `/api/studio/lectures/${lectureId}`,
        { mediaStatus: "pending" },
        { withCredentials: true },
      );
      setToastType("success");
      setToastMessage(
        `Re-queued encoding for “${name || "lecture"}” — watch Upload progress`,
      );
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Could not retry processing",
      );
      setShowToast(true);
    }
  };

  const deleteLecture = async (lectureId, name) => {
    const label = name || "this lecture";
    if (
      !window.confirm(
        `Delete “${label}”? Students will lose access to this video.`,
      )
    ) {
      return;
    }
    try {
      await axios.delete(`/api/studio/lectures/${lectureId}`, {
        withCredentials: true,
      });
      setToastType("success");
      setToastMessage(`Deleted “${label}”`);
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Could not delete lecture",
      );
      setShowToast(true);
    }
  };

  const deleteCourse = async (courseId, name) => {
    const label = name || "this course";
    if (
      !window.confirm(
        `Delete course “${label}” and all its lectures? This cannot be undone.`,
      )
    ) {
      return;
    }
    try {
      await axios.delete(`/api/studio/courses/${courseId}`, {
        withCredentials: true,
      });
      setToastType("success");
      setToastMessage(`Deleted course “${label}”`);
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Could not delete course",
      );
      setShowToast(true);
    }
  };

  const createCourse = async () => {
    if (!courseTitle.trim()) {
      setToastType("error");
      setToastMessage("Course title is required");
      setShowToast(true);
      return;
    }
    try {
      await axios.post(
        "/api/studio/courses",
        {
          title: courseTitle.trim(),
          sectionTitle: sectionTitle.trim() || "Introduction",
        },
        { withCredentials: true },
      );
      setCourseTitle("");
      setToastType("success");
      setToastMessage("Course created — upload lectures below");
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Failed to create course",
      );
      setShowToast(true);
    }
  };

  const addSection = async (courseId) => {
    const title = window.prompt("Section title", "New section");
    if (!title?.trim()) return;
    try {
      await axios.post(
        `/api/studio/courses/${courseId}/sections`,
        { title: title.trim() },
        { withCredentials: true },
      );
      setToastType("success");
      setToastMessage("Section added");
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(error.response?.data?.message || "Failed to add section");
      setShowToast(true);
    }
  };

  const uploadLecture = (courseId, file) => {
    if (!file) return;
    const sectionId = sectionSelections[courseId];
    setToastType("success");
    setToastMessage(
      "Upload started — watch progress at the bottom. You can leave Teaching or pick another video.",
    );
    setShowToast(true);
    startUpload({
      courseId,
      file,
      title: lectureTitle.trim() || "Lecture",
      sectionId,
    })
      .then(() => refreshCourses())
      .catch(() => {
        setToastType("error");
        setToastMessage("Upload failed — see progress panel for details");
        setShowToast(true);
      });
  };

  const startLiveLecture = async (courseId) => {
    const course = courses.find((row) => row.id === courseId);
    const sectionId =
      sectionSelections[courseId] || course?.sections?.[0]?.id;
    if (!sectionId) {
      setToastType("error");
      setToastMessage("Add at least one section before going live");
      setShowToast(true);
      return;
    }
    if (!lectureTitle.trim()) {
      setToastType("error");
      setToastMessage("Lecture title is required");
      setShowToast(true);
      return;
    }

    setLiveBusyCourseId(courseId);
    try {
      const { data } = await axios.post(
        `/api/studio/courses/${courseId}/live-sessions`,
        {
          sectionId,
          title: lectureTitle.trim(),
        },
        { withCredentials: true },
      );
      setBroadcastInfo(data);
      setToastType("success");
      setToastMessage(
        data.message ||
          "Live lecture slot created in this course with your title",
      );
      setShowToast(true);
      await refreshCourses();
      requestAnimationFrame(() => {
        broadcastPanelRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      });
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Could not start live lecture",
      );
      setShowToast(true);
    } finally {
      setLiveBusyCourseId(null);
    }
  };

  const endBroadcastSession = async () => {
    if (!broadcastInfo?.liveSessionId) return;
    try {
      const { data } = await axios.post(
        `/api/studio/live-sessions/${broadcastInfo.liveSessionId}/end`,
        {},
        { withCredentials: true },
      );
      setBroadcastInfo(null);
      setToastType("success");
      setToastMessage(
        data.message || "Recording saved into this course lecture",
      );
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Could not end live session",
      );
      setShowToast(true);
    }
  };

  const cancelBroadcastSession = async () => {
    if (!broadcastInfo?.liveSessionId) return;
    try {
      const { data } = await axios.post(
        `/api/studio/live-sessions/${broadcastInfo.liveSessionId}/cancel`,
        {},
        { withCredentials: true },
      );
      setBroadcastInfo(null);
      setToastType("success");
      setToastMessage(data.message || "Live session cancelled");
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Could not cancel live session",
      );
      setShowToast(true);
    }
  };

  return (
    <div className="settings-content">
      {showToast && (
        <Toast
          key={`${toastType}:${toastMessage}`}
          message={toastMessage}
          type={toastType}
          duration={3000}
          onClose={() => setShowToast(false)}
        />
      )}

      {activeLiveSessions.length > 0 ? (
        <div className="teaching-broadcast-panel teaching-panel-card">
          <div className="teaching-broadcast-panel-title">Active live sessions</div>
          <ul className="live-session-list">
            {activeLiveSessions.map((session) => (
              <li key={session.id} className="live-session-item">
                <div>
                  <div className="live-session-title">{session.title}</div>
                  <div className="live-session-meta">
                    {session.courseTitle || "Course"} · {session.status}
                    {session.mediaStatus ? ` · ${session.mediaStatus}` : ""}
                  </div>
                </div>
                <div className="teaching-broadcast-actions">
                  {session.mock ? (
                    <button
                      type="button"
                      className="teaching-live-btn"
                      onClick={async () => {
                        try {
                          await axios.post(
                            `/api/studio/live-sessions/${session.id}/simulate-live`,
                            {},
                            { withCredentials: true },
                          );
                          setToastType("success");
                          setToastMessage("Mock broadcast marked live");
                          setShowToast(true);
                          await refreshCourses();
                        } catch (error) {
                          setToastType("error");
                          setToastMessage(
                            error.response?.data?.message ||
                              "Simulate live failed",
                          );
                          setShowToast(true);
                        }
                      }}
                    >
                      Simulate
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="teaching-retry-btn"
                    onClick={async () => {
                      try {
                        const { data } = await axios.post(
                          `/api/studio/live-sessions/${session.id}/end`,
                          {},
                          { withCredentials: true },
                        );
                        setToastType("success");
                        setToastMessage(
                          data.message || "Recording saved into this course",
                        );
                        setShowToast(true);
                        if (broadcastInfo?.liveSessionId === session.id) {
                          setBroadcastInfo(null);
                        }
                        await refreshCourses();
                      } catch (error) {
                        setToastType("error");
                        setToastMessage(
                          error.response?.data?.message ||
                            "Could not end live session",
                        );
                        setShowToast(true);
                      }
                    }}
                  >
                    End / save
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {broadcastInfo ? (
        <div
          ref={broadcastPanelRef}
          className="teaching-broadcast-panel teaching-panel-card"
          role="dialog"
          aria-label="Live broadcast"
        >
          <div className="teaching-broadcast-panel-title">
            Live lecture — {broadcastInfo.title}
          </div>
          <p className="teaching-hint teaching-hint--compact">
            {broadcastInfo.message}
          </p>
          {broadcastInfo.rtmpsUrl ? (
            <div className="teaching-broadcast-creds">
              <label>
                OBS Server
                <div className="teaching-broadcast-cred-row">
                  <input
                    className="input"
                    readOnly
                    value={broadcastInfo.rtmpsUrl}
                  />
                  <button
                    type="button"
                    className="teaching-retry-btn"
                    onClick={async () => {
                      const ok = await copyText(broadcastInfo.rtmpsUrl);
                      setToastType(ok ? "success" : "error");
                      setToastMessage(
                        ok ? "OBS server copied" : "Could not copy",
                      );
                      setShowToast(true);
                    }}
                  >
                    Copy
                  </button>
                </div>
              </label>
              <label>
                OBS Stream key
                <div className="teaching-broadcast-cred-row">
                  <input
                    className="input"
                    readOnly
                    value={broadcastInfo.rtmpsStreamKey || ""}
                  />
                  <button
                    type="button"
                    className="teaching-retry-btn"
                    onClick={async () => {
                      const ok = await copyText(broadcastInfo.rtmpsStreamKey);
                      setToastType(ok ? "success" : "error");
                      setToastMessage(
                        ok ? "Stream key copied" : "Could not copy",
                      );
                      setShowToast(true);
                    }}
                  >
                    Copy
                  </button>
                </div>
              </label>
              {broadcastInfo.mock ? (
                <p className="teaching-hint teaching-hint--compact">
                  DEV MOCK mode — click Simulate live, then End / save lecture to
                  finalize the recording into this course.
                </p>
              ) : (
                <p className="teaching-hint teaching-hint--compact">
                  In OBS: Settings → Stream → Service Custom → paste Server +
                  Stream key → Start Streaming.
                </p>
              )}
            </div>
          ) : null}
          <div className="teaching-broadcast-actions">
            {broadcastInfo.mock ? (
              <motion.button
                type="button"
                className="teaching-live-btn"
                whileTap={{ scale: 0.97 }}
                onClick={async () => {
                  try {
                    await axios.post(
                      `/api/studio/live-sessions/${broadcastInfo.liveSessionId}/simulate-live`,
                      {},
                      { withCredentials: true },
                    );
                    setToastType("success");
                    setToastMessage("Mock broadcast marked live");
                    setShowToast(true);
                    await refreshCourses();
                  } catch (error) {
                    setToastType("error");
                    setToastMessage(
                      error.response?.data?.message || "Simulate live failed",
                    );
                    setShowToast(true);
                  }
                }}
              >
                Simulate live
              </motion.button>
            ) : null}
            <motion.button
              type="button"
              className="teaching-retry-btn"
              whileTap={{ scale: 0.97 }}
              onClick={endBroadcastSession}
            >
              End / save lecture
            </motion.button>
            <motion.button
              type="button"
              className="teaching-retry-btn"
              whileTap={{ scale: 0.97 }}
              onClick={cancelBroadcastSession}
            >
              Cancel slot
            </motion.button>
            <motion.button
              type="button"
              className="teaching-retry-btn"
              whileTap={{ scale: 0.97 }}
              onClick={() => setBroadcastInfo(null)}
            >
              Close
            </motion.button>
          </div>
        </div>
      ) : null}

      <h2 className="settings-title">{liveFocus ? "Go live" : "Teaching"}</h2>
      <p className="teaching-hint teaching-hint--compact">
        {liveFocus
          ? "Pick a course, section, and lecture title, then Go live. The recording lands in that same course/section/title."
          : `Create a course, then expand it below to upload lectures${
              liveLectureEnabled ? " or go live" : ""
            }. Upload and encoding progress appears in the panel at the bottom of the app.`}
        {!liveFocus && liveLectureEnabled
          ? " Go live uses the same section and title fields as upload."
          : ""}
        {liveLectureEnabled && streamDevMock
          ? " Preview is using Stream mock mode (Simulate live) until Cloudflare Stream is connected."
          : ""}
        {streamProbeMessage ? ` ${streamProbeMessage}.` : ""}
      </p>

      <div className="teaching-create-card teaching-panel-card">
        <label htmlFor="course-title">New course title</label>
        <input
          id="course-title"
          className="input"
          value={courseTitle}
          onChange={(e) => setCourseTitle(e.target.value)}
          placeholder="e.g. Master Python"
        />
        <label htmlFor="section-title">First section name</label>
        <input
          id="section-title"
          className="input"
          value={sectionTitle}
          onChange={(e) => setSectionTitle(e.target.value)}
          placeholder="e.g. Introduction"
        />
        <motion.button
          type="button"
          className="teaching-primary-btn"
          whileTap={{ scale: 0.97 }}
          onClick={createCourse}
        >
          Create course
        </motion.button>
      </div>

      <h3 className="teaching-subtitle">Your courses</h3>
      {loading ? (
        <div className="teaching-hint">Loading…</div>
      ) : courses.length === 0 ? (
        <div className="teaching-hint">No courses yet — create one above.</div>
      ) : (
        <ul className="teaching-course-list">
          {courses.map((course, index) => (
            <li key={course.id} className="teaching-course-item">
              <details
                className="teaching-course-details"
                open={liveFocus && index === 0 ? true : undefined}
              >
                <summary className="teaching-course-summary">
                  {course.cleanedName || course.originalName}
                </summary>
                <div className="teaching-course-body">
                  <motion.button
                    type="button"
                    className="teaching-primary-btn"
                    style={{ background: "var(--academy-text)" }}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => addSection(course.id)}
                  >
                    Add section
                  </motion.button>
                  <motion.button
                    type="button"
                    className="teaching-delete-btn"
                    whileTap={{ scale: 0.97 }}
                    onClick={() =>
                      deleteCourse(
                        course.id,
                        course.cleanedName || course.originalName,
                      )
                    }
                  >
                    Delete course
                  </motion.button>
                  {countLocalDiskLectures(course) > 0 ? (
                    <motion.button
                      type="button"
                      className="teaching-retry-btn"
                      whileTap={{ scale: 0.97 }}
                      onClick={() =>
                        migrateCourseLegacy(
                          course.id,
                          course.cleanedName || course.originalName,
                        )
                      }
                    >
                      Migrate {countLocalDiskLectures(course)} local lecture(s)
                      to cloud
                    </motion.button>
                  ) : null}
                  {course.sections?.length > 0 && (
                    <label className="teaching-section-label">
                      Section
                      <select
                        className="scan-trigger-select"
                        value={
                          sectionSelections[course.id] || course.sections[0].id
                        }
                        onChange={(e) =>
                          setSectionSelections((prev) => ({
                            ...prev,
                            [course.id]: e.target.value,
                          }))
                        }
                      >
                        {course.sections.map((section) => (
                          <option key={section.id} value={section.id}>
                            {section.cleanedName || section.originalName}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label className="teaching-section-label">
                    Lecture title
                    <input
                      className="input"
                      value={lectureTitle}
                      onChange={(e) => setLectureTitle(e.target.value)}
                    />
                  </label>
                  <div className="teaching-action-row">
                    <label className="teaching-upload-label">
                      <span className="teaching-primary-btn">
                        {activeUploads.some(
                          (job) => job.courseId === course.id,
                        )
                          ? "Upload in progress…"
                          : "Upload video lecture"}
                      </span>
                      <input
                        type="file"
                        accept="video/*,.mp4,.mkv,.mov,.avi,.webm"
                        hidden
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) uploadLecture(course.id, file);
                          e.target.value = "";
                        }}
                      />
                    </label>
                    {liveLectureEnabled ? (
                      <motion.button
                        type="button"
                        className="teaching-live-btn"
                        whileTap={{ scale: 0.97 }}
                        disabled={liveBusyCourseId === course.id}
                        onClick={() => startLiveLecture(course.id)}
                      >
                        {liveBusyCourseId === course.id
                          ? "Creating live slot…"
                          : "Go live"}
                      </motion.button>
                    ) : null}
                  </div>

                  {course.sections?.some((section) => section.lectures?.length) ? (
                    <div className="teaching-lecture-list">
                      <div className="teaching-lecture-list-title">Lectures</div>
                      {course.sections.map((section) =>
                        (section.lectures || []).map((lecture) => (
                          <div key={lecture.id} className="teaching-lecture-row">
                            <div className="teaching-lecture-row-main">
                              <span className="teaching-lecture-name">
                                {section.cleanedName || section.originalName}:{" "}
                                {lecture.cleanedName || lecture.originalName}
                              </span>
                              <span
                                className={mediaBadgeClass(lecture.mediaStatus)}
                              >
                                {mediaBadgeLabel(
                                  lecture.mediaStatus,
                                  lecture,
                                )}
                              </span>
                              {formatLectureDuration(lecture.duration) ? (
                                <span className="teaching-badge teaching-badge--duration">
                                  {formatLectureDuration(lecture.duration)}
                                </span>
                              ) : null}
                              {lecture.publishStatus === "draft" ? (
                                <span className="teaching-badge teaching-badge--draft">
                                  Draft
                                </span>
                              ) : null}
                              {storageBadgeLabel(lecture) ? (
                                <span
                                  className={
                                    isLocalDiskLecture(lecture)
                                      ? "teaching-badge teaching-badge--local"
                                      : "teaching-badge teaching-badge--cloud"
                                  }
                                >
                                  {storageBadgeLabel(lecture)}
                                </span>
                              ) : null}
                            </div>
                            {lecture.processingError ? (
                              <p className="teaching-lecture-error">
                                {lecture.processingError}
                              </p>
                            ) : null}
                            {isLocalDiskLecture(lecture) ? (
                              <motion.button
                                type="button"
                                className="teaching-retry-btn"
                                whileTap={{ scale: 0.97 }}
                                onClick={() =>
                                  migrateLecture(
                                    lecture.id,
                                    lecture.cleanedName,
                                  )
                                }
                              >
                                Migrate to cloud
                              </motion.button>
                            ) : null}
                            {canRetryMedia(lecture.mediaStatus) ? (
                              <motion.button
                                type="button"
                                className="teaching-retry-btn"
                                whileTap={{ scale: 0.97 }}
                                onClick={() =>
                                  retryProcessing(
                                    lecture.id,
                                    lecture.cleanedName,
                                  )
                                }
                              >
                                Retry encoding
                              </motion.button>
                            ) : null}
                            {lecture.mediaStatus !== "live" ? (
                              <motion.button
                                type="button"
                                className="teaching-delete-btn teaching-delete-btn--compact"
                                whileTap={{ scale: 0.97 }}
                                onClick={() =>
                                  deleteLecture(
                                    lecture.id,
                                    lecture.cleanedName || lecture.originalName,
                                  )
                                }
                              >
                                Delete
                              </motion.button>
                            ) : null}
                          </div>
                        )),
                      )}
                    </div>
                  ) : null}
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      {mediaRoot ? (
        <p className="teaching-hint teaching-hint--meta">
          Media root: <code>{mediaRoot}</code>
        </p>
      ) : null}
    </div>
  );
};

export { roleLabel };
export default CourseStudio;
