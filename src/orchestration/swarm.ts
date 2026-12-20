import type { Task } from "./board.js";

export type SwarmSignals = {
  userCap: number; hardCap: number; independentReady: number; resourceCap: number;
  providerHeadroom: number; integrationBacklog: number; running: number;
  minutesLeftAfterReserve: number; minTaskMinutes: number;
};
export function ceiling(signals: SwarmSignals): number {
  return Math.max(0, Math.min(signals.userCap, signals.hardCap, signals.independentReady,
    signals.resourceCap, signals.providerHeadroom,
    signals.integrationBacklog > 2 ? signals.running : Infinity,
    signals.minutesLeftAfterReserve >= signals.minTaskMinutes ? Infinity : 0));
}
export type Outcome = "verified" | "failed" | "conflict" | "usage-limit";
export function nextLimit(current: number, cap: number, outcomes: Outcome[]): number {
  if (cap <= 0) return 0;
  if (outcomes.includes("usage-limit")) return Math.max(1, Math.min(cap, Math.ceil(current / 2)));
  const recent = outcomes.slice(-6);
  const conflicts = recent.filter(value => value === "conflict").length;
  const failures = recent.filter(value => value === "failed").length;
  if (recent.length && (conflicts / recent.length > 0.25 || failures / recent.length > 0.5)) return Math.max(1, Math.min(cap, Math.ceil(current / 2)));
  if (recent.length && conflicts / recent.length < 0.1 && failures / recent.length < 0.25) return Math.min(cap, current + 1);
  return Math.min(cap, current);
}

export function pathsOverlap(left: string[], right: string[]): boolean {
  return left.some(a => right.some(b => a === b || a === "*" || b === "*" || a.endsWith("/**") && b.startsWith(a.slice(0, -3)) || b.endsWith("/**") && a.startsWith(b.slice(0, -3))));
}
export function selectTasks(tasks: Task[], slots: number): Task[] {
  const running = tasks.filter(task => task.state === "running" && task.mayEdit);
  const chosen: Task[] = [];
  const ready = tasks.filter(task => task.state === "ready" && task.dependsOn.every(id => tasks.some(other => other.id === id && ["verified", "integrated"].includes(other.state))));
  ready.sort((a, b) => (b.impact * b.confidence / (b.estMinutes + 10)) - (a.impact * a.confidence / (a.estMinutes + 10)) || a.id.localeCompare(b.id));
  for (const task of ready) {
    if (chosen.length >= slots) break;
    if (task.mayEdit && [...running, ...chosen.filter(item => item.mayEdit)].some(other => pathsOverlap(task.predictedPaths, other.predictedPaths))) continue;
    chosen.push(task);
  }
  return chosen;
}
