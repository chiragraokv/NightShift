# Night Shift 2.2 implementation audit

Historical 2.2 audit. The old implementation plan was removed during the security cleanup; current security status is in `SECURITY_REMEDIATION.md`.

## Implemented and verified

| Area | Evidence |
| --- | --- |
| Omega replay | `src/omega/` port and memory adapter; three-step kill/replay spike and recovery tests. |
| Durable planning | `tasks.json`, validated planner deltas, task states, repeated planning rounds, repository census, and event snapshots. |
| Adaptive swarm | Resource and task caps, additive increase and multiplicative decrease, conflict-aware selection, logged decisions. |
| Isolated work | Worker and review branches, worktrees, source checkout isolation, independent review, baseline comparison, patch-equivalent integration and conflict preservation. |
| Providers | Installed CLI detection, Codex, Claude Code, read-only Ollama calls, usage-limit classification, manual provider switching and resumption. |
| Research | Validated experiment specs, approved commands, smoke gate, seeded trials, persisted jobs, metric aggregation, optional W&B wrapper and local offline records. |
| Reports and UI files | Atomic `state.json`, sequenced `events.jsonl`, `report.json`, code-generated `morning.md`, JSON CLI outputs, task diffs, command approval, supervisor heartbeat. |
| Security | Secret redaction for application JSON and text writers, provider-specific and experiment environments, process-group cancellation, private output files, full fake-shift Zotero canary check. |

The offline test suite uses fake providers and real Git worktrees. It covers provider switching, source isolation, integration conflicts, replay, command approval, experiment restart, and reports. Run `npm test` from this worktree.

## Remaining before the full plan is done

- Worker stall detection and automatic retry/handoff are not implemented. The heartbeat currently reports stale supervisors; it does not restart them.
- Planner usage limits now enter degraded mode and drain queued tasks, but automatic provider health checks and recovery from a stalled planner remain open.
- Command approvals constrain orchestrator-run verification and experiments. Coding CLI sessions can invoke their own tools; the planned enforcement boundary needs more work.
- `gh` is absent locally, so PR triage is skipped; the saved-workspace development playbook does not yet implement all PR, performance, documentation, and backlog lanes.
- The saved-workspace research playbook does not yet force context, literature, design, experiment, and analysis order. Zotero retrieval and online W&B/artifact upload need a live integration check.
- GPU-aware scheduling, disk pressure control, full process resource limits, and reattachment to every live worker are not implemented.
- No kill-at-every-step matrix, six-hour simulated soak, or real overnight run has been completed.
- The report has the ten requested sections but lacks provider token/cost data and full PR/performance evidence tables.

## Phase 0 environment decisions

- `@future-agi/omega-core` is pinned at 1.7.0. Its installed journal store supports `save`, `get`, and `list`. Application code provides the step replay port.
- `gh` is absent on this machine. PR triage should remain skipped until installed and authenticated.
- This machine reports 16 logical CPUs, about 8 GiB available RAM, and no detected NVIDIA GPU. The swarm starts conservatively and samples live memory and CPU availability.
- Default autonomy remains level 2. Publishing a PR requires an explicit action.
