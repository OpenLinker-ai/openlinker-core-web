"use client";

import { useState } from "react";
import { checkMessages } from "@/messages/collaboration-checks";
import { type Group, type Target } from "./contract";
import { TimeInput, type LocalTime } from "./planning";
import { utcChoice } from "./schedule";
import { checksPath, Confirmation, Stamp, useAction, useNow, type Panel } from "./shared";

export function allows(panel: Panel, group: Group, kind: string) {
  return !group.ended && panel.client.can(kind) && group.available_actions.includes(kind);
}

function Acknowledge({ panel, group, row }: { panel: Panel; group: Group; row: Target }) {
  const t = checkMessages[panel.locale];
  const [reminder, setReminder] = useState<LocalTime>({ local: "", offset: "" });
  const [recorded, setRecorded] = useState(false);
  const { busy, blocked, failed, perform } = useAction(panel);
  const now = useNow();
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const when = utcChoice(reminder.local, zone, reminder.offset);
  const valid = (at: number) => !reminder.local || Boolean(when && Date.parse(when) > at && Date.parse(when) <= at + 30 * 86_400_000);
  const save = () => perform(async () => {
    if (recorded || !row.observation_ref || !valid(Date.now()) || !allows(panel, group, "tracking.acknowledge")) return;
    const result = await panel.run({ kind: "tracking.acknowledge", target: { group_id: group.group_id }, condition: group.X,
      input: { target_ref: row.target_ref, observation_ref: row.observation_ref, remind_at: when } });
    if (result && Number.isSafeInteger(result.revision)) setRecorded(true);
  });
  if (recorded) return <p role="status">{t.contacted}</p>;
  return <fieldset className="cw-stack" disabled={busy}>
    <p>{t.manualNotice}</p>
    <TimeInput locale={panel.locale} label={t.nextReminder + " · " + zone} zone={zone} value={reminder} change={setReminder}/>
    {!valid(now) && <p className="cw-alert" role="alert">{t.reminderLimit}</p>}
    <div><button type="button" className="cw-primary" disabled={blocked || !valid(now)}
      onClick={() => void save()}>{t.ack}</button></div>
    {failed && <p role="alert" className="cw-alert">{t.unknown}</p>}
  </fieldset>;
}

function TargetRow({ row, panel, group }: { row: Target; panel: Panel; group: Group }) {
  const { locale } = panel;
  const t = checkMessages[locale];
  const current = row.freshness === "current";
  const actionable = current && row.can_acknowledge && row.observation_ref && row.checks === "passed"
    && row.state === "open" && allows(panel, group, "tracking.acknowledge");
  if (row.freshness === "unauthorized") return <p className="cw-inset">{t.unauthorized}</p>;
  return <article className="cw-strip cw-stack">
    <div className="cw-row">
      <h4>{row.alias ?? t.target}{row.branch && " · " + row.branch}</h4>
      <span className="cw-badge">{row.freshness === "current" ? t.fresh : t[row.freshness]}</span>
      {row.state && <span className="cw-badge">{t[row.state]}</span>}
      {current && row.checks && <span className={"cw-badge" + (row.checks === "failed" ? " cw-mark" : "")}>{t[row.checks]}</span>}
    </div>
    <dl>
      {(["head","checked_commit","base_commit","merge_commit"] as const).map(field => row[field] && <div key={field}>
        <dt>{t[field]}</dt><dd className="cw-code">{row[field]}</dd>
      </div>)}
      {row.merged_at && <><dt>{t.mergedAt}</dt><dd><Stamp locale={locale} value={row.merged_at}/></dd></>}
      {row.observed_at && <><dt>{t.observedAt}</dt><dd><Stamp locale={locale} value={row.observed_at}/></dd></>}
      {!group.ended && row.next_check_at && <><dt>{t.nextCheck}</dt><dd><Stamp locale={locale} value={row.next_check_at}/></dd></>}
    </dl>
    {current && row.contacted && <p className="cw-muted">{t.contacted}
      {row.remind_at && <> · {t.dueReminder} <Stamp locale={locale} value={row.remind_at}/></>}
    </p>}
    {actionable && <Acknowledge key={group.X + "/" + row.observation_ref} panel={panel} group={group} row={row}/>}
  </article>;
}

export function TrackingControls({ panel, group }: { panel: Panel; group: Group }) {
  const { locale } = panel;
  const t = checkMessages[locale];
  const [state, setState] = useState<"queued" | "ended" | null>(null);
  const { busy, blocked, failed, perform } = useAction(panel);
  const update = (kind: "tracking.refresh" | "tracking.end") => perform(async () => {
    if (!allows(panel, group, kind) || (kind === "tracking.end" && group.required)) return;
    const result = await panel.run({ kind, condition: group.X, target: { group_id: group.group_id },
      input: kind === "tracking.end" ? { reason: "manual" } : {} });
    if (result?.queued === true) setState("queued");
    if (result?.ended === true) setState("ended");
  });
  return <div className="cw-stack">
    <div className="cw-row">
      <button type="button" className="cw-button" onClick={panel.refresh} disabled={busy}>{t.recheck}</button>
      {state !== "ended" && allows(panel, group, "tracking.refresh") &&
        <button type="button" className="cw-button" disabled={blocked} onClick={() => void update("tracking.refresh")}>{t.refreshChecks}</button>}
      <a className="cw-link" href={checksPath({ item_id: group.item_id })}>{t.gotoItem}</a>
    </div>
    {state === "queued" && <p role="status">{t.refreshQueued}</p>}
    {state === "ended" && <p role="status">{t.ended}</p>}
    {failed && <p className="cw-alert" role="alert">{t.unknown}</p>}
    {state !== "ended" && !group.required && allows(panel, group, "tracking.end") && <Confirmation locale={locale}
      busy={blocked} trigger={t.end} confirm={t.endConfirm} onConfirm={() => void update("tracking.end")}>
      <p>{t.endHelp}</p>
    </Confirmation>}
  </div>;
}

export function TargetList({ panel, group, rows }: { panel: Panel; group: Group; rows: Target[] }) {
  return <section className="cw-panel cw-stack">
    <h3>{checkMessages[panel.locale].targets} · {rows.length}</h3>
    {rows.map(row => <TargetRow key={row.target_ref} row={row} panel={panel} group={group}/>)}
  </section>;
}
