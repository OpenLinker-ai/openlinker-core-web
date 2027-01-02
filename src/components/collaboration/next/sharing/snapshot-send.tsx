import { useState } from "react";
import { sameValue } from "@/lib/collaboration/extensions/parts";
import { redact, type Range } from "./coordinates";
import { Action, Check, Deadline, Fault, focusReturn, Pager, PersonName, readable, ReadState, Screen, useExpiredAt, useShare } from "./shared";
import { Selection } from "./selection";
import { expiry, Lifetime, useLocated } from "./snapshot-access";
import { invitations, snapshotPreview, sources, type Invitation, type SnapshotPreview, type Source } from "./snapshot-contract";

type Review = { original: Source; request: Invitation; reply: SnapshotPreview };

function validPeriod(reply: SnapshotPreview, source: Source, deadline: string | null) {
  const now = Date.now();
  const max = Math.min(Date.parse(source.expires_at), deadline ? Date.parse(deadline) : now + 86400000);
  return readable(reply.expires_at) && readable(reply.display.expires_at)
    && Date.parse(reply.expires_at) <= now + 300000 && Date.parse(reply.display.expires_at) <= max;
}

export function Compose({ sourceId, applicationId, sent }: {
  sourceId?: string; applicationId?: string; sent: () => void;
}) {
  const { t, locale, run, client, busy } = useShare();
  const available = useLocated("/snapshot-sources", sources, sourceId, (item, id) => item.source_ref === id);
  const requested = useLocated("/snapshot-invitations", invitations, applicationId, (item, id) => item.application_ref === id);
  const [origin, setOrigin] = useState(sourceId ?? "");
  const [applicant, setApplicant] = useState(applicationId ?? "");
  const [verified, setVerified] = useState<Invitation | null>(null);
  const [hours, setHours] = useState(24);
  const [selection, setSelection] = useState<{ original: Source; span: Range; masks: Range[] } | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState("");
  const source = available.data?.items.find(item => item.source_ref === origin);
  const candidates = requested.data?.items.filter(item => item.state === "pending" && item.application_ref
    && item.applicant && item.allowed.includes("snapshot.preview") && readable(item.expires_at)) ?? [];
  const request = candidates.find(item => item.application_ref === applicant);
  const active = selection && sameValue(source, selection.original) ? selection : null;
  const checked = Boolean(request && sameValue(verified, request));
  const checking = available.checking || requested.checking;
  const sourceExpired = useExpiredAt(source?.expires_at);
  const requestExpired = useExpiredAt(request?.expires_at);
  const previewExpired = useExpiredAt(review?.reply.expires_at);
  const copyExpired = useExpiredAt(review?.reply.display.expires_at);
  const canSend = client.can("snapshot.preview") && client.can("snapshot.create");
  const ready = source && !sourceExpired && request && checked && !requestExpired && canSend && active;
  function choose(span: Range | null) {
    setSelection(source && span ? { original: source, span, masks: [] } : null);
    setError("");
  }
  function redactSelection(masks: Range[]) {
    if (!active || !source) return;
    try {
      const result = redact(source.text, active.span, masks);
      setSelection({ ...active, masks: result.mask });
      setError("");
    } catch { setError(t.invalidMask); }
  }
  function back() {
    if (busy) return;
    setReview(null);
    focusReturn("excerpt-preview");
  }
  async function preview() {
    if (!ready || !request?.applicant || !active || !source || checking
      || !readable(source.expires_at) || !readable(request.expires_at)) return;
    setError("");
    let masked;
    try { masked = redact(source.text, active.span, active.masks); }
    catch { setError(t.invalidMask); return; }
    const expires_at = expiry(hours);
    const result = await run({ kind: "snapshot.preview", target: {}, condition: null, input: {
      source_ref: source.source_ref, source_version: source.source_version, selection: { field: "message", ...active.span },
      mask: masked.mask, application_ref: request.application_ref, expires_at,
    } });
    const parsed = snapshotPreview.safeParse(result);
    const reply = parsed.data;
    if (!reply || !validPeriod(reply, source, expires_at)
      || !sameValue(request.applicant, reply.display.recipient) || masked.text !== reply.display.text) {
      setError(t.invalidPreview);
      return;
    }
    setReview({ original: source, request, reply });
  }
  if (review) {
    const { reply } = review;
    const valid = ready && !copyExpired && !previewExpired && sameValue(source, review.original)
      && sameValue(request, review.request);
    if (!valid) return <div className="cw-stack">
      <Fault>{t.invalidPreview}</Fault><div><Action onClick={back}>{t.editExcerpt}</Action></div>
    </div>;
    return <Screen title={t.visibleText} back={back}>
      <article className="cw-panel cw-stack">
        <p dir="auto" className="cw-plain">{reply.display.text}</p>
        <div className="cw-row"><strong>{t.recipient}</strong><PersonName person={reply.display.recipient} /></div>
        <div>{t.validUntil} <Deadline stamp={reply.display.expires_at} locale={locale} /></div>
      </article>
      <p>{t.copyWarning}</p>
      <p>{t.previewUntil} <Deadline stamp={reply.expires_at} locale={locale} /></p>
      <div className="cw-row">
        <Action primary disabled={checking} onClick={async () => {
          if (!readable(reply.expires_at) || !readable(reply.display.expires_at)
            || !readable(review.original.expires_at) || !readable(review.request.expires_at)) {
            setReview(null); setError(t.invalidPreview); return;
          }
          const done = await run({ kind: "snapshot.create", condition: null, target: {}, input: { preview_ref: reply.preview_ref } });
          setReview(null);
          if (done) sent();
          else { setError(t.invalidPreview); available.reload(); requested.reload(); }
        }}>{t.shareWithRecipient}</Action>
        <Action onClick={back}>{t.editExcerpt}</Action>
      </div>
    </Screen>;
  }
  return <fieldset className="cw-stack min-w-0" disabled={busy}>
    <section className="cw-stack">
      <h3>{t.selectSource}</h3>
      <ReadState query={available} empty={t.noSources} />
      {available.data && available.data.items.length > 0 && <label className="cw-field">{t.sourceMessage}
        <select value={source?.source_ref ?? ""} onChange={e => {
          setOrigin(e.currentTarget.value); setSelection(null); setVerified(null); setError("");
        }}>
          <option value="">{t.choose}</option>
          {available.data.items.map(item => <option key={item.source_ref} value={item.source_ref} disabled={!readable(item.expires_at)}>
            {item.source_ref} · {t.version} {item.source_version}
          </option>)}
        </select>
      </label>}
      <Pager page={available} />
      {source && !sourceExpired && <>
        <div>{t.validUntil} <Deadline stamp={source.expires_at} locale={locale} /></div>
        <Selection key={source.source_ref} label={t.sourceText} text={source.text} selected={active?.span}
          choose={choose} mask={range => redactSelection([...(active?.masks ?? []), range])} />
        {active && active.masks.length > 0 && <div className="cw-row">{active.masks.map((span, index) =>
          <Action key={span.start} onClick={() => redactSelection(active.masks.filter((_, i) => i !== index))}>
            {t.removeMask} [{span.start}, {span.end})
          </Action>)}</div>}
      </>}
    </section>
    <section className="cw-inset cw-stack">
      <ReadState query={requested} />
      {requested.data && (candidates.length ? <label className="cw-field">{t.recipient}
        <select value={request?.application_ref ?? ""} onChange={e => {
          setApplicant(e.currentTarget.value); setVerified(null); setError("");
        }}>
          <option value="">{t.choose}</option>
          {candidates.map(row => <option key={row.invitation_id} value={row.application_ref!}>
            {row.applicant!.display_name} · {row.applicant!.account_ref}
          </option>)}
        </select>
      </label> : <p className="cw-muted">{t.noRecipients}</p>)}
      <Pager page={requested} />
      {request?.applicant && !requestExpired && <>
        <PersonName person={request.applicant} />
        <Check checked={checked} onChange={value => setVerified(value ? request : null)}>{t.checkRecipient}</Check>
      </>}
      <Lifetime hours={hours} change={setHours} />
    </section>
    {error && <Fault>{error}</Fault>}
    <div><Action primary disabled={!ready || checking} focusKey="excerpt-preview" onClick={preview}>{t.previewExcerpt}</Action></div>
  </fieldset>;
}
