/**
 * Lightweight in-process rate limiter (per key). Suitable for a single API
 * replica; for multi-replica production, put Cloudflare WAF / rate rules in
 * front and keep these as defense-in-depth.
 */

const buckets = new Map();

const pruneExpired = (now) => {
  if (buckets.size < 5000) return;
  for (const [key, entry] of buckets) {
    if (entry.resetAt <= now) buckets.delete(key);
  }
};

export const createRateLimiter = ({
  windowMs = 60_000,
  max = 60,
  keyPrefix = "rl",
  message = "Too many requests",
} = {}) => {
  const window = Math.max(1000, Number(windowMs) || 60_000);
  // max <= 0 disables the limiter (useful for staging load proofs).
  const rawMax = Number(max);
  const limit = Number.isFinite(rawMax) ? rawMax : 60;

  return (req, res, next) => {
    if (limit <= 0) return next();
    const identity =
      req.user?.id ||
      req.ip ||
      req.headers["x-forwarded-for"]?.toString().split(",")[0]?.trim() ||
      "anon";
    const key = `${keyPrefix}:${identity}`;
    const now = Date.now();
    pruneExpired(now);

    let entry = buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + window };
      buckets.set(key, entry);
    }

    entry.count += 1;
    const remaining = Math.max(0, limit - entry.count);
    res.setHeader("X-RateLimit-Limit", String(limit));
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader(
      "X-RateLimit-Reset",
      String(Math.ceil(entry.resetAt / 1000)),
    );

    if (entry.count > limit) {
      res.setHeader(
        "Retry-After",
        String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))),
      );
      return res.status(429).json({ error: message });
    }
    return next();
  };
};

/** Test helper */
export const __resetRateLimitBuckets = () => {
  buckets.clear();
};
