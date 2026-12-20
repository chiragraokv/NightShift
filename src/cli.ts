#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { spawn } from "node:child_process";
import { ensureDirectory, log, read, save, Shift } from "./runtime.js";
import { git } from "./edit.js";
import { supervise } from "./job.js";
import { dev, research, type Config } from "./workflows.js";
import { addWorkspace, listWorkspaces, stateDirectory, type Workspace } from "./workspaces.js";

type Saved = { config: Config; deadline: number };

async function wizard(workspace?: Workspace): Promise<Config> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const mode = (await rl.question("1) Dev   2) Research\nMode: ")).trim().toLowerCase();
    if (!["1", "2", "dev", "research"].includes(mode)) throw new Error("Choose Dev or Research");
    const repo = workspace?.repo ?? resolve(await rl.question("Trusted Git checkout [.]: ") || ".");
    const hours = Number(await rl.question("Time budget in hours [7]: ") || "7");
    const common = { repo, revision: "HEAD", hours, model: process.env.OMEGA_MODEL ?? "ollama:qwen2.5:3b" };
    if (mode === "1" || mode === "dev") {
      const agenda = await rl.question("Approved agenda: ");
      const allowEdits = (await rl.question("Allow Tirion to edit a separate checkout? [y/N]: ")) === "y";
      const tests = JSON.parse(await rl.question('Approved test argument arrays [[]]: ') || "[]");
      return { ...common, mode: "dev", agenda, allowEdits, tests,
        github: await rl.question("GitHub owner/repo for PR review (optional): ") || undefined,
        sonarProject: await rl.question("SonarCloud project key (optional): ") || undefined };
    }
    const question = await rl.question("Research question: ");
    const data = await rl.question("Data and paths: ");
    const metric = await rl.question("Metric: ");
    const library = await rl.question("Zotero library (users/123 or groups/123): ");
    const key = await rl.question("Zotero collection key: ");
    const path = (await rl.question("Generate an experiment with Tirion? [y/N]: ")) === "y" ? "generate" : "existing";
    const script = await rl.question("Python script path relative to checkout: ");
    const args = JSON.parse(await rl.question("Approved Python argument array [[]]: ") || "[]");
    const smokeArgs = path === "generate" ? JSON.parse(await rl.question("Approved smoke argument array [[]]: ") || "[]") : undefined;
    const cpuSeconds = Number(await rl.question("Experiment CPU seconds [3600]: ") || "3600");
    return { ...common, mode: "research", question, data, metric, script, path, args, smokeArgs, cpuSeconds, zotero: { library, key } };
  } finally { rl.close(); }
}

async function selectWorkspace(): Promise<Workspace | undefined> {
  if (!process.stdin.isTTY) throw new Error("The dashboard needs a terminal. Use --help for commands.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const workspaces = await listWorkspaces();
      console.log("\nNight Shift workspaces");
      workspaces.forEach(({ name, repo }, index) => console.log(`${index + 1}) ${name} (${repo})`));
      const choice = (await rl.question("Select a workspace, [a]dd a workspace, or [q]uit: ")).trim().toLowerCase();
      if (choice === "q") return;
      if (choice === "a") {
        const path = await rl.question("Trusted Git checkout path: ");
        try {
          await addWorkspace(path.trim());
        } catch (error) {
          console.error(String(error));
        }
        continue;
      }
      const workspace = workspaces[Number(choice) - 1];
      if (workspace) return workspace;
      console.error("Choose a workspace number, a, or q.");
    }
  } finally {
    rl.close();
  }
}

function argv(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(a => typeof a === "string");
}

function validate(c: Config) {
  if (!["dev", "research"].includes(c.mode) || !c.repo || !c.model ||
      !Number.isFinite(c.hours) || c.hours < 0.03 || c.hours > 72) throw new Error("Invalid mode, repository, model or time budget");
  if (c.tests?.some(cmd => !argv(cmd) || !cmd[0]) || c.benchmark && (!argv(c.benchmark) || !c.benchmark[0])) throw new Error("Commands must be argument arrays");
  if (c.github && !/^[\w.-]+\/[\w.-]+$/.test(c.github)) throw new Error("Expected GitHub owner/repo");
  if (c.publish && (!c.github || !process.env.GITHUB_TOKEN)) throw new Error("PR publication needs github and GITHUB_TOKEN");
  if (c.mode === "dev" && !c.agenda?.trim()) throw new Error("A Dev agenda is required");
  if (c.mode === "research" && (
    !c.question || !c.data || !c.metric || !c.script?.endsWith(".py") ||
    !["generate", "existing"].includes(c.path) || !Number.isSafeInteger(c.cpuSeconds) || c.cpuSeconds < 1 ||
    (!c.zotero && !c.paperSnapshot) || !argv(c.args ?? []) || c.path === "generate" && !argv(c.smokeArgs) ||
    c.checkpoint && (!c.checkpoint.file || !argv(c.checkpoint.args))
  )) throw new Error("Invalid research brief, script, Zotero source or budget");
}

async function execute(dir: string) {
  const saved = await read<Saved>(join(dir, "run.json"));
  if (!saved) throw new Error("Run does not exist");
  const { config, deadline } = saved;
  if (config.model.startsWith("ollama:")) {
    process.env.OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS ??= "300000";
  }
  await log(dir, "worker", { pid: process.pid, mode: config.mode });
  const shift = new Shift(dir, config.model, deadline);
  try {
    const report = config.mode === "dev" ? await dev(shift, config) : await research(shift, config);
    await writeFile(join(dir, "morning.md"), report, { mode: 0o600 });
    await log(dir, "report-written", "morning.md");
    console.log(join(dir, "morning.md"));
  } catch (error) {
    await log(dir, "interrupted-or-failed", String(error));
    await writeFile(join(dir, "incomplete.md"), `# Incomplete shift\n\n${String(error)}\n\nSee shift.jsonl and omega.json.\n`, { mode: 0o600 });
    throw error;
  }
}

function runLocked(dir: string) {
  return new Promise<void>((done, fail) => {
    const child = spawn("flock", ["-n", "--no-fork", join(dir, "run.lock"), process.execPath, process.argv[1], "_execute", dir], { stdio: "inherit" });
    const stop = () => child.kill("SIGTERM");
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
    child.once("error", fail);
    child.once("exit", code => {
      process.removeListener("SIGTERM", stop);
      process.removeListener("SIGINT", stop);
      if (code === 0) done();
      else fail(new Error("Shift stopped, failed, or another worker holds the run lock"));
    });
  });
}

async function start(config: Config, runs: string) {
  validate(config);
  config.repo = resolve(config.repo);
  config.revision = await git(config.repo, ["rev-parse", "--verify", "--end-of-options", `${config.revision ?? "HEAD"}^{commit}`]);
  if (config.mode === "research" && config.paperSnapshot) config.paperSnapshot = resolve(config.paperSnapshot);
  const dir = resolve(runs, randomUUID());
  await ensureDirectory(dir);
  await save(join(dir, "run.json"), { config, deadline: Date.now() + config.hours * 3_600_000 });
  console.log(`Run directory: ${dir}`);
  await runLocked(dir);
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (action === undefined) {
    const workspace = await selectWorkspace();
    if (workspace) await start(await wizard(workspace), join(stateDirectory(), "runs"));
    return;
  }
  if (action === "_supervise") return supervise(args[0]);
  if (action === "_execute") return execute(args[0]);
  if (action === "--help") {
    console.log([
      "night-shift",
      "night-shift workspace add REPO",
      "night-shift workspace list",
      "night-shift start [--config FILE] [--runs DIR]",
      "night-shift resume RUN_DIRECTORY"
    ].join("\n"));
    return;
  }
  if (action === "workspace") {
    if (args.length === 2 && args[0] === "add") {
      const workspace = await addWorkspace(args[1]);
      console.log(`${workspace.name}\t${workspace.repo}`);
      return;
    }
    if (args.length === 1 && args[0] === "list") {
      for (const workspace of await listWorkspaces()) console.log(`${workspace.name}\t${workspace.repo}`);
      return;
    }
    throw new Error("Use workspace add REPO or workspace list");
  }
  if (action === "resume" && args.length === 1) return runLocked(resolve(args[0]));
  if (action !== "start") throw new Error("Use --help for usage");
  const opts = parseArgs({ args, options: { config: { type: "string" }, runs: { type: "string" } } }).values;
  const config = opts.config ? await read<Config>(resolve(opts.config)) : await wizard();
  if (!config) throw new Error("Configuration not found");
  await start(config, opts.runs ?? "runs");
}

main().catch(error => { console.error(String(error)); process.exitCode = 1; });
