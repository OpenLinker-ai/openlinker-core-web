"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { z } from "zod";
import type { Locale } from "@/lib/i18n";
import { checkMessages } from "@/messages/collaboration-checks";
import type { NextPanelProps } from "../client";

export type Panel = NextPanelProps;
export type Discovery = Panel | null | undefined;
export type Copy = typeof checkMessages.zh;
export type Read<T> = { data: T | null; pending: boolean; failed: boolean };

const Page = z.object({ items: z.array(z.unknown()), next_cursor: z.string().min(1).nullish() });

async function readPages(client: Panel["client"], path: string, signal: AbortSignal) {
  const first = await client.read(path, signal);
  const page = Page.parse(first);
  const items = [...page.items];
  let cursor = page.next_cursor;
  const visited = new Set<string>();
  while (cursor) {
    if (signal.aborted || visited.has(cursor)) throw new Error("invalid_cursor");
    visited.add(cursor);
    const request = path + (path.includes("?") ? "&" : "?") + new URLSearchParams({ cursor });
    const next = Page.parse(await client.read(request, signal));
    items.push(...next.items);
    cursor = next.next_cursor;
  }
  return { ...first, items, next_cursor: null };
}

export function useRecord<T>(panel: Discovery, path: string | null, schema: z.ZodType<T>, source: "next" | "original" | "directory" = "next", snapshot?: object): Read<T> {
  const client = panel?.client;
  const epoch = panel?.epoch;
  const [state, setState] = useState<{
    client: Panel["client"]; path: string; epoch?: number; snapshot?: object; data: T | null;
  } | null>(null);
  useEffect(() => {
    if (!client || !path || client.signal.aborted) return;
    const request = new AbortController();
    const stop = () => request.abort();
    client.signal.addEventListener("abort", stop, { once: true });
    async function lookup() {
      if (!client || !path) return;
      let data: T | null = null;
      try {
        const response = source === "original" ? await client.original(path, request.signal)
          : source === "directory" ? await readPages(client, path, request.signal) : await client.read(path, request.signal);
        data = schema.parse(response);
      } catch {
        data = null;
      }
      if (!request.signal.aborted) setState({ client, path, epoch, snapshot, data });
    }
    void lookup();
    return () => {
      stop();
      client.signal.removeEventListener("abort", stop);
    };
  }, [client, path, schema, epoch, source, snapshot]);
  const last = state && state.client === client && !client.signal.aborted && state.path === path ? state : null;
  const pending = Boolean(client && !client.signal.aborted && path && (!last || last.epoch !== epoch || last.snapshot !== snapshot));
  return { data: last?.data ?? null, pending, failed: Boolean(path && !pending && !last?.data) };
}

export function Notice({ panel, pending, locale, retry = true }: { panel: Discovery; pending?: boolean; locale: Locale; retry?: boolean }) {
  const t = checkMessages[locale];
  if (pending || panel === undefined) return <p role="status" className="cw-muted">{t.checking}</p>;
  return <div className="cw-alert cw-row">
    <p role="alert">{t.unavailable}</p>
    {panel && retry && <button className="cw-button" type="button" onClick={panel.refresh}>{t.recheck}</button>}
  </div>;
}

const Rechecking = createContext(false);
export const useRechecking = () => useContext(Rechecking);

export function DuringRead({ pending, children }: { pending: boolean; children: ReactNode }) {
  const outer = useRechecking();
  return <Rechecking.Provider value={outer || pending}>
    <div className="cw-stack">{children}</div>
  </Rechecking.Provider>;
}

export function useAction(panel: Panel) {
  const lock = useRef(false);
  const [active, setActive] = useState(false);
  const [failed, setFailed] = useState(false);
  const busy = panel.busy || active || panel.client.signal.aborted;
  const blocked = useRechecking() || busy;
  async function perform(action: () => Promise<void>) {
    if (blocked || lock.current || panel.client.signal.aborted) return;
    lock.current = true;
    setActive(true);
    setFailed(false);
    try {
      await action();
    } catch {
      if (!panel.client.signal.aborted) setFailed(true);
    } finally {
      lock.current = false;
      setActive(false);
    }
  }
  return { busy, blocked, failed, perform };
}

export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 1000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, []);
  return now;
}

export function Stamp({ locale, value }: { locale: Locale; value: string }) {
  const format = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-GB", {
    dateStyle: "long", timeStyle: "long", hourCycle: "h23",
  });
  return <time dateTime={value} title={value}>{format.format(new Date(value))}</time>;
}

export function Deadline({ locale, value, label }: { locale: Locale; value: string; label?: string }) {
  const t = checkMessages[locale];
  const now = useNow();
  const seconds = Math.max(0, Math.ceil((Date.parse(value) - now) / 1000));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return <p className="cw-muted">
    {label ?? t.expires} <Stamp value={value} locale={locale}/>{" · "}
    {seconds > 0 ? [t.remaining, hours ? hours + t.hours : "", minutes + t.minutes, seconds % 60 + t.seconds].filter(Boolean).join(" ") : t.expired}
  </p>;
}

export function FocusTitle({ children }: { children: ReactNode }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, []);
  return <h3 tabIndex={-1} ref={title}>{children}</h3>;
}

export function Confirmation({ trigger, confirm, children, busy, onConfirm, locale }: {
  trigger: string; confirm: string; children: ReactNode; busy: boolean; onConfirm: () => void; locale: Locale;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const close = () => {
    setOpen(false);
    button.current?.focus();
  };
  return <div className="cw-stack">
    <div><button type="button" className="cw-button" disabled={busy} ref={button}
      aria-expanded={open} onClick={() => setOpen(value => !value)}>{trigger}</button></div>
    {open && <section className="cw-stack cw-inset" onKeyDown={event => {
      if (event.key === "Escape" && !busy) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }}>
      <FocusTitle>{trigger}</FocusTitle>
      {children}
      <div className="cw-row">
        <button className="cw-button" type="button" disabled={busy} onClick={close}>{checkMessages[locale].cancel}</button>
        <button className="cw-danger" type="button" disabled={busy} onClick={() => { close(); onConfirm(); }}>{confirm}</button>
      </div>
    </section>}
  </div>;
}

export const checksPath = (values: Record<string, string> = {}) =>
  "/my/workbench?" + new URLSearchParams({ panel: "checks", ...values }).toString();
export const groupPath = (id: string) => "/check-groups/" + encodeURIComponent(id);
export const itemPath = (id: string) => "/items/" + encodeURIComponent(id);
