import { z } from "zod";
import { Actions, Finding, ID, Natural, Positive, Revision, Text } from "@/lib/collaboration/contract";
import { Completion } from "./planning";
import { PlanRef, Utc } from "./schedule";
import { Disclosure } from "./terms";

const Features = z.array(Text).refine(rows => new Set(rows).size === rows.length);
const Checkout = z.object({ alias: Text, branch: Text, commit: Text });
export const Projection = z.object({
  schema: z.literal("proof_projection_v1"), policy_ref: ID, policy_version: Positive, execution_ref: ID, manifest_ref: ID,
  checkouts: z.array(Checkout).min(1).max(8), environment: Text, suites: Features.min(1), result: z.literal("passed"),
  disclosure_ref: ID, gaps: Features, version_alias: Text.optional(),
});
export type Projection = z.infer<typeof Projection>;
export const Proof = z.object({
  proof_ref: ID, projection: Projection, expires_at: Utc, observed_until: Utc.optional(), applicable: z.boolean(),
});
export type Proof = z.infer<typeof Proof>;
const Attestation = z.object({
  delivery_id: ID, version: Positive, manifest_version: Positive, manifest_ref: ID.nullish(),
  proof_ref: ID.nullish(), projection: Projection.nullish(), status: Text, corrected: z.boolean(), corrected_at: Utc.nullish(),
});
const Seat = z.object({
  item_id: ID, review_id: ID.optional(), round_id: ID.optional(), J: Revision.optional(), V: z.string().regex(/^V[1-9]\d*$/).optional(),
  base: z.record(z.string(), z.unknown()), proof_ref: ID, projection: Projection, findings: z.array(Finding),
  allowed_actions: Actions, voted: z.boolean().optional(),
});
const X = z.string().regex(/^X[1-9]\d*$/);
const Summary = z.object({ group_id: ID, X, required: z.boolean(), ended: z.boolean(), bound: z.boolean() });
export const Checks = z.object({
  item_id: ID, J: Revision, required: z.boolean(), protected: z.boolean(), item_revision: Revision, draft_id: ID.nullable(),
  items: z.array(Summary), group_id: ID.optional(), X: X.optional(), review: Seat.nullable(), attestations: z.array(Attestation),
}).refine(row => row.required === row.protected && row.J === row.item_revision
  && (row.required || (!row.group_id && !row.X && !row.draft_id && !row.review && !row.attestations.length && !row.items.some(g => g.required)))
  && new Set(row.items.map(g => g.group_id)).size === row.items.length);
export type Checks = z.infer<typeof Checks>;

export const Target = z.object({
  target_ref: ID, alias: Text.nullish(), branch: Text.nullish(), observation_ref: ID.nullish(),
  freshness: z.enum(["syncing", "current", "stale", "unauthorized", "incomplete"]),
  state: z.enum(["open", "draft", "closed_unmerged", "merged"]).nullish(),
  checks: z.enum(["pending", "failed", "passed", "indeterminate"]).nullish(),
  head: Text.nullish(), checked_commit: Text.nullish(), base_commit: Text.nullish(), merge_commit: Text.nullish(),
  merged_at: Utc.nullish(), observed_at: Utc.nullish(), next_check_at: Utc.nullish(), reason: Text.nullish(),
  contacted: z.boolean(), remind_at: Utc.nullish(), can_acknowledge: z.boolean(),
});
export type Target = z.infer<typeof Target>;
const rows = z.array(Target).max(8).refine(list => new Set(list.map(row => row.target_ref)).size === list.length);
export const Targets = z.object({ group_id: ID, X, items: rows });
export const Budget = z.object({ used: Natural.max(3), reserved: Natural.max(3), remaining: Natural.max(3), limit: z.literal(3) });
export const Manifest = z.object({
  checkouts: z.array(Checkout.extend({ extra_commits: z.boolean() })).min(1).max(8),
  environment: Text, suites: Features.min(1), max_cost: Natural, currency: z.string().regex(/^[A-Z]{3}$/),
  payer: Text, provider: Text, disclosure: z.union([Disclosure, Text]), configuration: Text,
});
export type Manifest = z.infer<typeof Manifest>;
export const Group = Summary.extend({
  ...Budget.shape, item_id: ID, prior_cleared: z.boolean(), expected_seq: Positive.optional(),
  available_actions: Actions, reason: Text, targets: rows, policy: z.unknown().optional(),
  manifest_ref: ID.optional(), planning_ref: PlanRef.optional(), planning_scope_ref: ID.optional(), authors: Natural.max(10).optional(),
  hard_until: Utc.optional(), observed_until: Utc.optional(),
  completion_range: Completion.optional(), expires_at: Utc.optional(), manifest: Manifest.optional(),
  run_ref: ID.optional(), proof_ref: ID.optional(),
});
export type Group = z.infer<typeof Group>;
const RunFields = z.object({
  run_ref: ID, seq: Positive, E: z.string().regex(/^E[1-9]\d*$/),
  status: z.enum(["reserved", "dispatching", "running", "unknown", "stop_requested", "verified", "canceled",
    "environment_failed", "code_failed", "quarantined"]),
  reason: z.string(), applicable: z.boolean(), can_stop: z.boolean(),
  accepted_at: Utc.nullish(), started_at: Utc.nullish(), ended_at: Utc.nullish(), next_check_at: Utc.nullish(),
  proof_ref: ID.nullish(), expires_at: Utc.nullish(), observed_until: Utc.nullish(), cost: Natural.nullish(),
});
const CustodyRun = RunFields.pick({ run_ref: true, seq: true, E: true, status: true, can_stop: true, next_check_at: true })
  .extend({ reason: z.literal("custody"), applicable: z.literal(false) });
const FullRun = RunFields.extend(Budget.shape).refine(row => row.reason !== "custody");
export const Run = z.union([CustodyRun, FullRun]);
export type Run = z.infer<typeof Run>;
export const Runs = Budget.extend({ items: z.array(Run) });
