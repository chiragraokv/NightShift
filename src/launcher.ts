import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { appendFile, lstat, mkdir, readFile, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDirectory, read, save } from "./runtime.js";
import { git } from "./edit.js";
import { detectProviders, inspectTirionProfile, type Settings } from "./settings.js";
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
    if (profile.provider === "tirion") {
      if (!profile.profile || !profile.model) throw new Error("Select a Tirion profile and model");
      const selected = await inspectTirionProfile(profile.profile);
      if (!selected.available) throw new Error(`Tirion profile ${profile.profile} is unavailable`);
      if (selected.models.length && !selected.models.includes(profile.model)) throw new Error(`Tirion profile ${profile.profile} does not list ${profile.model}`);
    }
  }
  const config: AutonomousConfig = {
    workspace, provider, profiles, mode: workspace.mode ?? "auto", hours: workspace.hours ?? settings.hours,
    concurrency: workspace.concurrency ?? settings.concurrency, model,
    zoteroLibrary: settings.zoteroLibrary,
    revision: await git(workspace.repo, ["rev-parse", "HEAD"])
  };
  if (!Number.isFinite(config.hours) || config.hours <= 0 || !Number.isSafeInteger(config.concurrency) || config.concurrency < 1 || config.concurrency > 8) throw new Error("Invalid shift hours or concurrency");
  const id = randomUUID();
  const output = join(workspace.repo, ".night_shift");
  await mkdir(output, { mode: 0o700, recursive: true });
  if (!(await lstat(output)).isDirectory()) throw new Error(".night_shift must be a workspace directory");
  const exclude = resolve(workspace.repo, await git(workspace.repo, ["rev-parse", "--git-path", "info/exclude"]));
  const existing = await readFile(exclude, "utf8").catch(error => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  if (!existing.split(/\r?\n/).includes("/.night_shift/")) await appendFile(exclude, "\n/.night_shift/\n");
  const timestamp = new Date().toISOString().replaceAll(":", "-");
  const dir = join(output, `${timestamp}_${id}`);
  await ensureDirectory(dir);
  await save(join(dir, "run.json"), { config, deadline: Date.now() + config.hours * 3_600_000 });
  await ensureDirectory(root);
  const index = resolve(root, id);
  await symlink(dir, index, "dir");
  const child = spawn(process.execPath, [fileURLToPath(new URL("./cli.js", import.meta.url)), "_run", dir], { detached: true, stdio: "ignore" });
  child.unref();
  await save(join(dir, "process.json"), { pid: child.pid });
  return index;
}

export async function stopWorkspaceRun(dir: string) {
  const processInfo = await read<{ pid: number }>(join(dir, "process.json"));
  const pid = processInfo?.pid;
  if (!pid || !Number.isSafeInteger(pid) || pid < 2) throw new Error("Run has no background process");
  const argv = (await readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")).split("\0");
  const index = argv.indexOf("_run");
  if (index < 0 || argv[index + 1] !== dir) throw new Error("Run is no longer active");
  process.kill(pid, "SIGTERM");
}
