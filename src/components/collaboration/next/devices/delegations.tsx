"use client";

import { useSession } from "next-auth/react";
import { useEffect, useRef, useState } from "react";

import type { Locale } from "@/lib/i18n";
import { delegationMessages } from "@/messages/collaboration-delegations";

import {
  type Current, matchesPreview, type Options, type Plan, type Preview, type Receipt, type Runtime, runtime, UnsupportedIsolation,
} from "./delegation-api";
import { type Draft, Editor, newDraft } from "./delegation-editor";
import { Moment, RecordView, Review } from "./delegation-view";
import { idPattern, utcTime } from "./identity";

type Props = { locale: Locale; agentId?: string; intentId?: string };
type Stage =
  | { kind: "home" }
  | { kind: "edit"; draft: Draft }
  | { kind: "review"; draft: Draft; value: Preview }
  | { kind: "record"; expected: Current; value?: Receipt; approved?: Preview; recovered?: boolean };
type Access = { api: Runtime; jwt: string; actor: string; agentId?: string; intentId?: string; version: number; hidden: boolean };
type Unsettled = { expected: Current; approved?: Preview; recovered: boolean };

function Workspace({ locale, api, agentId, intentId }: Props & { api: Runtime }) {
  const copy = delegationMessages[locale];
  const [stage, setStage] = useState<Stage>({ kind: "home" });
  const [options, setOptions] = useState<Options | null>();
  const [recent, setRecent] = useState<Receipt[] | null>();
  const [initial, setInitial] = useState(intentId);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [incompatible, setIncompatible] = useState(false);
  const pending = useRef(false);
  const unsettled = useRef<Unsettled | null>(null);

  useEffect(() => {
    let alive = true;
    const valid = () => alive && !api.signal.aborted;
    const interrupted = unsettled.current;
    if (interrupted) {
      const { expected, approved, recovered } = interrupted;
      void api.lookup(expected, !recovered).then(value => {
        if (valid()) settle(value, approved, recovered);
      }).catch(() => {
        if (valid()) unsettled.current = null;
      });
    } else if (initial) {
      const expected = { launch_intent: initial };
      void api.lookup(expected).then(value => {
        if (valid()) setStage({ kind: "record", expected: value, value });
      }).catch(() => {
        if (valid()) setStage(current => current.kind === "record" ? current : { kind: "record", expected });
      });
    } else {
      void api.options(agentId).then(value => { if (valid()) setOptions(value); })
        .catch(() => { if (valid()) setOptions(current => current ?? null); });
      void api.recent().then(value => { if (valid()) setRecent(value); })
        .catch(() => { if (valid()) setRecent(current => current ?? null); });
    }
    return () => { alive = false; };
  }, [api, agentId, initial, version]);

  function settle(value: Receipt, approved?: Preview, recovered?: boolean) {
    unsettled.current = null;
    const preserved = approved && value.state === "authorized" && matchesPreview(value, approved) ? approved : undefined;
    setStage({ kind: "record", expected: value, value, approved: preserved, recovered });
  }

  function home() {
    if (pending.current) return;
    setStage({ kind: "home" });
    setInitial(undefined);
    setOptions(undefined);
    setRecent(undefined);
    setVersion(value => value + 1);
  }

  async function perform(task: () => Promise<void>) {
    if (api.signal.aborted || pending.current) return;
    pending.current = true;
    setBusy(true);
    try {
      await task();
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }

  async function verify(expected: Current, approved?: Preview, recovered = false) {
    unsettled.current = { expected, approved, recovered };
    setStage({ kind: "record", expected });
    if (api.signal.aborted) return;
    try {
      const value = await api.lookup(expected, !recovered);
      if (!api.signal.aborted) settle(value, approved, recovered);
    } catch {
      if (!api.signal.aborted) unsettled.current = null;
    }
  }

  function preview(draft: Draft, plan: Plan) {
    void perform(async () => {
      try {
        const value = await api.preview(plan, draft.source);
        if (!api.signal.aborted) setStage({ kind: "review", value, draft });
      } catch (error) {
        if (api.signal.aborted) {
          setStage({ kind: "edit", draft: { ...draft, intent: crypto.randomUUID() } });
          return;
        }
        const unsupported = error instanceof UnsupportedIsolation;
        if (unsupported) setIncompatible(true);
        await verify({ launch_intent: plan.launch_intent }, undefined, !unsupported);
      }
    });
  }

  function write(expected: Current, submit: () => Promise<Receipt>, approved?: Preview) {
    void perform(async () => {
      try {
        const value = await submit();
        if (!api.signal.aborted) setStage({ kind: "record", value, expected: value, approved });
      } catch {
        await verify(expected, approved, true);
      }
    });
  }

  if (stage.kind === "edit") return <Editor copy={copy} parents={options?.parents ?? []} draft={stage.draft} busy={busy}
    change={draft => setStage({ kind: "edit", draft })} submit={plan => preview(stage.draft, plan)} cancel={home} />;

  if (stage.kind === "review") {
    const { value, draft } = stage;
    return <Review copy={copy} locale={locale} busy={busy} value={value} cancel={home}
      edit={() => setStage({ kind: "edit", draft: { ...draft, intent: crypto.randomUUID() } })}
      approve={() => write({ launch_intent: value.plan.launch_intent, preview_ref: value.preview_ref }, () => api.authorize(value), value)} />;
  }

  if (stage.kind === "record") {
    const { expected, value, approved, recovered } = stage;
    return <>
      {incompatible && <p role="alert" className="cw-alert">{copy.incompatible}</p>}
      {recovered && <p role="alert" className="cw-alert">{copy.recovered}</p>}
      <RecordView key={expected.launch_intent + "-" + (value?.state ?? "")} copy={copy} locale={locale} busy={busy}
        intent={expected.launch_intent} value={value} approved={approved} back={home}
        check={() => void perform(() => verify(expected, approved))}
        launch={() => { if (value && approved) write(value, () => api.launch(value, approved)); }}
        revoke={() => { if (value) write(value, () => api.revoke(value)); }} />
    </>;
  }

  if (initial) return <p className="cw-muted" role="status">{copy.loading}</p>;
  const parent = options?.parents[0];
  return <>
    <section className="cw-panel cw-stack">
      {incompatible ? <p role="alert" className="cw-alert">{copy.incompatible}</p>
        : options === undefined ? <p role="status" className="cw-muted">{copy.loading}</p>
        : parent && typeof globalThis.crypto?.randomUUID === "function" ? <div className="cw-row cw-between">
          <p className="cw-grow">{copy.intro}</p>
          <button className="cw-primary" type="button" disabled={busy}
            onClick={() => setStage({ kind: "edit", draft: newDraft(parent, Math.max(Date.now(), utcTime(options.as_of))) })}>
            {copy.prepare}
          </button>
        </div> : <p className="cw-muted">{copy.unavailable}</p>}
    </section>
    <section className="cw-panel cw-stack">
      <header className="cw-row cw-between">
        <h2>{copy.recent}</h2>
        <button type="button" className="cw-button" disabled={busy} onClick={home}>{copy.retry}</button>
      </header>
      {recent === undefined ? <p role="status" className="cw-muted">{copy.loading}</p>
        : recent === null ? <p role="alert" className="cw-alert">{copy.noRecords}</p>
          : recent.length === 0 ? <p className="cw-muted">{copy.noHistory}</p>
            : <ul>{recent.map(value => <li key={value.launch_intent} className="cw-row cw-between cw-strip">
              <div className="cw-stack cw-grow">
                <div className="cw-row">
                  <span className="cw-badge">{copy.states[value.state]}</span>
                  {value.pending_stop && <strong className="cw-mark">{copy.pendingStop}</strong>}
                </div>
                <span className="cw-code">{value.launch_intent}</span>
                <p className="cw-muted">{copy.finish} <Moment locale={locale} value={value.finish_by} /></p>
              </div>
              <button type="button" className="cw-button" disabled={busy}
                onClick={() => void perform(() => verify(value))}>{copy.show}</button>
            </li>)}</ul>}
    </section>
  </>;
}

export function Delegations({ locale, agentId, intentId }: Props) {
  const { data, status } = useSession();
  const copy = delegationMessages[locale];
  const jwt = status === "authenticated" && !data?.authError ? data?.jwt : undefined;
  const actor = data?.user?.id;
  const [access, setAccess] = useState<Access | null>();
  const sequence = useRef(0);
  useEffect(() => {
    let controller: AbortController | undefined;
    let closed = false;
    let opened = 0;
    const hide = () => {
      controller?.abort();
      controller = undefined;
      setAccess(current => current ? { ...current, hidden: true } : null);
    };
    const show = () => {
      if (closed || !jwt || !actor || !idPattern.test(actor) || navigator.onLine === false || document.hidden) {
        hide();
        return;
      }
      if (controller) return;
      controller = new AbortController();
      const { signal } = controller;
      const api = runtime(jwt, actor, signal);
      if (!opened) {
        opened = ++sequence.current;
        setAccess({ jwt, actor, agentId, intentId, api, version: opened, hidden: false });
        return;
      }
      const version = opened;
      void api.recent().catch(() => null).then(() => {
        if (!signal.aborted) setAccess({ jwt, actor, agentId, intentId, api, version, hidden: false });
      });
    };
    const exit = () => {
      closed = true;
      hide();
      setAccess(null);
    };
    window.addEventListener("openlinker:logout", exit);
    window.addEventListener("openlinker:session-ended", exit);
    window.addEventListener("offline", hide);
    window.addEventListener("online", show);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    document.addEventListener("visibilitychange", show);
    show();
    return () => {
      controller?.abort();
      window.removeEventListener("openlinker:logout", exit);
      window.removeEventListener("openlinker:session-ended", exit);
      window.removeEventListener("offline", hide);
      window.removeEventListener("online", show);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      document.removeEventListener("visibilitychange", show);
    };
  }, [jwt, actor, agentId, intentId]);
  const current = access && access.jwt === jwt && access.actor === actor && access.agentId === agentId && access.intentId === intentId
    ? access : null;
  return <div className="cw cw-stack">
    <h1>{copy.title}</h1>
    {(!current || current.hidden) && <p className="cw-muted" role="status">
      {access === undefined || status === "loading" ? copy.loading : copy.hidden}
    </p>}
    {current && <div className="cw-stack" hidden={current.hidden}>
      <Workspace key={current.version} locale={locale} api={current.api} agentId={agentId} intentId={intentId} />
    </div>}
  </div>;
}
