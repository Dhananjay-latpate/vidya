import { useCallback, useEffect, useState } from "react";
import { apiGet } from "./api.js";

const statusTone = (status) => {
  switch (status) {
    case "ready":
      return "ready";
    case "processing":
    case "pending":
    case "uploading":
      return "uploading";
    case "failed":
      return "failed";
    default:
      return "queued";
  }
};

const AdminInventory = ({ token, session, authHeaders, onLock }) => {
  const [inventory, setInventory] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await apiGet(
        `/api/upload-gate/${token}/admin/inventory`,
        authHeaders,
      );
      setInventory(data);
    } catch (err) {
      setError(err.message || "Could not load inventory");
    } finally {
      setLoading(false);
    }
  }, [authHeaders, token]);

  useEffect(() => {
    load();
    const timer = setInterval(load, 20000);
    return () => clearInterval(timer);
  }, [load]);

  const lectures = inventory?.lectures || [];
  const byStatus = inventory?.byStatus || {};

  return (
    <div className="portal-card portal-card--wide">
      <header className="portal-head">
        <div>
          <p className="portal-kicker">Admin view</p>
          <h1 className="portal-title">
            {session.batchLabel || inventory?.batchLabel || "Uploads"}
          </h1>
          <p className="portal-sub">
            {inventory?.courseName || session.courseName || "Course"} — titles,
            status, and cloud size for every lecture on this link.
          </p>
        </div>
        <div className="portal-head-actions">
          <button
            type="button"
            className="portal-lock"
            onClick={load}
            disabled={loading}
          >
            {loading ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" className="portal-lock" onClick={onLock}>
            Lock
          </button>
        </div>
      </header>

      {error ? (
        <p className="portal-error" role="alert">
          {error}
        </p>
      ) : null}

      <div className="portal-stats">
        <div className="portal-stat">
          <span className="portal-stat-value">
            {inventory?.lectureCount ?? "—"}
          </span>
          <span className="portal-stat-label">Lectures</span>
        </div>
        <div className="portal-stat">
          <span className="portal-stat-value">
            {inventory?.inCloudCount ?? "—"}
          </span>
          <span className="portal-stat-label">In R2</span>
        </div>
        <div className="portal-stat">
          <span className="portal-stat-value">
            {inventory?.totalSizeLabel ?? "—"}
          </span>
          <span className="portal-stat-label">Total data</span>
        </div>
        <div className="portal-stat">
          <span className="portal-stat-value">
            {byStatus.ready || 0}
            <span className="portal-stat-split">/</span>
            {byStatus.failed || 0}
          </span>
          <span className="portal-stat-label">Ready / failed</span>
        </div>
      </div>

      <div className="portal-admin-table-wrap">
        <table className="portal-admin-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Title</th>
              <th>Source file</th>
              <th>Status</th>
              <th>Size</th>
              <th>Created</th>
            </tr>
          </thead>
          <tbody>
            {lectures.map((row, index) => (
              <tr
                key={row.id}
                className={`portal-admin-row portal-admin-row--${statusTone(row.mediaStatus)}`}
              >
                <td>{index + 1}</td>
                <td>
                  <div className="portal-admin-title">{row.title}</div>
                  {row.sectionName ? (
                    <div className="portal-admin-muted">{row.sectionName}</div>
                  ) : null}
                </td>
                <td className="portal-admin-file">{row.originalName}</td>
                <td>
                  <span
                    className={`portal-status-pill portal-status-pill--${statusTone(row.mediaStatus)}`}
                  >
                    {row.mediaStatus}
                    {!row.inCloud && row.objectKey ? " · missing in R2" : ""}
                    {row.inCloud ? "" : !row.objectKey ? " · no object" : ""}
                  </span>
                </td>
                <td className="portal-admin-size">
                  {row.sizeLabel || (row.inCloud ? "—" : "—")}
                </td>
                <td className="portal-admin-date">
                  {row.createdAt
                    ? new Date(row.createdAt).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                        dateStyle: "medium",
                        timeStyle: "short",
                      })
                    : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!loading && !lectures.length ? (
          <p className="portal-empty">No lectures uploaded on this link yet.</p>
        ) : null}
      </div>
    </div>
  );
};

export default AdminInventory;
