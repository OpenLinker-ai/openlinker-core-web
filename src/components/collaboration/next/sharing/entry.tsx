"use client";

import Link from "next/link";
import { useNextPanel } from "@/components/collaboration/next/provider";
import { messages } from "./messages";

export function AnnotationEntry({ itemId, deliveryId, sourceDeliveryId }: {
  itemId: string; deliveryId: string; sourceDeliveryId?: string;
}) {
  const panel = useNextPanel();
  if (!panel?.client.available("annotations")) return null;
  const params = new URLSearchParams({ panel: "sharing", item_id: itemId, delivery_id: deliveryId });
  if (sourceDeliveryId && sourceDeliveryId !== deliveryId) params.set("source_delivery_id", sourceDeliveryId);
  return <Link className="cw-button" prefetch={false} href={"/my/workbench?" + params}>
    {messages[panel.locale].locations}
  </Link>;
}

export function SourceEntry({ sessionId, turnId }: { sessionId: string; turnId: string }) {
  const panel = useNextPanel();
  if (!panel?.client.available("snapshots") || !panel.client.can("snapshot.declare")) return null;
  const params = new URLSearchParams({ panel: "sharing", session_id: sessionId, source_ref: turnId });
  return <Link className="cw-button" prefetch={false} href={"/my/workbench?" + params}>
    {messages[panel.locale].openSource}
  </Link>;
}
