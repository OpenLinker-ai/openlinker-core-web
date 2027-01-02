import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { useWork } from "@/components/collaboration/context";
import type { Audience } from "@/lib/collaboration/contract";
import { Confirm } from "@/components/collaboration/ui";
import type { Names } from "@/lib/collaboration/extensions/parts";
import { extensionMessages } from "@/messages/collaboration-extensions";

export type Patch = Record<string, unknown>;
export type Change = (patch: Patch, valid: boolean) => void;
export type ReadStatus = { state: string; reload: () => void };

export function useExtension() {
  const context = useWork();
  const { caps, locale, features } = context;
  const allowed = (kind: string) => caps.allowed_actions.includes(kind);
  const active = (feature: string) => caps.mode === "on" && caps.features.includes(feature) && !features.finishing.includes(feature);
  return { ...context, t: extensionMessages[locale], allowed, active };
}

export function Report({ patch, valid, onChange }: { patch: Patch; valid: boolean; onChange: Change }) {
  const signature = JSON.stringify(patch);
  const publish = useEffectEvent(() => onChange(patch, valid));
  useEffect(() => { publish(); }, [signature, valid]);
  return null;
}

export function useClock(deadlines: number[]) {
  const [now, setNow] = useState(() => Date.now());
  const next = Math.min(...deadlines.filter(at => Number.isFinite(at) && at > now));
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2147483647, Math.max(1, next - Date.now())));
    return () => clearTimeout(timer);
  }, [next, now]);
  return now;
}

export function DateStamp({ value }: { value: string }) {
  const { locale } = useWork();
  const formatted = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
    dateStyle: "medium", timeStyle: "long",
  }).format(new Date(value));
  return <time dateTime={value} title={value} suppressHydrationWarning>{formatted}</time>;
}

export function ReadNotice({ view, changed = false }: { view: ReadStatus; changed?: boolean }) {
  const { t, refresh } = useExtension();
  if (!changed && view.state === "loading") return <p role="status" className="cw-muted">{t.loading}</p>;
  const closed = view.state === "signed_out" || view.state === "unavailable";
  return <div role="alert" className="cw-row cw-alert">
    <span>{changed ? t.changed : closed ? t.unavailable : t.failed}</span>
    {!closed && <button type="button" className="cw-button" onClick={changed ? refresh : view.reload}>{t.retry}</button>}
  </div>;
}

export function Recipients({ audience, display }: { audience: Audience; display: Names }) {
  const { t } = useExtension();
  return <div>
    <h4>{t.people}</h4>
    <ul>
      {audience.map(row => <li className="cw-row cw-strip" key={row.term_id}>
        <span className="cw-badge">{row.slot === "O" ? t.owner : row.slot === "L" ? t.lead : t.reviewer} · {row.slot}</span>
        <span>{display?.[row.person_ref] || t.unknownName}</span>
        <span className="cw-code">{row.person_ref}</span>
        <span className="cw-code">{t.terms} {row.term_id}</span>
      </li>)}
    </ul>
  </div>;
}

export function ConfirmAction({ label, confirm, children, onConfirm, disabled = false }: {
  label: string; confirm: string; children: ReactNode; onConfirm: () => Promise<unknown>; disabled?: boolean;
}) {
  return <Confirm trigger={label} label={confirm} danger disabled={disabled} act={onConfirm}>{children}</Confirm>;
}

export function usePages(path: string) {
  const { t } = useExtension();
  const [stack, setStack] = useState<string[]>([]);
  const cursor = stack.at(-1);
  const url = cursor ? path + (path.includes("?") ? "&" : "?") + new URLSearchParams({ cursor }) : path;
  function navigation(next?: string | null) {
    if (!next && !stack.length) return null;
    return <div className="cw-row">
      {stack.length > 0 && <button type="button" className="cw-button" onClick={() => setStack(old => old.slice(0, -1))}>{t.previous}</button>}
      {next && <button type="button" className="cw-button" onClick={() => setStack(old => [...old, next])}>{t.next}</button>}
    </div>;
  }
  return { url, navigation };
}

export function Check({ children, checked, disabled, onChange }: {
  children: ReactNode; checked: boolean; disabled?: boolean; onChange: (checked: boolean) => void;
}) {
  return <label className="cw-check">
    <input type="checkbox" disabled={disabled} checked={checked} onChange={event => onChange(event.target.checked)} />
    <span>{children}</span>
  </label>;
}

export function Reorder<T>({ items, index, name, change }: {
  items: T[]; index: number; name: string; change: (next: T[]) => void;
}) {
  const { t, busy } = useExtension();
  if (items.length < 2 || index < 0) return null;
  function move(to: number) {
    const next = [...items];
    next.splice(to, 0, ...next.splice(index, 1));
    change(next);
  }
  return <div className="cw-row">
    <button type="button" className="cw-button" disabled={busy || !index} onClick={() => move(index - 1)}
      aria-label={t.moveUp + " " + (index + 1) + " · " + name}>{t.moveUp} {index + 1}</button>
    <button type="button" className="cw-button" disabled={busy || index === items.length - 1} onClick={() => move(index + 1)}
      aria-label={t.moveDown + " " + (index + 1) + " · " + name}>{t.moveDown} {index + 1}</button>
  </div>;
}
