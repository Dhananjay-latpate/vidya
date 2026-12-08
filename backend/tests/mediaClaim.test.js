import test from "node:test";
import assert from "node:assert/strict";
import {
  claimPendingLectures,
  reclaimStaleMediaClaims,
  processPendingMediaJobs,
} from "../services/mediaPipeline.js";

test("media pipeline claim helpers are exported", () => {
  assert.equal(typeof claimPendingLectures, "function");
  assert.equal(typeof reclaimStaleMediaClaims, "function");
  assert.equal(typeof processPendingMediaJobs, "function");
});
