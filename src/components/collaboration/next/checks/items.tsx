"use client";

import { useState, type ReactNode } from "react";
import { useWork } from "@/components/collaboration/context";
import { useNextPanel } from "@/components/collaboration/next/provider";
import type { Item } from "@/lib/collaboration/contract";
import { homePath } from "@/lib/collaboration/model";
import { checkMessages } from "@/messages/collaboration-checks";
import { Group, Proof, type Checks } from "./contract";
import { PolicyForm } from "./policy";
import { ProofSummary, useItemChecks } from "./proof";
import { activeProof, AssemblyDetails, RequiredContext, type Requirement } from "./required";
import { checksPath, Deadline, DuringRead, groupPath, Notice, useNow, useRecord, type Panel } from "./shared";

function RequiredEditor({ checks, panel, children }: { checks: Checks; panel: Panel; children: ReactNode }) {
  const { locale } = panel;
  const t = checkMessages[locale];
  const now = useNow();
  const summary = checks.items.find(row => row.group_id === checks.group_id && row.X === checks.X && row.required && !row.ended);
  const path = summary ? groupPath(summary.group_id) : null;
  const view = useRecord(panel, path, Group);
  const group = view.data;
  const eligible = group && summary && group.group_id === summary.group_id && group.X === checks.X && group.required
    && group.item_id === checks.item_id && !group.ended && group.bound && group.prior_cleared
    && group.available_actions.includes("required.preview") && group.proof_ref;
  const evidence = useRecord(panel, path && eligible ? path + "/proofs/" + encodeURIComponent(eligible) : null, Proof);
  const draft = useRecord(panel, checks.draft_id ? "/assemblies/" + encodeURIComponent(checks.draft_id) : null, AssemblyDetails);
  const proof = evidence.data?.proof_ref === eligible ? evidence.data : null;
  const saved = draft.data && draft.data.draft_id === checks.draft_id && draft.data.item_id === checks.item_id
    && draft.data.J === checks.item_revision ? draft.data : null;
  const scope: Requirement = { panel, checks, proof, saved, pending: view.pending || evidence.pending || draft.pending };
  const active = activeProof(scope, now);
  return <RequiredContext.Provider value={scope}>
    <DuringRead pending={scope.pending}>
      {active ? <section className="cw-panel cw-stack">
        <ProofSummary locale={locale} projection={active.projection}/>
        <Deadline locale={locale} label={t.proofExpires} value={active.expires_at}/>
        {active.observed_until && <Deadline locale={locale} label={t.observationExpires} value={active.observed_until}/>}
      </section> : <div className="cw-panel cw-row">
        <p role="status">{t.proofBlocked}</p>
        {summary && <button type="button" className="cw-button" onClick={panel.refresh}>{t.lastProof}</button>}
        {summary && <a className="cw-link" href={checksPath({ group_id: summary.group_id })}>{t.viewTasks}</a>}
      </div>}
      {checks.draft_id && !saved && <Notice panel={panel} locale={locale}/>}
      {children}
    </DuringRead>
  </RequiredContext.Provider>;
}

export function ItemChecks({ item, children }: { item: Item; children: ReactNode }) {
  const { locale, caps } = useWork();
  const panel = useNextPanel();
  const t = checkMessages[locale];
  const [adding, setAdding] = useState(false);
  const lead = item.terms.find(term => term.mine && term.slot === "L");
  const owner = item.terms.some(term => term.mine && term.slot === "O");
  const read = useItemChecks(panel, item);
  if (panel === null) return children;
  const checks = read.data;
  if (!panel || !checks || checks.item_id !== item.item_id || checks.item_revision !== item.revision) {
    return <Notice panel={panel} locale={locale} pending={read.pending} retry={false}/>;
  }
  const active = ["open","working","review"].includes(item.state) && !item.frozen;
  const track = Boolean(lead && active && item.state !== "review" && caps.mode === "on" && panel.client.can("tracking.preview")
    && panel.client.can("tracking.create") && checks.items.filter(row => !row.required && !row.ended).length < 20);
  const groups = lead ? checks.items : [];
  return <DuringRead pending={read.pending}>
    {(track || groups.length > 0 || (owner && checks.required && active)) && <section className="cw-panel cw-stack">
      <div className="cw-row cw-between">
        <h2>{t.itemChecks}</h2>
        {track && <button type="button" className="cw-button" aria-expanded={adding} onClick={() => setAdding(open => !open)}>
          {adding ? t.cancel : t.newTracker}
        </button>}
      </div>
      {owner && checks.required && active && <div className="cw-stack">
        <strong>{t.required}</strong>
        <p>{t.ownerHelp}</p>
        {caps.mode === "on" && caps.allowed_actions.includes("item.create") &&
          <a className="cw-link" href={homePath + "?view=new"}>{t.openNew}</a>}
      </div>}
      {groups.map(group => <div key={group.group_id} className="cw-row cw-strip">
        <a className="cw-link" href={checksPath({ group_id: group.group_id })}>{group.required ? t.required : t.privateTracking} · {group.group_id}</a>
        <span className="cw-badge">{group.ended ? t.ended : group.bound ? t.current : t.unbound}</span>
      </div>)}
      {track && adding && <PolicyForm key={item.revision} item={item} panel={panel}/>}
    </section>}
    {checks.required ? lead && children && <RequiredEditor checks={checks} panel={panel}>{children}</RequiredEditor> : children}
  </DuringRead>;
}
