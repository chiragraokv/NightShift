import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:net";
import { request } from "node:http";

test("dashboard detects interrupted runs and renders workspace Markdown", { timeout: 15000 }, async () => {
  const root = await mkdtemp(join(tmpdir(), "night-shift-dashboard-"));
  const id = "22222222-2222-4222-8222-222222222222";
  const dir = join(root, "runs", id);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "run.json"), JSON.stringify({ config: { mode: "auto", workspace: { id: "test", name: "fixture" } }, deadline: Date.now() + 60_000 }));
  const payload = '<img src=x onerror="window.nightShiftXss=1">';
  await writeFile(join(dir, "state.json"), JSON.stringify({ phase: "working", workspace: "fixture", tasks: [{ id: "aaaaaaaaaaaa", role: payload, state: payload, commit: payload }] }));
  await writeFile(join(dir, "tasks.json"), JSON.stringify([{ id: "aaaaaaaaaaaa", title: payload, goal: payload, kind: payload, state: payload }]));
  await writeFile(join(dir, "process.json"), JSON.stringify({ pid: 99999999 }));
  await writeFile(join(dir, "findings.md"), "# Finding\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n<img src=x onerror=alert(1)>\n");
  const listener = createServer();
  await new Promise<void>(done => listener.listen(0, "127.0.0.1", done));
  const port = (listener.address() as { port: number }).port;
  await new Promise<void>(done => listener.close(() => done()));
  const dashboard = resolve(dirname(fileURLToPath(import.meta.url)), "../dashboard.js");
  const child = spawn(process.execPath, [dashboard], { cwd: resolve(dirname(dashboard), ".."), env: { ...process.env, PORT: String(port), NIGHT_SHIFT_RUNS: join(root, "runs"), NIGHT_SHIFT_HOME: join(root, "state"), NIGHT_SHIFT_IMPORT_ROOTS: root }, stdio: "ignore" });
  try {
    let response: Response | undefined;
    for (let attempt = 0; attempt < 50; attempt++) {
      try { response = await fetch(`http://127.0.0.1:${port}/api/runs`); break; }
      catch { await new Promise(done => setTimeout(done, 100)); }
    }
    assert.ok(response, "dashboard did not start");
    assert.match(response.headers.get("content-security-policy") ?? "", /script-src 'self'/);
    const allowed = await fetch(`http://127.0.0.1:${port}/api/directories?path=${encodeURIComponent(root)}`);
    assert.equal(allowed.status, 200);
    const escaped = await fetch(`http://127.0.0.1:${port}/api/directories?path=${encodeURIComponent("/etc")}`);
    assert.equal(escaped.status, 400);
    const rebound = await new Promise<number>((done, fail) => {
      const probe = request({ hostname: "127.0.0.1", port, path: "/api/runs", headers: { Host: "example.test" } }, result => {
        result.resume(); done(result.statusCode ?? 0);
      });
      probe.on("error", fail); probe.end();
    });
    assert.equal(rebound, 403);
    const runs = await response.json() as Array<{ status: string; markdownFiles: string[] }>;
    assert.equal(runs[0].status, "interrupted");
    assert.deepEqual(runs[0].markdownFiles, ["findings.md"]);
    const rendered = await fetch(`http://127.0.0.1:${port}/api/runs/${id}/markdown/findings.md`);
    const body = await rendered.json() as { html: string };
    assert.match(body.html, /<h1>Finding<\/h1>/);
    assert.match(body.html, /<table>/);
    assert.doesNotMatch(body.html, /onerror|<script/i);
    await writeFile(join(dir, "morning.md"), "# Complete\n");
    const completed = await (await fetch(`http://127.0.0.1:${port}/api/runs`)).json() as Array<{ status: string }>;
    assert.equal(completed[0].status, "complete");
  } finally {
    child.kill("SIGTERM");
    await rm(root, { recursive: true, force: true });
  }
});
