import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import axios from "../../api/axiosInstance";
import Toast from "../Toast/Toast";

const roleLabel = (role) => {
  if (role === "admin") return "Admin";
  if (role === "teacher") return "Teacher";
  return "Student";
};

const CourseStudio = () => {
  const [courses, setCourses] = useState([]);
  const [mediaRoot, setMediaRoot] = useState("");
  const [courseTitle, setCourseTitle] = useState("");
  const [sectionTitle, setSectionTitle] = useState("Introduction");
  const [showToast, setShowToast] = useState(false);
  const [toastMessage, setToastMessage] = useState("");
  const [toastType, setToastType] = useState("success");
  const [uploadingCourseId, setUploadingCourseId] = useState(null);
  const [lectureTitle, setLectureTitle] = useState("Lecture");
  const [sectionSelections, setSectionSelections] = useState({});
  const [loading, setLoading] = useState(true);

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
  }, []);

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

  const uploadLecture = async (courseId, file) => {
    if (!file) return;
    setUploadingCourseId(courseId);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("title", lectureTitle.trim() || "Lecture");
      form.append("originalFilename", file.name);
      const sectionId = sectionSelections[courseId];
      if (sectionId) form.append("sectionId", sectionId);

      await axios.post(`/api/studio/courses/${courseId}/lectures`, form, {
        withCredentials: true,
        headers: { "Content-Type": "multipart/form-data" },
      });
      setToastType("success");
      setToastMessage("Lecture uploaded and published to library");
      setShowToast(true);
      await refreshCourses();
    } catch (error) {
      setToastType("error");
      setToastMessage(error.response?.data?.message || "Upload failed");
      setShowToast(true);
    } finally {
      setUploadingCourseId(null);
    }
  };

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
        Create courses here and upload video files. Students see them in the iOS
        app automatically — no Railway bucket or folder setup required.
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
                  {uploadingCourseId === course.id
                    ? "Uploading…"
                    : "Upload video lecture"}
                </span>
                <input
                  type="file"
                  accept="video/*,.mp4,.mkv,.mov,.avi,.webm"
                  hidden
                  disabled={uploadingCourseId === course.id}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) uploadLecture(course.id, file);
                    e.target.value = "";
                  }}
                />
              </label>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

export { roleLabel };
export default CourseStudio;