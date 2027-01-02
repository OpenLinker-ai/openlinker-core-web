import { useState } from "react";
import { PersonalPlans } from "@/lib/collaboration/extensions/automation/plans";
import { PlanPeriods } from "./plan-periods";
import { Button, Confirm, Pager, Status, Time, useAutomation, usePage } from "./shared";

export function PersonalPlanPanel() {
  const { copy, can, run } = useAutomation();
  const [selected, setSelected] = useState<string | null>(null);
  const query = usePage("/personal-plans", PersonalPlans);
  return <div className="cw-stack">
    <div><Button onClick={query.reload}>{copy.refresh}</Button></div>
    <Status query={query} empty={copy.noPlans} />
    {query.data?.items.map(plan => {
      const expanded = selected === plan.plan_id;
      const change = (kind: "plan.disable" | "plan.delete") => run({
        kind, target: { plan_id: plan.plan_id }, condition: plan.revision, input: {},
      });
      return <section className="cw-stack cw-panel" key={plan.plan_id + plan.revision}>
        <div className="cw-row cw-between">
          <h2><bdi>{plan.name}</bdi></h2>
          <span className="cw-badge">{plan.replaced ? copy.replaced : plan.enabled ? copy.enabled : copy.disabled}</span>
        </div>
        {plan.next_at && <p>{copy.nextAt} <Time value={plan.next_at} zone={plan.zone} /> · {plan.zone}</p>}
        <div className="cw-row">
          <Button expanded={expanded} onClick={() => setSelected(expanded ? null : plan.plan_id)}>{copy.periods}</Button>
          {plan.enabled && can("plan.disable") && <Confirm label={copy.disablePlan} action={copy.confirmDisable}
            onConfirm={() => change("plan.disable")}><p>{copy.disablePlanImpact}</p></Confirm>}
          {can("plan.delete") && <Confirm danger label={copy.deletePlan} action={copy.confirmDeletePlan}
            onConfirm={() => change("plan.delete")}><p>{copy.deletePlanImpact}</p></Confirm>}
        </div>
        {expanded && <PlanPeriods plan={plan}/>}
      </section>;
    })}
    <Pager query={query} />
  </div>;
}
