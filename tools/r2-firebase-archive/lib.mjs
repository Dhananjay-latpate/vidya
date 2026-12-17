const clean = (value) =>
  String(value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/\u0000-\u001f]/g, "-")
    .trim();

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

const stripTopicPrefix = (title) =>
  String(title ?? "").replace(/^\s*[0-9\u0966-\u096f]+\s*\)\s*/u, "");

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

const uploadSequence = (row) => {
  const match = String(row.originalName ?? "").match(/^\s*(\d+)\b/);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
};

const extensionOf = (key) => {
  const match = String(key).match(/\.([a-z0-9]+)$/i);
  return match ? `.${match[1].toLowerCase()}` : "";
};

export const slugify = (value) =>
  String(value ?? "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "");

/**
 * Pick one lecture per title (newest upload that still has a master in R2),
 * drop re-uploads of the same video under a different title (same subject and
 * identical byte size), group by subject and compute destination paths.
 *
 * `rows`: [{ id, title, originalName, objectKey, createdAt, mediaStatus }]
 * `sizes`: Map<objectKey, bytes> for objects that exist in R2.
 */
export const buildManifest = (
  rows,
  sizes,
  { prefix = "Teacher Lecture Batch", exclude = DEFAULT_EXCLUDE, overrides = {} } = {},
) => {
  const present = rows.filter(
    (row) =>
      row.objectKey && sizes.has(row.objectKey) && !exclude.test(String(row.title ?? "")),
  );

  const byTitle = new Map();
  for (const row of present) {
    const key = normTitle(row.title);
    if (!byTitle.has(key)) byTitle.set(key, []);
    byTitle.get(key).push(row);
  }

  const newestFirst = (a, b) => new Date(b.createdAt) - new Date(a.createdAt);
  const superseded = [];
  const titleWinners = [];
  for (const group of byTitle.values()) {
    const ordered = [...group].sort(newestFirst);
    titleWinners.push(ordered[0]);
    superseded.push(...ordered.slice(1));
  }

  const subjectOf = (row) =>
    overrides[row.id] || overrides[normTitle(row.title)] || classifySubject(row.title);

  const bySizeInSubject = new Map();
  for (const row of titleWinners) {
    const key = `${subjectOf(row)}|${sizes.get(row.objectKey)}`;
    if (!bySizeInSubject.has(key)) bySizeInSubject.set(key, []);
    bySizeInSubject.get(key).push(row);
  }
  const keep = [];
  const duplicateOf = new Map();
  for (const group of bySizeInSubject.values()) {
    const ordered = [...group].sort(newestFirst);
    keep.push(ordered[0]);
    for (const dup of ordered.slice(1)) {
      superseded.push(dup);
      duplicateOf.set(dup.objectKey, ordered[0].id);
    }
  }

  const bySubject = new Map();
  for (const row of keep) {
    const subject = subjectOf(row);
    if (!bySubject.has(subject)) bySubject.set(subject, []);
    bySubject.get(subject).push(row);
  }

  const items = [];
  for (const [subject, group] of bySubject) {
    const ordered = [...group].sort((a, b) => {
      const na = parseTopicNumber(a.title);
      const nb = parseTopicNumber(b.title);
      if (na !== null && nb !== null && na !== nb) return na - nb;
      return uploadSequence(a) - uploadSequence(b) || newestFirst(b, a);
    });
    ordered.forEach((row, index) => {
      const topic = parseTopicNumber(row.title);
      const order = topic ?? index + 1;
      const label = String(order).padStart(2, "0");
      items.push({
        lectureId: row.id,
        title: normTitle(row.title),
        subject,
        order,
        topicNumber: topic,
        originalName: row.originalName ?? null,
        sourceStatus: row.mediaStatus ?? null,
        uploadedAt: row.createdAt ?? null,
        r2Key: row.objectKey,
        bytes: sizes.get(row.objectKey),
        contentType: /\.mkv$/i.test(row.objectKey) ? "video/x-matroska" : "video/mp4",
        destination: `${prefix}/${subject}/${label} ${clean(normTitle(stripTopicPrefix(row.title)))}${extensionOf(row.objectKey)}`,
      });
    });
  }

  const seen = new Set();
  for (const item of items) {
    if (seen.has(item.destination)) {
      throw new Error(`Destination collision: ${item.destination}`);
    }
    seen.add(item.destination);
  }

  const referenced = new Set(rows.map((row) => row.objectKey).filter(Boolean));
  const unreferenced = [...sizes.keys()].filter((key) => !referenced.has(key));

  return {
    items,
    totalBytes: items.reduce((sum, item) => sum + item.bytes, 0),
    subjects: Object.fromEntries(
      [...bySubject].map(([subject, group]) => [
        subject,
        {
          lectures: group.length,
          bytes: group.reduce((sum, row) => sum + sizes.get(row.objectKey), 0),
        },
      ]),
    ),
    superseded: superseded.map((row) => row.objectKey),
    duplicateOf: Object.fromEntries(duplicateOf),
    unreferenced,
  };
};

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
