"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { z } from "zod";

import { useRead, useWork } from "@/components/collaboration/context";
import { DeliveryEditor, History } from "@/components/collaboration/delivery";
import { deliveryTarget } from "@/components/collaboration/delivery-memory";
import { ItemChecks } from "@/components/collaboration/next/checks/items";
import { DuringRead } from "@/components/collaboration/next/checks/shared";
import { CancelItem, Publish } from "@/components/collaboration/draft";
import { ExtensionItem } from "@/components/collaboration/extensions/index";
import { PersonalOption } from "@/components/collaboration/inbox";
import { Members } from "@/components/collaboration/members";
import { FindCode } from "@/components/collaboration/operations";
import { Badge, BriefView, Pagination, ResultState, Time, query } from "@/components/collaboration/ui";
import { Activity, Blocker, Blockers, FrozenItem, Item, ItemsPage, Work } from "@/lib/collaboration/contract";
import { homePath, itemPath, normalizeText } from "@/lib/collaboration/model";
import { stateName } from "@/messages/collaboration";

type ItemView = "mine" | "leading" | "waiting" | "drafts" | "closed" | "archived";
export type Selected = { type:"blocker" | "review" | "delivery" | "round"; id:string };
const detail = z.union([Item,FrozenItem]);
const root = (item:Pick<Item,"item_id">) => "/items/" + encodeURIComponent(item.item_id);

export function Items({ view }: { view:ItemView }) {
  const { copy, locale } = useWork();
  const [cursor,setCursor] = useState("");
  const [code,setCode] = useState("");
  const result = useRead(query("/items",{view,item_code:code,cursor}),ItemsPage);
  const valid = !code || result.data?.items.every(row => row.item_code === code);
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between"><h2>{view === "mine" ? copy.all : copy[view]}</h2>
      <FindCode change={value => { setCursor(""); setCode(value); }}/>
    </div>
    <ResultState value={result}/>
    {valid === false ? <p role="alert">{copy.retryable}</p> : result.data?.items.map(row => {
      const proof = "proof_ref" in row;
      const href = proof ? query(homePath,{proof:row.proof_ref}) : itemPath(row.item_id);
      const removed = proof || row.frozen;
      return <article key={row.item_code} className="cw-row cw-between cw-strip">
        <div className="cw-grow cw-stack">
          <div className="cw-row">
            <Link className="cw-link" href={href} prefetch={false}>{!removed && "title" in row ? row.title : row.item_code}</Link>
            {!removed && <span className="cw-code">{row.item_code}</span>}
            <Badge state={!proof && row.frozen ? "frozen" : row.state}/>
          </div>
          <div className="cw-row cw-muted">
            {!removed && "roles" in row && row.roles?.map(role => <span key={role}>{stateName(role,locale)}</span>)}
            {!removed && "due_at" in row && row.due_at && <Time locale={locale} stamp={row.due_at} zone={row.due_zone}/>}
            {proof && copy.bodyRemoved}
          </div>
        </div>
        <Link className="cw-button" prefetch={false} href={href}>{proof ? copy.proof : copy.open}</Link>
      </article>;
    })}
    <Pagination page={result.data} cursor={cursor} onChange={setCursor} reload={result.reload}/>
  </section>;
}

function OpenQuestion({ item, work }: { item:Item; work:Work }) {
  const { copy, locale, busy, run } = useWork();
  const self = item.roles.includes("O");
  const [mode,setMode] = useState(self ? "record" : "ask_owner");
  const [kind,setKind] = useState("material");
  const [text,setText] = useState("");
  const [error,setError] = useState(false);
  const open = async (e:FormEvent) => {
    e.preventDefault();
    try {
      setError(false);
      const answer = await run({
        kind:"blocker.open",target:{item_id:item.item_id},condition:item.revision,
        input:{lead_term:work.lead_term,kind,mode,text:normalizeText(text,1000)},
      });
      if (answer) setText("");
    } catch { setError(true); }
  };
  return <form className="cw-stack" onSubmit={open}>
    <div className="cw-grid">
      <label className="cw-field">{copy.discussion}
        <select value={mode} onChange={e => setMode(e.target.value)}>
          {!self && <option value="ask_owner">{copy.ask}</option>}
          <option value="record">{self ? copy.noteToSelf : copy.record}</option>
        </select>
      </label>
      <label className="cw-field">{copy.category}
        <select value={kind} onChange={e => setKind(e.target.value)}>
          {["material","access","execution","other"].map(k => <option key={k} value={k}>{stateName(k,locale)}</option>)}
        </select>
      </label>
    </div>
    <label className="cw-field">{copy.note}
      <textarea name="question" autoComplete="off" required value={text} onChange={e => setText(e.target.value)}/>
    </label>
    {error && <p role="alert">{copy.invalid}</p>}
    <div><button type="submit" className="cw-button" disabled={busy || !text.trim()}>{mode === "ask_owner" ? copy.ask : self ? copy.noteToSelf : copy.record}</button></div>
  </form>;
}

function Question({ item, row }: { item:Item; row:Blocker }) {
  const { copy, locale, run, busy } = useWork();
  const [text,setText] = useState("");
  const [error,setError] = useState(false);
  const mine = (slot:string,id:string) => item.terms.some(t => t.mine && t.slot === slot && t.term_id === id);
  const permitted = (name:string) => (row.allowed_actions ?? item.allowed_actions).some(a => a === name || a === "blocker." + name);
  const active = item.state === "working" && (!item.child || item.child.confirmed === true)
    && row.state !== "closed" && (!row.revision || item.revision === row.revision);
  const mayAnswer = active && row.state === "open" && row.mode === "ask_owner" && mine("O",row.owner_term) && permitted("answer");
  const mayResolve = active && mine("L",row.lead_term) && permitted("resolve");
  const update = async (action:"answer" | "resolve") => {
    try {
      setError(false);
      const result = await run({
        kind:"blocker." + action, target:{item_id:item.item_id,blocker_id:row.blocker_id}, condition:item.revision,
        input:{owner_term:row.owner_term,lead_term:row.lead_term,blocker_version:row.version,
          ...(action === "answer" ? {text:normalizeText(text,1000)} : {})},
      });
      if (result) setText("");
    } catch { setError(true); }
  };
  return <article className="cw-stack cw-strip">
    <div className="cw-row">
      <Badge state={row.kind}/><Badge state={row.mode}/><Badge state={row.close_reason || row.reason || row.state}/>
      <span className="cw-code">{row.blocker_id}</span>
      {row.created_at && <Time stamp={row.created_at} locale={locale}/>}
    </div>
    <p className="cw-plain">{row.text}</p>
    {row.answer && <div className="cw-inset"><strong>{copy.answer}</strong><p className="cw-plain">{row.answer}</p></div>}
    {mayAnswer && <form className="cw-stack" onSubmit={e => { e.preventDefault(); void update("answer"); }}>
      <label className="cw-field">{copy.answer}
        <textarea name="answer" autoComplete="off" required value={text} onChange={e => setText(e.target.value)}/>
      </label>
      <div><button type="submit" className="cw-primary" disabled={!text.trim() || busy}>{copy.answer}</button></div>
    </form>}
    {error && <p role="alert">{copy.invalid}</p>}
    {mayResolve && <div><button type="button" className="cw-button" disabled={busy} onClick={() => void update("resolve")}>{copy.resolve}</button></div>}
  </article>;
}

function Discussion({ item, id, work }: { item:Item; id?:string; work?:Work }) {
  const { copy, caps } = useWork();
  const [cursor,setCursor] = useState("");
  const path = root(item) + "/blockers";
  const list = useRead(id ? null : query(path,{cursor}),Blockers);
  const single = useRead(id ? path + "/" + encodeURIComponent(id) : null,Blocker);
  const mayOpen = caps.mode === "on" && caps.allowed_actions.includes("blocker.open") && item.state === "working"
    && work?.may_prepare && !work.blocker && (!item.child || item.child.confirmed === true) && (!work.child || work.child.confirmed === true)
    && [...item.allowed_actions,...work.allowed_actions].some(a => ["blocker.open","open_blocker","record_blocker"].includes(a));
  return <section className="cw-panel cw-stack">
    <h2>{copy.discussion}</h2>
    {id ? <>
      <ResultState value={single}/>
      {single.data && <Question item={item} row={single.data} key={single.data.blocker_id + ":" + single.data.version}/>}
      <Link className="cw-link" href={itemPath(item.item_id)} prefetch={false}>{copy.showAll}</Link>
    </> : <>
      {mayOpen && <OpenQuestion item={item} work={work}/>}
      {(list.state !== "loaded_empty" || !mayOpen) && <ResultState value={list}/>}
      {list.data?.items.map(row => <Question key={row.blocker_id + ":" + row.version} item={item} row={row}/>)}
      <Pagination page={list.data} cursor={cursor} onChange={setCursor} reload={list.reload}/>
    </>}
  </section>;
}

function ActivityPage({ item }: { item:Item }) {
  const { copy, locale } = useWork();
  const [cursor,setCursor] = useState("");
  const result = useRead(query(root(item) + "/activity",{cursor}),Activity);
  return <div className="cw-stack">
    <ResultState value={result}/>
    {result.data?.items.map((event,i) => <article key={event.event_id ?? i} className="cw-row cw-strip">
      <Time locale={locale} stamp={event.created_at}/><span>{stateName(event.kind,locale)}</span>
      {event.delivery_id && <Link prefetch={false} className="cw-link" href={query(itemPath(item.item_id),{delivery:event.delivery_id})}>
        {event.version ? "V" + event.version : copy.delivery}
      </Link>}
    </article>)}
    <Pagination page={result.data} cursor={cursor} onChange={setCursor} reload={result.reload}/>
  </div>;
}

function RecheckedEditor({ item, work, pending }: { item: Item; work: Work; pending: boolean }) {
  const [ready, setReady] = useState(!pending);
  if (!pending && !ready) setReady(true);
  return ready && <DuringRead pending={pending}>
    <DeliveryEditor item={item} work={work}/>
  </DuringRead>;
}

function Published({ item, selected, pending }: { item:Item; selected?:Selected; pending:boolean }) {
  const { copy, refresh, delivery, shielded } = useWork();
  const lead = item.terms.find(term => term.slot === "L" && term.mine);
  const owner = item.roles.includes("O");
  const result = useRead(lead ? root(item) + "/work" : null, Work);
  const candidate = result.data;
  const trusted = candidate && candidate.lead_term === lead?.term_id && candidate.brief_ref === item.brief_ref
    && candidate.criteria.length === item.brief.criteria.length
    && candidate.criteria.every((c,i) => c.id === item.brief.criteria[i].id && c.text === item.brief.criteria[i].text);
  const work = candidate && trusted && candidate.revision === item.revision ? candidate : undefined;
  const targetKey = work && deliveryTarget(item, work);
  useEffect(() => {
    if (!lead || result.state === "unavailable" || result.error?.status === 410 || (candidate && !work?.may_prepare)) delivery.clear();
    else delivery.retain(item, work);
  }, [lead, result.state, result.error, candidate, work, item, delivery]);
  const [activity,setActivity] = useState(false);
  const [pin] = useState(() => selected ?? (item.review_id ? { type:"review" as const,id:item.review_id }
    : item.round_id ? { type:"round" as const,id:item.round_id } : undefined));
  const target = selected ?? pin;
  const live = item.review_id || item.round_id;
  const history = <History item={item} selected={target && target.type !== "blocker" ? {type:target.type,id:target.id} : undefined}/>;
  const discussion = (lead || owner) && <Discussion item={item} work={work} id={target?.type === "blocker" ? target.id : undefined}/>;
  const ended = item.state === "accepted" || item.state === "canceled";
  return <>
    {target && target.type !== "blocker" && history}
    {live && target?.id !== live && <div><Link href={query(itemPath(item.item_id),item.review_id ? {review:live} : {round:live})}
      prefetch={false} className="cw-primary">{copy.review}</Link></div>}
    {target?.type === "blocker" && (discussion || <p role="alert">{copy.unavailable}</p>)}
    <div className="cw-panel cw-stack">
      <div className="cw-row cw-between">
        <h2>{copy.brief}</h2><span className="cw-badge">{item.policy === "independent" ? copy.independentLabel : copy.assignable}</span>
      </div>
      <BriefView brief={item.brief} title={false}/>
      {item.review_mode === "unanimous" && <p>{copy.unanimous} · {item.reviewer_count}</p>}
      {ended && <PersonalOption itemId={item.item_id}/>}
    </div>
    {lead && <>
      <ResultState value={result}/>
      {work?.handover && <div className="cw-panel cw-stack"><h2>{copy.handover}</h2><p className="cw-plain">{work.handover}</p></div>}
      {candidate && !work && <div className="cw-alert cw-row" role="alert">{copy.stale}
        <button type="button" className="cw-button" onClick={refresh}>{copy.refresh}</button>
      </div>}
    </>}
    {(lead || owner) && <ItemChecks item={item}>
      {lead && item.state === "working" && work?.may_prepare &&
        <RecheckedEditor key={targetKey} item={item} work={work} pending={pending || result.pending || shielded}/>}
    </ItemChecks>}
    {target?.type !== "blocker" && discussion}
    <Members item={item}/>
    <ExtensionItem item={item}/>
    {(!target || target.type === "blocker") && history}
    <details className="cw-panel" open={activity} onToggle={e => setActivity(e.currentTarget.open)}>
      <summary>{copy.activity}</summary>{activity && <ActivityPage item={item}/>}
    </details>
    {!ended && <CancelItem item={item}/>}
  </>;
}

export function ItemPage({ itemId, selected }: { itemId:string; selected?:Selected }) {
  const { copy, refresh, delivery } = useWork();
  const result = useRead("/items/" + encodeURIComponent(itemId),detail);
  const item = result.data;
  useEffect(() => {
    if (result.state === "unavailable" || result.error?.status === 410 ||
      (item && (item.frozen || item.state !== "working" || !("brief" in item) || item.normalization_pending))) delivery.clear();
  }, [delivery, item, result.state, result.error]);
  if (!item) return <ResultState value={result}/>;
  return <>
    <section className="cw-row cw-between">
      <div className="cw-stack cw-grow">
        <div className="cw-row">
          <span className="cw-code">{item.item_code}</span>
          <Badge state={item.frozen ? "frozen" : item.state}/>
          {item.roles?.map(slot => <Badge key={slot} state={slot}/>)}
        </div>
        {"title" in item && !item.frozen && <h1 className="cw-plain">{item.title}</h1>}
      </div>
      <button type="button" className="cw-button" onClick={refresh}>{copy.refresh}</button>
    </section>
    {item.frozen || !("brief" in item) ? <>
      <div><Link className="cw-link" href="/my/collaboration-access" prefetch={false}>{copy.access}</Link></div>
      <History item={{item_id:itemId}} selected={selected && selected.type !== "blocker" ? {type:selected.type,id:selected.id} : undefined}/>
    </> : item.normalization_pending ? <p role="alert">{copy.stale}</p>
      : item.state === "draft" ? <><Publish key={item.revision} item={item}/><CancelItem item={item}/></>
        : <Published item={item} selected={selected} pending={result.pending} key={itemId + ":" + (selected?.type || "") + ":" + (selected?.id || "")}/>}
  </>;
}
