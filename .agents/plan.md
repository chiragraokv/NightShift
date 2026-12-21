# Night Shift orchestration and prompt inventory

The CLI and local dashboard use the same launcher. The launcher pins the source revision, snapshots role settings and verification approvals, creates a private run, and starts the supervisor. A shift uses isolated Git worktrees for planning, worker tasks, and the accumulated review branch.

## Omega and Night Shift

The Omega adapter uses the Omega journal store to record started and successful activities in each run's omega.json. Night Shift supplies stable activity keys, wraps clock reads and other replayable operations, and reuses the successful result when execution reaches that key again. Started activities may run again. Process claims and idempotent worktree and integration operations handle external side effects separately. The journal does not choose tasks, enforce approvals, or validate results.

Night Shift builds repository evidence, requests a delta, validates and applies it, sizes the swarm, assigns independent tasks, runs approved verification, requests review, integrates accepted commits, and renders reports from observed outcomes. Omega also runs the lead model on the legacy direct Ollama route. Codex and Tirion run as child processes through the provider adapter.

## Instructions by role

| Role | Instruction source | Input and output |
| --- | --- | --- |
| Lead | `plannerInstructions` in `src/orchestration/planner.ts` and its envelope in `src/autonomous.ts` | Agenda, repository evidence, prior tasks, literature and approvals go in. A PlanDelta and concise decision notes come back. A validation error prompts a corrected response once. |
| Worker | Task prompt in `src/autonomous.ts` | Task goal, rationale, evidence requirements, allowed argv and editable paths go in. File references, observations, limitations, or a candidate worktree change come back. |
| Reviewer | Review prompt in `src/autonomous.ts` | Worker evidence or commit diff goes in. Goal match, unrelated changes, risks, test weakening and notes come back. Invalid structured review blocks the task. |

Night Shift passes these as invocation instructions to the provider CLI. Providers may add instructions of their own. The version 1 Codex schemas live in `src/orchestration/schemas.ts`. Invocation directories contain redacted prompt snapshots, the transcript, and the separate Codex final response. The dashboard shows the saved instruction text and progress journal for the selected role. The planner's useful reasoning is its concise decision notes and task rationale.

## Acceptance before Phase 9

Run a disposable project with a known arithmetic defect from the dashboard. Select Codex for planning and Tirion with a configured economical model for the worker. Approve the fixture's test explicitly. Check the live runner activity, worker source evidence, independent review, and actual test outcome. Repeat with no approved commands in a second workspace. Check that the report records skipped verification and that switching workspaces preserves separate histories.
