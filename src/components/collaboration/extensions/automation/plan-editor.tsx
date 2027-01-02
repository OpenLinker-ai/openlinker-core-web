import { useId, useState } from "react";
import { chooseOffset, localTime } from "@/lib/collaboration/model";
import type { NamedAgent } from "@/lib/collaboration/extensions/automation/core";
import { PlanInput, PlanZone, type Plan } from "@/lib/collaboration/extensions/automation/plans";
import { clean, parseInput } from "@/lib/collaboration/extensions/automation/shared";
import { AgentPicker } from "./agents";
import { Button, Confirm, Field, useAutomation } from "./shared";

function weekdays(locale: string) {
  const formatter = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, i) => formatter.format(Date.UTC(2024, 0, i + 1)));
}

function ZoneField({ value, set, label }: { value: string; set: (value: string) => void; label: string }) {
  const { copy } = useAutomation();
  const id = useId();
  const invalid = Boolean(value) && !PlanZone.safeParse(value).success;
  const [zones] = useState(() => typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : []);
  return <label className="cw-field">{label}
    <input type="text" autoComplete="off" required list={id} value={value} onChange={e => set(e.target.value)}
      aria-invalid={invalid || undefined} aria-describedby={invalid ? id + "-error" : undefined} />
    <datalist id={id}><option value="UTC" />{zones.map(zone => <option key={zone} value={zone} />)}</datalist>
    {invalid && <span className="cw-mark" id={id + "-error"}>{copy.invalidZone}</span>}
  </label>;
}

type Props = {
  plan?: Plan; onClose: () => void;
  onSaved: (id: string) => void;
};
export function PlanEditor({ plan, onClose, onSaved }: Props) {
  const { copy, can, run, locale } = useAutomation();
  const [baseRevision] = useState(plan?.revision);
  const stale = baseRevision !== plan?.revision;
  const draft = plan?.goal === "draft" ? plan.rule.template : undefined;
  const call = plan?.goal === "agent" ? plan.rule.template : undefined;
  const [name, setName] = useState(plan?.name ?? "");
  const [newGoal, setNewGoal] = useState<PlanInput["goal"]>("draft");
  const goal = plan?.goal ?? newGoal;
  const [calendar, setCalendar] = useState<PlanInput["calendar"]>(plan?.calendar ?? "day");
  const [day, setDay] = useState(plan?.rule.day ?? 1);
  const [zone, setZone] = useState(() => plan?.zone ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC");
  const [clock, setClock] = useState(plan?.rule.local_time ?? "09:00");
  const [agent, setAgent] = useState<NamedAgent | null>(call ? { id: call.agent_id, name: copy.agent } : null);
  const [input, setInput] = useState(() => JSON.stringify(call?.input ?? {}, null, 2));
  const [title, setTitle] = useState(draft?.title ?? "");
  const [criteria, setCriteria] = useState(() => (draft?.criteria ?? [{ text: "" }]).map(({ text }, key) => ({ text, key })));
  const [counter, setCounter] = useState(criteria.length);
  const [ref, setRef] = useState(draft?.external_ref ?? "");
  const [due, setDue] = useState(() => draft?.due_at && draft.due_zone ? localTime(draft.due_at, draft.due_zone) : "");
  const [customZone, setCustomZone] = useState<string | null>(draft?.due_zone ?? null);
  const [offset, setOffset] = useState(() => draft?.due_at && draft.due_zone ?
    chooseOffset(due, draft.due_zone).find(stamp => Date.parse(stamp) === Date.parse(draft.due_at!)) ?? "" : "");
  const dueZone = customZone ?? zone;
  const options = due ? chooseOffset(due, dueZone) : [];
  const stamp = options.length === 1 ? options[0] : options.find(v => v === offset);
  const replace = Boolean(plan && (calendar !== plan.calendar || zone !== plan.zone));
  const kind = !plan ? "plan.create" : replace ? "plan.replace" : "plan.edit";
  const template = goal === "agent" ? { agent_id: agent?.id, input: parseInput(input) } : {
    title: clean(title, 120), criteria: criteria.map(row => ({ text: clean(row.text, 500) })),
    due_at: due ? stamp : null, due_zone: due ? dueZone : null, external_ref: ref ? clean(ref, 128) : null,
  };
  const parsed = PlanInput.safeParse({
    name: clean(name, 120), calendar, goal, zone, rule: { day, local_time: clock, template },
  });
  const valid = !stale && can(kind) && parsed.success && (goal !== "draft" || !ref || Boolean(clean(ref, 128)));
  async function save() {
    if (!valid || !parsed.success) return null;
    const result = await run({
      kind, target: plan ? { plan_id: plan.plan_id } : {}, condition: baseRevision ?? null,
      input: kind === "plan.edit" ? { name: parsed.data.name, rule: parsed.data.rule } : parsed.data,
    });
    if (result) {
      const id = replace ? result.successor_id : result.plan_id;
      if (typeof id === "string") onSaved(id);
      else onClose();
    }
    return result;
  }
  return <div className="cw-stack">
    <h3>{plan ? copy.editPlan : copy.newPlanLabel}</h3>
    {stale && <div className="cw-alert cw-stack" role="alert">
      <span>{copy.planChanged}</span>
      <div><Button onClick={onClose}>{copy.reviewPlan}</Button></div>
    </div>}
    <div className="cw-grid">
      <Field required label={copy.scheduleName} value={name} set={setName}
        invalid={name && !clean(name, 120) ? copy.invalidText : undefined} />
      <label className="cw-field">{copy.planGoal}
        <select value={goal} disabled={Boolean(plan)}
          onChange={e => setNewGoal(e.target.value as PlanInput["goal"])}>
          <option value="draft">{copy.draft}</option>
          <option value="agent">{copy.runAgent}</option>
        </select>
      </label>
      <label className="cw-field">{copy.calendar}
        <select value={calendar} disabled={Boolean(plan) && !can("plan.replace")} onChange={e => {
          setCalendar(e.target.value as PlanInput["calendar"]);
          setDay(1);
        }}>
          {(["day", "week", "month"] as const).map(v => <option key={v} value={v}>{copy[v]}</option>)}
        </select>
      </label>
      {calendar !== "day" && <label className="cw-field">{calendar === "week" ? copy.weekday : copy.monthDay}
        <select value={day} onChange={e => setDay(Number(e.target.value))}>
          {(calendar === "week" ? weekdays(locale) : Array.from({ length: 31 }, (_, i) => i + 1))
            .map((label, i) => <option key={i + 1} value={i + 1}>{label}</option>)}
        </select>
      </label>}
      {plan && !can("plan.replace") ? <div>{copy.zone} · {zone}</div> :
        <ZoneField label={copy.zone} value={zone} set={value => { setZone(value); if (!customZone) setOffset(""); }} />}
      <Field type="time" required label={copy.localClock} value={clock} set={setClock} />
    </div>
    <p className="cw-muted">{copy.calendarHint}</p>
    {goal === "agent" ? <div className="cw-inset cw-stack">
      <p>{copy.runAgentScope}</p>
      <AgentPicker selected={agent} onSelect={setAgent} />
      <Field required multiline label={copy.agentInput + " · JSON"} value={input} set={setInput}
        invalid={parseInput(input) ? undefined : copy.badInput} />
    </div> : <fieldset className="cw-stack">
      <legend>{copy.draft}</legend>
      <Field required label={copy.draftTitle} value={title} set={setTitle}
        invalid={title && !clean(title, 120) ? copy.invalidText : undefined} />
      {criteria.map((row, index) => <div key={row.key} className="cw-stack">
        <Field required multiline label={copy.criterion + " " + (index + 1)} value={row.text}
          set={text => setCriteria(criteria.map(c => c.key === row.key ? { ...c, text } : c))}
          invalid={row.text && !clean(row.text, 500) ? copy.invalidText : undefined} />
        {criteria.length > 1 && <div><Button label={copy.removeCriterion + " " + (index + 1)}
          onClick={() => setCriteria(criteria.filter(c => c.key !== row.key))}>{copy.removeCriterion}</Button></div>}
      </div>)}
      {criteria.length < 20 && <div><Button onClick={() => {
        setCriteria([...criteria, { text: "", key: counter }]);
        setCounter(counter + 1);
      }}>{copy.addCriterion}</Button></div>}
      <div className="cw-grid">
        <Field type="datetime-local" label={copy.due} value={due} set={value => { setDue(value); setOffset(""); }}
          invalid={due && !options.length ? copy.invalidLocalTime : undefined} />
        {due && <ZoneField label={copy.dueZone} value={dueZone} set={value => { setCustomZone(value); setOffset(""); }} />}
        {due && options.length > 1 && <label className="cw-field">{copy.utcOffset}
          <select required value={offset} onChange={e => setOffset(e.target.value)}>
            <option value="">{copy.choose}</option>
            {options.map(value => <option key={value} value={value}>{copy.offsetTag.replace("{offset}", value.slice(-6))}</option>)}
          </select>
        </label>}
        <Field label={copy.externalRef} value={ref} set={setRef}
          invalid={ref && !clean(ref, 128) ? copy.invalidText : undefined} />
      </div>
      {due && <p className="cw-muted">{copy.fixedDeadline}</p>}
    </fieldset>}
    {replace && <p className="cw-mark" role="status">{copy.replaceImpact}</p>}
    <div className="cw-row">
      {replace ? <Confirm label={copy.replacePlan} action={copy.confirmReplacement} onConfirm={save} disabled={!valid}>
        <div><strong>{name}</strong> · {copy[calendar]} · {zone} · {clock}</div>
        {goal === "draft" && <p>{copy.replaceSources}</p>}
      </Confirm> : <Button primary disabled={!valid} onClick={save}>{plan ? copy.saveRule : copy.createPlan}</Button>}
      <Button onClick={onClose}>{copy.cancel}</Button>
    </div>
  </div>;
}
