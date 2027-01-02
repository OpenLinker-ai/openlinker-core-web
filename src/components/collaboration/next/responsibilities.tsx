import Link from "next/link";
import { useState } from "react";
import { z } from "zod";
import { collaborationMessages } from "@/messages/collaboration";
import { actionName, domainName, reasonName, roleName, workbenchMessages } from "@/messages/collaboration-next";
import { deskTarget } from "./desk-schema";
import { ActionDetail } from "./detail";
import { pageCursor, reference, timestamp } from "./protocol";
import { Pages, Reading, Timestamp, useBoundary, useCurrent, useCursor, type Workspace } from "./read";
import { destination, workbenchHref } from "./routes";

const source = z.string().regex(/^[a-z][a-z0-9_-]{0,95}$/);
const responsibility = z.object({
  responsibility_ref: reference, action_ref: reference, source, kind: source, role: reference,
  state: z.enum(["unknown","unresolved"]), disposition: z.enum(["unknown","original","vacant","specialist"]),
  reason: source.nullable(), route_kind: source, object_ref: reference, target: deskTarget,
  label: z.string().max(1024).nullable(), checked_at: timestamp, recheck_at: timestamp.nullable(),
});
const report = z.object({
  items: z.array(responsibility).max(20), next: pageCursor.nullable(), checked_at: timestamp, cleared: z.boolean(),
  complete: z.boolean(), updates: z.boolean().optional(), coverage: z.array(z.object({
    source, state: z.enum(["unknown","unresolved","clear","not_applicable"]), cursor: pageCursor.optional(),
  })),
}).refine(data => data.items.every(row => row.checked_at === data.checked_at)
  && new Set(data.items.map(row => row.responsibility_ref)).size === data.items.length
  && new Set(data.coverage.map(row => row.source)).size === data.coverage.length);

export function Responsibilities({ panel, name, target }: {
  panel: Workspace; name: "handover" | "closeout"; target: Record<string, string>;
}) {
  const { locale, client } = panel;
  const t = workbenchMessages[locale], copy = collaborationMessages[locale];
  const cursor = useCursor();
  const [chosen, select] = useState(target.responsibility_ref || "");
  const path = "/" + name + "?limit=20" + (cursor.value ? "&cursor=" + encodeURIComponent(cursor.value) : "");
  const query = useCurrent(panel, chosen ? null : path, async signal => report.parse(await client.read(path, signal)));
  const page = query.data;
  const stamp = page && Date.parse(page.checked_at);
  const validThrough = stamp ? stamp + 33000 : null;
  const pending = page?.coverage.filter(row => row.state === "unknown" || row.cursor) ?? [];
  const complete = page && !query.pending && page.complete && !page.updates && page.coverage.length > 0 && !pending.length;
  const clear = complete && page.cleared && !cursor.value && !page.next && !page.items.length
    && page.coverage.every(row => row.state === "clear" || row.state === "not_applicable")
    && validThrough && validThrough > client.now() && stamp! <= client.now() + 1000;
  useBoundary(panel, clear ? validThrough : null);
  if (chosen) return <ActionDetail panel={panel} selected={{ ref: chosen }} back={() => select("")} closeout/>;
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h2>{t[name]}</h2>
      <button className="cw-button" type="button" disabled={query.pending} onClick={query.reload}>{copy.refresh}</button>
    </div>
    <Reading query={query} locale={locale}/>
    {page && <>
      {clear ? <p role="status">{t.checked} · <Timestamp value={page.checked_at} locale={locale}/></p> : <>
        <p className="cw-muted">{t.checkedAt} · <Timestamp value={page.checked_at} locale={locale}/></p>
        {(!complete || !page.items.length) && <p className="cw-alert" role="status">{t.unresolved}</p>}
      </>}
      {page.items.map(row => {
        const link = destination(row.route_kind, row.target, row.kind);
        const personal = name === "closeout";
        const action = !personal && link && row.route_kind === "checks" && (row.target.review_id || row.target.round_id)
          ? workbenchHref({ panel: "checks", target: { action_ref: row.action_ref } }) : link;
        return <article key={row.responsibility_ref} className="cw-stack cw-strip">
          <div className="cw-row cw-between">
            <h3>{actionName(row.kind, locale)}</h3>
            <span className="cw-badge">{t[row.disposition === "unknown" ? "unconfirmed" : row.disposition]}</span>
          </div>
          {row.label && <p dir="auto">{row.label}</p>}
          <p className="cw-muted">{domainName(row.source, locale)} · {roleName(row.role, locale)}</p>
          {row.reason && <p>{reasonName(row.reason, locale)}</p>}
          {row.recheck_at && <p>{t.nextCheck} · <Timestamp locale={locale} value={row.recheck_at}/></p>}
          {!query.pending && <div>{personal
            ? <button type="button" className="cw-button" onClick={() => select(row.responsibility_ref)}>{t.checkStatus}</button>
            : action ? <Link prefetch={false} className="cw-button" href={action}>{t.openOriginal}</Link> : <p>{t.noControl}</p>}</div>}
        </article>;
      })}
      {pending.map((source, index) => source.cursor && <div key={index}>
        <button type="button" className="cw-button" onClick={() => cursor.next(source.cursor!)}>{t.continueSource}</button>
      </div>)}
      <Pages locale={locale} cursor={cursor} next={page.next}/>
    </>}
    <div className="cw-row">
      <Link className="cw-link" href="/my/collaboration?view=transition" prefetch={false}>{copy.title}</Link>
      <Link className="cw-link" href="/my/collaboration-access" prefetch={false}>{copy.access}</Link>
    </div>
  </section>;
}
