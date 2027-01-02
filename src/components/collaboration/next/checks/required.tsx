"use client";

import { createContext, useContext, useState } from "react";
import { z } from "zod";
import { Audience, Confirmation, DeliveryDraft, ID, Positive, Preview, Revision, type Item } from "@/lib/collaboration/contract";
import { CurrentAssembly, sameValue, type Assembly, type Parts } from "@/lib/collaboration/extensions/parts";
import { checkMessages } from "@/messages/collaboration-checks";
import { Projection, type Checks, type Proof } from "./contract";
import { ProofSummary } from "./proof";
import { Utc } from "./schedule";
import { Deadline, Stamp, useAction, useNow, type Panel } from "./shared";

const OriginalAssembly = CurrentAssembly.shape.assembly.unwrap();
const Selections = OriginalAssembly.shape.selections;
const Inclusions = OriginalAssembly.shape.inclusions;
const Envelope = z.strictObject({ target_version: Positive, draft: DeliveryDraft, selections: Selections });
export const AssemblyDetails = z.object({
  item_id: ID, draft_id: ID, A: z.string().regex(/^A[1-9]\d*$/), J: Revision, content_rev: Positive,
  state: OriginalAssembly.shape.state, assembly: Envelope, requested_parts: z.array(ID).max(10), inclusions: Inclusions,
  proof_ref: ID, projection: Projection.nullable(), audience: Audience, display: z.record(ID, z.string().nullable()).nullable(),
  permitted: z.boolean(), draft: DeliveryDraft.nullable(), expires_at: Utc, submit_until: Utc, request_by: Utc,
  applicable: z.boolean(),
}).refine(row => new Set(row.requested_parts).size === row.requested_parts.length
  && row.requested_parts.every(id => row.assembly.selections.some(part => part.part_id === id)));
type Details = z.infer<typeof AssemblyDetails>;
export type Requirement = {
  panel: Panel; checks: Checks; proof: Proof | null; saved: Details | null; pending: boolean;
};
export const RequiredContext = createContext<Requirement | null>(null);
export const useRequirement = () => useContext(RequiredContext);

export function sameProof(current: Projection, frozen: Projection, version: number) {
  return (!frozen.version_alias || frozen.version_alias === "v" + version)
    && (!current.version_alias || current.version_alias === "v" + version)
    && sameValue({ ...current, version_alias: null }, { ...frozen, version_alias: null });
}

export function activeProof(requirement: Requirement, now: number) {
  const { proof, panel } = requirement;
  return !panel.client.signal.aborted && proof?.applicable && Date.parse(proof.expires_at) > now
    && (!proof.observed_until || Date.parse(proof.observed_until) > now) ? proof : null;
}

export function boundProof(requirement: Requirement, now: number) {
  const { saved } = requirement;
  const proof = activeProof(requirement, now);
  return Boolean(proof && saved && saved.applicable && saved.proof_ref === proof.proof_ref && Date.parse(saved.expires_at) > now
    && Date.parse(saved.submit_until) > now && saved.projection && sameProof(proof.projection, saved.projection, saved.assembly.target_version));
}

export function loadedAssembly(requirement: Requirement, parts: Parts) {
  const { checks, saved } = requirement;
  const row = { item_id: checks.item_id, revision: checks.item_revision };
  if (!checks.draft_id) return { ...row, assembly: null };
  if (!saved || saved.item_id !== parts.item_id || saved.draft_id !== checks.draft_id || saved.J !== parts.revision) return null;
  const parsed = OriginalAssembly.safeParse({
    ...saved.assembly, draft_id: saved.draft_id, version: Number(saved.A.slice(1)), state: saved.state,
    expires_at: saved.expires_at, content_rev: saved.content_rev, inclusions: saved.inclusions,
    submission: saved.draft?.extensions.assembly ?? null,
  });
  return parsed.success ? { ...row, assembly: parsed.data } : null;
}

export function deliveryBody(requirement: Requirement, draft: DeliveryDraft, now: number) {
  const { checks, saved } = requirement;
  if (!activeProof(requirement, now)) return false;
  if (!checks.draft_id) return !Object.hasOwn(draft.extensions, "assembly");
  return Boolean(saved && boundProof(requirement, now) && saved.permitted && !saved.requested_parts.length
    && saved.state === "ready" && saved.draft && sameValue(saved.draft, draft));
}

export async function saveAssembly(scope: Requirement, parts: Parts, saved: Assembly | null, draft: z.infer<typeof Envelope>) {
  const { panel, checks } = scope;
  const proof = activeProof(scope, Date.now());
  if (scope.pending || !proof || checks.item_revision !== parts.revision || panel.busy || parts.item_id !== checks.item_id
    || checks.draft_id !== (saved?.draft_id ?? null) || (saved && scope.saved?.A !== "A" + saved.version)) return;
  const input = { draft: { target_version: draft.target_version, draft: draft.draft, selections: draft.selections }, proof_ref: proof.proof_ref };
  if (saved && scope.saved && panel.client.can("required.edit")) {
    await panel.run({ kind: "required.edit", target: { draft_id: saved.draft_id }, condition: scope.saved.A, input });
  } else if (!saved && panel.client.can("required.assembly")) {
    await panel.run({ kind: "required.assembly", target: { item_id: parts.item_id }, condition: parts.revision, input });
  }
}

export function RequiredConsent({ scope, parts }: { scope: Requirement; parts: Parts }) {
  const { panel, saved } = scope;
  const { locale } = panel;
  const t = checkMessages[locale];
  const now = useNow();
  const { busy, blocked, perform, failed } = useAction(panel);
  const [confirmed, setConfirmed] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  if (!saved) return null;
  const ids = saved.requested_parts;
  const key = JSON.stringify([saved.A, saved.J, saved.proof_ref, ids, saved.inclusions, saved.audience]);
  const allowed = boundProof(scope, now) && panel.client.can("required.consent")
    && ids.length > 0 && ids.every(id => parts.items.some(row => row.part_id === id && row.status === "accepted"
      && row.candidate?.status === "accepted")) && sent !== key;
  const request = () => perform(async () => {
    if (!allowed || confirmed !== key || !boundProof(scope, Date.now())) return;
    setConfirmed(null);
    const receipt = await panel.run({ kind: "required.consent", target: { draft_id: saved.draft_id }, condition: saved.A,
      input: { proof_ref: saved.proof_ref } });
    if (receipt) setSent(key);
  });
  return <div className="cw-stack">
    <Deadline locale={locale} label={t.deadline} value={saved.submit_until}/>
    <p>{t.latestRequest} · <Stamp value={saved.request_by} locale={locale}/></p>
    {allowed && <>
      <p>{t.pendingAuthor} · {ids.map(id => parts.items.find(row => row.part_id === id)?.requirement).join(" · ")}</p>
      <ul>{saved.audience.map(person => <li key={person.term_id}>{person.slot} · {saved.display?.[person.person_ref] ?? person.person_ref}</li>)}</ul>
      <label className="cw-check">
        <input type="checkbox" disabled={busy} checked={confirmed === key} onChange={event => setConfirmed(event.target.checked ? key : null)}/>
        {t.consentCheck}
      </label>
      <div><button type="button" className="cw-primary" disabled={blocked || confirmed !== key}
        onClick={() => void request()}>{t.consentRequest}</button></div>
    </>}
    {failed && <p role="alert" className="cw-alert">{t.unknown}</p>}
  </div>;
}

export function SavedProof({ scope }: { scope: Requirement }) {
  const { panel, saved } = scope;
  if (!saved) return null;
  const t = checkMessages[panel.locale];
  return <div className="cw-stack">
    <strong>{t.savedProof}</strong>
    {saved.projection && saved.applicable && <ProofSummary locale={panel.locale} projection={saved.projection} frozen/>}
    <p className="cw-alert">{t.reConsent}</p>
  </div>;
}

const ProofPreview = z.object({
  preview_id: ID, expires_at: Utc, version: Positive.optional(),
  confirmation: Confirmation.extend({ manifest_version: z.literal(2) }),
  disclosure: Preview.shape.disclosure.safeExtend({ proof_ref: ID, projection: Projection, submit_until: Utc }),
});
export type ProofPreview = z.infer<typeof ProofPreview> & { version: number };

export function parseRequiredPreview(value: unknown, scope: Requirement, item: Item, draft: DeliveryDraft): ProofPreview {
  const parsed = ProofPreview.parse(value);
  const { confirmation, disclosure } = parsed;
  const version = parsed.version ?? confirmation.version;
  const now = Date.now();
  const proof = activeProof(scope, now);
  if (!proof || !deliveryBody(scope, draft, now) || disclosure.proof_ref !== proof.proof_ref
    || Date.parse(parsed.expires_at) <= now || Date.parse(disclosure.submit_until) <= now
    || Date.parse(disclosure.submit_until) > Date.parse(proof.expires_at)
    || !sameProof(proof.projection, disclosure.projection, version) || version !== confirmation.version
    || disclosure.summary !== draft.summary || !sameValue(disclosure.findings, draft.findings)
    || disclosure.policy !== item.policy || !sameValue(disclosure.brief, item.brief)
    || confirmation.audience.length !== item.terms.length
    || confirmation.audience.some(row => !item.terms.some(term => term.slot === row.slot
      && term.term_id === row.term_id && term.person_ref === row.person_ref))
    || (scope.saved && !sameValue(confirmation.audience, scope.saved.audience))) throw new Error("wrong_proof");
  return { ...parsed, version };
}

export const DeliveryReceipt = z.object({ delivery_id: ID, version: Positive, receipt_ref: ID });
