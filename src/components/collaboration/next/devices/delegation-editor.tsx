import { useEffect, useRef, useState } from "react";

import type { DelegationCopy } from "@/messages/collaboration-delegations";

import { type Candidate, type Plan, validMessage } from "./delegation-api";

type Task = { key: number; target: string; message: string };
export type Draft = {
  source: Candidate;
  intent: string;
  parent: string;
  tasks: Task[];
  minimum: string;
  maximum: string;
  serial: boolean;
  start: string;
  finish: string;
  nextKey: number;
};

function localDate(ms: number) {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

export function newDraft(source: Candidate, now: number): Draft {
  return {
    source, intent: crypto.randomUUID(), parent: "", minimum: "2", maximum: "2", serial: false,
    tasks: [1, 2].map(key => ({ key, target: "", message: "" })), nextKey: 3,
    start: localDate(now + 15 * 60000), finish: localDate(now + 3600000),
  };
}

function prepare(draft: Draft, directive: string, now: number) {
  const { tasks, source } = draft;
  const from = Date.parse(draft.start);
  const until = Date.parse(draft.finish);
  const times = from > now && until > from && until <= now + 86400000
    && localDate(from) === draft.start && localDate(until) === draft.finish;
  const min = Number(draft.minimum);
  const max = Number(draft.maximum);
  const parallel = Number.isInteger(min) && Number.isInteger(max) && min >= (draft.serial ? 1 : 2)
    && min <= max && max <= source.max_parallel && max <= tasks.length;
  const children = tasks.map((task, index) => ({
    slot: "task-" + (index + 1), target_ref: task.target, input: { message: task.message },
    cost_cap: source.targets.find(item => item.target_ref === task.target)?.cost_cap ?? 0,
  }));
  const targets = children.length >= 2 && children.length <= 4 && children.every(item => item.cost_cap > 0)
    && new Set(children.map(item => item.target_ref)).size === children.length;
  const text = tasks.every(task => validMessage(task.message, 4000));
  const request = {
    request_key: draft.intent, join: "all", min_parallel: min, max_parallel: max,
    children: children.map(({ slot, target_ref, input }) => ({ slot, target_ref, input })),
  };
  const message = draft.parent + "\n\n" + directive + "\n" + JSON.stringify(request);
  const parent = validMessage(draft.parent, 32000) && validMessage(message, 32000);
  const cost = children.reduce((sum, item) => sum + item.cost_cap, 0);
  const ready = targets && text && parent && parallel && times && Number.isSafeInteger(cost);
  const plan: Plan | null = ready ? {
    launch_intent: draft.intent, launch_input: { agent_id: source.agent_id, input: { message } },
    join: "all", min_parallel: min, max_parallel: max, cost_cap: cost,
    start_by: new Date(from).toISOString(), finish_by: new Date(until).toISOString(), children,
  } : null;
  return { plan, times, parallel, parent };
}

type Props = {
  copy: DelegationCopy;
  parents: Candidate[];
  draft: Draft;
  busy: boolean;
  change: (draft: Draft) => void;
  cancel: () => void;
  submit: (plan: Plan) => void;
};

export function Editor({ copy, parents, draft, change, busy, cancel, submit }: Props) {
  const { source, tasks, serial } = draft;
  const [now, setNow] = useState(() => Date.now());
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
    const timer = window.setInterval(() => setNow(Date.now()), 10000);
    return () => window.clearInterval(timer);
  }, []);
  const { plan, times, parallel, parent } = prepare(draft, copy.directive, now);
  const capacity = Math.min(source.max_parallel, tasks.length);
  const update = (changes: Partial<Draft>) => change({ ...draft, ...changes });
  const setTask = (key: number, changes: Partial<Task>) => {
    update({ tasks: tasks.map(task => task.key === key ? { ...task, ...changes } : task) });
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= tasks.length) return;
    const ordered = [...tasks];
    ordered.splice(to, 0, ...ordered.splice(from, 1));
    update({ tasks: ordered });
  };
  return <form className="cw-stack" autoComplete="off" onSubmit={event => {
    event.preventDefault();
    const final = prepare(draft, copy.directive, Date.now());
    if (final.plan && !busy) submit(final.plan);
    else setNow(Date.now());
  }}>
    <h2 ref={heading} tabIndex={-1}>{copy.prepare}</h2>
    <fieldset className="cw-panel" disabled={busy}>
      <label className="cw-field">{copy.parent}
        <select name="parent" value={source.agent_id} required onChange={event => {
          const selected = parents.find(item => item.agent_id === event.target.value);
          if (selected && selected !== source) change(newDraft(selected, Date.now()));
        }}>
          {parents.map(item => <option key={item.agent_id} value={item.agent_id}>{item.name} · {item.agent_id.slice(0, 8)}</option>)}
        </select>
      </label>
      <label className="cw-field">{copy.parentMessage}
        <textarea name="parentMessage" required rows={4} value={draft.parent} onChange={event => update({ parent: event.target.value })} />
      </label>
      {draft.parent && !parent && <p className="cw-alert" role="status">{copy.tooLong}</p>}
    </fieldset>
    <div className="cw-grid">
      {tasks.map((task, index) => {
        const agent = source.targets.find(item => item.target_ref === task.target);
        return <fieldset className="cw-panel" key={task.key} disabled={busy}>
          <legend>{copy.task} {index + 1}</legend>
          <label className="cw-field">{copy.agent}
            <select name={"target" + index} value={task.target} required onChange={event => setTask(task.key, { target: event.target.value })}>
              <option value="">{copy.choose}</option>
              {source.targets.map(item => <option key={item.target_ref} value={item.target_ref}
                disabled={tasks.some(other => other !== task && other.target === item.target_ref)}>
                {item.name} · {item.cost_cap} {copy.units} · {item.target_ref.slice(0, 8)}
              </option>)}
            </select>
          </label>
          {agent && <div className="cw-muted">{copy.operator} <bdi>{agent.operator_ref}</bdi></div>}
          <label className="cw-field">{copy.message}
            <textarea name={"message" + index} rows={4} required value={task.message}
              onChange={event => setTask(task.key, { message: event.target.value })} />
          </label>
          {task.message && !validMessage(task.message, 4000) && <p className="cw-alert" role="status">{copy.invalidText}</p>}
          <div className="cw-row">
            <button type="button" className="cw-button" disabled={index === 0} onClick={() => move(index, index - 1)}>{copy.earlier}</button>
            <button type="button" className="cw-button" disabled={index === tasks.length - 1} onClick={() => move(index, index + 1)}>{copy.later}</button>
            {tasks.length > 2 && <button type="button" className="cw-button"
              onClick={() => update({ tasks: tasks.filter(item => item !== task) })}>{copy.remove}</button>}
          </div>
        </fieldset>;
      })}
    </div>
    {tasks.length < Math.min(4, source.targets.length) && <div>
      <button type="button" className="cw-button" disabled={busy} onClick={() => update({
        tasks: [...tasks, { key: draft.nextKey, message: "", target: "" }], nextKey: draft.nextKey + 1,
      })}>{copy.add}</button>
    </div>}
    <div className="cw-grid">
      <fieldset className="cw-panel" disabled={busy}>
        <legend>{copy.parallel}</legend>
        <p className="cw-muted">{copy.limit} {capacity}</p>
        <div className="cw-grid">
          <label className="cw-field">{copy.minimum}
            <input name="minParallel" type="number" required min={serial ? 1 : 2} max={capacity} value={draft.minimum}
              onChange={event => update({ minimum: event.target.value })} />
          </label>
          <label className="cw-field">{copy.maximum}
            <input name="maxParallel" type="number" required min={serial ? 1 : 2} max={capacity} value={draft.maximum}
              onChange={event => update({ maximum: event.target.value })} />
          </label>
        </div>
        <label className="cw-check">
          <input name="allowSerial" type="checkbox" checked={serial} onChange={event => update(event.target.checked
            ? { serial: true, minimum: "1", maximum: capacity === 1 ? "1" : draft.maximum }
            : { serial: false, minimum: "2", maximum: Number(draft.maximum) < 2 ? "2" : draft.maximum })} />
          {copy.allowSerial}
        </label>
        {!parallel && <p role="status" className="cw-alert">{capacity === 1 && !serial ? copy.noCapacity : copy.invalidParallel}</p>}
      </fieldset>
      <fieldset className="cw-panel" disabled={busy}>
        <legend>{copy.zone} · {Intl.DateTimeFormat().resolvedOptions().timeZone}</legend>
        <label className="cw-field">{copy.start}
          <input name="startBy" type="datetime-local" required value={draft.start} onChange={event => update({ start: event.target.value })} />
        </label>
        <label className="cw-field">{copy.finish}
          <input name="finishBy" type="datetime-local" required value={draft.finish} onChange={event => update({ finish: event.target.value })} />
        </label>
        {!times && <p className="cw-alert" role="status">{copy.invalidTimes}</p>}
      </fieldset>
    </div>
    <div className="cw-row cw-dock">
      <button type="submit" disabled={busy || !plan} className="cw-primary">{copy.preview}</button>
      <button type="button" disabled={busy} className="cw-button" onClick={cancel}>{copy.cancel}</button>
    </div>
  </form>;
}
