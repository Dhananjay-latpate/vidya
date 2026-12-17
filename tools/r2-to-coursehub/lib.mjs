import crypto from "node:crypto";

const normTitle = (title) => String(title ?? "").replace(/\s+/g, " ").trim();

const digitValue = (char) => {
  const code = char.codePointAt(0);
  if (code >= 0x30 && code <= 0x39) return code - 0x30;
  if (code >= 0x966 && code <= 0x96f) return code - 0x966;
  return null;
};

/** "13) ..." or "१३) ..." -> 13, otherwise null. */
export const parseTopicNumber = (title) => {
  const match = String(title ?? "").match(/^\s*([0-9\u0966-\u096f]+)\s*\)/u);
  if (!match) return null;
  let value = 0;
  for (const char of match[1]) value = value * 10 + digitValue(char);
  return value;
};

const ECONOMICS_PATTERN = /(अर्थ|विकास|उत्पन्न|Part_\d)/u;
const DEFAULT_EXCLUDE = /^\s*progress demo\s*$/i;

/**
 * Numbered titles ("5) ...") are the History course; the un-numbered
 * Marathi economics series is Economics. Anything else is left for review.
 */
export const classifySubject = (title) => {
  if (parseTopicNumber(title) !== null) return "History";
  if (ECONOMICS_PATTERN.test(String(title ?? ""))) return "Economics";
  return "Unsorted";
};

/** The app calls the Economics section "Economic". */
const SECTION_NAME = { History: "History", Economics: "Economic" };
const LESSON_PREFIX = { History: "hist", Economics: "eco" };

const uploadSequence = (row) => {
  const match = String(row.originalName ?? "").match(/^\s*(\d+)\b/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
};

const extensionOf = (key) => {
  const match = String(key).match(/\.([a-z0-9]+)$/i);
  return match ? `.${match[1].toLowerCase()}` : "";
};

/** Append a missing closing bracket, e.g. "राष्ट्रीय उत्पन्न (Part_01" */
export const balanceBrackets = (title) => {
  const text = normTitle(title);
  const open = (text.match(/\(/g) || []).length;
  const close = (text.match(/\)/g) || []).length;
  return open > close ? text + ")".repeat(open - close) : text;
};

/** Deterministic UUID-shaped token so re-runs produce the same download URL. */
export const downloadToken = (seed) => {
  const hex = crypto.createHash("sha1").update(String(seed)).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
};

export const parseLimits = (text) => {
  const limits = {};
  for (const part of String(text ?? "").split(",")) {
    const [name, value] = part.split("=").map((piece) => piece.trim());
    if (name && Number.isInteger(Number(value))) limits[name] = Number(value);
  }
  return limits;
};

/**
 * Pick one lecture per title (newest upload that still has a master in R2) and
 * drop re-uploads of the same video under a different title (same subject and
 * identical byte size).
 */
export const selectLectures = (rows, sizes, { exclude = DEFAULT_EXCLUDE, overrides = {} } = {}) => {
  const present = rows.filter(
    (row) =>
      row.objectKey && sizes.has(row.objectKey) && !exclude.test(String(row.title ?? "")),
  );
  const newestFirst = (a, b) => new Date(b.createdAt) - new Date(a.createdAt);
  const subjectOf = (row) =>
    overrides[row.id] || overrides[normTitle(row.title)] || classifySubject(row.title);

  const byTitle = new Map();
  for (const row of present) {
    const key = normTitle(row.title);
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push(row);
  }
  const superseded = [];
  const titleWinners = [];
  for (const group of byTitle.values()) {
    const ordered = [...group].sort(newestFirst);
    titleWinners.push(ordered[0]);
    superseded.push(...ordered.slice(1));
  }

  const bySize = new Map();
  for (const row of titleWinners) {
    const key = `${subjectOf(row)}|${sizes.get(row.objectKey)}`;
    if (!bySize.has(key)) bySize.set(key, []);
    bySize.get(key).push(row);
  }
  const keep = [];
  const duplicateOf = {};
  for (const group of bySize.values()) {
    const ordered = [...group].sort(newestFirst);
    keep.push(ordered[0]);
    for (const dup of ordered.slice(1)) {
      superseded.push(dup);
      duplicateOf[dup.objectKey] = ordered[0].id;
    }
  }

  const bySubject = new Map();
  for (const row of keep) {
    const subject = subjectOf(row);
    if (!bySubject.has(subject)) bySubject.set(subject, []);
    bySubject.get(subject).push(row);
  }
  for (const [subject, group] of bySubject) {
    group.sort((a, b) => {
      const na = parseTopicNumber(a.title);
      const nb = parseTopicNumber(b.title);
      if (na !== null && nb !== null && na !== nb) return na - nb;
      return uploadSequence(a) - uploadSequence(b) || newestFirst(b, a);
    });
    bySubject.set(subject, group);
  }

  const referenced = new Set(rows.map((row) => row.objectKey).filter(Boolean));
  return {
    bySubject,
    superseded: superseded.map((row) => row.objectKey),
    duplicateOf,
    unreferenced: [...sizes.keys()].filter((key) => !referenced.has(key)),
  };
};

/**
 * Turn the selected lectures into CourseHub lessons.
 *
 * Lesson ids and orderIndex depend only on the full ordered list, never on
 * `limits`, so publishing 3 now and the rest later yields the same ids.
 * History keeps its topic number as orderIndex; Economics continues after it.
 */
export const buildLessons = (
  source,
  { courseId, instructorId, bucket, limits = {}, orderOffset = 0, exclude, overrides } = {},
) => {
  const sizes = new Map(source.objects.map((o) => [o.key, o.size]));
  const urls = new Map(source.objects.map((o) => [o.key, o.url]));
  const selection = selectLectures(source.rows, sizes, { exclude, overrides });

  const historyCount = (selection.bySubject.get("History") || []).length;
  const all = [];
  for (const subject of ["History", "Economics"]) {
    const group = selection.bySubject.get(subject) || [];
    group.forEach((row, index) => {
      const topic = parseTopicNumber(row.title);
      const position = topic ?? index + 1;
      const label = String(position).padStart(2, "0");
      const lessonId = `${LESSON_PREFIX[subject]}_l${label}`;
      const orderIndex =
        orderOffset + (subject === "History" ? position : historyCount + index + 1);
      const ext = extensionOf(row.objectKey);
      const ts = Date.parse(row.createdAt) || 0;
      const storagePath = `lectures/${courseId}/${instructorId}/${lessonId}_${ts}${ext}`;
      const token = downloadToken(row.id);
      const title = balanceBrackets(row.title);
      all.push({
        lessonId,
        lectureId: row.id,
        subject,
        sectionName: SECTION_NAME[subject],
        orderIndex,
        title,
        summary: `${SECTION_NAME[subject]} lecture · ${title}`,
        fileName: `${title.replace(/[\\/]/g, "-")}${ext}`,
        bytes: sizes.get(row.objectKey),
        r2Key: row.objectKey,
        url: urls.get(row.objectKey) ?? null,
        contentType: ext === ".mkv" ? "video/x-matroska" : "video/mp4",
        uploadedAt: row.createdAt,
        storagePath,
        downloadToken: token,
        videoUrl: `https://firebasestorage.googleapis.com/v0/b/${bucket}/o/${encodeURIComponent(storagePath)}?alt=media&token=${token}`,
      });
    });
  }

  const taken = {};
  const items = all.filter((item) => {
    const limit = limits[item.sectionName];
    taken[item.sectionName] = (taken[item.sectionName] || 0) + 1;
    return limit === undefined || taken[item.sectionName] <= limit;
  });

  const ids = new Set();
  for (const item of items) {
    if (ids.has(item.lessonId)) throw new Error(`Duplicate lesson id ${item.lessonId}`);
    ids.add(item.lessonId);
  }

  return {
    items,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    available: Object.fromEntries(
      ["History", "Economic"].map((name) => [name, all.filter((i) => i.sectionName === name).length]),
    ),
    unsorted: (selection.bySubject.get("Unsorted") || []).map((row) => ({
      lectureId: row.id,
      title: row.title,
      r2Key: row.objectKey,
    })),
    superseded: selection.superseded,
    duplicateOf: selection.duplicateOf,
    unreferenced: selection.unreferenced,
  };
};

const encodeValue = (value) => {
  if (value === null || value === undefined) return { nullValue: null };
  if (value instanceof Date) return { timestampValue: value.toISOString() };
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (typeof value === "number") {
    return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
  }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(encodeValue) } };
  return { mapValue: { fields: encodeFields(value) } };
};

export const encodeFields = (object) =>
  Object.fromEntries(Object.entries(object).map(([key, value]) => [key, encodeValue(value)]));

export const decodeValue = (value) => {
  const [kind, inner] = Object.entries(value)[0];
  if (kind === "integerValue") return Number(inner);
  if (kind === "mapValue") return decodeFields(inner.fields || {});
  if (kind === "arrayValue") return (inner.values || []).map(decodeValue);
  if (kind === "nullValue") return null;
  return inner;
};

export const decodeFields = (fields) =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, decodeValue(value)]));

export const durationMinutes = (seconds) =>
  Math.min(600, Math.max(1, Math.ceil(Number(seconds) / 60) || 1));

export const withRetry = async (fn, { attempts = 3, baseMs = 2000, onRetry } = {}) => {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      lastError = error;
      if (attempt === attempts) break;
      onRetry?.(error, attempt);
      await new Promise((resolve) => setTimeout(resolve, baseMs * 2 ** (attempt - 1)));
    }
  }
  throw lastError;
};

export const runPool = async (items, concurrency, worker) => {
  const results = new Array(items.length);
  let next = 0;
  const lanes = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  });
  await Promise.all(lanes);
  return results;
};

/** R2 key for a lesson whose video was uploaded to Firebase Storage from the app. */
export const r2KeyForLesson = (lessonId, storagePath) => {
  const ext = String(storagePath).match(/\.([a-z0-9]+)$/i);
  return `lectures/fb_${lessonId}/master.${ext ? ext[1].toLowerCase() : "mp4"}`;
};

export const isFirebaseVideoUrl = (url) => /^https:\/\/firebasestorage\.googleapis\.com\//.test(String(url ?? ""));

/** Public r2.dev URL for an object key (each path segment encoded). */
export const publicR2Url = (base, key) => `${base.replace(/\/$/, "")}/${key.split("/").map(encodeURIComponent).join("/")}`;

export const isDriveVideoUrl = (url) => /^https:\/\/drive\.google\.com\//.test(String(url ?? ""));

export const driveFileId = (url) => (String(url ?? "").match(/\/d\/([A-Za-z0-9_\-]+)/) || [])[1] || null;

/** True for Cloudflare's shared, rate-limited public test address (pub-xxxx.r2.dev). */
export const isR2DevBase = (base) => /^https?:\/\/[^/]*\.r2\.dev(\/|$)/i.test(String(base ?? ""));
