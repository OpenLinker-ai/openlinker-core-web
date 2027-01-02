import { z } from "zod";
import type { Command, CommandRule } from "@/lib/collaboration/client";
import { Input, isoBefore, page, Positive, text, Timestamp, Token, Uuid } from "./shared";
import { normalizeText } from "@/lib/collaboration/model";

const flowStatus = z.enum([
  "planning", "waiting_decision", "ready_for_executor", "launching", "running", "needs_replan",
  "reconciling", "stopping", "completed", "stopped", "failed_final",
]);
const flowFields = {
  flow_id: Uuid, item_id: Uuid, status: flowStatus, paused: z.boolean(), version: Positive, plan_revision: Positive,
};
const row = z.strictObject({ ...flowFields, blocked: z.boolean(), is_executor: z.boolean() }).refine(flow =>
  flow.blocked === !["completed", "stopped", "failed_final"].includes(flow.status));
export type FlowRow = z.infer<typeof row>;
export const FlowPage = page(row);

const stageKeys = { stage_id: Uuid, ordinal: Positive.max(10), generation: Positive };
const definition = { workflow_id: Uuid, definition_id: Uuid, expected_current_version: Positive, max_attempts: Positive.max(10) };
const options = z.array(z.strictObject({ label: text(120), input: Input })).min(1).max(10)
  .refine(rows => new Set(rows.map(o => o.label.normalize("NFC"))).size === rows.length);
export const Gate = z.strictObject({
  ...stageKeys, ...definition, gate_id: Uuid, flow_id: Uuid, item_id: Uuid, round: Positive, version: Positive,
  status: z.enum(["pending", "answered", "consumed", "supplement"]), plan_revision: Positive,
  material_until: Timestamp.nullable(), agent_owner_ref: Token, workflow_owner_ref: Token,
  answer_term: Uuid.nullable(), question: text(1000).nullable(), evidence: text(1000).nullable(), options,
  choice: text(120).nullable(), note: text(1000).nullable(), answer_by: Timestamp.nullable(), confirm_by: Timestamp.nullable(),
  executor_ref: Token, answerer_ref: Token.nullable(), environment: z.literal("private_workflow"),
  retention: z.literal("workflow_policy"), send_note: z.literal(false),
}).refine(g => {
  if (g.agent_owner_ref !== g.executor_ref || g.workflow_owner_ref !== g.executor_ref ||
    (g.answerer_ref && g.answerer_ref === g.executor_ref) || (g.choice && !g.options.some(o => o.label === g.choice))) return false;
  if (g.material_until && [g.answer_by, g.confirm_by].some(value => value && Date.parse(value) > Date.parse(g.material_until!))) return false;
  if (g.ordinal === 1) return !g.answer_term && !g.answerer_ref && !g.question && !g.evidence && !g.note && !g.answer_by
    && Boolean(g.confirm_by) && g.options.length === 1 && g.choice === "confirm" && ["answered", "consumed"].includes(g.status);
  if (g.status === "pending") return Boolean(g.ordinal > 1 && g.answer_term && g.answerer_ref && g.question
    && g.evidence && g.answer_by && !g.choice && !g.note && !g.confirm_by);
  if (g.status === "answered") return Boolean(g.confirm_by && (g.choice || (g.ordinal === 1 && g.options.length === 1)));
  return true;
});
export type Gate = z.infer<typeof Gate>;
export const Gates = page(Gate.refine(g => g.status === "pending"));
const stage = z.strictObject({ ...definition, version: Positive, input: Input });
export const StageInput = stage.refine(s => s.version === s.expected_current_version);
export type StageInput = z.infer<typeof StageInput>;
const ClosedGate = z.strictObject({
  gate_id: Uuid, status: z.enum(["rejected", "closed", "expired"]), round: Positive, version: Positive, generation: Positive,
});
const unique = (values: string[]) => new Set(values).size === values.length;
const nodeKey = z.string().min(1).max(160).refine(value => value.trim() !== "" && Array.from(value).length <= 80);
const definitionChanges = z.strictObject({
  current_definition_id: Uuid,
  current_version: Positive,
  fields: z.array(z.enum(["name", "description", "semantics", "edges", "output_mapping"])).max(5).refine(unique),
  added: z.array(nodeKey).max(100),
  removed: z.array(nodeKey).max(100),
  modified: z.array(z.strictObject({
    key: nodeKey,
    fields: z.array(z.enum(["type", "agent", "title", "config", "position"])).min(1).max(5).refine(unique),
  })).max(100),
}).refine(change => unique([...change.added, ...change.removed, ...change.modified.map(node => node.key)])
  && Math.max(change.added.length, change.removed.length) + change.modified.length <= 100);
const Stage = stage.extend({
  ...stageKeys, status: Token, run_id: Uuid.nullable(), output: Input.nullable(), gate: z.union([Gate, ClosedGate]).nullable(), current_version: Positive.nullable(),
  definition_changes: definitionChanges.optional(),
}).refine(s => s.output === null || (s.status === "success" && Boolean(s.run_id)))
  .refine(s => !s.definition_changes || (s.current_version === s.definition_changes.current_version
    && s.current_version > s.version && s.definition_changes.current_definition_id !== s.definition_id))
  .refine(s => s.version === s.expected_current_version && (!s.gate || (s.gate.generation === s.generation
  && (!("stage_id" in s.gate) || (s.gate.stage_id === s.stage_id && s.gate.ordinal === s.ordinal
    && s.gate.workflow_id === s.workflow_id && s.gate.definition_id === s.definition_id
    && s.gate.expected_current_version === s.expected_current_version && s.gate.max_attempts === s.max_attempts
    && (s.ordinal !== 1 || JSON.stringify(s.gate.options[0].input) === JSON.stringify(s.input)))))));
export type Stage = z.infer<typeof Stage>;
export const Flow = row.safeExtend({
  is_executor: z.literal(true), lead_term: Uuid, session_id: Uuid, allowed_actions: z.array(Token), stages: z.array(Stage).min(1).max(10),
}).refine(f => f.stages.every((s, i) => s.ordinal === i + 1 &&
  (!s.gate || !("flow_id" in s.gate) || (s.gate.flow_id === f.flow_id && s.gate.item_id === f.item_id
    && (s.gate.status === "consumed" ? s.gate.plan_revision <= f.plan_revision : s.gate.plan_revision === f.plan_revision)))));
export type Flow = z.infer<typeof Flow>;

export function gateAnswer(gate: Gate, outcome: "select" | "supplement" | "reject", choice: string, note: string): Command {
  if (gate.status !== "pending" || !gate.answer_term || !isoBefore(gate.answer_by)
    || (outcome === "select" && !gate.options.some(o => o.label === choice))) throw new Error("gate_closed");
  return {
    kind: "gate.answer", target: { gate_id: gate.gate_id }, condition: "G" + gate.version,
    input: { answer_term: gate.answer_term, outcome, choice: outcome === "select" ? choice : null,
      note: note.trim() ? normalizeText(note, 1000) : null },
  };
}

export function currentStage(flow: Flow) {
  return flow.stages.find(s => !["success", "completed", "succeeded"].includes(s.status)) ?? flow.stages[flow.stages.length - 1];
}
export function allowedInFlow(flow: Flow, kind: string) {
  return flow.is_executor && flow.allowed_actions.includes(kind);
}
export function canRetry(flow: Flow) {
  return allowedInFlow(flow, "flow.retry") && !flow.paused && ["planning", "ready_for_executor", "waiting_decision", "needs_replan", "completed", "stopped", "failed_final"].includes(flow.status)
    && flow.stages.every(s => ["planned", "planning", "ready_for_executor", "waiting_decision", "success", "succeeded", "completed", "failed", "failed_final", "needs_replan", "stopped"].includes(s.status));
}
export function controlInput(flow: Flow, s: Stage = currentStage(flow)) {
  return { lead_term: flow.lead_term, generation: s.generation, plan_revision: flow.plan_revision };
}
export function canConfirm(flow: Flow, stage: Stage) {
  const gate = stage.gate;
  return Boolean(allowedInFlow(flow, "gate.confirm") && flow.status === "ready_for_executor" && !flow.paused
    && currentStage(flow).stage_id === stage.stage_id && stage.current_version === stage.expected_current_version
    && gate && gate.status === "answered" && gate.generation === stage.generation && gate.plan_revision === flow.plan_revision
    && isoBefore(gate.confirm_by) && (!gate.material_until || isoBefore(gate.material_until))
    && (gate.options.some(o => o.label === gate.choice) || (!gate.choice && gate.ordinal === 1 && gate.options.length === 1)));
}
export function gateConfirmation(flow: Flow, stage: Stage): Command {
  if (!stage.gate || !canConfirm(flow, stage)) throw new Error("gate_closed");
  return {
    kind: "gate.confirm", target: { gate_id: stage.gate.gate_id }, condition: "G" + stage.gate.version,
    input: controlInput(flow, stage),
  };
}

const prompt = z.strictObject({
  answer_term: Uuid, question: text(1000), evidence: text(1000), options, material_until: Timestamp.nullable(),
});
export function questionCommand(flow: Flow, stage: Stage, raw: unknown): Command {
  const entry = prompt.parse(raw);
  const upstream = flow.stages[stage.ordinal - 2];
  if (!upstream || !["success", "completed", "succeeded"].includes(upstream.status) || flow.status !== "planning"
    || stage.current_version !== stage.expected_current_version || !allowedInFlow(flow, "flow.question") || flow.paused || currentStage(flow).stage_id !== stage.stage_id
    || entry.answer_term === flow.lead_term || (entry.material_until && !isoBefore(entry.material_until))) {
    throw new Error("flow_not_ready");
  }
  return {
    kind: "flow.question", target: { flow_id: flow.flow_id, stage_id: stage.stage_id }, condition: "W" + flow.version,
    input: { ...controlInput(flow, stage), upstream_generation: upstream.generation, ...entry },
  };
}

const result = z.strictObject({ ...flowFields, stage_id: Uuid, gate_id: Uuid.nullable(), generation: Positive });
const control = (verb: string): CommandRule => ({ path: "/flows/{flow_id}/" + verb, condition: "W", result });
export const flowCommands: Record<string, CommandRule> = {
  "flow.create": { path: "/items/{item_id}/flows", condition: "J", status: 201, result },
  "flow.question": { path: "/flows/{flow_id}/stages/{stage_id}/questions", condition: "W", status: 201, result,
    validate: (r, c) => Boolean(r.gate_id) && r.generation === c.input.generation },
  "gate.answer": { path: "/gates/{gate_id}/answer", condition: "G", result },
  "gate.confirm": { path: "/gates/{gate_id}/confirm", condition: "G", result,
    validate: (r, c) => r.generation === c.input.generation && r.plan_revision === c.input.plan_revision },
  "flow.pause": { ...control("pause"), validate: r => r.paused === true },
  "flow.resume": { ...control("resume"), validate: r => r.paused === false },
  "flow.cancel": control("cancel"),
  "flow.retry": control("retry"),
};
