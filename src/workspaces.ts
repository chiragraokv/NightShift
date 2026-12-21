import { createHash } from "node:crypto";
import { readFile, readdir, realpath, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { git } from "./edit.js";
import { ensureDirectory, read, save } from "./runtime.js";
import type { Provider, RoleProfiles } from "./settings.js";

export type Workspace = { profiles?: RoleProfiles; id: string; name: string; repo: string; agenda?: string; mode?: "dev" | "research" | "auto"; provider?: Provider; hours?: number; concurrency?: number; branch?: string; allowlist?: string[][]; autonomy?: 0 | 1 | 2 | 3; sonarProject?: string; outputDirectory?: string; debug?: boolean };

export async function discoverCommands(repo: string): Promise<string[][]> {
  const manifest = await readFile(join(repo, "package.json"), "utf8").then(text => JSON.parse(text) as { scripts?: Record<string, string> }, () => null);
  const commands = Object.keys(manifest?.scripts ?? {}).filter(name => ["test", "lint", "build", "typecheck"].includes(name)).map(name => ["npm", "run", name]);
  const files = await readdir(repo);
  if (files.includes("pyproject.toml") || files.includes("pytest.ini")) commands.push(["python3", "-m", "pytest", "-q"]);
  if (files.includes("Cargo.toml")) commands.push(["cargo", "test"]);
  if (files.includes("go.mod")) commands.push(["go", "test", "./..."]);
  return commands;
}

export function stateDirectory() {
  return resolve(process.env.NIGHT_SHIFT_HOME || join(homedir(), ".nightshift"));
}

export async function addWorkspace(path: string, agenda?: string): Promise<Workspace> {
  if (!path.trim()) throw new Error("Enter a local Git checkout path");
  const checkout = path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(path);
  const repo = await realpath(await git(checkout, ["rev-parse", "--show-toplevel"]));
  await git(repo, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const id = createHash("sha256").update(repo).digest("hex");
  const existing = await read<Workspace>(join(stateDirectory(), "workspaces", id + ".json"));
  const branch = await git(repo, ["branch", "--show-current"]);
  const workspace = { id, name: basename(repo), repo, branch, ...existing, ...(agenda ? { agenda } : {}), autonomy: existing?.autonomy ?? 2 };
  const dir = join(stateDirectory(), "workspaces");
  await ensureDirectory(dir);
  await save(join(dir, id + ".json"), workspace);
  return workspace;
}

export async function saveWorkspace(workspace: Workspace) {
  if (!workspace.agenda?.trim()) throw new Error("A workspace agenda is required");
  await ensureDirectory(join(stateDirectory(), "workspaces"));
  await save(join(stateDirectory(), "workspaces", workspace.id + ".json"), workspace);
}

export async function removeWorkspace(id: string) {
  if (!/^[a-f0-9]{64}$/.test(id)) throw new Error("Invalid workspace ID");
  await unlink(join(stateDirectory(), "workspaces", id + ".json"));
}

export async function listWorkspaces(): Promise<Workspace[]> {
  const dir = join(stateDirectory(), "workspaces");
  const files = await readdir(dir).catch(error => {
    if (error.code !== "ENOENT") throw error;
    return [];
  });
  const records = await Promise.all(files.filter(file => /^[a-f0-9]{64}\.json$/.test(file))
    .map(file => read<Workspace>(join(dir, file))));
  return records.filter(record => record !== undefined).sort((a, b) => a.repo.localeCompare(b.repo));
}
