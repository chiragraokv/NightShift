import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { integrateCommit } from "../orchestration/integrate.js";

const exec = promisify(execFile);
async function git(repo: string, ...args: string[]) { return (await exec("git", ["-C", repo, ...args])).stdout.trim(); }

test("integration keeps conflicting branches and skips an already applied patch", async () => {
  const root = await mkdtemp(join(tmpdir(), "night-shift-integrate-"));
  const repo = join(root, "repo");
  const review = join(root, "review");
  const a = join(root, "a");
  const b = join(root, "b");
  try {
    await exec("git", ["init", "-q", repo]);
    await writeFile(join(repo, "README.md"), "base\n");
    await git(repo, "add", ".");
    await git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "base");
    await git(repo, "worktree", "add", "-q", "-b", "review", review);
    await git(repo, "worktree", "add", "-q", "-b", "worker-a", a);
    await git(repo, "worktree", "add", "-q", "-b", "worker-b", b);
    await writeFile(join(a, "README.md"), "change A\n");
    await git(a, "add", ".");
    await git(a, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "A");
    await writeFile(join(b, "README.md"), "change B\n");
    await git(b, "add", ".");
    await git(b, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "B");
    assert.equal(await integrateCommit(review, await git(a, "rev-parse", "HEAD"), 10000), "integrated");
    const head = await git(review, "rev-parse", "HEAD");
    assert.equal(await integrateCommit(review, await git(a, "rev-parse", "HEAD"), 10000), "integrated");
    assert.equal(await git(review, "rev-parse", "HEAD"), head);
    assert.equal(await integrateCommit(review, await git(b, "rev-parse", "HEAD"), 10000), "conflict");
    assert.equal(await readFile(join(review, "README.md"), "utf8"), "change A\n");
    assert.equal(await git(review, "status", "--porcelain"), "");
    assert.equal(await readFile(join(repo, "README.md"), "utf8"), "base\n");
  } finally { await rm(root, { recursive: true, force: true }); }
});
