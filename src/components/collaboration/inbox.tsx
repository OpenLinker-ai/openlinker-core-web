"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";

import { useRead, useWork } from "@/components/collaboration/context";
import { Confirm, Pagination, ResultState, Time, query } from "@/components/collaboration/ui";
import { ActionPage, NoticePage, Preference, Target, type Action } from "@/lib/collaboration/contract";
import { localTarget, nextSnooze } from "@/lib/collaboration/model";
import { stateName } from "@/messages/collaboration";

function Snooze({ action }: { action:Action }) {
  const { copy, busy, run } = useWork();
  const [choice,setChoice] = useState("hour");
  const [custom,setCustom] = useState("");
  const [error,setError] = useState(false);
  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    setError(false);
    let value: string | null = null;
    if (!action.snoozed_until) {
      const now = Date.now();
      const tomorrow = new Date(now);
      tomorrow.setDate(tomorrow.getDate() + 1);
      tomorrow.setHours(9,0,0,0);
      try {
        const at = choice === "hour" ? now + 3600000 : choice === "tomorrow" ? tomorrow.getTime() : Date.parse(custom);
        value = nextSnooze(at,now,action.hard_until ?? action.due_at);
      } catch {
        setError(true);
        return;
      }
    }
    await run({ kind:"preference.set", target:{subject:action.action_id}, condition:"P" + action.preference_version,
      input:{ type:"snooze", value, action_ref:action.action_id } });
  };
  if (action.snoozed_until) return <button type="button" className="cw-button" disabled={busy} onClick={() => void submit()}>{copy.resume}</button>;
  return <details>
    <summary>{copy.snooze}</summary>
    <form className="cw-row" onSubmit={submit}>
      <label className="cw-field">
        <select aria-label={copy.snooze} value={choice} onChange={e => setChoice(e.target.value)}>
          <option value="hour">{copy.hour}</option>
          <option value="tomorrow">{copy.tomorrow}</option>
          <option value="custom">{copy.custom}</option>
        </select>
      </label>
      {choice === "custom" && <input type="datetime-local" aria-label={copy.custom} required value={custom} onChange={e => setCustom(e.target.value)}/>}
      <button type="submit" disabled={busy} className="cw-button">{copy.snooze}</button>
      {error && <p className="cw-alert" role="alert">{copy.invalidSnooze}</p>}
    </form>
  </details>;
}

function ActionRow({ action, code }: { action:Action; code:string | null }) {
  const { copy, locale } = useWork();
  const limit = action.hard_until || action.due_at;
  return <div className="cw-row cw-between">
    <div className="cw-grow">
      <Link prefetch={false} className="cw-link" href={localTarget(action.subject_ref)}>{stateName(action.kind,locale)}</Link>
      <span className="cw-muted"> · {stateName(action.slot,locale)}</span>
      <div className="cw-row cw-muted">
        {code && <span className="cw-code">{code}</span>}
        {limit && <span>{action.hard_until ? copy.expires : copy.due} <Time stamp={limit} locale={locale}/></span>}
        {action.snoozed_until && <span>{copy.snoozed} · <Time stamp={action.snoozed_until} locale={locale}/></span>}
      </div>
    </div>
    <Snooze action={action}/>
  </div>;
}

function RangeFilter({ change }: { change:(from:string,until:string)=>void }) {
  const { copy } = useWork();
  const [from,setFrom] = useState("");
  const [until,setUntil] = useState("");
  const [invalid,setInvalid] = useState(false);
  const submit = (event:FormEvent) => {
    event.preventDefault();
    if (from && until && Date.parse(from) >= Date.parse(until)) { setInvalid(true); return; }
    setInvalid(false);
    change(from ? new Date(from).toISOString() : "", until ? new Date(until).toISOString() : "");
  };
  return <details>
    <summary>{copy.filter}</summary>
    <form onSubmit={submit} className="cw-row">
      <label className="cw-field">{copy.from}<input type="datetime-local" value={from} onChange={e => setFrom(e.target.value)}/></label>
      <label className="cw-field">{copy.untilTime}<input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)}/></label>
      <button className="cw-button" type="submit">{copy.search}</button>
      <button type="button" className="cw-button" onClick={() => { setFrom(""); setUntil(""); setInvalid(false); change("",""); }}>{copy.clear}</button>
      {invalid && <p role="alert" className="cw-alert">{copy.invalidTime}</p>}
    </form>
  </details>;
}

export function ActionsPanel({ code = "", compact = false }: { code?:string; compact?:boolean }) {
  const { copy, locale } = useWork();
  const [filters,setFilters] = useState({ view:"visible", sort:"priority", cursor:"", from:"", until:"" });
  const update = (patch:Partial<typeof filters>) => setFilters(f => ({...f,cursor:"",...patch}));
  const result = useRead(query("/actions",{...filters,item_code:code}),ActionPage);
  const data = result.data;
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h2>{copy.tasks} {data && <span className="cw-badge">{data.visible_groups}</span>}</h2>
      {data && <span className="cw-muted">{copy.snoozed} · {data.snoozed_groups}</span>}
      <button type="button" className="cw-link" onClick={result.reload}>{copy.refresh}</button>
    </div>
    {!compact && <div className="cw-row">
      <label className="cw-field">
        <select aria-label={copy.filter} value={filters.view} onChange={e => update({view:e.target.value})}>
          <option value="visible">{copy.myTasks}</option>
          <option value="snoozed">{copy.snoozed}</option>
          <option value="all">{copy.showAll}</option>
          <option value="verify">{stateName("verify_offer",locale)}</option>
          <option value="offers">{copy.offers}</option>
        </select>
      </label>
      <label className="cw-field">
        <select aria-label={copy.order} value={filters.sort} onChange={e => update({sort:e.target.value})}>
          <option value="priority">{copy.byPriority}</option>
          <option value="oldest">{copy.oldest}</option>
        </select>
      </label>
      <RangeFilter change={(from,until) => update({from,until})}/>
    </div>}
    <ResultState value={result} empty={copy.noActions}/>
    {data && <div>{data.items.map(group => <div className="cw-strip" key={group.group_ref}>
      <ActionRow action={group.actions[0]} code={group.item_code}/>
      {group.actions.length > 1 && <details>
        <summary>{copy.moreActions} · {group.actions.length - 1}</summary>
        {group.actions.slice(1).map(action => <ActionRow key={action.action_id} action={action} code={group.item_code}/>)}
      </details>}
    </div>)}</div>}
    <Pagination page={data} cursor={filters.cursor} onChange={cursor => update({cursor})} reload={result.reload}/>
  </section>;
}

export function PersonalOption({ itemId }: { itemId?:string }) {
  const { busy, copy, run } = useWork();
  const subject = itemId ?? "subscribe";
  const current = useRead("/preferences/" + encodeURIComponent(subject),Preference);
  const value = current.data;
  if (!value) return <ResultState value={current}/>;
  if (value.type !== (itemId ? "archive" : "subscribe")) return <p className="cw-alert" role="alert">{copy.retryable}</p>;
  const save = () => run({
    kind:"preference.set", target:{subject}, condition:"P" + value.preference_version,
    input:{type:value.type, value:!value.value, ...(itemId ? {item_id:itemId} : {})},
  });
  return itemId ? <div className="cw-row">
    <button className="cw-button" type="button" disabled={busy} onClick={() => void save()}>{value.value ? copy.unarchive : copy.archive}</button>
    <span className="cw-muted">{copy.onlyMe}</span>
  </div> : <label className="cw-check">
    <input type="checkbox" checked={Boolean(value.value)} disabled={busy} onChange={() => void save()}/>{copy.subscribe}
  </label>;
}

const noticeKinds = ["ordinary","due_24h","overdue","draft_expiring","inactive","submitted","changes_requested","assigned","accepted","canceled"];
export function NoticesPanel() {
  const { busy, client, copy, locale, run, identify } = useWork();
  const [filters,setFilters] = useState({view:"all",cursor:"",kind:"",from:"",until:""});
  const [failure,setFailure] = useState(false);
  const router = useRouter();
  const result = useRead(query("/notices",filters),NoticePage);
  const page = result.data;
  const update = (patch:Partial<typeof filters>) => setFilters(f => ({...f,cursor:"",...patch}));
  const open = async (id:string) => {
    setFailure(false);
    try {
      const target = await client.read("/notices/" + encodeURIComponent(id) + "/target",Target);
      router.push(localTarget(target));
    } catch (e) {
      if (e && typeof e === "object" && "state" in e && e.state === "signed_out") identify(e as Parameters<typeof identify>[0]);
      setFailure(true);
    }
  };
  const mark = (scope:"filtered" | "page") => {
    if (!page) return;
    return run({
      kind:"notice.range",target:{},condition:"N" + page.snapshot_version,
      input:{ scope, snapshot_ref:page.snapshot_ref, page_ref:scope === "page" ? page.page_ref : null },
    });
  };
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h2>{copy.notices} {page && <span className="cw-badge">{copy.unread} · {page.notice_unread}</span>}</h2>
      <PersonalOption/>
    </div>
    <div className="cw-row">
      <label className="cw-field">
        <select value={filters.view} aria-label={copy.filter} onChange={e => update({view:e.target.value})}>
          <option value="all">{copy.allNotices}</option>
          <option value="unread">{copy.unread}</option>
          <option value="read">{copy.read}</option>
        </select>
      </label>
      <label className="cw-field">
        <select value={filters.kind} aria-label={copy.category} onChange={e => update({kind:e.target.value})}>
          <option value="">{copy.showAll}</option>
          {noticeKinds.map(k => <option key={k} value={k}>{stateName(k,locale)}</option>)}
        </select>
      </label>
      <RangeFilter change={(from,until) => update({from,until})}/>
    </div>
    {failure && <p className="cw-alert" role="alert">{copy.unavailable}</p>}
    <ResultState value={result}/>
    {page && <div>{page.items.map(n => <div className="cw-row cw-strip" key={n.notice_id}>
      <button className="cw-link" type="button" onClick={() => void open(n.notice_id)}>{stateName(n.kind,locale)}</button>
      <span className="cw-muted cw-grow"><Time stamp={n.created_at} locale={locale}/></span>
      {n.read_at ? <span className="cw-muted">{copy.read}</span> : <button className="cw-button" type="button" disabled={busy}
        onClick={() => void run({kind:"notice.read",target:{notice_id:n.notice_id},condition:"N" + n.notice_version,input:{}})}>{copy.markRead}</button>}
    </div>)}</div>}
    {page && page.items.some(n => !n.read_at) && <div className="cw-row">
      <button type="button" className="cw-button" disabled={busy} onClick={() => void mark("page")}>{copy.markPage}</button>
      <Confirm trigger={copy.markAll} label={copy.markAll} act={() => mark("filtered")}>
        <p>{copy.readTime} <Time stamp={page.as_of} locale={locale}/></p>
        <p>{filters.view === "all" ? copy.allNotices : filters.view === "read" ? copy.read : copy.unread}
          {filters.kind ? " · " + stateName(filters.kind,locale) : ""}</p>
      </Confirm>
    </div>}
    <Pagination page={page} cursor={filters.cursor} onChange={cursor => update({cursor})} reload={result.reload}/>
  </section>;
}
