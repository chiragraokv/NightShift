import type { OmegaPort } from "./port.js";

export class MemoryOmega implements OmegaPort {
  private readonly records: Map<string, unknown>;
  private replay?: (key: string, replayed: boolean) => void;
  private clockReads = 0;
  constructor(readonly runId: string, records = new Map<string, unknown>(), private readonly clock = () => Date.now()) {
    this.records = records;
  }
  onReplay(callback: (key: string, replayed: boolean) => void) { this.replay = callback; }
  async step<T>(key: string, work: () => Promise<T>): Promise<T> {
    if (this.records.has(key)) { this.replay?.(key, true); return this.records.get(key) as T; }
    this.replay?.(key, false);
    const result = await work();
    this.records.set(key, result);
    return result;
  }
  now() { return this.step(`clock:${this.clockReads++}`, async () => this.clock()); }
  random(key: string) { return this.step(`random:${key}`, async () => Math.random()); }
  parallel<T>(thunks: Array<() => Promise<T>>) { return Promise.all(thunks.map(thunk => thunk())); }
  sleepUntil(key: string, epochMs: number) { return this.step(`sleep:${key}`, async () => null).then(() => undefined); }
  restart() { return new MemoryOmega(this.runId, this.records, this.clock); }
}
