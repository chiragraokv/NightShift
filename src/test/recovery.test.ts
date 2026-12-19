import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import test from "node:test";
import { Shift, read } from "../runtime.js";
import { qualityGate } from "../services.js";

test("Omega replays completed work after reopening the journal", async t => {
  const dir = await mkdtemp(join(tmpdir(), "night-journal-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const deadline = Date.now() + 20_000;
  await new Shift(dir, "unused", deadline).step("source", async () => "evidence");
  const replay = await new Shift(dir, "unused", deadline).step("source", async () => {
    throw new Error("Completed work must not rerun");
  });
  assert.equal(replay, "evidence");
});

test("Sonar rejects a stale or untrusted check", () => {
  const scan = { name: "quality", head_sha: "old", status: "completed", conclusion: "success", app: { slug: "sonarcloud" } };
  assert.equal(qualityGate("new", [scan], "quality", "sonarcloud"), "pending");
  assert.equal(qualityGate("old", [scan], "quality", "other-app"), "pending");
  assert.equal(qualityGate("old", [scan], "quality", "sonarcloud"), "passed");
});

test("experiment survives SIGKILL and resumes without launching twice", { timeout: 25_000 }, async t => {
  const dir = await mkdtemp(join(tmpdir(), "night-job-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const marker = join(dir, "launches");
  const script = `require("node:fs").appendFileSync(${JSON.stringify(marker)}, "one\\n"); setTimeout(() => console.log(42), 2000);`;
  const program = `
    import { Shift } from "${pathToFileURL(resolve("dist/runtime.js"))}";
    import { experiment } from "${pathToFileURL(resolve("dist/job.js"))}";
    const [, , dir, deadline] = process.argv;
    process.argv[1] = ${JSON.stringify(resolve("dist/cli.js"))};
    const shift = new Shift(dir, "unused", Number(deadline));
    await experiment(shift, { argv: [process.execPath, "-e", ${JSON.stringify(script)}],
      cwd: dir, deadline: Number(deadline), cpuSeconds: 10 });
  `;
  const deadline = String(Date.now() + 20_000);
  function launch() {
    const child = spawn(process.execPath, ["--input-type=module", "-e", program, "test", dir, deadline], { stdio: ["ignore", "ignore", "inherit"] });
    t.after(() => { child.kill("SIGKILL"); });
    return { child, exit: new Promise<number | null>(done => child.once("exit", done)) };
  }
  const first = launch();
  for (let attempt = 0; attempt < 200; attempt++) {
    if (await readFile(marker, "utf8").catch(() => "")) break;
    await sleep(40);
  }
  assert.equal(await readFile(marker, "utf8"), "one\n");
  first.child.kill("SIGKILL");
  await first.exit;
  assert.equal(await launch().exit, 0);
  assert.equal(await readFile(marker, "utf8"), "one\n");
  assert.deepEqual(await read(join(dir, "job-result.json")), { code: 0, output: "42\n" });
  assert.doesNotMatch(await readFile(join(dir, "shift.jsonl"), "utf8"), /model-call/);
});
