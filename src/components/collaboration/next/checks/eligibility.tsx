"use client";

import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { z } from "zod";
import { ID, Natural, Positive, Text, type Offer } from "@/lib/collaboration/contract";
import { itemPath } from "@/lib/collaboration/model";
import type { Locale } from "@/lib/i18n";
import { collaborationMessages } from "@/messages/collaboration";
import { checkMessages } from "@/messages/collaboration-checks";
import { useNextPanel } from "@/components/collaboration/next/provider";
import { ConnectionPicker, useConnections } from "./connections";
import { Deadline, DuringRead, Notice, useAction, useNow, useRecord, type Panel } from "./shared";
import { Utc } from "./schedule";

const Requirements = z.object({
  F: z.string().regex(/^F[1-9]\d*$/), required: z.boolean(), requirements: z.object({
    target_count: Positive.max(8), checks: z.array(z.strictObject({ app: Positive, name: Text })).min(1).max(32), reviews: Natural.max(10),
    suites: z.array(Text).min(1).max(100).refine(list => new Set(list).size === list.length),
    environment: Text, attempt_limit: z.literal(3), proof_seconds: z.literal(86400),
  }).nullable(),
});
const Eligibility = z.object({ eligibility_ref: ID, expires_at: Utc });
type Verified = Extract<Offer, { stage: "verified" }>;
type Scope = { offer: Verified } | { group: string; version: string };
const Accepted = z.object({ item_id: ID, term_id: ID });
const Bound = z.object({ revision: Positive });

export function EligibilityForm({ panel, scope }: { panel: Panel; scope: Scope }) {
  const { locale, client } = panel;
  const t = checkMessages[locale];
  const [selection, setSelection] = useState("");
  const directory = useConnections(panel, "execute", selection);
  const { current } = directory;
  const candidate = "offer" in scope;
  const target: Record<string, string> = candidate ? { offer_id: scope.offer.offer_id } : { group_id: scope.group };
  const condition = candidate ? "F" + scope.offer.version : scope.version;
  const precheck = candidate ? "required.eligibility" : "required.recheck";
  const kind = candidate ? "required.take" : "required.bind";
  const [checked, setChecked] = useState(false);
  const [done, setDone] = useState(false);
  const [result, setResult] = useState<{ id: string; expires: string; binding: string } | null>(null);
  const { busy, blocked, failed, perform } = useAction(panel);
  const now = useNow();
  const router = useRouter();
  const binding = JSON.stringify([scope, current]);
  const valid = current && result && result.binding === binding && Date.parse(result.expires) > now;
  const active = () => current && !directory.pending && Date.parse(current.expires_at) > Date.now()
    && (!candidate || Date.parse(scope.offer.expires_at) > Date.now());
  if (!client.can(precheck) || !client.can(kind)) return <p role="status">{t.noAccess}</p>;
  if (done) return <p role="status">{candidate ? t.takeHelp : t.bound}</p>;
  const check = () => perform(async () => {
    if (!active() || !current) return;
    setChecked(false);
    setResult(null);
    const receipt = await panel.run({ kind: precheck, target, condition, input: { connection_ref: current.connection_ref } });
    if (!receipt || client.signal.aborted) return;
    const eligibility = Eligibility.parse(receipt);
    if (Date.parse(eligibility.expires_at) <= Date.now()) throw new Error("expired");
    setResult({ id: eligibility.eligibility_ref, expires: eligibility.expires_at, binding });
  });
  const submit = () => perform(async () => {
    if (!active() || !current || !valid || !result || Date.parse(result.expires) <= Date.now() || (candidate && !checked)) return;
    setResult(null);
    setChecked(false);
    const input = candidate ? {
      eligibility_ref: result.id, acceptance: { slot: "L", brief_ref: scope.offer.brief_ref, effects_ref: scope.offer.effects_ref },
    } : { eligibility_ref: result.id, connection_ref: current.connection_ref };
    const receipt = await panel.run({ kind, target, condition, input });
    if (!receipt || client.signal.aborted) return;
    if (candidate) router.push(itemPath(Accepted.parse(receipt).item_id));
    else Bound.parse(receipt);
    setDone(true);
  });
  return <fieldset className="cw-stack" disabled={busy}>
    <ConnectionPicker panel={panel} source={directory} onSelect={id => {
      setSelection(id);
      setChecked(false);
      setResult(null);
    }}/>
    {valid && result ? <>
      <Deadline locale={locale} value={result.expires}/>
      {candidate && <label className="cw-check">
        <input type="checkbox" checked={checked} onChange={event => setChecked(event.target.checked)}/>
        {collaborationMessages[locale].offerHelp}
      </label>}
      <div><button type="button" className="cw-primary" disabled={blocked || directory.pending || (candidate && !checked)}
        onClick={() => void submit()}>{candidate ? t.underTerms : t.bind}</button></div>
    </> : <div><button type="button" className="cw-primary" disabled={blocked || !current || directory.pending}
      onClick={() => void check()}>{candidate ? t.offerCheck : t.executeCheck}</button></div>}
    {failed && <p role="alert" className="cw-alert">{t.unknown}</p>}
  </fieldset>;
}

export function CandidateGate({ offer, locale, children }: { offer: Verified; locale: Locale; children: ReactNode }) {
  const panel = useNextPanel();
  const lead = offer.slot === "L";
  const path = lead ? "/offers/" + encodeURIComponent(offer.offer_id) + "/requirements" : null;
  const { data, pending } = useRecord(panel, path, Requirements);
  if (offer.effects.slot !== offer.slot) return <Notice panel={panel} locale={locale}/>;
  if (!lead || panel === null) return children;
  if (!panel || !data || data.F !== "F" + offer.version || data.required !== Boolean(data.requirements)) {
    return <Notice panel={panel} locale={locale} pending={pending}/>;
  }
  const t = checkMessages[locale];
  const terms = data.requirements;
  return <DuringRead pending={pending}>
    {terms ? <section className="cw-stack cw-inset">
      <h3>{t.required}</h3>
      <p>{t.targets} · {terms.target_count}</p>
      {terms.checks.map((check, i) => <p key={i}>{check.app} · {check.name}</p>)}
      <p>{t.reviews} · {terms.reviews}</p>
      <p>{terms.environment}</p>
      <p>{terms.suites.join(" · ")}</p>
      <p>{t.budgetHelp}</p>
      <p>{t.takeHelp}</p>
      <EligibilityForm panel={panel} scope={{ offer }} key={JSON.stringify(data)}/>
    </section> : children}
  </DuringRead>;
}
