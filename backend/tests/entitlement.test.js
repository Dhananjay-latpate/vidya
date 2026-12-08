import test from "node:test";
import assert from "node:assert/strict";
import {
  canViewCourseSync,
  isLecturePublishedForStudents,
} from "../services/entitlement.js";

test("open course is visible when enrollment is off", () => {
  const course = { id: "c1", visibility: "open" };
  const user = { id: "u1", role: "user" };
  const visible = canViewCourseSync(user, course, new Set(), new Set());
  assert.equal(visible, true);
});

test("enrolled_only requires enrollment when FEATURE_ENROLLMENT=true", () => {
  const previous = process.env.FEATURE_ENROLLMENT;
  process.env.FEATURE_ENROLLMENT = "true";
  try {
    const course = { id: "c1", visibility: "enrolled_only" };
    const user = { id: "u1", role: "user" };
    const noEnroll = canViewCourseSync(user, course, new Set(), new Set());
    const enrolled = canViewCourseSync(user, course, new Set(["c1"]), new Set());
    assert.equal(noEnroll, false);
    assert.equal(enrolled, true);
  } finally {
    if (previous === undefined) {
      delete process.env.FEATURE_ENROLLMENT;
    } else {
      process.env.FEATURE_ENROLLMENT = previous;
    }
  }
});

test("draft lecture hidden from students", () => {
  const lecture = {
    publishStatus: "draft",
    mediaStatus: "ready",
    scheduledAt: null,
  };
  assert.equal(isLecturePublishedForStudents(lecture), false);
});

test("scheduled future lecture is hidden", () => {
  const lecture = {
    publishStatus: "published",
    mediaStatus: "ready",
    scheduledAt: new Date(Date.now() + 60_000),
  };
  assert.equal(isLecturePublishedForStudents(lecture), false);
});

test("live and processing lectures are visible to students", () => {
  assert.equal(
    isLecturePublishedForStudents({
      publishStatus: "published",
      mediaStatus: "live",
      scheduledAt: null,
    }),
    true,
  );
  assert.equal(
    isLecturePublishedForStudents({
      publishStatus: "published",
      mediaStatus: "processing",
      scheduledAt: null,
    }),
    true,
  );
});

test("uploading lecture stays hidden from students", () => {
  assert.equal(
    isLecturePublishedForStudents({
      publishStatus: "published",
      mediaStatus: "uploading",
      scheduledAt: null,
    }),
    false,
  );
});