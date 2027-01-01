import { useCallback, useEffect, useEffectEvent, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { useSession } from "next-auth/react";
import type { z } from "zod";
import { useRead, useWork } from "@/components/collaboration/context";
import { automationMessages, type AutomationCopy } from "@/messages/collaboration-automation";
import { asFailure } from "@/lib/collaboration/wire";
import { privateCore, type PrivateCore } from "@/lib/collaboration/extensions/automation/core";
import { permission } from "@/lib/collaboration/extensions/automation/shared";

export function useAutomation() {
  const work = useWork();
  const copy = automationMessages[work.locale];
  function has(feature: string) {
    return work.caps.features.includes(feature) && (work.caps.mode === "on" || work.caps.mode === "drain");
  }
  function can(kind: string) {
    const group = kind.split(".")[0];
    const feature = group === "gate" ? "flows" : group + "s";
    const mode = work.features?.finishing.includes(feature) ? "drain" : work.caps.mode;
    return permission({ ...work.caps, mode }, feature, kind);
  }
  return { ...work, copy, has, can };
}

export function usePrivateAutomation() {
  const context = useWork("private");
  return { ...context, copy: automationMessages[context.locale] };
}

export function statusName(copy: AutomationCopy, value: string) {
  return Object.hasOwn(copy, value) ? copy[value as keyof AutomationCopy] : value;
}
export function Time({ value, zone }: { value: string; zone?: string }) {
  const { locale } = useWork("private");
  const formatted = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-GB", {
    dateStyle: "medium", timeStyle: "medium", timeZone: zone, hourCycle: "h23",
  }).format(new Date(value));
  return <time dateTime={value} title={value}>{formatted}</time>;
}
export function Json({ value }: { value: unknown }) {
  return <pre className="cw-inset cw-code cw-plain" dir="auto">{JSON.stringify(value, null, 2)}</pre>;
}
export function Field({ label, value, set, multiline, type = "text", required, invalid, autoComplete = "off" }: {
  label: string; value: string; set: (value: string) => void; multiline?: boolean; type?: string;
  required?: boolean; invalid?: string; autoComplete?: string;
}) {
  const id = useId();
  const props = {
    value, required, autoComplete, "aria-invalid": invalid ? true : undefined, "aria-describedby": invalid ? id : undefined,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(event.currentTarget.value),
  };
  return <label className="cw-field">{label}
    {multiline ? <textarea rows={3} {...props} /> : <input type={type} {...props} />}
    {invalid && <span id={id} className="cw-mark">{invalid}</span>}
  </label>;
}
export function Check({ label, value, set }: { label: string; value: boolean; set: (checked: boolean) => void }) {
  return <label className="cw-check"><input type="checkbox" checked={value} onChange={e => set(e.currentTarget.checked)} />{label}</label>;
}

type ButtonProps = {
  children: ReactNode; onClick: () => void | Promise<unknown>; primary?: boolean; danger?: boolean; disabled?: boolean;
  label?: string; expanded?: boolean; controls?: string;
};
export function Button({ children, onClick, primary, danger, disabled, label, expanded, controls }: ButtonProps) {
  const { busy } = useWork("private");
  const active = useRef(false);
  async function click() {
    if (active.current || busy || disabled) return;
    active.current = true;
    try {
      await onClick();
    } finally {
      active.current = false;
    }
  }
  return <button type="button" className={danger ? "cw-danger" : primary ? "cw-primary" : "cw-button"}
    aria-label={label} aria-expanded={expanded} aria-controls={controls} disabled={busy || disabled} onClick={click}>
    {children}
  </button>;
}
export function Confirm({ label, action, onConfirm, danger, children, disabled }: {
  label: string; action: string; onConfirm: ButtonProps["onClick"]; danger?: boolean; children: ReactNode; disabled?: boolean;
}) {
  const { copy } = usePrivateAutomation();
  const [open, setOpen] = useState(false);
  const id = useId();
  return <div className="cw-stack">
    <div><Button expanded={open} controls={id} danger={danger} disabled={disabled} onClick={() => setOpen(!open)}>{label}</Button></div>
    <div id={id} hidden={!open} className="cw-inset cw-stack" role="group" aria-label={label}>
      {open && <>
        {children}
        <div className="cw-row">
          <Button primary={!danger} danger={danger} disabled={disabled} onClick={async () => {
            const result = await onConfirm();
            if (result !== null) setOpen(false);
          }}>{action}</Button>
          <Button onClick={() => setOpen(false)}>{copy.cancel}</Button>
        </div>
      </>}
    </div>
  </div>;
}

export type ReadStatus = {
  state: string;
  reload: () => void;
};
export function Status({ query, empty }: { query: ReadStatus; empty?: string }) {
  const { copy } = usePrivateAutomation();
  if (query.state === "loading") return <p className="cw-muted" role="status">{copy.loading}</p>;
  if (query.state === "loaded_empty") return empty ? <p className="cw-muted">{empty}</p> : null;
  if (query.state === "loaded") return null;
  return <div className="cw-alert cw-row cw-between" role="alert">
    <span>{query.state === "unavailable" ? copy.unavailable : query.state === "signed_out" ? copy.signedOut : copy.unverified}</span>
    <Button onClick={query.reload}>{copy.refresh}</Button>
  </div>;
}

export function usePage<T extends { next_cursor: string | null }>(path: string | null, schema: z.ZodType<T>) {
  const [navigation, setNavigation] = useState<{ path: string | null; cursors: string[] }>({ path, cursors: [] });
  const cursors = path === navigation.path ? navigation.cursors : [];
  const cursor = cursors.at(-1);
  const url = path && cursor ? path + (path.includes("?") ? "&" : "?") + "cursor=" + encodeURIComponent(cursor) : path;
  const query = useRead(url, schema);
  const next = query.data?.next_cursor;
  return {
    ...query,
    previous: cursors.length ? () => setNavigation({ path, cursors: cursors.slice(0, -1) }) : null,
    next: next && !cursors.includes(next) ? () => setNavigation({ path, cursors: [...cursors, next] }) : null,
  };
}
export function Pager({ query }: { query: { next: (() => void) | null; previous: (() => void) | null } }) {
  const { copy } = usePrivateAutomation();
  if (!query.next && !query.previous) return null;
  return <div className="cw-row">
    {query.previous && <Button onClick={query.previous}>{copy.previous}</Button>}
    {query.next && <Button onClick={query.next}>{copy.next}</Button>}
  </div>;
}

export function usePrivateCore() {
  const { data, status } = useSession();
  const jwt = status === "authenticated" && !data?.authError ? data?.jwt : undefined;
  return useMemo(() => jwt ? privateCore(jwt) : null, [jwt]);
}
export function useCoreRead<T>(key: string | null, load: (api: PrivateCore, signal: AbortSignal) => Promise<T>) {
  const core = usePrivateCore();
  const { identify, epoch, watch } = useWork("private");
  const [count, setCount] = useState(0);
  const reload = useCallback(() => setCount(n => n + 1), []);
  const identity = useMemo(() => ({ key, core, count }), [key, core, count]);
  const [read, setRead] = useState<{ identity: typeof identity; epoch: number; data: T | null; state: string } | null>(null);
  const readLatest = useEffectEvent(load);
  useEffect(() => {
    if (!identity.key || !identity.core) return;
    const abort = new AbortController();
    const pending = Promise.resolve().then(() => {
      abort.signal.throwIfAborted();
      return readLatest(identity.core!, abort.signal);
    }).then(data => {
      if (!abort.signal.aborted) setRead({ identity, epoch, data, state: "loaded" });
    }, error => {
      if (abort.signal.aborted) return;
      const failure = asFailure(error);
      identify?.(failure);
      setRead({ identity, epoch, data: null, state: failure.state });
    });
    const release = watch?.(pending);
    return () => { release?.(); abort.abort(); };
  }, [identity, identify, epoch, watch]);
  return read?.identity === identity ? { data: read.data, state: read.state, reload, refreshing: read.epoch !== epoch }
    : { data: null, state: core ? "loading" : "signed_out", reload, refreshing: false };
}

export function useExpired(until: string | null) {
  const [now, setNow] = useState(() => Date.now());
  const limit = until ? Date.parse(until) : 0;
  useEffect(() => {
    if (!limit || now >= limit) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(Math.max(limit - Date.now(), 1), 2147483647));
    return () => clearTimeout(timer);
  }, [limit, now]);
  return !limit || now >= limit;
}

export function useCoreWrite() {
  const api = usePrivateCore();
  const { identify } = useWork("private");
  const active = useRef<AbortController | null>(null);
  const [state, setState] = useState<"ready" | "sending" | "unknown" | "done">("ready");
  useEffect(() => () => active.current?.abort(), [api]);
  async function submit<T>(write: (api: PrivateCore, signal: AbortSignal) => Promise<T>) {
    if (!api || state !== "ready" || active.current) return null;
    const operation = new AbortController();
    active.current = operation;
    setState("sending");
    try {
      const data = await write(api, operation.signal);
      if (operation.signal.aborted) return null;
      setState("done");
      return data;
    } catch (error) {
      if (!operation.signal.aborted) {
        identify?.(asFailure(error));
        setState("unknown");
      }
      return null;
    } finally {
      active.current = null;
    }
  }
  return { submit, state };
}
