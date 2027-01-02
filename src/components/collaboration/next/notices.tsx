import Link from "next/link";
import { z } from "zod";
import { collaborationMessages } from "@/messages/collaboration";
import { operationName, workbenchMessages } from "@/messages/collaboration-next";
import { pageCursor, reference, timestamp } from "./protocol";
import { Pages, Reading, Timestamp, useCurrent, useCursor, type Workspace } from "./read";
import { workbenchHref } from "./routes";

export const notices = z.object({
  complete: z.boolean(), unread: z.int().nonnegative().nullable(), next: pageCursor.nullable(),
  items: z.array(z.object({
    notice_ref: reference, revision: z.string().regex(/^N[1-9][0-9]*$/), action_ref: reference,
    kind: z.enum(["ordinary", "due_24h", "overdue"]), created_at: timestamp, read_at: timestamp.nullable(), legacy_id: reference.nullable(),
  })).max(20),
}).refine(page => page.complete === (page.unread !== null) &&
  new Set(page.items.map(row => row.notice_ref)).size === page.items.length);

export function Notices({ panel }: { panel: Workspace }) {
  const { client, locale, busy, run } = panel;
  const t = workbenchMessages[locale], copy = collaborationMessages[locale];
  const cursor = useCursor();
  const path = "/desk/notices?limit=20" + (cursor.value ? "&cursor=" + encodeURIComponent(cursor.value) : "");
  const query = useCurrent(panel, path, async signal => notices.parse(await client.read(path, signal)));
  const page = query.data;
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h2>{t.notices}</h2>
      <Link className="cw-link" prefetch={false} href="/inbox">{t.oldNotices}</Link>
    </div>
    <Reading query={query} locale={locale}/>
    {page && <>
      <p role="status">{page.complete ? copy.unread + " · " + page.unread : t.unresolved}</p>
      {page.complete && !page.items.length && <p className="cw-muted">{t.emptyNotices}</p>}
      {page.items.map(row => <article key={row.notice_ref} className="cw-strip cw-row cw-between">
        <div className="cw-stack">
          <Link href={row.legacy_id ? "/inbox" : workbenchHref({ panel: "desk", target: { action_ref: row.action_ref } })}
            className="cw-link" prefetch={false}>
            {row.kind === "ordinary" ? t.received : row.kind === "due_24h" ? t.approaching : t.overdue}
          </Link>
          <Timestamp locale={locale} value={row.created_at}/>
        </div>
        {row.read_at ? <span>{t.read}</span> : !row.legacy_id && client.can("desk.read") &&
          <button type="button" className="cw-button" disabled={busy || query.pending} onClick={() => void run({
            kind: "desk.read", target: { notice_ref: row.notice_ref }, condition: row.revision, input: {},
          })}>{operationName("desk.read", locale)}</button>}
      </article>)}
      <Pages locale={locale} cursor={cursor} next={page.next}/>
    </>}
  </section>;
}
