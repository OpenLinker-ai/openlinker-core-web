import { z } from "zod";
import { pageCursor, reference, timestamp } from "./protocol";
import { lane } from "./routes";

const natural = z.int().nonnegative();
const revision = z.string().regex(/^D[1-9]\d*$/);
const code = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_.-]{0,95}$/);
const label = z.string().max(1024).nullable();
export const deskTarget = z.record(code, z.union([z.string().min(1).max(1024), natural])).refine(values =>
  Object.entries(values).every(([key, value]) => {
    if (key === "generation" || key === "plan_revision") return typeof value === "number";
    if (key === "period_ref" || key === "reference") return typeof value === "string" && !/[\s#\\]/.test(value);
    return reference.safeParse(value).success;
  })).transform(values => Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)])));
const count = z.object({ groups: natural, actions: natural }).refine(pair => pair.actions >= pair.groups);
const counts = z.object({ mine: count, waiting: count, later: count, verify: count });
const coverage = z.object({
  source: code, state: z.enum(["ready", "unknown", "partial", "not_applicable"]),
  retry: z.literal("reload_source").optional(), cursor: pageCursor.nullable().optional(),
});
const verification = z.strictObject({
  op_ref: reference.nullable().optional(), realm: code.nullable().optional(), run_ref: reference.nullable().optional(),
  last_checked_at: timestamp.nullable().optional(), allowed: z.array(code),
}).refine(row => Boolean(row.op_ref || row.run_ref || row.realm === "interaction" || row.realm === "flow"));

export const sources = ["work", "flows", "inclusions", "interactions", "operations", "access", "sessions",
  "checks", "snapshots", "proposals", "delegation", "rosters", "plans"] as const;
export const roles = ["O", "L", "R", "author", "executor", "approver", "owner", "member", "operator", "other"] as const;
export const periods = ["overdue", "today", "week", "none", "hard"] as const;
export const filters = z.strictObject({
  lane, source: z.union([z.literal(""), z.enum(sources)]), role: z.union([z.literal(""), z.enum(roles)]),
  due: z.union([z.literal(""), z.enum(periods)]),
});
export type Filters = z.infer<typeof filters>;
export const defaults: Filters = { lane: "mine", source: "", role: "", due: "" };

const action = z.object({
  action_ref: reference, revision, source: code, kind: code, role: code, lane, route_kind: code,
  object_ref: reference, target: deskTarget, allowed_actions: z.array(code), label, since: timestamp,
  due_at: timestamp.nullable(), hard_until: timestamp.nullable(), can_snooze: z.boolean(),
  requested_until: timestamp.nullable(), effective_until: timestamp.nullable(), preference_version: natural,
  recipient_ref: reference.nullable(), reason: code.nullable(), responsible_label: label,
  next_check_at: timestamp.nullable(), verify: verification.nullable(),
  condition: reference.nullable().optional(), checked_at: timestamp.optional(), recheck_at: timestamp.nullable().optional(),
});
export const actionDetail = action.extend({
  responsibility_ref: reference.optional(), required: z.boolean().optional(), proof_ref: reference.optional(),
  base: z.record(z.string(), z.unknown()).optional(), projection: z.unknown().optional(), findings: z.unknown().optional(),
  J: reference.optional(), V: reference.optional(), review_id: reference.nullable().optional(),
  round_id: reference.nullable().optional(), delivery_id: reference.optional(), item_id: reference.optional(),
  decision_revision: reference.optional(), criteria: z.unknown().optional(), voted: z.boolean().optional(),
});
export type DeskAction = z.infer<typeof actionDetail>;

export const deskGroup = z.object({
  group_ref: reference, actions: z.array(action).max(5), more: pageCursor.nullable(),
  complete: z.boolean().optional(), updates: z.boolean().optional(), as_of: timestamp.optional(),
})
  .refine(group => new Set(group.actions.map(row => row.action_ref)).size === group.actions.length);
export type DeskGroup = z.infer<typeof deskGroup>;

export const deskResponse = z.object({
  schema: z.literal(2), lane, as_of: timestamp, complete: z.boolean(), counts: count.nullable(),
  shown: count, lane_counts: counts.nullable(), coverage: z.array(coverage),
  groups: z.array(deskGroup).max(20), next: pageCursor.nullable(), updates: z.boolean().optional(),
}).refine(page => {
  const rows = page.groups.flatMap(group => group.actions);
  if (page.shown.actions !== rows.length || page.shown.groups !== page.groups.length ||
    page.groups.some(group => !group.actions.length) || rows.some(row => row.lane !== page.lane) ||
    new Set(page.groups.map(group => group.group_ref)).size !== page.groups.length ||
    new Set(rows.map(row => row.action_ref)).size !== rows.length) return false;
  if (!page.complete) return page.counts === null && page.lane_counts === null;
  if (!page.counts || !page.lane_counts || page.coverage.some(row => ["unknown", "partial"].includes(row.state))) return false;
  const total = page.lane_counts[page.lane];
  return page.counts.actions >= total.actions && page.counts.groups >= total.groups
    && total.actions >= page.shown.actions && total.groups >= page.shown.groups;
});
export type DeskPage = z.infer<typeof deskResponse>;
