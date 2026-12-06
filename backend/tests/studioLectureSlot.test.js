import test from "node:test";
import assert from "node:assert/strict";
import { sanitizeLectureLabel } from "../services/studioLectureSlot.js";

test("sanitizeLectureLabel strips path-breaking characters", () => {
  assert.equal(sanitizeLectureLabel("Binary / Search?"), "Binary  Search");
  assert.equal(sanitizeLectureLabel("  "), "Untitled");
  // Colons/quotes are stripped for filesystem-safe names (same as upload).
  assert.equal(sanitizeLectureLabel('Week 1: "Intro"'), "Week 1 Intro");
});

test("sanitizeLectureLabel truncates long titles", () => {
  const long = "A".repeat(200);
  assert.equal(sanitizeLectureLabel(long).length, 120);
});
