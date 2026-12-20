# Night Shift — Autonomous workspace-based agent orchestration

Add a local Git repository, start a shift, and open a consolidated review workspace in the morning. Agents choose goals, work independently, and verify results. Getting started requires only the repository path. Focus, papers, scripts, metrics, and configuration files are optional.

## 1. Installable application

Package the TypeScript app as a globally installable npm CLI.

```bash
npm install -g .
night-shift
```

Launch an interactive terminal dashboard with saved workspaces, their shift status, and actions to add a workspace, start a shift, and review results. When starting a shift, select Auto, Dev, or Research, with Auto as the default, a seven-hour default duration, and an optional focus.

Detect the configured Omega model, Ollama, Tirion, Git, and available development tools. Explain how to resolve missing prerequisites.

## 2. Autonomous multi-agent orchestration

Use Omega for durable orchestration and Tirion for coding and experiment implementation.

```mermaid
flowchart TD
    A[Selected workspace] --> B[Repository discovery]
    B --> C[Lead agent]
    C --> D[Prioritized goals]
    D --> E[Dev agent]
    D --> F[Research agent]
    D --> G[Test agent]
    D --> H[Performance agent]
    E --> I[Independent verification]
    F --> I
    G --> I
    H --> I
    I --> J[Integration]
    J --> K{More useful work and time?}
    K -->|Yes| C
    K -->|No| L[Consolidated review workspace]
```

- Discover repository structure, code, documentation, recent commits, TODOs, tests, dependency manifests, and existing experiments.
- Have a lead agent prioritize goals using repository evidence, feasibility, expected benefit, and remaining time. Each task includes acceptance criteria, dependencies, and expected outputs.
- Choose worker roles according to the tasks and default to three concurrent workers. Give each worker a separate Git worktree, session, execution history, and time budget.
- Run successive planning, execution, and integration rounds until the deadline or until useful work is exhausted. Persist completed and failed attempts so later rounds avoid repeating work.

## 3. Dev and Research behavior

- **Dev** identifies bugs, missing tests, maintenance opportunities, performance problems, and documentation gaps. Workers make bounded changes and run relevant checks. An independent agent reviews the changes and requests repairs where necessary.
- **Research** uses repository code, available data, docs, and existing experiments to form hypotheses, select metrics, and establish baselines. Workers generate or adapt scripts, run smoke tests, execute experiments, compare results, and record commands, parameters, seeds, measurements, failures, and conclusions. Reports identify work blocked by missing data, hardware, or dependencies.
- **Auto** combines the two modes. A research worker can locate a simulation bottleneck, a development worker can implement an optimization, and another worker can benchmark it.

Zotero, GitHub, SonarCloud, external papers, and supplied resources are optional integrations.

## 4. Independent worktrees and consolidated review

Keep application state outside the project checkout.

```text
~/.nightshift/
├── workspaces.json
└── runs/
    └── <shift-id>/
        ├── run.json
        ├── shift.jsonl
        ├── agents/
        │   ├── dev-01/
        │   │   ├── worktree/
        │   │   └── agent.log
        │   ├── research-01/
        │   └── test-01/
        ├── experiments/
        ├── review/
        ├── changes.patch
        └── morning.md
```

- Pin the source commit and create a review branch and worktree for each shift. Workers commit changes locally on separate task branches.
- Integrate verified changes in dependency order and verify the result. Attempt bounded conflict repairs and retain unresolved work for inspection. Start the next round from the latest verified integration commit.
- Keep artifacts and logs alongside the review worktree. The user reviews the result and decides whether to merge into the source branch.
- Allow isolated dependency setup from existing lockfiles in trusted repos. Keep installed dependencies and experiment files in each private environment or worktree.

## 5. Background execution and morning review

Run detached shifts that survive terminal closure. Extend the Omega journal and existing recovery behavior to individual agents, experiments, and integration steps. Expose operations for a future dashboard through the CLI.

```bash
night-shift
night-shift workspace add ~/quadruped
night-shift workspace list
night-shift start quadruped --mode auto --hours 7
night-shift status
night-shift logs
night-shift stop
night-shift resume
night-shift review
```

Report elapsed time, tasks completed and blocked, actual development changes, experiments and measurements, and locations for the consolidated worktree, patch, artifacts, logs, and full report. Derive results from recorded execution evidence.

## 6. Architecture and verification

Separate workspace management, orchestration, agent execution, worktree management, and reporting from the terminal interface for reuse by a graphical dashboard. Preserve configuration-based commands and recovery. Target Linux and Node.js 24 with Omega and Tirion. Build the graphical dashboard after the engine and terminal workflows work end to end.

Verify with automated tests and an installed-package smoke run.

- Install globally and launch from an unrelated directory.
- Add and reopen multiple workspaces.
- Run Dev, Research, and Auto with only a repository.
- Validate autonomous goal selection and concurrent worker isolation.
- Exercise successful integration, conflicts, and verification failures.
- Run an experiment and inspect its recorded evidence.
- Run multiple rounds within a deadline.
- Recover after restart without duplicating experiments or commits.
- Confirm the original checkout is preserved and successful work is available in one review worktree.
