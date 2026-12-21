import { chmod, readFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { command, ensureDirectory, read, save, registerSecret } from "./runtime.js";
import { stateDirectory } from "./workspaces.js";

export type Provider = "codex" | "claude" | "tirion" | "ollama";
export type AgentProfile = { provider: Provider; model?: string; effort?: string; profile?: string; permission?: "full" | "restricted" };
export type RoleProfiles = Partial<Record<"planner" | "worker" | "reviewer", AgentProfile>>;
export type Settings = { profiles?: RoleProfiles; provider: Provider; model?: string; hours: number; concurrency: number; zoteroLibrary?: string };
export type Detection = { provider: Provider; available: boolean; detail: string; models?: string[] };

export async function inspectTirionProfile(profile: string) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(profile)) throw new Error("Invalid Tirion profile");
  const result = await command(["tirion", "providers", "show", profile], process.cwd(), 5000).catch(() => null);
  return {
    available: result?.code === 0 && /status\s+\+ ok/.test(result.output),
    models: [...new Set([...((result?.output ?? "").matchAll(/^\s+- (\S+) [—–]/gm))].map(match => match[1]))]
  };
}

const names: Provider[] = ["codex", "claude", "tirion", "ollama"];
export async function detectProviders(): Promise<Detection[]> {
  return Promise.all(names.map(async provider => {
    const check = await command([provider === "claude" ? "claude" : provider, "--version"], process.cwd(), 5000).catch(() => null);
    if (!check || check.code) return { provider, available: false, detail: "not installed" };
    if (provider === "codex" || provider === "claude") {
      const auth = await command(provider === "codex" ? ["codex", "login", "status"] : ["claude", "auth", "status"], process.cwd(), 5000).catch(() => null);
      return { provider, available: auth?.code === 0, detail: auth?.code === 0 ? "authenticated" : "sign in required" };
    }
    if (provider === "tirion") {
      const auth = await command(["tirion", "providers", "list"], process.cwd(), 5000).catch(() => null);
      return { provider, available: auth?.code === 0 && /\+ ok/.test(auth.output), detail: auth?.code === 0 && /\+ ok/.test(auth.output) ? "configured" : "configure a Tirion provider" };
    }
    const models = await command(["ollama", "list"], process.cwd(), 5000).catch(() => null);
    const names = models?.code === 0 ? models.output.trim().split("\n").slice(1).map(line => line.split(/\s+/)[0]).filter(Boolean) : [];
    const tirion = await command(["tirion", "providers", "list"], process.cwd(), 5000).catch(() => null);
    const ready = names.length > 0 && tirion?.code === 0 && /ollama\s+\+ ok/.test(tirion.output);
    return { provider, available: ready, detail: ready ? names.join(", ") : "Ollama model and Tirion Ollama provider required", models: names };
  }));
}

export async function loadSettings(): Promise<Settings | undefined> {
  return read<Settings>(join(stateDirectory(), "settings.json"));
}
export async function saveSettings(settings: Settings) {
  await ensureDirectory(stateDirectory());
  await save(join(stateDirectory(), "settings.json"), settings);
}

export async function saveZoteroKey(key: string): Promise<string> {
  registerSecret(key);
  const response = await fetch("https://api.zotero.org/keys/current", {
    headers: { "Zotero-API-Key": key, "Zotero-API-Version": "3" },
    signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error(`Zotero rejected API key (HTTP ${response.status})`);
  const info = await response.json() as { userID?: number };
  if (!info.userID) throw new Error("Zotero key has no personal library");
  await ensureDirectory(stateDirectory());
  const stored = await new Promise<boolean>(resolve => {
    const child = spawn("secret-tool", ["store", "--label=Night Shift Zotero", "app", "night-shift", "credential", "zotero"], { stdio: ["pipe", "ignore", "ignore"] });
    child.once("error", () => resolve(false));
    child.once("close", code => resolve(code === 0));
    child.stdin.on("error", () => resolve(false));
    child.stdin.end(key);
  });
  if (stored) return `users/${info.userID}`;
  const path = join(stateDirectory(), "credentials.json");
  await writeFile(path, JSON.stringify({ zoteroApiKey: key }), { mode: 0o600 });
  await chmod(path, 0o600);
  return `users/${info.userID}`;
}
export async function zoteroKey(): Promise<string | undefined> {
  if (process.env.ZOTERO_API_KEY) { registerSecret(process.env.ZOTERO_API_KEY); return process.env.ZOTERO_API_KEY; }
  const secret = await command(["secret-tool", "lookup", "app", "night-shift", "credential", "zotero"], process.cwd(), 5000).catch(() => null);
  if (secret?.code === 0 && secret.output.trim()) { registerSecret(secret.output.trim()); return secret.output.trim(); }
  const path = join(stateDirectory(), "credentials.json");
  try {
    const key = (JSON.parse(await readFile(path, "utf8")) as { zoteroApiKey?: string }).zoteroApiKey;
    if (key) registerSecret(key);
    return key;
  }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
}
