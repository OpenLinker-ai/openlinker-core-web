import { useCallback, useEffect, useEffectEvent, useState } from "react";
import { asFailure, type WorkError } from "@/lib/collaboration/wire";
import { collaborationMessages } from "@/messages/collaboration";
import { intervalLabel, workbenchMessages } from "@/messages/collaboration-next";
import type { Locale } from "@/lib/i18n";
import { useNextWorkspace } from "./provider";
import { zoneName } from "./time";

export type Workspace = NonNullable<ReturnType<typeof useNextWorkspace>>;

type Response<T> = {
  client: Workspace["client"]; key: string; epoch: number; serial: number; data?: T; error?: WorkError;
};

export function useCurrent<T>(panel: Workspace, key: string | null, load: (signal: AbortSignal) => Promise<T>) {
  const { client, epoch } = panel;
  const [result, store] = useState<Response<T>>();
  const [serial, repeat] = useState(0);
  const request = useEffectEvent(load);
  const reload = useCallback(() => repeat(value => value + 1), []);
  useEffect(() => {
    if (!key || client.signal.aborted) return;
    const local = new AbortController();
    const signal = AbortSignal.any([client.signal, local.signal]);
    const token = { client, key, epoch, serial };
    void request(signal).then(data => {
      if (!signal.aborted) store({ ...token, data });
    }, error => {
      if (!signal.aborted) store({ ...token, error: asFailure(error) });
    });
    return () => local.abort();
  }, [client, key, epoch, serial]);
  const current = result?.client === client && result.key === key && !client.signal.aborted ? result : null;
  const pending = Boolean(key && (!current || current.epoch !== epoch || current.serial !== serial));
  return { data: current?.data, error: pending ? undefined : current?.error, pending, reload };
}

export function useClock(panel: Workspace) {
  const [now, setNow] = useState(() => panel.client.now());
  const { client } = panel;
  useEffect(() => {
    const timer = setInterval(() => setNow(client.now()), 30000);
    return () => clearInterval(timer);
  }, [client]);
  return now;
}

export function useBoundary(panel: Workspace, deadline: number | null) {
  const { client, refresh } = panel;
  useEffect(() => {
    if (!deadline || !Number.isFinite(deadline)) return;
    const delay = deadline - client.now();
    if (delay < 0 || delay > 2147483000) return;
    const timer = setTimeout(() => { if (!client.signal.aborted) refresh(); }, Math.ceil(delay) + 1);
    return () => clearTimeout(timer);
  }, [client, deadline, refresh]);
}

export function Timestamp({ value, locale, now, elapsed = false }: {
  value: string; locale: Locale; now?: number; elapsed?: boolean;
}) {
  const zone = zoneName();
  const stamp = Date.parse(value);
  const civil = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-GB", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
    hourCycle: "h23", timeZone: zone, timeZoneName: "shortOffset",
  }).format(stamp);
  return <time dateTime={value}>{civil}{now !== undefined && <> · {intervalLabel(locale, stamp - now, elapsed)}</>}</time>;
}

type Status = { pending: boolean; error?: WorkError; reload: () => void };
export function Reading({ query, locale, personal = false }: { query: Status; locale: Locale; personal?: boolean }) {
  const copy = collaborationMessages[locale];
  const t = workbenchMessages[locale];
  if (query.pending) return <p role="status" className="cw-muted">{copy.loading}</p>;
  if (!query.error) return null;
  const code = query.error.status;
  return <div role="alert" className="cw-alert cw-row cw-between">
    <span>{personal && (code === 403 || code === 404) ? t.notCurrent :
      code === 409 || code === 410 ? t.invalidPage : t.handoffUnavailable}</span>
    <button type="button" className="cw-button" onClick={query.reload}>{copy.refresh}</button>
  </div>;
}

export function useCursor() {
  const [cursors, change] = useState<string[]>([]);
  return {
    value: cursors.at(-1),
    previous: () => change(all => all.slice(0, -1)),
    next: (cursor: string) => change(all => all.includes(cursor) ? all : [...all, cursor]),
  };
}

export function Pages({ locale, cursor, next }: { locale: Locale; cursor: ReturnType<typeof useCursor>; next?: string | null }) {
  const t = workbenchMessages[locale];
  if (!cursor.value && !next) return null;
  return <div className="cw-row">
    {cursor.value && <button type="button" className="cw-button" onClick={cursor.previous}>{t.previous}</button>}
    {next && <button type="button" className="cw-button" onClick={() => cursor.next(next)}>{t.following}</button>}
  </div>;
}
