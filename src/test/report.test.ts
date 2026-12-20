import test from "node:test";
import assert from "node:assert/strict";
import { renderReport, type Report } from "../orchestration/report.js";

test("morning report derives claims from verified records", () => {
  const report: Report = {
    schemaVersion: 1, run: "/tmp/run", workspace: "example", agenda: "Improve tests", mode: "dev", provider: "codex",
    reviewWorktree: "/tmp/run/worktree", reviewBranch: "ns/run/review", integratedFiles: ["src/app.ts"],
    verification: { command: "npm test", code: 0, newFailures: [], output: "ok" },
    tasks: [{ id: "t1", role: "dev.test", state: "integrated", goal: "Add regression test", commit: "abc123",
      log: "/tmp/run/agents/t1/agent.log", review: null, failure: null, summary: "Unverified claim: 500% speedup" }],
    measurements: [], researchSummary: [], sources: [],
    events: [{ schemaVersion: 1, t: 1, run: "/tmp/run", seq: 1, type: "swarm.limit", data: { limit: 1, ceiling: 2, chosen: ["t1"] } }]
  };
  const markdown = renderReport(report);
  assert.match(markdown, /abc123/);
  assert.match(markdown, /src\/app\.ts/);
  assert.match(markdown, /limit 1, ceiling 2/);
  assert.doesNotMatch(markdown, /500% speedup/);
});
