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

test("a read-only research task leads to another planning round", { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "night-shift-read-only-"));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  await mkdir(repo); await mkdir(bin);
  try {
    await exec("git", ["init", "-q", repo]);
    await writeFile(join(repo, "README.md"), "Research project\n");
    await exec("git", ["-C", repo, "add", "."]);
    await exec("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "initial"]);
    await writeFile(join(bin, "codex"), `#!/usr/bin/env node\nconst a=process.argv.slice(2);if(a[0]==='--version'||a[0]==='login'){console.log('ready');process.exit(0)}if(a.at(-1).includes('lead agent')){const first=a.at(-1).includes('Previous tasks: []');console.log(JSON.stringify({add:first?[{kind:'research.context',title:'Scout context',why:'agenda',goal:'Read the project',doneWhen:['README inspected'],verify:[],predictedPaths:[],mayEdit:false,dependsOn:[],estMinutes:5,impact:2,confidence:5,budget:{wallMinutes:10,maxAttempts:2}}]:[],update:[],cancel:[],notes:'',reportHints:[]}))}else{console.log('README inspected')}\n`, { mode: 0o755 });
    const env = { ...process.env, NIGHT_SHIFT_HOME: join(root, "state"), PATH: bin + ":" + process.env.PATH };
    await exec(process.execPath, [cli, "workspace", "add", repo, "Explore this research project"], { env });
    await writeFile(join(root, "state", "settings.json"), JSON.stringify({ provider: "codex", hours: 0.1, concurrency: 1 }));
    await exec(process.execPath, [cli, "start", "repo", "--mode", "research"], { env });
    const run = join(root, "state", "runs", (await readdir(join(root, "state", "runs")))[0]);
    let report = "";
    for (let i = 0; i < 100; i++) {
      report = await readFile(join(run, "morning.md"), "utf8").catch(() => "");
      if (report) break;
      await new Promise(done => setTimeout(done, 100));
    }
    assert.match(report, /No verified changes integrated/);
    const events = (await readFile(join(run, "events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line) as { type: string });
    assert.equal(events.filter(event => event.type === "planner.plan").length, 2);
    const board = JSON.parse(await readFile(join(run, "tasks.json"), "utf8")) as Array<{ state: string }>;
    assert.equal(board[0].state, "verified");
  } finally { await rm(root, { recursive: true, force: true }); }
});
