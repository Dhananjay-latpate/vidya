/**
 * Cross-dialect helpers (SQLite vs Postgres).
 */

/** YYYY-MM-DD at local midnight, N days before today. */
export const dateOnOrAfterDaysAgo = (daysAgo) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
};

/**
 * SQLite uses LIMIT -1 for "no limit"; Postgres rejects negative LIMIT.
 * @returns {number|undefined}
 */
export const parseListLimit = (raw) => {
  if (raw === undefined || raw === null || raw === "") {
    return undefined;
  }
  const n = parseInt(String(raw), 10);
  if (!Number.isFinite(n) || n < 1) {
    return undefined;
  }
  return n;
};