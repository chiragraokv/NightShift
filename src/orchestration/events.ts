import { appendFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { save, redact } from "../runtime.js";

export type RunEvent = { schemaVersion: 1; t: number; run: string; seq: number; type: string; task?: string; worker?: string; data: Record<string, unknown> };
export type RunState = { schemaVersion: 1; run: string; phase: string; workspace: string; provider: string; limit: number; ceiling: number; tasks: Array<{ id: string; role: string; state: string; commit?: string }>; updatedAt: string };

export class EventWriter {
  private sequence = 0;
  private queue: Promise<void> = Promise.resolve();
  private constructor(private readonly dir: string) {}
  static async open(dir: string) {
    const writer = new EventWriter(dir);
    const existing = await readFile(join(dir, "events.jsonl"), "utf8").catch(error => {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
      throw error;
    });
    const last = existing.trim().split("\n").at(-1);
    if (last) writer.sequence = (JSON.parse(last) as RunEvent).seq;
    return writer;
  }
  emit(type: string, data: Record<string, unknown>, task?: string, worker?: string) {
    this.queue = this.queue.then(async () => {
      const event: RunEvent = { schemaVersion: 1, t: Date.now(), run: this.dir, seq: ++this.sequence, type, task, worker, data };
      await appendFile(join(this.dir, "events.jsonl"), redact(JSON.stringify(event)) + "\n", { mode: 0o600 });
    });
    return this.queue;
  }
  state(state: RunState) {
    const snapshot = structuredClone(state);
    this.queue = this.queue.then(() => save(join(this.dir, "state.json"), snapshot));
    return this.queue;
  }
}
