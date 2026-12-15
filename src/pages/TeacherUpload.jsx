import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useParams } from "react-router-dom";
import { motion, AnimatePresence } from "framer-motion";
import axios from "../api/axiosInstance";
import { BRAND } from "../config/brand";

const SESSION_PREFIX = "vidya-upload-gate:";

const loadSession = (token) => {
  try {
    const raw = sessionStorage.getItem(`${SESSION_PREFIX}${token}`);
    if (!raw) return null;
    return JSON.parse(raw);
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

const mediaStatusLabel = (status) => {
  switch (status) {
    case "uploading":
      return "Uploading to cloud";
    case "pending":
      return "Queued for encoding";
    case "processing":
      return "Encoding for students";
    case "ready":
      return "Ready";
    case "failed":
      return "Failed";
    default:
      return status || "Working…";
  }
};

const uploadPartsToR2 = async (file, init, onProgress, signal) => {
  const { partSize, parts } = init;
  const completed = [];
  let uploaded = 0;
  for (const { partNumber, url } of parts) {
    const start = (partNumber - 1) * partSize;
    const end = Math.min(start + partSize, file.size);
    const blob = file.slice(start, end);
    const response = await fetch(url, { method: "PUT", body: blob, signal });
    if (!response.ok) {
      throw new Error(
        `Cloud part ${partNumber} failed (${response.status}). Ask admin to check R2 CORS.`,
      );
    }
    const rawEtag =
      response.headers.get("ETag") || response.headers.get("etag");
    if (!rawEtag) {
      throw new Error(`Cloud part ${partNumber} returned no ETag`);
    }
    completed.push({
      PartNumber: partNumber,
      ETag: rawEtag.replace(/"/g, ""),
    });
    uploaded += blob.size;
    onProgress(Math.round((uploaded / file.size) * 100));
  }
  return completed;
};

const TeacherUpload = () => {
  const { token } = useParams();
  const [meta, setMeta] = useState(null);
  const [metaError, setMetaError] = useState("");
  const [pin, setPin] = useState(["", "", "", "", "", ""]);
  const [unlocking, setUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState("");
  const [session, setSession] = useState(null);
  const [sectionId, setSectionId] = useState("");
  const [queue, setQueue] = useState([]);
  const [topicDraft, setTopicDraft] = useState("");
  const fileInputRef = useRef(null);
  const pinRefs = useRef([]);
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
        const { data } = await axios.get(`/api/upload-gate/${token}`);
        if (cancelled) return;
        setMeta(data);
        if (!data.usable) {
          setMetaError(data.message || "This upload link is unavailable");
        }
      } catch (error) {
        if (cancelled) return;
        setMetaError(
          error.response?.data?.message || "Upload link not found",
        );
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
    axios
      .get(`/api/upload-gate/${token}/target`, {
        headers: { Authorization: `Bearer ${stored.sessionToken}` },
      })
      .then(({ data }) => {
        setSession((prev) => ({ ...prev, ...data, sessionToken: stored.sessionToken }));
        setSectionId(data.sectionId || data.sections?.[0]?.id || "");
        saveSession(token, { ...stored, ...data });
      })
      .catch(() => {
        clearSession(token);
        setSession(null);
      });
  }, [token]);

  const onPinChange = (index, value) => {
    const digit = value.replace(/\D/g, "").slice(-1);
    const next = [...pin];
    next[index] = digit;
    setPin(next);
    setUnlockError("");
    if (digit && index < 5) {
      pinRefs.current[index + 1]?.focus();
    }
  };

  const onPinKeyDown = (index, event) => {
    if (event.key === "Backspace" && !pin[index] && index > 0) {
      pinRefs.current[index - 1]?.focus();
    }
  };

  const onPinPaste = (event) => {
    const text = event.clipboardData.getData("text").replace(/\D/g, "").slice(0, 6);
    if (text.length < 2) return;
    event.preventDefault();
    const next = Array.from({ length: 6 }, (_, i) => text[i] || "");
    setPin(next);
    pinRefs.current[Math.min(text.length, 5)]?.focus();
  };

  const unlock = async () => {
    const code = pin.join("");
    if (code.length !== 6) {
      setUnlockError("Enter the full 6-digit PIN");
      return;
    }
    setUnlocking(true);
    setUnlockError("");
    try {
      const { data } = await axios.post(`/api/upload-gate/${token}/unlock`, {
        pin: code,
      });
      const next = {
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
      setUnlockError(error.response?.data?.message || "Could not unlock");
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
      const abortController = new AbortController();
      abortMap.current.set(item.id, abortController);
      updateItem(item.id, {
        phase: "uploading",
        percent: 0,
        message: "Starting cloud upload…",
        error: null,
      });

      try {
        const { data: initData } = await axios.post(
          `/api/upload-gate/${token}/lectures/upload/init`,
          {
            title: item.title,
            originalFilename: item.file.name,
            sectionId: item.sectionId || sectionId || undefined,
            fileSize: item.file.size,
            contentType: item.file.type || "video/mp4",
          },
          { headers: authHeaders },
        );

        if (initData?.mode !== "r2-multipart") {
          throw new Error("Cloud multipart upload unavailable");
        }

        updateItem(item.id, {
          lectureId: initData.lectureId,
          uploadId: initData.uploadId,
          objectKey: initData.objectKey,
          message: "Uploading to Cloudflare R2…",
        });

        const parts = await uploadPartsToR2(
          item.file,
          initData,
          (percent) =>
            updateItem(item.id, {
              percent,
              message: `Uploading… ${percent}%`,
            }),
          abortController.signal,
        );

        const { data } = await axios.post(
          `/api/upload-gate/${token}/lectures/upload/complete`,
          {
            lectureId: initData.lectureId,
            uploadId: initData.uploadId,
            objectKey: initData.objectKey,
            parts,
          },
          { headers: authHeaders },
        );

        updateItem(item.id, {
          phase: "processing",
          percent: 100,
          lectureId: data.lectureId || initData.lectureId,
          mediaStatus: data.mediaStatus || "pending",
          message: data.processing || mediaStatusLabel(data.mediaStatus),
          file: null,
        });
      } catch (error) {
        if (error?.name === "AbortError") {
          updateItem(item.id, {
            phase: "failed",
            message: "Cancelled",
            error: "Cancelled",
          });
        } else {
          updateItem(item.id, {
            phase: "failed",
            message: error.response?.data?.message || error.message || "Upload failed",
            error: error.response?.data?.message || error.message,
          });
        }
      } finally {
        abortMap.current.delete(item.id);
      }
    },
    [authHeaders, sectionId, token, updateItem],
  );

  const addFiles = (fileList) => {
    const files = Array.from(fileList || []).filter((file) =>
      /\.(mp4|mkv|mov|avi|webm)$/i.test(file.name) ||
      String(file.type || "").startsWith("video/"),
    );
    if (!files.length) return;

    const baseTitle = topicDraft.trim();
    const items = files.map((file, index) => {
      const stem = file.name.replace(/\.[^.]+$/, "");
      const title =
        files.length === 1 && baseTitle
          ? baseTitle
          : baseTitle
            ? `${baseTitle} ${index + 1}`
            : stem || `Lecture ${index + 1}`;
      return {
        id: crypto.randomUUID(),
        file,
        fileName: file.name,
        title,
        sectionId,
        phase: "queued",
        percent: 0,
        lectureId: null,
        mediaStatus: null,
        message: "Queued",
        error: null,
      };
    });
    setQueue((prev) => [...items, ...prev]);
    setTopicDraft("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const startBatch = async () => {
    const pending = queue.filter(
      (item) => item.phase === "queued" || item.phase === "failed",
    );
    // Sequential uploads keep mobile browsers and R2 connections stable.
    await pending.reduce(
      (chain, item) => chain.then(() => runUpload(item)),
      Promise.resolve(),
    );
  };

  const cancelItem = async (item) => {
    const controller = abortMap.current.get(item.id);
    if (controller) controller.abort();
    if (item.lectureId) {
      try {
        await axios.post(
          `/api/upload-gate/${token}/lectures/${item.lectureId}/cancel-upload`,
          {
            uploadId: item.uploadId,
            objectKey: item.objectKey,
          },
          { headers: authHeaders },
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
        (item.phase === "processing" || item.phase === "uploading") &&
        item.mediaStatus !== "ready" &&
        item.mediaStatus !== "failed",
    );
    if (!active.length) return undefined;

    const poll = async () => {
      await Promise.all(
        active.map(async (item) => {
          if (!item.lectureId || item.phase === "uploading") return;
          try {
            const { data } = await axios.get(
              `/api/upload-gate/${token}/lectures/${item.lectureId}/status`,
              { headers: authHeaders },
            );
            if (data.mediaStatus === "ready") {
              updateItem(item.id, {
                phase: "ready",
                mediaStatus: "ready",
                message: "Ready for students",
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
                message: mediaStatusLabel(data.mediaStatus),
              });
            }
          } catch {
            /* ignore transient */
          }
        }),
      );
    };

    const timer = setInterval(poll, 5000);
    poll();
    return () => clearInterval(timer);
  }, [authHeaders, queue, session, token, updateItem]);

  const lockScreen = (
    <motion.div
      className="teacher-upload-card"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
    >
      <p className="teacher-upload-kicker">Secure teacher upload</p>
      <h1 className="teacher-upload-title">
        {meta?.batchLabel || "Batch upload"}
      </h1>
      {meta?.courseName ? (
        <p className="teacher-upload-sub">
          Videos go into <strong>{meta.courseName}</strong> on {BRAND.shortName}
        </p>
      ) : (
        <p className="teacher-upload-sub">
          Enter the 6-digit PIN shared with this link
        </p>
      )}

      {metaError ? (
        <p className="teacher-upload-error" role="alert">
          {metaError}
        </p>
      ) : (
        <>
          <div className="teacher-pin-row" onPaste={onPinPaste}>
            {pin.map((digit, index) => (
              <input
                key={`pin-${index}`}
                ref={(el) => {
                  pinRefs.current[index] = el;
                }}
                className="teacher-pin-cell"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={1}
                value={digit}
                aria-label={`PIN digit ${index + 1}`}
                onChange={(event) => onPinChange(index, event.target.value)}
                onKeyDown={(event) => onPinKeyDown(index, event)}
              />
            ))}
          </div>
          {unlockError ? (
            <p className="teacher-upload-error" role="alert">
              {unlockError}
            </p>
          ) : null}
          <motion.button
            type="button"
            className="teacher-upload-cta"
            whileTap={{ scale: 0.98 }}
            disabled={unlocking || meta?.usable === false}
            onClick={unlock}
          >
            {unlocking ? "Checking…" : "Unlock upload"}
          </motion.button>
        </>
      )}
    </motion.div>
  );

  const queuePending = queue.filter(
    (item) => item.phase === "queued" || item.phase === "failed",
  ).length;
  const uploading = queue.some((item) => item.phase === "uploading");

  const studioScreen = (
    <motion.div
      className="teacher-upload-studio"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4 }}
    >
      <header className="teacher-upload-studio-head">
        <div>
          <p className="teacher-upload-kicker">Batch upload</p>
          <h1 className="teacher-upload-title">
            {session?.batchLabel || meta?.batchLabel}
          </h1>
          <p className="teacher-upload-sub">
            {session?.courseName
              ? `Uploading into ${session.courseName}`
              : "Add topic titles and select videos"}
          </p>
        </div>
        <button
          type="button"
          className="teacher-upload-lockout"
          onClick={() => {
            clearSession(token);
            setSession(null);
            setQueue([]);
          }}
        >
          Lock
        </button>
      </header>

      <div className="teacher-upload-form">
        <label className="teacher-upload-label" htmlFor="topic-title">
          Topic title
        </label>
        <input
          id="topic-title"
          className="teacher-upload-input"
          value={topicDraft}
          onChange={(event) => setTopicDraft(event.target.value)}
          placeholder="e.g. Demand and Supply — Lecture 1"
        />

        {session?.sections?.length > 1 ? (
          <>
            <label className="teacher-upload-label" htmlFor="section-pick">
              Section
            </label>
            <select
              id="section-pick"
              className="teacher-upload-input"
              value={sectionId}
              onChange={(event) => setSectionId(event.target.value)}
            >
              {session.sections.map((section) => (
                <option key={section.id} value={section.id}>
                  {section.name}
                </option>
              ))}
            </select>
          </>
        ) : null}

        <div className="teacher-upload-actions">
          <label className="teacher-upload-cta teacher-upload-cta--file">
            Select videos
            <input
              ref={fileInputRef}
              type="file"
              accept="video/*,.mp4,.mkv,.mov,.avi,.webm"
              multiple
              hidden
              onChange={(event) => addFiles(event.target.files)}
            />
          </label>
          <motion.button
            type="button"
            className="teacher-upload-cta teacher-upload-cta--secondary"
            whileTap={{ scale: 0.98 }}
            disabled={!queuePending || uploading}
            onClick={startBatch}
          >
            {uploading
              ? "Uploading…"
              : queuePending
                ? `Upload ${queuePending} video${queuePending === 1 ? "" : "s"}`
                : "Nothing queued"}
          </motion.button>
        </div>
        <p className="teacher-upload-hint">
          Files upload straight to cloud storage. You can queue a whole batch,
          then leave this page open until transfers finish.
        </p>
      </div>

      <ul className="teacher-upload-queue">
        <AnimatePresence initial={false}>
          {queue.map((item) => (
            <motion.li
              key={item.id}
              className={`teacher-upload-item teacher-upload-item--${item.phase}`}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, height: 0 }}
            >
              <div className="teacher-upload-item-top">
                <input
                  className="teacher-upload-input teacher-upload-input--inline"
                  value={item.title}
                  disabled={item.phase !== "queued" && item.phase !== "failed"}
                  onChange={(event) =>
                    updateItem(item.id, { title: event.target.value })
                  }
                  aria-label="Topic title"
                />
                <button
                  type="button"
                  className="teacher-upload-remove"
                  onClick={() => cancelItem(item)}
                >
                  Remove
                </button>
              </div>
              <p className="teacher-upload-file">{item.fileName}</p>
              <p className="teacher-upload-status">{item.message}</p>
              {(item.phase === "uploading" || item.percent > 0) &&
              item.phase !== "ready" ? (
                <div
                  className="teacher-upload-bar"
                  role="progressbar"
                  aria-valuenow={item.percent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <span style={{ width: `${item.percent}%` }} />
                </div>
              ) : null}
            </motion.li>
          ))}
        </AnimatePresence>
      </ul>
      {!queue.length ? (
        <p className="teacher-upload-empty">
          No videos yet — add a topic title and select one or more files.
        </p>
      ) : null}
    </motion.div>
  );

  return (
    <div className="teacher-upload-page">
      <div className="teacher-upload-glow" aria-hidden="true" />
      <div className="teacher-upload-shell">
        <div className="teacher-upload-brand">{BRAND.name}</div>
        {session?.sessionToken ? studioScreen : lockScreen}
      </div>
    </div>
  );
};

export default TeacherUpload;
