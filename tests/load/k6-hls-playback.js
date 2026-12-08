/**
 * Data-plane harness: authorize → master/variant m3u8 → segment loop.
 * For CDN offload proof, grants must return mode=hls-cdn and BASE_URL
 * students use for API only — segments hit the CDN host in the grant.
 *
 * Practical staging defaults to low VUs; ramp via K6_VUS / stages.
 */
import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Rate, Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL;
const USERNAME = __ENV.K6_USERNAME;
const PASSWORD = __ENV.K6_PASSWORD;
const LECTURE_ID = __ENV.K6_LECTURE_ID;
const VUS = Number(__ENV.K6_VUS || 50);
const DURATION = __ENV.K6_DURATION || "10m";
const SEGMENTS_PER_LOOP = Number(__ENV.K6_SEGMENTS || 8);
const REQUIRE_CDN = String(__ENV.K6_REQUIRE_CDN || "false").toLowerCase() === "true";

const segmentBytes = new Counter("hls_segment_bytes");
const segmentFail = new Rate("hls_segment_fail");
const grantModeCounter = new Counter("hls_grant_mode");
const ttffApprox = new Trend("hls_ttff_approx_ms", true);

if (!BASE_URL || !USERNAME || !PASSWORD || !LECTURE_ID) {
  throw new Error(
    "Set BASE_URL, K6_USERNAME, K6_PASSWORD, and K6_LECTURE_ID",
  );
}

export const options = {
  scenarios: {
    playback: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: "2m", target: Math.min(VUS, 25) },
        { duration: "2m", target: VUS },
        { duration: DURATION, target: VUS },
        { duration: "1m", target: 0 },
      ],
      gracefulRampDown: "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.02"],
    hls_segment_fail: ["rate<0.02"],
    "http_req_duration{name:authorize}": ["p(95)<500"],
    "http_req_duration{name:segment}": ["p(95)<1500"],
  },
};

function parseCookies(res) {
  const jar = {};
  const setCookie = res.headers["Set-Cookie"];
  if (!setCookie) return jar;
  const lines = Array.isArray(setCookie) ? setCookie : [setCookie];
  for (const line of lines) {
    const part = line.split(";")[0];
    const eq = part.indexOf("=");
    if (eq > 0) jar[part.slice(0, eq)] = part.slice(eq + 1);
  }
  return jar;
}

function cookieHeader(jar) {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

function absoluteUrl(base, maybeRelative) {
  if (!maybeRelative) return null;
  if (/^https?:\/\//i.test(maybeRelative)) return maybeRelative;
  try {
    return new URL(maybeRelative, base).toString();
  } catch {
    return null;
  }
}

function playlistEntries(body) {
  return String(body || "")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
}

function login() {
  const res = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ username: USERNAME, password: PASSWORD }),
    {
      headers: { "Content-Type": "application/json" },
      tags: { name: "login" },
    },
  );
  if (res.status !== 200) return null;
  return parseCookies(res);
}

export default function () {
  const jar = login();
  if (!jar) {
    sleep(1);
    return;
  }
  const headers = {
    Cookie: cookieHeader(jar),
    "Content-Type": "application/json",
  };

  const started = Date.now();
  const grantRes = http.post(
    `${BASE_URL}/api/course/playback/grant`,
    JSON.stringify({ lectureId: LECTURE_ID }),
    { headers, tags: { name: "authorize" } },
  );
  if (
    !check(grantRes, {
      "grant 200": (r) => r.status === 200,
    })
  ) {
    sleep(1);
    return;
  }

  let grant;
  try {
    grant = grantRes.json();
  } catch {
    sleep(1);
    return;
  }

  grantModeCounter.add(1, { mode: String(grant.mode || "unknown") });
  if (REQUIRE_CDN && grant.mode !== "hls-cdn") {
    check(null, {
      "require hls-cdn mode": () => false,
    });
    sleep(1);
    return;
  }

  const masterUrl = grant.manifestUrl;
  if (!masterUrl) {
    sleep(1);
    return;
  }

  const masterFull = absoluteUrl(BASE_URL, masterUrl);
  const masterRes = http.get(masterFull, {
    tags: { name: "manifest" },
  });
  if (
    !check(masterRes, {
      "master m3u8 200": (r) => r.status === 200,
    })
  ) {
    sleep(1);
    return;
  }

  const variants = playlistEntries(masterRes.body);
  const variantPath = variants[0];
  const variantUrl = absoluteUrl(masterFull, variantPath);
  if (!variantUrl) {
    sleep(1);
    return;
  }

  const variantRes = http.get(variantUrl, { tags: { name: "variant" } });
  if (
    !check(variantRes, {
      "variant m3u8 200": (r) => r.status === 200,
    })
  ) {
    sleep(1);
    return;
  }

  const segments = playlistEntries(variantRes.body).slice(0, SEGMENTS_PER_LOOP);
  let firstSegmentDone = false;
  for (const seg of segments) {
    const segUrl = absoluteUrl(variantUrl, seg);
    if (!segUrl) continue;
    const segRes = http.get(segUrl, { tags: { name: "segment" } });
    const ok = segRes.status === 200;
    segmentFail.add(!ok);
    if (ok) {
      segmentBytes.add(segRes.body ? segRes.body.length : 0);
      if (!firstSegmentDone) {
        ttffApprox.add(Date.now() - started);
        firstSegmentDone = true;
      }
    }
    // ~2 Mbps pacing for 4s segments ≈ sleep near segment duration
    sleep(Number(__ENV.K6_SEGMENT_SLEEP || 2));
  }

  sleep(5);
}
