export interface OmegaPort {
  readonly runId: string;
  step<T>(key: string, work: () => Promise<T>): Promise<T>;
  now(): Promise<number>;
  random(key: string): Promise<number>;
  parallel<T>(thunks: Array<() => Promise<T>>): Promise<T[]>;
  sleepUntil(key: string, epochMs: number): Promise<void>;
  onReplay(callback: (key: string, replayed: boolean) => void): void;
}
