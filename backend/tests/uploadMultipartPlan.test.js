import test from "node:test";
import assert from "node:assert/strict";
import {
  planMultipartUpload,
  S3_MAX_PARTS,
  S3_MIN_PART_BYTES,
} from "../utils/uploadMultipartPlan.js";

test("30 GiB file stays within multipart part limit", () => {
  const thirtyGiB = 30 * 1024 ** 3;
  const plan = planMultipartUpload(thirtyGiB, 64 * 1024 ** 2);
  assert.ok(plan.partCount <= S3_MAX_PARTS);
  assert.ok(plan.partSize >= S3_MIN_PART_BYTES);
  assert.equal(Math.ceil(thirtyGiB / plan.partSize), plan.partCount);
});

test("planMultipartUpload rejects invalid size", () => {
  assert.throws(() => planMultipartUpload(0), /fileSize/);
});