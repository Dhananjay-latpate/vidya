import http from "k6/http";
import { check, sleep } from "k6";

const BASE_URL = __ENV.BASE_URL;
const USERNAME = __ENV.K6_USERNAME;
const PASSWORD = __ENV.K6_PASSWORD;
const LECTURE_ID = __ENV.K6_LECTURE_ID;
const COURSE_ID = __ENV.K6_COURSE_ID || "";
const VUS = Number(__ENV.K6_VUS || 100);
const DURATION = __ENV.K6_DURATION || "5m";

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
        { duration: "2m", target: Math.min(VUS, 50) },
        { duration: "3m", target: VUS },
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

  // Playback metadata (legacy qualities path; replace with authorize-only when CDN ships).
  const qualitiesRes = http.get(
    `${BASE_URL}/api/course/qualities/${LECTURE_ID}`,
    { headers, tags: { name: "qualities" } },
  );
  check(qualitiesRes, {
    "qualities 200": (r) => r.status === 200,
  });

  // Placeholder "authorize" — same endpoint family until signed-URL route exists.
  http.get(`${BASE_URL}/api/course/qualities/${LECTURE_ID}`, {
    headers,
    tags: { name: "authorize" },
  });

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