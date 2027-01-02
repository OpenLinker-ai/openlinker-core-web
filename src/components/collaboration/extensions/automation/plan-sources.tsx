import {
  Bindings, Connections, SourceEvents, type Plan,
} from "@/lib/collaboration/extensions/automation/plans";
import { Button, Confirm, Pager, Status, Time, statusName, useAutomation, usePage } from "./shared";

export function PlanSources({ plan }: { plan: Plan }) {
  const { copy, can, run } = useAutomation();
  const path = "/plans/" + encodeURIComponent(plan.plan_id);
  const enabled = plan.goal === "draft" && !plan.replaced;
  const add = enabled && can("plan.bind");
  const sources = usePage(add ? "/plan-connections?plan_id=" + encodeURIComponent(plan.plan_id) : null, Connections);
  const bindings = usePage(enabled ? path + "/bindings" : null, Bindings);
  const events = usePage(enabled ? path + "/events" : null, SourceEvents);
  if (!enabled) return null;
  const available = sources.data?.items.filter(source => !bindings.data?.items.some(row =>
    row.connection_id === source.connection_id && row.object_ref === source.object_ref));
  return <div className="cw-stack">
    <p className="cw-muted">{copy.sourceScope}</p>
    <div className="cw-stack">
      <h4>{copy.boundSources}</h4>
      <Status query={bindings} empty={copy.noBoundSources} />
      {bindings.data?.items.map(row => <div key={row.binding_id} className="cw-strip cw-row cw-between">
        <div><strong><bdi>{row.label}</bdi></strong><div className="cw-code">{row.object_ref}</div></div>
        {can("plan.unbind") && <Confirm danger label={copy.disconnectSource} action={copy.confirmDisconnect}
          onConfirm={() => run({
            kind: "plan.unbind", target: { plan_id: plan.plan_id, binding_id: row.binding_id }, condition: plan.revision, input: {},
          })}>
          <p><bdi>{row.label}</bdi> · {copy.disconnectImpact}</p>
        </Confirm>}
      </div>)}
      <Pager query={bindings} />
    </div>
    {add && bindings.data && <div className="cw-stack">
      <Status query={sources} empty={copy.noEventSources} />
      {available?.map(source => <div key={source.connection_id + ":" + source.object_ref} className="cw-strip cw-row cw-between">
        <div><strong><bdi>{source.label}</bdi></strong><div className="cw-code">{source.object_ref}</div></div>
        <Button label={copy.connectSource + " · " + source.label} onClick={() => run({
          kind: "plan.bind", target: { plan_id: plan.plan_id }, condition: plan.revision,
          input: { connection_id: source.connection_id, object_ref: source.object_ref },
        })}>{copy.connectSource}</Button>
      </div>)}
      <Pager query={sources} />
    </div>}
    <div className="cw-row cw-between">
      <h4>{copy.eventHistory}</h4>
      <Button onClick={events.reload}>{copy.refresh}</Button>
    </div>
    <Status query={events} empty={copy.noEvents} />
    {events.data?.items.map(event => <div className="cw-strip cw-row cw-between" key={event.event_ref}>
      <div>
        <span className="cw-code">{event.event_ref}</span>
        <div><Time value={event.received_at} zone={plan.zone} /> · {plan.zone}</div>
        {event.period_key && <div>{copy.period} · {event.period_key}</div>}
      </div>
      <span className="cw-badge">{statusName(copy, event.status)}</span>
    </div>)}
    <Pager query={events} />
  </div>;
}
