# Night Shift v2.3 implementation notes

The `nifht_shift_v2.3` branch and worktree start at main commit `6915495`.

## Finished

- New workspace shifts keep their working files, logs, and reports in `.night_shift/<UTC timestamp>_<run ID>/`. The global run index links to each directory so existing CLI and dashboard run IDs still work. Night Shift adds a local Git exclude for the output directory.
- The workspace sidebar collapses. Its right-click action removes the workspace registration and leaves run data on disk. Selecting a workspace filters the run dropdown. Selecting a run populates the output dropdown.
- The central STOP button signals the background run supervisor. On Linux, Night Shift checks that the process command line matches the selected run before signaling it.
- The workspace form has a read-only Codex planner conversation. It supports free-text replies and clickable choices. When the planner proposes a finished agenda, the form displays it for editing before launch.
- Codex model discovery uses the local app server's initialize and model/list protocol. The model selector shows returned model IDs and the effort selector uses the selected model's reported efforts. Tirion's model list still comes from the selected profile. The selected model and effort are sent to the runtime.
- Codex worker permission overrides map to native workspace-write or danger-full-access sandbox modes. Planner and reviewer invocations use read-only. The advanced command allowlist still controls Night Shift's separately launched verification and experiment commands.

## Skipped or partial

- Paseo is a reference for provider-specific runtime integration. This iteration implements the Codex app-server metadata client alongside the existing provider paths. A complete adapter layer for Claude Code, OpenCode and ACP, authentication and capability parity, native mode discovery and exact mode selection remain open. The UI does not claim these capabilities where no adapter supplies them.
- Auto Review requires an interactive runtime permission broker. No automatic approval, escalation or approval inbox is implemented. Codex keeps the workspace sandbox as its default; Full Access is an explicit worker override. Other providers retain their existing native settings.
- Agenda chat history lives in the browser session. It currently supports only a Codex planner. The saved agenda remains part of the workspace configuration.
- Older runs keep their original locations and remain visible through the global index. Historical run directories can contain absolute paths and Git worktree references, so this change does not relocate them.
- The primary checkout cannot be removed with Git's worktree command. The active Paseo checkout has untracked `agents` data and `night_shift_v2` has untracked `.agent/` data. Both were retained. Five clean auxiliary worktrees were removed and detached commits have archive branches.
