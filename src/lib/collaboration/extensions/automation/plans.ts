import { z } from "zod";
import type { Command, CommandRule } from "@/lib/collaboration/client";
import { chooseOffset, localTime } from "@/lib/collaboration/model";
import { clean, Input, Natural, page, Positive, text, Timestamp, Token, Uuid } from "./shared";

const revision = z.string().regex(/^A[1-9]\d*$/);
const periodRevision = z.string().regex(/^K[1-9]\d*$/);
export const PlanZone = text(128).refine(value => {
  if (value === "Local" || value.includes("..") || /^[+-]/.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
});
const draft = z.strictObject({
  title: text(120), criteria: z.array(z.strictObject({ text: text(500) })).min(1).max(20),
  due_at: Timestamp.nullable(), due_zone: PlanZone.nullable(), external_ref: text(128).nullable(),
}).refine(row => {
  if (row.due_at === null || row.due_zone === null) return row.due_at === row.due_zone;
  const deadline = Date.parse(row.due_at);
  if (!Number.isFinite(deadline) || !PlanZone.safeParse(row.due_zone).success) return false;
  const civil = localTime(row.due_at, row.due_zone);
  return chooseOffset(civil, row.due_zone).some(stamp => Date.parse(stamp) === Math.floor(deadline / 1000) * 1000);
});

const rule = { local_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), day: Positive.max(31) };
const common = { name: text(120), zone: PlanZone, calendar: z.enum(["day", "week", "month"]) };
const work = z.strictObject({ ...common, goal: z.literal("draft"), rule: z.strictObject({ ...rule, template: draft }) });
const agent = z.strictObject({ ...common, goal: z.literal("agent"), rule: z.strictObject({
  ...rule, template: z.strictObject({ agent_id: Uuid, input: Input }),
}) });
const validDay = (plan: { calendar: "day" | "week" | "month"; rule: { day: number } }) =>
  plan.rule.day <= { day: 1, week: 7, month: 31 }[plan.calendar];
export const PlanInput = z.discriminatedUnion("goal", [work, agent]).refine(validDay);
export type PlanInput = z.infer<typeof PlanInput>;
const metadata = {
  plan_id: Uuid, revision, enabled: z.boolean(), effective_from: Timestamp, rule_version: Positive, next_at: Timestamp.nullable(),
  replaced: z.boolean(), successor_id: Uuid.nullable(),
};
export const Plan = z.discriminatedUnion("goal", [work.extend(metadata), agent.extend(metadata)]).refine(validDay)
  .refine(row => row.enabled === (row.next_at !== null)
    && (row.replaced ? !row.enabled && row.successor_id !== row.plan_id : row.successor_id === null));
export type Plan = z.infer<typeof Plan>;
export const Plans = page(Plan);
export const PersonalPlans = page(z.strictObject({
  plan_id: Uuid, name: text(120), zone: PlanZone, revision, enabled: z.boolean(),
  replaced: z.boolean(), next_at: Timestamp.nullable(),
}).refine(row => row.enabled === (row.next_at !== null) && !(row.replaced && row.enabled)));

const link = { item_id: Uuid.nullable(), run_id: Uuid.nullable() };
const oneTarget = (row: { item_id: string | null; run_id: string | null }) => !row.item_id || !row.run_id;
const manual = z.strictObject({
  manual_id: Uuid, created_at: Timestamp, rule_version: Positive,
  status: z.enum(["pending", "created", "missed", "needs_check"]), ...link,
}).refine(row => row.status === "created" ? oneTarget(row) :
  !row.item_id && (!row.run_id || row.status === "needs_check"));
const Period = z.strictObject({
  plan_id: Uuid, period_key: z.iso.date(), revision: periodRevision, starts_at: Timestamp, ends_at: Timestamp,
  status: z.enum(["open", "created", "skipped_overlap", "skipped_time", "missed", "needs_check"]),
  source: z.enum(["timer", "external"]).nullable(), rule_version: Positive.nullable(), chosen_at: Timestamp.nullable(),
  ...link, sources: z.array(Token), manual_count: Natural, manual_remaining: Natural, manuals: z.array(manual),
}).refine(row => oneTarget(row) && Date.parse(row.starts_at) < Date.parse(row.ends_at)
  && row.manual_count >= row.manuals.length && new Set(row.manuals.map(m => m.manual_id)).size === row.manuals.length);
export type Period = z.infer<typeof Period>;
export const Periods = page(Period);
const connection = z.strictObject({ connection_id: Uuid, object_ref: Token, label: Token });
export const Connections = page(connection);
export const Bindings = page(connection.extend({ binding_id: Uuid }));
export const SourceEvents = page(z.strictObject({
  event_ref: Token, status: z.enum(["received", "pending", "committed", "ignored", "needs_check"]),
  received_at: Timestamp, period_key: z.iso.date().nullable(),
}));

export function manualAvailable(plan: Plan, period: Period, now = Date.now()) {
  return plan.enabled && plan.plan_id === period.plan_id && period.manual_remaining > 0 && Date.parse(period.starts_at) <= now
    && now < Date.parse(period.ends_at) + 30 * 86400000;
}
export function manualCommand(plan: Plan, period: Period, reason: string, manualId: string, now = Date.now()): Command {
  const why = clean(reason, 1000);
  if (!manualAvailable(plan, period, now) || !why || !Uuid.safeParse(manualId).success
    || period.manuals.some(row => row.manual_id === manualId)) throw new Error("manual_unavailable");
  return {
    kind: "plan.manual", target: { plan_id: plan.plan_id, period_key: period.period_key }, condition: period.revision,
    input: { manual_id: manualId, reason: why, seen_count: period.manual_count },
  };
}

const path = "/plans/{plan_id}";
const saved = z.strictObject({ plan_id: Uuid, revision, enabled: z.boolean() });
const bound = z.strictObject({ plan_id: Uuid, binding_id: Uuid, revision });
export const planCommands: Record<string, CommandRule> = {
  "plan.create": { path: "/plans", status: 201, condition: null, result: saved.extend({ enabled: z.literal(true) }) },
  "plan.edit": { path, method: "PATCH", condition: "A", result: saved },
  "plan.enable": { path: path + "/enable", condition: "A", result: saved.extend({ enabled: z.literal(true) }) },
  "plan.disable": { path: path + "/disable", condition: "A", result: saved.extend({ enabled: z.literal(false) }) },
  "plan.delete": { path: path + "/delete", condition: "A", result: z.strictObject({ plan_id: Uuid, outcome: z.literal("deleted") }) },
  "plan.replace": { path: path + "/replace", condition: "A", status: 201,
    result: z.strictObject({ plan_id: Uuid, successor_id: Uuid, revision }).refine(r => r.plan_id !== r.successor_id) },
  "plan.manual": { path: path + "/periods/{period_key}/manual", condition: "K", status: 201,
    result: z.strictObject({ plan_id: Uuid, period_key: z.iso.date(), manual_id: Uuid, manual_count: Positive, revision: periodRevision }),
    validate: (r, c) => r.manual_id === c.input.manual_id && r.manual_count === Number(c.input.seen_count) + 1 },
  "plan.bind": { path: path + "/bindings", condition: "A", status: 201, result: bound },
  "plan.unbind": { path: path + "/bindings/{binding_id}/remove", condition: "A", result: bound },
};
