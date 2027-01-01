import { useState } from "react";
import { useRead } from "@/components/collaboration/context";
import { useConsentProof } from "@/components/collaboration/next/checks/proof";
import { ID } from "@/lib/collaboration/contract";
import { InclusionDetail, Inclusions, inclusionCommand } from "@/lib/collaboration/extensions/parts";
import { Check, DateStamp, ReadNotice, Recipients, useClock, useExtension, usePages } from "./shared";

function ResponseControls({ entry, reload }: { entry: InclusionDetail; reload: () => void }) {
  const { t, allowed, run, busy, locale } = useExtension();
  const proof = useConsentProof(entry, locale);
  const [agreement, setAgreement] = useState<string | null>(null);
  const agree = agreement === proof.key;
  const [mute, setMute] = useState(false);
  const canAgree = entry.state === "proposed" && allowed("inclusion.agree") && proof.allowed;
  const canDecline = entry.state === "proposed" && allowed("inclusion.decline");
  const canRevoke = entry.state === "agreed" && allowed("inclusion.revoke");
  if (!canAgree && !canDecline && !canRevoke) return proof.summary;
  function decide(verb: "agree" | "decline" | "revoke") {
    if (Date.parse(entry.expires_at) <= Date.now()) return reload();
    if (verb === "agree" && (!canAgree || !proof.current() || !agree || mute)) return;
    void run(inclusionCommand(entry, verb, mute, Date.now()));
  }
  return <fieldset disabled={busy}>
    {proof.summary}
    {canAgree && <Check checked={agree} onChange={value => {
      setAgreement(value ? proof.key : null);
      if (value) setMute(false);
    }}>{t.confirmAgreement}</Check>}
    {(canDecline || canRevoke) && <Check checked={mute} onChange={value => {
      setMute(value);
      if (value) setAgreement(null);
    }}>{t.mute}</Check>}
    <div className="cw-row">
      {canAgree && <button type="button" className="cw-primary" disabled={!agree || mute || proof.pending} onClick={() => decide("agree")}>{t.agree}</button>}
      {canDecline && <button type="button" className="cw-button" onClick={() => decide("decline")}>{t.decline}</button>}
      {canRevoke && <button type="button" className="cw-danger" onClick={() => decide("revoke")}>{t.revoke}</button>}
    </div>
  </fieldset>;
}

function Permission({ id }: { id: string }) {
  const { t } = useExtension();
  const view = useRead("/inclusions/" + encodeURIComponent(id), InclusionDetail);
  const entry = view.data;
  const until = entry ? Date.parse(entry.expires_at) : 0;
  const now = useClock([until]);
  if (!entry || entry.inclusion_id !== id) return <ReadNotice view={view} changed={Boolean(entry)} />;
  const info = entry.disclosure;
  if (!info) return <p className="cw-badge">{t[entry.state]}</p>;
  if (now >= until) return <div role="status" className="cw-row">
    <span className="cw-badge cw-mark">{t.expired}</span>
    <button type="button" className="cw-button" onClick={view.reload}>{t.refresh}</button>
  </div>;
  return <div className="cw-stack cw-inset">
    <dl>
      <dt>{t.parentCode}</dt><dd>{info.parent_code} · {t.currentVersion} {info.target_version}</dd>
      <dt>{t.coordinator}</dt><dd>{info.coordinator}</dd>
      <dt>{t.draftId}</dt><dd className="cw-code">{info.draft_id}</dd>
      <dt>{t.revision}</dt><dd>{info.content_rev}</dd>
      <dt>{t.contentRef}</dt><dd className="cw-code">{info.content_ref}</dd>
      <dt>{t.purpose}</dt><dd className="cw-plain">{info.purpose}</dd>
      <dt>{t.expires}</dt><dd><DateStamp value={entry.expires_at} /></dd>
    </dl>
    <div>
      <h4>{t.criteria}</h4>
      {info.criteria.map(row => <p key={row.id} className="cw-plain">{row.id} · {row.text}</p>)}
    </div>
    <div className="cw-stack">
      <h4>{t.draftProposal}</h4>
      {info.segments.map((segment, i) => <blockquote key={i} className="cw-receipt">
        <span className="cw-muted">{segment.field === "summary" ? t.summary : t.evidence + " · " + segment.criterion_id}
          {" · ["}{segment.start}, {segment.end}{")"}
        </span>
        <p className="cw-plain">{segment.text}</p>
      </blockquote>)}
    </div>
    <Recipients audience={info.audience} display={info.display} />
    <p>{t.restricted} {t.retention}</p>
    <ResponseControls key={entry.inclusion_id + "/" + entry.version + "/" + info.disclosure_ref} entry={entry} reload={view.reload} />
  </div>;
}

export function PersonalPermissions({ inclusionId }: { inclusionId?: string }) {
  const { t, caps, refresh } = useExtension();
  const enabled = caps.features.includes("parts");
  const { url, navigation } = usePages("/inclusions?view=mine");
  const view = useRead(enabled ? url : null, Inclusions);
  const now = useClock(view.data?.items.map(entry => Date.parse(entry.expires_at)) ?? []);
  const [selected, setSelected] = useState(() => ID.safeParse(inclusionId).success ? inclusionId : undefined);
  if (!enabled) return null;
  return <section className="cw-panel cw-stack" aria-label={t.homeTitle}>
    <div className="cw-row cw-between">
      <h2>{t.homeTitle}</h2>
      <button type="button" className="cw-link" onClick={refresh}>{t.refresh}</button>
    </div>
    {selected && <div className="cw-stack">
      <div className="cw-row cw-between">
        <span className="cw-code">{selected}</span>
        <button type="button" className="cw-link" onClick={() => setSelected(undefined)}>{t.close}</button>
      </div>
      <Permission key={selected + "/" + (view.data?.items.find(row => row.inclusion_id === selected)?.version ?? "")} id={selected} />
    </div>}
    {!view.data ? <ReadNotice view={view} /> : !view.data.items.length ? <p className="cw-muted">{t.noInclusions}</p> :
      <ul>{view.data.items.map(entry => <li key={entry.inclusion_id} className="cw-row cw-between cw-strip">
        <span className="cw-badge">{t[(entry.state === "proposed" || entry.state === "agreed")
          && Date.parse(entry.expires_at) <= now ? "expired" : entry.state]}</span>
        <span className="cw-code cw-grow">{entry.inclusion_id}</span>
        {(entry.state === "proposed" || entry.state === "agreed") && <span className="cw-muted">
          {t.expires} <DateStamp value={entry.expires_at} />
        </span>}
        <button type="button" aria-expanded={selected === entry.inclusion_id} className="cw-button"
          aria-label={(selected === entry.inclusion_id ? t.close : t.viewPermit) + " · " + entry.inclusion_id}
          onClick={() => setSelected(current => current === entry.inclusion_id ? undefined : entry.inclusion_id)}>
          {selected === entry.inclusion_id ? t.close : t.viewPermit}
        </button>
      </li>)}</ul>}
    {navigation(view.data?.next_cursor)}
  </section>;
}
