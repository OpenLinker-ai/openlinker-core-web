"use client";

import { useEffect, useRef, useState } from "react";
import { Choice } from "@/components/collaboration/choice";
import type { Locale } from "@/lib/i18n";
import { collaborationMessages } from "@/messages/collaboration";
import { operationName, workbenchMessages } from "@/messages/collaboration-next";
import type { Intent, NextConnection, Operation } from "./client";

export type Control = "lookup" | "retry" | "settle";
export type Verify = (ref: Intent, action: Control) => Promise<Operation | null>;
type Props = {
  locale: Locale;
  client: NextConnection;
  ticket: Intent;
  busy: boolean;
  verify: Verify;
};

export function TicketButtons({ locale, client, ticket, busy, verify }: Props) {
  const [choice, setChoice] = useState<Control | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const retry = client.canRetry(ticket);
  const t = workbenchMessages[locale];
  const dismiss = () => {
    setChoice(null);
    trigger.current?.focus();
  };
  return <div className="cw-row">
    <button type="button" className="cw-button" disabled={busy} onClick={() => void verify(ticket, "lookup")}>{t.checkStatus}</button>
    {retry && <button type="button" className="cw-button" disabled={busy}
      onClick={event => { trigger.current = event.currentTarget; setChoice("retry"); }}>{t.retryOriginal}</button>}
    <button type="button" className="cw-link" disabled={busy}
      onClick={event => { trigger.current = event.currentTarget; setChoice("settle"); }}>{t.stopWaiting}</button>
    {choice && <Choice cancel={collaborationMessages[locale].cancel} label={choice === "retry" ? t.confirmRetry : t.closeIntent}
      danger={choice === "settle"} disabled={busy || (choice === "retry" && !retry)} dismiss={dismiss}
      accept={() => { dismiss(); void verify(ticket, choice); }}>
      <strong>{operationName(ticket.kind, locale)}</strong>
      <p>{choice === "retry" ? t.retryHelp : t.closeHelp}</p>
      <p className="cw-muted">{ticket.op_ref ? t.ticketNo : t.requestNo} · {ticket.op_ref ?? ticket.intent_id}</p>
    </Choice>}
  </div>;
}

const delays = [1000, 2000, 4000, 8000, 15000];

export function Unverified(props: Props & { poll: boolean; retryAfter: number }) {
  const { locale, ticket, client, verify, poll, retryAfter } = props;
  const t = workbenchMessages[locale];
  const { intent_id, op_ref, kind } = ticket;
  useEffect(() => {
    if (!poll || client.signal.aborted) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const lookup = async (index: number) => {
      if (stop || client.signal.aborted || document.hidden || window.navigator.onLine === false) return;
      const result = await verify({ intent_id, op_ref, kind }, "lookup");
      if (stop || result || index === delays.length - 1) return;
      timer = setTimeout(() => void lookup(index + 1), Math.max(delays[index + 1], retryAfter * 1000));
    };
    timer = setTimeout(() => void lookup(0), Math.max(delays[0], retryAfter * 1000));
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [poll, client, intent_id, op_ref, kind, verify, retryAfter]);
  return <section className="cw-alert cw-stack" aria-label={t.notVerified}>
    <p role="status"><strong>{t.notVerified}</strong> · {operationName(ticket.kind, locale)}</p>
    <details><summary>{t.receiptDetails}</summary>
      <p className="cw-muted">{t.requestNo} · {ticket.intent_id}</p>
      {ticket.op_ref && <p className="cw-muted">{t.ticketNo} · {ticket.op_ref}</p>}
    </details>
    <TicketButtons {...props}/>
  </section>;
}
