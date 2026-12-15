import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { apiGet, apiPost, uploadPartsToR2 } from "./api.js";
import AdminInventory from "./AdminInventory.jsx";

const SESSION_PREFIX = "teacher-portal-session:";

const loadSession = (token) => {
  try {
    const raw = sessionStorage.getItem(`${SESSION_PREFIX}${token}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

const saveSession = (token, data) => {
  sessionStorage.setItem(`${SESSION_PREFIX}${token}`, JSON.stringify(data));
};

const clearSession = (token) => {
  sessionStorage.removeItem(`${SESSION_PREFIX}${token}`);
};

const statusLabel = (status) => {
  switch (status) {
    case "uploading":
      return "Uploading to cloud";
    case "pending":
      return "Queued for encoding";
    case "processing":
      return "Encoding";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    default:
      return status || "Working…";
  }
};

const UploadGate = () => {
  const { token } = useParams();
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState("");
  const [pin, setPin] = useState(["", "", "", "", "", ""]);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState("");
  const [session, setSession] = useState(null);
  const [sectionId, setSectionId] = useState("");
  const [title, setTitle] = useState("");
  const [queue, setQueue] = useState([]);
  const [busy, setBusy] = useState(false);
  const pinRefs = useRef([]);
  const fileRef = useRef(null);
  const abortMap = useRef(new Map());

  const authHeaders = useMemo(
    () =>
      session?.sessionToken
        ? { Authorization: `Bearer ${session.sessionToken}` }
        : {},
    [session],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await apiGet(`/api/upload-gate/${token}`);
        if (cancelled) return;
        setMeta(data);
        if (!data.usable) {
          setMetaError(data.message || "This upload link is unavailable");
        }
      } catch (error) {
        if (cancelled) return;
        setMetaError(error.message || "Upload link not found");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    const stored = loadSession(token);
    if (!stored?.sessionToken) return;
    setSession(stored);
    setSectionId(stored.sectionId || stored.sections?.[0]?.id || "");
    const path =
      stored.role === "admin"
        ? `/api/upload-gate/${token}/admin/inventory`
        : `/api/upload-gate/${token}/target`;
    apiGet(path, {
      Authorization: `Bearer ${stored.sessionToken}`,
    })
      .then((data) => {
        const next = {
          ...stored,
          ...data,
          role: stored.role || data.role || "teacher",
          sessionToken: stored.sessionToken,
        };
        setSession(next);
        if (next.role !== "admin") {
          setSectionId(data.sectionId || data.sections?.[0]?.id || "");
        }
        saveSession(token, next);
      })
      .catch(() => {
        clearSession(token);
        setSession(null);
      });
  }, [token]);

  const onPinChange = (index, value) => {
    const char = value
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(-1)
      .toUpperCase();
    const next = [...pin];
    next[index] = char;
    setPin(next);
    setUnlockError("");
    if (char && index < 5) pinRefs.current[index + 1]?.focus();
  };

  const onPinKeyDown = (index, event) => {
    if (event.key === "Backspace" && !pin[index] && index > 0) {
      pinRefs.current[index - 1]?.focus();
    }
    if (event.key === "Enter") unlock();
  };

  const onPinPaste = (event) => {
    const text = event.clipboardData
      .getData("text")
      .replace(/[^A-Za-z0-9]/g, "")
      .toUpperCase()
      .slice(0, 6);
    if (text.length < 2) return;
    event.preventDefault();
    const next = Array.from({ length: 6 }, (_, i) => text[i] || "");
    setPin(next);
    pinRefs.current[Math.min(text.length, 5)]?.focus();
  };

  const unlock = async () => {
    const code = pin.join("");
    if (code.length !== 6) {
      setUnlockError("Enter the full 6-character PIN");
      return;
    }
    setUnlocking(true);
    setUnlockError("");
    try {
      const data = await apiPost(`/api/upload-gate/${token}/unlock`, {
        pin: code,
      });
      const next = {
        role: data.role || "teacher",
        sessionToken: data.sessionToken,
        batchLabel: data.batchLabel,
        courseName: data.courseName,
        courseId: data.courseId,
        sectionId: data.sectionId,
        sections: data.sections || [],
      };
      saveSession(token, next);
      setSession(next);
      setSectionId(data.sectionId || data.sections?.[0]?.id || "");
    } catch (error) {
      setUnlockError(error.message || "Could not unlock");
    } finally {
      setUnlocking(false);
    }
  };

  const updateItem = useCallback((id, patch) => {
    setQueue((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }, []);

  const runUpload = useCallback(
    async (item) => {
      const controller = new AbortController();
      abortMap.current.set(item.id, controller);
      updateItem(item.id, {
        phase: "uploading",
        percent: 0,
        message: "Preparing upload…",
      });
      try {
        const initData = await apiPost(
          `/api/upload-gate/${token}/lectures/upload/init`,
          {
            title: item.title,
            originalFilename: item.file.name,
            sectionId: item.sectionId || sectionId || undefined,
            fileSize: item.file.size,
            contentType: item.file.type || "video/mp4",
          },
          authHeaders,
        );
        if (initData?.mode !== "r2-multipart") {
          throw new Error("Cloud upload is not available");
        }
        updateItem(item.id, {
          lectureId: initData.lectureId,
          uploadId: initData.uploadId,
          objectKey: initData.objectKey,
          percent: 0,
          message: "Uploading… 0%",
        });
        const parts = await uploadPartsToR2(
          item.file,
          initData,
          (percent) =>
            updateItem(item.id, {
              percent,
              message: `Uploading… ${percent}%`,
            }),
          controller.signal,
        );
        const done = await apiPost(
          `/api/upload-gate/${token}/lectures/upload/complete`,
          {
            lectureId: initData.lectureId,
            uploadId: initData.uploadId,
            objectKey: initData.objectKey,
            parts,
          },
          authHeaders,
        );
        updateItem(item.id, {
          phase: "processing",
          percent: 100,
          lectureId: done.lectureId || initData.lectureId,
          mediaStatus: done.mediaStatus || "pending",
          message: done.processing || statusLabel(done.mediaStatus),
          file: null,
        });
      } catch (error) {
        updateItem(item.id, {
          phase: "failed",
          message:
            error?.name === "AbortError"
              ? "Cancelled"
              : error.message || "Upload failed",
        });
      } finally {
        abortMap.current.delete(item.id);
      }
    },
    [authHeaders, sectionId, token, updateItem],
  );

  const onPickFiles = (fileList) => {
    const files = Array.from(fileList || []).filter(
      (file) =>
        /\.(mp4|mkv|mov|avi|webm)$/i.test(file.name) ||
        String(file.type || "").startsWith("video/"),
    );
    if (!files.length) return;
    const base = title.trim();
    const items = files.map((file, index) => {
      const stem = file.name.replace(/\.[^.]+$/, "");
      const itemTitle =
        files.length === 1 && base
          ? base
          : base
            ? `${base} ${index + 1}`
            : stem || `Lecture ${index + 1}`;
      return {
        id: crypto.randomUUID(),
        file,
        fileName: file.name,
        title: itemTitle,
        sectionId,
        phase: "queued",
        percent: 0,
        lectureId: null,
        mediaStatus: null,
        message: "Ready to upload",
      };
    });
    setQueue((prev) => [...items, ...prev]);
    setTitle("");
    if (fileRef.current) fileRef.current.value = "";
  };

  const startUploads = async () => {
    const pending = queue.filter(
      (item) => item.phase === "queued" || item.phase === "failed",
    );
    if (!pending.length || busy) return;
    setBusy(true);
    await pending.reduce(
      (chain, item) => chain.then(() => runUpload(item)),
      Promise.resolve(),
    );
    setBusy(false);
  };

  const removeItem = async (item) => {
    const controller = abortMap.current.get(item.id);
    if (controller) controller.abort();
    if (item.lectureId) {
      try {
        await apiPost(
          `/api/upload-gate/${token}/lectures/${item.lectureId}/cancel-upload`,
          { uploadId: item.uploadId, objectKey: item.objectKey },
          authHeaders,
        );
      } catch {
        /* ignore */
      }
    }
    setQueue((prev) => prev.filter((row) => row.id !== item.id));
  };

  useEffect(() => {
    if (!session?.sessionToken) return undefined;
    const active = queue.filter(
      (item) =>
        item.lectureId &&
        item.phase === "processing" &&
        item.mediaStatus !== "ready" &&
        item.mediaStatus !== "failed",
    );
    if (!active.length) return undefined;
    const poll = async () => {
      await Promise.all(
        active.map(async (item) => {
          try {
            const data = await apiGet(
              `/api/upload-gate/${token}/lectures/${item.lectureId}/status`,
              authHeaders,
            );
            if (data.mediaStatus === "ready") {
              updateItem(item.id, {
                phase: "ready",
                mediaStatus: "ready",
                message: "Ready",
              });
            } else if (data.mediaStatus === "failed") {
              updateItem(item.id, {
                phase: "failed",
                mediaStatus: "failed",
                message: data.processingError || "Processing failed",
              });
            } else {
              updateItem(item.id, {
                mediaStatus: data.mediaStatus,
                message: statusLabel(data.mediaStatus),
              });
            }
          } catch {
            /* ignore */
          }
        }),
      );
    };
    const timer = setInterval(poll, 5000);
    poll();
    return () => clearInterval(timer);
  }, [authHeaders, queue, session, token, updateItem]);

  const pendingCount = queue.filter(
    (item) => item.phase === "queued" || item.phase === "failed",
  ).length;

  const lockSession = () => {
    clearSession(token);
    setSession(null);
    setQueue([]);
    setPin(["", "", "", "", "", ""]);
  };

  return (
    <div className="portal-page">
      <div className="portal-glow" aria-hidden="true" />
      <div className="portal-shell">
        {!session?.sessionToken ? (
          <div className="portal-card">
            <p className="portal-kicker">Secure upload</p>
            <h1 className="portal-title">
              {meta?.batchLabel || "Teacher upload"}
            </h1>
            <p className="portal-sub">
              Enter the teacher PIN to upload, or the admin PIN to view all
              uploads and data size.
            </p>
            {metaError ? (
              <p className="portal-error" role="alert">
                {metaError}
              </p>
            ) : (
              <>
                <div className="portal-pin-row" onPaste={onPinPaste}>
                  {pin.map((digit, index) => (
                    <input
                      key={`pin-${index}`}
                      ref={(el) => {
                        pinRefs.current[index] = el;
                      }}
                      className="portal-pin-cell"
                      inputMode="text"
                      autoCapitalize="characters"
                      autoComplete="one-time-code"
                      maxLength={1}
                      value={digit}
                      aria-label={`PIN character ${index + 1}`}
                      onChange={(event) =>
                        onPinChange(index, event.target.value)
                      }
                      onKeyDown={(event) => onPinKeyDown(index, event)}
                    />
                  ))}
                </div>
                {unlockError ? (
                  <p className="portal-error" role="alert">
                    {unlockError}
                  </p>
                ) : null}
                <button
                  type="button"
                  className="portal-btn"
                  disabled={
                    unlocking || meta?.isActive === false || meta?.expired
                  }
                  onClick={unlock}
                >
                  {unlocking ? "Checking…" : "Unlock"}
                </button>
              </>
            )}
          </div>
        ) : session.role === "admin" ? (
          <AdminInventory
            token={token}
            session={session}
            authHeaders={authHeaders}
            onLock={lockSession}
          />
        ) : (
          <div className="portal-card portal-card--wide">
            <header className="portal-head">
              <div>
                <p className="portal-kicker">Upload window</p>
                <h1 className="portal-title">
                  {session.batchLabel || meta?.batchLabel}
                </h1>
                <p className="portal-sub">
                  Choose a section, enter the topic title, select videos, then
                  upload. Files go straight to cloud storage.
                </p>
              </div>
              <button type="button" className="portal-lock" onClick={lockSession}>
                Lock
              </button>
            </header>

            <div className="portal-form">
              <label className="portal-label" htmlFor="section">
                Section
              </label>
              <select
                id="section"
                className="portal-input"
                value={sectionId}
                onChange={(event) => setSectionId(event.target.value)}
              >
                {(session.sections || []).map((section) => (
                  <option key={section.id} value={section.id}>
                    {section.name}
                  </option>
                ))}
              </select>

              <label className="portal-label" htmlFor="title">
                Topic title
              </label>
              <input
                id="title"
                className="portal-input"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. Introduction to Demand"
              />

              <label className="portal-label" htmlFor="files">
                Video files
              </label>
              <input
                id="files"
                ref={fileRef}
                className="portal-file"
                type="file"
                accept="video/*,.mp4,.mkv,.mov,.avi,.webm"
                multiple
                onChange={(event) => onPickFiles(event.target.files)}
              />

              <div className="portal-actions">
                <button
                  type="button"
                  className="portal-btn"
                  disabled={!pendingCount || busy}
                  onClick={startUploads}
                >
                  {busy
                    ? "Uploading…"
                    : pendingCount
                      ? `Upload ${pendingCount} video${pendingCount === 1 ? "" : "s"}`
                      : "Select files to upload"}
                </button>
              </div>
            </div>

            <ul className="portal-queue">
              {queue.map((item) => (
                <li
                  key={item.id}
                  className={`portal-item portal-item--${item.phase}`}
                >
                  <div className="portal-item-top">
                    <input
                      className="portal-input portal-input--inline"
                      value={item.title}
                      disabled={
                        item.phase !== "queued" && item.phase !== "failed"
                      }
                      onChange={(event) =>
                        updateItem(item.id, { title: event.target.value })
                      }
                    />
                    <button
                      type="button"
                      className="portal-remove"
                      onClick={() => removeItem(item)}
                    >
                      Remove
                    </button>
                  </div>
                  <p className="portal-meta">{item.fileName}</p>
                  <div className="portal-progress-row">
                    <p className="portal-meta">{item.message}</p>
                    {item.phase === "uploading" ? (
                      <span
                        className="portal-percent"
                        aria-live="polite"
                      >{`${Math.max(0, Math.min(100, item.percent || 0))}%`}</span>
                    ) : null}
                  </div>
                  {item.phase === "uploading" ||
                  (item.percent > 0 &&
                    item.phase !== "ready" &&
                    item.phase !== "queued") ? (
                    <div
                      className={`portal-bar${item.phase === "uploading" && !(item.percent > 2) ? " portal-bar--pulse" : ""}`}
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.max(
                        0,
                        Math.min(100, item.percent || 0),
                      )}
                    >
                      <span
                        className="portal-bar-fill"
                        style={{
                          width: `${Math.max(
                            item.phase === "uploading" ? 2 : 0,
                            Math.min(100, item.percent || 0),
                          )}%`,
                        }}
                      />
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
            {!queue.length ? (
              <p className="portal-empty">
                No videos yet — pick a section, type a title, then select one or
                more files.
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
};

export default UploadGate;
