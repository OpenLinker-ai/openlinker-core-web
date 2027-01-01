"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { z } from "zod";

import { useRead, useWork } from "@/components/collaboration/context";
import { ProofSummary, useProofDecision } from "@/components/collaboration/next/checks/proof";
import {
  deliveryBody, DeliveryReceipt, parseRequiredPreview, sameProof, useRequirement, type ProofPreview,
} from "@/components/collaboration/next/checks/required";
import { Deadline, useNow, useRechecking } from "@/components/collaboration/next/checks/shared";
import { AnnotationEntry } from "@/components/collaboration/next/sharing/entry";
import { ChildDisclosure, ExtensionDraft, ExtensionEvidence } from "@/components/collaboration/extensions/index";
import { Badge, Confirm, Pagination, ResultState, Time, query, useExpiredAt, usePatch } from "@/components/collaboration/ui";
import {
  Deliveries, Preview, Review, Round, Sources,
  type Audience, type DeliveryDraft, type Disclosure, type Item, type Work,
} from "@/lib/collaboration/contract";
import { validEvidence } from "@/lib/collaboration/extensions/index";
import { sameValue } from "@/lib/collaboration/extensions/parts";
import { decisionFor, itemPath, normalizeText } from "@/lib/collaboration/model";
import { stateName } from "@/messages/collaboration";
import { checkMessages } from "@/messages/collaboration-checks";

type Assessment = Review | Round;

function Recipients({ audience, display }: { audience: Audience; display: Disclosure["display"] }) {
  const { copy, locale } = useWork();
  return <div className="cw-stack">
    <h3>{copy.sentTo}</h3>
    <div className="cw-row">{audience.map(person => <span className="cw-inset" key={person.term_id}>
      <span className="block cw-muted">{stateName(person.slot,locale)}</span>
      <strong>{display?.[person.person_ref] ?? copy.deleted}</strong>
      <span className="block cw-code">{person.person_ref}</span>
    </span>)}</div>
  </div>;
}

function Material({ disclosure: d, audience, itemId, deliveryId, item, comparison, onAvailabilityChange }: {
  onAvailabilityChange?: (value:boolean) => void;
  disclosure: Disclosure; audience: Audience; itemId: string; deliveryId?: string; item?: Item; comparison?: Assessment;
}) {
  const { copy, locale } = useWork();
  const peer = comparison ? stateName(comparison.status,locale) + " · V" + comparison.base.version : "";
  const labels = checkMessages[locale];
  const removed = comparison?.brief.criteria.filter(row => !d.brief.criteria.some(criterion => criterion.id === row.id));
  return <div className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h2>{d.brief.title}</h2>
      <span className="cw-badge">{d.policy === "independent" ? copy.independentLabel : copy.assignable}</span>
    </div>
    <Recipients audience={audience} display={d.display} />
    {d.brief.due_at && <p className="cw-muted">{copy.due} <Time stamp={d.brief.due_at} zone={d.brief.due_zone} locale={locale} /></p>}
    {d.brief.external_ref && <p className="cw-code">{copy.external} · {d.brief.external_ref}</p>}
    <h3>{copy.summary}</h3>
    <p className="cw-plain">{d.summary}</p>
    {comparison && comparison.summary !== d.summary && <p className="cw-inset cw-plain"><strong>{peer}</strong><br/>{comparison.summary}</p>}
    {comparison?.decision?.reason && <section className="cw-receipt cw-stack">
      <h3>{peer} · {comparison.decision.criterion_ids.join(" · ")}</h3>
      <p className="cw-plain">{comparison.decision.reason}</p>
    </section>}
    {d.source_fact && <div className="cw-inset">
      {copy.successAt} · <Time stamp={d.source_fact.finished_at} locale={locale} />
    </div>}
    <div>
      {d.findings.map((f,i) => {
        const before = comparison?.findings.find(previous => previous.criterion_id === f.criterion_id);
        const priorCriterion = comparison?.brief.criteria.find(criterion => criterion.id === f.criterion_id);
        const differentText = priorCriterion && priorCriterion.text !== d.brief.criteria[i].text;
        const changed = Boolean(before && (differentText || !sameValue(before, f)));
        return <section className="cw-strip cw-stack" key={f.criterion_id}>
          <div className="cw-row">
            <span className="cw-code">{f.criterion_id}</span>
            <h3 className="cw-plain cw-grow">{d.brief.criteria[i].text}</h3>
            <Badge state={f.result} />
            {before && <span className="cw-muted">{changed ? copy.changed : copy.unchanged}</span>}
            {comparison && !before && <span className="cw-muted">{labels.added}</span>}
          </div>
          <p className="cw-plain">{f.evidence}</p>
          {f.evidence_ref && <p className="cw-code">{copy.evidenceRef} · {f.evidence_ref}</p>}
          {changed && before && <div className="cw-inset cw-stack">
            <div className="cw-row"><strong>{peer}</strong><Badge state={before.result} /></div>
            {differentText && <strong className="cw-plain">{priorCriterion.text}</strong>}
            <p className="cw-plain">{before.evidence}</p>
            {before.evidence_ref && <p className="cw-code">{before.evidence_ref}</p>}
          </div>}
        </section>;
      })}
    </div>
    {removed && removed.length > 0 && <section className="cw-inset cw-stack">
      <h3>{labels.removedCriteria}</h3>
      {removed.map(row => <p key={row.id} className="cw-plain">{row.id} · {row.text}</p>)}
    </section>}
    {comparison && comparison.files.length > 0 && !sameValue(d.files, comparison.files) && <section className="cw-inset cw-stack">
      <h3>{labels.earlierFiles} · {copy.versionPrefix}{comparison.base.version}</h3>
      {comparison.files.map(file => <p key={file.file_id} className="cw-plain">{file.criterion_id} · {file.name} · {copy.versionPrefix}{file.version}</p>)}
    </section>}
    {comparison?.contributions?.length && !sameValue(d.contributions, comparison.contributions) ? <section className="cw-inset cw-stack">
      <h3>{labels.earlierSections} · {copy.versionPrefix}{comparison.base.version}</h3>
      {comparison.contributions.map((row, i) => <div key={i}>
        <strong>{row.criterion_ids.join(" · ")} · {row.purpose}</strong>
        {row.segments.map((segment, index) => <blockquote key={index} className="cw-plain">{segment.text}</blockquote>)}
      </div>)}
    </section> : null}
    <ExtensionEvidence {...{ onAvailabilityChange }} itemId={itemId} disclosure={d} deliveryId={deliveryId} item={item} audience={audience} />
  </div>;
}

function ProofPicker({ value, select }: { value: string | null; select: (value: string | null) => void }) {
  const { copy, locale } = useWork();
  const [cursor, setCursor] = useState("");
  const result = useRead(query("/eligible-runs",{cursor}),Sources);
  return <div className="cw-inset cw-stack">
    <label className="cw-field">{copy.source}
      <select value={value ?? ""} onChange={e => select(e.currentTarget.value || null)}>
        <option value="">{copy.noSource}</option>
        {result.data?.items.map(row => <option value={row.source_ref} key={row.source_ref}>
          {copy.successAt} · {new Date(row.finished_at).toLocaleString(locale === "zh" ? "zh-CN" : "en-GB")}
        </option>)}
      </select>
    </label>
    <p className="cw-muted">{result.error ? copy.sourceUnavailable : copy.sourceHelp}</p>
    {result.error && <button type="button" className="cw-button" onClick={result.reload}>{copy.refresh}</button>}
    {(cursor || result.data?.next_cursor) && <Pagination page={result.data} cursor={cursor} onChange={v => { select(null); setCursor(v); }} reload={result.reload} />}
  </div>;
}

function cleanDraft(draft: DeliveryDraft) {
  return {
    ...draft, summary: normalizeText(draft.summary,4000),
    findings: draft.findings.map(row => ({
      ...row, evidence: normalizeText(row.evidence,2000), evidence_ref: row.evidence_ref ? normalizeText(row.evidence_ref,128) : null,
    })),
  };
}

function emptyDraft(work: Work): DeliveryDraft {
  return {
    summary: "", source_ref: null, extensions: {},
    findings: work.criteria.map(row => ({ criterion_id: row.id, result: "unchecked", evidence: "", evidence_ref: null })),
  };
}

export function DeliveryEditor({ item, work }: { item: Item; work: Work }) {
  const { locale, copy, run, busy: originalBusy, available, caps, delivery } = useWork();
  const scope = useRequirement();
  const now = useNow();
  const busy = originalBusy || Boolean(scope?.panel.busy);
  const rechecking = useRechecking();
  const [form, setForm] = useState(() => {
    const input = !scope ? delivery?.read(item, work) : undefined;
    return { draft: { ...emptyDraft(work), ...input }, manual: true,
      notice: input ? copy.deliveryRestored : input === null ? copy.deliveryDiscarded : "" };
  });
  const { draft } = form;
  useEffect(() => {
    if (scope) delivery?.clear();
  }, [delivery, scope]);
  const [invalid, setInvalid] = useState(false);
  const [preview, setPreview] = useState<{ result: Preview | ProofPreview; draft: DeliveryDraft; revision: string; linkRef: string | null } | null>(null);
  const { patch, valid, onChange } = usePatch();
  const assembled = useMemo(() => ({ ...draft, extensions: patch }),[draft,patch]);
  const onLoad = useCallback((value: DeliveryDraft) => {
    delivery?.clear();
    setPreview(null);
    setForm({ draft: value, manual: false, notice: "" });
  },[delivery]);
  const type = (next: DeliveryDraft) => {
    if (!scope && form.manual) delivery?.remember(item, work, next);
    setForm({ ...form, draft: next, notice: "" });
  };
  const setFinding = (index: number, change: Partial<DeliveryDraft["findings"][number]>) => {
    type({ ...draft, findings: draft.findings.map((f,i) => i === index ? { ...f, ...change } : f) });
  };
  const linkRef = typeof work.child?.link_ref === "string" ? work.child.link_ref : null;
  const purposeConfirmed = (!item.child && !work.child) || (linkRef !== null && linkRef === item.child?.link_ref
    && item.child.confirmed === true && work.child?.confirmed === true);
  const protectedReady = (body: DeliveryDraft, at: number) => !scope || (scope.panel.client.can("required.preview")
    && scope.panel.client.can("required.submit") && (!scope.checks.draft_id || caps.mode === "on") && deliveryBody(scope,body,at));
  const canPreview = purposeConfirmed && work.roles_ready && work.allowed_actions.some(a => a === "preview" || a === "delivery.preview")
    && item.revision === work.revision && (item.review_mode !== "unanimous" || available("consensus",true) || available("rounds",true));

  const prepare = async () => {
    if (!valid || !canPreview || busy || rechecking) return;
    setInvalid(false);
    try {
      const ready = cleanDraft(assembled);
      if (!protectedReady(ready,Date.now())) return;
      const response = scope ? await scope.panel.run({ kind:"required.preview", target:{ item_id:item.item_id }, condition:work.revision,
        input:{ draft:ready, proof_ref:scope.proof?.proof_ref } }) : await run({ kind:"delivery.preview", target:{ item_id:item.item_id }, condition:work.revision,
        input:{ lead_term:work.lead_term, draft:ready } });
      if (!response) return;
      const result = scope ? parseRequiredPreview(response,scope,item,ready) : Preview.parse(response);
      if (result.confirmation.brief_ref !== work.brief_ref || result.confirmation.audience[1].term_id !== work.lead_term
        || (work.next_version && work.next_version !== result.version) || !validEvidence(result.disclosure,ready.extensions)
        || result.disclosure.brief.criteria.some((criterion,i) => criterion.id !== work.criteria[i]?.id || criterion.text !== work.criteria[i]?.text)) {
        throw new Error("wrong_target");
      }
      setPreview({ result, revision:work.revision, draft:ready, linkRef });
    } catch {
      setInvalid(true);
    }
  };

  const confirmed = preview && valid && canPreview && preview.revision === work.revision && preview.linkRef === linkRef
    && (!scope || ("proof_ref" in preview.result.disclosure && preview.result.disclosure.proof_ref === scope.proof?.proof_ref
      && protectedReady(preview.draft,now) && sameProof(scope.proof.projection,preview.result.disclosure.projection,preview.result.version)
      && sameValue(assembled.extensions,preview.draft.extensions)));
  return <>
    {confirmed && <Submission key={preview.result.preview_id} item={item} work={work} preview={preview.result}
      draft={preview.draft} edit={() => setPreview(null)}/>}
    <section className="cw-panel cw-stack" hidden={Boolean(confirmed)}>
    <div className="cw-row cw-between">
      <h2>{copy.delivery}{work.next_version ? " · V" + work.next_version : ""}</h2>
      {!work.roles_ready && <span className="cw-alert">{copy.noReviewer}</span>}
    </div>
    <p className="cw-muted">{copy.private}</p>
    {form.notice && <p role="status" className="cw-alert">{form.notice}</p>}
    {work.missing.length > 0 && <p className="cw-muted">{copy.missing} · {work.missing.map(name => stateName(name,locale)).join(" · ")}</p>}
    {work.last_change && <div className="cw-alert">
      <strong>{copy.lastChange} · {copy.versionPrefix}{work.last_change.version} · {work.last_change.criterion_ids.join(", ")}</strong>
      <p className="cw-plain">{work.last_change.reason}</p>
    </div>}
    <fieldset disabled={busy}>
      <label className="cw-field">{copy.summary}
        <textarea name="summary" autoComplete="off" required value={draft.summary} onChange={e => type({ ...draft, summary:e.target.value })}/>
      </label>
      {work.criteria.map((criterion,index) => {
        const finding = draft.findings[index];
        return <div key={criterion.id} className="cw-strip cw-stack">
          <div className="cw-row">
            <span className="cw-code">{criterion.id}</span>
            <h3 className="cw-plain cw-grow">{criterion.text}</h3>
          </div>
          <div className="cw-grid">
            <label className="cw-field">{copy.finding}
              <select name="finding" value={finding.result} onChange={e => setFinding(index,{ result:e.target.value as typeof finding.result })}>
                {(["unchecked","met","unmet"] as const).map(result => <option value={result} key={result}>{stateName(result,locale)}</option>)}
              </select>
            </label>
            <label className="cw-field">{copy.evidenceRef}
              <input autoComplete="off" name="evidence_ref" value={finding.evidence_ref ?? ""} onChange={e => setFinding(index,{ evidence_ref:e.target.value || null })}/>
            </label>
          </div>
          <label className="cw-field">{copy.evidence}
            <textarea name="evidence" autoComplete="off" required value={finding.evidence} onChange={e => setFinding(index,{ evidence:e.target.value })}/>
          </label>
        </div>;
      })}
      {available("sources") && <ProofPicker value={draft.source_ref} select={source_ref =>
        setForm(current => ({ ...current, draft: { ...current.draft, source_ref } }))} />}
    </fieldset>
    <ExtensionDraft {...{ item, work, draft, onChange, onLoad }} />
    {invalid && <p role="alert" className="cw-alert">{copy.invalid}</p>}
    <div className="cw-dock cw-row">
      <button type="button" className="cw-primary" disabled={busy || rechecking || !valid || !canPreview || !protectedReady(assembled,now)}
        onClick={() => void prepare()}>{scope ? checkMessages[locale].proofPreview : copy.preview}</button>
    </div>
    </section>
  </>;
}

const isExpired = (stamp:string) => Date.now() >= Date.parse(stamp);

function Submission({ item, work, preview, draft, edit }: {
  item: Item; work: Work; preview: Preview | ProofPreview; draft: DeliveryDraft; edit: () => void;
}) {
  const { run, busy: originalBusy, copy, locale } = useWork();
  const scope = useRequirement();
  const busy = originalBusy || Boolean(scope?.panel.busy);
  const rechecking = useRechecking();
  const { confirmation, disclosure } = preview;
  const [accepted,setAccepted] = useState<string[]>([]);
  const protectedDisclosure = "proof_ref" in disclosure ? disclosure : null;
  const previewExpired = useExpiredAt(preview.expires_at);
  const deliveryExpired = useExpiredAt(protectedDisclosure?.submit_until);
  const expired = previewExpired || deliveryExpired;
  const title = useRef<HTMLHeadingElement>(null);
  const router = useRouter();
  const summaryId = useId();
  const checks = [
    ...confirmation.close_offers.map(o => ({ id:"offer/" + o.closure_ref, text:[copy.closingOffer, stateName(o.slot,locale), o.closure_ref, "V" + o.version].join(" · ") })),
    ...(confirmation.close_blocker ? [{ id:"blocker/" + confirmation.close_blocker.id,
      text:[copy.closingBlocker, confirmation.close_blocker.id, stateName(confirmation.close_blocker.state,locale)].join(" · ") }] : []),
    { id:"ready", text:copy.confirmDisclosure },
  ];
  const recipients = new Set(confirmation.audience.map(person => person.person_ref));
  const names = [...recipients].map(ref => disclosure.display?.[ref] ?? ref).join(", ");
  useEffect(() => { title.current?.focus(); },[preview]);
  const submit = async () => {
    if (busy || rechecking || expired || isExpired(preview.expires_at) || !checks.every(row => accepted.includes(row.id))) return;
    if (scope || protectedDisclosure) {
      if (!scope || !protectedDisclosure || !scope.panel.client.can("required.submit")) return;
      try {
        parseRequiredPreview(preview,scope,item,draft);
      } catch {
        edit();
        return;
      }
      setAccepted([]);
      const receipt = DeliveryReceipt.safeParse(await scope.panel.run({
        kind:"required.submit", target:{ item_id:item.item_id }, condition:work.revision,
        input:{ draft, proof_ref:protectedDisclosure.proof_ref, preview_id:preview.preview_id, confirmation },
      }));
      if (scope.panel.client.signal.aborted) return;
      if (receipt.success && receipt.data.version === preview.version) {
        router.push(itemPath(item.item_id) + "?delivery=" + encodeURIComponent(receipt.data.delivery_id));
      } else edit();
      return;
    }
    const result = await run({
      kind:"delivery.submit", target:{ item_id:item.item_id }, condition:work.revision,
      input:{ lead_term:work.lead_term, draft, preview_id:preview.preview_id, confirmation },
    });
    if (result) {
      const suffix = result.round_id ? "?round=" + result.round_id : "?review=" + result.review_id;
      router.push(itemPath(item.item_id) + suffix);
    } else edit();
  };
  return <section className="cw-stack">
    <h2 tabIndex={-1} ref={title}>{copy.previewTitle} · {copy.versionPrefix}{preview.version}</h2>
    {work.child && <ChildDisclosure child={work.child}/>}
    <Material itemId={item.item_id} item={item} disclosure={disclosure} audience={confirmation.audience}/>
    {protectedDisclosure && <div className="cw-panel cw-stack">
      <ProofSummary locale={locale} projection={protectedDisclosure.projection} frozen/>
      <Deadline locale={locale} value={protectedDisclosure.submit_until} label={checkMessages[locale].deadline}/>
    </div>}
    <div className="cw-panel cw-stack">
      {checks.length > 1 && <h3>{copy.closeWith}</h3>}
      <div id={summaryId}>
        <p className="cw-muted">{copy.expires} <Time locale={locale} stamp={preview.expires_at}/> · {copy.sentWarning}</p>
        {checks.map(c => <label key={c.id} className="cw-check">
          <input type="checkbox" checked={accepted.includes(c.id)} onChange={e => setAccepted(e.target.checked ? [...accepted,c.id] : accepted.filter(id => id !== c.id))}/>
          <span>{c.text}</span>
        </label>)}
      </div>
      {expired && <p role="alert" className="cw-alert">{copy.expired}</p>}
      <div className="cw-row cw-dock">
        <button type="button" className="cw-button" disabled={busy} onClick={edit}>{copy.editDelivery}</button>
        <button type="button" className="cw-primary" data-action="submit-delivery" aria-describedby={summaryId}
          disabled={expired || busy || rechecking || checks.some(c => !accepted.includes(c.id))} onClick={() => void submit()}>
          {copy.submit} {copy.versionPrefix}{preview.version} · {names}
        </button>
      </div>
    </div>
  </section>;
}

export function ReviewPanel({ review, item, comparison }: { review: Assessment; item?: Item; comparison?: Assessment }) {
  const key = JSON.stringify([review.item_id, review.revision, review.status, review.my_term, review.base, review.audience,
    "review_id" in review ? review.review_id : [review.round_id,review.seat_version]]);
  return <ReviewVersion key={key} review={review} item={item} comparison={comparison}/>;
}

function ReviewVersion({ review: q, item, comparison }: { review: Assessment; item?: Item; comparison?: Assessment }) {
  const { copy, locale, available, busy: originalBusy, run } = useWork();
  const authorization = useProofDecision(q, locale);
  const busy = originalBusy || Boolean(authorization.busy);
  const [chosen,setChosen] = useState<string[]>([]);
  const [reason,setReason] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const round = "round_id" in q;
  const reviewer = round ? q.base.seat_term : q.base.reviewer_term;
  const pending = q.status === "pending";
  const evidenceValid = validEvidence(q);
  const supported = !round || available("consensus",true) || available("rounds",true);
  const [filesReady,setFilesReady] = useState(q.files.length === 0);
  const canReview = pending && supported && evidenceValid && filesReady && q.my_term === reviewer && reviewer && (!round || q.seat_version === 1);
  const allMet = q.findings.every(f => f.result === "met");
  const accept = canReview && allMet && q.allowed_actions.includes("accept") && authorization.allows("accept");
  const revise = canReview && q.allowed_actions.includes("request_changes") && authorization.allows("request_changes");
  const [preferred,setMode] = useState<"accepted" | "changes_requested">("accepted");
  const mode = accept && revise ? preferred : accept ? "accepted" : "changes_requested";
  const action = mode === "accepted" ? (round ? copy.vote : copy.approval) : copy.changes;
  const decisionLabel = action + " " + copy.versionPrefix + q.base.version;
  const missing = q.findings.filter(f => f.result !== "met").map(f => f.criterion_id);
  const checked = mode === "accepted" ? chosen : [...new Set([...chosen,...missing])];
  const choice = (() => {
    try { return decisionFor(q,mode,checked,reason); } catch { return null; }
  })();
  const [responded,setResponded] = useState(false);
  const display = (term: string) => {
    const entry = q.audience.find(row => row.term_id === term);
    return entry ? q.display?.[entry.person_ref] ?? stateName(entry.slot,locale) + " · " + copy.deleted : copy.deleted;
  };
  const decide = async () => {
    if (!choice || busy || authorization.pending || !canReview || (mode === "accepted" ? !accept : !revise)) return;
    const result = await authorization.submit(choice, run);
    if (result) {
      setResponded(true);
      setChosen([]);
      setReason("");
    }
  };
  const withdraw = () => {
    const common = { condition:q.revision, input:{ base:q.base } };
    return run(round ? { ...common, kind:"round.withdraw", target:{ item_id:q.item_id,round_id:q.round_id } }
      : { ...common, kind:"review.withdraw", target:{ item_id:q.item_id,review_id:q.review_id } });
  };
  useEffect(() => { heading.current?.focus(); },[]);
  return <section className="cw-stack">
    <div className="cw-row">
      <h2 tabIndex={-1} ref={heading}>{round ? copy.unanimous : copy.review} · {copy.versionPrefix}{q.base.version}</h2>
      <Badge state={q.status} />
      <span className="cw-code">{round ? q.round_id : q.review_id}</span>
    </div>
    <div className="cw-layout">
      <div className="cw-stack">
        {q.child && <ChildDisclosure child={q.child}/>}
        <Material itemId={q.item_id} item={item} audience={q.audience} disclosure={q} deliveryId={q.base.delivery_id} comparison={comparison}
          onAvailabilityChange={setFilesReady}/>
        {authorization.summary}
        <AnnotationEntry itemId={q.item_id} deliveryId={q.base.delivery_id}
          sourceDeliveryId={comparison && comparison.base.version < q.base.version ? comparison.base.delivery_id : undefined}/>
      </div>
      <aside className="cw-side cw-panel cw-stack">
        {q.decision && <div className="cw-stack">
          <h3>{copy.decision}</h3>
          <Badge state={q.decision.outcome}/>
          {q.decision.actor_term && <p>{copy.by} · {display(q.decision.actor_term)}</p>}
          <p className="cw-code">{q.decision.criterion_ids.join(" · ")}</p>
          {q.decision.reason && <p className="cw-plain">{q.decision.reason}</p>}
          {q.decision.decided_at && <Time locale={locale} stamp={q.decision.decided_at}/>}
        </div>}
        {q.void_reason && <Badge state={q.void_reason}/>}
        {(responded || (round && pending && q.seat_version === 2)) && !q.decision && <p role="status">{round ? copy.voted : copy.committed}</p>}
        {pending && !responded && (accept || revise) && <div className="cw-stack">
          <h3>{copy.checkReview}</h3>
          {accept && revise && <div className="cw-row">
            {(["accepted","changes_requested"] as const).map(value => <label key={value} className="cw-check">
              <input type="radio" name="decision" value={value} checked={value === mode}
                onChange={() => { setMode(value); setChosen([]); setReason(""); }}/>
              {value === "accepted" ? (round ? copy.vote : copy.approval) : copy.changes}
            </label>)}
          </div>}
          <p className="cw-muted">{!allMet ? copy.noDecision : mode === "accepted" ? copy.allMet : copy.changesHelp}</p>
          <fieldset disabled={busy}>
            {q.brief.criteria.map(c => <label key={c.id} className="cw-check">
              <input type="checkbox" checked={checked.includes(c.id)} disabled={mode !== "accepted" && missing.includes(c.id)}
                onChange={e => setChosen(e.target.checked ? [...chosen,c.id] : chosen.filter(id => id !== c.id))} />
              <span>{c.text}</span>
            </label>)}
          </fieldset>
          {mode === "changes_requested" && <label className="cw-field">{copy.reason}
            <textarea autoComplete="off" required value={reason} onChange={e => setReason(e.target.value)} />
          </label>}
          <div className="cw-dock cw-row">
            <button key={mode} type="button" className="cw-primary" aria-label={decisionLabel}
              disabled={busy || authorization.pending || !choice} onClick={() => void decide()}>
              {decisionLabel}
            </button>
          </div>
        </div>}
        {pending && !responded && !accept && !revise && <p className="cw-muted">{!supported || !evidenceValid || !filesReady ? copy.unavailable : copy.waiting}</p>}
        {pending && q.my_term === q.base.lead_term && q.allowed_actions.includes("withdraw")
          && <Confirm trigger={copy.withdraw} label={copy.confirmWithdraw} act={withdraw} danger>
            <strong>{q.brief.title} · {copy.versionPrefix}{q.base.version}</strong><p>{copy.sentWarning}</p>
          </Confirm>}
      </aside>
    </div>
  </section>;
}

const Assessment = z.union([Review,Round]);
const Comparison = z.unknown().transform((raw,ctx) => {
  if (raw && typeof raw === "object" && "compare_to" in raw) {
    const { compare_to, ...primary } = raw;
    const before = Assessment.safeParse(compare_to);
    const after = Assessment.safeParse(primary);
    if (before.success && after.success && before.data.item_id === after.data.item_id
      && before.data.base.delivery_id !== after.data.base.delivery_id) return { before:before.data, after:after.data };
  }
  ctx.addIssue({code:"custom",message:"invalid_comparison"});
  return z.NEVER;
});

export function History({ item, selected }: { item: Item | Pick<Item,"item_id">; selected?: { type:"delivery" | "review" | "round"; id:string } }) {
  const { copy, locale } = useWork();
  const [cursor,setCursor] = useState("");
  const [compare,setCompare] = useState("");
  const prefix = "/items/" + encodeURIComponent(item.item_id);
  const history = useRead(query(prefix + "/deliveries",{cursor}),Deliveries);
  const route = selected?.type === "review" ? "/reviews/" : selected?.type === "round" ? "/rounds/" : "/deliveries/";
  const current = useRead(selected ? prefix + route + encodeURIComponent(selected.id) : null,Assessment);
  const currentId = current.data?.base.delivery_id;
  const comparison = useRead(currentId && compare ? query(prefix + "/deliveries/" + encodeURIComponent(currentId), {compare_to:compare}) : null, Comparison);
  const before = comparison.data?.before;
  const after = comparison.data?.after;
  const matches = current.data && before && after && before.base.delivery_id === compare && after.base.delivery_id === currentId
    && after.item_id === item.item_id && before.base.version < after.base.version && sameValue(current.data.base,after.base)
    && current.data.my_term === after.my_term && current.data.revision === after.revision && current.data.status === after.status;
  return <div className="cw-stack">
    {selected && <ResultState value={current}/>}
    {current.data && compare && !matches && (comparison.state === "loading"
      ? <ResultState value={comparison}/>
      : <p role="status" className="cw-muted">{checkMessages[locale].currentOnly}</p>)}
    {current.data && <ReviewPanel review={current.data} item={"brief" in item ? item : undefined} comparison={matches ? before : undefined}/>}
    <div className="cw-panel cw-stack">
      <h2>{copy.versions}</h2>
      <ResultState value={history}/>
      {history.data?.items.map(row => <div key={row.delivery_id} className="cw-strip cw-row cw-between">
        <Link className="cw-link" prefetch={false} href={itemPath(item.item_id) + "?delivery=" + encodeURIComponent(row.delivery_id)}>{copy.versionPrefix}{row.version}</Link>
        <Badge state={row.status}/>
        {row.created_at && <Time stamp={row.created_at} locale={locale}/>}
        {current.data && row.version < current.data.base.version && currentId !== row.delivery_id && <button className="cw-button" type="button"
          onClick={() => setCompare(compare === row.delivery_id ? "" : row.delivery_id)}>{compare === row.delivery_id ? copy.clear : copy.compare}</button>}
      </div>)}
      {compare && <button className="cw-button" type="button" onClick={() => setCompare("")}>{copy.back}</button>}
      <Pagination page={history.data} cursor={cursor} onChange={setCursor} reload={history.reload}/>
    </div>
  </div>;
}
