"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import {
  createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode,
} from "react";
import type { z } from "zod";

import { WorkClient, WorkError, type Command, type Ticket, type TicketRef } from "@/lib/collaboration/client";
import { AccessPage, Capabilities } from "@/lib/collaboration/contract";
import { homePath, itemPath } from "@/lib/collaboration/model";
import { clearReceipts, receiptStore } from "@/lib/collaboration/recovery";
import { asFailure, discover, record, workFeatures, type Features } from "@/lib/collaboration/wire";
import type { Locale } from "@/lib/i18n";
import { collaborationMessages, stateName } from "@/messages/collaboration";
import { createDeliveryMemory, deliveryLogin, type DeliveryMemory } from "./delivery-memory";

type RunOptions = { refresh?: boolean; onUncertain?: (intent:string) => void };
type ContextValue = {
  locale: Locale;
  copy: typeof collaborationMessages.en;
  caps: Capabilities;
  features: Features;
  control: AccessPage | null;
  client: WorkClient;
  busy: boolean;
  shielded: boolean;
  delivery: DeliveryMemory;
  epoch: number;
  refresh: () => void;
  watch: (read:Promise<void>) => () => void;
  run: (command: Command, options?: RunOptions) => Promise<Record<string,unknown> | null>;
  recoveredCreation: { intent:string; id:string } | null;
  identify: (error: WorkError) => void;
  available: (name: string, existing?: boolean) => boolean;
};
const WorkContext = createContext<ContextValue | null>(null);

type PrivateContextValue = Pick<ContextValue, "locale" | "features" | "epoch" | "busy" | "watch" | "identify">;
const PrivateContext = createContext<PrivateContextValue | null>(null);

export function useWork(scope: "private"): PrivateContextValue;
export function useWork(): ContextValue;
export function useWork(scope?: "private") {
  const context = useContext(WorkContext);
  const privateContext = useContext(PrivateContext);
  if (scope === "private" && privateContext) return privateContext;
  if (!context) throw new Error("Work context required");
  return context;
}

const retryDelays = [1, 2, 4, 8, 15];
type PrivateBinding = {
  jwt: string; signal: AbortSignal; features: Features; identity: string;
};
type Binding = PrivateBinding & { caps: Capabilities; control: AccessPage | null; client: WorkClient; personal: boolean };
type Options = { locale: Locale; quiet?: boolean; children: ReactNode; receipts?: boolean; deliveryItem?: string }
  & ({ access?: boolean; interactions?: false; personal?: false } | { access?: never; interactions: true; personal?: never }
    | { access?: never; interactions?: never; personal: true });

function SignIn({ locale, path }: { locale: Locale; path: string }) {
  const copy = collaborationMessages[locale];
  return <div className="cw-panel cw-stack" role="alert">
    <p>{copy.signedOut}</p>
    <div><Link className="cw-primary" prefetch={false} href={"/login?reauth=1&callbackUrl=" + encodeURIComponent(path)}>{copy.login}</Link></div>
  </div>;
}

function allowedFeatures(caps: Capabilities, features: Features) {
  const enabled = new Set([
    "items", ...features.extensions, ...(features.notices ? ["notices"] : []),
    ...(features.sources ? ["sources"] : []), ...(features.jointSources ? ["p1_sources"] : []),
  ]);
  return { ...caps, features: caps.features.filter(name => enabled.has(name)) };
}

async function loadBinding(jwt: string, access: boolean, signal: AbortSignal, interactions: boolean, personal: boolean, account?: string, receipts = false): Promise<PrivateBinding | Binding> {
  if (interactions) {
    const features = await discover(signal);
    if (!receipts && !features.extensions.includes("interactions")) throw new WorkError("unavailable", "blocked");
    const identity = JSON.stringify(["private",account,features.extensions.includes("interactions"),features.finishing.includes("interactions")]);
    return { jwt, signal, features, identity };
  }
  const initial = new WorkClient({ jwt, window: "", access, signal });
  let caps: Capabilities;
  let control: AccessPage | null = null;
  let features = workFeatures(null);
  if (access) {
    control = await initial.read("/terms", AccessPage, signal);
    caps = { ...control, mode: "drain", features: [], allowed_actions: ["access.end"] };
  } else {
    features = await discover(signal);
    if (features.mode === "off") throw new WorkError("unavailable", "blocked");
    if (personal && !features.extensions.includes("plans")) throw new WorkError("unavailable", "blocked");
    const current = await initial.read(personal ? "/personal-plans/capabilities" : "/capabilities", Capabilities, signal);
    if (current.mode !== features.mode || !current.features.includes(personal ? "plans" : "items")) throw new WorkError("unavailable", "blocked");
    if (personal && (current.features.length !== 1 || current.allowed_actions.length !== 2 ||
        !current.allowed_actions.includes("plan.disable") || !current.allowed_actions.includes("plan.delete"))) {
      throw new WorkError("unavailable","blocked");
    }
    caps = allowedFeatures(current,features);
  }
  if (!caps.intent_window || Date.parse(caps.window_expires_at) <= Date.now()) throw new WorkError("retryable");
  const identity = JSON.stringify([caps.deployment, caps.account_ref, caps.login_version, caps.mode, caps.features, caps.allowed_actions, features.finishing]);
  const client = new WorkClient({ jwt, access, window: caps.intent_window, signal });
  return { jwt, signal, caps, client, identity, features, control, personal };
}

export function WorkProvider({ locale, access = false, interactions = false, personal = false, quiet = false, receipts = false, deliveryItem, children }: Options) {
  const { data, status } = useSession();
  const jwt = !data?.authError ? data?.jwt : undefined;
  const copy = collaborationMessages[locale];
  const [binding, setBinding] = useState<PrivateBinding | Binding | null>(null);
  const [error, setError] = useState<WorkError | null>(null);
  const [reload, setReload] = useState(0);
  const [hidden, setHidden] = useState(false);
  const [offline, setOffline] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const container = useRef<HTMLDivElement>(null);
  const account = data?.user?.id;
  const [delivery] = useState(createDeliveryMemory);
  const session = useMemo(() => deliveryLogin(jwt), [jwt]);
  useEffect(() => () => delivery.revoke(), [delivery, account, session, status]);
  useEffect(() => () => delivery.clear(), [delivery, deliveryItem]);
  const reads = useRef(new Set<Promise<void>>());
  const shieldVersion = useRef(0);
  const [resumeVersion,setResumeVersion] = useState(0);
  const invalidateShield = useCallback(() => { shieldVersion.current += 1; },[]);
  const watch = useCallback((read:Promise<void>) => {
    const pending = reads.current;
    pending.add(read);
    const release = () => { pending.delete(read); };
    void read.then(release,release);
    return release;
  },[]);
  useEffect(() => {
    if (!resumeVersion) return;
    let active = true;
    Promise.allSettled([...reads.current]).then(() => {
      if (active && shieldVersion.current === resumeVersion && !document.hidden) {
        setHidden(false);
        if (container.current) container.current.hidden = false;
      }
    });
    return () => { active = false; };
  },[resumeVersion]);
  useEffect(() => {
    if (status === "unauthenticated" || data?.authError) clearReceipts();
  },[status,data?.authError]);
  const returnPath = interactions ? "/my/agent-requests" : access ? "/my/collaboration-access" : homePath;
  const identify = useCallback((failure: WorkError) => {
    if (failure.state === "signed_out" || failure.reason === "forbidden" || failure.reason === "blocked") {
      delivery.revoke();
      setError(failure);
      if (!interactions || failure.state === "signed_out") clearReceipts();
      setBinding(null);
    }
  }, [interactions, delivery]);
  const refresh = useCallback(() => setEpoch(n => n + 1), []);

  useEffect(() => {
    if (!jwt || status !== "authenticated") return;
    let session = new AbortController();
    let disconnected = window.navigator.onLine === false;
    let ended = false;
    let sequence = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function shield() {
      invalidateShield();
      if (container.current) container.current.hidden = true;
      setHidden(true);
      clearTimeout(timer);
      sequence++;
    }
    async function load(mask: boolean) {
      if (session.signal.aborted || disconnected || ended || document.hidden || !jwt) return;
      if (mask) shield();
      const mine = ++sequence;
      clearTimeout(timer);
      try {
        const current = await loadBinding(jwt, access, session.signal, interactions, personal, account, receipts);
        if (mine !== sequence || session.signal.aborted || document.hidden) return;
        if ("caps" in current) delivery.authorize(jwt, account, current.caps);
        const keepUntil = Date.now() + 120000;
        setBinding(previous => previous && "caps" in previous && "caps" in current && !previous.signal.aborted
          && previous.identity === current.identity && previous.jwt === current.jwt
          && Date.parse(previous.caps.window_expires_at) > keepUntil
          ? (access ? {...previous,control:current.control} : previous) : current);
        setError(null);
        refresh();
      } catch (failure) {
        if (mine !== sequence || session.signal.aborted) return;
        const fault = asFailure(failure);
        if (fault.state !== "retryable" || fault.status === 410) delivery.revoke();
        if (fault.state === "signed_out" || fault.reason === "forbidden") clearReceipts();
        setBinding(null);
        setError(fault);
      } finally {
        if (mine === sequence && !session.signal.aborted) {
          if (mask) setResumeVersion(shieldVersion.current);
          else setHidden(false);
          timer = setTimeout(() => void load(false), 30000 + Math.random() * 3000);
        }
      }
    }
    const resume = () => { if (!document.hidden) void load(true); };
    const visibility = () => document.hidden ? shield() : resume();
    const disconnect = () => {
      disconnected = true;
      shield();
      session.abort();
      setBinding(null);
      setOffline(true);
    };
    const reconnect = () => {
      if (ended) return;
      disconnected = false;
      session.abort();
      session = new AbortController();
      setOffline(false);
      resume();
    };
    const logout = () => {
      ended = true;
      delivery.revoke();
      shield();
      session.abort();
      clearReceipts();
      setBinding(null);
      setError(new WorkError("signed_out"));
    };
    if (disconnected) queueMicrotask(() => { if (!session.signal.aborted) disconnect(); });
    else void load(false);
    window.addEventListener("offline", disconnect);
    window.addEventListener("online", reconnect);
    window.addEventListener("openlinker:logout", logout);
    window.addEventListener("openlinker:session-ended", logout);
    window.addEventListener("pagehide",shield);
    window.addEventListener("pageshow",resume);
    window.addEventListener("focus",resume);
    document.addEventListener("visibilitychange",visibility);
    return () => {
      sequence++;
      invalidateShield();
      session.abort();
      clearTimeout(timer);
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("online", reconnect);
      window.removeEventListener("openlinker:logout", logout);
      window.removeEventListener("openlinker:session-ended", logout);
      window.removeEventListener("pagehide",shield);
      window.removeEventListener("pageshow",resume);
      window.removeEventListener("focus",resume);
      document.removeEventListener("visibilitychange",visibility);
    };
  }, [jwt, account, status, access, interactions, personal, receipts, reload, refresh, invalidateShield, delivery]);

  if (offline) return quiet ? null : <p className="cw-alert" role="status">{copy.offline}</p>;
  if (status === "loading" || (jwt && !binding && !error)) {
    return quiet ? null : <p role="status" className="cw-muted">{copy.loading}</p>;
  }
  if (!jwt || status !== "authenticated" || error?.state === "signed_out") {
    return quiet ? null : <SignIn locale={locale} path={returnPath} />;
  }
  if (error) {
    if (quiet && error.reason === "blocked") return null;
    return <div role="alert" className="cw-stack cw-panel">
      <p>{error.reason === "blocked" ? (interactions ? copy.requestsDisabled : copy.blocked) : error.state === "unavailable" ? copy.unavailable : copy.retryable}</p>
      {access && <p className="cw-muted">{copy.accessHelp}</p>}
      <div className="cw-row">
        <button className="cw-button" onClick={() => setReload(n => n + 1)}>{copy.refresh}</button>
        {!access && !interactions && <Link href="/my/collaboration-access" className="cw-link" prefetch={false}>{copy.access}</Link>}
        {!access && !interactions && !personal && error.state === "unavailable" && error.reason !== "blocked" &&
          <Link href={homePath + "?view=personal-plans"} className="cw-link" prefetch={false}>{copy.personalPlans}</Link>}
      </div>
    </div>;
  }
  if (!binding || binding.jwt !== jwt || binding.signal.aborted) return null;
  if (!("caps" in binding)) return interactions ? <div ref={container} hidden={hidden} className="cw-stack">
    <PrivateContext.Provider key={binding.identity} value={{locale,features:binding.features,epoch,busy:hidden,watch,identify}}>
      {children}
    </PrivateContext.Provider>
  </div> : null;
  if (interactions || Boolean(binding.control) !== access || binding.personal !== personal) return null;
  return <div ref={container} hidden={hidden} className="cw-stack">
    <BoundWorkspace key={binding.identity} {...{ locale, binding, epoch, refresh, identify, hidden, quiet, watch, delivery }}>{children}</BoundWorkspace>
  </div>;
}

type BoundProps = {
  locale: Locale; binding: Binding; epoch: number; refresh: () => void;
  delivery: DeliveryMemory;
  identify: (error: WorkError) => void; hidden: boolean; quiet: boolean; watch:ContextValue["watch"]; children: ReactNode;
};
function BoundWorkspace({ locale, binding, epoch, refresh, identify, hidden, quiet, watch, delivery, children }: BoundProps) {
  const { caps, features, client, control } = binding;
  const copy = collaborationMessages[locale];
  const [message, setMessage] = useState("");
  const [recoveredCreation,setRecoveredCreation] = useState<ContextValue["recoveredCreation"]>(null);
  const [failure, setFailure] = useState<WorkError | null>(null);
  const store = useMemo(() => receiptStore(caps,Boolean(control),binding.personal),[caps,control,binding.personal]);
  const [receipts, setReceipts] = useState(store.read);
  const [focused, setFocused] = useState<string | null>(() => receipts[0]?.intent_id ?? null);
  const pending = receipts.find(row => row.intent_id === focused);
  const poll = useRef({intent:"",index:0});
  const [retryAt, setRetryAt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const lock = useRef(false);
  const active = useRef(true);
  const available = useCallback((name: string, existing = false) =>
    caps.features.includes(name) && (existing || (caps.mode === "on" && !features.finishing.includes(name))), [caps, features]);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    if (!retryAt) return;
    const timer = setTimeout(() => setRetryAt(0),Math.min(2147483647,Math.max(0,retryAt - Date.now())));
    return () => clearTimeout(timer);
  },[retryAt]);

  const run = useCallback(async (command: Command, options?: RunOptions) => {
    if (lock.current || pending || hidden || Date.now() < retryAt || !active.current) return null;
    const duplicate = receipts.find(ref => client.conflicts(ref,command));
    if (duplicate) {
      setFocused(duplicate.intent_id);
      return null;
    }
    lock.current = true;
    if (command.kind === "delivery.submit") delivery.clear();
    setBusy(true);
    setFailure(null);
    setMessage("");
    setRecoveredCreation(null);
    let original = "";
    try {
      const result = await client.send(command, ref => {
        original = ref.intent_id;
        store.remember(ref);
      });
      store.forget(original);
      if (!active.current) return null;
      const value = result.result;
      if (command.kind !== "delivery.preview") {
        setMessage(value.outcome === "recorded" ? copy.voted : copy.committed + " · " + stateName(result.kind,locale) + " · " + result.op_ref);
        if (options?.refresh !== false) refresh();
      }
      return value;
    } catch (error) {
      const failure = asFailure(error);
      if (failure.state !== "uncertain") store.forget(original);
      if (!active.current) return null;
      identify(failure);
      if (failure.state === "uncertain" && failure.ticket) {
        options?.onUncertain?.(failure.ticket.intent_id);
        setReceipts(store.read());
        setFocused(failure.ticket.intent_id);
      } else if (failure.state === "unavailable" || failure.state === "rejected") {
        refresh();
      }
      if (failure.retryAfter) setRetryAt(Date.now() + failure.retryAfter * 1000);
      setFailure(failure);
      return null;
    } finally {
      lock.current = false;
      if (active.current) setBusy(false);
    }
  }, [client, copy, locale, hidden, identify, refresh, pending, receipts, retryAt, store, delivery]);

  const verify = useCallback(async (ref: TicketRef, settle: boolean, signal?: AbortSignal) => {
    if (lock.current || Date.now() < retryAt || hidden) return;
    lock.current = true;
    setChecking(true);
    try {
      const current = await client.check(ref,settle,signal);
      if (!active.current || signal?.aborted) return;
      if (current.state === "open") {
        if (!ref.op_ref) {
          const known = ticketIdentity(current);
          store.remember(known);
          setReceipts(store.read());
        }
      } else {
        store.forget(ref.intent_id);
        setReceipts(store.read());
        setFocused(previous => previous === ref.intent_id ? null : previous);
        setFailure(null);
        setRecoveredCreation(current.state === "committed" && current.kind === "item.create" && typeof current.result?.item_id === "string"
          ? { intent:current.intent_id,id:current.result.item_id } : null);
        setMessage([current.op_ref,stateName(current.kind,locale),stateName(current.state,locale),
          current.kind === "delivery.preview" || current.kind === "offer.issue" ? copy.issueLost : ""].filter(Boolean).join(" · "));
        refresh();
      }
    } catch (error) {
      if (!signal?.aborted && active.current) {
        const failed = asFailure(error);
        if (failed.retryAfter) setRetryAt(Date.now() + failed.retryAfter * 1000);
        identify(failed);
      }
    } finally {
      lock.current = false;
      if (active.current) setChecking(false);
    }
  }, [client, copy, hidden, identify, locale, refresh, retryAt, store]);

  useEffect(() => {
    if (!pending || hidden) return;
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout>;
    if (poll.current.intent !== pending.intent_id) poll.current = {intent:pending.intent_id,index:0};
    function retry(ref: TicketRef) {
      const seconds = retryDelays[poll.current.index];
      if (!seconds || controller.signal.aborted) return;
      timeout = setTimeout(async () => {
        poll.current.index++;
        await verify(ref,false,controller.signal);
        retry(ref);
      }, Math.max(seconds * 1000, retryAt - Date.now()));
    }
    retry(pending);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [pending, hidden, verify, retryAt]);
  const restore = async (ref:TicketRef) => {
    if (lock.current || hidden || Date.now() < retryAt || !client.canReissue(ref)) return;
    lock.current = true;
    setChecking(true);
    try {
      const known = await client.reissue(ref);
      if (active.current) {
        store.remember(known);
        setReceipts(store.read());
      }
    } catch (reason) {
      const failure = asFailure(reason);
      if (failure.retryAfter) setRetryAt(Date.now() + failure.retryAfter * 1000);
      identify(failure);
    } finally {
      lock.current = false;
      if (active.current) setChecking(false);
    }
  };
  const value = useMemo(() => ({
    locale, copy, caps, features, control, client, delivery, shielded: hidden, busy: busy || checking || Boolean(pending) || Boolean(retryAt),
    epoch, refresh, run, identify, available, watch, recoveredCreation,
  }), [locale,copy,caps,features,control,client,delivery,hidden,busy,checking,pending,epoch,refresh,run,identify,available,watch,retryAt,recoveredCreation]);
  const unavailable = busy || checking || Boolean(retryAt) || hidden;

  return <WorkContext.Provider value={value}>
    {!quiet && !control && caps.mode === "drain" && <div className="cw-alert">{copy.drain}</div>}
    {receipts.map(ref => <section key={ref.intent_id} className="cw-alert cw-stack" role={ref === pending ? "alert" : "status"}>
      <strong>{copy.pending} · {stateName(ref.kind,locale)}</strong>
      <span className="cw-code">{ref.op_ref ?? ref.intent_id}</span>
      {ref.op_ref && <>
        <details className="cw-muted">
          <summary>{copy.intentRef}</summary>
          <span className="cw-code">{ref.intent_id}</span>
        </details>
        <p>{copy.settleHelp}</p>
      </>}
      {ref.create_id && <p>{copy.creationID} · <span className="cw-code">{ref.create_id}</span></p>}
      {client.canReissue(ref) && <p>{copy.restoreHelp}</p>}
      {ref === pending && <p>{copy.deferCheckHelp}</p>}
      <div className="cw-row">
        <button type="button" className="cw-button" disabled={unavailable} onClick={() => void verify(ref,false)}>{copy.openTicket}</button>
        {client.canReissue(ref) && <button type="button" className="cw-button" disabled={unavailable}
          onClick={() => void restore(ref)}>{copy.restoreIssue}</button>}
        {ref.op_ref && <button type="button" className="cw-danger" disabled={unavailable} onClick={() => void verify(ref,true)}>{copy.settle}</button>}
        {ref === pending && <button type="button" className="cw-button" disabled={unavailable} onClick={() => setFocused(null)}>{copy.deferCheck}</button>}
      </div>
    </section>)}
    {failure && failure.state !== "uncertain" ? <div className="cw-alert cw-row cw-between" role="alert">
      <span>{failureText(failure,locale)}</span><button className="cw-button" type="button" onClick={() => { setFailure(null); refresh(); }}>{copy.refresh}</button>
    </div> : message && <div role="status" className="cw-receipt cw-row cw-between">
      {message}
      {recoveredCreation && <Link href={itemPath(recoveredCreation.id)} prefetch={false}>{copy.open}</Link>}
      <button type="button" aria-label={copy.close} onClick={() => setMessage("")}>×</button>
    </div>}
    {children}
  </WorkContext.Provider>;
}

export function failureText(failure: WorkError, locale: Locale) {
  const copy = collaborationMessages[locale];
  switch (failure.reason) {
    case "changed_audience": case "effects_changed": case "stale_revision": case "review_closed": case "normalized":
    case "role_conflict": case "part_detached": return copy.stale;
    case "preview_expired": return copy.expired;
    case "too_large": return copy.tooLarge;
    case "refresh_required": return copy.refreshRequired;
    case "source_unavailable": return copy.sourceLost;
    case "body_removed": return copy.bodyRemoved;
    case "creation_closed": return copy.closedCreation;
    default: return failure.state === "rejected" ? copy.wrongConditions : failure.state === "unavailable" ? copy.unavailable
      : failure.state === "signed_out" ? copy.signedOut : copy.retryable;
  }
}

type ReadState = "loading" | "loaded" | "loaded_empty" | "unavailable" | "retryable" | "signed_out";
type ReadResult<T> = { data: T | null; state: ReadState; error: WorkError | null; reload: () => void; pending: boolean };
export function useRead<T>(path: string | null, schema: z.ZodType<T>): ReadResult<T> {
  const { client, epoch, identify, watch } = useWork();
  const [count, setCount] = useState(0);
  const reload = useCallback(() => setCount(v => v + 1), []);
  const [result,setResult] = useState<{ path: string; client: WorkClient; epoch: number; count: number; data: T | null; state: ReadState; error: WorkError | null } | null>(null);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    const request = client.read(path,schema,abort.signal).then(data => {
      if (!abort.signal.aborted) {
        const empty = record(data) && Array.isArray(data.items) && !data.items.length;
        setResult({ path, client, epoch, count, data, state: empty ? "loaded_empty" : "loaded", error: null });
      }
    }, error => {
      if (abort.signal.aborted) return;
      const failed = asFailure(error);
      identify(failed);
      const state = failed.state === "unavailable" || failed.state === "signed_out" ? failed.state : "retryable";
      setResult({ path, client, epoch, count, data:null, state, error:failed });
    });
    const release = watch(request);
    return () => { release(); abort.abort(); };
  }, [client, count, epoch, identify, path, schema, watch]);
  if (!path || !result || result.path !== path || result.client !== client) {
    return { data: null, state: "loading", error: null, reload, pending: Boolean(path) };
  }
  return { data: result.data, state: result.state, reload, error: result.error, pending: result.epoch !== epoch || result.count !== count };
}

export function ticketIdentity(ticket: Ticket): TicketRef {
  const { op_ref, intent_id, kind } = ticket;
  return { op_ref, intent_id, kind, admit_until:ticket.admit_until, retain_until:ticket.retain_until, create_id:ticket.create_id };
}
