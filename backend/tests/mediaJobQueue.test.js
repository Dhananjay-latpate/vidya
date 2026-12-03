import test from "node:test";
import assert from "node:assert/strict";
import {
  staleProcessingCutoff,
  defaultStaleProcessingMs,
} from "../services/mediaJobQueue.js";

test("staleProcessingCutoff subtracts stale window", () => {
  const cutoff = staleProcessingCutoff(1_700_000_000_000, 60_000);
  assert.equal(cutoff.getTime(), 1_699_999_940_000);
});

test("defaultStaleProcessingMs is two hours by default", () => {
  const prev = process.env.MEDIA_WORKER_STALE_PROCESSING_MS;
  delete process.env.MEDIA_WORKER_STALE_PROCESSING_MS;
  assert.equal(defaultStaleProcessingMs(), 7_200_000);
  if (prev !== undefined) {
    process.env.MEDIA_WORKER_STALE_PROCESSING_MS = prev;
  }
});