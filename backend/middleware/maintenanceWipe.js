/** One-shot handover wipe; requires MAINTENANCE_WIPE_TOKEN on the server. */
export const maintenanceWipeAuth = (req, res, next) => {
  const expected = process.env.MAINTENANCE_WIPE_TOKEN?.trim();
  if (!expected) {
    return res.status(503).json({
      message: "MAINTENANCE_WIPE_TOKEN is not configured on this server",
    });
  }
  const provided = String(req.headers["x-maintenance-wipe-token"] || "").trim();
  if (provided && provided === expected) {
    return next();
  }
  return res.status(403).json({ message: "Invalid maintenance token" });
};

/** Staging-only load-test bootstrap; requires LOADTEST_BOOTSTRAP_TOKEN. */
export const loadtestBootstrapAuth = (req, res, next) => {
  const expected = process.env.LOADTEST_BOOTSTRAP_TOKEN?.trim();
  if (!expected) {
    return res.status(503).json({
      message: "LOADTEST_BOOTSTRAP_TOKEN is not configured on this server",
    });
  }
  const provided = String(
    req.headers["x-loadtest-bootstrap-token"] || "",
  ).trim();
  if (provided && provided === expected) {
    return next();
  }
  return res.status(403).json({ message: "Invalid loadtest bootstrap token" });
};