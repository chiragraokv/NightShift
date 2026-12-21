export type Review = { matchesGoal: boolean; unrelatedChanges: string[]; risks: Array<{ severity: "low" | "med" | "high"; what: string; where: string }>; testsWeakened: boolean; notes: string };
export function parseReview(output: string): Review {
  const fenced = output.match(/```(?:json)?\s*([\s\S]*?)```/i)?.[1];
  const body = fenced ?? output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1);
  const value = JSON.parse(body) as Review;
  if (typeof value.matchesGoal !== "boolean" || !Array.isArray(value.unrelatedChanges) || !Array.isArray(value.risks) || typeof value.testsWeakened !== "boolean" || typeof value.notes !== "string") throw new Error("Invalid reviewer response");
  if (value.risks.some(risk => !["low", "med", "high"].includes(risk.severity) || !risk.what)) throw new Error("Invalid risk entry");
  return value;
}
export function needsHumanReview(review: Review, proposedChange = true) {
  return !review.matchesGoal || review.testsWeakened || (proposedChange && review.risks.some(risk => risk.severity === "high"));
}
