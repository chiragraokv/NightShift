import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { command, read } from "../runtime.js";

test("both terminal modes produce reports through Omega against a test model", { timeout: 40_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "night-modes-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const model = createServer((request, response) => {
    request.resume();
    if (request.url !== "/api/chat") { response.writeHead(404).end(); return; }
    response.writeHead(200, { "Content-Type": "application/x-ndjson" });
    response.end(JSON.stringify({
      message: { role: "assistant", content: "Evidence summary from test provider." },
      done: true, done_reason: "stop", prompt_eval_count: 20, eval_count: 8
    }) + "\n");
  });
  await new Promise<void>(done => model.listen(0, "127.0.0.1", done));
  t.after(() => { model.closeAllConnections(); model.close(); });
  const endpoint = model.address();
  assert(endpoint && typeof endpoint === "object");
  const env = { ...process.env, OLLAMA_HOST: `http://127.0.0.1:${endpoint.port}` };
  const repo = join(dir, "repo");
  await mkdir(repo);
  await writeFile(join(repo, "sample.py"), 'print("{\\"score\\": 42}")\n');
  await writeFile(join(dir, "papers.json"), JSON.stringify([
    { title: "Fixture", link: "https://example.org/reference", basis: "test fixture", text: "Sample evidence" }
  ]));
  for (const argv of [["git", "init"], ["git", "add", "sample.py"],
    ["git", "-c", "user.name=Night Shift test", "-c", "user.email=test@example.org", "commit", "-m", "Fixture"]]) {
    const result = await command(argv, repo, 5000);
    assert.equal(result.code, 0, result.output);
  }
  for (const config of [
    { mode: "dev", agenda: "Review documentation", tests: [["git", "diff", "--exit-code"]] },
    { mode: "research", question: "What is the score?", data: "Fixture", metric: "score",
      path: "existing", script: "sample.py", paperSnapshot: join(dir, "papers.json"), cpuSeconds: 10 }
  ]) {
    const runs = join(dir, config.mode);
    const runEnv = { ...env, NIGHT_SHIFT_RUNS: runs };
    const path = join(dir, "config.json");
    await writeFile(path, JSON.stringify({ repo, hours: 0.1, model: "ollama:night-shift-test", ...config }));
    const cli = [process.execPath, resolve("dist/cli.js")];
    const started = await command([...cli, "start", "--config", path, "--runs", runs], dir, 15_000, runEnv);
    assert.equal(started.code, 0, started.output);
    const [id] = await readdir(runs);
    const run = join(runs, id);
    const report = await readFile(join(run, "morning.md"), "utf8");
    assert.match(report, /Evidence summary from test provider/);
    if (config.mode === "research") assert.deepEqual(await read(join(run, "job-result.json")), { code: 0, output: '{"score": 42}\n' });
    const before = await readFile(join(run, "shift.jsonl"), "utf8");
    const resumed = await command([...cli, "resume", run], dir, 10_000, runEnv);
    assert.equal(resumed.code, 0, resumed.output);
    const delta = (await readFile(join(run, "shift.jsonl"), "utf8")).slice(before.length);
    assert.match(delta, /replayed/);
    assert.doesNotMatch(delta, /model-call|job-started/);
  }
});
