"use client";

import { useMemo, useState, type ReactNode } from "react";
import { z } from "zod";
import { Natural } from "@/lib/collaboration/contract";
import { chooseOffset } from "@/lib/collaboration/model";
import type { Locale } from "@/lib/i18n";
import { checkMessages } from "@/messages/collaboration-checks";
import { commonWindow, coordination, micros, PlanRef, Utc, utcChoice, type AuthorWindow } from "./schedule";
import { Stamp, useNow } from "./shared";

export const Completion = z.tuple([Utc, Utc]).refine(([a,b]) => micros(a) <= micros(b));
export const Arrangement = z.object({
  planning_ref: PlanRef.nullable(), source_count: Natural.max(10),
  windows: z.array(z.strictObject({ start: Utc, end: Utc })).max(10),
  margin_seconds: z.literal(3600), acknowledged: z.literal(true),
});
export type Plan = NonNullable<ReturnType<typeof coordination>>;
const emptyTime = { local: "", offset: "" };
export type LocalTime = typeof emptyTime;
type Interval = { start: LocalTime; end: LocalTime };
const emptyInterval: Interval = { start: emptyTime, end: emptyTime };
const zoneHere = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

export function TimeInput({ locale, label, zone, value, change }: {
  locale: Locale; label: string; zone: string; value: LocalTime; change: (value: LocalTime) => void;
}) {
  const t = checkMessages[locale];
  const { local, offset } = value;
  const choices = useMemo(() => chooseOffset(local, zone), [local, zone]);
  return <div className="cw-stack">
    <label className="cw-field">{label}
      <input type="datetime-local" value={local} onChange={event => change({ local: event.target.value, offset: "" })}/>
    </label>
    {local && !choices.length && <p role="alert" className="cw-alert">{t.badTime}</p>}
    {choices.length > 1 && <label className="cw-field">{label} · {t.offset}
      <select value={offset} onChange={event => change({ local, offset: event.target.value })}>
        <option value="">{t.choose}</option>
        {choices.map(option => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>}
  </div>;
}

const fromMicros = (value: number) => new Date(value / 1000).toISOString();
export function WindowSummary({ locale, start, end }: { locale: Locale; start: string; end: string }) {
  const t = checkMessages[locale];
  return <dl className="cw-inset">
    <dt>{t.window}</dt><dd><Stamp locale={locale} value={start}/>{" – "}<Stamp locale={locale} value={end}/></dd>
    <dt>{t.latestRequest}</dt><dd><Stamp locale={locale} value={fromMicros(micros(end) - 3_600_000_000)}/></dd>
  </dl>;
}

export function Schedule({ locale, completion, hardUntil, execution, children }: {
  locale: Locale; completion: string[]; hardUntil: string | null;
  execution?: { ref: string; authors: number }; children: (plan: Plan | null) => ReactNode;
}) {
  const t = checkMessages[locale];
  const [zone, setZone] = useState(zoneHere);
  const zones = useMemo(() => Array.from(new Set([zone, "UTC", ...(Intl.supportedValuesOf?.("timeZone") ?? [])])), [zone]);
  const [expected, setExpected] = useState(0);
  const [entries, setEntries] = useState<Interval[]>([]);
  const [checked, setChecked] = useState(false);
  const authors = execution?.authors ?? expected;
  const now = useNow();
  const windows = useMemo(() => {
    const rows: AuthorWindow[] = [];
    for (let index = 0; index < authors; index++) {
      const entry = entries[index] ?? emptyInterval;
      const start = utcChoice(entry.start.local, zone, entry.start.offset);
      const end = utcChoice(entry.end.local, zone, entry.end.offset);
      if (start && end) rows.push({ start, end });
    }
    return rows;
  }, [authors, entries, zone]);
  const window = commonWindow({ completion, now: new Date(now).toISOString(), hardUntil, windows, authors });
  const plan = window?.feasible ? coordination(execution ? "execute" : "publish", execution?.ref ?? null, authors, windows, checked) : null;
  return <>
    <fieldset className="cw-stack">
      <legend>{t.coordination}</legend>
      <p>{t.expected} · <Stamp locale={locale} value={completion[0]}/>{" – "}<Stamp locale={locale} value={completion[1]}/></p>
      {execution ? <p>{t.authors} · {authors}</p> : <label className="cw-field">{t.authors}
        <select value={expected} onChange={event => {
          const count = Number(event.target.value);
          setExpected(count);
          setEntries(existing => existing.slice(0, count));
          setChecked(false);
        }}>
          {Array.from({ length: 11 }, (_,i) => <option key={i} value={i}>{i}</option>)}
        </select>
      </label>}
      {authors > 0 && <label className="cw-field">{t.zone}
        <select value={zone} onChange={event => {
          setZone(event.target.value);
          setEntries(current => current.map(entry => ({ start: { ...entry.start, offset: "" }, end: { ...entry.end, offset: "" } })));
          setChecked(false);
        }}>
          {zones.map(name => <option key={name}>{name}</option>)}
        </select>
      </label>}
      {Array.from({ length: authors }, (_, index) => {
        const entry = entries[index] ?? emptyInterval;
        return <div key={index} className="cw-inset cw-stack">
          {(["start","end"] as const).map(key => <TimeInput key={key} locale={locale} zone={zone} value={entry[key]}
            label={[t.author, index + 1, key === "start" ? t.from : t.until].join(" ")} change={value => {
              setEntries(current => Array.from({ length: authors }, (_, i) => i === index
                ? { ...entry, [key]: value } : current[i] ?? emptyInterval));
              setChecked(false);
            }}/>)}
        </div>;
      })}
      {window?.feasible ? <WindowSummary locale={locale} start={fromMicros(window.opens)} end={fromMicros(window.closes)}/>
        : windows.length === authors && <p className="cw-alert" role="alert">{t.infeasible}</p>}
      <label className="cw-check">
        <input type="checkbox" checked={Boolean(plan)} disabled={!window?.feasible} onChange={event => setChecked(event.target.checked)}/>
        {t.ackSchedule}
      </label>
    </fieldset>
    {children(plan)}
  </>;
}

export function windowValid(start: string, end: string, now: number) {
  return Math.max(micros(start), now * 1000) + 3_600_000_000 < micros(end);
}
