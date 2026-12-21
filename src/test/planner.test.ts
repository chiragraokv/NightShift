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

test("planner identifies wrong field types from the captured failure", () => {
  const payload = {
    add: [{
      kind: "dev.consistency", title: "Inspect setup", why: "Find drift", goal: "Compare files",
      doneWhen: "Cite the files", verify: "Read the README", predictedPaths: [],
      mayEdit: false, dependsOn: [], estMinutes: 5, impact: 2, confidence: 4,
      budget: { wallMinutes: 5, maxAttempts: 2 }
    }],
    update: [], cancel: [], notes: "", reportHints: []
  };
  assert.throws(() => parsePlan(JSON.stringify(payload), "run", 0, [], []),
    /doneWhen must be an array of strings.*verify must be an array/);
  assert.equal(parsePlan(JSON.stringify({ ...payload, add: [] }), "run", 0, [], []).add.length, 0);
});
