# Night Shift v2.1 — One-time setup and persistent workspaces

Configure providers and Zotero once. Add a Git repository with an agenda. Reopen it to start further shifts with saved choices.

## Setup and settings

- Detect Codex, Claude Code, Tirion, and local Ollama models. Let users select a default and change the provider per workspace or shift.
- Accept a Zotero API key once, validate it, discover the personal library, and search papers from the agenda. Zotero remains optional.
- Persist global defaults for duration and concurrency. Keep secrets outside Git and run logs.

## Workspaces and runs

- Add a workspace by local Git path and agenda. Discover Git branch, project files, tests, dependencies, and existing experiments.
- Save agenda, mode, provider, duration, and concurrency. Existing workspace records gain defaults on use.
- Start Dev, Research, or Auto from a saved workspace without repeating setup questions. Keep the JSON config entry point for advanced runs.
- Use Omega to journal agent decisions and recovery. Create independent agent worktrees and a consolidated review worktree. Keep artifacts and reports under the private Night Shift state directory.
- Run shifts in the background, expose status, logs, stop, resume, and review commands. On usage limits, preserve progress and let the user choose another provider before resuming.

## Research and development

- Derive bounded goals from the agenda and repository evidence. Dev workers implement and test changes. Research workers find existing data and scripts, design experiments, and record measured outcomes.
- Search Zotero using agenda keywords when configured. Report unavailable papers, data, hardware, and dependencies.
- Verify work before integration. Keep failed or conflicting worker results available for review.

## Verification

- Confirm package installation, first setup, saved workspaces, provider switching, automatic research setup, concurrent worktree isolation, integration, background operation, and recovery.
- Confirm old workspace records and JSON configurations remain usable and credentials stay out of logs.

## Detailed user flow

First launch shows detected Codex, Claude Code, Tirion, and Ollama providers with available models. The user picks a provider, optionally enters a Zotero API key, and chooses default hours and agent concurrency. The selected provider appears in the workspace screen and can be changed later. Once a workspace has an agenda, starting it again reuses that agenda and defaults. Advanced users can still run `night-shift start --config FILE`.

The intended commands are `night-shift`, `night-shift setup`, `night-shift settings`, `night-shift providers`, `night-shift workspace add REPO [AGENDA]`, `night-shift workspace list`, `night-shift start WORKSPACE`, `night-shift status`, `night-shift logs`, `night-shift stop`, `night-shift resume`, and `night-shift review`.

## Research flow

The agenda supplies the research question. Agents inspect scripts, checkpoints, logs, datasets, and project documentation, then choose metrics and experiments. When Zotero is configured, agents search relevant items by agenda and use available abstracts. Any missing data, hardware, literature, or dependencies appear in the report. Experiment workers record inputs, commands, measured outputs, and limitations. The user can optionally constrain literature to a collection for a workspace.

## Provider and recovery behavior

Each provider needs an availability and authentication check, execution adapter, cancellation, and error classification. Omega records completed decisions and task steps. Usage limits pause affected work, then the user selects another provider and resumes with the same worktrees and journal. The run stores no API keys. The operating system credential store is preferred when available, with a private credentials file as fallback.

## Review behavior

Workers use separate worktrees. Verified commits integrate into a dedicated review worktree. A failed worker, failed test, or merge conflict remains visible in the morning report and individual worker log. The original source checkout remains ready for the user's own review and merge.

## Acceptance checks

- [ ] First launch detects installed and authenticated providers and lists local Ollama models.
- [ ] Zotero credentials entered once persist across restarts and are absent from Git, reports, and logs.
- [ ] A new workspace requires only its Git path and agenda.
- [ ] Existing v2 workspaces retain identifiers and request an agenda once.
- [ ] Research starts without manual scripts, metrics, collection keys, or Python arguments.
- [ ] Provider choice can be changed in setup and per workspace.
- [ ] Usage exhaustion preserves worker state and allows another provider on resume.
- [ ] Concurrent workers use independent worktrees and record their execution.
- [ ] Verified commits integrate into a single review worktree with final verification.
- [ ] Background shifts survive closing the terminal.
- [ ] Existing JSON config and recovery commands remain usable.

The full v2.1 target is an installed Night Shift that configures providers and Zotero once, saves a repository and agenda, and can launch repeated autonomous shifts without asking for setup again.
