"use client";

import { useState } from "react";
import { WorkProvider } from "@/components/collaboration/context";
import type { NextPanelProps } from "../client";
import { ShareContext, Tabs, useShare } from "./shared";
import { Snapshots } from "./snapshots";
import { Annotations } from "./annotations";
import { Sessions } from "./sessions";

type Section = "excerpts" | "sessions" | "locations";

function Content() {
  const { t, target, client, locale } = useShare();
  const [chosen, select] = useState<Section | null>(null);
  const items: [Section, string][] = [];
  if (client.available("snapshots")) items.push(["excerpts", t.excerpts]);
  if (client.available("fresh_sessions")) items.push(["sessions", t.sessions]);
  if (client.available("annotations")) items.push(["locations", t.locations]);
  const initial: Section | undefined = target.item_id ? "locations" :
    target.source_ref || target.snapshot_id || target.declaration_ref || target.invitation_id || target.application_ref
      ? "excerpts" : target.session_id ? "sessions" : items[0]?.[0];
  const section = chosen ?? initial;
  if (!section || !items.some(([key]) => key === section)) return <p role="status">{t.noAccess}</p>;
  const current = chosen ? {} : target;
  return <section className="cw-stack min-w-0" aria-label={t.sharing}>
    {items.length > 1 && <Tabs label={t.sharing} current={section} items={items} select={select} />}
    {section === "excerpts" && <Snapshots key={chosen ?? "initial"} target={current} />}
    {section === "locations" && <Annotations key={chosen ?? "initial"} target={current} />}
    {section === "sessions" && <WorkProvider locale={locale} quiet>
      <Sessions key={chosen ?? "initial"} target={current} />
    </WorkProvider>}
  </section>;
}

export default function Sharing(panel: NextPanelProps) {
  return <ShareContext.Provider value={panel}>
    <Content key={JSON.stringify(panel.target)} />
  </ShareContext.Provider>;
}
