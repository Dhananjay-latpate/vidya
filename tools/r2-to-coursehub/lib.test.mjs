import assert from "node:assert/strict";
import test from "node:test";
import {
  balanceBrackets,
  buildLessons,
  classifySubject,
  decodeFields,
  downloadToken,
  durationMinutes,
  isR2DevBase,
  encodeFields,
  parseLimits,
  parseTopicNumber,
  runPool,
  withRetry,
} from "./lib.mjs";

const BUCKET = "demo.firebasestorage.app";
const base = { courseId: "course_1", instructorId: "UID1", bucket: BUCKET };

const row = (id, title, file, key, createdAt, mediaStatus = "failed") => ({
  id,
  title,
  originalName: file,
  objectKey: key,
  createdAt,
  mediaStatus,
});

const sourceFor = (rows, size = 100) => ({
  rows,
  objects: rows
    .filter((r) => r.objectKey)
    .map((r, i) => ({ key: r.objectKey, size: size + i, url: `https://r2.example/${r.id}` })),
});

const catalog = () => [
  row("h2", "2) बंगालवर विजय", "11 2) बंगालवर विजय.mp4", "lectures/h2/master.mp4", "2026-12-14T21:43:00Z"),
  row("h1", "1) युरोपियन कंपन्यांचे आगमन", "12 1) युरोपियन कंपन्यांचे आगमन.mp4", "lectures/h1/master.mp4", "2026-12-14T21:46:00Z"),
  row("h3", "३) महत्वाची युद्धे", "13 ३) महत्वाची युद्धे.mkv", "lectures/h3/master.mkv", "2026-12-14T21:48:00Z"),
  row("e2", "शाश्वत विकास", "55 शाश्वत विकास.mp4", "lectures/e2/master.mp4", "2026-12-17T05:00:00Z"),
  row("e1", "मानव विकास (Part_01", "53 मानव विकास (Part_01.mp4", "lectures/e1/master.mp4", "2026-12-17T04:00:00Z"),
  row("d", "demo", "35 demo.mp4", "lectures/d/master.mp4", "2026-12-15T06:00:00Z"),
  row("t", "Progress Demo", "02 Progress Demo.mp4", "lectures/t/master.mp4", "2026-12-13T13:00:00Z"),
];

test("parses ASCII and Devanagari topic numbers", () => {
  assert.equal(parseTopicNumber("5) जमीन सुधारणा"), 5);
  assert.equal(parseTopicNumber("१३) १८५७ चा उठाव"), 13);
  assert.equal(parseTopicNumber("मानव विकास (Part_01)"), null);
});

test("classifies History, Economics and Unsorted", () => {
  assert.equal(classifySubject("2) बंगालवर विजय"), "History");
  assert.equal(classifySubject("आर्थिक वाढ व विकास (Part_01)"), "Economics");
  assert.equal(classifySubject("demo"), "Unsorted");
});

test("balances a missing closing bracket and leaves other titles alone", () => {
  assert.equal(balanceBrackets("राष्ट्रीय उत्पन्न (Part_01"), "राष्ट्रीय उत्पन्न (Part_01)");
  assert.equal(balanceBrackets("कायदे (1773 ते 1853)"), "कायदे (1773 ते 1853)");
});

test("builds CourseHub lessons: ids, order, paths and playable URL", () => {
  const plan = buildLessons(sourceFor(catalog()), base);
  assert.deepEqual(
    plan.items.map((i) => [i.lessonId, i.orderIndex, i.sectionName]),
    [
      ["hist_l01", 1, "History"],
      ["hist_l02", 2, "History"],
      ["hist_l03", 3, "History"],
      ["eco_l01", 4, "Economic"],
      ["eco_l02", 5, "Economic"],
    ],
  );
  const first = plan.items[0];
  assert.match(first.storagePath, /^lectures\/course_1\/UID1\/hist_l01_\d+\.mp4$/);
  assert.equal(first.downloadToken, downloadToken("h1"));
  assert.ok(
    first.videoUrl.startsWith(
      `https://firebasestorage.googleapis.com/v0/b/${BUCKET}/o/${encodeURIComponent(first.storagePath)}?alt=media&token=`,
    ),
  );
  assert.equal(plan.items[2].contentType, "video/x-matroska");
  assert.match(plan.items[2].storagePath, /\.mkv$/);
  assert.equal(plan.items[3].title, "मानव विकास (Part_01)");
});

test("orderOffset continues numbering after the lessons already in a course", () => {
  const plan = buildLessons(sourceFor(catalog()), { ...base, orderOffset: 100 });
  assert.deepEqual(plan.items.map((i) => i.orderIndex), [101, 102, 103, 104, 105]);
});

test("excludes test uploads and reports Unsorted lectures instead of publishing them", () => {
  const plan = buildLessons(sourceFor(catalog()), base);
  assert.deepEqual(plan.unsorted.map((u) => u.title), ["demo"]);
  assert.equal(plan.items.some((i) => /demo/i.test(i.title)), false);
});

test("limits publish only the first N per section and keep ids/order stable", () => {
  const all = buildLessons(sourceFor(catalog()), base);
  const pilot = buildLessons(sourceFor(catalog()), { ...base, limits: { History: 2, Economic: 1 } });
  assert.deepEqual(pilot.items.map((i) => i.lessonId), ["hist_l01", "hist_l02", "eco_l01"]);
  for (const item of pilot.items) {
    const same = all.items.find((i) => i.lessonId === item.lessonId);
    assert.equal(item.orderIndex, same.orderIndex);
    assert.equal(item.storagePath, same.storagePath);
    assert.equal(item.videoUrl, same.videoUrl);
  }
  assert.deepEqual(pilot.available, { History: 3, Economic: 2 });
});

test("keeps the newest upload per title and drops same-size re-uploads under another title", () => {
  const rows = [
    row("a", "5) जमीन सुधारणा", "09 x.mp4", "lectures/a/master.mp4", "2026-12-14T21:29:00Z"),
    row("b", "5) जमीन सुधारणा", "18 x.mp4", "lectures/b/master.mp4", "2026-12-14T22:10:00Z"),
    row("c", "सूक्ष्म अर्थशास्त्र (Part_01) L_07", "45 y.mp4", "lectures/c/master.mp4", "2026-12-15T10:15:00Z"),
    row("d", "सूक्ष्म अर्थशास्त्र (Part_01)", "46 y.mp4", "lectures/d/master.mp4", "2026-12-15T10:51:00Z"),
  ];
  const source = {
    rows,
    objects: [
      { key: "lectures/a/master.mp4", size: 100, url: "u" },
      { key: "lectures/b/master.mp4", size: 100, url: "u" },
      { key: "lectures/c/master.mp4", size: 777, url: "u" },
      { key: "lectures/d/master.mp4", size: 777, url: "u" },
    ],
  };
  const plan = buildLessons(source, base);
  assert.deepEqual(plan.items.map((i) => i.lectureId), ["b", "d"]);
  assert.equal(plan.superseded.length, 2);
  assert.deepEqual(plan.duplicateOf, { "lectures/c/master.mp4": "d" });
});

test("skips rows whose master is not in R2 and reports unreferenced masters", () => {
  const rows = [
    row("s", "1) Stuck", "01 s.mp4", "lectures/s/master.mp4", "2026-12-14T00:00:00Z"),
    row("d", "2) Done", "03 d.mp4", "lectures/d/master.mp4", "2026-12-14T01:00:00Z"),
  ];
  const source = {
    rows,
    objects: [
      { key: "lectures/d/master.mp4", size: 10, url: "u" },
      { key: "lectures/orphan/master.mp4", size: 99, url: "u" },
    ],
  };
  const plan = buildLessons(source, base);
  assert.deepEqual(plan.items.map((i) => i.lectureId), ["d"]);
  assert.deepEqual(plan.unreferenced, ["lectures/orphan/master.mp4"]);
});

test("parses limits and computes duration minutes within the app's 1..600 range", () => {
  assert.deepEqual(parseLimits("History=3,Economic=3"), { History: 3, Economic: 3 });
  assert.deepEqual(parseLimits(""), {});
  assert.equal(durationMinutes(0), 1);
  assert.equal(durationMinutes(61), 2);
  assert.equal(durationMinutes(60 * 700), 600);
});

test("Firestore value encoding round-trips the field types the app validates", () => {
  const date = new Date("2026-12-17T00:00:00.000Z");
  const fields = { n: 5, f: false, s: "x", t: date, list: ["a", "b"], nested: { k: 1 } };
  const encoded = encodeFields(fields);
  assert.deepEqual(encoded.n, { integerValue: "5" });
  assert.deepEqual(encoded.t, { timestampValue: date.toISOString() });
  const decoded = decodeFields(encoded);
  assert.equal(decoded.n, 5);
  assert.equal(decoded.f, false);
  assert.deepEqual(decoded.list, ["a", "b"]);
  assert.deepEqual(decoded.nested, { k: 1 });
});

test("withRetry retries then succeeds, and gives up after the last attempt", async () => {
  let calls = 0;
  const value = await withRetry(
    async () => {
      calls += 1;
      if (calls < 3) throw new Error("flaky");
      return "ok";
    },
    { baseMs: 1 },
  );
  assert.equal(value, "ok");
  await assert.rejects(
    withRetry(async () => { throw new Error("always"); }, { attempts: 2, baseMs: 1 }),
    /always/,
  );
});

test("runPool respects the concurrency limit", async () => {
  let active = 0;
  let peak = 0;
  await runPool([1, 2, 3, 4, 5, 6], 2, async () => {
    active += 1;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 5));
    active -= 1;
  });
  assert.equal(peak, 2);
});

test("recognises the shared r2.dev test address so it is never used for students", () => {
  assert.equal(isR2DevBase("https://pub-6cb3c6615db745488af6bf52c35f9dd0.r2.dev"), true);
  assert.equal(isR2DevBase("https://pub-6cb3c6615db745488af6bf52c35f9dd0.r2.dev/lectures/x"), true);
  assert.equal(isR2DevBase("https://videos.example.org"), false);
  assert.equal(isR2DevBase(""), false);
});
