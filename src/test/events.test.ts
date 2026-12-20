import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EventWriter } from "../orchestration/events.js";
import { log, registerSecret, save, saveText } from "../runtime.js";

test("events are sequenced and secrets are redacted", async () => {
  const dir = await mkdtemp(join(tmpdir(), "night-shift-events-"));
  const canary = "ns-canary-secret-value";
  registerSecret(canary);
  try {
    const writer = await EventWriter.open(dir);
    await Promise.all([writer.emit("task.state", { text: canary }), writer.emit("task.state", { text: "ok" })]);
    await log(dir, "provider", { output: canary });
    await save(join(dir, "report.json"), { output: canary });
    await saveText(join(dir, "morning.md"), canary);
    await writer.state({ schemaVersion: 1, run: dir, phase: "working", workspace: canary, provider: "fake", limit: 1, ceiling: 1, tasks: [], updatedAt: "now" });
    const events = (await readFile(join(dir, "events.jsonl"), "utf8")).trim().split("\n").map(line => JSON.parse(line) as { seq: number });
    assert.deepEqual(events.map(event => event.seq), [1, 2]);
    assert.equal((await readFile(join(dir, "events.jsonl"), "utf8")).includes(canary), false);
    assert.equal((await readFile(join(dir, "shift.jsonl"), "utf8")).includes(canary), false);
    for (const name of ["report.json", "morning.md", "state.json"]) {
      assert.equal((await readFile(join(dir, name), "utf8")).includes(canary), false);
    }
    const resumed = await EventWriter.open(dir);
    await resumed.emit("run.finished", {});
    assert.match(await readFile(join(dir, "events.jsonl"), "utf8"), /"seq":3/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
