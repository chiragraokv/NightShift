import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Shift } from "../runtime.js";
import { extractMetric, runExperiment, validateExperiment, type ExperimentSpec } from "../research/experiment.js";

test("research smoke gate and seeded measurements use approved commands", async () => {
  const dir = await mkdtemp(join(tmpdir(), "night-shift-research-"));
  try {
    const script = join(dir, "metric.py");
    await writeFile(script, 'print("{\\"score\\": 2.5}")\n');
    const argv = ["python3", script];
    const spec: ExperimentSpec = { id: "trial", hypothesis: "Variant changes score", question: "Does it improve?",
      metric: { name: "score", direction: "max", extract: "json:score" }, baseline: { description: "base", command: argv },
      variants: [{ name: "variant", command: argv, changes: "example" }], seeds: [1, 2, 3],
      smoke: { command: argv, maxSeconds: 5 }, budget: { cpuSeconds: 5, wallMinutes: 1, gpus: 0 },
      data: [script], successCriteria: "score extracted", risks: [] };
    assert.deepEqual(await validateExperiment(spec, []), [`command needs approval: ${argv.join(" ")}`, `command needs approval: ${argv.join(" ")}`, `command needs approval: ${argv.join(" ")}`]);
    const jobs: string[] = [];
    const shift = new Shift(dir, "echo", Date.now() + 60000);
    const result = await runExperiment(shift, spec, [argv], dir, async (_shift, job, id) => {
      jobs.push(id);
      return { code: 0, output: JSON.stringify({ score: Number(job.env?.NIGHT_SHIFT_SEED) }) };
    });
    assert.equal(result.status, "measured");
    assert.equal(result.smoke, 2.5);
    assert.equal(result.measurements.length, 6);
    assert.equal(new Set(jobs).size, 6);
    assert.equal(extractMetric("score=3.2", "regex:score=(\\d+\\.\\d+)"), 3.2);
    assert.equal(JSON.parse(await readFile(join(dir, "experiments", "trial", "result.json"), "utf8")).measurements.length, 6);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
