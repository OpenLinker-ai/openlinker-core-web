import { z } from "zod";

export const ID = z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,511}$/);
export const Stamp = z.iso.datetime({ offset: true });
export const Positive = z.int().positive();
export const Natural = z.int().nonnegative();
export const Revision = z.string().regex(/^J[1-9]\d*$/);
export const Text = z.string().refine(v => Boolean(v.trim()));
export const Slot = z.enum(["O", "L", "R1", "R2", "R3", "R4", "R5"]);
export const Position = Slot.exclude(["O"]);
export const Policy = z.enum(["assignable", "independent"]);
export const Actions = z.array(ID);
export const State = z.enum(["draft", "open", "working", "review", "accepted", "canceled", "frozen"]);
export const Phase = z.enum(["pending", "accepted", "changes_requested", "void"]);
const Extra = z.record(z.string(), z.unknown());
const pageMeta = { as_of: Stamp, next_cursor: Text.nullable(), checked_at: Stamp.optional(), snapshot_ref: ID.optional() };

export const page = <S extends z.ZodType>(row: S) => z.strictObject({ ...pageMeta, items: z.array(row) });
const identity = {
  schema: z.literal(1), account_ref: ID, deployment: Text, intent_window: Text, window_expires_at: Stamp,
  deployment_name: Text.optional(), login_version: z.union([ID, Natural]).optional(),
};
export const Capabilities = z.strictObject({
  ...identity, mode: z.enum(["on", "drain"]), features: Actions, allowed_actions: Actions,
});
export type Capabilities = z.infer<typeof Capabilities>;

export const AccessTerm = z.strictObject({
  item_code: ID, term_code: ID, slot: Position, started_at: Stamp, term_ref: ID, term_version: Positive,
  authority: z.enum(["self", "owner"]),
});
export type AccessTerm = z.infer<typeof AccessTerm>;
export const AccessPage = page(AccessTerm).extend(identity);
export type AccessPage = z.infer<typeof AccessPage>;
export const Criterion = z.strictObject({ id: ID, text: Text });
const Criteria = z.array(Criterion).min(1).max(20).refine(rows => new Set(rows.map(row => row.id)).size === rows.length);
export const Brief = z.strictObject({
  title: Text, criteria: Criteria, due_at: Stamp.nullable(), due_zone: Text.nullable(), external_ref: Text.nullable(),
}).refine(brief => (brief.due_at === null) === (brief.due_zone === null));
export type Brief = z.infer<typeof Brief>;
export const Term = z.strictObject({
  slot: Slot, term_id: ID, term_code: ID, term_version: Positive, person_ref: ID, display_name: z.string().nullable(),
  mine: z.boolean(), started_at: Stamp.optional(),
});
export type Term = z.infer<typeof Term>;

const itemFields = {
  item_id: ID, item_code: ID, revision: Revision, state: State, title: Text, due_at: Stamp.nullable(),
  due_zone: Text.nullable(), roles: z.array(Slot), allowed_actions: Actions, frozen: z.boolean(),
  archived: z.boolean().optional(), normalization_pending: z.boolean().optional(),
  started_at: Stamp.optional(), updated_at: Stamp.optional(), closed_at: Stamp.nullable().optional(),
};
const detailFields = {
  terms: z.array(Term), brief: Brief, brief_ref: ID, mode: z.enum(["", "request", "self"]).nullable(),
  policy: z.union([Policy, z.literal("")]).nullable(), review_id: ID.nullable(), round_id: ID.nullable().optional(),
  extensions: Extra.optional(), child: Extra.nullable().optional(), next_version: Positive.optional(),
  review_mode: z.enum(["", "single", "unanimous"]).optional(), reviewer_count: Natural.max(5).optional(),
};
export const Item = z.strictObject({ ...itemFields, ...detailFields }).refine(item =>
  item.title === item.brief.title && !(item.review_id && item.round_id)
  && new Set(item.terms.map(t => t.slot)).size === item.terms.length
  && item.roles.every(slot => item.terms.some(term => term.slot === slot && term.mine)));
export type Item = z.infer<typeof Item>;
export const FrozenItem = z.strictObject({
  item_id: ID, item_code: ID, state: State, frozen: z.literal(true), allowed_actions: Actions,
  terms: z.array(Term).optional(), roles: z.array(Slot).optional(), revision: Revision.optional(),
});
export const ItemSummary = z.strictObject(itemFields);
export const ProofRow = z.strictObject({
  item_code: ID, state: State, body_removed: z.literal(true), proof_ref: ID, archived: z.boolean(),
});
export const ItemsPage = page(z.union([Item, ItemSummary, ProofRow, FrozenItem]));
export const CreationPage = page(z.strictObject({
  item_code: ID.nullable().optional(), item_id: ID.nullable().optional(), create_id: ID, created_at: Stamp, state: ID,
}));

const offerBase = { offer_id: ID, version: Positive, slot: Position, expires_at: Stamp, allowed_actions: Actions };
const check = { applicant_ref: ID, check_code: Text };
const effect = z.strictObject({
  slot: Position, replacing: z.boolean(), has_lead_after: z.boolean(), reviewers_ready_after: z.boolean(),
  can_submit_after: z.boolean(), prior_read_after: z.boolean(),
  closes_mine: z.array(z.strictObject({ offer_id: ID, slot: Position })), child: Extra.nullable().optional(),
});
export const Stage = z.enum([
  "issued", "applied", "verified", "accepted", "declined", "revoked", "expired", "superseded",
  "role_conflict", "account_lost", "item_closed", "mode_closed", "closed",
]);
const closedStage = Stage.exclude(["issued", "applied", "verified"]);
const confirmedOffer = z.strictObject({
  ...offerBase, stage: z.literal("verified"), brief_ref: ID, policy: Policy, brief: Brief, effects: effect,
  effects_ref: ID, child: Extra.nullable().optional(),
}).refine(o => o.slot === o.effects.slot);
export const Offer = z.union([
  z.strictObject({ ...offerBase, ...check, stage: z.literal("applied") }),
  confirmedOffer,
  z.strictObject({
    offer_id: ID, version: Positive.optional(), slot: Position.optional(), stage: closedStage,
    expires_at: Stamp.optional(), closed_at: Stamp.optional(), allowed_actions: Actions.optional(),
  }),
]);
export type Offer = z.infer<typeof Offer>;
export const OfferPage = page(z.union([Offer, z.strictObject(offerBase).extend({ stage: Stage })]));
export const StaffingOffer = z.strictObject({
  offer_id: ID, version: Positive, slot: Position, stage: Stage, expires_at: Stamp,
  closure_ref: ID.optional(), applicant_ref: ID.optional(), check_code: Text.optional(),
  handover: Text.nullable().optional(), incumbent: z.union([ID, Extra]).nullable().optional(),
  allowed_actions: Actions.optional(), reason_code: ID.optional(),
}).refine(o => o.stage === "applied" ? Boolean(o.applicant_ref && o.check_code) : !o.check_code);
export type StaffingOffer = z.infer<typeof StaffingOffer>;
export const Staffing = z.strictObject({
  item_id: ID, revision: Revision, owner_term: ID, terms: z.array(Term), slots: z.array(Position),
  offers: z.array(StaffingOffer), allowed_actions: Actions.optional(),
});

export const Blocker = z.strictObject({
  item_id: ID.optional(), revision: Revision.optional(), blocker_id: ID, owner_term: ID, lead_term: ID,
  version: Positive, state: z.enum(["open", "answered", "closed"]), mode: z.enum(["record", "ask_owner"]),
  kind: z.enum(["access", "material", "execution", "other"]), text: Text, answer: Text.nullable(),
  reason: ID.nullable().optional(), close_reason: ID.nullable().optional(), allowed_actions: Actions.optional(),
  created_at: Stamp.optional(), updated_at: Stamp.optional(),
});
export type Blocker = z.infer<typeof Blocker>;
export const Blockers = page(Blocker);
const reference = { review_id: ID.nullable().optional(), round_id: ID.nullable().optional() };
const lastChange = z.strictObject({
  ...reference, delivery_id: ID, version: Positive, criterion_ids: Actions.min(1), reason: Text,
}).refine(row => Boolean(row.review_id) !== Boolean(row.round_id));
export const Work = z.strictObject({
  item_id: ID, revision: Revision, lead_term: ID, brief_ref: ID, criteria: Criteria, roles_ready: z.boolean(),
  may_prepare: z.boolean(), missing: Actions, handover: Text.nullable(), blocker: Blocker.nullable(),
  last_change: lastChange.nullable(), allowed_actions: Actions, next_version: Positive.optional(),
  extensions: Extra.optional(), child: Extra.nullable().optional(),
}).refine(w => !w.last_change || w.last_change.criterion_ids.every(id => w.criteria.some(c => c.id === id)));
export type Work = z.infer<typeof Work>;
export const SourceFact = z.strictObject({ status: z.literal("success"), finished_at: Stamp });
export const Sources = page(SourceFact.extend({ source_ref: ID }));
export const Audience = z.array(z.strictObject({ slot: Slot, term_id: ID, person_ref: ID })).min(3).max(7)
  .refine(rows => rows.every((r, index) => r.slot === Slot.options[index])
    && new Set(rows.map(r => r.term_id)).size === rows.length
    && new Set(rows.slice(1).map(r => r.person_ref)).size === rows.length - 1);
export type Audience = z.infer<typeof Audience>;
export const Finding = z.strictObject({
  criterion_id: ID, result: z.enum(["met", "unmet", "unchecked"]), evidence: Text, evidence_ref: Text.nullable(),
});
const textFields = { summary: Text, findings: z.array(Finding).min(1).max(20) };
export const DeliveryDraft = z.strictObject({ ...textFields, source_ref: ID.nullable(), extensions: Extra });
export type DeliveryDraft = z.infer<typeof DeliveryDraft>;
const evidenceFile = z.strictObject({
  file_id: ID, version: Positive, criterion_id: ID, name: Text, media_type: z.enum(["text/plain", "image/png"]),
  size: Positive.max(10 * 1024 * 1024), sha256: z.string().regex(/^[a-f0-9]{64}$/), expires_at: Stamp, chunk_count: Positive.max(10),
  availability: z.enum(["available", "unknown", "expired", "missing", "revoked"]).optional(), attention: z.boolean().optional(),
});
const contribution = z.strictObject({
  criterion_ids: Actions.min(1), purpose: Text, segments: z.array(z.strictObject({ text: Text })).min(1), author_ref: ID,
});
const disclosureFields = {
  brief: Brief, policy: Policy, display: z.record(ID, z.string().nullable()).nullable(), ...textFields,
  source_fact: SourceFact.nullable(), files: z.array(evidenceFile).max(5), contributions: z.array(contribution).optional(),
};
export type Disclosure = z.infer<typeof Disclosure>;
function matchesCriteria(d: { brief: Brief; findings: z.infer<typeof Finding>[] }) {
  return d.findings.length === d.brief.criteria.length
    && d.findings.every((finding, index) => finding.criterion_id === d.brief.criteria[index].id);
}
function matchesAudience(display: Record<string, string | null> | null, audience: Audience) {
  return !display || Object.keys(display).every(key => audience.some(row => row.person_ref === key));
}
export const Disclosure = z.strictObject(disclosureFields).refine(matchesCriteria);
const closingOffer = z.strictObject({ closure_ref: ID, slot: Position, version: Positive });
export const Confirmation = z.strictObject({
  version: Positive, brief_ref: ID, manifest_ref: ID, display_revision: ID, audience: Audience,
  close_offers: z.array(closingOffer).refine(rows => rows.every((row,i) => !i || rows[i-1].slot < row.slot)
    && new Set(rows.map(row => row.closure_ref)).size === rows.length),
  close_blocker: z.strictObject({ id: ID, version: Positive, state: z.enum(["answered", "open"]) }).nullable(),
  dependencies_ref: ID,
});
export const PreviewRef = z.strictObject({ preview_id: ID, version: Positive, expires_at: Stamp });
export const Preview = PreviewRef.extend({
  confirmation: Confirmation, disclosure: z.strictObject({ ...disclosureFields, contributions: z.array(contribution) }).refine(matchesCriteria),
}).refine(p => p.version === p.confirmation.version && matchesAudience(p.disclosure.display, p.confirmation.audience));
export type Preview = z.infer<typeof Preview>;

const baseFields = { delivery_id: ID, version: Positive, brief_ref: ID, manifest_ref: ID, lead_term: ID };
const voteFields = { round_ref: ID, set_ref: ID, seat_term: ID.nullable() };
const decision = z.strictObject({
  outcome: z.enum(["accepted", "changes_requested"]), criterion_ids: Actions, reason: Text.nullable(),
  decision_id: ID.optional(), result_id: ID.optional(), decided_at: Stamp.optional(), actor_term: ID.optional(),
});
const reviewFields = {
  ...disclosureFields, item_id: ID, revision: Revision, status: Phase, my_term: ID.nullable(), audience: Audience, allowed_actions: Actions,
  decision: decision.nullable().optional(), void_reason: ID.nullable().optional(), closed_at: Stamp.nullable().optional(),
  child: Extra.nullable().optional(),
};
function validReview(q: Disclosure & {
  audience: Audience; base: { lead_term: string }; my_term:string | null; status:z.infer<typeof Phase>;
  decision?:z.infer<typeof decision> | null; void_reason?:string | null;
}) {
  if (!matchesCriteria(q) || !matchesAudience(q.display,q.audience) || q.audience[1].term_id !== q.base.lead_term
    || (q.my_term && !q.audience.some(t => t.term_id === q.my_term))) return false;
  if (q.status === "void") return Boolean(q.void_reason && !q.decision);
  if (q.void_reason) return false;
  if (q.status === "pending") return !q.decision;
  const conclusion = q.decision;
  if (!conclusion || conclusion.outcome !== q.status) return false;
  const ids = new Set(conclusion.criterion_ids);
  if (!ids.size || ids.size !== conclusion.criterion_ids.length || [...ids].some(id => !q.brief.criteria.some(c => c.id === id))) return false;
  if (q.status === "accepted") return !conclusion.reason && ids.size === q.brief.criteria.length && q.findings.every(f => f.result === "met");
  return Boolean(conclusion.reason) && q.findings.every(f => f.result === "met" || ids.has(f.criterion_id));
}
export const Review = z.strictObject({
  ...reviewFields, review_id: ID, base: z.strictObject({ ...baseFields, reviewer_term: ID }),
}).refine(q => validReview(q) && q.audience.length === 3 && q.base.reviewer_term === q.audience[2].term_id);
export type Review = z.infer<typeof Review>;
export const Round = z.strictObject({
  ...reviewFields, round_id: ID, base: z.strictObject({ ...baseFields, ...voteFields }),
  seat_version: Positive.nullable(), voted: z.boolean().optional(),
}).refine(q => validReview(q) && q.audience.length >= 4
  && (q.base.seat_term === null || q.audience.slice(2).some(t => t.term_id === q.base.seat_term)));
export type Round = z.infer<typeof Round>;
export const DeliveryRef = z.strictObject({
  ...reference, delivery_id: ID, item_id: ID.optional(), version: Positive, status: Phase,
  created_at: Stamp.optional(), submitted_at: Stamp.optional(), receipt_ref: ID.optional(),
});
export const Deliveries = page(DeliveryRef);
export const Activity = page(z.strictObject({
  kind: ID, created_at: Stamp, event_id: ID.optional(), delivery_id: ID.nullable().optional(), version: Positive.optional(),
}));
export const Proof = z.strictObject({
  item_code: ID, state: State, closed_at: Stamp,
  closure: z.enum(["accepted", "canceled", "abandoned", "owner_lost", "governance_closed"]),
  versions: z.array(z.strictObject({
    version: Positive, receipt_ref: ID, outcome: Phase.exclude(["pending"]), decision_ref: ID.nullable(),
    decided_at: Stamp.nullable(), void_reason: ID.nullable(), closed_at: Stamp,
  }).refine(v => v.outcome === "void" ? v.decision_ref === null && v.decided_at === null && Boolean(v.void_reason)
    : Boolean(v.decision_ref && v.decided_at) && v.void_reason === null)),
  next_cursor: Text.nullable(),
});
export const Inclusion = z.strictObject({ inclusion_id: ID, version: Positive, state: ID, expires_at: Stamp });


export const Target = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("item"), item_id: ID }),
  z.strictObject({ type: z.literal("offer"), offer_id: ID }),
  z.strictObject({ type: z.literal("review"), item_id: ID, review_id: ID }),
  z.strictObject({ type: z.literal("round"), item_id: ID, round_id: ID }),
  z.strictObject({ type: z.literal("blocker"), item_id: ID, blocker_id: ID }),
  z.strictObject({ type: z.literal("delivery"), item_id: ID, delivery_id: ID }),
]);
const action = z.strictObject({
  action_id: ID, kind: z.enum(["fill_seat", "verify_offer", "accept_offer", "prepare", "revise", "answer", "check_answer", "follow_up", "review", "vote"]),
  slot: Slot, subject_ref: Target, available_since: Stamp, hard_until: Stamp.nullable(), due_at: Stamp.nullable(),
  allowed_actions: Actions, snoozed_until: Stamp.nullable(), preference_version: Natural,
});
export type Action = z.infer<typeof action>;
const group = z.strictObject({
  group_ref: ID, item_id: ID.nullable(), item_code: ID.nullable(), offer_id: ID.nullable(), actions: z.array(action).min(1),
}).refine(g => g.actions.every(a => a.subject_ref.type === "offer"
  ? a.subject_ref.offer_id === g.offer_id && !g.item_id && !g.item_code
  : a.subject_ref.item_id === g.item_id && !g.offer_id && Boolean(g.item_code)));
const snapshot = { checked_at: Stamp, refresh_available: z.boolean() };
export const ActionPage = page(group).extend({
  ...snapshot, unresolved_groups: Natural, visible_groups: Natural, visible_actions: Natural,
  snoozed_groups: Natural, snoozed_actions: Natural,
});
export const Preference = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("snooze"), value: Stamp.nullable(), preference_version: Natural }),
  z.strictObject({ type: z.enum(["archive", "subscribe"]), value: z.boolean(), preference_version: Natural }),
]);
export const Notice = z.strictObject({
  notice_id: ID, notice_version: Positive, created_at: Stamp, read_at: Stamp.nullable(),
  kind: z.enum(["ordinary", "due_24h", "overdue", "draft_expiring", "inactive", "submitted", "changes_requested", "assigned", "accepted", "canceled"]),
});
export const NoticePage = page(Notice).extend({
  ...snapshot, notice_unread: Natural, snapshot_ref: ID, snapshot_version: Natural, page_ref: ID,
});

const role = z.enum(["caller", "manager"]);
export const RestrictedGrant = z.strictObject({
  id: ID, agent_id: ID, role, status: z.enum(["invited", "pending", "active", "revoked", "expired", "declined"]),
  version: Positive, expires_at: Stamp, created_at: Stamp, short_code: Text.optional(),
  applicant: z.strictObject({ id: ID, name: z.string(), email: z.string() }).optional(),
  stop_status: z.enum(["requested", "stopped", "unknown"]).optional(),
}).refine(g => g.status !== "pending" || Boolean(g.short_code));
export type RestrictedGrant = z.infer<typeof RestrictedGrant>;
export const SharedAgent = z.strictObject({
  id: ID, slug: ID, name: Text, description: z.string(), role, connection_mode: ID,
  grant_id: ID, grant_version: Positive, can_run: z.boolean(), connection_status: ID.optional(),
});
export type SharedAgent = z.infer<typeof SharedAgent>;
export const RunSummary = z.strictObject({
  status: ID, started_at: Stamp.nullable(), finished_at: Stamp.nullable().optional(),
  caller_id: ID, duration_ms: Natural.nullable().optional(), error_code: z.string().nullable().optional(),
});
export const AlertSummary = z.strictObject({
  alert_type: ID, recovered: z.boolean(), created_at: Stamp, recovered_at: Stamp.nullable().optional(), occurrence_count: Positive,
});
export const AgentPreview = z.strictObject({ agent_id: ID, name: Text, slug: ID, role, expires_at: Stamp });

