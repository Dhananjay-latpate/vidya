#!/usr/bin/env node
/**
 * Practical scale readiness + load-proof helper.
 *
 * Usage:
 *   BASE_URL=https://academy-ui-preview-production.up.railway.app \
 *     node scripts/prove-scale.mjs
 *
 * Writes docs/load-test-reports/YYYY-MM-DD-readiness.md and exits 0/1.
 */
import { mkdir, writeFile } from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const BASE_URL = String(process.env.BASE_URL || "").replace(/\/$/, "");

if (!BASE_URL) {
  console.error("Set BASE_URL to the staging/production origin");
  process.exit(2);
}

const today = new Date().toISOString().slice(0, 10);
const outDir = path.join(root, "docs", "load-test-reports");
const outFile = path.join(outDir, `${today}-readiness.md`);

const fetchJson = async (url) => {
  const res = await fetch(url, { redirect: "follow" });
  const text = await res.text();
  let body = null;
  try {
    body = JSON.parse(text);
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  return { status: res.status, body };
};

const checks = [];
const add = (name, pass, detail) => {
  checks.push({ name, pass: Boolean(pass), detail: detail || "" });
};

const { status, body } = await fetchJson(`${BASE_URL}/api/health`);
add("health HTTP 200", status === 200, `status=${status}`);
add("health.ok", body?.ok === true, JSON.stringify(body?.ok));
add(
  "Postgres dialect",
  body?.dialect === "postgres",
  `dialect=${body?.dialect}`,
);
add(
  "Object storage enabled",
  body?.features?.objectStorage === true,
  `objectStorage=${body?.features?.objectStorage}`,
);
add(
  "CDN configured (hls-cdn ready)",
  body?.features?.cdnConfigured === true,
  `cdnConfigured=${body?.features?.cdnConfigured}; preferred=${body?.playback?.preferredModeWhenReady}`,
);
add(
  "Dedicated media worker preferred",
  body?.features?.mediaWorkerInline === false,
  `mediaWorkerInline=${body?.features?.mediaWorkerInline}`,
);
add(
  "Not Stream mock in this environment",
  body?.features?.streamDevMock !== true,
  `streamMode=${body?.features?.streamMode}`,
);

const warnings = body?.scale?.warnings || [];
const herdReady = body?.scale?.readyForHerdLoadTest === true;
add(
  "readyForHerdLoadTest",
  herdReady,
  herdReady
    ? "CDN + Postgres + storage look ready for S2 herd"
    : `blocked by: ${warnings.join(" | ") || "unknown"}`,
);

const passed = checks.filter((c) => c.pass).length;
const failed = checks.filter((c) => !c.pass).length;

const md = `# Scale readiness — ${today}

## Target
- Environment: \`${BASE_URL}\`
- Claim: ~5,000 registered users; validate concurrent herd after CDN cutover
- Commit: _(fill after git rev-parse)_

## Automated checks (\`scripts/prove-scale.mjs\`)

| Check | Result | Detail |
| --- | --- | --- |
${checks
  .map(
    (c) =>
      `| ${c.name} | ${c.pass ? "PASS" : "FAIL"} | ${String(c.detail).replace(/\|/g, "/")} |`,
  )
  .join("\n")}

**Summary:** ${passed} passed, ${failed} failed.

## Health snapshot

\`\`\`json
${JSON.stringify(body, null, 2)}
\`\`\`

## Practical load sequence (staging)

Run only after the FAIL rows above are fixed (or knowingly accepted for a partial control-plane run).

\`\`\`bash
export BASE_URL="${BASE_URL}"
export K6_USERNAME=...
export K6_PASSWORD=...
export K6_LECTURE_ID=...   # Cloud HLS / ready lecture
export K6_COURSE_ID=...

# L0 smoke — control plane
K6_VUS=20 K6_DURATION=2m npm run load:api

# L1 — authorize bell
K6_VUS=100 K6_RAMP=60s K6_HOLD=2m npm run load:bell

# L2 — HLS / CDN segments (set K6_REQUIRE_CDN=true after CDN cutover)
K6_VUS=50 K6_DURATION=10m npm run load:hls
K6_REQUIRE_CDN=true K6_VUS=50 npm run load:hls   # hard fail unless mode=hls-cdn

# Ramp toward 5k only on staging with CDN proof (see docs/load-testing-5k.md §6)
\`\`\`

## Sign-off

- [ ] Engineering: control-plane SLOs met at target stage
- [ ] Engineering: CDN byte hit ≥ 90% (Cloudflare analytics) for herd stage
- [ ] Ops: Railway video egress negligible vs CDN
- [ ] Product: canary cohort before full open
`;

await mkdir(outDir, { recursive: true });
await writeFile(outFile, md, "utf8");
console.log(`Wrote ${path.relative(root, outFile)}`);
console.log(`Passed ${passed}/${checks.length}`);
for (const c of checks) {
  console.log(`${c.pass ? "PASS" : "FAIL"}  ${c.name} — ${c.detail}`);
}

process.exit(failed > 0 ? 1 : 0);
