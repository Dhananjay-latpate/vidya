import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { promises as fsp } from "node:fs";
import {
  titleFromFilename,
  scanVideoFiles,
  loadIngestState,
  saveIngestState,
  formatBytes,
} from "../utils/bulkIngestScan.js";

test("titleFromFilename strips numeric prefixes", () => {
  assert.equal(titleFromFilename("01 Human Diseases.mp4"), "Human Diseases");
  assert.equal(titleFromFilename("12_intro_clip.mkv"), "intro clip");
});

test("formatBytes renders readable sizes", () => {
  assert.equal(formatBytes(643 * 1024 * 1024).endsWith("MB"), true);
});

test("scanVideoFiles finds nested videos and section hints", async () => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "vidya-ingest-"));
  await fsp.mkdir(path.join(root, "Cardiology"), { recursive: true });
  await fsp.writeFile(path.join(root, "Cardiology", "01 Heart.mp4"), "x");
  await fsp.writeFile(path.join(root, "notes.txt"), "skip");

  const files = await scanVideoFiles(root);
  assert.equal(files.length, 1);
  assert.equal(files[0].title, "Heart");
  assert.equal(files[0].sectionHint, "Cardiology");
  assert.equal(files[0].relativePath, "Cardiology/01 Heart.mp4");
});

test("ingest state round-trips resume markers", async () => {
  const statePath = path.join(
    await fsp.mkdtemp(path.join(os.tmpdir(), "vidya-state-")),
    "state.json",
  );
  const empty = await loadIngestState(statePath);
  assert.deepEqual(empty, { completed: {}, failed: {} });

  await saveIngestState(statePath, {
    completed: { "a.mp4": { lectureId: "abc" } },
    failed: {},
  });
  const loaded = await loadIngestState(statePath);
  assert.equal(loaded.completed["a.mp4"].lectureId, "abc");
});
