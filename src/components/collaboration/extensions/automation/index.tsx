import { useEffect, useId, useState, type FC } from "react";
import type { Brief, DeliveryDraft, Disclosure, Item, Work } from "@/lib/collaboration/contract";
import type { AutomationTarget } from "@/lib/collaboration/routes";
import { useRead } from "@/components/collaboration/context";
import { FlowPage } from "@/lib/collaboration/extensions/automation/flows";
import { GatePanel } from "./gates";
import { InteractionPanel } from "./interactions";
import { PlanPanel } from "./plans";
import { RosterPanel, TransitionPanel } from "./rosters";
import { SessionPanel } from "./sessions";
import { Status, useAutomation } from "./shared";

type Change = (patch: Record<string, unknown>, valid: boolean) => void;
type DraftProps = { item: Item; work: Work; draft: DeliveryDraft; onChange: Change; onLoad: (draft: DeliveryDraft) => void };
type EvidenceProps = {
  itemId: string; deliveryId?: string; disclosure: Disclosure; onAvailabilityChange?: (value: boolean) => void;
};

const tools = [
  ["sessions", "sessions", SessionPanel],
  ["interactions", "interactions", InteractionPanel],
  ["gates", "flows", GatePanel],
  ["plans", "plans", PlanPanel],
  ["rosters", "rosters", RosterPanel],
  ["transition", "items", TransitionPanel],
] as const;

export function AutomationHome({ initial }: { initial?: AutomationTarget } = {}) {
  const { has, available, copy } = useAutomation();
  const [active, setActive] = useState<string | null>(initial?.panel ?? null);
  const id = useId();
  const visible = tools.filter(([key, feature]) => {
    if (key === "gates") return available("flows") && available("sessions");
    return has(feature) || (key === "transition" && has("rosters"));
  });
  const selected = visible.find(([key]) => key === active);
  const Panel = selected && selected[0] !== "transition" && selected[0] !== "interactions" ? selected[2] : null;
  if (!visible.length) return null;
  return <section className="cw-panel cw-stack" aria-label={copy.tools}>
    <div className="cw-tabs">
      {visible.map(([key]) => <button key={key} id={id + key} type="button" aria-expanded={active === key}
        aria-controls={id} aria-current={active === key || undefined}
        onClick={() => setActive(active === key ? null : key)}>{copy[key]}</button>)}
    </div>
    <div id={id} hidden={!selected} role="region" aria-labelledby={selected ? id + selected[0] : undefined}>
      {selected?.[0] === "transition" && <TransitionPanel/>}
      {selected?.[0] === "interactions" && <InteractionPanel/>}
      {Panel && <Panel initialId={initial?.panel === active ? initial?.id : undefined}/>}
    </div>
  </section>;
}

export { AutomationItem } from "./flows";
export const AutomationPublish: FC<{ brief: Brief; onChange: Change }> = () => null;
export const AutomationEvidence: FC<EvidenceProps> = () => null;

export function AutomationDraft({ item, work, onChange }: DraftProps) {
  const { has, copy } = useAutomation();
  const active = item.item_id === work.item_id && item.state === "working" && !item.frozen;
  const enabled = active && has("flows");
  const flows = useRead(enabled ? "/items/" + encodeURIComponent(item.item_id) + "/flows" : null, FlowPage);
  const unresolved = active && work.missing?.some(reason => reason === "flow_active" || reason === "flow_blocked");
  const blocked = unresolved || (enabled && (!flows.data || flows.data.items.some(row => row.blocked || row.item_id !== item.item_id)));
  useEffect(() => { onChange({}, !blocked); }, [onChange, blocked]);
  if (!blocked) return null;
  if (enabled && !flows.data) return <Status query={flows} />;
  return <p className="cw-alert" role="status">{copy.workflowBlocked}</p>;
}
