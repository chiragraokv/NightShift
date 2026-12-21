import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { authorizedDirectory, authorizedRunDirectory } from "../security-paths.js";
import { safePath } from "../workflows.js";

const exec = promisify(execFile);
test("directory browser rejects traversal and symlink escapes", async () => {
  const root = await mkdtemp(join(tmpdir(), "ns-roots-"));
  const old = process.env.NIGHT_SHIFT_IMPORT_ROOTS;
  process.env.NIGHT_SHIFT_IMPORT_ROOTS = root;
  try {
    const child = join(root, "project");
    await mkdir(child);
    await symlink("/etc", join(root, "escape"));
    assert.equal((await authorizedDirectory(child)).dir, child);
    await assert.rejects(authorizedDirectory(`${root}/../etc`), /outside authorized roots/);
    await assert.rejects(authorizedDirectory("/etc"), /outside authorized roots/);
    await assert.rejects(authorizedDirectory(join(root, "escape")), /outside authorized roots/);
    await assert.rejects(authorizedDirectory(join(root, "missing")), /unavailable/);
  } finally {
    if (old === undefined) delete process.env.NIGHT_SHIFT_IMPORT_ROOTS;
    else process.env.NIGHT_SHIFT_IMPORT_ROOTS = old;
    await rm(root, { recursive: true, force: true });
  }
});

test("research paths reject symlinks outside the checkout", async () => {
  const root = await mkdtemp(join(tmpdir(), "ns-script-"));
  const checkout = join(root, "repo");
  await mkdir(checkout);
  try {
    await writeFile(join(checkout, "valid.py"), "print(1)\n");
    await writeFile(join(root, "outside.py"), "print('outside')\n");
    await symlink(join(root, "outside.py"), join(checkout, "linked.py"));
    assert.equal(await safePath(checkout, "valid.py"), join(checkout, "valid.py"));
    await assert.rejects(safePath(checkout, "../outside.py"), /within the checkout/);
    await assert.rejects(safePath(checkout, "linked.py"), /within the checkout/);
    await assert.rejects(safePath(checkout, join(root, "outside.py")), /within the checkout/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("run lock accepts metacharacters as path data and rejects lock symlinks", { timeout: 10000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "ns-lock-"));
  const dir = join(root, "run;touch pwned");
  const cli = resolve(dirname(fileURLToPath(import.meta.url)), "../cli.js");
  const previousRoot = process.env.NIGHT_SHIFT_RUNS;
  process.env.NIGHT_SHIFT_RUNS = root;
  await mkdir(dir);
  try {
    await writeFile(join(dir, "run.json"), JSON.stringify({ config: { mode: "dev", repo: root, model: "unused", hours: 1 }, deadline: Date.now() + 10000 }));
    await writeFile(join(dir, "state.json"), JSON.stringify({ phase: "finished" }));
    await writeFile(join(dir, "morning.md"), "# Complete\n");
    assert.equal(await authorizedRunDirectory(dir), dir);
    await exec(process.execPath, [cli, "resume", dir], { cwd: root, timeout: 5000 });
    await assert.rejects(readFile(join(root, "pwned")));
    await rm(join(dir, "run.lock"));
    await symlink(join(root, "target"), join(dir, "run.lock"));
    await assert.rejects(authorizedRunDirectory(dir), /regular file/);
    await assert.rejects(authorizedRunDirectory("/etc"));
  } finally {
    if (previousRoot === undefined) delete process.env.NIGHT_SHIFT_RUNS;
    else process.env.NIGHT_SHIFT_RUNS = previousRoot;
    await rm(root, { recursive: true, force: true });
  }
});
