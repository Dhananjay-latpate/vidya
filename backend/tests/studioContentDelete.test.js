import test from "node:test";
import assert from "node:assert/strict";
import { purgeLectureMedia } from "../services/studioContentDelete.js";

test("purgeLectureMedia is best-effort for missing local/R2/stream assets", async () => {
  const result = await purgeLectureMedia({
    id: "00000000-0000-4000-8000-000000000001",
    path: "/tmp/vidya-missing-lecture-file.mp4",
    qualityMetadata: {},
  });
  assert.equal(result.localUnlinked, false);
  assert.equal(typeof result.r2Deleted, "number");
});
