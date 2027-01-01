"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";

import { failureText, ticketIdentity, useRead, useWork } from "@/components/collaboration/context";
import { Badge, Confirm, Pagination, ResultState, Time, query } from "@/components/collaboration/ui";
import { TicketPage, type Ticket } from "@/lib/collaboration/client";
import { AccessPage, CreationPage, ItemsPage, Proof, type AccessTerm } from "@/lib/collaboration/contract";
import { homePath, itemPath } from "@/lib/collaboration/model";
import { asFailure } from "@/lib/collaboration/wire";
import { stateName } from "@/messages/collaboration";

export function FindCode({ change, placeholder }: { change: (value:string)=>void; placeholder?:string }) {
  const { copy } = useWork();
  const [value,setValue] = useState("");
  return <form className="cw-row" role="search" onSubmit={e => { e.preventDefault(); change(value.trim()); }}>
    <label className="cw-field"><span className="sr-only">{placeholder || copy.searchBy}</span>
      <input type="search" maxLength={512} value={value} onChange={e => setValue(e.target.value)} placeholder={placeholder || copy.searchBy} autoComplete="off" />
    </label>
    <button type="submit" className="cw-button">{copy.search}</button>
    {value && <button type="button" className="cw-link" onClick={() => { setValue(""); change(""); }}>{copy.clear}</button>}
  </form>;
}

function ControlTerm({ term, recheck }: { term: AccessTerm; recheck:()=>void }) {
  const { copy, locale, run } = useWork();
  async function end() {
    const result = await run({
      kind:"access.end", target:{term_ref:term.term_ref}, condition:"T" + term.term_version,
      input:{authority:term.authority,reason_code:term.authority === "self" ? "leave" : "remove"},
    });
    if (result) recheck();
  }
  const names = <div className="cw-stack">
    <div className="cw-row"><strong className="cw-code">{term.item_code}</strong><Badge state={term.slot}/></div>
    <div>{copy.term} <span className="cw-code">{term.term_code}</span></div>
    <div className="cw-muted">{copy.started} <Time locale={locale} stamp={term.started_at}/></div>
  </div>;
  return <article className="cw-strip cw-row cw-between">
    {names}
    <Confirm trigger={copy.end} label={copy.confirmEnd} danger act={end}>
      {names}<p>{term.authority === "self" ? copy.endSelf : copy.endOwner}</p><p>{copy.endHelp}</p>
    </Confirm>
  </article>;
}

export function Access() {
  const { copy, control, caps } = useWork();
  const [history,setHistory] = useState(false);
  const [cursor,setCursor] = useState("");
  const [code,setCode] = useState("");
  const [reload,setReload] = useState(false);
  const useInitial = !code && !cursor && !reload;
  const result = useRead(useInitial || history ? null : query("/terms",{item_code:code,cursor}),AccessPage);
  const renewed = result.data;
  const mismatch = renewed && (renewed.account_ref !== caps.account_ref || renewed.deployment !== caps.deployment
    || renewed.login_version !== caps.login_version || (code && renewed.items.some(term => term.item_code !== code)));
  const page = useInitial ? control : mismatch ? null : renewed;
  const recheck = () => useInitial ? setReload(true) : result.reload();
  return <>
    <div className="cw-row cw-between">
      <h1>{copy.access}</h1>
      <button type="button" className="cw-button" onClick={() => setHistory(!history)}>{history ? copy.current : copy.operations}</button>
    </div>
    {history ? <Operations/> : <section className="cw-panel cw-stack">
      <div className="cw-row cw-between"><h2>{copy.current}</h2>
        <FindCode change={value => { setCursor(""); setCode(value); setReload(true); }}/>
      </div>
      {mismatch ? <p role="alert">{copy.retryable}</p> : !useInitial && !page && <ResultState value={result}/>}
      {page?.items.length === 0 && <p className="cw-empty">{copy.noAccess}</p>}
      {page?.items.map(term => <ControlTerm key={term.term_ref + ":" + term.term_version + ":" + term.authority} term={term} recheck={recheck}/>)}
      <Pagination page={page} cursor={cursor} onChange={setCursor} reload={recheck}/>
      <div className="cw-row cw-between"><p className="cw-muted">{copy.accessHelp}</p>
        <button type="button" className="cw-button" onClick={recheck}>{copy.refresh}</button>
      </div>
    </section>}
  </>;
}

function ManagedItem({ code }: { code:string }) {
  const { client, copy, locale, epoch, identify } = useWork();
  const router = useRouter();
  const pending = useRef<AbortController | null>(null);
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState("");
  useEffect(() => () => pending.current?.abort(), [client,code,epoch]);
  const open = async () => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setError("");
    try {
      const page = await client.read(query("/items",{view:"mine",item_code:code}),ItemsPage,controller.signal);
      if (controller.signal.aborted || document.hidden) return;
      const item = page.items[0];
      if (page.items.length !== 1 || page.next_cursor || item.item_code !== code || !("item_id" in item)
        || item.frozen || item.normalization_pending || !item.roles.includes("O")) {
        setError(copy.unavailable);
        return;
      }
      router.push(itemPath(item.item_id));
    } catch (reason) {
      if (controller.signal.aborted) return;
      const failure = asFailure(reason);
      identify(failure);
      setError(failureText(failure,locale));
    } finally {
      pending.current = null;
      setLoading(false);
    }
  };
  return <>
    <button className="cw-link" type="button" onClick={() => void open()} disabled={loading}>{copy.open}</button>
    {error && <span role="alert">{error}</span>}
  </>;
}

function receiptPath({ kind, target, item_code }:Ticket, details:Record<string,unknown>) {
  if (kind === "round.vote") {
    return target?.item_id && target.round_id === details.round_id ? query(itemPath(target.item_id),{round:target.round_id}) : "";
  }
  if (kind === "item.cancel") {
    return target?.item_id && item_code && item_code === details.item_code ? itemPath(target.item_id) : "";
  }
  if (typeof details.item_id !== "string") {
    return (kind === "offer.apply" || kind === "offer.decline") && typeof details.offer_id === "string"
      ? query(homePath,{offer:details.offer_id}) : "";
  }
  const path = itemPath(details.item_id);
  for (const kind of ["review","round","blocker","delivery"]) {
    const id = details[kind+"_id"];
    if (typeof id === "string") return query(path,{[kind]:id});
  }
  return path;
}

function ReceiptLink({ ticket }: { ticket:Ticket }) {
  const { copy } = useWork();
  const { kind, target, result } = ticket;
  if (ticket.state !== "committed" || !result) return null;
  if (target && ["item_id","offer_id","review_id","round_id","blocker_id","delivery_id"].some(key =>
    key in target && key in result && target[key] !== result[key])) return null;
  if (kind === "offer.verify" || kind === "offer.revoke") {
    return ticket.item_code && target?.offer_id === result.offer_id ? <ManagedItem code={ticket.item_code}/> : null;
  }
  const href = receiptPath(ticket,result);
  return href ? <Link href={href} prefetch={false} className="cw-link">{copy.open}</Link> : null;
}

function Operation({ row, reload }: { row:Ticket; reload:()=>void }) {
  const { client, copy, locale, busy, identify, control } = useWork();
  const [loading,setLoading] = useState(false);
  const [error,setError] = useState(false);
  const [checked,setChecked] = useState<Ticket | null>(null);
  const selected = row.state === "open" && checked ? checked : row;
  const details = selected.result;
  const original = ticketIdentity(row);
  async function verify(settle:boolean) {
    if (loading) return;
    setLoading(true);
    setError(false);
    try {
      const received = await client.check(original,settle);
      setChecked(received);
      if (received.state !== "open") reload();
    } catch (reason) {
      identify(asFailure(reason));
      setError(true);
    } finally { setLoading(false); }
  }
  return <article className="cw-strip cw-stack">
    <div className="cw-row cw-between">
      <div className="cw-row"><strong>{stateName(row.kind,locale)}</strong><Badge state={selected.state}/></div>
      <Time locale={locale} stamp={row.issued_at}/>
    </div>
    <div className="cw-row">
      <span>{copy.opRef} <span className="cw-code">{row.op_ref}</span></span>
      {row.item_code && <span>{copy.code} <span className="cw-code">{row.item_code}</span></span>}
      {row.term_code && <span>{copy.term} <span className="cw-code">{row.term_code}</span></span>}
      {row.condition && <span className="cw-code">{row.condition}</span>}
      {row.version && <span>{copy.versionPrefix}{row.version}</span>}
      {typeof details?.outcome === "string" && <Badge state={details.outcome}/>}
      {!control && <ReceiptLink ticket={selected}/>}
    </div>
    <details className="cw-muted">
      <summary>{copy.intentRef}</summary><p className="cw-code">{row.intent_id}</p>
      {row.create_id && <p>{copy.creationID} <span className="cw-code">{row.create_id}</span></p>}
      <p>{copy.until} <Time locale={locale} stamp={row.retain_until}/></p>
    </details>
    {selected.state === "open" && <div className="cw-row">
      <button type="button" className="cw-button" disabled={loading || busy} onClick={() => void verify(false)}>{copy.openTicket}</button>
      <Confirm trigger={copy.settle} label={copy.settle} act={() => verify(true)} disabled={loading} danger>
        <p>{stateName(row.kind,locale)} · <span className="cw-code">{row.op_ref}</span></p>
        <Time locale={locale} stamp={row.issued_at}/><p>{copy.settleHelp}</p>
      </Confirm>
    </div>}
    {error && <p role="alert">{copy.pending}</p>}
  </article>;
}

export function Operations({ initialId }: { initialId?: string } = {}) {
  const { copy, control } = useWork();
  const [cursor,setCursor] = useState("");
  const [filter,setFilter] = useState<Record<string,string>>(initialId ? {op_ref:initialId} : {});
  const fields = [["op_ref",copy.opRef],["intent_id",copy.intentRef],["item_code",copy.code],["kind",copy.kind]];
  const result = useRead(query("/operations",{recent:"1",...filter,cursor}),TicketPage);
  const search = (e:FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const value = String(data.get("value") || "").trim();
    setCursor("");
    setFilter(value ? {[String(data.get("field"))]:value} : {});
  };
  const valid = result.data?.items.every(row => (row.kind === "access.end") === Boolean(control)
    && Object.entries(filter).every(([name,value]) => row[name as keyof Ticket] === value));
  return <section className="cw-panel cw-stack">
    <h2>{copy.operations}</h2>
    <p className="cw-muted">{copy.onlyHistory}</p>
    <form className="cw-row" role="search" onSubmit={search}>
      <label className="cw-field"><span className="sr-only">{copy.filter}</span>
        <select name="field">{fields.map(([id,label]) => <option key={id} value={id}>{label}</option>)}</select>
      </label>
      <label className="cw-field"><span className="sr-only">{copy.search}</span>
        <input name="value" type="search" autoComplete="off" maxLength={2048} defaultValue={initialId}/>
      </label>
      <button type="submit" className="cw-button">{copy.search}</button>
    </form>
    <ResultState value={result}/>
    {valid === false ? <p role="alert">{copy.retryable}</p>
      : result.data?.items.map(row => <Operation key={row.op_ref} row={row} reload={result.reload}/>)}
    <Pagination page={result.data} cursor={cursor} onChange={setCursor} reload={result.reload}/>
  </section>;
}

export function Creations() {
  const { copy, locale } = useWork();
  const [cursor,setCursor] = useState("");
  const [id,setId] = useState("");
  const result = useRead(query("/creations",{view:"mine",create_id:id,cursor}),CreationPage);
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between"><h2>{copy.creations}</h2>
      <FindCode placeholder={copy.creationID} change={value => { setCursor(""); setId(value); }}/>
    </div>
    <ResultState value={result}/>
    {result.data?.items.map(row => id && row.create_id !== id ? <p role="alert" key={row.create_id}>{copy.retryable}</p>
      : <article key={row.create_id} className="cw-row cw-strip cw-between">
        <div><p className="cw-code">{row.create_id}</p><Time locale={locale} stamp={row.created_at}/></div>
        <Badge state={row.state}/>
        {row.item_id ? <Link className="cw-link" href={itemPath(row.item_id)} prefetch={false}>{row.item_code ?? copy.open}</Link> : row.item_code}
      </article>)}
    <Pagination page={result.data} cursor={cursor} onChange={setCursor} reload={result.reload}/>
  </section>;
}

export function ProofPage({ id }: { id:string }) {
  const { copy, locale } = useWork();
  const [cursor,setCursor] = useState("");
  const result = useRead(query("/proofs/" + encodeURIComponent(id),{cursor}),Proof);
  const record = result.data;
  return <section className="cw-panel cw-stack">
    <h2>{copy.proof}</h2><ResultState value={result}/>
    {record && <>
      <div className="cw-row"><strong className="cw-code">{record.item_code}</strong>
        <Badge state={record.closure}/><Time locale={locale} stamp={record.closed_at}/></div>
      {record.versions.map(v => <article key={v.receipt_ref} className="cw-strip cw-stack">
        <div className="cw-row"><strong>{copy.versionPrefix}{v.version}</strong><Badge state={v.outcome}/>
          {v.void_reason && <Badge state={v.void_reason}/>}<Time locale={locale} stamp={v.closed_at}/></div>
        <p className="cw-code">{v.receipt_ref}</p>
        {v.decision_ref && <p className="cw-code">{v.decision_ref} {v.decided_at && <Time locale={locale} stamp={v.decided_at}/>}</p>}
      </article>)}
      <div className="cw-row">
        {cursor && <button type="button" className="cw-button" onClick={() => setCursor("")}>{copy.first}</button>}
        {record.next_cursor && <button type="button" className="cw-button" onClick={() => setCursor(record.next_cursor!)}>{copy.next}</button>}
      </div>
    </>}
  </section>;
}
