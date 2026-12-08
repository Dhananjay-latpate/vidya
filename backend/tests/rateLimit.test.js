import test from "node:test";
import assert from "node:assert/strict";
import {
  createRateLimiter,
  __resetRateLimitBuckets,
} from "../middleware/rateLimit.js";

const mockRes = () => {
  const headers = {};
  return {
    headers,
    statusCode: 200,
    body: null,
    setHeader(k, v) {
      headers[k] = v;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(payload) {
      this.body = payload;
      return this;
    },
  };
};

test("rate limiter allows under max then returns 429", async () => {
  __resetRateLimitBuckets();
  const limiter = createRateLimiter({
    windowMs: 60_000,
    max: 2,
    keyPrefix: "test",
  });
  const req = { ip: "1.2.3.4" };

  let nextCount = 0;
  const next = () => {
    nextCount += 1;
  };

  limiter(req, mockRes(), next);
  limiter(req, mockRes(), next);
  assert.equal(nextCount, 2);

  const blocked = mockRes();
  limiter(req, blocked, next);
  assert.equal(blocked.statusCode, 429);
  assert.equal(nextCount, 2);
});
