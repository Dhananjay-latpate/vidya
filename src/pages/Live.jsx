import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import axios from "../api/axiosInstance";
import PreNav from "../components/Navbar/PreNav";
import CourseStudio from "../components/Settings/CourseStudio";
import { useAuth } from "../context/AuthContext";
import { SCREEN_TITLES } from "../config/navigation.js";

const Live = () => {
  const { user } = useAuth();
  const isStaff = user?.role === "admin" || user?.role === "teacher";
  const [liveLectures, setLiveLectures] = useState([]);
  const [loading, setLoading] = useState(!isStaff);
  const [error, setError] = useState("");

  useEffect(() => {
    if (isStaff) return undefined;

    let cancelled = false;
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const { data } = await axios.get("/api/course/live-now", {
          withCredentials: true,
        });
        if (!cancelled) setLiveLectures(data.lectures || []);
      } catch (err) {
        console.error(err);
        if (!cancelled) {
          setError("Could not load live classes");
          setLiveLectures([]);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    load();
    const timer = setInterval(load, 15000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [isStaff]);

  const liveNow = useMemo(
    () => liveLectures.filter((row) => row.mediaStatus === "live"),
    [liveLectures],
  );
  const saving = useMemo(
    () => liveLectures.filter((row) => row.mediaStatus === "processing"),
    [liveLectures],
  );

  if (isStaff) {
    return (
      <>
        <PreNav name={SCREEN_TITLES.live} />
        <div className="screen-shell screen-shell--settings live-screen">
          <CourseStudio mode="live" />
        </div>
      </>
    );
  }

  return (
    <>
      <PreNav name={SCREEN_TITLES.live} />
      <div className="screen-shell live-screen">
        <h2 className="settings-title">Live classes</h2>
        <p className="teaching-hint teaching-hint--compact">
          Join a class that is broadcasting right now.
        </p>
        {loading ? (
          <p className="teaching-hint">Checking for live sessions…</p>
        ) : null}
        {error ? <p className="teaching-hint">{error}</p> : null}
        {!loading && !error && liveNow.length === 0 && saving.length === 0 ? (
          <p className="teaching-hint">No live classes right now.</p>
        ) : null}
        <ul className="live-session-list">
          {liveNow.map((row) => (
            <li key={row.lectureId} className="live-session-item">
              <div>
                <div className="live-session-title">{row.title}</div>
                <div className="live-session-meta">{row.courseTitle}</div>
              </div>
              <Link
                className="teaching-live-btn"
                to={`/course/play/${row.lectureId}`}
              >
                Join live
              </Link>
            </li>
          ))}
          {saving.map((row) => (
            <li key={row.lectureId} className="live-session-item">
              <div>
                <div className="live-session-title">{row.title}</div>
                <div className="live-session-meta">
                  {row.courseTitle} · Saving recording…
                </div>
              </div>
              <Link
                className="teaching-upload-label"
                to={`/courses/${row.courseId}`}
              >
                Open course
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
};

export default Live;
