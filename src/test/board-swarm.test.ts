import test from "node:test";
import assert from "node:assert/strict";
import { applyDelta, validateDelta, type Task } from "../orchestration/board.js";
import { ceiling, nextLimit, selectTasks } from "../orchestration/swarm.js";

const task = (id: string, path: string): Task => ({ id, kind: "dev.test", title: id, why: "census", goal: "Add tests", doneWhen: ["tests pass"], verify: [{ argv: ["npm", "test"], expect: "exit0" }], predictedPaths: [path], mayEdit: true, dependsOn: [], estMinutes: 20, impact: 3, confidence: 3, budget: { wallMinutes: 30, maxAttempts: 2 }, state: "ready", attempt: 0 });

test("planner rejects commands outside the approved profile", () => {
  const delta = { add: [task("a", "src/a.ts")], update: [], cancel: [], notes: "", reportHints: [] };
  assert.throws(() => validateDelta(delta, [], []), /not approved/);
  const accepted = validateDelta(delta, [], [["npm", "test"]]);
  assert.deepEqual(applyDelta([], accepted).map(item => item.id), ["a"]);
});

test("swarm respects resources, deadline, failures and path conflicts", () => {
  const signals = { userCap: 4, hardCap: 4, independentReady: 3, resourceCap: 2, providerHeadroom: 4, integrationBacklog: 0, running: 0, minutesLeftAfterReserve: 20, minTaskMinutes: 5 };
  assert.equal(ceiling(signals), 2);
  assert.equal(ceiling({ ...signals, minutesLeftAfterReserve: 0 }), 0);
  assert.equal(nextLimit(4, 4, ["conflict", "failed", "conflict"]), 2);
  assert.deepEqual(selectTasks([task("a", "src/a.ts"), task("b", "src/a.ts"), task("c", "src/c.ts")], 3).map(item => item.id), ["a", "c"]);
});
