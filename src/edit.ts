import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { setTimeout as sleep } from "node:timers/promises";
import { command, localEnv, log, type Shift } from "./runtime.js";
import { checks, github, type Pull } from "./services.js";

export type Target = {
  repo: string; revision: string; github?: string; sonarProject?: string;
  tests?: string[][]; benchmark?: string[]; publish?: boolean;
  base?: string; gateContext?: string; gateApp?: string;
};

export async function git(cwd: string, args: string[], ms = 30_000) {
  const result = await command(["git", ...args], cwd, ms);
  if (result.code) throw new Error(`git ${args[0]} failed: ${result.output}`);
  return result.output.trimEnd();
}

export async function checkout(s: Shift, target: Target) {
  const cwd = join(s.dir, "worktree");
  await s.step("checkout", async () => {
    const existing = await command(["git", "rev-parse", "--is-inside-work-tree"], cwd, 5000).catch(() => null);
    if (!existing || existing.code) await git(target.repo, ["worktree", "add", "--detach", cwd, target.revision]);
    return cwd;
  });
  return cwd;
}

export async function edit(s: Shift, cwd: string, id: string, task: string) {
  return s.step(id, async () => {
    await log(s.dir, "tirion-request", { id, task });
    const result = await command([
      "tirion", "--access", "workspace", "--shell-sandbox", "required",
      "--session-id", `${basename(s.dir)}-${id}`, "--resume-existing",
      "--prompt-permission-mode", "fail-on-ask", "--prompt",
      `Implement this approved bounded code task. Use only this checkout. Do not commit, push, change CI security policy, weaken tests, or execute untrusted commands.\n${task}`
    ], cwd, s.remaining());
    await log(s.dir, "tirion-result", { id, ...result });
    if (result.code) throw new Error(`Tirion failed in ${id}; see shift.jsonl`);
    return result.output;
  });
}

export async function testCommands(s: Shift, cwd: string, commands: string[][], id: string, timeout = Infinity) {
  return s.step(id, async () => {
    const results = [];
    for (const argv of commands) {
      const result = await command(argv, cwd, Math.min(timeout, s.remaining()), localEnv());
      results.push({ argv, ...result });
      await log(s.dir, "test", { argv, code: result.code });
    }
    return results;
  });
}

export async function handoff(s: Shift, t: Target, cwd: string, passed: boolean, attempt = "initial") {
  const revision = await s.step("patch-" + attempt, async () => {
    await git(cwd, ["add", "-A"]);
    const { stdout: diff } = await promisify(execFile)("git", ["diff", "--cached", "--binary", t.revision],
      { cwd, maxBuffer: 32 * 1024 * 1024, timeout: 30_000 });
    if (diff) await writeFile(join(s.dir, "changes.patch"), diff, { mode: 0o600 });
    return diff.length > 0;
  });
  if (!passed || !revision || !t.publish || !t.github) return { patch: revision, checks: passed ? "local-passed" : "local-failed", pr: null };
  const repo = t.github;
  const branch = "night-shift/" + basename(s.dir);
  const [owner] = repo.split("/");
  const query = `/repos/${repo}/pulls?state=open&head=${encodeURIComponent(owner + ":" + branch)}`;
  if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("Invalid GitHub repository");
  const expectedSha = await s.step("push-" + attempt, async () => {
    const staged = await git(cwd, ["diff", "--cached", "--name-only"]);
    if (staged) {
      await git(cwd, ["-c", "user.name=Night Shift", "-c", "user.email=night-shift@users.noreply.github.com",
        "commit", "-m", "Prepare Night Shift changes"]);
    }
    const sha = await git(cwd, ["rev-parse", "HEAD"]);
    await git(cwd, ["push", `git@github.com:${repo}.git`, `HEAD:refs/heads/${branch}`], Math.min(120_000, s.remaining()));
    return sha;
  });
  const number = await s.step("pull-request", async () => {
    const existing = await github<Pull[]>(query);
    if (existing[0]) return existing[0].number;
    const pr = await github<Pull>(`/repos/${repo}/pulls`, {
      method: "POST", body: JSON.stringify({
        title: "Night Shift changes", head: branch, base: t.base ?? "main", draft: true,
        body: "Human review required. Verify the latest SonarQube check before merging."
      })
    });
    return pr.number;
  });
  const prPath = `/repos/${repo}/pulls/${number}`;
  let pr = await github<Pull>(prPath);
  const context = t.gateContext ?? "SonarCloud Code Analysis";
  const app = t.gateApp ?? "sonarcloud";
  const until = Date.now() + Math.max(0, Math.min(10 * 60_000, s.deadline - Date.now() - 90_000));
  let gate = pr.head.sha === expectedSha ? await checks(repo, pr, context, app) : "pending";
  while (gate === "pending" && pr.head.sha === expectedSha && Date.now() + 15_000 < until) {
    await log(s.dir, "sonar-waiting", expectedSha);
    await sleep(15_000);
    pr = await github<Pull>(prPath);
    if (pr.head.sha === expectedSha) gate = await checks(repo, pr, context, app);
  }
  pr = await github<Pull>(prPath);
  if (pr.head.sha !== expectedSha) gate = "pending";
  let protection = false;
  try {
    const rules = await github<Array<{ type: string; parameters?: { required_status_checks?: Array<{ context: string; integration_id?: number }> } }>>(
      `/repos/${repo}/rules/branches/${encodeURIComponent(pr.base.ref)}`);
    protection = rules.some(rule => rule.type === "required_status_checks" &&
      rule.parameters?.required_status_checks?.some(check => check.context === context));
  } catch { /* readiness remains unverified */ }
  return { patch: true, pr: pr.html_url, number, sha: pr.head.sha, checks: gate, protection, ready: gate === "passed" && protection };
}
