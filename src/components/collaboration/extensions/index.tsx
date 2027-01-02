import type { Audience, Brief, DeliveryDraft, Disclosure, Item, Work } from "@/lib/collaboration/contract";
import type { AutomationTarget } from "@/lib/collaboration/routes";
import {
  AutomationDraft, AutomationEvidence, AutomationHome, AutomationItem, AutomationPublish,
} from "@/components/collaboration/extensions/automation/index";

import { AssignmentDraft } from "./assembly";
import { Discussion } from "./discussion";
import { Evidence } from "./evidence";
import { useDeliveryFiles } from "./files";
import { usePatch } from "@/components/collaboration/ui";
import { PersonalPermissions } from "./inclusions";
import { AssignmentPanel } from "./parts";
import { PublishOptions } from "./publish";
import { useExtension, type Change } from "./shared";

type DraftProps = { item: Item; work: Work; draft: DeliveryDraft; onChange: Change; onLoad: (draft: DeliveryDraft) => void };
type EvidenceProps = { itemId: string; deliveryId?: string; disclosure: Disclosure; item?: Item; audience?: Audience; onAvailabilityChange?: (ready: boolean) => void };

export { ChildDisclosure } from "./parts";

export function ExtensionHome({ inclusionId, initial }: { inclusionId?: string; initial?: AutomationTarget } = {}) {
  return <><PersonalPermissions key={inclusionId} inclusionId={inclusionId} />
    <AutomationHome key={JSON.stringify(initial)} initial={initial}/></>;
}

export function ExtensionItem({ item }: { item: Item }) {
  if (item.frozen || item.state === "draft") return null;
  return <><AssignmentPanel item={item} /><AutomationItem item={item} /></>;
}

export function ExtensionPublish(props: { brief: Brief; onChange: Change }) {
  const other = usePatch();
  return <>
    <PublishOptions {...props} other={other} />
    <AutomationPublish brief={props.brief} onChange={other.onChange} />
  </>;
}

function DraftOptions(props: DraftProps) {
  const other = usePatch();
  const files = useDeliveryFiles(props);
  const draft = { ...props.draft, extensions: { ...other.patch, ...files.patch } };
  return <>
    {files.board}
    <AssignmentDraft {...props} draft={draft} valid={other.valid && files.valid} onLoad={files.onLoad} />
    <AutomationDraft {...props} onChange={other.onChange} onLoad={files.onLoad} />
  </>;
}

export function ExtensionDraft(props: DraftProps) {
  const { item, work } = props;
  return <DraftOptions key={JSON.stringify([item.item_id, work.lead_term, work.next_version ?? item.next_version])} {...props} />;
}

export function ExtensionEvidence(props: EvidenceProps) {
  const { caps } = useExtension();
  return <>
    <Evidence {...props} />
    {props.deliveryId && caps.features.includes("parts") && <Discussion {...props} deliveryId={props.deliveryId} />}
    <AutomationEvidence {...props} />
  </>;
}
