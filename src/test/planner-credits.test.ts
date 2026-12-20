import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = resolve(dirname(fileURLToPath(import.meta.url)), "../cli.js");

test("planner usage limit records a degraded report", { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "night-shift-planner-credit-"));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  await mkdir(repo); await mkdir(bin);
  try {
    await exec("git", ["init", "-q", repo]);
    await writeFile(join(repo, "README.md"), "Example project\n");
    await exec("git", ["-C", repo, "add", "."]);
    await exec("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "initial"]);
    await writeFile(join(bin, "codex"), `#!/usr/bin/env node\nif(process.argv[2]==='--version'||process.argv[2]==='login'){console.log('ready');process.exit(0)}\nconsole.error('usage limit reached');process.exit(1);\n`, { mode: 0o755 });
    const env = { ...process.env, NIGHT_SHIFT_HOME: join(root, "state"), PATH: bin + ":" + process.env.PATH };
    await exec(process.execPath, [cli, "workspace", "add", repo, "Investigate tests"], { env });
    await writeFile(join(root, "state", "settings.json"), JSON.stringify({ provider: "codex", hours: 0.1, concurrency: 1 }));
    await exec(process.execPath, [cli, "start", "repo"], { env });
    const run = join(root, "state", "runs", (await readdir(join(root, "state", "runs")))[0]);
    let report = "";
    for (let i = 0; i < 100; i++) {
      report = await readFile(join(run, "morning.md"), "utf8").catch(() => "");
      if (report) break;
      await new Promise(done => setTimeout(done, 100));
    }
    assert.match(report, /Usage or provider error at planner/);
    const state = JSON.parse(await readFile(join(run, "state.json"), "utf8")) as { phase: string };
    assert.equal(state.phase, "degraded");
  } finally { await rm(root, { recursive: true, force: true }); }
});
