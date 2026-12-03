import test from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import {
  MIN_MEDIA_PROBE_BYTES,
  probeFormatDuration,
} from "../utils/transcode.js";

test("probeFormatDuration skips placeholder-sized files", async () => {
  const tmp = path.join(os.tmpdir(), `vidya-probe-${Date.now()}.mov`);
  fs.writeFileSync(tmp, Buffer.alloc(0));
  try {
    const duration = await probeFormatDuration(tmp);
    assert.equal(duration, 0);
    assert.ok(MIN_MEDIA_PROBE_BYTES > 0);
  } finally {
    fs.unlinkSync(tmp);
  }
});