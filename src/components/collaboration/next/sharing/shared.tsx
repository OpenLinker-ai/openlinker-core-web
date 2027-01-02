import {
  createContext, useCallback, useContext, useEffect, useEffectEvent, useId, useRef, useState, type ReactNode,
} from "react";
import { z } from "zod";
import { ID, Stamp } from "@/lib/collaboration/contract";
import { useExpiredAt } from "@/components/collaboration/expiry";
import type { NextPanelProps } from "../client";
import { messages, type Language } from "./messages";

export const ShareContext = createContext<NextPanelProps | null>(null);
export function useShare() {
  const panel = useContext(ShareContext);
  if (!panel) throw Error("missing_panel");
  return { ...panel, t: messages[panel.locale] };
}

export const personSchema = z.strictObject({ display_name: z.string(), account_ref: ID });
export type Person = z.infer<typeof personSchema>;
export function PersonName({ person }: { person: Person }) {
  return <span>{person.display_name.trim() && <><bdi>{person.display_name}</bdi> · </>}
    <bdi className="cw-code">{person.account_ref}</bdi></span>;
}

export function revision(prefix: string) {
  return z.string().regex(new RegExp("^" + prefix + "[1-9][0-9]*$")).refine(v => Number.isSafeInteger(Number(v.slice(1))));
}

export function unique<T>(items: T[], identify: (item: T) => string) {
  return new Set(items.map(identify)).size === items.length;
}

export function listSchema<S extends z.ZodType>(item: S, identify: (item: z.output<S>) => string) {
  return z.strictObject({
    items: z.array(item).max(100).refine(items => unique(items, identify)),
    next_cursor: z.string().min(1).max(8192).nullable(), as_of: Stamp,
  });
}

export function withCursor(path: string, cursor: string | undefined | null) {
  return cursor ? path + (path.includes("?") ? "&" : "?") + "cursor=" + encodeURIComponent(cursor) : path;
}

export async function findRows<R>(
  path: string, schema: z.ZodType<{ items: R[]; next_cursor: string | null }>,
  read: (url: string) => Promise<unknown>, keep: (row: R) => boolean, count = 1,
) {
  const seen = new Set<string>();
  const rows: R[] = [];
  let cursor: string | null = null;
  while (rows.length < count) {
    const page = schema.parse(await read(withCursor(path, cursor)));
    rows.push(...page.items.filter(keep));
    cursor = page.next_cursor;
    if (!cursor) break;
    if (seen.has(cursor) || !page.items.length) throw Error("invalid_cursor");
    seen.add(cursor);
  }
  if (rows.length !== count) throw Error("missing_record");
  return rows;
}

export function part(value: string) {
  return encodeURIComponent(ID.parse(value));
}

export function readable(stamp: string) {
  return Date.parse(stamp) > Date.now();
}

export { useExpiredAt };

export function useResource<T>(
  key: string | null, load: (signal: AbortSignal) => Promise<T>, extra = 0,
) {
  const { client, epoch } = useShare();
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{
    key: string; client: typeof client; epoch: number; revision: number; extra: number; data: T | null; failed: boolean;
  } | null>(null);
  const reload = useCallback(() => setRevision(n => n + 1), []);
  const query = useEffectEvent(load);
  useEffect(() => {
    if (!key || client.signal.aborted) return;
    const request = new AbortController();
    const signal = AbortSignal.any([request.signal, client.signal]);
    const assign = (data: T | null, failed: boolean) => {
      if (!signal.aborted) setResult({ key, client, epoch, extra, revision, data, failed });
    };
    void query(signal).then(data => assign(data, false), () => assign(null, true));
    return () => request.abort();
  }, [client, key, epoch, extra, revision]);
  const current = result && key && result.key === key && result.client === client && !client.signal.aborted ? result : null;
  const checking = Boolean(key && (!current || current.epoch !== epoch || current.revision !== revision || current.extra !== extra));
  return { data: current?.data ?? null, failed: Boolean(current?.failed && !checking), checking, reload };
}

type Query = { data: unknown; failed: boolean; reload: () => void };
export function usePage<T extends { next_cursor: string | null }>(path: string | null, schema: z.ZodType<T>, original = false) {
  const { client } = useShare();
  const [history, setHistory] = useState<{ path: string | null; cursors: string[] }>({ path, cursors: [] });
  const cursors = path === history.path ? history.cursors : [];
  const url = path && withCursor(path, cursors.at(-1));
  const result = useResource(url, async signal => {
    const data = original ? await client.original(url!, signal) : await client.read(url!, signal);
    return schema.parse(data);
  });
  const next = result.data?.next_cursor;
  return {
    ...result,
    next: next && !cursors.includes(next) ? () => setHistory({ path, cursors: [...cursors, next] }) : null,
    previous: cursors.length ? () => setHistory({ path, cursors: cursors.slice(0, -1) }) : null,
  };
}

export function ReadState({ query, empty }: { query: Query; empty?: string }) {
  const { t } = useShare();
  if (query.failed) return <Fault retry={query.reload} />;
  if (!query.data) return <p role="status" className="cw-muted">{t.loading}</p>;
  if (empty && typeof query.data === "object" && "items" in query.data && Array.isArray(query.data.items)
    && !query.data.items.length) return <p className="cw-muted">{empty}</p>;
  return null;
}

export function Pager({ page }: { page: { previous: (() => void) | null; next: (() => void) | null } }) {
  const { t } = useShare();
  return page.previous || page.next ? <div className="cw-row">
    {page.previous && <Action onClick={page.previous}>{t.previous}</Action>}
    {page.next && <Action onClick={page.next}>{t.next}</Action>}
  </div> : null;
}

export function Tabs<T extends string>({ label, current, items, select }: {
  label: string; current: T; items: [T, string][]; select: (key: T) => void;
}) {
  const { busy } = useShare();
  return <nav className="cw-tabs" aria-label={label}>
    {items.map(([key, title]) => <button key={key} type="button" disabled={busy}
      aria-current={current === key ? "page" : undefined} onClick={() => select(key)}>{title}</button>)}
  </nav>;
}

export function Fault({ children, retry }: { children?: ReactNode; retry?: () => void }) {
  const { t } = useShare();
  return <div role="alert" className="cw-alert cw-row cw-between">
    <span>{children ?? t.failed}</span>
    {retry && <button type="button" className="cw-button" onClick={retry}>{t.refresh}</button>}
  </div>;
}

type ActionProps = {
  children: ReactNode; onClick: () => unknown; primary?: boolean; danger?: boolean; disabled?: boolean;
  label?: string; expanded?: boolean; controls?: string; focusKey?: string; allowBusy?: boolean;
};
export function Action({ children, onClick, primary, danger, disabled, label, expanded, controls, focusKey, allowBusy }: ActionProps) {
  const { busy, client } = useShare();
  const [error, setError] = useState(false);
  const [working, setWorking] = useState(false);
  const lock = useRef(false);
  const blocked = disabled || working || (!allowBusy && busy);
  async function click() {
    if (lock.current || blocked || client.signal.aborted) return;
    lock.current = true;
    setError(false);
    try {
      const result = onClick();
      if (result instanceof Promise) {
        setWorking(true);
        await result;
      }
    } catch {
      if (!client.signal.aborted) setError(true);
    } finally {
      lock.current = false;
      setWorking(false);
    }
  }
  return <>
    <button type="button" className={primary ? "cw-primary" : danger ? "cw-danger" : "cw-button"}
      onClick={click} aria-label={label} aria-expanded={expanded} aria-controls={controls}
      disabled={blocked} data-return={focusKey} aria-busy={working || undefined}>{children}</button>
    {error && <Fault />}
  </>;
}

export function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return <label className="cw-check">
    <input type="checkbox" checked={checked} onChange={e => onChange(e.currentTarget.checked)} />
    <span>{children}</span>
  </label>;
}

export function focusReturn(key?: string) {
  queueMicrotask(() => {
    const target = key && document.querySelector<HTMLElement>('[data-return="' + key + '"]:not(:disabled)');
    (target || document.querySelector<HTMLElement>("[data-sharing-heading]"))?.focus();
  });
}

export function Confirm({ label, details, disabled, onConfirm, danger = true }: {
  label: string; details: ReactNode; disabled?: boolean; onConfirm: () => unknown; danger?: boolean;
}) {
  const { t } = useShare();
  const [open, setOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  function close() {
    setOpen(false);
    focusReturn(id);
  }
  useEffect(() => { if (open) heading.current?.focus(); }, [open]);
  return <div className="cw-stack" onKeyDown={event => {
    if (open && event.key === "Escape") { event.stopPropagation(); event.preventDefault(); close(); }
  }}>
    {!open ? <div><Action disabled={disabled} danger={danger} focusKey={id}
      onClick={() => setOpen(true)}>{label}</Action></div> :
      <section role="group" aria-labelledby={id} className="cw-inset cw-stack">
        <h4 ref={heading} id={id} tabIndex={-1}>{label}</h4>
        {details}
        <div className="cw-row">
          <Action disabled={disabled} danger={danger} primary={!danger} onClick={async () => {
            if (await onConfirm() !== null) close();
          }}>{t.confirm}</Action>
          <Action onClick={close}>{t.cancel}</Action>
        </div>
      </section>}
  </div>;
}

export function Screen({ title, children, back }: { title: string; children: ReactNode; back: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <section className="cw-stack" onKeyDown={event => {
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); back(); }
  }}>
    <h3 ref={heading} tabIndex={-1}>{title}</h3>
    {children}
  </section>;
}

export function Deadline({ stamp, locale }: { stamp: string; locale: Language }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);
  const expired = useExpiredAt(stamp);
  const duration = Date.parse(stamp) - now;
  const formatter = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-GB", {
    dateStyle: "medium", timeStyle: "medium", hourCycle: "h23",
  });
  const unit = duration > 86400000 ? "day" : duration > 3600000 ? "hour" : "minute";
  const quantity = Math.ceil(duration / { day: 86400000, hour: 3600000, minute: 60000 }[unit]);
  const remaining = expired || duration <= 0 ? messages[locale].expired :
    new Intl.RelativeTimeFormat(locale, { numeric: "always" }).format(quantity, unit);
  return <time dateTime={stamp} title={stamp} suppressHydrationWarning>
    {formatter.format(new Date(stamp))} · {formatter.resolvedOptions().timeZone} · {remaining}
  </time>;
}
