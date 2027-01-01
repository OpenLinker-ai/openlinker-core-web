import Link from "next/link";
import { useEffect, useRef } from "react";
import { actionName, domainName, reasonName, roleName, workbenchMessages } from "@/messages/collaboration-next";
import { actionDetail, type DeskAction } from "./desk-schema";
import { Preferences } from "./preferences";
import { Reading, Timestamp, useBoundary, useClock, useCurrent, type Workspace } from "./read";
import { destination, workbenchHref } from "./routes";

export type Selected = { ref: string; previous?: DeskAction; position?: number };

export function useSelected(panel: Workspace, selected: Selected | null, closeout = false) {
  const ref = selected?.ref;
  const path = ref ? (closeout ? "/closeout/" : "/desk/actions/") + encodeURIComponent(ref) : null;
  return useCurrent(panel, path, async signal => {
    const result = actionDetail.parse(await panel.client.read(path!, signal));
    const previous = selected?.previous;
    if ((closeout ? result.responsibility_ref : result.action_ref) !== ref) throw Error("mismatched_reference");
    if (previous && (previous.source !== result.source || previous.object_ref !== result.object_ref ||
      previous.role !== result.role || previous.kind !== result.kind ||
      Object.entries(previous.target).some(([key,value]) => result.target[key] !== value))) throw Error("changed_action");
    return result;
  });
}

export function actionHref(row: DeskAction, closeout: boolean) {
  const original = destination(row.route_kind, row.target, row.kind);
  if (!original) return null;
  if (row.route_kind !== "checks" || (!row.target.review_id && !row.target.round_id)) return original;
  const target: Record<string, string> = closeout && row.responsibility_ref
    ? { responsibility_ref: row.responsibility_ref } : { action_ref: row.action_ref };
  return workbenchHref({ panel: "checks", target });
}

export function ActionDetail({ panel, selected, back, closeout = false }: {
  panel: Workspace; selected: Selected; back: () => void; closeout?: boolean;
}) {
  const { locale } = panel;
  const t = workbenchMessages[locale];
  const query = useSelected(panel, selected, closeout);
  const now = useClock(panel);
  const title = useRef<HTMLHeadingElement>(null);
  const row = query.data;
  const expiry = row?.hard_until ? Date.parse(row.hard_until) : Infinity;
  const wake = row?.effective_until ? Date.parse(row.effective_until) : Infinity;
  const boundary = Math.min(expiry, wake);
  useBoundary(panel, boundary);
  const active = row && expiry > now;
  const href = active && actionHref(row, closeout);
  useEffect(() => { title.current?.focus(); }, []);
  return <aside className="cw-panel cw-stack cw-desk-detail" aria-label={t.detail}>
    <div className="cw-row cw-between">
      <h2 ref={title} tabIndex={-1}>{active ? actionName(row.kind, locale) : t.detail}</h2>
      <button type="button" className="cw-link" onClick={back}>{t.back}</button>
    </div>
    <Reading query={query} locale={locale} personal/>
    {!active && row && <p role="status">{t.notCurrent}</p>}
    {active && <>
      {row.label && <h3 dir="auto">{row.label}</h3>}
      {selected.previous && selected.previous.revision !== row.revision && <p role="status">{t.changeNotice}</p>}
      <p className="cw-muted">{domainName(row.source, locale)} · {roleName(row.role, locale)}</p>
      {row.responsible_label && <p>{t.responsibility} · <bdi>{row.responsible_label}</bdi></p>}
      {row.reason && <p>{reasonName(row.reason, locale)}</p>}
      <dl className="cw-desk-times">
        <dt>{row.lane === "waiting" ? t.waitingSince : t.since}</dt>
        <dd><Timestamp locale={locale} value={row.since} now={row.lane === "waiting" ? now : undefined} elapsed/></dd>
        {row.due_at && <><dt>{t.soft}</dt><dd><Timestamp locale={locale} value={row.due_at} now={now}/></dd></>}
        {row.hard_until && <><dt>{t.until}</dt><dd><Timestamp locale={locale} value={row.hard_until} now={now}/></dd></>}
        {row.requested_until && <><dt>{t.requested}</dt><dd><Timestamp locale={locale} value={row.requested_until}/></dd></>}
        {row.effective_until && <><dt>{t.effective}</dt><dd><Timestamp locale={locale} value={row.effective_until} now={now}/></dd></>}
        {row.next_check_at && <><dt>{t.nextCheck}</dt><dd><Timestamp locale={locale} value={row.next_check_at} now={now}/></dd></>}
        {row.verify?.last_checked_at && <><dt>{t.lastChecked}</dt><dd><Timestamp locale={locale} value={row.verify.last_checked_at}/></dd></>}
      </dl>
      {!query.pending && (href ?
        <div><Link className="cw-primary" href={href} prefetch={false}>{row.lane === "verify" ? t.checkStatus : t.openOriginal}</Link></div>
        : <p className="cw-muted">{t.noControl}</p>)}
      {href && !closeout && <Preferences key={JSON.stringify([row.action_ref, row.revision, row.kind,
        row.role, row.lane, row.recipient_ref, row.preference_version, row.allowed_actions, row.can_snooze,
        row.hard_until, row.due_at, row.effective_until, row.target])}
        panel={panel} row={row} rechecking={query.pending}/>}
    </>}
  </aside>;
}
