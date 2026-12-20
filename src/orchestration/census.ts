import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { git } from "../edit.js";
import { command } from "../runtime.js";

export type Census = {
  branch: string; files: string[]; languages: Array<{ extension: string; count: number }>;
  readme: string; tests: string[]; experiments: string[]; manifests: string[];
  ci: string[]; recentCommits: string[]; churn: string[]; todos: string[];
  github: "available" | "unavailable";
};
export async function census(repo: string): Promise<Census> {
  const files = (await git(repo, ["ls-files"])).split("\n").filter(Boolean);
  const readme = files.find(file => /^readme\.md$/i.test(file));
  const extensions = new Map<string, number>();
  for (const file of files) {
    const extension = extname(file).toLowerCase();
    if (extension) extensions.set(extension, (extensions.get(extension) ?? 0) + 1);
  }
  const recent = await git(repo, ["log", "-20", "--format=%h %s"]);
  const churnRaw = await git(repo, ["log", "--since=90.days", "--format=", "--name-only"]);
  const counts = new Map<string, number>();
  for (const file of churnRaw.split("\n").filter(Boolean)) counts.set(file, (counts.get(file) ?? 0) + 1);
  const todo = await command(["git", "grep", "-n", "-E", "TODO|FIXME|HACK"], repo, 15000).catch(() => null);
  const gh = await command(["gh", "auth", "status"], repo, 5000).catch(() => null);
  return {
    branch: await git(repo, ["branch", "--show-current"]), files: files.slice(0, 500),
    languages: [...extensions].map(([extension, count]) => ({ extension, count })).sort((a, b) => b.count - a.count).slice(0, 20),
    readme: readme ? (await readFile(join(repo, readme), "utf8")).slice(0, 6000) : "",
    tests: files.filter(file => /(^|\/)(test|tests|specs)\//i.test(file)).slice(0, 60),
    experiments: files.filter(file => /experiment|eval|benchmark|train|play/i.test(file)).slice(0, 60),
    manifests: files.filter(file => /(^|\/)(package\.json|pyproject\.toml|Cargo\.toml|go\.mod|Makefile)$/.test(file)).slice(0, 40),
    ci: files.filter(file => file.startsWith(".github/workflows/")).slice(0, 30),
    recentCommits: recent.split("\n").slice(0, 20),
    churn: [...counts].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([file, count]) => `${file} (${count})`),
    todos: todo?.code === 0 ? todo.output.split("\n").slice(0, 50) : [],
    github: gh?.code === 0 ? "available" : "unavailable"
  };
}
