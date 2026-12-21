import { taskKinds } from "./board.js";

type Schema = Record<string, unknown>;
const string = { type: "string" };
const boolean = { type: "boolean" };
const integer = { type: "integer" };
const array = (items: Schema): Schema => ({ type: "array", items });
const object = (properties: Record<string, Schema>): Schema => ({
  type: "object", properties, required: Object.keys(properties), additionalProperties: false
});

const fields = {
  kind: { enum: taskKinds }, title: string, why: string, goal: string,
  doneWhen: array(string), predictedPaths: array(string), mayEdit: boolean, dependsOn: array(string),
  verify: array(object({ argv: array(string), expect: { anyOf: [
    { type: "string", enum: ["exit0"] }, object({ contains: string })
  ] } })),
  estMinutes: integer, impact: { enum: [1, 2, 3, 4, 5] }, confidence: { enum: [1, 2, 3, 4, 5] },
  budget: object({ wallMinutes: integer, maxAttempts: { enum: [2, 3] } })
};
const patch = Object.fromEntries(Object.entries(fields).map(([key, schema]) =>
  [key, { anyOf: [schema, { type: "null" }] }]));

export const planSchema = {
  title: "Night Shift PlanDelta v1",
  ...object({ add: array(object(fields)), update: array(object({ id: string, patch: object(patch) })),
    cancel: array(string), notes: string, reportHints: array(string) })
};
export const reviewSchema = {
  title: "Night Shift Review v1",
  ...object({ matchesGoal: boolean, unrelatedChanges: array(string),
    risks: array(object({ severity: { enum: ["low", "med", "high"] }, what: string, where: string })),
    testsWeakened: boolean, notes: string })
};

export const agendaSchema = {
  title: "Night Shift agenda conversation v1",
  ...object({
    message: string,
    choices: array(string),
    agenda: { anyOf: [string, { type: "null" }] }
  })
};
