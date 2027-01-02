"use client";

import { createContext, useContext } from "react";
import { z } from "zod";
import { useNextPanel } from "@/components/collaboration/next/provider";
import { ID, Positive, type Review, type Round } from "@/lib/collaboration/contract";
import type { Command } from "@/lib/collaboration/client";
import { sameValue, type InclusionDetail } from "@/lib/collaboration/extensions/parts";
import type { Locale } from "@/lib/i18n";
import { checkMessages } from "@/messages/collaboration-checks";
import { Checks, Projection } from "./contract";
import { Utc } from "./schedule";
import { Deadline, itemPath, Notice, Stamp, useNow, useRecord, type Discovery } from "./shared";

export function ProofSummary({ locale, projection, frozen = false }: { locale: Locale; projection: Projection; frozen?: boolean }) {
  const t = checkMessages[locale];
  return <section className="cw-inset cw-stack">
    <div className="cw-row"><h3>{frozen ? t.attestation : t.currentProof}</h3><span className="cw-badge">{t.verified}</span></div>
    <dl>
      <dt>{t.policyVersion}</dt><dd className="cw-code">{projection.policy_ref} · {projection.policy_version}</dd>
      <dt>{t.executionReference}</dt><dd className="cw-code">{projection.execution_ref}</dd>
      <dt>{t.proofManifest}</dt><dd className="cw-code">{projection.manifest_ref}</dd>
      <dt>{t.checkouts}</dt><dd>{projection.checkouts.map((row, i) => <p key={i}>
        {row.alias} · {row.branch} · <span className="cw-code">{row.commit}</span>
      </p>)}</dd>
      <dt>{t.environment}</dt><dd>{projection.environment}</dd>
      <dt>{t.suites}</dt><dd>{projection.suites.join(" · ")}</dd>
      <dt>{t.disclosures}</dt><dd className="cw-code">{projection.disclosure_ref}</dd>
      <dt>{t.scopeGaps}</dt><dd>{projection.gaps.length ? projection.gaps.join(" · ") : t.none}</dd>
    </dl>
  </section>;
}

export function useItemChecks(panel: Discovery, snapshot: { item_id: string }) {
  return useRecord(panel, itemPath(snapshot.item_id) + "/checks", Checks, "directory", snapshot);
}

type Assessment = Review | Round;
export const ReviewAction = createContext<Record<string, unknown> | null>(null);

export function useProofDecision(q: Assessment, locale: Locale) {
  const panel = useNextPanel();
  const action = useContext(ReviewAction);
  const read = useItemChecks(panel, q);
  const t = checkMessages[locale];
  const data = read.data?.item_id === q.item_id && (!read.data.required || read.data.J === q.revision || q.status !== "pending")
    ? read.data : null;
  const requested = action?.required === true || Boolean(action?.proof_ref && action.base);
  const ordinary = !requested && (panel === null || (data?.protected === false && data.item_revision === q.revision));
  const matches = data?.attestations.filter(p => p.delivery_id === q.base.delivery_id && p.version === q.base.version) ?? [];
  const attestation = matches.length === 1 ? matches[0] : null;
  const proof = attestation && !attestation.corrected && !attestation.corrected_at && attestation.manifest_version === 2
    && attestation.manifest_ref === q.base.manifest_ref && attestation.projection && attestation.proof_ref ? attestation : null;
  const seat = data?.review;
  const round = "round_id" in q;
  const kind = round ? "required.vote" : "required.decide";
  const aligned = !requested || (action?.item_id === q.item_id && sameValue(action?.base, q.base) && action?.proof_ref === proof?.proof_ref
    && sameValue(action?.projection, proof?.projection) && sameValue(action?.findings, q.findings)
    && (round ? action?.round_id === q.round_id && action.V === seat?.V && action.voted === false
      : action?.review_id === q.review_id && action.J === q.revision));
  const ready = Boolean(aligned && data?.required && panel?.client.can(kind) && proof && seat && seat.item_id === q.item_id
    && sameValue(q.base, seat.base) && sameValue(q.findings, seat.findings)
    && proof.proof_ref === seat.proof_ref && sameValue(proof.projection, seat.projection)
    && (round ? seat.round_id === q.round_id && !seat.review_id && seat.V === "V" + q.seat_version && seat.voted === false && !q.voted
      : seat.review_id === q.review_id && !seat.round_id && seat.J === q.revision));
  const allows = (action: string) => Boolean(ordinary || (ready && seat?.allowed_actions.includes(action)));
  const submit = async (decision: Command, legacy: (command: Command) => Promise<unknown>) => {
    if (read.pending) return null;
    if (ordinary) return legacy(decision);
    if (!panel || !ready || !proof?.proof_ref || panel.busy || panel.client.signal.aborted) return null;
    return panel.run({ kind, target: decision.target, condition: decision.condition,
      input: { ...decision.input, proof_ref: proof.proof_ref } });
  };
  const summary = ordinary ? null : attestation?.corrected ? <p className="cw-alert" role="status">
    {t.corrected} {attestation.corrected_at && <Stamp locale={locale} value={attestation.corrected_at}/>}
  </p> : proof?.projection ? <ProofSummary locale={locale} projection={proof.projection} frozen/>
    : <Notice panel={panel} locale={locale} pending={read.pending} retry={false}/>;
  return { allows, submit, summary, busy: panel?.busy, pending: read.pending };
}

const Consent = z.object({
  required: z.boolean(), version: Positive, content_rev: Positive,
  proof_ref: ID.nullable(), projection: Projection.nullable(), submit_until: Utc.nullable(),
});

export function useConsentProof(entry: InclusionDetail, locale: Locale) {
  const panel = useNextPanel();
  const path = "/inclusions/" + encodeURIComponent(entry.inclusion_id) + "/requirements";
  const { data, pending } = useRecord(panel, path, Consent);
  const now = useNow();
  const current = data?.version === entry.version && data.content_rev === entry.disclosure?.content_rev ? data : null;
  const ordinary = panel === null || (current?.required === false && !current.proof_ref && !current.projection && !current.submit_until);
  const frozen = current?.required && current.proof_ref && current.projection && current.submit_until ? current : null;
  const live = (at: number) => Boolean(ordinary || (frozen?.submit_until && Date.parse(frozen.submit_until) > at));
  const summary = ordinary ? null : frozen?.projection && frozen.submit_until ? <>
    <ProofSummary locale={locale} projection={frozen.projection} frozen/>
    <Deadline locale={locale} value={frozen.submit_until} label={checkMessages[locale].deadline}/>
  </> : <Notice panel={panel} locale={locale} pending={pending}/>;
  return { allowed: live(now), pending, current: () => !pending && live(Date.now()), summary, key: JSON.stringify([ordinary, frozen]) };
}
