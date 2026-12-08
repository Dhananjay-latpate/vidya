import test from "node:test";
import assert from "node:assert/strict";
import { isLiveLectureEnabled } from "../config/features.js";
import {
  isStreamConfigured,
  probeStreamApi,
} from "../services/cloudflareStream.js";

test("FEATURE_LIVE_LECTURE defaults off", () => {
  const previous = process.env.FEATURE_LIVE_LECTURE;
  delete process.env.FEATURE_LIVE_LECTURE;
  try {
    assert.equal(isLiveLectureEnabled(), false);
  } finally {
    if (previous === undefined) {
      delete process.env.FEATURE_LIVE_LECTURE;
    } else {
      process.env.FEATURE_LIVE_LECTURE = previous;
    }
  }
});

test("FEATURE_LIVE_LECTURE enables when true", () => {
  const previous = process.env.FEATURE_LIVE_LECTURE;
  process.env.FEATURE_LIVE_LECTURE = "true";
  try {
    assert.equal(isLiveLectureEnabled(), true);
  } finally {
    if (previous === undefined) {
      delete process.env.FEATURE_LIVE_LECTURE;
    } else {
      process.env.FEATURE_LIVE_LECTURE = previous;
    }
  }
});

test("Stream is unconfigured without account credentials", () => {
  const prevAccount = process.env.CLOUDFLARE_ACCOUNT_ID;
  const prevToken = process.env.CLOUDFLARE_STREAM_API_TOKEN;
  const prevMock = process.env.STREAM_DEV_MOCK;
  delete process.env.CLOUDFLARE_ACCOUNT_ID;
  delete process.env.CLOUDFLARE_STREAM_API_TOKEN;
  delete process.env.STREAM_DEV_MOCK;
  try {
    assert.equal(isStreamConfigured(), false);
  } finally {
    if (prevAccount === undefined) delete process.env.CLOUDFLARE_ACCOUNT_ID;
    else process.env.CLOUDFLARE_ACCOUNT_ID = prevAccount;
    if (prevToken === undefined) delete process.env.CLOUDFLARE_STREAM_API_TOKEN;
    else process.env.CLOUDFLARE_STREAM_API_TOKEN = prevToken;
    if (prevMock === undefined) delete process.env.STREAM_DEV_MOCK;
    else process.env.STREAM_DEV_MOCK = prevMock;
  }
});

test("probeStreamApi reports mock mode", async () => {
  const previous = process.env.STREAM_DEV_MOCK;
  process.env.STREAM_DEV_MOCK = "true";
  try {
    const probe = await probeStreamApi();
    assert.equal(probe.ok, true);
    assert.equal(probe.mode, "mock");
  } finally {
    if (previous === undefined) delete process.env.STREAM_DEV_MOCK;
    else process.env.STREAM_DEV_MOCK = previous;
  }
});
