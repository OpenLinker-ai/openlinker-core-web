"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";
import { asFailure, type WorkError } from "@/lib/collaboration/wire";
import type { Locale } from "@/lib/i18n";
import { collaborationMessages } from "@/messages/collaboration";
import { workbenchMessages } from "@/messages/collaboration-next";
import type { NextCommand, NextConnection, NextPanelProps, Operation } from "./client";
import { useWorkbenchSession } from "./lifecycle";
import { Unverified, type Verify } from "./tickets";

type Workspace = NextPanelProps & { client: NextConnection; verify: Verify };
type Feedback = {
  client: NextConnection;
  failure?: WorkError;
  result?: Pick<Operation, "kind" | "state" | "intent_id">;
  recovered?: boolean;
};

const NextContext = createContext<Workspace | undefined | null>(null);
const target = {};

export function useNextPanel(): NextPanelProps | null | undefined {
  return useContext(NextContext);
}

export function useNextWorkspace() {
  return useContext(NextContext);
}

export function OriginalLinks({ locale }: { locale: Locale }) {
  const copy = collaborationMessages[locale];
  const t = workbenchMessages[locale];
  return <div className="cw-row">
    <Link className="cw-link" prefetch={false} href="/my/collaboration">{copy.title}</Link>
    <Link className="cw-link" prefetch={false} href="/my/agent-requests">{t.originalRequests}</Link>
    <Link className="cw-link" prefetch={false} href="/my/collaboration-access">{copy.access}</Link>
    <Link className="cw-link" prefetch={false} href="/my/collaboration?view=operations">{copy.operations}</Link>
  </div>;
}

function Notice({ info, locale, refresh }: { info: Feedback; locale: Locale; refresh: () => void }) {
  const t = workbenchMessages[locale];
  const copy = collaborationMessages[locale];
  const { failure, result, recovered } = info;
  if (result) {
    const committed = result.state === "committed";
    const message = committed && result.kind === "desk.remind" ? t.remindRecorded :
      committed && result.kind === "regression.start" ? t.acceptedLocally : t[result.state];
    return <div role="status" className="cw-stack">
      <p>{message}</p>
      {recovered && committed && result.kind === "snapshot.issue" && <p>{t.lostCode}</p>}
      {recovered && committed && (result.kind?.endsWith(".preview") || result.kind === "required.policy") && <p>{t.lostPreview}</p>}
    </div>;
  }
  if (!failure || failure.state === "uncertain") return null;
  const text = failure.reason === "save_intent" ? t.saveIntent : failure.status === 413 ? copy.tooLarge :
    failure.status === 429 ? t.retryLater :
      failure.state === "rejected" || [409, 410, 422, 428].includes(failure.status ?? 0)
        ? t.refreshBeforeConfirm : failure.state === "unavailable" ? copy.unavailable : copy.retryable;
  return <div className="cw-alert cw-row cw-between" role="alert">
    <span>{text}</span>
    <button type="button" className="cw-button" onClick={refresh}>{copy.refresh}</button>
  </div>;
}

export function NextProvider({ locale, optional = false, onCommit, children }: {
  locale: Locale;
  optional?: boolean;
  onCommit?: () => void;
  children: ReactNode;
}) {
  const { client, container, epoch, refresh, changed, signedOut, offline, hidden, error } = useWorkbenchSession();
  const [executing, setExecuting] = useState<NextConnection>();
  const [notice, setNotice] = useState<Feedback>();
  const lock = useRef<NextConnection | null>(null);
  const busy = Boolean(client && client === executing);
  const feedback = notice?.client === client ? notice : undefined;
  const finish = useCallback((connection: NextConnection, ticket: Operation, recovered: boolean) => {
    const { kind, state, intent_id } = ticket;
    setNotice({ client: connection, result: { kind, state, intent_id }, recovered });
    if (state !== "open") changed();
    if (state === "committed") onCommit?.();
  }, [changed, onCommit]);

  const run = useCallback(async <T = Record<string, unknown>,>(command: NextCommand): Promise<T | null> => {
    if (!client || client.signal.aborted || lock.current === client || document.hidden || window.navigator.onLine === false) return null;
    lock.current = client;
    setExecuting(client);
    setNotice(undefined);
    try {
      const result = await client.submit(command);
      if (client.signal.aborted) return null;
      finish(client, result, false);
      return result.result as T;
    } catch (error) {
      if (client.signal.aborted) return null;
      const failure = asFailure(error);
      setNotice({ client, failure });
      if (failure.state === "rejected" || [403, 404, 409, 410, 422].includes(failure.status ?? 0)) refresh();
      return null;
    } finally {
      if (lock.current === client) lock.current = null;
      if (!client.signal.aborted) setExecuting(undefined);
    }
  }, [client, finish, refresh]);

  const verify = useCallback<Verify>(async (ref, action) => {
    if (!client || client.signal.aborted || lock.current === client || document.hidden || window.navigator.onLine === false) return null;
    lock.current = client;
    setExecuting(client);
    try {
      const ticket = await client[action](ref);
      if (client.signal.aborted) return null;
      finish(client, ticket, true);
      return ticket;
    } catch (error) {
      if (!client.signal.aborted) {
        const failure = asFailure(error);
        setNotice({ client, failure });
      }
      return null;
    } finally {
      if (lock.current === client) lock.current = null;
      if (!client.signal.aborted) setExecuting(undefined);
    }
  }, [client, finish]);

  const value = useMemo<Workspace | undefined | null>(() => client
    ? { locale, client, epoch, refresh, run, verify, busy, target, action: null }
    : error?.status === 404 ? null : undefined, [locale, client, epoch, refresh, run, verify, busy, error]);
  const copy = collaborationMessages[locale];
  const t = workbenchMessages[locale];
  const pending = client?.pending() ?? [];
  if (signedOut) return optional ? null : <p role="alert">
    <Link className="cw-primary" prefetch={false} href="/login?reauth=1&callbackUrl=/my/workbench">{t.signIn}</Link>
  </p>;
  if (offline) return <p role="status" className="cw-alert">{copy.offline}</p>;
  return <NextContext.Provider value={value}>
    <div ref={container} hidden={hidden} className="cw-stack">
      {!optional && !client && (error
        ? <section className="cw-stack cw-panel">
          <p role="alert">{error.status === 404 ? t.notOffered : error.reason === "invalid_response" ? t.wrongVersion : t.unavailable}</p>
          <div><button type="button" className="cw-button" onClick={refresh}>{copy.refresh}</button></div>
          <OriginalLinks locale={locale}/>
        </section>
        : <p className="cw-muted" role="status">{copy.loading}</p>)}
      {feedback && <Notice info={feedback} locale={locale} refresh={refresh}/>}
      {client && pending.map((ticket, index) => <Unverified key={ticket.intent_id} ticket={ticket} locale={locale}
        client={client} busy={busy} verify={verify} poll={!hidden && index === 0 && ticket.intent_id !== feedback?.result?.intent_id}
        retryAfter={feedback?.failure?.retryAfter ?? 0}/>)}
      {children}
    </div>
  </NextContext.Provider>;
}
