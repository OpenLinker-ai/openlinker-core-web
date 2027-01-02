"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "zod";

import { authHref } from "@/components/auth/callback-url";
import { Choice, OneTimeLink, Time, inviteURL, useExpiredAt, useInvitation } from "@/components/collaboration/ui";
import { AgentPreview, AlertSummary, ID, Natural, RestrictedGrant, RunSummary, SharedAgent, Text } from "@/lib/collaboration/contract";
import { PendingApplication, pendingApplications, pendingPath } from "@/lib/collaboration/sharing";
import { asFailure, discover, requestJSON, type Features } from "@/lib/collaboration/wire";
import type { Locale } from "@/lib/i18n";
import { sharingMessages } from "@/messages/agent-sharing";
import { collaborationMessages } from "@/messages/collaboration";

const preview = "/api/v1/collaboration/invitations/";
const shared = "/api/v1/collaboration/shared-agents";
const creator = (id:string) => "/api/v1/creator/agents/" + encodeURIComponent(id);
const ownerPath = (id:string) => creator(id) + "/owner-settings";
const collaboratorsPath = (id:string) => creator(id) + "/collaborators";
const ownerSettings = z.strictObject({ agent_id:ID, invitations_enabled:z.boolean(), offline_wait_seconds:Natural.optional() });
const issued = z.strictObject({ grant:RestrictedGrant,token:Text });
const grants = z.strictObject({ items:z.array(RestrictedGrant) });
const agents = z.strictObject({ items:z.array(SharedAgent) });
const runs = z.strictObject({ items:z.array(RunSummary) });
const alerts = z.strictObject({ items:z.array(AlertSummary) });
const isValid = (stamp:string) => Date.parse(stamp) > Date.now();

type Props = { locale:Locale };
type AgentProps = Props & { agentId:string };
type Viewer = Props & { jwt:string; account:string; on:boolean; signal:AbortSignal };
type Loaded<T> = { data:T | null; status:"loading"|"unavailable"|"retryable"|"signed_out"|"ready"; reload:()=>void };

function Sharing({ locale, quiet, path, children }: Props & {
  quiet?:boolean; path:string; children:(viewer:Viewer)=>ReactNode;
}) {
  const { data, status } = useSession();
  const jwt = !data?.authError ? data?.jwt : undefined;
  const account = data?.user?.id ?? "";
  const copy = collaborationMessages[locale];
  const t = sharingMessages[locale];
  const [current,setCurrent] = useState<{
    mode:Features["sharing"] | "error"; account:string; jwt?:string; signal:AbortSignal;
  } | null>(null);
  const [reload,setReload] = useState(0);
  const [shield,setShield] = useState(false);
  useEffect(() => {
    const session = new AbortController();
    const { signal } = session;
    let generation = 0;
    const hide = () => { generation++; setShield(true); };
    const refresh = () => {
      if (document.hidden) { hide(); return; }
      const own = ++generation;
      const set = (mode:Features["sharing"] | "error") => {
        if (own !== generation || signal.aborted) return;
        setCurrent({mode,account,jwt,signal});
        setShield(false);
      };
      void discover(signal).then(result => set(result.sharing),() => set("error"));
    };
    refresh();
    const timer = setInterval(refresh,30000);
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("pagehide",hide);
    window.addEventListener("pageshow",refresh);
    window.addEventListener("focus",refresh);
    return () => {
      clearInterval(timer);
      session.abort();
      document.removeEventListener("visibilitychange",refresh);
      window.removeEventListener("pagehide",hide);
      window.removeEventListener("pageshow",refresh);
      window.removeEventListener("focus",refresh);
    };
  }, [account,jwt,reload]);
  if (status === "loading" || !current || current.account !== account || current.jwt !== jwt || shield) {
    return quiet ? null : <p role="status">{copy.loading}</p>;
  }
  if (current.mode === "off") return quiet ? null : <p className="cw-muted" role="status">{t.disabledSite}</p>;
  if (current.mode === "error") return quiet ? null : <div className="cw-alert cw-row" role="alert">{copy.retryable}
    <button type="button" className="cw-button" onClick={() => setReload(n => n + 1)}>{copy.refresh}</button>
  </div>;
  if (!jwt || !account || status !== "authenticated") return quiet ? null :
    <Link className="cw-primary" prefetch={false} href={authHref("/login", path)}>{copy.login}</Link>;
  const on = current.mode === "on";
  return <div className="cw-stack" key={account + ":" + current.mode}>
    {!on && <div className="cw-alert" role="status">{t.paused}</div>}
    {children({locale,jwt,account,on,signal:current.signal})}
  </div>;
}

function useRemote<T>(viewer:Viewer,path:string | null,schema:z.ZodType<T>,token?:string,initial?:T):Loaded<T> {
  const { jwt, signal } = viewer;
  const seeded = initial !== undefined;
  const [epoch,setEpoch] = useState(0);
  const [result,setResult] = useState<{ path:string; signal:AbortSignal;data:T | null;status:Loaded<T>["status"] } | null>(
    () => path && initial !== undefined ? {path,signal,data:initial,status:"ready"} : null,
  );
  const reload = useCallback(() => setEpoch(v => v + 1),[]);
  useEffect(() => {
    if (!path || signal.aborted) return;
    const request = new AbortController();
    const current = AbortSignal.any([signal,request.signal]);
    let generation = 0;
    async function read() {
      if (!path || document.hidden || current.aborted) return;
      const own = ++generation;
      try {
        const data = await requestJSON(jwt,path,schema,{
          signal:current,status:200,...(token ? {method:"POST",body:{token}} as const : {}),
        });
        if (!current.aborted && own === generation) setResult({path,signal,data,status:"ready"});
      } catch (error) {
        if (current.aborted || own !== generation) return;
        const { state } = asFailure(error);
        setResult({path,signal,data:null,status:state === "unavailable" || state === "signed_out" ? state : "retryable"});
      }
    }
    const refresh = () => void read();
    if (!seeded || epoch > 0) refresh();
    const timer = token ? undefined : setInterval(refresh,30000);
    if (path === pendingPath) window.addEventListener("focus",refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus",refresh);
      request.abort();
    };
  }, [path,schema,jwt,epoch,signal,token,seeded]);
  if (!result || result.signal !== signal || result.path !== path || signal.aborted) return {data:null,status:"loading",reload};
  return {data:result.data,status:result.status,reload};
}

function FetchState({ locale, result }: Props & { result:Loaded<unknown> }) {
  const copy = collaborationMessages[locale];
  if (result.status === "ready") return null;
  if (result.status === "loading") return <p role="status">{copy.loading}</p>;
  return <div className="cw-alert cw-row" role="alert">
    {result.status === "unavailable" ? copy.unavailable : result.status === "signed_out" ? copy.signedOut : copy.retryable}
    <button type="button" className="cw-button" onClick={result.reload}>{copy.refresh}</button>
  </div>;
}

function useMutation(viewer:Viewer,recheck:()=>void) {
  const lock = useRef(false);
  const [busy,setBusy] = useState(false);
  const [failed,setFailed] = useState(false);
  async function change(action:()=>Promise<void>) {
    if (lock.current || viewer.signal.aborted) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    try { await action(); }
    catch { setFailed(true); }
    finally {
      lock.current = false;
      if (!viewer.signal.aborted) { setBusy(false); recheck(); }
    }
  }
  return {busy,change,error:failed && <p role="alert" className="cw-alert">{sharingMessages[viewer.locale].ambiguous}</p>};
}

function useApplications(viewer:Viewer,initial?:PendingApplication) {
  const schema = useMemo(() => pendingApplications(viewer.account),[viewer.account]);
  return useRemote(viewer,pendingPath,schema,undefined,initial ? {items:[initial]} : undefined);
}

function Application({ locale, item }: Props & { item:PendingApplication }) {
  const copy = collaborationMessages[locale];
  const t = sharingMessages[locale];
  const expired = useExpiredAt(item.expires_at);
  if (expired) return <p className="cw-muted" role="status">{t.expired}</p>;
  return <article className="cw-strip cw-stack">
    <div className="cw-row">
      <span className="cw-badge">{t[item.role]}</span>
      <span>{t.applicationId} · <span className="cw-code">{item.id}</span></span>
    </div>
    <div className="cw-row">
      <span>{copy.applicant} · <strong className="cw-code">{item.applicant_id}</strong></span>
      <span>{copy.codeShort} · <strong className="cw-code">{item.short_code}</strong></span>
    </div>
    <span className="cw-muted">{copy.expires} <Time locale={locale} stamp={item.expires_at}/></span>
  </article>;
}

function Applications({ locale, result }: Props & { result:ReturnType<typeof useApplications> }) {
  const t = sharingMessages[locale];
  if (!result.data) return <FetchState locale={locale} result={result}/>;
  if (!result.data.items.length) return null;
  return <section className="cw-stack" aria-label={t.pending}>
    <h2>{t.pending}</h2>
    <p>{t.pendingHelp}</p>
    {result.data.items.map(item => <Application locale={locale} item={item} key={item.id}/>)}
  </section>;
}

function InvitationStatus({ viewer, initial, error }: { viewer:Viewer; initial?:PendingApplication; error:ReactNode }) {
  const { locale } = viewer;
  const result = useApplications(viewer,initial);
  const t = sharingMessages[locale];
  return <div className="cw-stack">
    {error}
    {initial && result.data?.items.some(item => item.id === initial.id) && <p role="status">{t.registered}</p>}
    <Applications locale={locale} result={result}/>
    {result.data?.items.length === 0 && !error && <p className="cw-muted" role="status">{initial ? collaborationMessages[locale].empty : t.missing}</p>}
    <div className="cw-row">
      {result.data && <button type="button" className="cw-button" onClick={result.reload}>{collaborationMessages[locale].refresh}</button>}
      <Link className="cw-link" href="/hub/shared" prefetch={false}>{t.shared}</Link>
    </div>
  </div>;
}

function ApplyAgent({ viewer, token, clear }: { viewer:Viewer; token:string; clear:()=>void }) {
  const { locale, jwt, on, account, signal } = viewer;
  const copy = collaborationMessages[locale];
  const t = sharingMessages[locale];
  const [confirmed,setConfirmed] = useState(false);
  const [grant,setGrant] = useState<PendingApplication>();
  const { busy, change, error } = useMutation(viewer,clear);
  const result = useRemote(viewer, on && token ? preview + "preview" : null,AgentPreview,token);
  const agent = result.data;
  const expired = useExpiredAt(agent?.expires_at);
  useEffect(() => {
    if (token && result.status === "unavailable") clear();
  },[token,result.status,clear]);
  if (grant || !token || !on) return <InvitationStatus viewer={viewer} initial={grant} error={error}/>;
  if (expired) return <p className="cw-muted" role="status">{t.expired}</p>;
  if (!agent) return <FetchState locale={locale} result={result}/>;
  const apply = async () => {
    if (!confirmed || !isValid(agent.expires_at)) throw new Error("invalid_invitation");
    const response = await requestJSON(jwt,preview + "apply",RestrictedGrant,{method:"POST",body:{token},status:200,signal});
    if (response.agent_id !== agent.agent_id || response.role !== agent.role || response.status !== "pending") throw new Error("invalid_grant");
    setGrant(PendingApplication.parse({id:response.id, role:response.role, applicant_id:account,
      short_code:response.short_code, expires_at:response.expires_at}));
  };
  return <div className="cw-stack">
    <h2>{agent.name}</h2>
    <div className="cw-row">
      <span className="cw-badge">{t[agent.role]}</span>
      <span className="cw-muted">{copy.expires} <Time stamp={agent.expires_at} locale={locale}/></span>
    </div>
    <span>{copy.applicant} · <span className="cw-code">{account}</span></span>
    {agent.role === "manager" && <p>{t.roleHelp}</p>}
    <label className="cw-check"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}/>{t.applicantHelp}</label>
    <div><button type="button" className="cw-primary" disabled={!confirmed || busy} onClick={() => void change(apply)}>{t.apply}</button></div>
  </div>;
}

export function AgentInvite({ locale }:Props) {
  const { token,clear } = useInvitation("/invite");
  return <div className="cw cw-stack"><section className="cw-stack cw-panel">
    <h1>{sharingMessages[locale].invite}</h1>
    <Sharing locale={locale} path="/invite">{viewer => token !== null && <ApplyAgent viewer={viewer} token={token} clear={clear}/>}</Sharing>
  </section></div>;
}

const ownerLink = (id:string) => "/hub/agents/" + encodeURIComponent(id);

function Setting({ viewer, agentId }: { viewer:Viewer; agentId:string }) {
  const { locale, jwt, on, signal } = viewer;
  const t = sharingMessages[locale];
  const copy = collaborationMessages[locale];
  const settings = useRemote(viewer,ownerPath(agentId),ownerSettings);
  const [endpoint,setEndpoint] = useState(false);
  const [isolation,setIsolation] = useState(false);
  const [confirm,setConfirm] = useState(false);
  const { busy, change, error } = useMutation(viewer,settings.reload);
  const save = (enabled:boolean) => change(async() => {
    setConfirm(false);
    if (enabled && (!endpoint || !isolation || !on)) return;
    const body = enabled ? {invitations_enabled:true,risks_confirmed:true} : {invitations_enabled:false};
    const response = await requestJSON(jwt,ownerPath(agentId),ownerSettings,{method:"PUT",body,status:200,signal});
    if (response.agent_id !== agentId || response.invitations_enabled !== enabled) throw new Error("invalid_setting");
    setEndpoint(false);
    setIsolation(false);
  });
  if (!settings.data) return <FetchState locale={locale} result={settings}/>;
  if (settings.data.agent_id !== agentId) return <p role="alert">{copy.retryable}</p>;
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between"><h2>{t.sharing}</h2>
      <Link className="cw-link" prefetch={false} href={ownerLink(agentId) + "/collaborators"}>{t.people}</Link>
    </div>
    {error}
    {settings.data.invitations_enabled ? <div className="cw-row">
      <span className="cw-badge">{t.enabled}</span>
      <button type="button" className="cw-danger" disabled={busy} onClick={() => setConfirm(true)}>{t.off}</button>
      {confirm && <Choice label={t.confirmOff} cancel={copy.cancel} accept={() => void save(false)} disabled={busy} danger dismiss={() => setConfirm(false)}>
        <p>{t.offHelp}</p>
      </Choice>}
    </div> : on ? <>
      <label className="cw-check"><input type="checkbox" checked={endpoint} onChange={e => setEndpoint(e.target.checked)}/>{t.enabledHelp}</label>
      <label className="cw-check"><input type="checkbox" checked={isolation} onChange={e => setIsolation(e.target.checked)}/>{t.isolationHelp}</label>
      <div><button type="button" className="cw-primary" disabled={busy || !endpoint || !isolation} onClick={() => void save(true)}>{t.on}</button></div>
    </> : <p>{t.disabled}</p>}
  </section>;
}

export function InvitationSetting({ locale, agentId }: AgentProps) {
  return <div className="cw mt-6 empty:hidden">
    <Sharing locale={locale} quiet path={ownerLink(agentId) + "/settings"}>
      {viewer => <Setting viewer={viewer} agentId={agentId} key={agentId}/>}
    </Sharing>
  </div>;
}

type Decision = "confirm"|"decline"|"revoke";

function GrantCard({ viewer, grant, reload }: { viewer:Viewer; grant:RestrictedGrant; reload:()=>void }) {
  const { locale, jwt, on, signal } = viewer;
  const copy = collaborationMessages[locale];
  const t = sharingMessages[locale];
  const [verified,setVerified] = useState(false);
  const [confirm,setConfirm] = useState<Decision | null>(null);
  const { busy, change, error } = useMutation(viewer,reload);
  const pending = grant.status === "pending";
  const expired = useExpiredAt(pending || grant.status === "invited" ? grant.expires_at : null);
  if (expired) return <article className="cw-strip cw-row">
    <span className="cw-badge">{t.expired}</span>
    <button type="button" className="cw-link" onClick={reload}>{copy.refresh}</button>
  </article>;
  const expected = {confirm:"active",decline:"declined",revoke:"revoked"};
  const decide = (action:Decision) => change(async () => {
    setConfirm(null);
    if (action === "confirm" && (!verified || !pending || !on || !grant.applicant || !isValid(grant.expires_at))) throw new Error("invalid_grant");
    const response = await requestJSON(jwt,collaboratorsPath(grant.agent_id) + "/" + encodeURIComponent(grant.id) + "/" + action,RestrictedGrant,{
      method:"POST", body:{version:grant.version}, status:200, signal,
    });
    if (response.id !== grant.id || response.agent_id !== grant.agent_id || response.version <= grant.version
      || response.status !== expected[action] || response.role !== grant.role) throw new Error("invalid_grant");
  });
  const subject = grant.applicant && <div className="cw-stack">
    <div className="cw-row">
      <strong>{grant.applicant.name || t.applicant}</strong>
      <span className="cw-code">{grant.applicant.id}</span>
      <span>{grant.applicant.email}</span>
      {pending && <span className="cw-muted">{t.emailWarning}</span>}
    </div>
    {pending && <p>{copy.codeShort} · <strong className="cw-code">{grant.short_code}</strong></p>}
  </div>;
  return <article className="cw-strip cw-stack">
    <div className="cw-row cw-between">
      <div className="cw-row">
        <span className="cw-badge">{t[grant.status]}</span><strong>{t[grant.role]}</strong>
        <span className="cw-code">{grant.id}</span>
      </div>
      <Time locale={locale} stamp={grant.created_at}/>
    </div>
    {subject}
    {(pending || grant.status === "invited") && <p className="cw-muted">{copy.expires} <Time stamp={grant.expires_at} locale={locale}/></p>}
    {on && pending && subject && <label className="cw-check">
      <input data-verify={grant.id} type="checkbox" checked={verified} onChange={e => setVerified(e.target.checked)}/>{t.verify}
    </label>}
    {grant.stop_status && <p role="status" className="cw-muted">{t[grant.stop_status]}</p>}
    <div className="cw-row">
      {on && pending && subject && <button type="button" className="cw-primary" disabled={!verified || busy} onClick={() => void decide("confirm")}>{t.confirm}</button>}
      {pending && <button type="button" className="cw-danger" disabled={busy} onClick={() => setConfirm("decline")}>{t.reject}</button>}
      {(grant.status === "active" || grant.status === "invited") && <button type="button" className="cw-danger" disabled={busy} onClick={() => setConfirm("revoke")}>
        {grant.status === "active" ? t.revoke : copy.revoke}
      </button>}
    </div>
    {confirm && <Choice label={confirm === "decline" ? t.confirmReject : grant.status === "active" ? t.confirmRevoke : copy.confirmRevoke}
      cancel={copy.cancel} accept={() => void decide(confirm)} danger disabled={busy} dismiss={() => setConfirm(null)}>
      <strong>{t[grant.role]}</strong>
      {subject}
      <span className="cw-code">{grant.id}</span>
      {grant.status === "active" && <p>{t.revokeHelp}</p>}
    </Choice>}
    {error}
  </article>;
}

function GrantList({ viewer, agentId }: { viewer:Viewer; agentId:string }) {
  const { locale, jwt, on, signal } = viewer;
  const copy = collaborationMessages[locale];
  const t = sharingMessages[locale];
  const result = useRemote(viewer,collaboratorsPath(agentId),grants);
  const setting = useRemote(viewer,on ? ownerPath(agentId) : null,ownerSettings);
  const [role,setRole] = useState<"manager"|"caller">("caller");
  const [link,setLink] = useState<{url:string;grant:RestrictedGrant} | null>(null);
  const expired = useExpiredAt(link?.grant.expires_at);
  const activeLink = link && !expired && !result.data?.items.some(row => row.id === link.grant.id && row.status !== "invited");
  const { busy, change, error } = useMutation(viewer,result.reload);
  const invite = () => change(async() => {
    if (!on || !setting.data?.invitations_enabled || setting.data.agent_id !== agentId) return;
    const response = await requestJSON(jwt,collaboratorsPath(agentId) + "/invitations",issued,{method:"POST",body:{role},status:201,signal});
    if (response.grant.agent_id !== agentId || response.grant.role !== role || response.grant.status !== "invited") throw new Error("invalid_grant");
    setLink({url:inviteURL("/invite",response.token),grant:response.grant});
  });
  return <>
    {on && <section className="cw-panel cw-stack">
      <h2>{t.sharing}</h2>
      {error}
      {activeLink && <OneTimeLink locale={locale} link={link.url} close={() => setLink(null)}/>}
      <FetchState locale={locale} result={setting}/>
      {setting.data && setting.data.agent_id === agentId && (setting.data.invitations_enabled ? <>
        <p className="cw-muted">{t.roleHelp}</p>
        <div className="cw-row">
          {(["caller","manager"] as const).map(r => <label className="cw-check" key={r}>
            <input type="radio" name="role" value={r} checked={role === r} onChange={() => setRole(r)}/>{t[r]}
          </label>)}
          <button type="button" className="cw-primary" disabled={busy || Boolean(activeLink)} onClick={() => void invite()}>{copy.issue}</button>
        </div>
      </> : <p>{t.disabled}</p>)}
      <Link className="cw-link" prefetch={false} href={ownerLink(agentId) + "/settings"}>{t.settings}</Link>
    </section>}
    <section className="cw-panel cw-stack">
      <div className="cw-row cw-between">
        <h2>{t.people}</h2>
        <button type="button" className="cw-link" onClick={result.reload}>{copy.refresh}</button>
      </div>
      <FetchState locale={locale} result={result}/>
      {result.data?.items.length === 0 && <p className="cw-empty">{copy.empty}</p>}
      {result.data?.items.every(g => g.agent_id === agentId)
        ? result.data.items.map(g => <GrantCard key={g.id + ":" + g.version} viewer={viewer} grant={g} reload={result.reload}/>)
        : result.data && <p role="alert">{copy.retryable}</p>}
    </section>
  </>;
}

export function Collaborators({ locale, agentId }:AgentProps) {
  return <div className="cw cw-stack">
    <Sharing locale={locale} path={ownerLink(agentId) + "/collaborators"}>
      {viewer => <GrantList viewer={viewer} agentId={agentId} key={agentId}/>}
    </Sharing>
  </div>;
}

function Summary({ viewer, agent }: { viewer:Viewer; agent:SharedAgent }) {
  const { locale } = viewer;
  const copy = collaborationMessages[locale];
  const t = sharingMessages[locale];
  const [view,setView] = useState<"runs"|"alerts"|null>(null);
  const path = shared + "/" + encodeURIComponent(agent.id);
  const activity = useRemote(viewer,view === "runs" ? path + "/runs" : null,runs);
  const incidents = useRemote(viewer,view === "alerts" ? path + "/alerts" : null,alerts);
  const result = view === "runs" ? activity : incidents;
  return <div className="cw-stack">
    <div className="cw-row">
      {(["runs","alerts"] as const).map(name => <button type="button" className="cw-button" aria-expanded={name === view}
        onClick={() => setView(name === view ? null : name)} key={name}>{t[name]}</button>)}
    </div>
    {view && <div className="cw-inset">
      <FetchState locale={locale} result={result}/>
      {result.data?.items.length === 0 && <p className="cw-empty">{copy.empty}</p>}
      {view === "runs" && activity.data?.items.map((row,i) => <div key={i} className="cw-row cw-strip">
        <span className="cw-badge">{Object.hasOwn(t,row.status) ? t[row.status as keyof typeof t] : row.status}</span>
        <span>{t.callerId} <span className="cw-code">{row.caller_id}</span></span>
        {row.started_at && <Time locale={locale} stamp={row.started_at}/>}
        {row.finished_at && <Time locale={locale} stamp={row.finished_at}/>}
        {row.duration_ms != null && <span>{row.duration_ms} ms</span>}
        {row.error_code && <span className="cw-code">{row.error_code}</span>}
      </div>)}
      {view === "alerts" && incidents.data?.items.map((row,i) => <div key={i} className="cw-row cw-strip">
        <span className="cw-badge">{row.recovered ? t.recovered : t.abnormal}</span><span>{row.alert_type}</span>
        <Time locale={locale} stamp={row.created_at}/>
        {row.recovered_at && <Time locale={locale} stamp={row.recovered_at}/>}
        <span>{t.occurrences} · {row.occurrence_count}</span>
      </div>)}
    </div>}
  </div>;
}

function AgentList({ viewer }: { viewer:Viewer }) {
  const { locale } = viewer;
  const t = sharingMessages[locale];
  const copy = collaborationMessages[locale];
  const result = useRemote(viewer,shared,agents);
  const applications = useApplications(viewer);
  return <section className="cw-stack">
    <div className="cw-row cw-between"><h1>{t.shared}</h1>
      <button type="button" className="cw-button" onClick={() => { result.reload(); applications.reload(); }}>{copy.refresh}</button>
    </div>
    <Applications locale={locale} result={applications}/>
    <FetchState locale={locale} result={result}/>
    {result.data?.items.length === 0 && applications.data?.items.length === 0 && <p className="cw-panel cw-empty">{copy.empty}</p>}
    {result.data?.items.map(agent => <article className="cw-panel cw-stack" key={agent.grant_id + ":" + agent.grant_version}>
      <div className="cw-row cw-between">
        <div className="cw-row">
          <h2>{agent.name}</h2>
          <span className="cw-badge">{t[agent.role]}</span>
          {agent.connection_status && <span className="cw-muted">
            {Object.hasOwn(t,agent.connection_status) ? t[agent.connection_status as keyof typeof t] : agent.connection_status}
          </span>}
        </div>
        {agent.can_run ? <Link className="cw-primary" href={"/playground/" + encodeURIComponent(agent.slug)} prefetch={false}>{t.opened}</Link>
          : <span className="cw-muted">{t.waiting}</span>}
      </div>
      <p className="cw-plain">{agent.description}</p>
      {agent.role === "manager" && <Summary agent={agent} viewer={viewer}/>}
    </article>)}
  </section>;
}

export function SharedAgents({ locale }:Props) {
  return <div className="cw cw-stack">
    <Sharing locale={locale} path="/hub/shared">{viewer => <AgentList viewer={viewer}/>}</Sharing>
  </div>;
}
