export const taskKinds = ["dev.pr-triage", "dev.consistency", "dev.test", "dev.perf", "dev.docs", "dev.backlog", "research.context", "research.literature", "research.data-scout", "research.design", "research.experiment", "research.analysis", "meta.review"] as const;
export type TaskKind = typeof taskKinds[number];
export type TaskState = "proposed" | "ready" | "running" | "verifying" | "verified" | "integrated" | "failed" | "conflict" | "blocked" | "abandoned" | "paused";
export type Verify = { argv: string[]; expect: "exit0" | { contains: string } };
export type Task = {
  id: string; kind: TaskKind; title: string; why: string; goal: string; doneWhen: string[];
  verify: Verify[]; predictedPaths: string[]; mayEdit: boolean; dependsOn: string[];
  estMinutes: number; impact: 1 | 2 | 3 | 4 | 5; confidence: 1 | 2 | 3 | 4 | 5;
  budget: { wallMinutes: number; maxAttempts: 2 | 3 }; provider?: string;
  state: TaskState; attempt: number;
  result?: { commits: string[]; evidence: string[]; summary: string; limitations: string[] };
};
export type PlanDelta = { add: Task[]; update: Array<{ id: string; patch: Partial<Task> }>; cancel: string[]; notes: string; reportHints: string[] };

export function validateTask(task: Task, allowed: string[][]): string[] {
  const errors: string[] = [];
  if (!task.id || !task.title || !task.goal || !task.why || !taskKinds.includes(task.kind)) errors.push("identity or purpose missing");
  if (!Number.isFinite(task.estMinutes) || task.estMinutes < 5 || task.estMinutes > 60) errors.push("estimated minutes must be 5–60");
  if (task.mayEdit && task.predictedPaths.length === 0) errors.push("edit task requires predicted paths");
  if (task.mayEdit && task.verify.length === 0) errors.push("edit task requires verification");
  if (!task.mayEdit && task.doneWhen.length === 0) errors.push("analysis task requires evidence criteria");
  if (task.verify.some(check => !allowed.some(command => command.length === check.argv.length && command.every((arg, i) => arg === "*" || arg === check.argv[i])))) errors.push("verification command not approved");
  if (![1, 2, 3, 4, 5].includes(task.impact) || ![1, 2, 3, 4, 5].includes(task.confidence)) errors.push("impact and confidence must be 1–5");
  if (![2, 3].includes(task.budget.maxAttempts) || task.budget.wallMinutes <= 0) errors.push("invalid task budget");
  return errors;
}

export function validateDelta(value: unknown, board: Task[], allowed: string[][]): PlanDelta {
  if (!value || typeof value !== "object") throw new Error("Planner returned no object");
  const delta = value as Partial<PlanDelta>;
  if (!Array.isArray(delta.add) || !Array.isArray(delta.update) || !Array.isArray(delta.cancel) || !Array.isArray(delta.reportHints) || typeof delta.notes !== "string") throw new Error("Invalid PlanDelta shape");
  const ids = new Set(board.map(task => task.id));
  for (const task of delta.add) {
    if (ids.has(task.id)) throw new Error(`Duplicate task ${task.id}`);
    ids.add(task.id);
    const errors = validateTask(task, allowed);
    if (errors.length) throw new Error(`${task.id}: ${errors.join(", ")}`);
  }
  if (board.filter(task => !["integrated", "failed", "abandoned"].includes(task.state)).length + delta.add.length > 12) throw new Error("Too many unfinished tasks");
  for (const change of delta.update) if (!ids.has(change.id)) throw new Error(`Unknown task ${change.id}`);
  for (const id of delta.cancel) if (!ids.has(id)) throw new Error(`Unknown task ${id}`);
  return delta as PlanDelta;
}

export function applyDelta(board: Task[], delta: PlanDelta): Task[] {
  const updates = new Map(delta.update.map(change => [change.id, change.patch]));
  const cancelled = new Set(delta.cancel);
  return [...board.map(task => cancelled.has(task.id) ? { ...task, state: "abandoned" as const } : { ...task, ...updates.get(task.id) }), ...delta.add].sort((a, b) => a.id.localeCompare(b.id));
}
