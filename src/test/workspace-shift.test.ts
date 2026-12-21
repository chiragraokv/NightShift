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

async function git(repo: string, ...args: string[]) { return (await exec("git", ["-C", repo, ...args])).stdout.trim(); }

test("workspace shift integrates a fake worker commit and leaves source checkout clean", { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "night-shift-workspace-"));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  await mkdir(repo); await mkdir(bin);
  try {
    await exec("git", ["init", "-q", repo]);
    await writeFile(join(repo, "README.md"), "Example project\n");
    await writeFile(join(repo, "package.json"), JSON.stringify({ scripts: { test: "node -e \"process.exit(0)\"" } }));
    await git(repo, "add", "README.md", "package.json");
    await git(repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "initial");
    const fake = join(bin, "codex");
    await writeFile(fake, `#!/usr/bin/env node\nconst fs=require('node:fs');\nconst args=process.argv.slice(2);\nif(args[0]==='--version'||args[0]==='login'){console.log('ready');process.exit(0)}\nif(args[0]==='exec'){if(args.at(-1).includes('lead agent')){console.log('prompt replica: {repository evidence}');fs.writeFileSync(args[args.indexOf('--output-last-message')+1],JSON.stringify({add:[{kind:'dev.test',title:'Add worker file',why:'agenda',goal:'Add a file',doneWhen:args.at(-1).includes('Your prior response failed validation')||fs.existsSync('worker.txt')?['worker.txt exists']:'worker.txt exists',verify:[{argv:['npm','run','test'],expect:'exit0'}],predictedPaths:['worker.txt'],mayEdit:true,dependsOn:[],estMinutes:10,impact:3,confidence:4,budget:{wallMinutes:20,maxAttempts:2}}],update:[],cancel:[],notes:'One task',reportHints:[]}));}else{fs.writeFileSync('worker.txt','verified change\\n');console.log('done '+(process.env.ZOTERO_API_KEY||''))}process.exit(0)}\nprocess.exit(1);\n`, { mode: 0o755 });
    const canary = "ns-canary-zotero-credential";
    const env = { ...process.env, NIGHT_SHIFT_HOME: join(root, "state"), ZOTERO_API_KEY: canary, PATH: bin + ":" + process.env.PATH };
    await exec(process.execPath, [cli, "workspace", "add", repo, "Improve the example"], { env });
    await exec(process.execPath, [cli, "approve-command", "repo", "--", "npm", "run", "test"], { env });
    const workspaceFile = join(root, "state", "workspaces", (await readdir(join(root, "state", "workspaces")))[0]);
    const workspace = JSON.parse(await readFile(workspaceFile, "utf8")) as { allowlist: string[][] };
    assert.deepEqual(workspace.allowlist, [["npm", "run", "test"]]);
    await writeFile(join(root, "state", "settings.json"), JSON.stringify({ provider: "codex", hours: 0.1, concurrency: 1 }));
    await exec(process.execPath, [cli, "start", "repo"], { env });
    const run = join(root, "state", "runs", (await readdir(join(root, "state", "runs")))[0]);
    let report = "";
    for (let i = 0; i < 100; i++) {
      report = await readFile(join(run, "morning.md"), "utf8").catch(() => "");
      if (report) break;
      await new Promise(done => setTimeout(done, 100));
    }
    assert.match(report, /worker.txt/);
    const retryTranscript = await readFile(join(run, "workers", "tick_0_lead-retry", "stdout.log"), "utf8");
    assert.match(retryTranscript, /prompt replica: \{repository evidence\}/);
    const retryInput = await readFile(join(run, "workers", "tick_0_lead-retry", "prompt.txt"), "utf8");
    assert.match(retryInput, /doneWhen must be an array of strings/);
    assert.equal(await git(repo, "status", "--porcelain"), "");
    assert.equal(await readFile(join(run, "worktree", "worker.txt"), "utf8"), "verified change\n");
    const state = JSON.parse(await readFile(join(run, "state.json"), "utf8")) as { phase: string };
    assert.equal(state.phase, "finished");
    const heartbeat = JSON.parse(await readFile(join(run, "heartbeat.json"), "utf8")) as { pid: number; at: number };
    assert.ok(heartbeat.pid > 0 && heartbeat.at > 0);
    const statuses = JSON.parse((await exec(process.execPath, [cli, "status", "--json"], { env })).stdout) as Array<{ status: string }>;
    assert.equal(statuses[0].status, "complete");
    const structured = JSON.parse((await exec(process.execPath, [cli, "review", "--json"], { env })).stdout) as { integratedFiles: string[]; tasks: Array<{ id: string }> };
    assert.deepEqual(structured.integratedFiles, ["worker.txt"]);
    const taskReview = JSON.parse((await exec(process.execPath, [cli, "review", "--json", "--task", structured.tasks[0].id], { env })).stdout) as { diff: string };
    assert.match(taskReview.diff, /verified change/);
    const events = (await readFile(join(run, "events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line) as { type: string });
    assert.ok(events.filter(event => event.type === "planner.plan").length >= 2);
    const eventsBeforeResume = await readFile(join(run, "events.jsonl"), "utf8");
    await exec(process.execPath, [cli, "resume", run], { env });
    assert.equal(await readFile(join(run, "events.jsonl"), "utf8"), eventsBeforeResume);
    assert.equal(await readFile(join(run, "morning.md"), "utf8"), report);
    for (const base of [run, repo]) for (const name of await readdir(base, { recursive: true })) {
      const content = await readFile(join(base, name), "utf8").catch(() => "");
      assert.equal(content.includes(canary), false, `credential leaked to ${name}`);
    }
  } finally { await rm(root, { recursive: true, force: true }); }
});
