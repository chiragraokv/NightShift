# Night Shift 2.2 gap analysis

Checked against commit `54aaa9a` in the dedicated `night_shift_v2_2` worktree. The v2.2 plan is `.agents/night-shift-claude_plan_2.2.md`.

| Plan section | State | Evidence and gap |
| --- | --- | --- |
| 0. Rules | partial | TypeScript strict and npm tests exist in `tsconfig.json` and `src/test/`. Provider contracts, fake provider, and comprehensive secret checks are missing. |
| 1. Goal | partial | `src/cli.ts` saves workspaces and starts background shifts. `src/autonomous.ts` runs one batch with fixed roles. |
| 2. Architecture | partial | `src/autonomous.ts`, `src/runtime.ts`, `src/providers.ts` provide a first pass. Durable board, event stream, supervisor heartbeat, and dedicated review branch are missing. |
| 3. Omega | partial | `src/runtime.ts` imports `@future-agi/omega-core@1.7.0` and journals steps. A port, deterministic clock, planner loop, and crash-safe effects are missing. |
| 4. Task board | missing | Worker tasks are temporary objects in `src/autonomous.ts`; no `tasks.json`, states, or validated planner delta. |
| 5. Swarm | missing | `src/autonomous.ts` picks fixed roles up to configured concurrency. No resource or conflict-aware controller. |
| 6. Worktrees and gates | partial | Separate worker worktrees, a review worktree, project test checks, and cherry-picks exist in `src/autonomous.ts`. Worktrees are detached, review has no branch, and verification is limited. |
| 7. Providers and autonomy | partial | `src/providers.ts` invokes four CLIs; `src/settings.ts` detects availability. No provider port, process cancellation, command allowlist, or full error classification. |
| 8. Dev playbook | partial | `src/workflows.ts` has legacy PR, maintenance, performance, and docs agents. Saved workspace runs in `src/autonomous.ts` do not use those lanes. |
| 9. Research playbook | partial | Legacy `src/workflows.ts` has script execution and restart claims. Saved workspace research asks workers to discover experiments. Structured specs, smoke gates, metrics, and W&B are missing. |
| 10. Logging | partial | `src/runtime.ts` writes `shift.jsonl`; `src/autonomous.ts` writes worker logs. Structured events and state snapshot are missing. |
| 11. Morning report | partial | `src/autonomous.ts` creates `morning.md` from worker output. Factual `report.json` and evidence-based sections are missing. |
| 12. Security | partial | `src/settings.ts` stores Zotero credentials in a keyring or private file. `src/runtime.ts` has a reduced environment for tests. Redaction, canary tests, and process limits for all workers are missing. |
| 13. UI contract | missing | No `state.json`, `events.jsonl`, `report.json`, or consistent `--json` commands. |
| 14. Tests | partial | Existing `src/test` covers legacy replay, research job restart, and workflows. Fake workers and 2.2 recovery cases are missing. |
| 15. Failure matrix | partial | `src/providers.ts` classifies basic usage limits. No full matrix, stale heartbeat, stall detection, or degraded planner mode. |
| 16. Build phases | partial | v2.1 foundations exist; phases 0–8 remain open as described above. |
| 17. Prompts | partial | `src/autonomous.ts` has short lead and worker prompts. Structured planner and reviewer prompts are missing. |
| 18. Open items | partial | Omega API and installed CLI capabilities checked in `docs/providers/`. `gh` and GPU tools are unavailable on this machine. Autonomy defaults to level 2 in the plan. |

## Phase 0 decisions

- `package.json` pins `@future-agi/omega-core` at 1.7.0. Its installed journal store supports `save`, `get`, and `list`. It is a JSONL store with replay via saved records. The existing `Shift.step` is application code around that store.
- `gh` is absent. PR triage should record a skipped integration until installed and authenticated.
- This machine reports 16 logical CPUs, about 8 GiB available RAM, and no detected NVIDIA GPU. Initial resource control should default conservatively and use live measurements.
- Draft PR autonomy remains outside the default level 2. The existing `publish` flag covers explicit publication in legacy config runs.
