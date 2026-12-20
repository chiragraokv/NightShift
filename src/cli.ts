#!/usr/bin/env node
import { randomUUID } from "node:crypto";
import { readdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { spawn } from "node:child_process";
import { ensureDirectory, log, read, save, saveText, Shift } from "./runtime.js";
import { git } from "./edit.js";
import { supervise } from "./job.js";
import { dev, research, type Config } from "./workflows.js";
import { autonomous, type AutonomousConfig } from "./autonomous.js";
import { EventWriter } from "./orchestration/events.js";
import { detectProviders, loadSettings, saveSettings, saveZoteroKey, type Provider, type Settings } from "./settings.js";
import { addWorkspace, discoverCommands, listWorkspaces, saveWorkspace, stateDirectory, type Workspace } from "./workspaces.js";

type Saved = { config: Config | AutonomousConfig; deadline: number };

function isAutonomous(config: Config | AutonomousConfig): config is AutonomousConfig { return "workspace" in config; }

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

async function setup(previous?: Settings): Promise<Settings> {
  if (!process.stdin.isTTY) throw new Error("Setup requires an interactive terminal");
  const found = await detectProviders();
  console.log("\nDetected providers");
  found.forEach((item, index) => console.log(`${index + 1}) ${item.provider} — ${item.available ? item.detail : "unavailable"}`));
  const usable = found.filter(item => item.available);
  if (!usable.length) throw new Error("Install and authenticate Codex, Claude Code, Tirion, or Ollama with a model");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const selected = await rl.question(`Provider number [${previous?.provider ?? usable[0].provider}]: `);
    const provider = selected ? found[Number(selected) - 1] : found.find(item => item.provider === previous?.provider) ?? usable[0];
    if (!provider?.available) throw new Error("Choose an available provider number");
    const model = provider.provider === "ollama" ?
      await rl.question(`Ollama model [${previous?.model ?? provider.models?.[0]}]: `) || previous?.model || provider.models?.[0] : previous?.model;
    const key = await rl.question("Zotero API key (Enter to keep or skip): ");
    const zoteroLibrary = key ? await saveZoteroKey(key.trim()) : previous?.zoteroLibrary;
    const hours = Number(await rl.question(`Default hours [${previous?.hours ?? 7}]: `) || previous?.hours || 7);
    const concurrency = Number(await rl.question(`Concurrent agents [${previous?.concurrency ?? 3}]: `) || previous?.concurrency || 3);
    if (!Number.isFinite(hours) || hours <= 0 || !Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 8) throw new Error("Invalid hours or concurrency");
    const settings: Settings = { provider: provider.provider, model, hours, concurrency, zoteroLibrary };
    await saveSettings(settings);
    return settings;
  } finally { rl.close(); }
}

async function selectWorkspace(): Promise<Workspace | undefined> {
  if (!process.stdin.isTTY) throw new Error("The dashboard needs a terminal. Use --help for commands.");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const workspaces = await listWorkspaces();
      console.log("\nNight Shift workspaces");
      workspaces.forEach(({ name, repo, mode }, index) => console.log(`${index + 1}) ${name}  ${mode ?? "auto"}  ${repo}`));
      const choice = (await rl.question("Select a workspace, [a]dd, [s]ettings, or [q]uit: ")).trim().toLowerCase();
      if (choice === "q") return;
      if (choice === "s") { rl.close(); await setup(await loadSettings()); return selectWorkspace(); }
      if (choice === "a") {
        const path = await rl.question("Trusted Git checkout path: ");
        const agenda = await rl.question("Agenda: ");
        try { await addWorkspace(path.trim(), agenda.trim()); }
        catch (error) { console.error(String(error)); }
        continue;
      }
      const workspace = workspaces[Number(choice) - 1];
      if (workspace) return workspace;
      console.error("Choose a workspace number, a, s, or q.");
    }
  } finally { rl.close(); }
}

async function configureWorkspace(workspace: Workspace, settings: Settings): Promise<Workspace | undefined> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    if (!workspace.agenda) workspace.agenda = (await rl.question(`Agenda for ${workspace.name}: `)).trim();
    if (!workspace.agenda) throw new Error("A workspace agenda is required");
    if (!workspace.allowlist) {
      workspace.allowlist = [];
      const candidates = await discoverCommands(workspace.repo);
      if (candidates.length) {
        console.log("Discovered project commands. Approve commands Night Shift may run for verification.");
        for (const argv of candidates) {
          const answer = (await rl.question(`Approve ${argv.join(" ")}? [y/N]: `)).trim().toLowerCase();
          if (answer === "y") workspace.allowlist.push(argv);
        }
      }
      await saveWorkspace(workspace);
    }
    while (true) {
      console.log(`\n${workspace.name}\nAgenda: ${workspace.agenda}\nMode: ${workspace.mode ?? "auto"}\nProvider: ${workspace.provider ?? settings.provider}\nHours: ${workspace.hours ?? settings.hours}\nAgents: ${workspace.concurrency ?? settings.concurrency}\nApproved commands: ${workspace.allowlist.length}`);
      const choice = (await rl.question("[Enter] Start, [a]genda, [m]ode, [p]rovider, [h]ours, [c]oncurrency, [v]erification, [q]uit: ")).trim().toLowerCase();
      if (choice === "q") return;
      if (choice === "a") workspace.agenda = (await rl.question("Agenda: ")).trim();
      if (choice === "m") {
        const mode = (await rl.question("Mode (auto/dev/research): ")).trim().toLowerCase();
        if (mode === "auto" || mode === "dev" || mode === "research") workspace.mode = mode;
      }
      if (choice === "p") {
        const found = (await detectProviders()).filter(item => item.available);
        found.forEach((item, index) => console.log(`${index + 1}) ${item.provider} ${item.detail}`));
        const selection = Number(await rl.question("Provider number: ")) - 1;
        if (found[selection]) workspace.provider = found[selection].provider;
      }
      if (choice === "h") workspace.hours = Number(await rl.question("Hours: "));
      if (choice === "c") workspace.concurrency = Number(await rl.question("Concurrent agents: "));
      if (choice === "v") {
        workspace.allowlist = [];
        for (const argv of await discoverCommands(workspace.repo)) {
          const answer = (await rl.question(`Approve ${argv.join(" ")}? [y/N]: `)).trim().toLowerCase();
          if (answer === "y") workspace.allowlist.push(argv);
        }
      }
      await saveWorkspace(workspace);
      if (!choice) return workspace;
    }
  } finally { rl.close(); }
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
  const currentState = await read<{ phase?: string }>(join(dir, "state.json"));
  if (currentState?.phase === "finished" && await readFile(join(dir, "morning.md"), "utf8").then(() => true, () => false)) {
    console.log(join(dir, "morning.md"));
    return;
  }
  const { config, deadline } = saved;
  if (config.model.startsWith("ollama:")) {
    process.env.OMEGA_MODEL_FIRST_BYTE_TIMEOUT_MS ??= "300000";
  }
  await log(dir, "worker", { pid: process.pid, mode: config.mode });
  const shift = new Shift(dir, config.model, deadline);
  const heartbeat = () => save(join(dir, "heartbeat.json"), { pid: process.pid, at: Date.now() });
  await heartbeat();
  const pulse = setInterval(() => { void heartbeat().catch(() => undefined); }, 5000);
  pulse.unref();
  try {
    const report = isAutonomous(config) ? await autonomous(shift, config) : config.mode === "dev" ? await dev(shift, config) : await research(shift, config);
    await saveText(join(dir, "morning.md"), report);
    await rm(join(dir, "incomplete.md"), { force: true });
    await log(dir, "report-written", "morning.md");
    console.log(join(dir, "morning.md"));
  } catch (error) {
    await log(dir, "interrupted-or-failed", String(error));
    const state = await read<Record<string, unknown>>(join(dir, "state.json"));
    await saveText(join(dir, "incomplete.md"), `# Incomplete shift\n\n${String(error)}\n\nLast state: ${JSON.stringify(state ?? { phase: "unknown" })}\n\nResume: \`night-shift resume '${dir.replaceAll("'", "'\\''")}'\`\n\nSee shift.jsonl and omega.json.\n`);
    throw error;
  } finally { clearInterval(pulse); }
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

async function startWorkspace(workspace: Workspace, settings: Settings) {
  const provider = workspace.provider ?? settings.provider;
  const available = (await detectProviders()).find(item => item.provider === provider);
  if (!available?.available) throw new Error(`Provider ${provider} is unavailable. Choose another in workspace settings.`);
  const model = provider === "ollama" ? `ollama:${settings.model ?? available.models?.[0]}` : "ollama:qwen2.5:3b";
  const config: AutonomousConfig = {
    workspace, provider, mode: workspace.mode ?? "auto", hours: workspace.hours ?? settings.hours,
    concurrency: workspace.concurrency ?? settings.concurrency, model,
    zoteroLibrary: settings.zoteroLibrary,
    revision: await git(workspace.repo, ["rev-parse", "HEAD"])
  };
  if (!Number.isFinite(config.hours) || config.hours <= 0 || !Number.isSafeInteger(config.concurrency) || config.concurrency < 1 || config.concurrency > 8) throw new Error("Invalid shift hours or concurrency");
  const dir = resolve(stateDirectory(), "runs", randomUUID());
  await ensureDirectory(dir);
  await save(join(dir, "run.json"), { config, deadline: Date.now() + config.hours * 3_600_000 });
  const child = spawn(process.execPath, [process.argv[1], "_run", dir], { detached: true, stdio: "ignore" });
  child.unref();
  await save(join(dir, "process.json"), { pid: child.pid });
  console.log(`Shift started: ${dir}`);
}

async function runs() {
  const dir = join(stateDirectory(), "runs");
  const entries = await readdir(dir).catch(error => { if (error.code === "ENOENT") return []; throw error; });
  return entries.filter(entry => /^[a-f0-9-]{36}$/.test(entry)).sort().reverse().map(entry => join(dir, entry));
}

async function findRun(id?: string) {
  const entries = await runs();
  const match = id ? entries.find(entry => entry.endsWith(id)) : entries[0];
  if (!match) throw new Error("Run not found");
  return match;
}

async function main() {
  const [action, ...args] = process.argv.slice(2);
  if (action === undefined) {
    const settings = await loadSettings() ?? await setup();
    const workspace = await selectWorkspace();
    if (workspace) {
      const configured = await configureWorkspace(workspace, settings);
      if (configured) await startWorkspace(configured, settings);
    }
    return;
  }
  if (action === "_run") return runLocked(resolve(args[0]));
  if (action === "_supervise") return supervise(args[0]);
  if (action === "_execute") return execute(args[0]);
  if (action === "--help") {
    console.log([
      "night-shift",
      "night-shift setup | settings | providers",
      "night-shift workspace add REPO [AGENDA]",
      "night-shift workspace list",
      "night-shift approve-command WORKSPACE -- COMMAND [ARG...]",
      "night-shift start [--config FILE] [--runs DIR]",
      "night-shift start WORKSPACE [--mode auto|dev|research] [--hours N] [--provider NAME]",
      "night-shift status | logs [RUN_ID] | review [RUN_ID] [--json] [--task TASK_ID] | stop [RUN_ID] | resume RUN_DIRECTORY"
    ].join("\n"));
    return;
  }
  if (action === "setup" || action === "settings") { await setup(await loadSettings()); return; }
  if (action === "providers") { for (const item of await detectProviders()) console.log(`${item.provider}\t${item.available ? item.detail : "unavailable"}`); return; }
  if (["status", "logs", "review", "stop"].includes(action)) {
    const json = args.includes("--json");
    const taskFlag = args.indexOf("--task");
    const taskId = taskFlag >= 0 ? args[taskFlag + 1] : undefined;
    if (taskFlag >= 0 && (!taskId || action !== "review")) throw new Error("Use review --task TASK_ID");
    const runId = args.filter((arg, index) => arg !== "--json" && arg !== "--task" && (taskFlag < 0 || index !== taskFlag + 1))[0];
    if (action === "status") {
      const records: unknown[] = [];
      for (const dir of await runs()) {
        const report = await readFile(join(dir, "morning.md"), "utf8").then(() => "complete", async () =>
          readFile(join(dir, "incomplete.md"), "utf8").then(() => "interrupted", () => "running"));
        const heartbeat = await read<{ pid: number; at: number }>(join(dir, "heartbeat.json"));
        const health = report === "running" && heartbeat && Date.now() - heartbeat.at > 15000 ? "stale" : report;
        const state = await read<Record<string, unknown>>(join(dir, "state.json"));
        records.push({ dir, status: health, state: state ?? null, heartbeat: heartbeat ?? null });
        if (!json) console.log(`${dir}\t${health}`);
      }
      if (json) console.log(JSON.stringify(records));
      return;
    }
    const dir = await findRun(runId);
    if (action === "stop") {
      const proc = await read<{ pid: number }>(join(dir, "process.json"));
      if (!proc) throw new Error("Run has no background process");
      process.kill(proc.pid, "SIGTERM");
      console.log(json ? JSON.stringify({ dir, status: "stopped" }) : `Stopped ${dir}`); return;
    }
    if (action === "review" && json) {
      const report = await read<Record<string, unknown>>(join(dir, "report.json"));
      if (!report) throw new Error("Structured report unavailable for this run");
      if (taskId) {
        const task = (report.tasks as Array<{ id: string; commit: string | null }>).find(item => item.id === taskId);
        if (!task) throw new Error("Task not found in report");
        if (task.commit && !/^[a-f0-9]{40}$/.test(task.commit)) throw new Error("Invalid commit in report");
        const saved = await read<Saved>(join(dir, "run.json"));
        if (!saved || !isAutonomous(saved.config)) throw new Error("Task diff requires a workspace shift");
        const diff = task.commit ? await git(saved.config.workspace.repo, ["show", "--format=fuller", "--no-ext-diff", task.commit]) : "";
        console.log(JSON.stringify({ schemaVersion: 1, task, diff })); return;
      }
      console.log(JSON.stringify(report)); return;
    }
    const path = join(dir, action === "logs" ? "shift.jsonl" : "morning.md");
    const content = await readFile(path, "utf8");
    console.log(json ? JSON.stringify(action === "logs" ? content.trim().split("\n").map(line => JSON.parse(line)) : { markdown: content }) : content); return;
  }
  if (action === "workspace") {
    if ((args.length === 2 || args.length === 3) && args[0] === "add") {
      const workspace = await addWorkspace(args[1], args[2]);
      console.log(`${workspace.name}\t${workspace.repo}`);
      return;
    }
    if (args.length === 1 && args[0] === "list") {
      for (const workspace of await listWorkspaces()) console.log(`${workspace.name}\t${workspace.repo}`);
      return;
    }
    throw new Error("Use workspace add REPO [AGENDA] or workspace list");
  }
  if (action === "approve-command") {
    const divider = args.indexOf("--");
    if (divider !== 1 || args.length < 3) throw new Error("Use approve-command WORKSPACE -- COMMAND [ARG...]");
    const workspace = (await listWorkspaces()).find(item => item.id === args[0] || item.name === args[0]);
    if (!workspace) throw new Error("Workspace not found");
    const approved = args.slice(2);
    if (approved.some(part => !part || part.includes("\0"))) throw new Error("Invalid command argument");
    workspace.allowlist ??= [];
    if (!workspace.allowlist.some(command => JSON.stringify(command) === JSON.stringify(approved))) workspace.allowlist.push(approved);
    await saveWorkspace(workspace);
    console.log(JSON.stringify({ workspace: workspace.name, approved }));
    return;
  }
  if (action === "resume" && (args.length === 1 || args.length === 3 && args[1] === "--provider")) {
    const dir = resolve(args[0]);
    if (args.length === 3) {
      const provider = args[2] as Provider;
      const available = (await detectProviders()).find(item => item.provider === provider);
      if (!available?.available) throw new Error("Choose an available provider");
      const saved = await read<Saved>(join(dir, "run.json"));
      if (!saved || !isAutonomous(saved.config)) throw new Error("Provider switching requires a workspace shift");
      saved.config.provider = provider;
      if (provider === "ollama") saved.config.model = `ollama:${available.models?.[0]}`;
      await save(join(dir, "run.json"), saved);
      await (await EventWriter.open(dir)).emit("provider.switch", { provider });
    }
    return runLocked(dir);
  }
  if (action !== "start") throw new Error("Use --help for usage");
  const parsed = parseArgs({ args, allowPositionals: true, options: { config: { type: "string" }, runs: { type: "string" }, mode: { type: "string" }, hours: { type: "string" }, provider: { type: "string" } } });
  const opts = parsed.values;
  if (parsed.positionals.length) {
    const settings = await loadSettings() ?? await setup();
    const workspaces = await listWorkspaces();
    const workspace = workspaces.find(item => item.id === parsed.positionals[0] || item.name === parsed.positionals[0]);
    if (!workspace) throw new Error("Workspace not found");
    if (!workspace.agenda) throw new Error("Workspace agenda missing. Open the dashboard to set it.");
    if (opts.mode) { if (!["auto", "dev", "research"].includes(opts.mode)) throw new Error("Invalid mode"); workspace.mode = opts.mode as Workspace["mode"]; }
    if (opts.hours) workspace.hours = Number(opts.hours);
    if (opts.provider) { if (!["codex", "claude", "tirion", "ollama"].includes(opts.provider)) throw new Error("Invalid provider"); workspace.provider = opts.provider as Provider; }
    await startWorkspace(workspace, settings); return;
  }
  const config = opts.config ? await read<Config>(resolve(opts.config)) : await wizard();
  if (!config) throw new Error("Configuration not found");
  await start(config, opts.runs ?? "runs");
}

main().catch(error => { console.error(String(error)); process.exitCode = 1; });
