/**
 * S5 — class-start authorize burst (playback/grant only).
 * Practical staging: start with K6_VUS=100–500 before 5k.
 */
import http from "k6/http";
import { check, sleep } from "k6";
import { Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL;
const USERNAME = __ENV.K6_USERNAME;
const PASSWORD = __ENV.K6_PASSWORD;
const LECTURE_ID = __ENV.K6_LECTURE_ID;
const VUS = Number(__ENV.K6_VUS || 500);
const RAMP = __ENV.K6_RAMP || "60s";
const HOLD = __ENV.K6_HOLD || "2m";

const grantMs = new Trend("authorize_bell_ms", true);

if (!BASE_URL || !USERNAME || !PASSWORD || !LECTURE_ID) {
  throw new Error(
    "Set BASE_URL, K6_USERNAME, K6_PASSWORD, and K6_LECTURE_ID",
  );
}

export const options = {
  scenarios: {
    bell: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: RAMP, target: VUS },
        { duration: HOLD, target: VUS },
        { duration: "30s", target: 0 },
      ],
      gracefulRampDown: "15s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.01"],
    "http_req_duration{name:authorize}": ["p(95)<500"],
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

export default function () {
  const loginRes = http.post(
    `${BASE_URL}/api/auth/login`,
    JSON.stringify({ username: USERNAME, password: PASSWORD }),
    {
      headers: { "Content-Type": "application/json" },
      tags: { name: "login" },
    },
  );
  if (loginRes.status !== 200) {
    sleep(0.5);
    return;
  }
  const cookie = cookieHeader(parseCookies(loginRes));

  const res = http.post(
    `${BASE_URL}/api/course/playback/grant`,
    JSON.stringify({ lectureId: LECTURE_ID }),
    {
      headers: {
        Cookie: cookie,
        "Content-Type": "application/json",
      },
      tags: { name: "authorize" },
    },
  );
  grantMs.add(res.timings.duration);
  check(res, {
    "grant 200": (r) => r.status === 200 || r.status === 429,
    "grant mode or rate-limited": (r) => {
      if (r.status === 429) return true;
      try {
        return Boolean(r.json("mode"));
      } catch {
        return false;
      }
    },
  });
  sleep(0.2);
}
