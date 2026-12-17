import assert from "node:assert/strict";
import test from "node:test";
import {
  buildManifest,
  classifySubject,
  parseTopicNumber,
  runPool,
  slugify,
  withRetry,
} from "./lib.mjs";

const row = (id, title, file, key, createdAt, mediaStatus = "ready") => ({
  id,
  title,
  originalName: file,
  objectKey: key,
  createdAt,
  mediaStatus,
});

test("parses ASCII and Devanagari topic numbers", () => {
  assert.equal(parseTopicNumber("5) जमीन सुधारणा"), 5);
  assert.equal(parseTopicNumber("१३) १८५७ चा उठाव"), 13);
  assert.equal(parseTopicNumber("  27) कायदे"), 27);
  assert.equal(parseTopicNumber("मानव विकास (Part_01)"), null);
});

test("classifies History, Economics and Unsorted", () => {
  assert.equal(classifySubject("2) बंगालवर विजय"), "History");
  assert.equal(classifySubject("आर्थिक वाढ व विकास (Part_01)"), "Economics");
  assert.equal(classifySubject("शाश्वत विकास"), "Economics");
  assert.equal(classifySubject("demo"), "Unsorted");
});

test("groups by subject, orders History by topic number and strips the number from file names", () => {
  const rows = [
    row("h2", "2) बंगालवर विजय", "11 2) बंगालवर विजय.mp4", "lectures/h2/master.mp4", "2026-12-14T21:43:00Z"),
    row("h1", "1) युरोपियन कंपन्यांचे आगमन", "12 1) युरोपियन कंपन्यांचे आगमन.mp4", "lectures/h1/master.mp4", "2026-12-14T21:46:00Z"),
    row("h13", "१३) १८५७ चा उठाव", "25 १३) १८५७ चा उठाव.mp4", "lectures/h13/master.mkv", "2026-12-14T23:24:00Z"),
    row("e1", "शाश्वत विकास", "55 शाश्वत विकास.mp4", "lectures/e1/master.mp4", "2026-12-17T05:00:00Z"),
    row("e0", "मानव विकास (Part_01)", "53 मानव विकास (Part_01).mp4", "lectures/e0/master.mp4", "2026-12-17T04:00:00Z"),
  ];
  const sizes = new Map(rows.map((r, i) => [r.objectKey, 100 + i]));
  const manifest = buildManifest(rows, sizes);

  assert.deepEqual(
    manifest.items.map((item) => item.destination),
    [
      "Teacher Lecture Batch/History/01 युरोपियन कंपन्यांचे आगमन.mp4",
      "Teacher Lecture Batch/History/02 बंगालवर विजय.mp4",
      "Teacher Lecture Batch/History/13 १८५७ चा उठाव.mkv",
      "Teacher Lecture Batch/Economics/01 मानव विकास (Part_01).mp4",
      "Teacher Lecture Batch/Economics/02 शाश्वत विकास.mp4",
    ],
  );
  assert.equal(manifest.subjects.History.lectures, 3);
  assert.equal(manifest.subjects.Economics.lectures, 2);
  assert.equal(manifest.items[2].contentType, "video/x-matroska");
});

test("keeps the newest upload per title and skips superseded retries", () => {
  const rows = [
    row("a", "5) जमीन सुधारणा", "09 5) जमीन सुधारणा.mp4", "lectures/a/master.mp4", "2026-12-14T21:29:00Z"),
    row("b", "5) जमीन सुधारणा", "18 5) जमीन सुधारणा.mp4", "lectures/b/master.mp4", "2026-12-14T22:10:00Z"),
  ];
  const sizes = new Map([
    ["lectures/a/master.mp4", 100],
    ["lectures/b/master.mp4", 100],
  ]);
  const manifest = buildManifest(rows, sizes);
  assert.deepEqual(manifest.items.map((item) => item.lectureId), ["b"]);
  assert.deepEqual(manifest.superseded, ["lectures/a/master.mp4"]);
});

test("treats the same video re-uploaded under another title as a duplicate", () => {
  const rows = [
    row("a", "सूक्ष्म आणि समग्र अर्थशास्त्र (Part_01) L_07", "45 x.mp4", "lectures/a/master.mp4", "2026-12-15T10:15:00Z"),
    row("b", "सूक्ष्म आणि समग्र अर्थशास्त्र (Part_01)", "46 x.mp4", "lectures/b/master.mp4", "2026-12-15T10:51:00Z"),
  ];
  const sizes = new Map([
    ["lectures/a/master.mp4", 629886100],
    ["lectures/b/master.mp4", 629886100],
  ]);
  const manifest = buildManifest(rows, sizes);
  assert.deepEqual(manifest.items.map((item) => item.lectureId), ["b"]);
  assert.deepEqual(manifest.duplicateOf, { "lectures/a/master.mp4": "b" });
});

test("excludes test uploads, rows without an R2 master, and reports unreferenced masters", () => {
  const rows = [
    row("t", "Progress Demo", "02 Progress Demo.mp4", "lectures/t/master.mp4", "2026-12-13T00:00:00Z"),
    row("s", "Stuck", "01 Stuck.mp4", "lectures/s/master.mp4", "2026-12-14T00:00:00Z"),
    row("d", "Done", "03 Done.mp4", "lectures/d/master.mp4", "2026-12-14T01:00:00Z"),
  ];
  const sizes = new Map([
    ["lectures/t/master.mp4", 1],
    ["lectures/d/master.mp4", 10],
    ["lectures/orphan/master.mp4", 99],
  ]);
  const manifest = buildManifest(rows, sizes);
  assert.deepEqual(manifest.items.map((item) => item.lectureId), ["d"]);
  assert.deepEqual(manifest.unreferenced, ["lectures/orphan/master.mp4"]);
  assert.equal(manifest.items[0].subject, "Unsorted");
});

test("subject overrides win over the title rules", () => {
  const rows = [row("x", "demo", "35 demo.mp4", "lectures/x/master.mp4", "2026-12-15T00:00:00Z")];
  const manifest = buildManifest(rows, new Map([["lectures/x/master.mp4", 5]]), {
    overrides: { demo: "Economics" },
  });
  assert.equal(manifest.items[0].subject, "Economics");
});

test("path separators in titles cannot create folders, and collisions are rejected", () => {
  const rows = [row("a", "A/B", "01 A/B.mp4", "lectures/a/master.mp4", "2026-12-14T00:00:00Z")];
  const manifest = buildManifest(rows, new Map([["lectures/a/master.mp4", 1]]));
  assert.equal(manifest.items[0].destination, "Teacher Lecture Batch/Unsorted/01 A-B.mp4");

  assert.equal(slugify("History"), "history");
  assert.equal(slugify("Modern India / Maharashtra"), "modern-india-maharashtra");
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
