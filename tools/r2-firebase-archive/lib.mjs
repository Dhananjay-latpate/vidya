const clean = (value) =>
  String(value ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/\u0000-\u001f]/g, "-")
    .trim();

const normTitle = (title) => String(title ?? "").replace(/\s+/g, " ").trim();

/**
 * Pick one lecture per title (the newest upload that still has a master in R2)
 * and compute its destination path in the Firebase bucket.
 *
 * `rows`: [{ id, title, originalName, sectionName, objectKey, createdAt }]
 * `sizes`: Map<objectKey, bytes> for objects that exist in R2.
 */
export const buildManifest = (rows, sizes, { prefix = "Teacher Lecture Batch" } = {}) => {
  const present = rows.filter((row) => row.objectKey && sizes.has(row.objectKey));
  const groups = new Map();
  for (const row of present) {
    const key = normTitle(row.title);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(row);
  }

  const keep = [];
  const superseded = [];
  for (const group of groups.values()) {
    const ordered = [...group].sort(
      (a, b) => new Date(a.createdAt) - new Date(b.createdAt),
    );
    keep.push(ordered[ordered.length - 1]);
    superseded.push(...ordered.slice(0, -1));
  }

  const items = keep
    .sort((a, b) => String(a.originalName).localeCompare(String(b.originalName)))
    .map((row) => ({
      lectureId: row.id,
      title: row.title,
      r2Key: row.objectKey,
      bytes: sizes.get(row.objectKey),
      destination: `${prefix}/${clean(row.sectionName || "Section")}/${clean(
        row.originalName || row.title,
      )}`,
    }));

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
    superseded: superseded.map((row) => row.objectKey),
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
