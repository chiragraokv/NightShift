import test from "node:test";
import assert from "node:assert/strict";
import { needsHumanReview, parseReview } from "../orchestration/review.js";

test("high-severity review findings require human decision", () => {
  const review = parseReview(JSON.stringify({ matchesGoal: true, unrelatedChanges: [], risks: [{ severity: "high", what: "deletes data", where: "src/a.ts:2" }], testsWeakened: false, notes: "" }));
  assert.equal(needsHumanReview(review), true);
  assert.equal(needsHumanReview({ ...review, risks: [] }), false);
  assert.throws(() => parseReview("not JSON"));
});
