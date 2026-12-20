import { open } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { command, ensureDirectory, localEnv, log, read, redact, save, type Shift } from "./runtime.js";

export type Job = { argv: string[]; cwd: string; deadline: number; cpuSeconds: number; env?: Record<string, string> };
export type JobResult = { code: number; output: string };

export async function supervise(dir: string) {
  const lock = await open(join(dir, "job.claim"), "wx", 0o600).catch(error => {
    if (error.code !== "EEXIST") throw error;
  });
  if (!lock) return;
  try {
    await lock.writeFile(String(process.pid));
    const job = await read<Job>(join(dir, "job.json"));
    if (!job) throw new Error("Missing job");
    await log(dir, "job-started", { pid: process.pid, argv: job.argv });
    const result = await command(["prlimit", `--cpu=${job.cpuSeconds}:${job.cpuSeconds}`, "--core=0", "--",
      ...job.argv], job.cwd, Math.max(1, job.deadline - Date.now()), { ...localEnv(), ...job.env, ...(process.env.WANDB_API_KEY ? { WANDB_API_KEY: process.env.WANDB_API_KEY } : {}) });
    await save(join(dir, "job-result.json"), { ...result, output: redact(result.output) });
    await log(dir, "job-completed", result.code);
  } catch (error) {
    await save(join(dir, "job-result.json"), { code: 1, output: String(error) });
  } finally { await lock.close(); }
}

export function experiment(s: Shift, job: Job, id?: string) {
  return s.step(id ? `experiment:${id}` : "experiment", async () => {
    const dir = id ? join(s.dir, "experiments", id) : s.dir;
    await ensureDirectory(dir);
    const path = join(dir, "job.json");
    if (!await read<Job>(path)) await save(path, job);
    if (!await read<JobResult>(join(dir, "job-result.json"))) {
      const child = spawn(process.execPath, [process.argv[1], "_supervise", dir], { detached: true, stdio: "ignore",
        env: { ...localEnv(), ...(process.env.WANDB_API_KEY ? { WANDB_API_KEY: process.env.WANDB_API_KEY } : {}) } });
      child.unref();
    }
    while (true) {
      const result = await read<JobResult>(join(dir, "job-result.json"));
      if (result) return result;
      const ms = Math.min(5_000, s.remaining());
      await save(join(dir, "wake.json"), { jobId: dir, nextCheck: new Date(Date.now() + ms).toISOString() });
      await sleep(ms);
    }
  });
}
