import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDirectory, save } from "./runtime.js";
import { git } from "./edit.js";
import { detectProviders, inspectTirionProfile, type Settings } from "./settings.js";
import { stateDirectory, type Workspace } from "./workspaces.js";
import type { AutonomousConfig } from "./autonomous.js";

export async function launchWorkspace(workspace: Workspace, settings: Settings, root = join(stateDirectory(), "runs")) {
  const profiles = { ...settings.profiles, ...workspace.profiles };
  const provider = profiles.planner?.provider ?? workspace.provider ?? settings.provider;
  const detected = await detectProviders();
  const available = detected.find(item => item.provider === provider);
  if (!available?.available) throw new Error(`Provider ${provider} is unavailable. Choose another in workspace settings.`);
  const model = provider === "ollama" ? `ollama:${settings.model ?? available.models?.[0]}` : "ollama:qwen2.5:3b";
  for (const profile of Object.values(profiles)) {
    if (!detected.some(item => item.provider === profile.provider && item.available)) throw new Error(`Provider ${profile.provider} is unavailable`);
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
  const dir = resolve(root, randomUUID());
  await ensureDirectory(dir);
  await save(join(dir, "run.json"), { config, deadline: Date.now() + config.hours * 3_600_000 });
  const child = spawn(process.execPath, [fileURLToPath(new URL("./cli.js", import.meta.url)), "_run", dir], { detached: true, stdio: "ignore" });
  child.unref();
  await save(join(dir, "process.json"), { pid: child.pid });
  return dir;
}
