import test from "node:test";
import assert from "node:assert/strict";
import { needsHumanReview, parseReview } from "../orchestration/review.js";

test("high-severity review findings require human decision", () => {
  const review = parseReview(JSON.stringify({ matchesGoal: true, unrelatedChanges: [], risks: [{ severity: "high", what: "deletes data", where: "src/a.ts:2" }], testsWeakened: false, notes: "" }));
  assert.equal(needsHumanReview(review), true);
  assert.equal(needsHumanReview({ ...review, risks: [] }), false);
  assert.throws(() => parseReview("not JSON"));
});

test("a verified read-only report can contain serious findings", () => {
  const review = parseReview(JSON.stringify({
    matchesGoal: true, unrelatedChanges: [], testsWeakened: false,
    risks: [{ severity: "high", what: "Existing arithmetic defect", where: "add.mjs:1" }],
    notes: "Confirmed against the checkout"
  }));
  assert.equal(needsHumanReview(review, false), false);
  assert.equal(needsHumanReview({ ...review, matchesGoal: false }, false), true);
});
