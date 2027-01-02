import { z } from "zod";
import type { Command } from "@/lib/collaboration/client";
import {
  Actions, Audience, Criterion, DeliveryDraft, ID, Natural, Positive, Revision, Stamp, Text, page, type Brief,
} from "@/lib/collaboration/contract";
import { normalizeText, selectExcerpt } from "@/lib/collaboration/model";
import { orderedCriteria } from "./evidence";
import { FileRefs } from "./files";

export function normalized(value: string, limit = 1000) {
  try {
    return normalizeText(value, limit);
  } catch {
    return "";
  }
}

const note = Text.refine(value => Boolean(normalized(value)));
const distinct = (ids: string[]) => ids.length === new Set(ids).size;
const criterionIds = Actions.min(1).max(20).refine(distinct);
const requirement = { criterion_ids: criterionIds, requirement: note };
export const PartRequirements = z.array(z.strictObject(requirement)).max(10);
export type PartRequirement = z.infer<typeof PartRequirements>[number];

export function partRequirements(entries: unknown, criteria: Brief["criteria"]) {
  const parsed = PartRequirements.safeParse(entries);
  return parsed.success && parsed.data.every(row => orderedCriteria(row.criterion_ids, criteria));
}

const coordinates = {
  field: z.enum(["summary", "evidence"]), criterion_id: ID.nullable(), start: Natural, end: Positive,
};
const validRange = (range: z.infer<typeof RangeFields>) =>
  (range.field === "summary") === (range.criterion_id === null)
    && range.start < range.end && range.end <= (range.field === "summary" ? 4000 : 2000);
const RangeFields = z.strictObject(coordinates);
const Excerpt = RangeFields.refine(validRange);
export type Excerpt = z.infer<typeof Excerpt>;
const Segment = z.strictObject({ ...coordinates, text: Text }).refine(validRange)
  .refine(segment => Array.from(segment.text).length === segment.end - segment.start);
export type Segment = z.infer<typeof Segment>;
const sameField = (a: Excerpt, b: Excerpt) => a.field === b.field && a.criterion_id === b.criterion_id;
export function contains(range: Excerpt, choice: Excerpt) {
  return sameField(range, choice) && range.start <= choice.start && range.end >= choice.end;
}
export function coordinatesOf({ field, criterion_id, start, end }: Excerpt): Excerpt {
  return { field, criterion_id, start, end };
}

function inOrder(entries: Excerpt[]) {
  const seen = new Set<string | null>();
  return entries.every((entry, index) => {
    if (index > 0 && sameField(entries[index - 1], entry)) return entries[index - 1].end <= entry.start;
    if ((entry.field === "summary" && index > 0) || seen.has(entry.criterion_id)) return false;
    seen.add(entry.criterion_id);
    return true;
  });
}

const Candidate = z.strictObject({
  delivery_id: ID, version: Positive, status: z.enum(["pending", "accepted"]), ranges: z.array(Segment).refine(inOrder),
});
const Part = z.strictObject({
  ...requirement, part_id: ID, required: z.boolean(), generation: Positive,
  status: z.enum(["missing", "linked", "pending", "accepted"]), child_id: ID.nullable(), candidate: Candidate.nullable(),
}).refine(row => (row.status !== "missing" || (!row.child_id && !row.candidate))
  && (!row.candidate || (row.candidate.status === row.status && Boolean(row.child_id))));
export type Part = z.infer<typeof Part>;

const audienceFields = { display: z.record(ID, z.string().nullable()).nullable(), retention_days: z.literal(90) };
export type Names = Record<string, string | null> | null;
function matchingNames({ display, audience }: { display: Names; audience: Audience }) {
  return !display || Object.keys(display).every(key => audience.some(row => row.person_ref === key));
}

export const Child = z.strictObject({
  state: z.enum(["linked", "detached", "standalone"]), generation: Positive, link_revision: Positive,
  purpose: note.nullable(), purpose_ref: ID.nullable(), link_ref: ID, confirmed: z.boolean(),
  audience: z.array(Audience.element).min(1).max(3), ...audienceFields,
}).refine(matchingNames).refine(child => {
  const owner = child.audience[0];
  return owner?.slot === "O" && distinct(child.audience.map(t => t.slot)) && distinct(child.audience.map(t => t.term_id))
    && child.audience.every(t => t.slot === "O" || (t.slot === "L" && t.person_ref !== owner.person_ref)
      || (t.slot === "R1" && t.person_ref === owner.person_ref));
});
export type Child = z.infer<typeof Child>;
export const Parts = z.strictObject({
  item_id: ID, revision: Revision, lead_term: ID.nullable(), next_version: Positive,
  items: z.array(Part).max(10), child: Child.nullable(),
}).refine(row => (!row.child || !row.items.length) && distinct(row.items.map(p => p.part_id))
  && distinct(row.items.flatMap(p => p.child_id ? [p.child_id] : [])));
export type Parts = z.infer<typeof Parts>;

const Inclusion = z.strictObject({
  inclusion_id: ID, version: Positive,
  state: z.enum(["proposed", "agreed", "consumed", "declined", "revoked", "expired", "invalidated"]), expires_at: Stamp,
});
export const Inclusions = page(Inclusion).refine(p => distinct(p.items.map(row => row.inclusion_id)));
export const InclusionDetail = Inclusion.extend({
  disclosure: z.strictObject({
    draft_id: ID, content_rev: Positive, target_version: Positive, parent_code: ID,
    criteria: z.array(Criterion).min(1).max(20).refine(rows => distinct(rows.map(r => r.id))),
    purpose: note, coordinator: Text, segments: z.array(Segment).min(1).refine(inOrder),
    audience: Audience, ...audienceFields, content_ref: ID, disclosure_ref: ID,
  }).refine(matchingNames).nullable(),
}).refine(row => (row.state === "proposed" || row.state === "agreed") === Boolean(row.disclosure));
export type InclusionDetail = z.infer<typeof InclusionDetail>;

const Selection = z.strictObject({
  part_id: ID, generation: Positive, delivery_id: ID, purpose: note, ranges: z.array(Excerpt).min(1).refine(inOrder),
});
const selections = z.array(Selection).min(1).max(10).refine(rows =>
  distinct(rows.map(row => row.part_id)) && distinct(rows.map(row => row.delivery_id)));
export type Selection = z.infer<typeof Selection>;
const Submission = z.strictObject({
  draft_id: ID, content_rev: Positive, target_version: Positive,
  inclusion_refs: z.array(z.strictObject({ id: ID, version: Positive })).min(1).max(10), dependencies_ref: ID,
});
const Assembly = z.strictObject({
  draft_id: ID, version: Positive, content_rev: Positive, target_version: Positive,
  state: z.enum(["editing", "collecting", "ready"]), expires_at: Stamp, draft: DeliveryDraft, selections,
  inclusions: z.array(Inclusion.extend({ part_id: ID })).max(10), submission: Submission.nullable(),
}).refine(row => !Object.hasOwn(row.draft.extensions, "assembly")
  && (!Object.hasOwn(row.draft.extensions, "files") || FileRefs.safeParse(row.draft.extensions.files).success)
  && distinct(row.inclusions.map(i => i.inclusion_id)) && distinct(row.inclusions.map(i => i.part_id))
  && row.inclusions.every(i => row.selections.some(s => s.part_id === i.part_id)));
export type Assembly = z.infer<typeof Assembly>;
export const CurrentAssembly = z.strictObject({ item_id: ID, revision: Revision, assembly: Assembly.nullable() });

const Comment = z.strictObject({
  comment_id: ID, criterion_id: ID, reply_to: ID.nullable(), author_term: ID, text: note, mentions: Actions.max(7).refine(distinct),
  created_at: Stamp, version: Positive, resolved: z.boolean(), can_resolve: z.boolean(),
}).refine(row => row.reply_to !== row.comment_id);
export type Comment = z.infer<typeof Comment>;
export const Comments = page(Comment).refine(p => distinct(p.items.map(row => row.comment_id)));

export function authorRange(source: string, field: Pick<Excerpt, "field" | "criterion_id">, start: number, end: number): Segment {
  const text = normalizeText(source, field.field === "summary" ? 4000 : 2000);
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > text.length || start >= end) {
    throw new Error("invalid_range");
  }
  const before = text.slice(0, start);
  const through = text.slice(0, end);
  if (/[\ud800-\udfff]/u.test(before) || /[\ud800-\udfff]/u.test(through)) throw new Error("invalid_range");
  return Segment.parse({
    field: field.field, criterion_id: field.criterion_id,
    ...selectExcerpt(text, Array.from(before).length, Array.from(through).length),
  });
}

export function childPatch(child: Child, draft: DeliveryDraft, chosen: Segment[], sole: boolean, disclose: boolean) {
  if (!child.confirmed || child.state === "detached") return null;
  if (chosen.length && (child.state !== "linked" || !sole || !disclose || !inOrder(chosen))) return null;
  const fields = [
    { id: null, value: draft.summary },
    ...draft.findings.map(finding => ({ id: finding.criterion_id, value: finding.evidence })),
  ];
  let last = 0;
  try {
    for (const row of chosen) {
      const index = fields.findIndex(field => field.id === row.criterion_id);
      if (index < last || !Segment.safeParse(row).success
        || selectExcerpt(fields[index].value, row.start, row.end).text !== row.text) return null;
      last = index;
    }
  } catch {
    return null;
  }
  return { assembly: {
    link_ref: child.link_ref, ranges: chosen.map(coordinatesOf), sole_author: chosen.length > 0, can_disclose: chosen.length > 0,
  } };
}

export function selectionText(row: Part, range: Excerpt) {
  const source = row.candidate?.ranges.find(segment => contains(segment, range));
  if (!source) return null;
  try {
    return selectExcerpt(source.text, range.start - source.start, range.end - source.start).text;
  } catch {
    return null;
  }
}

function validChoice(row: Part, choice: Selection) {
  const candidate = row.candidate;
  if (row.generation !== choice.generation || candidate?.delivery_id !== choice.delivery_id) return false;
  let last = 0;
  for (const range of choice.ranges) {
    const index = candidate.ranges.findIndex(segment => contains(segment, range));
    if (index < last || !selectionText(row, range)?.trim()) return false;
    last = index;
  }
  return true;
}

function cleanDraft(draft: DeliveryDraft) {
  const extensions = { ...draft.extensions };
  delete extensions.assembly;
  if (Object.hasOwn(extensions, "files") && !FileRefs.safeParse(extensions.files).success) return null;
  const findings = draft.findings.map(f => ({
    ...f, evidence: normalized(f.evidence, 2000), evidence_ref: f.evidence_ref === null ? null : normalized(f.evidence_ref, 128),
  }));
  const parsed = DeliveryDraft.safeParse({ ...draft, extensions, findings, summary: normalized(draft.summary, 4000) });
  return parsed.success && distinct(findings.map(f => f.criterion_id)) ? parsed.data : null;
}

export function assemblyInput(parts: Parts, draft: DeliveryDraft, choices: Selection[]) {
  if (!parts.lead_term || parts.child || !selections.safeParse(choices).success
    || parts.items.some(p => p.required && !choices.some(c => c.part_id === p.part_id))
    || !choices.every(c => parts.items.some(p => p.part_id === c.part_id && validChoice(p, c)))) return null;
  const clean = cleanDraft(draft);
  if (!clean) return null;
  const input = {
    lead_term: parts.lead_term, target_version: parts.next_version, draft: clean,
    selections: choices.map(row => ({ ...row, purpose: normalized(row.purpose) })),
  };
  return new TextEncoder().encode(JSON.stringify(input)).length <= 240 * 1024 ? input : null;
}

export function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object"
    || Array.isArray(left) !== Array.isArray(right)) return false;
  const entries = Object.entries(left);
  return entries.length === Object.keys(right).length && entries.every(([key, value]) => Object.hasOwn(right, key)
    && sameValue(value, (right as Record<string, unknown>)[key]));
}

export function sameContent(saved: Assembly, input: ReturnType<typeof assemblyInput>) {
  return Boolean(input && saved.target_version === input.target_version
    && sameValue(saved.draft, input.draft) && sameValue(saved.selections, input.selections));
}

export function boundSubmission(saved: Assembly | null, parts: Parts, draft: DeliveryDraft, choices: Selection[], now: number) {
  if (!saved) return !choices.length && !parts.items.some(p => p.required) ? {} : null;
  const { submission, inclusions } = saved;
  if (!submission || saved.state !== "ready" || Date.parse(saved.expires_at) <= now || !Assembly.safeParse(saved).success
    || submission.draft_id !== saved.draft_id || submission.content_rev !== saved.content_rev
    || submission.target_version !== saved.target_version || inclusions.length !== choices.length
    || submission.inclusion_refs.length !== choices.length || !distinct(submission.inclusion_refs.map(r => r.id))
    || !sameContent(saved, assemblyInput(parts, draft, choices))) return null;
  for (const [index, choice] of choices.entries()) {
    const ref = submission.inclusion_refs[index];
    const grant = inclusions.find(row => row.part_id === choice.part_id);
    const seat = parts.items.find(row => row.part_id === choice.part_id);
    if (seat?.status !== "accepted" || seat.candidate?.status !== "accepted" || grant?.state !== "agreed"
      || Date.parse(grant.expires_at) <= now || ref.id !== grant.inclusion_id || ref.version !== grant.version) {
      return null;
    }
  }
  return { assembly: submission };
}

export function inclusionCommand(row: InclusionDetail, verb: "agree" | "decline" | "revoke", mute: boolean, now: number): Command {
  const { disclosure } = row;
  if (!disclosure || Date.parse(row.expires_at) <= now || row.state !== (verb === "revoke" ? "agreed" : "proposed")) {
    throw new Error("unavailable");
  }
  const { draft_id, content_rev, disclosure_ref } = disclosure;
  return {
    kind: "inclusion." + verb, condition: "K" + row.version, target: { inclusion_id: row.inclusion_id },
    input: { draft_id, content_rev, disclosure_ref, ...(mute && verb !== "agree" ? { mute: true } : {}) },
  };
}
