# Night Shift

Night Shift runs bounded repository maintenance and research shifts against a local Git checkout. It keeps a review worktree separate from the source checkout, journals successful orchestration steps with Omega, and writes reports in the selected project's `.night_shift/` directory.

## Requirements

Linux, Node 24 or later, Git, Python 3 for research jobs, and util-linux (`flock`, `prlimit`). Install with `npm ci`, then run `npm test` or `npm start`. The browser dashboard starts with `npm run dashboard` and listens on `127.0.0.1:4173` by default. `npm start` and `npm run dashboard` build the TypeScript backend first.

Codex and Claude Code are supported coding runtimes. Authenticate a runner before selecting it. Ollama can supply read-only Omega model calls; it cannot execute editing tasks. Available runners appear in `night-shift providers` and the dashboard's settings. A selected runtime may offer model and reasoning effort choices. Configure a workspace's agenda, role routes, duration, concurrency, and approved verification commands before launch.

## Workspace shifts

Use `npm start` to select or add a Git workspace, or open the dashboard and add a directory with the sidebar. Directory browsing is limited to your home directory, saved workspaces, and optional colon-separated `NIGHT_SHIFT_IMPORT_ROOTS`. The dashboard accepts only local same-origin setting changes.

The Planner chat under “Keep the work moving” can clarify the agenda. Once an agenda is ready, select Start. Stop signals the supervisor; Resume reopens a stopped or interrupted shift from its Omega journal. Repeated starts and resumes are guarded by the launcher and run lock. Agent windows show instructions, runner output, and events. Reports and Markdown artifacts open inside the dashboard.

Each workspace shift creates `<repo>/.night_shift/<timestamp>_<run-id>/`. The directory contains `run.json`, `omega.json`, logs, `morning.md` or `incomplete.md`, agent outputs, and isolated review worktrees. A symlink under `~/.nightshift/runs/<run-id>` indexes the same run for the UI. The source checkout remains separate. Existing project files are not overwritten by report generation.

Useful commands:

```sh
npm start
npm run dashboard
node dist/cli.js providers
node dist/cli.js workspace list
node dist/cli.js start WORKSPACE
node dist/cli.js status
node dist/cli.js resume /absolute/path/to/run
```

For a first check, add a disposable Git repository with a short agenda such as “inspect README and report setup mistakes,” leave approved commands empty, and start a short shift. The report should name inspected files and state that verification was skipped. Editing tasks require approved verification commands and a supported coding runtime.

## Legacy configuration

`night-shift start --config FILE --runs DIR` remains available for read-only Dev and existing-script Research workflows. Legacy editing and generated-script modes are unavailable; use a workspace shift for edits. For a custom run root, set `NIGHT_SHIFT_RUNS` to that same directory when resuming.

Zotero and W&B integrations are optional. Credentials should be supplied through their respective environment variables or the supported local credential store. Run directories are private by default; review logs before sharing them. See `SECURITY_REMEDIATION.md` for the security boundary and known limitations.
