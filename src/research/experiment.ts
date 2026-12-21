import { createHash } from "node:crypto";
import { readFile, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";
import { command, ensureDirectory, localEnv, save, type Shift } from "../runtime.js";
import { experiment, type Job, type JobResult } from "../job.js";

export type ExperimentSpec = {
  id: string; hypothesis: string; question: string;
  metric: { name: string; direction: "max" | "min"; extract: string };
  baseline: { description: string; command: string[] };
  variants: Array<{ name: string; command: string[]; changes: string }>;
  seeds: number[]; smoke: { command: string[]; maxSeconds: number };
  budget: { cpuSeconds: number; wallMinutes: number; gpus: number };
  data: string[]; successCriteria: string; risks: string[];
};
export type Measurement = { variant: string; seed: number; value: number | null; code: number; outputPath: string };
export function summarizeMeasurements(measurements: Measurement[]) {
  const names = [...new Set(measurements.map(item => item.variant))];
  return names.map(variant => {
    const values = measurements.filter(item => item.variant === variant && item.code === 0 && item.value !== null).map(item => item.value as number);
    if (!values.length) return { variant, n: 0, mean: null, std: null };
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    const std = Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length);
    return { variant, n: values.length, mean, std };
  });
}

export function commandAllowed(argv: string[], allowlist: string[][]): boolean {
  return allowlist.some(rule => rule.length === argv.length && rule.every((part, i) => part === "*" || part === argv[i]));
}
export function validExtractor(extractor: string): boolean {
  if (typeof extractor !== "string" || extractor.length > 128) return false;
  if (extractor.startsWith("json:")) return /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*){0,7}$/.test(extractor.slice(5)) &&
    !extractor.slice(5).split(".").some(part => ["__proto__", "prototype", "constructor"].includes(part));
  if (extractor.startsWith("regex:")) {
    const match = extractor.slice(6).match(/^([A-Za-z0-9 _:=/.-]{1,64})\((.*)\)$/);
    return Boolean(match && [String.raw`\d+`, String.raw`\d+\.\d+`, String.raw`-?\d+`, String.raw`-?\d+\.\d+`].includes(match[2]));
  }
  return false;
}
export function extractMetric(output: string, extractor: string): number | undefined {
  if (!validExtractor(extractor) || output.length > 1_000_000) return;
  if (extractor.startsWith("regex:")) {
    const match = new RegExp(extractor.slice(6)).exec(output);
    const value = Number(match?.[1]);
    return Number.isFinite(value) ? value : undefined;
  }
  if (extractor.startsWith("json:")) {
    const path = extractor.slice(5).split(".");
    for (const line of output.trim().split("\n").reverse()) {
      try {
        let value: unknown = JSON.parse(line);
        for (const segment of path) value = (value as Record<string, unknown>)?.[segment];
        if (typeof value === "number" && Number.isFinite(value)) return value;
      } catch { /* try earlier output line */ }
    }
  }
}
export async function validateExperiment(spec: ExperimentSpec, allowlist: string[][]): Promise<string[]> {
  const errors: string[] = [];
  if (!/^[a-zA-Z0-9_-]+$/.test(spec.id)) errors.push("invalid experiment id");
  if (!spec.hypothesis || !spec.question || !spec.metric?.name || !["max", "min"].includes(spec.metric.direction)) errors.push("missing research question or metric");
  if (!validExtractor(spec.metric.extract)) errors.push("unsupported or unsafe metric extractor");
  if (!spec.baseline?.command?.length || !spec.variants?.length) errors.push("baseline and variants are required");
  if (!spec.seeds?.length || spec.seeds.some(seed => !Number.isSafeInteger(seed))) errors.push("valid seeds required");
  if (!Number.isFinite(spec.smoke?.maxSeconds) || spec.smoke.maxSeconds <= 0 || spec.smoke.maxSeconds > 60) errors.push("smoke limit must be 1–60 seconds");
  if (!Number.isFinite(spec.budget?.cpuSeconds) || spec.budget.cpuSeconds < 1 || !Number.isFinite(spec.budget?.wallMinutes) || spec.budget.wallMinutes <= 0) errors.push("invalid resource budget");
  const commands = [spec.smoke?.command, spec.baseline?.command, ...(spec.variants ?? []).map(variant => variant.command)].filter(Boolean) as string[][];
  for (const argv of commands) if (!commandAllowed(argv, allowlist)) errors.push(`command needs approval: ${argv.join(" ")}`);
  for (const path of spec.data ?? []) {
    if (!isAbsolute(path) || !await stat(path).then(result => result.isFile() || result.isDirectory(), () => false)) errors.push(`missing data: ${path}`);
  }
  return errors;
}

export async function runExperiment(shift: Shift, spec: ExperimentSpec, allowlist: string[][], cwd: string,
  runJob: (shift: Shift, job: Job, id: string) => Promise<JobResult> = experiment,
  project = "night-shift"): Promise<{ status: string; smoke: number; measurements: Measurement[] }> {
  const errors = await validateExperiment(spec, allowlist);
  if (errors.length) throw new Error(errors.join("; "));
  const dir = join(shift.dir, "experiments", spec.id);
  await ensureDirectory(dir);
  await save(join(dir, "spec.json"), spec);
  const smoke = await shift.step(`experiment:${spec.id}:smoke`, () =>
    command(["prlimit", `--cpu=${Math.ceil(spec.smoke.maxSeconds)}:${Math.ceil(spec.smoke.maxSeconds)}`, "--", ...spec.smoke.command], cwd,
      Math.min(spec.smoke.maxSeconds * 1000, shift.remaining()), localEnv()));
  await writeFile(join(dir, "smoke.log"), smoke.output, { mode: 0o600 });
  const smokeValue = extractMetric(smoke.output, spec.metric.extract);
  if (smoke.code || smokeValue === undefined) throw new Error("Smoke run failed or metric could not be extracted");
  const measurements: Measurement[] = [];
  const variants = [{ name: "baseline", command: spec.baseline.command }, ...spec.variants];
  for (const variant of variants) for (const seed of spec.seeds) {
    const jobId = createHash("sha256").update(`${spec.id}:${variant.name}:${seed}`).digest("hex").slice(0, 16);
    const argv = variant.command.map(arg => arg.replaceAll("{seed}", String(seed)));
    if (!commandAllowed(argv, allowlist) && !commandAllowed(variant.command, allowlist)) throw new Error("Seed command needs approval");
    const jobDir = join(shift.dir, "experiments", jobId);
    const wrapper = join(dirname(fileURLToPath(import.meta.url)), "../../tools/ns_run.py");
    const job: Job = { argv: ["python3", wrapper, "--output-dir", jobDir, "--metric", spec.metric.extract, "--", ...argv], cwd, cpuSeconds: spec.budget.cpuSeconds,
      deadline: Math.min(shift.deadline, Date.now() + spec.budget.wallMinutes * 60000),
      env: { NIGHT_SHIFT_SEED: String(seed), NIGHT_SHIFT_METRIC: spec.metric.name,
        WANDB_PROJECT: project, WANDB_RUN_GROUP: shift.dir.split("/").at(-1) ?? "run", WANDB_DIR: jobDir,
        WANDB_NAME: `${spec.id}-${variant.name}-s${seed}`, WANDB_RUN_ID: jobId, WANDB_RESUME: "allow",
        WANDB_MODE: process.env.WANDB_API_KEY ? "online" : "offline" } };
    const result = await runJob(shift, job, jobId);
    const local = await readFile(join(jobDir, "result.json"), "utf8").then(text => JSON.parse(text) as { value?: number }, () => null);
    const value = local?.value ?? extractMetric(result.output, spec.metric.extract);
    const outputPath = join(shift.dir, "experiments", jobId, "job-result.json");
    measurements.push({ variant: variant.name, seed, value: value ?? null, code: result.code, outputPath });
  }
  await save(join(dir, "result.json"), { measurements });
  return { status: measurements.every(item => item.code === 0 && item.value !== null) ? "measured" : "incomplete", smoke: smokeValue, measurements };
}
