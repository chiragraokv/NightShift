import { createHash } from "node:crypto";
import { readdir, realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { git } from "./edit.js";
import { ensureDirectory, read, save } from "./runtime.js";

export type Workspace = { id: string; name: string; repo: string };

export function stateDirectory() {
  return resolve(process.env.NIGHT_SHIFT_HOME || join(homedir(), ".nightshift"));
}

export async function addWorkspace(path: string): Promise<Workspace> {
  if (!path.trim()) throw new Error("Enter a local Git checkout path");
  const checkout = path.startsWith("~/") ? join(homedir(), path.slice(2)) : resolve(path);
  const repo = await realpath(await git(checkout, ["rev-parse", "--show-toplevel"]));
  await git(repo, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const id = createHash("sha256").update(repo).digest("hex");
  const workspace = { id, name: basename(repo), repo };
  const dir = join(stateDirectory(), "workspaces");
  await ensureDirectory(dir);
  await save(join(dir, id + ".json"), workspace);
  return workspace;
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
