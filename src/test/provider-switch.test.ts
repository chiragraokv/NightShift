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
const plan = JSON.stringify({ add: [{ kind: "dev.test", title: "Add worker file", why: "agenda", goal: "Add worker file", doneWhen: ["worker.txt exists"], verify: [{ argv: ["npm", "run", "test"], expect: "exit0" }], predictedPaths: ["worker.txt"], mayEdit: true, dependsOn: [], estMinutes: 10, impact: 3, confidence: 4, budget: { wallMinutes: 20, maxAttempts: 2 } }], update: [], cancel: [], notes: "", reportHints: [] });

test("usage limit resumes the same worker worktree with another provider", { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "night-shift-switch-"));
  const repo = join(root, "repo"); const bin = join(root, "bin");
  await mkdir(repo); await mkdir(bin);
  try {
    await exec("git", ["init", "-q", repo]);
    await writeFile(join(repo, "README.md"), "Example\n");
    await writeFile(join(repo, "package.json"), JSON.stringify({ scripts: { test: "node -e \"process.exit(0)\"" } }));
    await exec("git", ["-C", repo, "add", "."]);
    await exec("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "initial"]);
    await writeFile(join(bin, "codex"), `#!/usr/bin/env node\nconst args=process.argv.slice(2);if(args[0]==='--version'||args[0]==='login'){console.log('ready');process.exit(0)}if(args.at(-1).includes('lead agent')){console.log(${JSON.stringify(plan)});process.exit(0)}console.error('usage limit reached');process.exit(1)\n`, { mode: 0o755 });
    await writeFile(join(bin, "tirion"), `#!/usr/bin/env node\nconst fs=require('node:fs');const args=process.argv.slice(2);if(args[0]==='--version'){console.log('tirion-test');process.exit(0)}if(args[0]==='providers'){console.log('test + ok');process.exit(0)}if(args.at(-1).includes('lead agent')){console.log(JSON.stringify({add:[],update:[],cancel:[],notes:'done',reportHints:[]}));process.exit(0)}fs.writeFileSync('worker.txt','recovered\\n');console.log('done')\n`, { mode: 0o755 });
    const env = { ...process.env, NIGHT_SHIFT_HOME: join(root, "state"), PATH: bin + ":" + process.env.PATH };
    await exec(process.execPath, [cli, "workspace", "add", repo, "Improve example"], { env });
    const workspaceFile = join(root, "state", "workspaces", (await readdir(join(root, "state", "workspaces")))[0]);
    const workspace = JSON.parse(await readFile(workspaceFile, "utf8")) as Record<string, unknown>;
    workspace.allowlist = [["npm", "run", "test"]];
    await writeFile(workspaceFile, JSON.stringify(workspace));
    await writeFile(join(root, "state", "settings.json"), JSON.stringify({ provider: "codex", hours: 0.1, concurrency: 1 }));
    await exec(process.execPath, [cli, "start", "repo"], { env });
    const run = join(root, "state", "runs", (await readdir(join(root, "state", "runs")))[0]);
    for (let i = 0; i < 100; i++) {
      if (await readFile(join(run, "incomplete.md"), "utf8").catch(() => "")) break;
      await new Promise(done => setTimeout(done, 100));
    }
    assert.match(await readFile(join(run, "incomplete.md"), "utf8"), /usage limit/i);
    const before = await readFile(join(run, "tasks.json"), "utf8");
    await exec(process.execPath, [cli, "resume", run, "--provider", "tirion"], { env, timeout: 20000 });
    const report = await readFile(join(run, "morning.md"), "utf8");
    assert.match(report, /worker.txt/);
    assert.equal(await readFile(join(run, "worktree", "worker.txt"), "utf8"), "recovered\n");
    assert.equal((await readdir(join(run, "agents"))).length, 1);
    assert.equal(await readFile(join(run, "incomplete.md"), "utf8").catch(() => ""), "");
    assert.match(await readFile(join(run, "events.jsonl"), "utf8"), /provider.switch/);
    assert.ok(before.includes("worker.txt"));
  } finally { await rm(root, { recursive: true, force: true }); }
});
