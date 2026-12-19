# Night Shift

Night Shift is a terminal app for overnight repository maintenance and research experiments. Omega runs the agents and journals completed steps. Tirion writes proposed changes in a separate Git worktree. A human reviews and merges any pull request.

## Run locally

Use Linux with Node 24, Git, and util-linux (`flock`, `prlimit`). Install and authenticate Tirion for editing, and choose an Omega-supported model. The examples use a locally served Ollama model, `qwen2.5:3b`. Research also needs Python, which can be an absolute path to your virtual environment's interpreter.

```sh
npm ci
npm test
npm start
# Or use a reusable configuration:
npm start -- start --config config.example.json
npm start -- resume runs/<run-id>
```

Use trusted repositories and explicitly approved commands. Night Shift runs test and experiment argument arrays as local processes with a reduced environment. Python and test processes still have the access of the current OS user, so use a separate worker for code or data you do not trust. A configured cloud model may receive supplied paper excerpts and repository evidence.

## Dev mode

[config.example.json](config.example.json) starts a read-only shift. Set `repo` to your local checkout, `github` to the repository whose open PRs to rank, and `sonarProject` to the SonarCloud project key. The planner hands work to parallel PR, maintenance, documentation, and performance agents. Set `allowEdits: true` to have Tirion apply the approved agenda in one worktree, serializing writes. Set `tests` to approved argument arrays such as `[["npm", "test"]]` and `benchmark` to an optional argument array. Provision the target worktree's dependencies as part of your trusted verification commands if needed.

For a draft PR, set `publish: true` and provide a working `GITHUB_TOKEN` and GitHub SSH write access. Without publishing, inspect `changes.patch` locally. Configure a repository rule requiring the check emitted by the SonarCloud GitHub App. Set `gateContext` and `gateApp` if different from `SonarCloud Code Analysis` and `sonarcloud`. The job reads the latest PR SHA, checks that revision, and reports when the merge rule is unverified. This repository uses SonarQube Cloud Automatic Analysis; GitHub Actions runs the tests. [SonarCloud project](https://sonarcloud.io/project/overview?id=chiragraokv_NightShift)

## Research mode

[research.example.json](research.example.json) runs a committed Python script in a pinned checkout. Set the question, data, metric, Zotero library and collection key, script, argument array, and CPU time limit. For private collections use a read-only `ZOTERO_API_KEY`. Set `zotero.fullText: true` to use available indexed excerpts. For offline work, `paperSnapshot` can point to a JSON array of entries with `title`, `link`, `basis`, and `text`.

Set `path: "generate"` and supply approved `smokeArgs` for a new experiment. Tirion writes the script, then Night Shift runs a small trial before the full experiment. For an existing script that supports resume, optional `checkpoint: { "file": "...", "args": ["..."] }` adds the named resume arguments if the configured checkpoint file exists in the checkout. Restarting Night Shift while the script runs reconnects to the same job. If the supervisor itself is killed, its persistent claim prevents an ambiguous duplicate; inspect the job and start a new run explicitly with any compatible checkpoint.

`npm start -- start --config examples/research-smoke.json` runs a small real CPU experiment with an offline bibliographic fixture. It is a smoke run and supplies no six-hour evidence.

## Verify recovery

Each run writes `shift.jsonl`, an Omega journal, and `morning.md`. Research runs retain the command, job result, and next scheduled check in the run directory. The `worker` entry in the log identifies the process to stop for a restart test. During `job-started`, kill that worker, then run the resume command for the same directory. Look for `replayed` steps, one `job-started` event, and no model calls while the experiment is waiting. `npm test` exercises this with a real child process and checks that a stale Sonar result cannot qualify the current commit.

Run directories are private by default and Git ignores them. Review logs before sharing them as evidence. For the event, run a substantive workload for at least six unattended hours, record Tirion editing and a real restart, and submit the log, the passing SonarCloud project link, a video of at most three minutes, and the feedback form.
