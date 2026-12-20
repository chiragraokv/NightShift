import test from "node:test";
import assert from "node:assert/strict";
import { failedTests, newFailures } from "../orchestration/verify.js";

test("pre-existing test failures are distinguished from regressions", () => {
  const baseline = { code: 1, output: "not ok 1 - parser handles empty input\n# duration_ms 100" };
  assert.deepEqual(failedTests(baseline.output), ["parser handles empty input"]);
  assert.deepEqual(newFailures(baseline, { code: 1, output: "not ok 2 - parser handles empty input\n# duration_ms 300" }), []);
  assert.deepEqual(newFailures(baseline, { code: 1, output: "not ok 2 - parser handles empty input\nnot ok 3 - parser handles unicode" }), ["parser handles unicode"]);
  assert.deepEqual(newFailures({ code: 0, output: "" }, { code: 1, output: "failed" }), ["test command became failing"]);
});
