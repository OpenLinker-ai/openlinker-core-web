import Link from "next/link";
import { useState } from "react";
import { itemPath } from "@/lib/collaboration/model";
import { Periods, manualAvailable, manualCommand, type Period, type Plan } from "@/lib/collaboration/extensions/automation/plans";
import { clean } from "@/lib/collaboration/extensions/automation/shared";
import { Button, Field, Pager, Status, Time, statusName, useAutomation, useExpired, usePage } from "./shared";

function Links({ row }: { row: { item_id: string | null; run_id: string | null } }) {
  const { copy } = useAutomation();
  if (row.item_id) return <Link className="cw-link" prefetch={false} href={itemPath(row.item_id)}>{copy.linkedItem}</Link>;
  if (row.run_id) return <Link className="cw-link" prefetch={false} href={"/run/" + encodeURIComponent(row.run_id)}>{copy.linkedRun}</Link>;
  return null;
}

function Repeat({ plan, period, refresh }: { plan: Plan; period: Period; refresh: () => void }) {
  const { copy, run, can } = useAutomation();
  const [state, setState] = useState<"closed" | "open" | "pending" | "unknown" | "done">("closed");
  const [reason, setReason] = useState("");
  const expired = useExpired(new Date(Date.parse(period.ends_at) + 30 * 86400000).toISOString());
  const valid = Boolean(clean(reason, 1000));
  const ready = can("plan.manual") && manualAvailable(plan, period) && !expired;
  async function submit() {
    if (state !== "open" || !ready || !valid || !manualAvailable(plan, period)) return;
    const command = manualCommand(plan, period, reason, crypto.randomUUID());
    setState("pending");
    const response = await run(command);
    setState(response ? "done" : "unknown");
  }
  if (state === "done" || state === "unknown") return <div className="cw-row">
    <p role={state === "done" ? "status" : "alert"}>{state === "done" ? copy.manualSaved : copy.unknownWrite}</p>
    <Button onClick={refresh}>{copy.refresh}</Button>
  </div>;
  if (!ready) return null;
  if (typeof globalThis.crypto?.randomUUID !== "function") return <p role="alert">{copy.noRandom}</p>;
  if (state === "closed") return <div><Button onClick={() => setState("open")}>
    {period.manual_count ? copy.anotherRun : copy.manual}
  </Button></div>;
  return <div className="cw-inset cw-stack">
    <strong>{plan.name} · {period.period_key} · {copy.rule} {copy.versionTag.replace("{number}", String(plan.rule_version))}</strong>
    <p>{copy.manualImpact}</p>
    <Field multiline required label={copy.reason} value={reason} set={setReason}
      invalid={reason && !valid ? copy.invalidText : undefined} />
    <div className="cw-row">
      <Button primary disabled={!valid || state !== "open"} onClick={submit}>{copy.confirmAnother}</Button>
      <Button disabled={state !== "open"} onClick={() => { setState("closed"); setReason(""); }}>{copy.cancel}</Button>
    </div>
  </div>;
}

type PeriodPlan = Plan | Pick<Plan, "plan_id" | "zone" | "revision">;

function Occurrence({ plan, period, refresh }: { plan: PeriodPlan; period: Period; refresh: () => void }) {
  const { copy } = useAutomation();
  const source = (value: string) => value === "external" ? copy.externalEvent : statusName(copy, value);
  const other = period.sources.filter(value => value !== period.source);
  return <article className="cw-inset cw-stack">
    <div className="cw-row cw-between">
      <strong>{period.period_key}</strong>
      <span className="cw-badge">{statusName(copy, period.status)}</span>
    </div>
    <div className="cw-muted">
      <Time value={period.starts_at} zone={plan.zone} /> – <Time value={period.ends_at} zone={plan.zone} /> · {plan.zone}
    </div>
    {period.source && <div className="cw-row">
      <span>{copy.selectedSource} · <strong>{source(period.source)}</strong></span>
      {period.rule_version && <span>{copy.rule} {copy.versionTag.replace("{number}", String(period.rule_version))}</span>}
      {period.chosen_at && <span>{copy.chosenAt} <Time value={period.chosen_at} zone={plan.zone} /></span>}
      <Links row={period} />
    </div>}
    {other.length > 0 && <div>{copy.alsoMatched} · {other.map(source).join(" · ")}</div>}
    {("rule" in plan || period.manual_count > 0) && <div className="cw-row">
      <strong>{copy.manualCount} {period.manual_count}</strong>{"rule" in plan && <span>{copy.manualLeft} {period.manual_remaining}</span>}
    </div>}
    {period.manuals.map(row => <div key={row.manual_id} className="cw-strip cw-row cw-between">
      <div className="cw-row">
        <span className="cw-badge">{statusName(copy, row.status)}</span>
        <span>{copy.rule} {copy.versionTag.replace("{number}", String(row.rule_version))}</span>
        <Time value={row.created_at} zone={plan.zone} />
      </div>
      <span className="cw-code">{row.manual_id}</span>
      <Links row={row} />
    </div>)}
    {"rule" in plan && <Repeat key={plan.revision + ":" + period.revision} plan={plan} period={period} refresh={refresh} />}
  </article>;
}

export function PlanPeriods({ plan }: { plan: PeriodPlan }) {
  const { copy } = useAutomation();
  const query = usePage("/plans/" + encodeURIComponent(plan.plan_id) + "/periods", Periods);
  const mismatch = query.data?.items.some(row => row.plan_id !== plan.plan_id ||
    !("rule" in plan) && (row.item_id !== null || row.source === "external" || row.manuals.some(entry => entry.item_id !== null)));
  return <div className="cw-stack">
    <div className="cw-row cw-between"><h4>{copy.periods}</h4><Button onClick={query.reload}>{copy.refresh}</Button></div>
    <Status query={query} empty={copy.noPeriods} />
    {mismatch ? <p role="alert">{copy.unverified}</p> : query.data?.items.map(period =>
      <Occurrence key={period.period_key} plan={plan} period={period} refresh={query.reload} />)}
    <Pager query={query} />
  </div>;
}
