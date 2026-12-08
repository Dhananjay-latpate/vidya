import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";

const BASE_URL = __ENV.BASE_URL;
const USERNAME = __ENV.K6_USERNAME;
const PASSWORD = __ENV.K6_PASSWORD;
const LECTURE_ID = __ENV.K6_LECTURE_ID;
const COURSE_ID = __ENV.K6_COURSE_ID || "";
const VUS = Number(__ENV.K6_VUS || 100);
const DURATION = __ENV.K6_DURATION || "5m";
const RAMP = __ENV.K6_RAMP || "2m";

const grantMode = new Counter("playback_grant_mode");
const grantDuration = new Trend("playback_grant_ms", true);

if (!BASE_URL || !USERNAME || !PASSWORD || !LECTURE_ID) {
  throw new Error(
    "Set BASE_URL, K6_USERNAME, K6_PASSWORD, and K6_LECTURE_ID",
  );
}

export const options = {
  scenarios: {
    control_plane: {
      executor: "ramping-vus",
      startVUs: 0,
      stages: [
        { duration: RAMP, target: Math.min(VUS, Math.max(10, Math.floor(VUS / 4))) },
        { duration: "1m", target: VUS },
        { duration: DURATION, target: VUS },
        { duration: "1m", target: 0 },
      ],
      gracefulRampDown: "30s",
    },
  },
  thresholds: {
    http_req_failed: ["rate<0.005"],
    http_req_duration: ["p(95)<800"],
    "http_req_duration{name:authorize}": ["p(95)<300"],
    "http_req_duration{name:progress}": ["p(95)<400"],
    "http_req_duration{name:login}": ["p(95)<800"],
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
    if (eq > 0) {
      jar[part.slice(0, eq)] = part.slice(eq + 1);
    }
  }
  return jar;
}

function cookieHeader(jar) {
  return Object.entries(jar)
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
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
  const ok = check(res, {
    "login status 200": (r) => r.status === 200,
  });
  if (!ok) return null;
  return parseCookies(res);
}

export default function () {
  const jar = login();
  if (!jar || !Object.keys(jar).length) {
    sleep(1);
    return;
  }

  const headers = {
    Cookie: cookieHeader(jar),
    "Content-Type": "application/json",
  };

  const grantRes = http.post(
    `${BASE_URL}/api/course/playback/grant`,
    JSON.stringify({ lectureId: LECTURE_ID }),
    { headers, tags: { name: "authorize" } },
  );
  grantDuration.add(grantRes.timings.duration);
  const grantOk = check(grantRes, {
    "grant 200": (r) => r.status === 200,
    "grant has mode": (r) => {
      try {
        return Boolean(r.json("mode"));
      } catch {
        return false;
      }
    },
  });
  if (grantOk) {
    try {
      grantMode.add(1, { mode: String(grantRes.json("mode") || "unknown") });
    } catch {
      grantMode.add(1, { mode: "unknown" });
    }
  }

  const progressRes = http.post(
    `${BASE_URL}/api/course/progress/watchtime`,
    JSON.stringify({
      seconds: 20,
      lectureId: LECTURE_ID,
      courseId: COURSE_ID,
      progress: 0.05,
    }),
    { headers, tags: { name: "progress" } },
  );
  check(progressRes, {
    "progress accepted": (r) => r.status >= 200 && r.status < 300,
  });

  const homeRes = http.get(`${BASE_URL}/api/home/`, {
    headers,
    tags: { name: "home" },
  });
  check(homeRes, {
    "home 200": (r) => r.status === 200,
  });

  sleep(20);
}
