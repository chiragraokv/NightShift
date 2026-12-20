import test from "node:test";
import assert from "node:assert/strict";
import { parsePlan } from "../orchestration/planner.js";

test("planner output gets a stable id and rejects unapproved verification", () => {
  const payload = { add: [{ kind: "dev.test", title: "Add a regression test", why: "census", goal: "Test parser", doneWhen: ["npm test passes"], verify: [{ argv: ["npm", "run", "test"], expect: "exit0" }], predictedPaths: ["src/parser.ts"], mayEdit: true, dependsOn: [], estMinutes: 20, impact: 3, confidence: 4, budget: { wallMinutes: 25, maxAttempts: 2 } }], update: [], cancel: [], notes: "", reportHints: [] };
  const output = `\`\`\`json\n${JSON.stringify(payload)}\n\`\`\``;
  const first = parsePlan(output, "run-1", 0, [], [["npm", "run", "test"]]);
  assert.equal(first.add[0].id, parsePlan(output, "run-1", 0, [], [["npm", "run", "test"]]).add[0].id);
  assert.equal(first.add[0].state, "ready");
  assert.throws(() => parsePlan(output, "run-1", 0, [], []), /not approved/);
});
