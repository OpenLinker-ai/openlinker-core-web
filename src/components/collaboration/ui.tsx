"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Choice } from "./choice";
import { useExpiredAt } from "./expiry";

import { failureText, useWork } from "@/components/collaboration/context";
import type { Brief } from "@/lib/collaboration/contract";
import type { WorkError } from "@/lib/collaboration/wire";
import type { Locale } from "@/lib/i18n";
import { collaborationMessages, stateName } from "@/messages/collaboration";

export { Choice, useExpiredAt };

export function Time({ stamp, zone, locale }: { stamp: string; zone?: string | null; locale: Locale }) {
  let label: string;
  try {
    label = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-GB", {
      dateStyle: "medium", timeStyle: "short", hourCycle: "h23", timeZone: zone ?? undefined,
    }).format(new Date(stamp));
  } catch {
    label = stamp;
  }
  return <time dateTime={stamp} title={stamp} suppressHydrationWarning>{label}{zone ? " · " + zone : ""}</time>;
}

export function Badge({ state }: { state: string }) {
  const { locale } = useWork();
  return <span className={"cw-badge" + (["unmet", "changes_requested", "void", "expired", "overdue", "rejected"].includes(state) ? " cw-mark" : "")}>
    {stateName(state, locale)}
  </span>;
}

export function ResultState({ value, empty }: {
  value: { state: string; error?: WorkError | null; reload: () => void };
  empty?: string;
}) {
  const { copy, locale } = useWork();
  if (value.state === "loaded") return null;
  if (value.state === "loading") return <p className="cw-muted" role="status">{copy.loading}</p>;
  if (value.state === "loaded_empty") return <p className="cw-empty">{empty ?? copy.empty}</p>;
  return <div role="alert" className="cw-alert cw-row cw-between">
    <span>{value.error ? failureText(value.error,locale) : copy.retryable}</span>
    <button type="button" className="cw-button" onClick={value.reload}>{copy.refresh}</button>
  </div>;
}

export function Pagination({ page, cursor, onChange, reload }: {
  page?: { next_cursor: string | null; as_of: string; checked_at?: string; refresh_available?: boolean } | null;
  cursor: string; onChange: (value: string) => void; reload: () => void;
}) {
  const { copy, locale } = useWork();
  return <div className="cw-row cw-between cw-muted">
    {page && <span>{copy.readTime} <Time stamp={page.as_of} locale={locale} />
      {page.checked_at && <> · {copy.checked} <Time stamp={page.checked_at} locale={locale} /></>}
    </span>}
    <div className="cw-row">
      {page?.refresh_available && <button type="button" className="cw-link" onClick={() => cursor ? onChange("") : reload()}>{copy.refreshAvailable}</button>}
      {cursor && <button type="button" className="cw-button" onClick={() => onChange("")}>{copy.first}</button>}
      {page?.next_cursor && <button type="button" className="cw-button" onClick={() => onChange(page.next_cursor!)}>{copy.next}</button>}
    </div>
  </div>;
}

export function query(path: string, values: Record<string,string | undefined | null>) {
  const args = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) if (value) args.set(key, value);
  return args.size ? path + "?" + args.toString() : path;
}

export function Confirm({ trigger, label, children, act, disabled, danger = false, primary = false }: {
  trigger: string; label: string; children: ReactNode; act: () => void | Promise<unknown>;
  disabled?: boolean; danger?: boolean; primary?: boolean;
}) {
  const { busy, copy } = useWork();
  const [open,setOpen] = useState(false);
  return <>
    <button type="button" disabled={busy || disabled} className={danger ? "cw-danger" : primary ? "cw-primary" : "cw-button"} onClick={() => setOpen(true)}>{trigger}</button>
    {open && <Choice label={label} cancel={copy.cancel} disabled={busy || disabled} danger={danger}
      dismiss={() => setOpen(false)} accept={() => { setOpen(false); void act(); }}>{children}</Choice>}
  </>;
}

export function BriefView({ brief, title = true }: { brief: Brief; title?: boolean }) {
  const { copy, locale } = useWork();
  return <div className="cw-stack">
    {title && <h2 className="cw-plain">{brief.title}</h2>}
    <div className="cw-row cw-muted">
      {brief.due_at ? <span>{copy.due} <Time stamp={brief.due_at} zone={brief.due_zone} locale={locale} /></span> : copy.noDue}
      {brief.external_ref && <span className="cw-code">{copy.external} · {brief.external_ref}</span>}
    </div>
    <h3>{copy.criteria}</h3>
    <ol className="cw-criteria">{brief.criteria.map(row => <li key={row.id}><span className="cw-plain">{row.text}</span></li>)}</ol>
  </div>;
}

export function OneTimeLink({ link, locale, close }: { link: string; locale: Locale; close: () => void }) {
  const [copied,setCopied] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const copy = collaborationMessages[locale];
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
    } catch {
      field.current?.focus();
      field.current?.select();
    }
  };
  return <div className="cw-inset cw-stack" role="status">
    <label className="cw-field">{copy.inviteLink}<input ref={field} autoComplete="off" readOnly value={link} onFocus={event => event.currentTarget.select()} /></label>
    <p className="cw-muted">{copy.inviteHelp}</p>
    <div className="cw-row">
      <button type="button" className="cw-primary" onClick={() => void copyLink()}>{copied ? copy.copied : copy.copy}</button>
      <button type="button" className="cw-button" onClick={close}>{copy.close}</button>
    </div>
  </div>;
}

export function inviteURL(path: "/invite" | "/collaboration/join", value: string) {
  const fragment = value.replace(/^#?(?:token=)?/, "");
  return window.location.origin + path + "#" + new URLSearchParams({ token: fragment });
}

export function useInvitation(path: "/invite" | "/collaboration/join") {
  const [value,setValue] = useState<string | null>(null);
  const captured = useRef(false);
  const cache = path === "/invite" ? "ol:agent-invitation" : null;
  const clear = useCallback(() => {
    setValue("");
    if (cache) {
      try { sessionStorage.removeItem(cache); } catch {}
    }
  }, [cache]);
  useEffect(() => {
    if (captured.current) return;
    captured.current = true;
    const hash = window.location.hash.slice(1);
    const params = new URLSearchParams(hash);
    const fragment = params.getAll("token").length === 1 && params.size === 1 ? params.get("token") : "";
    window.history.replaceState(window.history.state, "", path);
    let token = fragment ?? "";
    if (cache) {
      try {
        if (hash) {
          sessionStorage.removeItem(cache);
          if (token && token.length <= 1024) sessionStorage.setItem(cache, token);
        } else token = sessionStorage.getItem(cache) ?? "";
      } catch {}
    }
    queueMicrotask(() => setValue(token.length <= 1024 ? token : ""));
  }, [cache, path]);
  return { token: value, clear };
}

export function usePatch() {
  const [extensions,setExtensions] = useState<{ patch: Record<string,unknown>; valid: boolean }>({ patch:{}, valid:true });
  const onChange = useCallback((patch: Record<string,unknown>, valid: boolean) => {
    setExtensions(previous => valid === previous.valid && JSON.stringify(previous.patch) === JSON.stringify(patch)
      ? previous : { patch, valid });
  }, []);
  return { ...extensions, onChange };
}
