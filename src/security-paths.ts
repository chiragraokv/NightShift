import { lstat, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { listWorkspaces, stateDirectory } from "./workspaces.js";

export function within(root: string, path: string): boolean {
  const part = relative(root, path);
  return part === "" || part !== ".." && !part.startsWith(`..${sep}`) && !isAbsolute(part);
}

export async function authorizedRunDirectory(path: string, explicitRoot?: string): Promise<string> {
  if (!isAbsolute(path) || path.split(sep).includes("..")) throw new Error("Invalid run directory");
  const dir = await realpath(path);
  const metadata = await stat(dir);
  if (!metadata.isDirectory() || metadata.uid !== process.getuid?.()) throw new Error("Run directory is not owned by this user");
  const manifestPath = join(dir, "run.json");
  if (!(await lstat(manifestPath)).isFile()) throw new Error("Run manifest must be a regular file");
  const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
    config?: { workspace?: { id?: string; repo?: string }; repo?: string }
  };
  const roots = [resolve(process.env.NIGHT_SHIFT_RUNS ?? join(stateDirectory(), "runs"))];
  if (explicitRoot) roots.push(explicitRoot);
  if (manifest.config?.workspace?.repo) {
    const saved = (await listWorkspaces()).find(item => item.id === manifest.config?.workspace?.id);
    if (saved && await realpath(saved.repo).catch(() => "") === await realpath(manifest.config.workspace.repo).catch(() => "")) {
      roots.push(resolve(saved.repo, saved.outputDirectory ?? ".night_shift"));
    }
  }
  const allowed = await Promise.all(roots.map(root => realpath(root).catch(() => "")));
  if (!allowed.some(root => root && within(root, dir))) throw new Error("Run directory is outside authorized roots");
  const lock = join(dir, "run.lock");
  const lockInfo = await lstat(lock).catch(error => { if (error.code === "ENOENT") return null; throw error; });
  if (lockInfo && !lockInfo.isFile()) throw new Error("Run lock must be a regular file");
  return dir;
}

export async function authorizedDirectory(path: string | null): Promise<{ dir: string; parent: string }> {
  const rootNames = [homedir(), ...(process.env.NIGHT_SHIFT_IMPORT_ROOTS ?? "").split(":").filter(Boolean),
    ...(await listWorkspaces()).map(workspace => workspace.repo)];
  const roots = await Promise.all(rootNames.map(name => realpath(name).catch(() => "")));
  const input = path || homedir();
  if (input.split(/[\\/]/).includes("..") || input.includes("\0")) throw new Error("Directory is outside authorized roots");
  let dir: string;
  try {
    dir = await realpath(resolve(input));
    if (!(await stat(dir)).isDirectory()) throw new Error("Not a directory");
  } catch {
    throw new Error("Directory is unavailable");
  }
  const root = roots.filter(Boolean).filter(item => within(item, dir)).sort((a, b) => b.length - a.length)[0];
  if (!root) throw new Error("Directory is outside authorized roots");
  return { dir, parent: dir === root ? root : resolve(dir, "..") };
}
