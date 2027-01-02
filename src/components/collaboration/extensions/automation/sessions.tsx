import { useEffect, useEffectEvent, useState } from "react";
import { useRead } from "@/components/collaboration/context";
import { useNextPanel } from "@/components/collaboration/next/provider";
import { FixedSession } from "@/components/collaboration/next/sharing/fixed-session";
import { verifySession, type Scope } from "@/components/collaboration/next/sharing/session-contract";
import { messages } from "@/components/collaboration/next/sharing/messages";
import { part, ReadState, ShareContext, useResource, useShare } from "@/components/collaboration/next/sharing/shared";
import { Session, SessionEvents, Sessions, sharedText } from "@/lib/collaboration/extensions/automation/sessions";
import { clean } from "@/lib/collaboration/extensions/automation/shared";
import type { NamedAgent } from "@/lib/collaboration/extensions/automation/core";
import { asFailure } from "@/lib/collaboration/wire";
import { AgentPicker } from "./agents";
import { Applications, SessionMembers, type FreshInvite } from "./session-members";
import { SessionTurns } from "./session-turns";
import { Button, Check, Confirm, Field, Pager, Status, Time, useAutomation, useExpired, usePage } from "./shared";

function NewSession({ open, cancel }: { open: (id: string) => void; cancel: () => void }) {
  const { copy, run } = useAutomation();
  const [agent, setAgent] = useState<NamedAgent | null>(null);
  const [name, setName] = useState("");
  const title = sharedText(name) ? clean(name, 120) : null;
  return <div className="cw-inset cw-stack">
    <Field label={copy.sessionName} value={name} set={setName} invalid={name && !title ? copy.invalidText : undefined} />
    <AgentPicker selected={agent} onSelect={setAgent} allowShared />
    <div className="cw-row">
      <Button primary disabled={!title || !agent} onClick={async () => {
        if (!agent || !title) return;
        const result = await run({ kind: "session.create", condition: null, target: {}, input: { title, agent_id: agent.id } });
        if (typeof result?.session_id === "string") open(result.session_id);
      }}>{copy.createSession}</Button>
      <Button onClick={cancel}>{copy.cancel}</Button>
    </div>
  </div>;
}
function SessionSettings({ session, scope }: { session: Session; scope?: Scope }) {
  const { copy, run, can } = useAutomation();
  const [edit, setEdit] = useState(false);
  const [value, setValue] = useState(session.title);
  const title = sharedText(value) ? clean(value, 120) : null;
  const active = session.state === "active";
  const target = { session_id: session.session_id };
  const condition = session.revision;
  if (session.role !== "owner") return null;
  return <div className="cw-row">
    {can("session.rename") && (!scope || scope.allowed.includes("session.rename")) && (edit ? <div className="cw-inset cw-stack">
      <Field label={copy.sessionName} value={value} set={setValue} invalid={value && !title ? copy.invalidText : undefined} />
      <div className="cw-row">
        <Button primary disabled={!title || title === session.title} onClick={async () => {
          if (await run({ kind: "session.rename", target, condition, input: { title } })) setEdit(false);
        }}>{copy.save}</Button>
        <Button onClick={() => setEdit(false)}>{copy.cancel}</Button>
      </div>
    </div> : <Button onClick={() => setEdit(true)}>{copy.rename}</Button>)}
    {can("session.archive") && (!scope || (active && scope.allowed.includes("session.archive")))
      && (active ? <Confirm label={copy.archive} action={copy.confirmArchive} danger
      onConfirm={() => run({ kind: "session.archive", condition, target, input: { archived: true } })}>
      {copy.archiveHint}
    </Confirm> : <Button onClick={() => run({ kind: "session.archive", condition, target, input: { archived: false } })}>
      {copy.restore}
    </Button>)}
  </div>;
}

function Feed({ sessionId, refresh, reset }: { sessionId?: string; refresh: () => void; reset: () => void }) {
  const { client, identify, copy } = useAutomation();
  const [error, setError] = useState(false);
  const update = useEffectEvent((gap: boolean) => gap ? reset() : refresh());
  useEffect(() => {
    if (error) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const path = sessionId ? "/sessions/" + encodeURIComponent(sessionId) + "/events" : "/session-events";
    let cursor = "";
    async function poll() {
      if (controller.signal.aborted || document.hidden) return;
      try {
        const events = await client.read(path + (cursor ? "?after=" + encodeURIComponent(cursor) : ""), SessionEvents, controller.signal);
        if (controller.signal.aborted) return;
        if (sessionId && events.items.some(e => e.session_id !== sessionId)) throw new Error("wrong_session");
        if (events.gap || (events.items.length && cursor !== events.cursor)) update(events.gap);
        cursor = events.cursor;
        timer = setTimeout(poll, sessionId ? 5000 : 15000);
      } catch (reason) {
        if (controller.signal.aborted) return;
        const failure = asFailure(reason);
        identify?.(failure);
        if (failure.state === "signed_out" || failure.state === "unavailable") update(true);
        setError(true);
      }
    }
    function schedule() {
      clearTimeout(timer);
      if (!document.hidden) timer = setTimeout(poll, 1500);
    }
    schedule();
    document.addEventListener("visibilitychange", schedule);
    return () => {
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener("visibilitychange", schedule);
    };
  }, [client, error, identify, sessionId]);
  return error ? <div role="alert" className="cw-alert cw-row">{copy.connectionLost}
    <Button onClick={() => { setError(false); refresh(); }}>{copy.refresh}</Button>
  </div> : null;
}

type View = { id: string; leave: () => void; reset: () => void; target?: Record<string, string> };

function SessionView(props: View) {
  const panel = useNextPanel();
  const { copy } = useAutomation();
  if (panel === undefined) return <div className="cw-row">
    <Button onClick={props.leave}>{copy.back}</Button><p role="status">{copy.loading}</p>
  </div>;
  if (!panel?.client.available("fresh_sessions")) return <OriginalSession {...props} />;
  return <ShareContext.Provider value={panel}><CheckedSession {...props} /></ShareContext.Provider>;
}

export function CheckedSession({ id, leave, reset, target }: View) {
  const { client, busy } = useShare();
  const { copy, epoch } = useAutomation();
  const query = useResource(id, async signal => {
    const path = "/sessions/" + part(id);
    const [detail, scope] = await Promise.all([client.original(path, signal), client.read(path + "/scope", signal)]);
    return verifySession(id, detail, scope);
  }, epoch);
  return <div className="cw-stack">
    <div className="cw-row cw-between">
      <Button disabled={busy} onClick={leave}>{copy.back}</Button>
      <Button disabled={busy || query.checking} onClick={query.reload}>{copy.refresh}</Button>
    </div>
    <ReadState query={query} />
    {query.data && <>
      <Feed sessionId={id} refresh={query.reload} reset={reset} />
      <SessionBody session={query.data.session} scope={query.data.scope ?? undefined} target={target}
        checking={query.checking} leave={leave} refresh={query.reload} />
    </>}
  </div>;
}

function OriginalSession({ id, leave, reset }: View) {
  const { copy } = useAutomation();
  const result = useRead("/sessions/" + encodeURIComponent(id), Session);
  const session = result.data?.session_id === id ? result.data : null;
  return <div className="cw-stack">
    <div className="cw-row cw-between">
      <Button onClick={leave}>{copy.back}</Button><Button onClick={result.reload}>{copy.refresh}</Button>
    </div>
    <Status query={result} />
    {result.data && !session && <p role="alert" className="cw-alert">{copy.unverified}</p>}
    {session && <>
      <Feed sessionId={id} refresh={result.reload} reset={reset} />
      <SessionBody session={session} leave={leave} refresh={result.reload} />
    </>}
  </div>;
}

function SessionBody({ session, leave, refresh, scope, target = {}, checking = false }: {
  session: Session; leave: () => void; refresh: () => void; scope?: Scope; target?: Record<string, string>; checking?: boolean;
}) {
  const { copy, locale } = useAutomation();
  const [issued, setCode] = useState<FreshInvite | null>(null);
  const invite = session.members.find(row => row.member_id === issued?.memberId);
  const expired = useExpired(invite?.expires_at ?? null);
  const current = invite ? invite.status === "invited" && !expired : issued?.previous === session.revision;
  const code = issued && current ? issued.fragment : null;
  const controls = <div className="cw-stack">
    {code !== null && session.role === "owner" && session.state === "active" && scope?.state !== "sealed"
      && <div className="cw-inset cw-stack" role="status">
        {code ? <>
          <p>{copy.privateCode}</p>
          <label className="cw-field">{copy.joinToken}<input autoComplete="off" readOnly value={code} onFocus={e => e.target.select()} /></label>
        </> : <p>{copy.lostInvite}</p>}
        <div><Button onClick={() => setCode(null)}>{copy.dismissInvite}</Button></div>
      </div>}
    <SessionSettings key={session.revision} session={session} scope={scope} />
    <SessionMembers session={session} onCode={setCode} leave={leave} scope={scope} />
  </div>;
  return <>
    <div className="cw-row">
      <h2 dir="auto">{session.title}</h2><span className="cw-badge">{copy[session.role]}</span>
      {session.state === "archived" && <span className="cw-badge">{copy.archived}</span>}
      <span className="cw-badge">{scope ? messages[locale][scope.state] : messages[locale].originalSession}</span>
    </div>
    {scope ? <FixedSession key={scope.session_id + "/" + scope.audience_ref} session={session} scope={scope}
      target={target} controls={controls} checking={checking} refresh={refresh} /> : <>
      <div className="cw-code">{copy.agent} · {session.agent_id}</div>
      <div className="cw-layout"><SessionTurns session={session} />{controls}</div>
    </>}
  </>;
}

export function SessionDirectory({ open, reset, workbench }: {
  open: (id: string) => void; reset: () => void; workbench?: boolean;
}) {
  const { copy, can } = useAutomation();
  const [create, setCreate] = useState(false);
  const [state, setState] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [agent, setAgent] = useState<NamedAgent | null>(null);
  const [selecting, setSelecting] = useState(false);
  const params = new URLSearchParams();
  if (agent) params.set("agent_id", agent.id);
  if (state) params.set("state", state);
  if (waiting) params.set("waiting", "true");
  const path = "/sessions" + (params.size ? "?" + params.toString() : "");
  const query = usePage(path, Sessions);
  return <div className="cw-stack">
    <Feed refresh={query.reload} reset={reset} />
    <div className="cw-row cw-between">
      {!workbench && can("session.create") && !create && <Button primary onClick={() => setCreate(true)}>{copy.newSession}</Button>}
      <Button onClick={query.reload}>{copy.refresh}</Button>
    </div>
    {can("session.create") && create && <NewSession open={open} cancel={() => setCreate(false)} />}
    <div className="cw-row">
      <label className="cw-field">{copy.sessionFilter}
        <select value={state} onChange={e => setState(e.target.value)}>
          <option value="">{copy.all}</option><option value="active">{copy.active}</option><option value="archived">{copy.archived}</option>
        </select>
      </label>
      <Check label={copy.waitingOnly} value={waiting} set={setWaiting} />
      {agent ? <>
        <span className="cw-muted">{agent.name} · <span className="cw-code">{agent.id}</span></span>
        <Button onClick={() => setAgent(null)}>{copy.allAgents}</Button>
      </> : <Button expanded={selecting} onClick={() => setSelecting(!selecting)}>{copy.filterAgent}</Button>}
    </div>
    {selecting && <AgentPicker selected={null} allowShared onSelect={selection => {
      setAgent(selection);
      setSelecting(false);
    }} />}
    <Status query={query} empty={copy.noSessions} />
    {query.data && <ul>
      {query.data.items.map(s => <li key={s.session_id} className="cw-row cw-strip cw-between">
        <div className="cw-row">
          <Button onClick={() => open(s.session_id)}>{s.title}</Button>
          <span className="cw-muted">{copy[s.role]}</span>
          {!agent && <Button label={copy.filterAgent + " · " + s.agent_id} onClick={() => {
            setAgent({ id: s.agent_id, name: copy.agent });
            setSelecting(false);
          }}>{copy.agent} · {s.agent_id.slice(0, 8)}…{s.agent_id.slice(-6)}</Button>}
          {s.state === "archived" && <span className="cw-badge">{copy.archived}</span>}
          {s.waiting && <span className="cw-badge">{copy.pendingReview}</span>}
        </div>
        <span className="cw-muted">{copy.updated} <Time value={s.updated_at} /></span>
      </li>)}
    </ul>}
    <Pager query={query} />
    <Applications />
  </div>;
}

export function SessionPanel({ initialId }: { initialId?: string } = {}) {
  const [selected, setSelected] = useState<string | null>(initialId ?? null);
  const [revision, setRevision] = useState(0);
  function reset() {
    setRevision(n => n + 1);
  }
  return selected ? <SessionView key={selected + revision} id={selected} leave={() => setSelected(null)} reset={reset} />
    : <SessionDirectory key={revision} open={setSelected} reset={reset} />;
}
