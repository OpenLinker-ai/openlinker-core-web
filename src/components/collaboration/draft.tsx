"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";

import { useWork } from "@/components/collaboration/context";
import { useNextPanel } from "@/components/collaboration/next/provider";
import { mayPublish, PolicyForm } from "@/components/collaboration/next/checks/policy";
import { checkMessages } from "@/messages/collaboration-checks";
import { ExtensionPublish } from "@/components/collaboration/extensions/index";
import { BriefView, Confirm, usePatch } from "@/components/collaboration/ui";
import type { Item } from "@/lib/collaboration/contract";
import { allowedPolicy, chooseOffset, homePath, itemPath, localTime, normalizeText } from "@/lib/collaboration/model";
import { stateName } from "@/messages/collaboration";

const options = [
  { messageKey:"ownerReview", mode:"request", policy:"assignable", initial_reviewer:"owner" },
  { messageKey:"laterReview", mode:"request", policy:"assignable", initial_reviewer:"pending" },
  { messageKey:"independent", mode:"request", policy:"independent", initial_reviewer:"pending" },
  { messageKey:"self", mode:"self", policy:"independent", initial_reviewer:"pending" },
] as const;

export function DraftForm({ item, createId, done }: { item?: Item; createId?: string; done?: () => void }) {
  const { copy, run, busy, caps, recoveredCreation } = useWork();
  const router = useRouter();
  const [title,setTitle] = useState(item?.brief.title ?? "");
  const [external,setExternal] = useState(item?.brief.external_ref ?? "");
  const [criteria,setCriteria] = useState(item?.brief.criteria.map(({text},index) => ({ text, key:index })) ?? [{ key:0, text:"" }]);
  const [zone,setZone] = useState(() => item?.brief.due_zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC");
  const [due,setDue] = useState(() => item?.brief.due_at ? localTime(item.brief.due_at, zone) : "");
  const [offset,setOffset] = useState("");
  const [invalid,setInvalid] = useState(false);
  const [saved,setSaved] = useState(false);
  const [intent,setIntent] = useState("");
  const recovered = !item && recoveredCreation?.intent === intent ? recoveredCreation.id : null;
  if (recovered && !saved) setSaved(true);
  useEffect(() => {
    if (recovered) router.replace(itemPath(recovered));
  },[recovered,router]);
  const [locate,setLocate] = useState(createId ?? "");
  const locateHelpId = useId();
  const nextKey = useRef(criteria.length);
  const zones = useMemo(() => Array.from(new Set(["UTC",zone,...(Intl.supportedValuesOf?.("timeZone") ?? [])])),[zone]);
  const times = useMemo(() => due ? chooseOffset(due,zone) : [],[due,zone]);
  const at = times.length === 1 ? times[0] : times.find(value => value === offset);
  const supported = caps.mode === "on" && caps.allowed_actions.includes(item ? "item.edit" : "item.create");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy || !supported || saved) return;
    setInvalid(false);
    try {
      if (due && !at) throw new Error("invalid_time");
      const originalDue = item?.brief.due_at;
      const unchanged = originalDue && item.brief.due_zone === zone && localTime(originalDue,zone) === due && times.length === 1;
      const draft = {
        title:normalizeText(title,120),
        criteria:criteria.map(c => ({ text:normalizeText(c.text,500) })),
        due_at:unchanged ? originalDue : at ?? null, due_zone:due ? zone : null,
        external_ref:external ? normalizeText(external,128) : null,
      };
      const result = await run(item
        ? { kind:"item.edit", target:{item_id:item.item_id}, condition:item.revision, input:{draft} }
        : { kind:"item.create", target:{}, condition:null, input:{create_id:locate || null,draft} },
        item ? undefined : { onUncertain:setIntent });
      if (!result) return;
      setSaved(true);
      if (item) done?.();
      else router.push(itemPath(String(result.item_id)));
    } catch {
      setInvalid(true);
    }
  };

  if (!supported) return <p role="alert">{copy.unavailable}</p>;
  return <form className="cw-panel cw-stack" onSubmit={submit} onChange={() => setIntent("")} autoComplete="off">
    <h2>{item ? copy.edit : copy.newDraft}</h2>
    <fieldset disabled={busy || saved}>
      <label className="cw-field">{copy.draftTitle}
        <input name="title" required value={title} onChange={e => setTitle(e.target.value)}/>
      </label>
      <fieldset>
        <legend>{copy.criteria} · {criteria.length}/20</legend>
        {criteria.map((row,index) => <div key={row.key} className="cw-row">
          <label className="cw-field cw-grow">{copy.criterion} {index + 1}
            <textarea name="criterion" rows={2} required value={row.text} onChange={event => {
              const text = event.target.value;
              setCriteria(rows => rows.map(c => c.key === row.key ? { ...c,text } : c));
            }}/>
          </label>
          {criteria.length > 1 && <button className="cw-button" type="button" aria-label={copy.removeCriterion + " " + (index + 1)}
            onClick={() => { setIntent(""); setCriteria(rows => rows.filter(c => c.key !== row.key)); }}>×</button>}
        </div>)}
        <div><button type="button" className="cw-button" disabled={criteria.length >= 20}
          onClick={() => { setIntent(""); setCriteria([...criteria,{ key:nextKey.current++,text:"" }]); }}>{copy.addCriterion}</button></div>
      </fieldset>
      <div className="cw-grid">
        <label className="cw-field">{copy.due}
          <input type="datetime-local" step="1" value={due} onChange={e => { setDue(e.target.value); setOffset(""); }}/>
        </label>
        <label className="cw-field">{copy.zone}
          <select value={zone} onChange={e => { setZone(e.target.value); setOffset(""); }}>
            {zones.map(z => <option key={z}>{z}</option>)}
          </select>
        </label>
      </div>
      {due && !times.length && <p className="cw-alert" role="alert">{copy.invalidTime}</p>}
      {times.length > 1 && <fieldset><legend>{copy.offset}</legend>
        {times.map(value => <label className="cw-check" key={value}>
          <input type="radio" name="due_offset" required checked={offset === value} onChange={() => setOffset(value)}/>{value}
        </label>)}
      </fieldset>}
      <label className="cw-field">{copy.external}
        <input name="external" value={external} onChange={e => setExternal(e.target.value)}/>
      </label>
      {!item && <details open={Boolean(createId) || undefined}>
        <summary>{copy.locating}</summary>
        <p className="cw-muted" id={locateHelpId}>{copy.locateHelp}</p>
        <label className="cw-field">{copy.creationID}<input aria-describedby={locateHelpId} value={locate} onChange={e => setLocate(e.target.value)} spellCheck={false}/></label>
      </details>}
    </fieldset>
    {invalid && <p role="alert" className="cw-alert">{copy.invalid}</p>}
    <div className="cw-row cw-dock">
      {done && <button type="button" className="cw-button" onClick={done}>{copy.cancel}</button>}
      <button type="submit" disabled={busy || saved || Boolean(due && !at)} className="cw-primary">
        {busy ? copy.saving : !item && locate ? copy.locateOrCreate : copy.saveDraft}
      </button>
    </div>
  </form>;
}

export function Publish({ item }: { item:Item }) {
  const { run, caps, busy, copy, available, locale } = useWork();
  const panel = useNextPanel();
  const [required,setRequired] = useState(false);
  const checks = checkMessages[locale];
  const mayRequire = mayPublish(panel,item);
  const [edit,setEdit] = useState(false);
  const [index,setIndex] = useState(0);
  const [count,setCount] = useState(1);
  const [ownerSlot,setOwnerSlot] = useState("R1");
  const [approved,setApproved] = useState<string | null>(null);
  const owner = item.terms.find(t => t.slot === "O" && t.mine);
  const { patch, valid, onChange } = usePatch();
  const updateRequirements = useCallback((next:Record<string,unknown>, ready:boolean) => {
    setApproved(null);
    onChange(next, ready);
  },[onChange]);
  const policy = options[index];
  const consensus = available("consensus") || available("rounds");
  const canEdit = item.allowed_actions.some(a => a === "edit" || a === "item.edit");
  const canPublish = item.allowed_actions.some(a => a === "publish" || a === "item.publish");

  const extensions = count === 1 ? patch : {
    ...patch, review_mode:"unanimous", reviewer_count:count, owner_slot:policy.initial_reviewer === "owner" ? ownerSlot : null,
  };
  const signature = JSON.stringify([item.item_id,item.revision,item.brief_ref,owner?.term_id,owner?.term_version,policy,extensions]);
  const confirmed = !required && valid && approved === signature;
  const publish = async () => {
    if (!owner || !confirmed || !canPublish || busy || caps.mode !== "on" || (count > 1 && !consensus)
      || !allowedPolicy(policy.mode,policy.policy,policy.initial_reviewer)) return;
    setApproved(null);
    await run({
      kind:"item.publish", target:{item_id:item.item_id}, condition:item.revision,
      input:{ owner_term:owner.term_id, mode:policy.mode, policy:policy.policy, initial_reviewer:policy.initial_reviewer,
        brief_ref:item.brief_ref, extensions },
    });
  };

  if (edit) return <DraftForm item={item} done={() => setEdit(false)}/>;
  return <div className="cw-layout">
    <section className="cw-panel cw-stack">
      <BriefView brief={item.brief}/>
      <p className="cw-muted">{copy.publishHelp}</p>
      {caps.mode === "on" && canEdit && <div><button className="cw-button" type="button" onClick={() => { setApproved(null); setEdit(true); }}>{copy.edit}</button></div>}
      {caps.mode === "on" && canPublish && <div onClickCapture={() => setApproved(null)} onChangeCapture={() => setApproved(null)}>
        <ExtensionPublish brief={item.brief} onChange={updateRequirements}/>
      </div>}
    </section>
    {owner && caps.mode === "on" && canPublish && <aside className="cw-side cw-panel cw-stack">
      <fieldset disabled={busy}>
        <legend>{copy.policy}</legend>
        {options.map((choice,i) => <label className="cw-check" key={choice.messageKey}>
          <input type="radio" name="policy" checked={i === index} onChange={() => { setIndex(i); setApproved(null); }}/>
          {copy[choice.messageKey]}
        </label>)}
        <p className="cw-muted">{copy.conflictRule}</p>
        {consensus && <>
          <label className="cw-field">{copy.seats}
            <select value={count} onChange={e => { setCount(Number(e.target.value)); setOwnerSlot("R1"); setApproved(null); }}>
              {[1,2,3,4,5].map(n => <option key={n} value={n}>{n}{n > 1 ? " · " + copy.unanimous : ""}</option>)}
            </select>
          </label>
          {count > 1 && <p className="cw-muted">{copy.unanimousHelp}</p>}
          {count > 1 && policy.initial_reviewer === "owner" && <label className="cw-field">
            {copy.ownerSeat}
            <select value={ownerSlot} onChange={e => { setOwnerSlot(e.target.value); setApproved(null); }}>
              {Array.from({ length:count },(_,i) => "R" + (i + 1)).map(slot => <option key={slot} value={slot}>{stateName(slot,locale)}</option>)}
            </select>
          </label>}
        </>}
      </fieldset>
      {(mayRequire || required) && <fieldset disabled={busy || panel?.busy}>
        <legend>{checks.publication}</legend>
        <label className="cw-check"><input type="radio" name="delivery-policy" checked={!required}
          onChange={() => { setApproved(null); setRequired(false); }}/>{checks.ordinary}</label>
        <label className="cw-check"><input type="radio" name="delivery-policy" checked={required} disabled={!mayRequire}
          onChange={() => { setApproved(null); setRequired(true); }}/>{checks.requireProof}</label>
      </fieldset>}
      {required ? panel && mayRequire ? <PolicyForm key={signature} panel={panel} item={item} valid={valid && !busy}
        publication={{ owner_term:owner.term_id, mode:policy.mode, policy:policy.policy, initial_reviewer:policy.initial_reviewer,
          brief_ref:item.brief_ref, extensions }}/> : <p className="cw-alert" role="alert">{checks.unavailable}</p> : <>
        <label className="cw-check"><input type="checkbox" checked={confirmed} disabled={busy || !valid} onChange={e => setApproved(e.target.checked ? signature : null)}/>{copy.fixed}</label>
        <div className="cw-row cw-dock">
          <button className="cw-primary" type="button" disabled={!confirmed || !valid || busy} onClick={() => void publish()}>{copy.publish}</button>
        </div>
      </>}
    </aside>}
  </div>;
}

export function CancelItem({ item }: { item:Item }) {
  const { copy, run } = useWork();
  const router = useRouter();
  const draft = item.state === "draft";
  const [reason,setReason] = useState(draft ? "abandon" : "no_longer_needed");
  const owner = item.terms.find(t => t.mine && t.slot === "O");
  if (!owner || !item.allowed_actions.some(a => a === "item.cancel" || a === "cancel" || a === "abandon")) return null;
  const cancel = async () => {
    const result = await run({
      kind:"item.cancel", target:{item_id:item.item_id}, condition:item.revision,
      input:{ owner_term:owner!.term_id, reason_code:reason },
    });
    if (result && draft) router.push(homePath + "?view=closed");
  };
  return <Confirm trigger={draft ? copy.discard : copy.cancelItem} label={draft ? copy.confirmDiscard : copy.confirmCancel} danger act={cancel}>
    <p><strong>{item.title}</strong> · {item.item_code}</p>
    {!draft && <><p>{copy.cancelHelp}</p>
      <label className="cw-field">{copy.cancelReason}
        <select value={reason} onChange={e => setReason(e.target.value)}>
          <option value="no_longer_needed">{copy.unnecessary}</option>
          <option value="changed_scope">{copy.changedScope}</option>
        </select>
      </label></>}
  </Confirm>;
}
