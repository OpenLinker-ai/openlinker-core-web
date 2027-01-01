import { useState } from "react";
import { useRead } from "@/components/collaboration/context";
import { Plan, Plans } from "@/lib/collaboration/extensions/automation/plans";
import { Button, Confirm, Json, Pager, Status, Time, useAutomation, usePage } from "./shared";
import { PlanEditor } from "./plan-editor";
import { PlanPeriods } from "./plan-periods";
import { PlanSources } from "./plan-sources";

function Summary({ plan }: { plan: Plan }) {
  const { copy, locale } = useAutomation();
  const day = plan.calendar === "week" ?
    new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" }).format(Date.UTC(2024, 0, plan.rule.day)) :
    plan.calendar === "month" ? String(plan.rule.day) : "";
  return <div className="cw-stack">
    <div className="cw-row">
      <span className="cw-badge">{plan.replaced ? copy.replaced : plan.enabled ? copy.enabled : copy.disabled}</span>
      <span>{plan.goal === "agent" ? copy.runAgent : copy.draft}</span>
      <span>{copy[plan.calendar]} {day} · {plan.rule.local_time} · {plan.zone}</span>
    </div>
    {plan.enabled && plan.next_at && <div>{copy.nextAt} <Time value={plan.next_at} zone={plan.zone} /></div>}
  </div>;
}

function Template({ plan }: { plan: Plan }) {
  const { copy } = useAutomation();
  if (plan.goal === "agent") return <div className="cw-stack">
    <div className="cw-code">{copy.agent} · {plan.rule.template.agent_id}</div>
    <Json value={plan.rule.template.input} />
  </div>;
  const draft = plan.rule.template;
  return <div className="cw-inset cw-stack">
    <strong dir="auto">{draft.title}</strong>
    <ol>{draft.criteria.map((c, i) => <li className="cw-plain" dir="auto" key={i}>{c.text}</li>)}</ol>
    {draft.due_at && draft.due_zone && <div>
      {copy.deadline} <Time value={draft.due_at} zone={draft.due_zone} /> · {draft.due_zone}
    </div>}
    {draft.external_ref && <div className="cw-code">{draft.external_ref}</div>}
  </div>;
}

type Navigation = { close: () => void; open: (id: string) => void };
function Controls({ plan, close, open }: Navigation & { plan: Plan }) {
  const { copy, can, run } = useAutomation();
  const [selected, setTab] = useState<"rule" | "periods" | "sources" | "editor">("rule");
  const tab = plan.replaced && selected !== "periods" ? "rule" : selected;
  const successor = plan.successor_id;
  async function change(kind: string) {
    if (!can(kind)) return null;
    const result = await run({ kind, target: { plan_id: plan.plan_id }, condition: plan.revision, input: {} });
    if (result && kind === "plan.delete") close();
    return result;
  }
  if (tab === "editor") return <PlanEditor plan={plan} onClose={() => setTab("rule")}
    onSaved={id => { setTab("rule"); open(id); }} />;
  return <section className="cw-stack">
    <h3><bdi>{plan.name}</bdi></h3>
    <Summary plan={plan} />
    <div className="cw-tabs">
      <button type="button" aria-current={tab === "rule" || undefined} onClick={() => setTab("rule")}>{copy.rule}</button>
      <button type="button" aria-current={tab === "periods" || undefined} onClick={() => setTab("periods")}>{copy.periods}</button>
      {!plan.replaced && plan.goal === "draft" && <button type="button" aria-current={tab === "sources" || undefined}
        onClick={() => setTab("sources")}>{copy.eventSources}</button>}
    </div>
    {tab === "periods" && <PlanPeriods plan={plan} />}
    {tab === "sources" && plan.goal === "draft" && <PlanSources key={plan.revision} plan={plan} />}
    {tab === "rule" && <>
      <div className="cw-row">
        <strong>{copy.rule} {copy.versionTag.replace("{number}", String(plan.rule_version))}</strong>
        <span>{copy.effective} <Time value={plan.effective_from} zone={plan.zone} /> · {plan.zone}</span>
      </div>
      <Template plan={plan} />
      <div className="cw-row" key={plan.revision}>
        {successor && <Button primary onClick={() => open(successor)}>{copy.viewReplacement}</Button>}
        {!plan.replaced && (can("plan.edit") || can("plan.replace")) && <Button onClick={() => setTab("editor")}>{copy.editPlan}</Button>}
        {plan.enabled && can("plan.disable") && <Confirm label={copy.disablePlan} action={copy.confirmDisable}
          onConfirm={() => change("plan.disable")}><p>{copy.disablePlanImpact}</p></Confirm>}
        {!plan.enabled && !plan.replaced && can("plan.enable") && <Button primary onClick={() => change("plan.enable")}>{copy.enablePlan}</Button>}
        {can("plan.delete") && <Confirm danger label={copy.deletePlan} action={copy.confirmDeletePlan}
          onConfirm={() => change("plan.delete")}><p>{copy.deletePlanImpact}</p></Confirm>}
      </div>
    </>}
  </section>;
}

function PlanDetails({ id, close, open }: Navigation & { id: string }) {
  const { copy } = useAutomation();
  const query = useRead("/plans/" + encodeURIComponent(id), Plan);
  const row = query.data;
  return <div className="cw-stack">
    <div className="cw-row cw-between">
      <Button onClick={close}>{copy.back}</Button>
      <Button onClick={query.reload}>{copy.refresh}</Button>
    </div>
    <Status query={query} />
    {row && (row.plan_id === id ? <Controls key={id} plan={row} close={close} open={open} /> :
      <p role="alert">{copy.unverified}</p>)}
  </div>;
}

export function PlanPanel({ initialId }: { initialId?: string } = {}) {
  const { copy, can } = useAutomation();
  const [selected, setSelected] = useState<string | null>(initialId ?? null);
  const query = usePage(selected ? null : "/plans?view=mine", Plans);
  function close() { setSelected(null); }
  if (selected === "new" && can("plan.create")) return <PlanEditor onClose={close} onSaved={setSelected} />;
  if (selected && selected !== "new") return <PlanDetails key={selected} id={selected} close={close} open={setSelected} />;
  return <div className="cw-stack">
    <div className="cw-row cw-between">
      {can("plan.create") && <Button primary onClick={() => setSelected("new")}>{copy.newPlanLabel}</Button>}
      <Button onClick={query.reload}>{copy.refresh}</Button>
    </div>
    <Status query={query} empty={copy.noPlans} />
    {query.data?.items.map(row => <div key={row.plan_id} className="cw-strip cw-stack">
      <div><Button onClick={() => setSelected(row.plan_id)}>{row.name}</Button></div>
      <Summary plan={row} />
    </div>)}
    <Pager query={query} />
  </div>;
}
