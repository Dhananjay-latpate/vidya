import assert from "node:assert/strict";
import test from "node:test";
import { buildManifest, runPool, withRetry } from "./lib.mjs";

const row = (id, title, file, key, createdAt, sectionName = "Introduction") => ({
  id,
  title,
  originalName: file,
  objectKey: key,
  createdAt,
  sectionName,
});

test("keeps the newest upload per title and skips superseded retries", () => {
  const rows = [
    row("a", "5) जमीन सुधारणा", "09 5) जमीन सुधारणा.mp4", "lectures/a/master.mp4", "2026-12-14T21:29:00Z"),
    row("b", "5) जमीन सुधारणा", "18 5) जमीन सुधारणा.mp4", "lectures/b/master.mp4", "2026-12-14T22:10:00Z"),
    row("c", "Other", "20 Other.mkv", "lectures/c/master.mkv", "2026-12-15T10:00:00Z"),
  ];
  const sizes = new Map([
    ["lectures/a/master.mp4", 100],
    ["lectures/b/master.mp4", 100],
    ["lectures/c/master.mkv", 50],
  ]);
  const manifest = buildManifest(rows, sizes);
  assert.deepEqual(
    manifest.items.map((item) => item.lectureId),
    ["b", "c"],
  );
  assert.deepEqual(manifest.superseded, ["lectures/a/master.mp4"]);
  assert.equal(manifest.totalBytes, 150);
  assert.equal(manifest.items[0].destination, "Teacher Lecture Batch/Introduction/18 5) जमीन सुधारणा.mp4");
});

test("ignores rows whose master is not in R2 and reports unreferenced masters", () => {
  const rows = [
    row("a", "Stuck", "01 Stuck.mp4", "lectures/a/master.mp4", "2026-12-14T00:00:00Z"),
    row("b", "Done", "02 Done.mp4", "lectures/b/master.mp4", "2026-12-14T01:00:00Z"),
  ];
  const sizes = new Map([
    ["lectures/b/master.mp4", 10],
    ["lectures/orphan/master.mp4", 99],
  ]);
  const manifest = buildManifest(rows, sizes);
  assert.deepEqual(manifest.items.map((item) => item.lectureId), ["b"]);
  assert.deepEqual(manifest.unreferenced, ["lectures/orphan/master.mp4"]);
});

test("replaces path separators in destination names and rejects collisions", () => {
  const rows = [
    row("a", "A/B", "01 A/B.mp4", "lectures/a/master.mp4", "2026-12-14T00:00:00Z"),
  ];
  const manifest = buildManifest(rows, new Map([["lectures/a/master.mp4", 1]]));
  assert.equal(manifest.items[0].destination, "Teacher Lecture Batch/Introduction/01 A-B.mp4");

  const clash = [
    row("a", "T1", "x.mp4", "lectures/a/master.mp4", "2026-12-14T00:00:00Z"),
    row("b", "T2", "x.mp4", "lectures/b/master.mp4", "2026-12-14T00:00:00Z"),
  ];
  assert.throws(
    () =>
      buildManifest(
        clash,
        new Map([
          ["lectures/a/master.mp4", 1],
          ["lectures/b/master.mp4", 1],
        ]),
      ),
    /collision/,
  );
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
