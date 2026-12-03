import test from "node:test";
import assert from "node:assert/strict";
import {
  dateOnOrAfterDaysAgo,
  parseListLimit,
} from "../utils/queryHelpers.js";

test("parseListLimit treats -1 as unlimited", () => {
  assert.equal(parseListLimit("-1"), undefined);
  assert.equal(parseListLimit(-1), undefined);
  assert.equal(parseListLimit("50"), 50);
});

test("dateOnOrAfterDaysAgo returns YYYY-MM-DD", () => {
  const value = dateOnOrAfterDaysAgo(30);
  assert.match(value, /^\d{4}-\d{2}-\d{2}$/);
});