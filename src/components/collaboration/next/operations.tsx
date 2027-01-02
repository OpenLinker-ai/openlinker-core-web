import Link from "next/link";
import { collaborationMessages } from "@/messages/collaboration";
import { operationName, workbenchMessages } from "@/messages/collaboration-next";
import { parseOperation, type Operation } from "./protocol";
import { Pages, Reading, Timestamp, useCurrent, useCursor, type Workspace } from "./read";
import { workbenchHref } from "./routes";
import { TicketButtons } from "./tickets";

function resultPath(ticket: Operation) {
  if (ticket.state !== "committed" || !ticket.result) return null;
  const { session_id, turn_id, snapshot_id, group_id, invitation_id, application_ref, declaration_ref, upload_id } = ticket.result;
  if (typeof session_id === "string") return workbenchHref({ panel: "sharing", target:
    typeof turn_id === "string" ? { session_id, turn_id } : { session_id } });
  if (typeof group_id === "string") return workbenchHref({ panel: "checks", target: { group_id } });
  for (const [key,value] of Object.entries({ snapshot_id, invitation_id, application_ref, declaration_ref, upload_id })) {
    if (typeof value === "string") return workbenchHref({ panel: "sharing", target: { [key]: value } });
  }
  return null;
}

export function Operations({ panel, op }: { panel: Workspace; op?: string }) {
  const { client, locale } = panel;
  const t = workbenchMessages[locale], copy = collaborationMessages[locale];
  const cursor = useCursor();
  const query = useCurrent(panel, op ? "op/" + op : "recent/" + (cursor.value ?? ""), async signal => {
    if (!op) return client.recent(cursor.value, signal);
    const ticket = parseOperation(await client.read("/operations/" + encodeURIComponent(op), signal));
    if (ticket.op_ref !== op) throw Error("mismatched_receipt");
    return { items: [ticket], next: null };
  });
  const page = query.data;
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h2>{op ? t.operations : t.recent}</h2>
      <button type="button" className="cw-button" disabled={query.pending} onClick={query.reload}>{copy.refresh}</button>
    </div>
    <Reading query={query} locale={locale} personal={Boolean(op)}/>
    {page && <>
      {!page.items.length && <p className="cw-muted">{t.emptyRecent}</p>}
      {page.items.map(row => {
        const href = resultPath(row);
        return <article key={row.op_ref} className="cw-strip cw-stack">
          <div className="cw-row cw-between">
            <h3>{operationName(row.kind, locale)}</h3>
            <span className="cw-badge">{t[row.state]}</span>
          </div>
          <Timestamp value={row.issued_at} locale={locale}/>
          <details>
            <summary>{t.receiptDetails}</summary>
            <p className="cw-code">{t.ticketNo} · {row.op_ref}</p>
            {row.intent_id && <p className="cw-code">{t.requestNo} · {row.intent_id}</p>}
          </details>
          {row.state === "open" && !query.pending &&
            <TicketButtons locale={locale} client={client} ticket={row} busy={panel.busy} verify={panel.verify}/>}
          {href && <div><Link href={href} className="cw-button" prefetch={false}>{t.openOriginal}</Link></div>}
        </article>;
      })}
      <Pages locale={locale} cursor={cursor} next={page.next}/>
    </>}
    <div className="cw-row">
      {op && <Link href="/my/workbench?panel=operations" className="cw-link" prefetch={false}>{t.recent}</Link>}
      <Link href="/my/collaboration?view=operations" className="cw-link" prefetch={false}>{copy.operations}</Link>
    </div>
  </section>;
}
