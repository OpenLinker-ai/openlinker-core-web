"use client";

import { useState } from "react";
import { Parts, type Part } from "@/lib/collaboration/extensions/parts";
import { checkMessages } from "@/messages/collaboration-checks";
import { Group, Targets } from "./contract";
import { EligibilityForm } from "./eligibility";
import { Execution, type Reservation } from "./execution";
import { RunDetail, RunHistory, RunProof, Usage } from "./runs";
import { checksPath, DuringRead, groupPath, itemPath, Notice, type Panel, useRecord } from "./shared";
import { Terms, TermsSummary } from "./terms";
import { allows, TargetList, TrackingControls } from "./tracking";

const reasons = [
  "ended", "unbound", "verify", "coordinate", "waiting", "failed", "ready", "running", "stop_requested", "code_failed",
  "quarantined", "exhausted", "planning", "deliver", "unavailable",
] as const;
type Props = { panel: Panel; group: Group };

function GroupSummary({ panel, group }: Props) {
  const { locale } = panel;
  const t = checkMessages[locale];
  const reason = reasons.find(key => key === group.reason);
  const terms = Terms.safeParse(group.policy);
  const showPolicy = terms.success && terms.data.required === group.required
    && group.targets.every(row => row.freshness !== "unauthorized");
  return <section className="cw-stack cw-panel">
    <div className="cw-row cw-between">
      <h2>{group.required ? t.required : t.privateTracking}</h2>
      <span className="cw-badge">{group.ended ? t.ended : reason ? t[reason] : group.reason === "unknown" ? t.unknownRun : t.unknown}</span>
    </div>
    <span className="cw-code">{group.group_id} · {group.X}</span>
    {group.required && panel.client.available("regression") && <Usage locale={locale} row={group}/>}
    {!group.prior_cleared && <p className="cw-alert" role="status">{t.uncleared}</p>}
    {group.run_ref && <a className="cw-link" href={checksPath({ group_id: group.group_id, run_ref: group.run_ref })}>{t.viewRun}</a>}
    {showPolicy && terms.success && <details>
      <summary>{group.required ? t.terms : t.rules}</summary>
      <TermsSummary locale={locale} terms={terms.data}/>
    </details>}
    <TrackingControls key={group.X} panel={panel} group={group}/>
    {group.required && allows(panel, group, "required.recheck") && panel.client.can("required.bind") &&
      <details open={!group.bound} className="cw-inset">
        <summary>{group.bound ? t.executeCheck : t.unbound}</summary>
        <EligibilityForm key={group.X} panel={panel} scope={{ group: group.group_id, version: group.X }}/>
      </details>}
  </section>;
}

function selectOptional(rows: Part[], ids: string[]) {
  return rows.filter(part => !part.required && part.status === "accepted" && part.candidate?.status === "accepted"
    && part.candidate.ranges.length > 0 && ids.includes(part.part_id)).map(part => part.part_id);
}

function PlanSources({ panel, group, rows, reserved }: Props & {
  rows: Group["targets"]; reserved: (result: Reservation) => void;
}) {
  const { locale } = panel;
  const t = checkMessages[locale];
  const [selected, setSelected] = useState<string[]>([]);
  const read = useRecord(panel, itemPath(group.item_id) + "/parts", Parts, "original");
  const parts = read.data?.item_id === group.item_id && !read.data.child && read.data.lead_term ? read.data.items : [];
  const optional = parts.filter(part => !part.required && part.status === "accepted" && part.candidate?.status === "accepted"
    && part.candidate.ranges.length > 0);
  const ids = selectOptional(optional, selected);
  const current = selected.length === ids.length;
  const path = current && ids.length ? groupPath(group.group_id) + "?include_parts=" + ids.map(encodeURIComponent).join(",") : null;
  const custom = useRecord(panel, path, Group);
  const basis = path ? custom.data : group;
  const aligned = current && basis && basis.group_id === group.group_id && basis.X === group.X && basis.item_id === group.item_id
    && basis.manifest_ref === group.manifest_ref && basis.expected_seq === group.expected_seq;
  return <>
    {(optional.length > 0 || selected.length > 0) && <section className="cw-stack cw-panel">
      <h3>{t.plannedParts}</h3>
      <fieldset disabled={panel.busy}>
        {parts.filter(part => part.required || optional.includes(part)).map(part => <label key={part.part_id} className="cw-check">
          <input type="checkbox" checked={part.required || selected.includes(part.part_id)}
            disabled={part.required || (!selected.includes(part.part_id) && selected.length >= 10)}
            onChange={event => setSelected(event.target.checked ? [...selected, part.part_id] : selected.filter(id => id !== part.part_id))}/>
          <span>{part.requirement}{part.candidate && " · V" + part.candidate.version}</span>
        </label>)}
      </fieldset>
      {!current && <div><button type="button" className="cw-button" onClick={() => setSelected([])}>{t.cancel}</button></div>}
    </section>}
    {aligned && basis ? <DuringRead pending={custom.pending || read.pending}>
      <Execution panel={panel} group={basis} targets={rows} reserved={reserved}/>
      {path && basis.reason === "planning" && <p className="cw-alert" role="status">{t.infeasible}</p>}
    </DuringRead> : <Notice panel={panel} locale={locale} pending={read.pending || custom.pending}/>}
  </>;
}

function GroupWorkspace({ panel, group }: Props) {
  const { locale, client } = panel;
  const t = checkMessages[locale];
  const [reservation, setReservation] = useState<Reservation | null>(null);
  const targets = useRecord(panel, groupPath(group.group_id) + "/targets", Targets);
  const rows = targets.data?.group_id === group.group_id && targets.data.X === group.X ? targets.data.items : null;
  const merged = rows && rows.length > 0 && (!group.targets.length || group.targets.length === rows.length
    && group.targets.every((a, i) => a.target_ref === rows[i].target_ref && a.observation_ref === rows[i].observation_ref
      && a.state === rows[i].state && a.checks === rows[i].checks && a.freshness === rows[i].freshness));
  const canPrepare = client.available("regression") && group.required && group.bound && !group.ended && group.prior_cleared
    && client.can("regression.preview") && client.can("regression.start") && (group.reason === "ready" || group.reason === "planning");
  const waiting = reservation && reservation.seq === group.expected_seq;
  return <div className="cw-stack">
    <GroupSummary panel={panel} group={group}/>
    {waiting && reservation && <div className="cw-stack">
      <p className="cw-panel" role="status">{t.localReservation}</p>
      <RunDetail panel={panel} groupId={group.group_id} runRef={reservation.run_ref} currency={group.manifest?.currency}/>
    </div>}
    {!group.prior_cleared && group.run_ref &&
      <RunDetail panel={panel} groupId={group.group_id} runRef={group.run_ref} currency={group.manifest?.currency}/>}
    {group.required && group.proof_ref && group.reason === "deliver" && <section className="cw-panel cw-stack">
      <RunProof panel={panel} groupId={group.group_id} proofRef={group.proof_ref}/>
      {allows(panel, group, "required.preview") && <a className="cw-primary" href={checksPath({ item_id: group.item_id })}>{t.deliver}</a>}
    </section>}
    {!rows || !merged ? <Notice locale={locale} pending={targets.pending} panel={panel}/> :
      <DuringRead pending={targets.pending}>
        <TargetList panel={panel} group={group} rows={rows}/>
        {canPrepare && !waiting && <PlanSources key={group.group_id + "/" + group.X} panel={panel} group={group} rows={rows} reserved={setReservation}/>}
      </DuringRead>}
    {group.required && client.available("regression") && <RunHistory panel={panel} group={group}/>}
  </div>;
}

export function GroupPage({ panel, id }: { panel: Panel; id: string }) {
  const { locale, target } = panel;
  const read = useRecord(panel, target.run_ref || target.proof_ref ? null : groupPath(id), Group);
  if (target.run_ref) return <RunDetail panel={panel} groupId={id} runRef={target.run_ref}/>;
  if (target.proof_ref) return <RunProof panel={panel} groupId={id} proofRef={target.proof_ref}/>;
  if (!read.data || read.data.group_id !== id || (target.item_id && read.data.item_id !== target.item_id)) {
    return <Notice panel={panel} pending={read.pending} locale={locale}/>;
  }
  return <DuringRead pending={read.pending}>
    <GroupWorkspace key={id} panel={panel} group={read.data}/>
  </DuringRead>;
}
