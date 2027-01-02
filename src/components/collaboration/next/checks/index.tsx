"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { useWork, WorkProvider } from "@/components/collaboration/context";
import { ItemPage, type Selected } from "@/components/collaboration/item";
import { Application } from "@/components/collaboration/members";
import { ID, ItemsPage, OfferPage } from "@/lib/collaboration/contract";
import { stateName } from "@/messages/collaboration";
import { checkMessages } from "@/messages/collaboration-checks";
import type { NextPanelProps } from "../client";
import { Connections } from "./connections";
import { GroupPage } from "./groups";
import { ReviewAction } from "./proof";
import { AssemblyDetails } from "./required";
import { checksPath, DuringRead, Notice, Stamp, useNow, useRecord } from "./shared";

function Mine({ panel, offers = false }: { panel: NextPanelProps; offers?: boolean }) {
  const { locale } = panel;
  const t = checkMessages[locale];
  const [cursor, setCursor] = useState("");
  const suffix = "?view=mine" + (cursor ? "&" + new URLSearchParams({ cursor }) : "");
  const items = useRecord(panel, offers ? null : "/items" + suffix, ItemsPage, "original");
  const invitations = useRecord(panel, offers ? "/offers" + suffix : null, OfferPage, "original");
  const now = useNow();
  const view = offers ? invitations : items;
  const allowed = invitations.data?.items.filter(row => row.stage === "verified" && row.slot === "L"
    && Boolean(row.expires_at && Date.parse(row.expires_at) > now)) ?? [];
  const active = items.data?.items.filter(row => "title" in row && !row.frozen && !row.archived) ?? [];
  const heading = useRef<HTMLHeadingElement>(null);
  const move = (next: string) => {
    setCursor(next);
    heading.current?.focus();
  };
  return <section className="cw-panel cw-stack">
    <h2 ref={heading} tabIndex={-1}>{offers ? t.offers : t.sources}</h2>
    {!view.data ? <Notice panel={panel} locale={locale} pending={view.pending}/> : <DuringRead pending={view.pending}>
      {!active.length && !allowed.length && <p className="cw-muted">{offers ? t.noInvites : t.noItems}</p>}
      {active.map(row => "title" in row && <article className="cw-strip cw-row" key={row.item_id}>
        <a className="cw-link" href={checksPath({ item_id: row.item_id })}>{row.title}</a>
        <span className="cw-code">{row.item_code}</span>
        <span className="cw-badge">{stateName(row.state, locale)}</span>
      </article>)}
      {allowed.map(row => <article className="cw-strip cw-row" key={row.offer_id}>
        <a className="cw-link" href={checksPath({ offer_id: row.offer_id })}>{row.offer_id}</a>
        {row.expires_at && <Stamp locale={locale} value={row.expires_at}/>}
      </article>)}
      <div className="cw-row">
        {cursor && <button type="button" className="cw-link" onClick={() => move("")}>{t.start}</button>}
        {view.data.next_cursor && <button type="button" className="cw-button" onClick={() => move(view.data?.next_cursor ?? "")}>{t.next}</button>}
      </div>
    </DuringRead>}
  </section>;
}

function RefreshWork({ epoch, children }: { epoch: number; children: ReactNode }) {
  const { refresh } = useWork();
  const last = useRef(epoch);
  useEffect(() => {
    if (last.current !== epoch) {
      last.current = epoch;
      refresh();
    }
  }, [epoch, refresh]);
  return children;
}

function Source({ panel }: { panel: NextPanelProps }) {
  const { target, locale } = panel;
  const draft = useRecord(panel, target.draft_id ? "/assemblies/" + encodeURIComponent(target.draft_id) : null, AssemblyDetails);
  const selected: Selected | undefined = target.review_id ? { type: "review", id: target.review_id }
    : target.round_id ? { type: "round", id: target.round_id }
    : target.delivery_id ? { type: "delivery", id: target.delivery_id } : undefined;
  const item = target.item_id ?? draft.data?.item_id;
  if ((!item && !target.offer_id) || (target.draft_id && (target.draft_id !== draft.data?.draft_id || item !== draft.data?.item_id))) {
    return <Notice panel={panel} locale={locale} pending={draft.pending}/>;
  }
  return <WorkProvider locale={locale}>
    <RefreshWork epoch={panel.epoch}>
      <ReviewAction.Provider value={panel.action}>
        {target.offer_id ? <Application offerId={target.offer_id}/> : item && <ItemPage itemId={item} selected={selected}/>}
      </ReviewAction.Provider>
    </RefreshWork>
  </WorkProvider>;
}

export default function ChecksPanel(panel: NextPanelProps) {
  const { locale, client, target } = panel;
  const t = checkMessages[locale];
  if (client.signal.aborted) return null;
  if (!Object.values(target).every(id => ID.safeParse(id).success)) return <Notice panel={panel} locale={locale}/>;
  if (Object.keys(target).length === 0) return <div className="cw-stack">
    <Mine panel={panel}/>
    {client.available("required_checks") && <Mine panel={panel} offers/>}
    {client.available("tracking") && <Connections panel={panel}/>}
  </div>;
  return <div className="cw-stack">
    <div><a className="cw-link" href={checksPath()}>{t.backToChecks}</a></div>
    {target.group_id ? <GroupPage panel={panel} key={target.group_id} id={target.group_id}/>
      : <Source panel={panel} key={JSON.stringify(target)}/>}
  </div>;
}
