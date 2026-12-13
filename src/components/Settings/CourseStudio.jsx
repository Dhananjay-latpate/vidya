import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import axios from "../../api/axiosInstance";
import Toast from "../Toast/Toast";
import { useUploadJobs } from "../../context/UploadJobsContext";

const roleLabel = (role) => {
  if (role === "admin") return "Admin";
  if (role === "teacher") return "Teacher";
  return "Student";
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
    case "failed":
      return "teaching-badge teaching-badge--failed";
    default:
      return "teaching-badge";
  }
};

const mediaBadgeLabel = (status) => {
  switch (status) {
    case "ready":
      return "Ready";
    case "processing":
      return "Encoding";
    case "pending":
      return "Queued";
    case "uploading":
      return "Uploading";
    case "failed":
      return "Failed";
    default:
      return status || "Local";
  }
};

const canRetryMedia = (status) =>
  status === "failed" || status === "pending";

const isLocalDiskLecture = (lecture) =>
  !lecture?.hlsManifestKey &&
  lecture?.mediaStatus !== "uploading" &&
  lecture?.mediaStatus !== "pending" &&
  lecture?.mediaStatus !== "processing";

const countLocalDiskLectures = (course) =>
  course.sections?.reduce(
    (sum, section) =>
      sum +
      (section.lectures || []).filter((lecture) => isLocalDiskLecture(lecture))
        .length,
    0,
  ) || 0;

const CourseStudio = () => {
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
  const [batchLabels, setBatchLabels] = useState({});
  const [uploadLinks, setUploadLinks] = useState([]);
  const [createdLinkByCourse, setCreatedLinkByCourse] = useState({});
  const [creatingLinkFor, setCreatingLinkFor] = useState(null);

  const refreshUploadLinks = async () => {
    try {
      const { data } = await axios.get("/api/studio/upload-links", {
        withCredentials: true,
      });
      setUploadLinks(data.links || []);
    } catch (error) {
      console.error(error);
    }
  };

  const refreshCourses = async () => {
    setLoading(true);
    try {
      const { data } = await axios.get("/api/studio/courses", {
        withCredentials: true,
      });
      setCourses(data.courses || []);
      setMediaRoot(data.mediaRoot || "");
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
    refreshUploadLinks();
  }, []);

  useEffect(() => {
    const jobsBusy = jobs.some(
      (job) => job.phase === "uploading" || job.phase === "processing",
    );
    const catalogBusy = courses.some((course) =>
      course.sections?.some((section) =>
        section.lectures?.some((lecture) =>
          ["uploading", "pending", "processing", "failed"].includes(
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

  const createTeacherLink = async (course) => {
    const batchLabel =
      (batchLabels[course.id] || "").trim() ||
      `${course.cleanedName || course.originalName} batch`;
    const sectionId =
      sectionSelections[course.id] || course.sections?.[0]?.id || null;
    setCreatingLinkFor(course.id);
    try {
      const { data } = await axios.post(
        "/api/studio/upload-links",
        {
          courseId: course.id,
          sectionId,
          batchLabel,
          expiresInDays: 30,
        },
        { withCredentials: true },
      );
      setCreatedLinkByCourse((prev) => ({
        ...prev,
        [course.id]: data.link,
      }));
      setToastType("success");
      setToastMessage("Teacher upload link created — copy URL and PIN now");
      setShowToast(true);
      await refreshUploadLinks();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Could not create upload link",
      );
      setShowToast(true);
    } finally {
      setCreatingLinkFor(null);
    }
  };

  const copyText = async (value, label) => {
    try {
      await navigator.clipboard.writeText(value);
      setToastType("success");
      setToastMessage(`${label} copied`);
      setShowToast(true);
    } catch {
      setToastType("error");
      setToastMessage("Could not copy — select the text manually");
      setShowToast(true);
    }
  };

  const revokeLink = async (linkId) => {
    try {
      await axios.delete(`/api/studio/upload-links/${linkId}`, {
        withCredentials: true,
      });
      setToastType("success");
      setToastMessage("Upload link revoked");
      setShowToast(true);
      await refreshUploadLinks();
    } catch (error) {
      setToastType("error");
      setToastMessage(
        error.response?.data?.message || "Could not revoke link",
      );
      setShowToast(true);
    }
  };

  const linksForCourse = (courseId) =>
    uploadLinks.filter(
      (link) => link.courseId === courseId && link.isActive,
    );

  return (
    <div className="settings-content">
      {showToast && (
        <Toast
          message={toastMessage}
          type={toastType}
          duration={3000}
          onClose={() => setShowToast(false)}
        />
      )}
      <div className="settings-title">Teaching — Add courses</div>
      <p className="teaching-hint">
        Create courses here and upload video files. New uploads go to
        Cloudflare R2 when configured — the bottom panel shows cloud upload %,
        then encoding. You can leave Teaching while that runs. Students see
        published lectures automatically once processing finishes.
        {mediaRoot ? (
          <>
            {" "}
            Files are stored under <code>{mediaRoot}</code>.
          </>
        ) : null}
      </p>

      <div className="teaching-create-card">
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

      <div className="settings-title" style={{ marginTop: "1.5rem" }}>
        Your courses
      </div>
      {loading ? (
        <div className="teaching-hint">Loading…</div>
      ) : courses.length === 0 ? (
        <div className="teaching-hint">No courses yet — create one above.</div>
      ) : (
        <ul className="teaching-course-list">
          {courses.map((course) => (
            <li key={course.id} className="teaching-course-item">
              <div className="teaching-course-name">
                {course.cleanedName || course.originalName}
              </div>
              <motion.button
                type="button"
                className="teaching-primary-btn"
                style={{ background: "#45312d" }}
                whileTap={{ scale: 0.97 }}
                onClick={() => addSection(course.id)}
              >
                Add section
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
                  Migrate {countLocalDiskLectures(course)} local lecture(s) to
                  cloud
                </motion.button>
              ) : null}
              {course.sections?.length > 0 && (
                <label className="teaching-section-label">
                  Section
                  <select
                    className="scan-trigger-select"
                    value={sectionSelections[course.id] || course.sections[0].id}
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
              <label className="teaching-upload-label">
                <span className="teaching-primary-btn">
                  {activeUploads.some((job) => job.courseId === course.id)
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

              <div className="teaching-link-panel">
                <div className="teaching-lecture-list-title">
                  Teacher PIN upload link
                </div>
                <p className="teaching-hint" style={{ margin: 0 }}>
                  Creates a link for the standalone teacher portal (separate
                  from this app). Share the URL + 6-digit PIN. Teachers unlock
                  one upload window: pick section, enter title, select multiple
                  videos — bytes go straight to R2.
                </p>
                <label className="teaching-section-label">
                  Batch label
                  <input
                    className="input"
                    value={
                      batchLabels[course.id] ??
                      `${course.cleanedName || course.originalName} batch`
                    }
                    onChange={(e) =>
                      setBatchLabels((prev) => ({
                        ...prev,
                        [course.id]: e.target.value,
                      }))
                    }
                    placeholder="e.g. Economics Batch"
                  />
                </label>
                <motion.button
                  type="button"
                  className="teaching-primary-btn"
                  style={{ background: "#00a6a6" }}
                  whileTap={{ scale: 0.97 }}
                  disabled={creatingLinkFor === course.id}
                  onClick={() => createTeacherLink(course)}
                >
                  {creatingLinkFor === course.id
                    ? "Creating…"
                    : "Create PIN upload link"}
                </motion.button>

                {createdLinkByCourse[course.id]?.pin ? (
                  <div className="teaching-link-created">
                    <div>
                      <strong>PIN (shown once):</strong>{" "}
                      {createdLinkByCourse[course.id].pin}
                    </div>
                    <div>
                      <strong>URL:</strong>{" "}
                      <code>{createdLinkByCourse[course.id].url}</code>
                    </div>
                    <div className="teaching-link-row">
                      <motion.button
                        type="button"
                        className="teaching-retry-btn"
                        whileTap={{ scale: 0.97 }}
                        onClick={() =>
                          copyText(
                            createdLinkByCourse[course.id].url,
                            "Upload URL",
                          )
                        }
                      >
                        Copy URL
                      </motion.button>
                      <motion.button
                        type="button"
                        className="teaching-retry-btn"
                        whileTap={{ scale: 0.97 }}
                        onClick={() =>
                          copyText(
                            createdLinkByCourse[course.id].pin,
                            "PIN",
                          )
                        }
                      >
                        Copy PIN
                      </motion.button>
                      <motion.button
                        type="button"
                        className="teaching-retry-btn"
                        whileTap={{ scale: 0.97 }}
                        onClick={() =>
                          copyText(
                            `Upload link: ${createdLinkByCourse[course.id].url}\nPIN: ${createdLinkByCourse[course.id].pin}\nBatch: ${createdLinkByCourse[course.id].batchLabel}`,
                            "Share message",
                          )
                        }
                      >
                        Copy share message
                      </motion.button>
                    </div>
                  </div>
                ) : null}

                {linksForCourse(course.id).length > 0 ? (
                  <ul className="teaching-link-list">
                    {linksForCourse(course.id).map((link) => (
                      <li key={link.id} className="teaching-link-list-item">
                        <span>
                          {link.batchLabel} · {link.uploadCount}
                          {link.maxUploads != null
                            ? `/${link.maxUploads}`
                            : ""}{" "}
                          uploads
                        </span>
                        <div className="teaching-link-row">
                          <motion.button
                            type="button"
                            className="teaching-retry-btn"
                            whileTap={{ scale: 0.97 }}
                            onClick={() => copyText(link.url, "Upload URL")}
                          >
                            Copy URL
                          </motion.button>
                          <motion.button
                            type="button"
                            className="teaching-retry-btn"
                            whileTap={{ scale: 0.97 }}
                            onClick={() => revokeLink(link.id)}
                          >
                            Revoke
                          </motion.button>
                        </div>
                      </li>
                    ))}
                  </ul>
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
                          <span className={mediaBadgeClass(lecture.mediaStatus)}>
                            {mediaBadgeLabel(lecture.mediaStatus)}
                          </span>
                          {lecture.publishStatus === "draft" ? (
                            <span className="teaching-badge teaching-badge--draft">
                              Draft
                            </span>
                          ) : null}
                          {isLocalDiskLecture(lecture) ? (
                            <span className="teaching-badge teaching-badge--local">
                              Local disk
                            </span>
                          ) : lecture.hlsManifestKey ? (
                            <span className="teaching-badge teaching-badge--cloud">
                              Cloud HLS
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
                      </div>
                    )),
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export { roleLabel };
export default CourseStudio;