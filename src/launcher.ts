import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { appendFile, lstat, mkdir, readFile, realpath, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDirectory, read, save } from "./runtime.js";
import { git } from "./edit.js";
import { detectProviders, type Settings } from "./settings.js";
import { stateDirectory, type Workspace } from "./workspaces.js";
import type { AutonomousConfig } from "./autonomous.js";
import { discoverCodexModels } from "./codex-metadata.js";

export async function launchWorkspace(workspace: Workspace, settings: Settings, root = join(stateDirectory(), "runs")) {
  const profiles = { ...settings.profiles, ...workspace.profiles };
  const provider = profiles.planner?.provider ?? workspace.provider ?? settings.provider;
  const detected = await detectProviders();
  const available = detected.find(item => item.provider === provider);
  if (!available?.available) throw new Error(`Provider ${provider} is unavailable. Choose another in workspace settings.`);
  const model = provider === "ollama" ? `ollama:${settings.model ?? available.models?.[0]}` : "ollama:qwen2.5:3b";
  let codexModels: Awaited<ReturnType<typeof discoverCodexModels>> | undefined;
  for (const profile of Object.values(profiles)) {
    if (!detected.some(item => item.provider === profile.provider && item.available)) throw new Error(`Provider ${profile.provider} is unavailable`);
    if (profile.provider === "codex" && profile.model) {
      codexModels ??= await discoverCodexModels();
      const selected = codexModels.find(item => item.model === profile.model);
      if (!selected) throw new Error(`Codex model ${profile.model} is unavailable. Refresh the model catalog and select another model.`);
      if (profile.effort && !selected.supportedReasoningEfforts?.some(item => item.reasoningEffort === profile.effort)) {
        throw new Error(`Codex model ${profile.model} does not support effort ${profile.effort}`);
      }
    }
    if (profile.provider === "ollama" && profile === profiles.worker) throw new Error("Ollama does not support editing tasks");
  }
  const config: AutonomousConfig = {
    workspace, provider, profiles, mode: workspace.mode ?? "auto", hours: workspace.hours ?? settings.hours,
    concurrency: workspace.concurrency ?? settings.concurrency, model,
    zoteroLibrary: settings.zoteroLibrary,
    revision: await git(workspace.repo, ["rev-parse", "HEAD"])
  };
  if (!Number.isFinite(config.hours) || config.hours <= 0 || !Number.isSafeInteger(config.concurrency) || config.concurrency < 1 || config.concurrency > 8) throw new Error("Invalid shift hours or concurrency");
  const id = randomUUID();
  const relativeOutput = workspace.outputDirectory || ".night_shift";
  if (!/^(?!\/)(?!.*(?:^|\/)\.\.(?:\/|$))[a-zA-Z0-9._/-]+$/.test(relativeOutput) ||
      relativeOutput === "." || relativeOutput.startsWith(".git/")) throw new Error("Output directory must be inside the workspace");
  const output = resolve(workspace.repo, relativeOutput);
  await mkdir(output, { mode: 0o700, recursive: true });
  if (!(await lstat(output)).isDirectory()) throw new Error(".night_shift must be a workspace directory");
  if (!(await realpath(output)).startsWith((await realpath(workspace.repo)) + "/")) {
    throw new Error("Output directory resolves outside the workspace");
  }
  const exclude = resolve(workspace.repo, await git(workspace.repo, ["rev-parse", "--git-path", "info/exclude"]));
  const existing = await readFile(exclude, "utf8").catch(error => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  const excludeEntry = "/" + relativeOutput.replace(/\/$/, "") + "/";
  if (!existing.split(/\r?\n/).includes(excludeEntry)) await appendFile(exclude, "\n" + excludeEntry + "\n");
  const timestamp = new Date().toISOString().replaceAll(":", "-");
  const dir = join(output, `${timestamp}_${id}`);
  if (await lstat(dir).then(() => true, () => false)) throw new Error("Output directory already exists");
  await ensureDirectory(dir);
  await save(join(dir, "run.json"), { config, deadline: Date.now() + config.hours * 3_600_000 });
  await ensureDirectory(root);
  const index = resolve(root, id);
  await symlink(dir, index, "dir");
  const child = spawn(process.execPath, [fileURLToPath(new URL("./cli.js", import.meta.url)), "_run", dir], { detached: true, stdio: "ignore" });
  child.unref();
  await save(join(dir, "process.json"), { pid: child.pid, at: Date.now() });
  return index;
}

export async function stopWorkspaceRun(dir: string) {
  const runDirectory = await realpath(dir);
  const processInfo = await read<{ pid: number }>(join(dir, "process.json"));
  const pid = processInfo?.pid;
  if (!pid || !Number.isSafeInteger(pid) || pid < 2) throw new Error("Run has no background process");
  const argv = (await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")).split("\0");
  const index = argv.indexOf("_run");
  if (index < 0 || argv[index + 1] !== runDirectory) throw new Error("Run is no longer active");
  process.kill(pid, "SIGTERM");
}

export async function resumeWorkspaceRun(dir: string) {
  const runDirectory = await realpath(dir);
  const saved = await read<{ deadline: number; config?: { hours?: number } }>(join(dir, "run.json"));
  if (!saved) throw new Error("Run checkpoint is missing");
  if (Date.now() >= saved.deadline) {
    saved.deadline = Date.now() + Math.max(0.03, saved.config?.hours ?? 1) * 3_600_000;
    await save(join(dir, "run.json"), saved);
  }
  const previous = await read<{ pid: number; at?: number }>(join(dir, "process.json"));
  if (previous?.pid) {
    const argv = (await readFile(`/proc/${previous.pid}/cmdline`, "utf8").catch(() => "")).split("\0");
    if (argv.includes("_run") && argv.includes(runDirectory) ||
        previous.at && Date.now() - previous.at < 10_000 && argv[0]) throw new Error("The previous supervisor is still starting or running");
  }
  const child = spawn(process.execPath, [fileURLToPath(new URL("./cli.js", import.meta.url)), "_run", runDirectory],
    { detached: true, stdio: "ignore" });
  child.unref();
  await save(join(dir, "process.json"), { pid: child.pid, at: Date.now() });
}
