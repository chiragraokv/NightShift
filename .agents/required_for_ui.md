# Required Backend Support for Night Shift UI

The dashboard UI (`src/dashboard.ts`, `web/*`) has been hooked up to the current run artifacts **without modifying any backend files**. Right now it reads:

- `run.json` (run config and deadline)
- `state.json` (phase, workspace, provider, limit, ceiling, active tasks)
- `tasks.json` (dynamic task board: `id`, `kind`, `title`, `goal`, `why`, `state`, `mayEdit`, `attempt`)
- `events.jsonl` (orchestrator/task events)
- `shift.jsonl` (step journal)
- `agents/<task.id>/agent.log` (worker output written on completion)
- `morning.md` / `incomplete.md` (run completion markers)

To make the active shift, dynamic swarm windows, and per-agent Tirion windows **fully live**, the backend needs the following:

## 1. Live streaming of per-agent logs (currently written only on completion)
In `src/autonomous.ts`, `agents/<task.id>/agent.log` is written once after `providerTask(...)` returns or throws (line 181). While a worker is actively running, the UI has no live output to show in its Tirion window.

**Needed:**
- Stream or incrementally append stdout/stderr/model chunks to `runs/<id>/agents/<task.id>/agent.log` (or `tirion.log`) as the worker executes, with redaction applied.

## 2. Orchestrator / Lead Tirion log
The planner/lead prompt output (`lead` in `src/autonomous.ts`) is currently kept in memory and only its `plan.notes` summary is emitted in `planner.plan`.

**Needed:**
- Write the lead orchestrator's live reasoning/output to `runs/<id>/orchestrator.log` (or `agents/orchestrator/agent.log`) so the **Orchestrator** Tirion window can show real-time output just like spawned workers.

## 3. Keep cumulative task history in `state.json`
In `src/autonomous.ts`, `state.tasks` is overwritten on each tick with only that tick's `tasks`. The UI currently merges `tasks.json` and `state.json` to avoid losing tasks across ticks, but explicit lifecycle metadata is cleaner.

**Needed:**
- Emit `worker.spawned` and `worker.finished` (or `worker.removed`) events in `events.jsonl` with `{ id, role, title, goal, state, worktree }`.
- Include `startedAt` and `finishedAt` timestamps per task in `state.json` or `tasks.json`.

## 4. Explicit `state.json` update during task start
Currently `state.tasks` sets tasks to `"pending"` before `Promise.all(...)` and only updates `state.json` again after each task finishes (line 184).

**Needed:**
- Update each task's state to `"running"` and emit `task.state` right before invoking `providerTask(...)`, and `"verifying"` / `"reviewing"` during verification and review steps.

## 5. Run control endpoints (optional)
If the UI should eventually **start, pause, stop, or resume** shifts directly from the browser (currently read-only), expose backend hooks or a local control API for launching/canceling shifts.
