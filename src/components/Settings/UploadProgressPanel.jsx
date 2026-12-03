import { useUploadJobs } from "../../context/UploadJobsContext";

const phaseLabel = (job) => {
  if (job.phase === "uploading") return `Upload ${job.uploadPercent || 0}%`;
  if (job.phase === "processing") return job.message || "Processing";
  if (job.phase === "ready") return "Complete";
  if (job.phase === "failed") return "Failed";
  return job.message;
};

const UploadProgressPanel = () => {
  const { jobs, clearFinished, cancelJob } = useUploadJobs();
  const visible = jobs.length > 0;
  if (!visible) return null;

  const hasFinished = jobs.some(
    (job) => job.phase === "ready" || job.phase === "failed",
  );

  return (
    <div className="upload-jobs-panel" role="status" aria-live="polite">
      <div className="upload-jobs-header">
        <span>Video uploads</span>
        <span className="upload-jobs-hint">
          You can leave this page — we keep tracking in the app.
        </span>
        {hasFinished ? (
          <button
            type="button"
            className="upload-jobs-clear"
            onClick={clearFinished}
          >
            Clear finished
          </button>
        ) : null}
      </div>
      <ul className="upload-jobs-list">
        {jobs.map((job) => (
          <li key={job.id} className={`upload-job upload-job--${job.phase}`}>
            <div className="upload-job-row">
              <div className="upload-job-copy">
                <div className="upload-job-title">{job.title}</div>
                <div className="upload-job-file">{job.fileName}</div>
                <div className="upload-job-status">{phaseLabel(job)}</div>
              </div>
              {job.phase !== "ready" ? (
                <button
                  type="button"
                  className="upload-job-cancel"
                  onClick={() => cancelJob(job.id)}
                >
                  Cancel
                </button>
              ) : null}
            </div>
            {job.phase === "uploading" ? (
              <div className="upload-job-bar">
                <UploadBar percent={job.uploadPercent} />
              </div>
            ) : null}
            {job.phase === "processing" ? (
              <div className="upload-job-bar upload-job-bar--indeterminate">
                <span className="upload-job-pulse" />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
  );
};

const UploadBar = ({ percent }) => (
  <div
    className="upload-job-bar-fill"
    style={{ width: `${Math.min(100, percent)}%` }}
  />
);

export default UploadProgressPanel;