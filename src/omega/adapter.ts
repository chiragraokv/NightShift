import { FileOmegaDurableTaskJournalStore, runAgent, type JsonValue } from "@future-agi/omega-core";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { OmegaPort } from "./port.js";

export class FileOmegaPort implements OmegaPort {
  readonly runId: string;
  private readonly journal: FileOmegaDurableTaskJournalStore;
  private replay?: (key: string, replayed: boolean) => void;
  private clockReads = 0;

  constructor(runDir: string) {
    this.runId = runDir;
    this.journal = new FileOmegaDurableTaskJournalStore(join(runDir, "omega.json"));
  }
  onReplay(callback: (key: string, replayed: boolean) => void) { this.replay = callback; }
  async step<T>(key: string, work: () => Promise<T>): Promise<T> {
    const previous = await this.journal.get(key);
    if (previous?.status === "succeeded") {
      this.replay?.(key, true);
      return previous.result as T;
    }
    this.replay?.(key, false);
    const identity = { taskId: "night-shift", epochId: this.runId, stepId: key, idempotencyKey: key, stepKind: "activity" as const };
    if (!previous) await this.journal.save({ ...identity, status: "started" });
    const result = await work();
    await this.journal.save({ ...identity, status: "succeeded", result: result as JsonValue });
    return result;
  }
  now() { return this.step(`clock:${this.clockReads++}`, async () => Date.now()); }
  random(key: string) { return this.step(`random:${key}`, async () => Math.random()); }
  parallel<T>(thunks: Array<() => Promise<T>>) { return Promise.all(thunks.map(thunk => thunk())); }
  sleepUntil(key: string, epochMs: number) {
    return this.step(`sleep:${key}`, async () => { await delay(Math.max(0, epochMs - Date.now())); return null; }).then(() => undefined);
  }
}

export async function runOmegaAgent(model: string, name: string, instructions: string, input: unknown, timeoutMs: number): Promise<string> {
  const result = await runAgent({ name, model, instructions }, JSON.stringify(input), { run: { signal: AbortSignal.timeout(timeoutMs) } });
  return typeof result.content === "string" ? result.content : JSON.stringify(result.content);
}
