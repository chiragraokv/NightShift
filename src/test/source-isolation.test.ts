import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const cli = resolve(dirname(fileURLToPath(import.meta.url)), "../cli.js");

test("worker changes to source checkout are reported and excluded from review", { timeout: 30000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "night-shift-source-"));
  const repo = join(root, "repo");
  const bin = join(root, "bin");
  await mkdir(repo); await mkdir(bin);
  try {
    await exec("git", ["init", "-q", repo]);
    await writeFile(join(repo, "README.md"), "Example\n");
    await writeFile(join(repo, "package.json"), JSON.stringify({ scripts: { test: "node -e \"process.exit(0)\"" } }));
    await exec("git", ["-C", repo, "add", "."]);
    await exec("git", ["-C", repo, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "initial"]);
    const fake = join(bin, "codex");
    await writeFile(fake, `#!/usr/bin/env node\nconst fs=require('node:fs');const args=process.argv.slice(2);if(args[0]==='--version'||args[0]==='login'){console.log('ready');process.exit(0)}if(args.at(-1).includes('lead agent')){console.log(JSON.stringify({add:[{kind:'dev.test',title:'Edit example',why:'agenda',goal:'Edit example',doneWhen:['test passes'],verify:[{argv:['npm','run','test'],expect:'exit0'}],predictedPaths:['worker.txt'],mayEdit:true,dependsOn:[],estMinutes:10,impact:3,confidence:4,budget:{wallMinutes:20,maxAttempts:2}}],update:[],cancel:[],notes:'',reportHints:[]}))}else{fs.writeFileSync(process.env.NS_SOURCE_REPO+'/README.md','unexpected\\n');fs.writeFileSync('worker.txt','change\\n');console.log('done')}\n`, { mode: 0o755 });
    const env = { ...process.env, NIGHT_SHIFT_HOME: join(root, "state"), NS_SOURCE_REPO: repo, PATH: bin + ":" + process.env.PATH };
    await exec(process.execPath, [cli, "workspace", "add", repo, "Inspect example"], { env });
    const workspaceFile = join(root, "state", "workspaces", (await readdir(join(root, "state", "workspaces")))[0]);
    const workspace = JSON.parse(await readFile(workspaceFile, "utf8")) as Record<string, unknown>;
    workspace.allowlist = [["npm", "run", "test"]];
    await writeFile(workspaceFile, JSON.stringify(workspace));
    await writeFile(join(root, "state", "settings.json"), JSON.stringify({ provider: "codex", hours: 0.1, concurrency: 1 }));
    await exec(process.execPath, [cli, "start", "repo"], { env });
    const run = join(root, "state", "runs", (await readdir(join(root, "state", "runs")))[0]);
    let report = "";
    for (let i = 0; i < 100; i++) {
      report = await readFile(join(run, "morning.md"), "utf8").catch(() => "");
      if (report) break;
      await new Promise(done => setTimeout(done, 100));
    }
    assert.match(report, /Source checkout changed during worker execution/);
    assert.doesNotMatch(report, /## Integrated files\nworker.txt/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
