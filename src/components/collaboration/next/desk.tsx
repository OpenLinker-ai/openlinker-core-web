import { useEffect, useRef, useState } from "react";
import { actionName, domainName, reasonName, roleName, workbenchMessages, workCounts } from "@/messages/collaboration-next";
import type { Locale } from "@/lib/i18n";
import {
  defaults, deskGroup, deskResponse, filters, periods, roles, sources,
  type DeskAction, type DeskGroup, type DeskPage, type Filters,
} from "./desk-schema";
import { ActionDetail, type Selected } from "./detail";
import { Reading, Timestamp, useBoundary, useClock, useCurrent, type Workspace } from "./read";
import { lanes, type WorkbenchLocation } from "./routes";
import { loadChoices, saveChoices } from "./storage";
import { zoneName } from "./time";

function initial(panel: Workspace, target: WorkbenchLocation["target"]) {
  const saved = filters.safeParse(loadChoices(panel.client.scope));
  const current = saved.success ? saved.data : defaults;
  const selected = filters.safeParse({ ...current, lane: target.lane ?? current.lane });
  return selected.success ? selected.data : defaults;
}

function pathFor(value: Filters, cursor?: string) {
  const params = new URLSearchParams({ lane: value.lane, limit: "20" });
  if (value.source) params.set("source", value.source);
  if (value.role) params.set("role", value.role);
  if (value.due) params.set("due", value.due);
  if (value.due === "today" || value.due === "week") params.set("zone", zoneName());
  if (cursor) params.set("cursor", cursor);
  return "/desk?" + params;
}

function FilterPanel({ locale, value, change }: { locale: Locale; value: Filters; change: (next: Filters) => void }) {
  const t = workbenchMessages[locale];
  const options = { source: sources, role: roles, due: periods };
  return <aside className="cw-panel cw-stack cw-desk-filters" aria-label={t.filter}>
    {(["source","role","due"] as const).map(key => <label key={key} className="cw-field">
      {t[key]}<select value={value[key]} aria-label={t[key]}
        onChange={e => change(filters.parse({ ...value, [key]: e.target.value }))}>
        <option value="">{t.all}</option>
        {options[key].map(v => <option key={v} value={v}>
          {key === "role" ? roleName(v, locale) : key === "source" ? domainName(v, locale) : t[v as typeof periods[number]]}
        </option>)}
      </select>
    </label>)}
    {(value.role || value.due || value.source) && <button type="button" className="cw-link" onClick={() => change({ ...defaults, lane: value.lane })}>
      {t.reset}</button>}
  </aside>;
}

type RowsProps = { panel: Workspace; open: (row: DeskAction) => void; active?: string; now: number };
function Rows({ panel, rows, active, open, now }: RowsProps & { rows: DeskAction[] }) {
  const { locale } = panel;
  const t = workbenchMessages[locale];
  return rows.map(row => {
    const date = row.effective_until || row.hard_until || row.due_at || row.next_check_at;
    if (row.hard_until && Date.parse(row.hard_until) <= now) return null;
    return <button key={row.action_ref} type="button" className="cw-desk-action" aria-current={active === row.action_ref || undefined}
      data-action-ref={row.action_ref} onClick={() => open(row)}>
      <span className="cw-row cw-between"><strong>{actionName(row.kind, locale)}</strong>
        <span className="cw-badge">{roleName(row.role, locale)}</span></span>
      <span dir="auto">{row.label || domainName(row.source, locale)}</span>
      {row.responsible_label && <span>{t.responsibility} · <bdi>{row.responsible_label}</bdi></span>}
      {row.reason && <span className="cw-muted">{reasonName(row.reason, locale)}</span>}
      {row.lane === "waiting" && <span className="cw-muted"><Timestamp locale={locale} value={row.since} now={now} elapsed/></span>}
      {date && <span className="cw-muted">{row.effective_until ? t.effective : row.hard_until ? t.until : row.due_at ? t.soft : t.nextCheck}
        {" · "}<Timestamp locale={locale} value={date} now={now}/></span>}
    </button>;
  });
}

function GroupContents(props: RowsProps & { group: DeskGroup; prior?: string[]; cursors?: string[] }) {
  const { panel, group, prior = [], cursors = [] } = props;
  const [cursor, more] = useState("");
  const t = workbenchMessages[panel.locale];
  const key = cursor && cursor === group.more && !cursors.includes(cursor)
    ? "/desk/groups/" + encodeURIComponent(group.group_ref) + "?cursor=" + encodeURIComponent(cursor) : null;
  const ids = [...prior, ...group.actions.map(row => row.action_ref)];
  const query = useCurrent(panel, key, async signal => {
    const next = deskGroup.parse(await panel.client.read(key!, signal));
    if (next.group_ref !== group.group_ref || next.actions.some(row => ids.includes(row.action_ref) || row.lane !== group.actions[0]?.lane)
      || next.more === cursor || (next.more && cursors.includes(next.more))) throw Error("invalid_group");
    return next;
  });
  return <>
    <Rows {...props} rows={group.actions}/>
    {key ? <>
      <Reading query={query} locale={panel.locale}/>
      {query.data && <GroupContents {...props} group={query.data} prior={ids} cursors={[...cursors, cursor]}/>}
    </> : group.more && <button type="button" className="cw-link" onClick={() => more(group.more!)}>{t.more}</button>}
  </>;
}

function retainVisible(before: DeskPage, after: DeskPage): DeskPage {
  const visible = new Map(after.groups.flatMap(group => group.actions.map(row => [row.action_ref, row] as const)));
  const groups = before.groups.flatMap(group => {
    const actions = group.actions.flatMap(row => {
      const live = visible.get(row.action_ref);
      if (!live || live.source !== row.source || live.object_ref !== row.object_ref || live.role !== row.role ||
        live.kind !== row.kind || Object.entries(row.target).some(([key,value]) => live.target[key] !== value)) return [];
      return [live];
    });
    return actions.length ? [{ ...group, actions }] : [];
  });
  const actions = groups.reduce((n, group) => n + group.actions.length, 0);
  const changed = actions !== before.shown.actions || actions !== after.shown.actions || after.updates;
  if (!changed && before.complete === after.complete) return { ...before, groups, lane_counts: after.lane_counts, counts: after.counts };
  return { ...before, groups, updates: true, shown: { actions, groups: groups.length }, complete: false, counts: null, lane_counts: null };
}

function useDesk(panel: Workspace, value: Filters, cursor: string) {
  const path = pathFor(value, cursor);
  const [page, store] = useState<{ key: string; current: DeskPage; newer?: DeskPage; last: DeskPage }>();
  const query = useCurrent(panel, path, async signal => {
    const result = deskResponse.parse(await panel.client.read(path, signal));
    if (result.lane !== value.lane) throw Error("unexpected_lane");
    return result;
  });
  const active = page?.key === path ? page : null;
  let current = active?.current;
  if (query.data && query.data !== active?.last) {
    const data = query.data;
    current = current && !cursor ? retainVisible(current, data) : data;
    store({ key: path, current, newer: current.updates && !cursor ? data : undefined, last: data });
  }
  const useUpdates = () => {
    if (active?.newer) store({ ...active, current: active.newer, newer: undefined });
    else query.reload();
  };
  return { ...query, current: query.error ? undefined : current, useUpdates };
}

export function Desk({ panel, target }: { panel: Workspace; target: WorkbenchLocation["target"] }) {
  const { locale } = panel;
  const t = workbenchMessages[locale];
  const [value, apply] = useState(() => initial(panel, target));
  const [cursor, page] = useState("");
  const [selected, select] = useState<Selected | null>(() => target.action_ref ? { ref: target.action_ref } : null);
  const list = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const exit = useRef<Selected | null>(null);
  const query = useDesk(panel, value, cursor);
  const data = query.current;
  const now = useClock(panel);
  const expiry = Math.min(...(data?.groups.flatMap(group => group.actions.flatMap(row =>
    [row.effective_until, row.hard_until].filter((v): v is string => Boolean(v)).map(Date.parse))) ?? []));
  useBoundary(panel, expiry);
  const counts = data?.lane_counts?.[value.lane];
  const filtered = value.source || value.role || value.due;
  const empty = filtered ? t.filtered : ({ mine: t.empty, waiting: t.emptyWaiting, later: t.emptyLater, verify: t.emptyVerify })[value.lane];
  const elements = () => Array.from(list.current?.querySelectorAll<HTMLButtonElement>("button[data-action-ref]") ?? []);
  const open = (row: DeskAction) => select({ ref: row.action_ref, previous: row,
    position: elements().findIndex(button => button.dataset.actionRef === row.action_ref) });
  const back = () => { exit.current = selected; select(null); };
  useEffect(() => {
    if (selected || !exit.current) return;
    const previous = exit.current;
    exit.current = null;
    const rows = elements();
    const same = rows.find(button => button.dataset.actionRef === previous.ref);
    (same ?? rows[previous.position ?? -1] ?? heading.current)?.focus();
  }, [selected]);
  const change = (next: Filters) => {
    saveChoices(panel.client.scope, next);
    page("");
    select(null);
    apply(next);
  };
  const next = (key: string) => {
    page(key);
    select(null);
    heading.current?.focus();
  };
  return <div className="cw-stack cw-desk" data-open={Boolean(selected)}>
    <div className="cw-tabs cw-desk-lanes" role="group" aria-label={t.lanes}>
      {lanes.map(lane => <button key={lane} type="button" aria-current={lane === value.lane || undefined}
        onClick={() => change({ ...value, lane })}>
        {t[lane]}{data?.lane_counts && <span className="cw-badge">{data.lane_counts[lane].actions}</span>}
      </button>)}
    </div>
    <div className="cw-desk-columns">
      <FilterPanel locale={locale} value={value} change={change}/>
      <div ref={list} className="cw-stack cw-desk-list" aria-label={t.groups} role="region">
        <div className="cw-row cw-between">
          <h2 tabIndex={-1} ref={heading} aria-live="polite">{data ? workCounts(locale, counts?.actions ?? data.shown.actions, counts?.groups) : t[value.lane]}</h2>
          <button type="button" className="cw-link" disabled={query.pending} onClick={query.reload}>{t.updateList}</button>
        </div>
        <Reading query={query} locale={locale}/>
        {data && !data.complete && <div className="cw-row cw-alert">
          <span role="status">{t.unresolved}</span>
          <button type="button" className="cw-button" disabled={query.pending} onClick={query.reload}>{t.recheck}</button>
          {data.coverage.map((source,i) => source.cursor && <button key={i} type="button" className="cw-button"
            onClick={() => next(source.cursor!)}>{t.continueSource}</button>)}
        </div>}
        {data?.updates && <div className="cw-row cw-inset">
          <span role="status">{t.newer}</span>
          <button type="button" className="cw-button" onClick={() => cursor ? next("") : query.useUpdates()}>{t.viewNew}</button>
        </div>}
        {data?.complete && !data.groups.length && <p className="cw-panel cw-muted">{empty}</p>}
        {data?.groups.map(group => <article className="cw-panel cw-desk-group" key={group.group_ref}>
          <GroupContents panel={panel} group={group} active={selected?.ref} open={open} now={now}/>
        </article>)}
        <div className="cw-row cw-between">
          {cursor && <button type="button" className="cw-button" onClick={() => next("")}>{t.first}</button>}
          {data?.next && <button type="button" className="cw-button" onClick={() => next(data.next!)}>{t.next}</button>}
        </div>
      </div>
      {selected ? <ActionDetail key={selected.ref} panel={panel} selected={selected} back={back}/>
        : <p className="cw-panel cw-muted cw-desk-hint">{t.selectionHint}</p>}
    </div>
  </div>;
}
