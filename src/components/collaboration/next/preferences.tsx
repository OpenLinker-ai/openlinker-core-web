import { useEffect, useRef, useState } from "react";
import { Choice } from "@/components/collaboration/choice";
import { collaborationMessages } from "@/messages/collaboration";
import { knownAction, operationName, workbenchMessages } from "@/messages/collaboration-next";
import type { DeskAction } from "./desk-schema";
import { Timestamp, type Workspace } from "./read";
import { hour, nextDay, wakeAt, wallOptions, zoneName } from "./time";

type Props = { row: DeskAction; panel: Workspace; rechecking: boolean };

function Timing({ row, panel, rechecking, close }: Props & { close: () => void }) {
  const { locale, client, run, busy } = panel;
  const t = workbenchMessages[locale], copy = collaborationMessages[locale];
  const [start] = useState(() => client.now());
  const [selection, select] = useState<"two" | "tomorrow" | "custom">("two");
  const [local, setLocal] = useState("");
  const [offset, setOffset] = useState("");
  const [invalid, setInvalid] = useState(false);
  const focus = useRef<HTMLHeadingElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLSelectElement>(null);
  const zone = zoneName();
  const options = selection === "two" ? [start + 2 * hour] : wallOptions(selection === "tomorrow" ? nextDay(start, zone) : local, zone);
  const until = options.length === 1 ? options[0] : options.find(value => String(value) === offset);
  const effective = until ? wakeAt(row, start, until) : null;
  useEffect(() => { focus.current?.focus(); }, []);
  const send = async () => {
    if (busy || rechecking || !client.can("desk.snooze")) return;
    if (!until || !wakeAt(row, client.now(), until)) {
      setInvalid(true);
      (picker.current ?? field.current ?? focus.current)?.focus();
      return;
    }
    const result = await run({ kind: "desk.snooze", target: { action_ref: row.action_ref }, condition: row.revision,
      input: { until: new Date(until).toISOString() } });
    if (result) close();
  };
  return <section className="cw-stack cw-inset" onKeyDown={event => {
    if (event.key === "Escape" && !busy) { event.stopPropagation(); close(); }
  }}>
    <h3 tabIndex={-1} ref={focus}>{row.lane === "later" ? t.changeTime : operationName("desk.snooze", locale)}</h3>
    <div className="cw-row">
      {(["two", "tomorrow", "custom"] as const).map(choice =>
        <button className="cw-button" type="button" key={choice} aria-pressed={choice === selection}
          disabled={busy} onClick={() => { select(choice); setOffset(""); setInvalid(false); }}>
          {choice === "two" ? t.twoHours : choice === "tomorrow" ? t.tomorrowSameTime : t.customTime}
        </button>)}
    </div>
    {selection === "custom" && <label className="cw-field">{t.customTime} · {zone}
      <input ref={field} type="datetime-local" required disabled={busy} value={local} aria-invalid={invalid}
        onChange={event => { setLocal(event.target.value); setOffset(""); setInvalid(false); }}/>
    </label>}
    {options.length > 1 && <label className="cw-field">{t.selectOffset}
      <select ref={picker} value={offset} disabled={busy} aria-invalid={invalid} onChange={event => { setOffset(event.target.value); setInvalid(false); }}>
        <option value="">{t.selectOffset}</option>
        {options.map(value => <option key={value} value={String(value)}>
          {new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "2-digit", minute: "2-digit", timeZoneName: "longOffset" }).format(value)}
        </option>)}
      </select>
    </label>}
    {effective && until ? <div className="cw-stack">
      <p>{t.requested} · <Timestamp value={new Date(until).toISOString()} locale={locale}/></p>
      <p>{t.effective} · <Timestamp value={new Date(effective).toISOString()} locale={locale} now={start}/></p>
    </div> : (invalid || selection !== "custom" || local) &&
      <p role="alert" className="cw-alert">{options.length > 1 ? t.selectOffset : t.invalidWake}</p>}
    <div className="cw-row">
      <button type="button" className="cw-button" disabled={busy} onClick={close}>{copy.cancel}</button>
      <button type="button" className="cw-primary" disabled={busy || rechecking} onClick={() => void send()}>{t.confirmWake}</button>
    </div>
  </section>;
}

export function Preferences({ row, panel, rechecking }: Props) {
  const { locale, client, run } = panel;
  const busy = panel.busy || rechecking;
  const t = workbenchMessages[locale], copy = collaborationMessages[locale];
  const [choice, show] = useState<"time" | "remind" | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const allow = (kind: string) => row.allowed_actions.includes(kind) && client.can(kind);
  const snooze = row.can_snooze && ["prepare","revise","follow_up"].includes(row.kind) &&
    (row.lane === "mine" || row.lane === "later") && allow("desk.snooze");
  const resume = row.lane === "later" && row.effective_until && allow("desk.resume");
  const remind = row.lane === "waiting" && row.kind === "wait_answer" && row.source === "work" && row.recipient_ref && allow("desk.remind");
  if (!knownAction(row.kind) || (!snooze && !resume && !remind)) return null;
  const close = () => {
    show(null);
    trigger.current?.focus();
  };
  const submit = (kind: "desk.resume" | "desk.remind") => {
    if (busy || !allow(kind)) return;
    close();
    void run({ kind, target: { action_ref: row.action_ref }, condition: row.revision,
      input: kind === "desk.remind" ? { recipient_ref: row.recipient_ref } : {} });
  };
  return <div className="cw-stack">
    <div className="cw-row">
      {resume && <button type="button" className="cw-button" disabled={busy} onClick={() => submit("desk.resume")}>
        {operationName("desk.resume", locale)}</button>}
      {snooze && <button type="button" className="cw-link" disabled={busy} ref={trigger}
        aria-expanded={choice === "time"} onClick={() => show("time")}>
        {resume ? t.changeTime : operationName("desk.snooze", locale)}</button>}
      {remind && <button type="button" className="cw-button" disabled={busy} ref={trigger} onClick={() => show("remind")}>
        {operationName("desk.remind", locale)}</button>}
    </div>
    {choice === "time" && snooze && <Timing row={row} panel={panel} rechecking={rechecking} close={close}/>}
    {choice === "remind" && remind && <Choice label={t.confirmReminder} cancel={copy.cancel} dismiss={close}
      disabled={busy} accept={() => submit("desk.remind")}><p>{t.reminderHelp}</p></Choice>}
  </div>;
}
