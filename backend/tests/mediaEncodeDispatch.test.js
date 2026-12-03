import test from "node:test";
import assert from "node:assert/strict";
import {
  mediaEncodeDispatchMode,
  isGpuBurstDispatchEnabled,
  shouldRunLocalMediaEncoder,
  buildRunpodEncoderEnv,
} from "../services/mediaEncodeDispatch.js";

test("dispatch mode detection", () => {
  const prev = process.env.MEDIA_ENCODE_DISPATCH;
  process.env.MEDIA_ENCODE_DISPATCH = "runpod";
  assert.equal(mediaEncodeDispatchMode(), "runpod");
  assert.equal(isGpuBurstDispatchEnabled(), true);
  delete process.env.VIDYA_PROCESS;
  assert.equal(shouldRunLocalMediaEncoder(), false);
  process.env.VIDYA_PROCESS = "media-worker";
  assert.equal(shouldRunLocalMediaEncoder(), true);
  if (prev !== undefined) {
    process.env.MEDIA_ENCODE_DISPATCH = prev;
  } else {
    delete process.env.MEDIA_ENCODE_DISPATCH;
  }
  delete process.env.VIDYA_PROCESS;
});

test("buildRunpodEncoderEnv sets burst worker flags", () => {
  const env = buildRunpodEncoderEnv();
  assert.equal(env.VIDYA_PROCESS, "media-worker");
  assert.equal(env.MEDIA_WORKER_BURST, "true");
});