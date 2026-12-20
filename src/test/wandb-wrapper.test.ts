import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const exec = promisify(execFile);
const wrapper = resolve(dirname(fileURLToPath(import.meta.url)), "../../tools/ns_run.py");

test("experiment wrapper keeps local metrics when W&B is unavailable", async () => {
  const dir = await mkdtemp(join(tmpdir(), "night-shift-wandb-"));
  try {
    const script = join(dir, "metric.py");
    await writeFile(script, 'import os\nprint(os.environ.get("WANDB_API_KEY"))\nprint("{\\"score\\": 4.25}")\n');
    const output = join(dir, "output");
    await exec("python3", [wrapper, "--output-dir", output, "--metric", "json:score", "--", "python3", script],
      { env: { ...process.env, WANDB_MODE: "offline", WANDB_API_KEY: "ns-canary-secret-value", NIGHT_SHIFT_METRIC: "score" }, timeout: 10000 });
    const record = JSON.parse(await readFile(join(output, "result.json"), "utf8")) as { value: number };
    assert.equal(record.value, 4.25);
    assert.match(await readFile(join(output, "metrics.jsonl"), "utf8"), /4.25/);
    assert.doesNotMatch(await readFile(join(output, "stdout.log"), "utf8"), /ns-canary-secret-value/);
    assert.match(await readFile(join(output, "stdout.log"), "utf8"), /\[REDACTED\]/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
