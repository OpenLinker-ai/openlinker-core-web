import { useState } from "react";
import { Action, Confirm, Deadline, Fault, Pager, part, ReadState, Screen, Tabs, usePage, useResource, useExpiredAt, useShare } from "./shared";
import { Requests, Sources } from "./snapshot-access";
import { snapshot, snapshots, type SnapshotRow } from "./snapshot-contract";
import { Compose } from "./snapshot-send";

type Direction = "received" | "sent";
type Tab = "send" | "sources" | "requests" | "detail" | Direction;
type Location = {
  tab: Tab; id?: string; sent?: boolean; source?: string; recipient?: string;
  declaration?: string; application?: string; invitation?: string; session?: string;
};

function Closeout({ item, close, disabled }: { item: SnapshotRow; close: () => void; disabled?: boolean }) {
  const { client, run, t } = useShare();
  const kind = item.allowed[0];
  if (!kind || !client.can(kind)) return null;
  const dismiss = kind === "snapshot.dismiss";
  return <Confirm label={dismiss ? t.closeCopy : t.stopAccess} disabled={disabled}
    details={<p>{dismiss ? t.closeCopyImpact : t.stopImpact}</p>}
    onConfirm={async () => {
      const done = await run({ kind, target: { snapshot_id: item.snapshot_id }, condition: item.Y, input: {} });
      if (done) close();
      return done;
    }} />;
}

function Detail({ id, direction, back }: { id: string; direction?: Direction; back: (direction: Direction) => void }) {
  const { client, t, locale } = useShare();
  const detail = useResource(id, async signal => {
    const row = snapshot.parse(await client.read("/snapshots/" + part(id), signal));
    if (row.snapshot_id !== id || (direction === "sent" && row.allowed.includes("snapshot.dismiss"))
      || (direction === "received" && row.allowed.includes("snapshot.revoke"))) throw Error("wrong_excerpt");
    return row;
  });
  const item = detail.data;
  const expired = useExpiredAt(item?.expires_at);
  const leave = () => back(direction ?? (item?.allowed.includes("snapshot.revoke") ? "sent" : "received"));
  return <Screen title={t.excerpts} back={leave}>
    <ReadState query={detail} />
    {item && (expired ? <Fault>{t.expired}</Fault> : <>
      <article className="cw-panel cw-stack">
        <p dir="auto" className="cw-plain">{item.text}</p>
        <p>{t.validUntil} <Deadline locale={locale} stamp={item.expires_at} /></p>
      </article>
      <Closeout key={item.Y} item={item} close={leave} disabled={detail.checking} />
    </>)}
    <div><Action onClick={leave}>{t.back}</Action></div>
  </Screen>;
}

function Copies({ direction, open, closed }: { direction: Direction; open: (id: string) => void; closed: () => void }) {
  const { t, locale } = useShare();
  const page = usePage("/snapshots?direction=" + direction, snapshots);
  const allowed = direction === "sent" ? "snapshot.revoke" : "snapshot.dismiss";
  return <>
    <ReadState query={page} empty={direction === "sent" ? t.emptySent : t.emptyReceived} />
    {page.data?.items.map(item => item.allowed.every(a => a === allowed)
      ? <article className="cw-inset cw-stack" key={item.snapshot_id + "/" + item.Y}>
        <bdi className="cw-code">{item.snapshot_id}</bdi>
        <div>{t.validUntil} <Deadline locale={locale} stamp={item.expires_at} /></div>
        <div className="cw-row">
          <Action onClick={() => open(item.snapshot_id)}>{t.openExcerpt}</Action>
          <Closeout item={item} close={() => { closed(); page.reload(); }} disabled={page.checking} />
        </div>
      </article> : <Fault key={item.snapshot_id} />)}
    <Pager page={page} />
  </>;
}

export function Snapshots({ target }: { target: Record<string, string> }) {
  const { t, client } = useShare();
  const send = client.can("snapshot.preview") && client.can("snapshot.create");
  const [route, navigate] = useState<Location>(() => {
    if (target.snapshot_id) return { tab: "detail", id: target.snapshot_id };
    if (target.source_ref || target.declaration_ref) return {
      tab: "sources", source: target.source_ref, session: target.session_id, declaration: target.declaration_ref,
    };
    if (target.invitation_id || target.application_ref) return {
      tab: "requests", invitation: target.invitation_id, application: target.application_ref,
    };
    return { tab: send ? "send" : "received" };
  });
  const { tab, id } = route;
  const items: [Tab, string][] = [["sources", t.sources], ["requests", t.requests], ["received", t.received], ["sent", t.sent]];
  if (send) items.unshift(["send", t.sendExcerpt]);
  return <>
    <Tabs label={t.excerpts} items={items} current={tab} select={key => navigate({ tab: key })} />
    {tab === "send" && send && <Compose sourceId={route.source} applicationId={route.recipient}
      sent={() => navigate({ tab: "sent", sent: true })} />}
    {tab === "sources" && <Sources source={route.source} declaration={route.declaration} session={route.session}
      compose={send ? source => navigate({ tab: "send", source }) : undefined} />}
    {tab === "requests" && <Requests application={route.application} invitation={route.invitation}
      compose={send ? recipient => navigate({ tab: "send", recipient }) : undefined} />}
    {route.sent && <p role="status">{t.sentCopy}</p>}
    {id ? <Detail id={id} direction={tab === "received" || tab === "sent" ? tab : undefined}
      back={direction => navigate({ tab: direction })} /> :
      (tab === "received" || tab === "sent") && <Copies key={tab} direction={tab} open={id => navigate({ tab, id })}
        closed={() => navigate(current => current === route && current.sent ? { tab } : current)} />}
  </>;
}
