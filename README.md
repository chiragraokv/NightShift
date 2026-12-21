# Night Shift

## Live dashboard

Run `npm run dashboard` from the Night Shift checkout, then open `http://127.0.0.1:4173`. The dashboard reads the private `runs/` directory and refreshes every three seconds. Set `NIGHT_SHIFT_RUNS` to another run directory or `PORT` to another port if needed. It shows each agent's latest logged task, the orchestration pipeline, and the event feed. The dashboard listens on localhost only.

Night Shift is a terminal app for overnight repository maintenance and research experiments. Install it in its own folder, then point it at a local checkout of the project you want to work on. Omega runs the agents and saves completed steps. Tirion writes proposed changes in a separate Git worktree. A human reviews and merges any pull request.

## Dashboard quick start

Install dependencies with Node 24 and run `npm run dashboard`. Open
`http://127.0.0.1:4173`. Use **Workspaces** to browse to a local Git
checkout or enter its path. Select the project, set an agenda, and
choose the mode, duration, and concurrency. The dashboard reads
`~/.nightshift/runs` by default. Set `NIGHT_SHIFT_HOME` to isolate
workspaces and runs, or `NIGHT_SHIFT_RUNS` to override the dashboard's
run directory.

Use **Settings** to set global role defaults and inspect provider
availability. The workspace form can override each role. Choose Codex
with a planning model and effort, then Tirion with a configured
provider profile and a compatible worker model. For instance, check
`tirion providers show chatgpt` before selecting the authenticated
`chatgpt` profile and an OpenAI model from its list. Leave effort empty to
use the runner default. Review inherits the planner route when no
reviewer override is set.

For a first run, enter a read-only agenda such as “Compare the setup
commands in README.md with package.json and cite the relevant lines.”
Leave approved commands as `[]` and select **Start Night Shift**. Watch
the planner and assigned agent cards, then select a card to see its
runner, instructions, activity, and output. A successful investigation
names the files examined and records skipped verification when nothing
was approved. For code changes, approve the exact test argument array
first, for example `[["npm","test"]]`.

Open the run's `morning.md` for results, `events.jsonl` for decisions,
`shift.jsonl` for provider and execution activity, and
`workers/*/stdout.log` for transcripts. A `planning_failed` status
means the planner response failed validation after retry. See
[orchestration and prompts](.agents/plan.md) for the implementation.

## Saved workspace shifts (2.2)

Install with Node 24, Git, and util-linux (`flock` and `prlimit`):

```sh
npm ci
npm install -g .
night-shift setup
night-shift workspace add /absolute/path/to/repo "Investigate the project and improve its tests"
night-shift approve-command repo -- npm run test
night-shift start repo --mode auto --hours 7
```

The first setup detects installed Codex, Claude Code, Tirion, and Ollama providers. Workspace paths and agendas persist under `~/.nightshift/`. A shift starts in the background and writes its review worktree under `~/.nightshift/runs/<run-id>/worktree`. The source checkout is monitored for accidental edits. Approve verification and experiment commands per workspace before agents can run them. The terminal dashboard can discover common test commands and ask for approval once.

```sh
night-shift status --json
night-shift logs RUN_ID --json
night-shift review RUN_ID --json
night-shift review RUN_ID --json --task TASK_ID
night-shift resume /absolute/path/to/run --provider codex
```

`review --json` returns the structured report; `--task` includes a worker commit diff. `state.json`, `events.jsonl`, `heartbeat.json`, `report.json`, and `morning.md` are local UI inputs. A stale heartbeat appears as `stale` in status. Provider usage limits can leave a shift in `degraded` state; choose another available provider and resume the same run. See [the implementation audit](docs/gap-analysis.md) for plan items still open.

## Start here

Use Linux with Node 24, Git, and util-linux (`flock` and `prlimit`). The default model is `ollama:qwen2.5:3b`. Make sure Ollama is running and `ollama list` includes that model, or set `OMEGA_MODEL` to a configured Omega model before starting the menu. Install and authenticate Tirion if you want the app to edit code. Research mode also needs Python.

Install the terminal app from the Night Shift checkout:

```sh
npm ci
npm install -g .
night-shift
```

Add a trusted local checkout from the dashboard or run `night-shift workspace add /path/to/repo "Your agenda"`. Run `night-shift workspace list` to see saved checkouts. The app stores dashboard runs and workspace records under `~/.nightshift/`. Set `NIGHT_SHIFT_HOME` to use another directory.

Night Shift now offers a saved workspace shift. On first launch, choose an available Codex, Claude Code, Tirion, or Ollama provider and optionally enter a Zotero API key. Add a repository and agenda in the dashboard. Select that workspace and press Enter to start a background Auto shift with the saved settings. Use `night-shift settings` to update global defaults, or change mode, provider, duration, and concurrency from the workspace screen. The app stores reports under `~/.nightshift/runs/` and keeps the review checkout in each run directory.

```sh
night-shift providers
night-shift workspace add /path/to/repo "Investigate reward hacking"
night-shift start repo-name --mode research --hours 2
night-shift status
night-shift review
night-shift logs
```

If a provider reaches its usage limit, select an available provider and continue the same run with `night-shift resume RUN_DIRECTORY --provider codex`. Existing JSON config shifts remain available through `night-shift start --config FILE`.

Run `night-shift start` to open the setup prompts for a one-off shift.

To try Research without a Zotero account or another repo, run the bundled example instead of opening the menu:

```sh
npm start -- start --config examples/research-smoke.json
```

It runs a small Python experiment that estimates pi and reports the measured error. It uses an offline bibliography and finishes as soon as the work is done. The configured time budget is a limit, not a minimum duration.

## Answer the startup questions

The first three questions are the same in both modes:

| Prompt | What to enter |
| --- | --- |
| `Mode` | `1` for **Dev**, to review or maintain a repo. `2` for **Research**, to run a Python experiment and report what it measured. |
| `Trusted Git checkout [.]` | The absolute path to the **target** project on this machine. For a quadruped project, enter the path where you cloned its Git repo. Press Enter only if Night Shift itself is the target. A GitHub URL needs to be cloned first. |
| `Time budget in hours [7]` | The wall-clock deadline for the shift. Enter `1` for a first try or press Enter for seven hours. |

Night Shift pins the target's current Git commit and creates a worktree from it. Commit any files the run depends on first. Uncommitted scripts, local datasets, and packages installed inside the original checkout are not copied into the new worktree. Use explicitly approved absolute paths for external data or a Python environment when needed.

Use trusted repositories and explicitly approved commands. Night Shift runs test and experiment argument arrays as local processes with a reduced environment. Python and test processes still have the access of the current OS user, so use a separate worker for code or data you do not trust. A configured cloud model may receive supplied paper excerpts and repository evidence.

## Dev mode

For a first shift on another project, choose Dev with edits disabled. Give it a small task with an obvious result, such as “Review the simulation setup instructions and list missing prerequisites.”

| Prompt | What to enter |
| --- | --- |
| `Approved agenda` | One concrete task, or a short list of related tasks. |
| `Allow Tirion to edit a separate checkout? [y/N]` | Press Enter for suggestions only. Enter `y` to let Tirion modify the run's worktree and produce a patch. |
| `Approved test argument arrays [[]]` | Press Enter to skip tests. To run a test, use a JSON array of argument arrays, for example `[["python3", "-m", "pytest", "-q"]]`. You are approving those commands for execution in the target worktree. |
| `GitHub owner/repo for PR review (optional)` | Enter the target repository's `owner/repo` to rank its open PRs. Leave blank to skip. |
| `SonarCloud project key (optional)` | Enter the **target's** SonarCloud project key to include its findings. Leave blank if that repo has no SonarCloud project. |

To skip the menu, copy [config.example.json](config.example.json) to a file such as `quad-dev.local.json` and set `repo` and `agenda`. Remove the sample `github` and `sonarProject` values unless they match your target. The planner hands work to parallel PR, maintenance, documentation, and performance agents. The config also accepts a `benchmark` argument array.

For a draft PR, set `publish: true` and provide a working `GITHUB_TOKEN` and GitHub SSH write access. Without publishing, inspect `changes.patch` locally. Configure a repository rule requiring the check emitted by the SonarCloud GitHub App. Set `gateContext` and `gateApp` if different from `SonarCloud Code Analysis` and `sonarcloud`. The job reads the latest PR SHA, checks that revision, and reports when the merge rule is unverified. This repository uses SonarQube Cloud Automatic Analysis; GitHub Actions runs the tests. [SonarCloud project](https://sonarcloud.io/project/overview?id=chiragraokv_NightShift)

## Research mode

For the first research shift on your project, pick an existing script you can run manually with a small input. For example, use a headless simulation evaluation at a fixed seed and choose a metric already printed by the script.

| Prompt | What to enter |
| --- | --- |
| `Research question` | What you want answered, such as “What distance does the baseline walk in a fixed-length simulation?” |
| `Data and paths` | The inputs the experiment uses, such as the simulation config and checkpoint. This text describes the data. Pass any required paths to the script as arguments too. |
| `Metric` | A concrete value the script reports, such as distance in metres or mean episode reward. |
| `Zotero library` | A library API path like `users/123` or `groups/123`. This is the numeric library ID, not your display name. |
| `Zotero collection key` | The collection identifier, often the final part of the collection's Zotero web URL. The menu expects a collection. Use the JSON config route below for an offline snapshot. |
| `Generate an experiment with Tirion? [y/N]` | Press Enter to run an existing script, or enter `y` to have Tirion write one. |
| `Python script path relative to checkout` | The path within the target repo, such as `scripts/evaluate.py`. With generation enabled, enter the path where Tirion should create it. |
| `Approved Python argument array [[]]` | The arguments the script takes, written as JSON, for example `["--seed", "42"]` if it supports that flag. Omit the interpreter and script name. Press Enter for no arguments. |
| `Approved smoke argument array [[]]` | Asked only for generated scripts. Enter arguments for a small trial that can finish in under a minute. |
| `Experiment CPU seconds [3600]` | The experiment's CPU-time cap in seconds, separate from the whole shift's wall-clock deadline. |

The menu uses `python3` from your shell. For a simulator-specific environment, use [research.example.json](research.example.json) and set `python` to the absolute path to its interpreter, for example `/path/to/venv/bin/python`. Run a short trial before trying a long job.

For private Zotero collections, export a read-only `ZOTERO_API_KEY` in the shell that launches Night Shift. For offline work, set `paperSnapshot` in the JSON config instead of `zotero`. The file should contain an array of entries with `title`, `link`, `basis`, and `text`. See the [bundled snapshot](examples/sample_paper_snapshot.json). To request available indexed excerpts from Zotero, set `zotero.fullText: true`.

Set `path: "generate"` and supply approved `smokeArgs` for a new experiment. Tirion writes the script, then Night Shift runs a small trial before the full experiment. For an existing script that supports resume, optional `checkpoint: { "file": "...", "args": ["..."] }` adds the named resume arguments if the configured checkpoint file exists in the checkout. Restarting Night Shift while the script runs reconnects to the same job. If the supervisor itself is killed, its persistent claim prevents an ambiguous duplicate; inspect the job and start a new run explicitly with any compatible checkpoint.

## Run overnight and find the results

Start with a short foreground run using your saved config. When that works, start a new run in the background. Run both commands from the Night Shift folder:

```sh
npm start -- start --config ./quad-dev.local.json

# On a later run, leave the same config running after you close the terminal.
nohup node dist/cli.js start --config ./quad-dev.local.json \
  > night-shift-launch.log 2>&1 &
```

The machine and any model server or simulator it relies on must stay running. The launcher log gives you a line like `Run directory: .../runs/<run-id>`. Inside that directory, open `shift.jsonl` to watch progress, `morning.md` for the completed report, and `incomplete.md` if the worker stops with an error. Research runs also write `job-result.json`; editing runs can write `changes.patch`.

To continue a stopped shift within its original deadline, use the same run directory:

```sh
npm start -- resume runs/<run-id>
```

## Verify recovery

Each run writes `shift.jsonl`, an Omega journal, and `morning.md`. Research runs retain the command, job result, and next scheduled check in the run directory. The `worker` entry in the log identifies the process to stop for a restart test. During `job-started`, kill that worker, then run the resume command for the same directory. Look for `replayed` steps, one `job-started` event, and no model calls while the experiment is waiting. `npm test` exercises this with a real child process and checks that a stale Sonar result cannot qualify the current commit.

Run directories are private by default and Git ignores them. Review logs before sharing them as evidence. For the event, run a substantive workload for at least six unattended hours, record Tirion editing and a real restart, and submit the log, the passing SonarCloud project link, a video of at most three minutes, and the feedback form.
