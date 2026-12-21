import type { RunEvent } from "./events.js";
import type { Measurement } from "../research/experiment.js";

export type ReportTask = {
  id: string; role: string; state: string; goal: string; commit: string | null;
  log: string; review: unknown; failure: string | null; summary: string;
};
export type Report = {
  schemaVersion: 1; run: string; workspace: string; agenda: string; mode: string; provider: string;
  reviewWorktree: string; reviewBranch: string; integratedFiles: string[];
  verification: { command: string; code: number; newFailures: string[]; output: string };
  tasks: ReportTask[]; measurements: Measurement[];
  researchSummary: Array<{ variant: string; n: number; mean: number | null; std: number | null }>;
  sources: Array<{ title: string; link: string; basis: string }>;
  events: RunEvent[];
  providerCalls?: number;
  providerUsage?: Array<{ provider: string; id: string; model: string; inputTokens: number; outputTokens: number; cost: number }>;
};

function lines(items: string[], empty: string): string { return items.length ? items.join("\n") : empty; }
function cell(value: string): string { return value.replaceAll("|", "\\|").replaceAll("\n", " "); }

export function renderReport(report: Report): string {
  const integrated = report.tasks.filter(task => task.state === "integrated" && task.commit);
  const decisions = report.tasks.filter(task => ["blocked", "conflict", "credits"].includes(task.state));
  const failed = report.tasks.filter(task => ["failed", "conflict", "blocked", "credits"].includes(task.state));
  const swarm = report.events.filter(event => event.type === "swarm.limit");
  const providers = report.events.filter(event => event.type.startsWith("provider."));
  const providerErrors = providers.filter(event => event.type === "provider.error");
  const planningErrors = report.events.filter(event => event.type === "planner.skipped");
  const skipped = report.verification.command === "none approved";
  const recovery = report.events.filter(event => event.type === "recovery.replay" || event.type === "provider.switch");
  const measurementRows = report.researchSummary.map(item => {
    const paths = report.measurements.filter(measurement => measurement.variant === item.variant).map(measurement => measurement.outputPath);
    return `| ${cell(item.variant)} | ${item.mean === null ? "missing" : `${item.mean.toFixed(4)} ± ${(item.std ?? 0).toFixed(4)} (n=${item.n})`} | ${cell(paths.join(", "))} |`;
  });
  const noChanges = integrated.length === 0 ? "No verified changes integrated." : `${integrated.length} verified commit${integrated.length === 1 ? "" : "s"} in the review worktree.`;
  const decisionItems = [...decisions.map(task => `- ${task.id} (${task.role}): ${task.state}. Inspect ${task.log}.`),
    ...providerErrors.map(() => `- Provider ${report.provider} reached a limit. Resume with another provider using \`night-shift resume '${report.run.replaceAll("'", "'\\''")}' --provider NAME\`.`)];
  const inspection = integrated.length ? ` and \`git -C '${report.reviewWorktree.replaceAll("'", "'\\''")}' diff HEAD~${integrated.length}..HEAD\`` : "";
  return `# Night Shift — ${report.workspace} — ${new Date(report.events[0]?.t ?? Date.now()).toISOString().slice(0, 10)}

## 1. TL;DR

${planningErrors.length ? "Planning failed after retry. " : ""}${noChanges} ${skipped ? "Verification skipped — no approved command." : report.verification.newFailures.length ? `${report.verification.newFailures.length} new verification failure(s).` : "No new verification failures detected."} ${decisionItems.length ? `${decisionItems.length} item(s) need a decision.` : ""}

## 2. Needs your decision

${lines(decisionItems, "None.")}

## 3. What was delivered

Review branch: \`${report.reviewBranch}\`  
Review worktree: \`${report.reviewWorktree}\`

| Task | Commit | Goal | Verification |
|---|---|---|---|
${lines(integrated.map(task => `| ${task.id} | \`${task.commit}\` | ${cell(task.goal)} | ${report.verification.newFailures.length ? "new failures; inspect" : "passed against baseline"} |`), "| — | — | No integrated commits | — |")}

Integrated files: ${report.integratedFiles.length ? report.integratedFiles.map(file => `\`${file}\``).join(", ") : "none"}.

Inspect with \`git -C '${report.reviewWorktree.replaceAll("'", "'\\''")}' log --oneline\`${inspection}.

## 4. What did not work

${planningErrors.map(event => `Planning failed after ${event.data.attempts ?? 2} attempts. ${event.data.error}. Transcript: ${event.data.log ?? "see workers directory"}.`).join("\n")}

${lines(failed.map(task => `- ${task.id} (${task.role}): ${task.state}${task.failure ? ` — ${task.failure}` : ""}; evidence: ${task.log}.`), "No failed tasks recorded.")}

## 5. Dev findings

${lines(report.tasks.filter(task => task.role.startsWith("dev.") || task.state === "completed").map(task => `- ${task.id}: ${task.goal} — ${task.state}${task.commit ? ` (commit ${task.commit})` : ""}.\n  ${task.state === "completed" ? task.summary : ""}`), "No development tasks recorded.")}

## 6. Research results

| Variant | Metric mean ± std | Local evidence |
|---|---|---|
${lines(measurementRows, "| — | No measurements | — |")}

Literature: ${lines(report.sources.map(source => `${source.title} (${source.basis}) ${source.link}`).map(item => `\n- ${item}`), "none available")}.

## 7. Swarm and resources

${lines(swarm.map(event => `- Tick ${event.data.tick ?? "unknown"}: limit ${String(event.data.limit)}, ceiling ${String(event.data.ceiling)}; selected ${JSON.stringify(event.data.chosen ?? [])}.`), "No swarm decisions recorded.")}

## 8. Providers and cost

Provider: ${report.provider}. ${report.providerCalls ?? providers.length} provider call(s) recorded. ${providerErrors.map(event => `Usage or provider error at ${String(event.data.stage ?? "unknown stage")}.`).join(" ")} Token and monetary cost are unavailable unless the provider reports them.

${lines((report.providerUsage ?? []).map(call => `- ${call.id} · ${call.provider}/${call.model} · ${call.inputTokens} input, ${call.outputTokens} output · $${call.cost.toFixed(6)}`), "")}

## 9. Recovery log

${lines(recovery.map(event => `- ${event.type} at event ${event.seq}.`), "No replay or provider switch recorded.")}

## 10. Appendix

Run: \`${report.run}\`  
Event stream: \`${report.run}/events.jsonl\`  
Journal: \`${report.run}/omega.json\`  
Resume: \`night-shift resume '${report.run.replaceAll("'", "'\\''")}'\`  
Final verification: ${skipped ? "skipped — no approved command" : `\`${report.verification.command}\` exited ${report.verification.code}; new failures: ${report.verification.newFailures.join(", ") || "none"}`}.
`;
}
