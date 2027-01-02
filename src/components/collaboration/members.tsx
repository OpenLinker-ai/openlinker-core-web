"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { useRead, useWork } from "@/components/collaboration/context";
import { CandidateGate } from "@/components/collaboration/next/checks/eligibility";
import { useRechecking } from "@/components/collaboration/next/checks/shared";
import { ChildDisclosure } from "@/components/collaboration/extensions/index";
import { Badge, BriefView, Confirm, OneTimeLink, Pagination, ResultState, Time, inviteURL, query, useExpiredAt } from "@/components/collaboration/ui";
import { Offer, OfferPage, Staffing, type Item, type StaffingOffer, type Term } from "@/lib/collaboration/contract";
import { homePath, itemPath, normalizeText } from "@/lib/collaboration/model";
import { stateName } from "@/messages/collaboration";

function Applicant({ reference, code, slot, expires }: {
  reference: string; code: string; slot: string; expires: string;
}) {
  const { copy, caps, locale } = useWork();
  return <dl className="cw-inset">
    <dt>{copy.deployment}</dt>
    <dd>{caps.deployment_name || window.location.host}<span className="block cw-code">{caps.deployment}</span></dd>
    <dt>{copy.applicant}</dt><dd className="cw-code">{reference}</dd>
    <dt>{copy.role}</dt><dd>{stateName(slot,locale)}</dd>
    <dt>{copy.codeShort}</dt><dd><strong className="text-xl tracking-widest">{code}</strong></dd>
    <dt>{copy.expires}</dt><dd><Time locale={locale} stamp={expires}/></dd>
  </dl>;
}

type IssuedLink = { link:string; offerId:string; revision:string; expires:string };

function Assignment({ item, owner, slot, offer, current, missingReviewers, previouslyFilled, onLink }: {
  item: Item; owner:Term; slot:string; offer?:StaffingOffer; current?:Term;
  missingReviewers:boolean; previouslyFilled:boolean;
  onLink:(value:IssuedLink)=>void;
}) {
  const { locale, caps, copy, busy, run, refresh } = useWork();
  const expired = useExpiredAt(offer?.expires_at);
  const [verified,setVerified] = useState(false);
  const [handover,setHandover] = useState("");
  const [reason,setReason] = useState(current ? "handoff" : "vacancy");
  const [invalid,setInvalid] = useState(false);
  const active = caps.mode === "on" && ["open","working"].includes(item.state) && !item.frozen;
  const allowed = (...names:string[]) => active && names.some(name => item.allowed_actions.includes(name) || offer?.allowed_actions?.includes(name));
  const existing = offer ? { offer_id:offer.offer_id,version:offer.version } : null;
  const lead = slot === "L";
  const unrestricted = !item.child || (lead && (item.child.state === "linked" || item.child.state === "standalone"));
  const mayInvite = unrestricted && allowed("offer.issue","issue_offer","invite");
  const paused = active && unrestricted && lead && current && missingReviewers;
  const mayTake = !lead && !current && item.policy === "assignable" && !item.terms.some(t => t.mine && t.slot !== "O")
    && allowed("seat.take","take_review","take_seat");

  const issue = async () => {
    setInvalid(false);
    let note: string | undefined;
    if (lead && handover) {
      try { note = normalizeText(handover,1000); }
      catch { setInvalid(true); return; }
    }
    const result = await run({
      kind:"offer.issue", target:{item_id:item.item_id}, condition:item.revision,
      input:{ owner_term:owner.term_id, slot, incumbent:current ? { term_id:current.term_id,term_version:current.term_version } : null,
        reason_code:reason, replace:existing, ...(note ? { handover:note } : {}) },
    });
    if (typeof result?.fragment === "string") {
      onLink({ link:inviteURL("/collaboration/join",result.fragment), offerId:String(result.offer_id),
        revision:String(result.revision),expires:String(result.expires_at) });
      setHandover("");
    }
  };
  const verify = async () => {
    if (!verified || !offer?.check_code || !offer.applicant_ref || Date.now() >= Date.parse(offer.expires_at)) return;
    setVerified(false);
    await run({ kind:"offer.verify", target:{offer_id:offer.offer_id}, condition:"F" + offer.version,
      input:{ owner_term:owner.term_id, applicant_ref:offer.applicant_ref, slot, check_code:offer.check_code } });
  };
  if (expired) return <div className="cw-row"><Badge state="expired"/>
    <button className="cw-link" type="button" onClick={refresh}>{copy.refresh}</button>
  </div>;
  return <div className="cw-stack">
    {offer && <div className="cw-stack">
      <div className="cw-row">
        <Badge state={offer.stage}/><span className="cw-code">{offer.offer_id}</span>
        <span className="cw-muted">{copy.expires} <Time locale={locale} stamp={offer.expires_at}/></span>
      </div>
      {offer.handover && <p className="cw-plain">{copy.handover} · {offer.handover}</p>}
      {unrestricted && offer.stage === "applied" && offer.check_code && offer.applicant_ref && <>
        <Applicant reference={offer.applicant_ref} code={offer.check_code} slot={slot} expires={offer.expires_at}/>
        <p className="cw-muted">{copy.verifyHelp}</p>
        {allowed("offer.verify","verify_offer","verify") && <>
          <label className="cw-check"><input type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)}/>{copy.verified}</label>
          <div><button className="cw-primary" type="button" disabled={busy || !verified} onClick={() => void verify()}>{copy.verify}</button></div>
        </>}
      </>}
      {unrestricted && !paused && offer.stage === "verified" && <p className="cw-muted">{copy.approver}</p>}
      {allowed("offer.revoke","revoke_offer","revoke") && <div>
        <Confirm trigger={copy.revoke} label={copy.confirmRevoke} danger act={() => run({
          kind:"offer.revoke", target:{offer_id:offer.offer_id}, condition:"F" + offer.version, input:{owner_term:owner.term_id},
        })}>
          <p>{stateName(slot,locale)} · {offer.offer_id}</p><p>{copy.codeChange}</p>
        </Confirm>
      </div>}
    </div>}
    {paused && <p className="cw-muted">{copy.handoffWaiting}</p>}
    {mayInvite && !paused && <div className="cw-stack">
      <label className="cw-field">{copy.reason}
        <select value={reason} onChange={e => setReason(e.target.value)}>
          {!current && !offer && !previouslyFilled && <option value="initial">{copy.initial}</option>}
          {!current && <option value="vacancy">{copy.fill}</option>}
          {current && <option value="handoff">{copy.switch}</option>}
          <option value="availability">{copy.unavailableMember}</option>
        </select>
      </label>
      {lead && <label className="cw-field">{copy.handover}
        <textarea autoComplete="off" value={handover} rows={2} onChange={e => setHandover(e.target.value)}/>
        <span className="cw-muted">{copy.handoverHelp}</span>
      </label>}
      {invalid && <p role="alert" className="cw-alert">{copy.invalid}</p>}
      <div>
        {offer || current ? <Confirm trigger={offer ? copy.replace : copy.switch} label={offer ? copy.confirmReplace : copy.issue} act={issue} primary>
          <p>{stateName(slot,locale)} · {current?.term_code || copy.vacancy}</p>
          {offer && <p className="cw-code">{offer.offer_id}</p>}
          <p>{offer ? copy.replaceHelp : copy.handoffHelp}</p>
          {handover && <p className="cw-plain">{handover}</p>}
        </Confirm> : <button type="button" className="cw-primary" disabled={busy} onClick={() => void issue()}>{copy.issue}</button>}
      </div>
    </div>}
    {mayTake && <div>
      <Confirm trigger={copy.take} label={offer ? copy.takeConfirm : copy.take} act={() => run({
        kind:"seat.take", target:{item_id:item.item_id}, condition:item.revision,
        input:{owner_term:owner.term_id,slot,reason_code:"owner_take",close_offer:existing},
      })}>
        <p>{stateName(slot,locale)} · {copy.takeHelp}</p>
        {offer && <p>{copy.closingOffer} · {offer.offer_id}</p>}
      </Confirm>
    </div>}
  </div>;
}

export function Members({ item }: { item:Item }) {
  const { locale, copy, run } = useWork();
  const router = useRouter();
  const owner = item.terms.find(t => t.mine && t.slot === "O");
  const result = useRead(owner && !item.frozen ? "/items/" + encodeURIComponent(item.item_id) + "/staffing" : null,Staffing);
  const [link,setLink] = useState<IssuedLink | null>(null);
  const expired = useExpiredAt(link?.expires);
  const linkVisible = link && owner && !expired && !item.frozen && result.data && (
    Number(result.data.revision.slice(1)) < Number(link.revision.slice(1))
    || result.data.offers.some(entry => entry.offer_id === link.offerId && entry.stage === "issued")
  );
  const coherent = result.data && result.data.revision === item.revision && result.data.owner_term === owner?.term_id;
  const slots = coherent && result.data ? ["O", ...result.data.slots.filter(s => s !== ("O" as string))] : item.terms.map(t => t.slot);
  const missingReviewers = slots.some(slot => slot.startsWith("R") && !item.terms.some(term => term.slot === slot));
  const canEnd = item.allowed_actions.some(a => ["term.end","leave","remove","end_term"].includes(a));
  const end = async (term:Term) => {
    const actor = term.mine ? term : owner;
    if (!actor) return;
    const result = await run({
      kind:"term.end", target:{ item_id:item.item_id,term_id:term.term_id }, condition:"T" + term.term_version,
      input:{ actor_term:actor.term_id, reason_code:term.mine ? "leave" : "remove" },
    });
    if (result && term.mine && !owner) router.replace(homePath);
  };
  return <section className="cw-panel cw-stack">
    <h2>{copy.members}</h2>
    {owner && !item.frozen && <ResultState value={result}/>}
    {result.data && !coherent && <p role="alert" className="cw-alert">{copy.stale}</p>}
    {linkVisible && <OneTimeLink link={link.link} locale={locale} close={() => setLink(null)}/>}
    {slots.map(slot => {
      const term = item.terms.find(t => t.slot === slot);
      const other = item.terms.filter(t => t.mine && t.term_id !== term?.term_id);
      const offer = coherent ? result.data?.offers.find(o => o.slot === slot && ["issued","applied","verified"].includes(o.stage)) : undefined;
      const history = coherent && owner ? result.data?.offers.filter(o => o.slot === slot && o.stage === "accepted" && o.handover) : undefined;
      const previouslyFilled = Boolean(history?.length) || (item.next_version ?? 1) > 1 || (slot === "L" && item.mode === "self");
      return <div className="cw-stack cw-strip" key={slot}>
        <div className="cw-row cw-between">
          <h3>{stateName(slot,locale)}</h3>
          {term ? <strong>{term.display_name || term.person_ref}{term.mine ? " · " + copy.me : ""}</strong> : <span className="cw-badge">{copy.vacancy}</span>}
        </div>
        {term && <>
          <div className="cw-row cw-muted">
            <span className="cw-code">{item.item_code} · {term.term_code}</span>
            {term.started_at && <Time locale={locale} stamp={term.started_at}/>}
          </div>
          {slot !== "O" && canEnd && (term.mine || owner) && <div>
            <Confirm trigger={copy.end} label={copy.confirmEnd} danger act={() => end(term)}>
              <strong>{item.item_code} · {stateName(slot,locale)} · {term.term_code}</strong>
              {term.started_at && <Time locale={locale} stamp={term.started_at}/>}
              <p>{term.mine ? copy.endSelf : copy.endOwner}</p>
              {term.mine && other.length > 0 && <p>{copy.retains} · {other.map(t => stateName(t.slot,locale)).join(" · ")}</p>}
              <p>{copy.endHelp}</p>
            </Confirm>
          </div>}
        </>}
        {history && history.length > 0 && <details>
          <summary>{copy.handoverHistory}</summary>
          {history.map(entry => <div className="cw-strip" key={entry.offer_id}>
            <div className="cw-row"><span className="cw-badge">{copy.acceptedRole}</span><span className="cw-code">{entry.offer_id}</span></div>
            <p className="cw-plain">{entry.handover}</p>
          </div>)}
        </details>}
        {coherent && owner && slot !== "O" && <Assignment key={[slot,offer?.offer_id,offer?.version,term?.term_id,previouslyFilled].join("/")}
          missingReviewers={missingReviewers} previouslyFilled={previouslyFilled}
          slot={slot} item={item} owner={owner} current={term} offer={offer} onLink={setLink}/>}
      </div>;
    })}
  </section>;
}

export function Offers() {
  const { copy, locale } = useWork();
  const [cursor,setCursor] = useState("");
  const result = useRead(query("/offers",{view:"mine",cursor}),OfferPage);
  return <section className="cw-panel cw-stack">
    <h2>{copy.offers}</h2>
    <ResultState value={result}/>
    {result.data?.items.map(o => <div className="cw-row cw-between cw-strip" key={o.offer_id}>
      <Link href={query(homePath,{offer:o.offer_id})} prefetch={false} className="cw-link">{o.slot ? stateName(o.slot,locale) : copy.open}</Link>
      <span className="cw-code">{o.offer_id}</span>
      <Badge state={o.stage}/>
      {o.expires_at && <Time stamp={o.expires_at} locale={locale}/>}
    </div>)}
    <Pagination page={result.data} cursor={cursor} onChange={setCursor} reload={result.reload}/>
  </section>;
}

export function Application({ offerId }: { offerId:string }) {
  const result = useRead("/offers/" + encodeURIComponent(offerId),Offer);
  return result.data ? <Candidate key={[offerId,result.data.version,"effects_ref" in result.data ? result.data.effects_ref : ""].join("/")} offer={result.data}/>
    : <ResultState value={result}/>;
}

function AcceptOffer({ disabled, accept }: { disabled: boolean; accept: () => Promise<void> }) {
  const { copy } = useWork();
  const rechecking = useRechecking();
  return <button className="cw-primary" type="button" disabled={disabled || rechecking} onClick={() => void accept()}>{copy.accept}</button>;
}

function Candidate({ offer }: { offer:Offer }) {
  const { copy, run, busy, caps, locale, refresh } = useWork();
  const expired = useExpiredAt(offer.expires_at);
  const [checked,setChecked] = useState(false);
  const router = useRouter();
  const accept = async () => {
    if (!checked || offer.stage !== "verified" || Date.now() >= Date.parse(offer.expires_at)) return;
    setChecked(false);
    const result = await run({
      kind:"offer.accept", target:{ offer_id:offer.offer_id }, condition:"F" + offer.version,
      input:{ slot:offer.slot, brief_ref:offer.brief_ref, effects_ref:offer.effects_ref },
    });
    if (result?.item_id) router.push(itemPath(String(result.item_id)));
  };
  if (expired && (offer.stage === "applied" || offer.stage === "verified")) {
    return <section className="cw-panel cw-row"><Badge state="expired"/>
      <button type="button" className="cw-link" onClick={refresh}>{copy.refresh}</button>
    </section>;
  }
  const effects = offer.stage === "verified" ? offer.effects : null;
  const paused = effects?.slot === "L" && effects.replacing && !effects.reviewers_ready_after;
  const child = offer.stage === "verified" ? offer.child ?? offer.effects.child : null;
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h2>{offer.slot ? stateName(offer.slot,locale) : copy.offers}</h2>
      {offer.stage === "accepted" ? <span className="cw-badge">{copy.acceptedRole}</span> : <Badge state={offer.stage}/>}
    </div>
    <span className="cw-code">{offer.offer_id}</span>
    {offer.stage === "applied" && <>
      <Applicant reference={offer.applicant_ref} code={offer.check_code} slot={offer.slot} expires={offer.expires_at}/>
      <p>{copy.verifiedHelp}</p>
    </>}
    {offer.stage === "verified" && effects && <>
      <BriefView brief={offer.brief}/>
      <p className="cw-muted">{offer.policy === "independent" ? copy.independentLabel : copy.assignable}</p>
      {child && <ChildDisclosure child={child}/>}
      <h3>{copy.consequences}</h3>
      <dl className="cw-inset">
        <dt>{copy.role}</dt><dd>{stateName(effects.slot,locale)}</dd>
        <dt>{copy.replacing}</dt><dd>{effects.replacing ? copy.yes : copy.no}</dd>
        <dt>{copy.leadReady}</dt><dd>{effects.has_lead_after ? copy.yes : copy.no}</dd>
        <dt>{copy.reviewReady}</dt><dd>{effects.reviewers_ready_after ? copy.yes : copy.no}</dd>
        {effects.slot === "L" && <>
          <dt>{copy.canSubmit}</dt><dd>{effects.can_submit_after ? copy.yes : copy.no}</dd>
        </>}
        <dt>{copy.priorRead}</dt><dd>{effects.prior_read_after ? copy.yes : copy.no}</dd>
        <dt>{copy.expires}</dt><dd><Time locale={locale} stamp={offer.expires_at}/></dd>
        {effects.closes_mine.length > 0 && <><dt>{copy.closesMine}</dt><dd>{effects.closes_mine.map(o =>
          <p key={o.offer_id}>{stateName(o.slot,locale)} · {o.offer_id}</p>)}</dd></>}
      </dl>
      {paused && <p className="cw-muted">{copy.handoffWaiting}</p>}
      {!paused && offer.allowed_actions.some(a => ["accept_offer","offer.accept"].includes(a)) && caps.mode === "on" && <CandidateGate offer={offer} locale={locale}>
        {effects.slot === "L" && <p className="cw-muted">{copy.submissionHelp}</p>}
        <label className="cw-check"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)}/>{copy.offerHelp}</label>
        <div className="cw-dock cw-row">
          <AcceptOffer disabled={busy || !checked} accept={accept}/>
        </div>
      </CandidateGate>}
    </>}
    {offer.allowed_actions?.some(a => a === "decline" || a === "offer.decline") && offer.version && <div>
      <Confirm trigger={copy.decline} label={copy.confirmDecline} danger act={() => run({
        kind:"offer.decline", target:{ offer_id:offer.offer_id }, condition:"F" + offer.version,input:{},
      })}><p>{offer.offer_id}</p></Confirm>
    </div>}
  </section>;
}

export function Apply({ token, clear }: { token: string; clear: () => void }) {
  const { caps, copy, busy, run } = useWork();
  const router = useRouter();
  const apply = async () => {
    if (!token || busy) return;
    const result = await run({ kind:"offer.apply", target:{}, condition:null, input:{ token } });
    clear();
    if (result?.offer_id) router.replace(query(homePath,{ offer:String(result.offer_id) }));
  };
  return <section className="cw-panel cw-stack">
    <h2>{copy.join}</h2>
    <p>{caps.deployment_name || window.location.host} · <span className="cw-code">{caps.deployment}</span></p>
    <p>{copy.applicant} · <span className="cw-code">{caps.account_ref}</span></p>
    {token && caps.mode === "on" && caps.allowed_actions.includes("offer.apply")
      ? <div><button className="cw-primary" type="button" disabled={busy} onClick={() => void apply()}>{copy.apply}</button></div>
      : <Link className="cw-link" href={homePath + "?view=offers"} prefetch={false}>{copy.offers}</Link>}
  </section>;
}
