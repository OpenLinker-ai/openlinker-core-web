import Link from "next/link";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";

import type { DelegationCopy } from "@/messages/collaboration-delegations";

import { matchesPreview, type Preview, type Receipt } from "./delegation-api";
import { utcTime } from "./identity";

type Text = { copy: DelegationCopy; locale: "zh" | "en" };
type Common = Text & { busy: boolean };

export function Moment({ value, locale }: Pick<Text, "locale"> & { value: string }) {
  return <time dateTime={value} title={value}>
    {new Date(value).toLocaleString(locale, { dateStyle: "medium", timeStyle: "long" })}
  </time>;
}

function Heading({ children }: { children: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  return <h2 tabIndex={-1} ref={heading}>{children}</h2>;
}

function useExpired(until: number) {
  const [expired, setExpired] = useState(() => Date.now() >= until);
  useEffect(() => {
    if (expired) return;
    const timer = setTimeout(() => setExpired(true), Math.min(2147483647, Math.max(0, until - Date.now())));
    return () => clearTimeout(timer);
  }, [until, expired]);
  return expired;
}

function PlanDetails({ copy, locale, value }: Text & { value: Preview }) {
  const boundary = useId();
  const { plan, parent, targets } = value;
  return <div className="cw-stack">
    <section className="cw-panel cw-stack">
      <header className="cw-row cw-between">
        <h3>{copy.parent} · <bdi>{parent.name}</bdi></h3>
        <strong className="cw-badge">{copy.total} {plan.cost_cap} {copy.units}</strong>
      </header>
      <dl>
        <dt>{copy.actor}</dt><dd>{value.actor_ref}</dd>
        <dt>{copy.payer}</dt><dd>{value.payer_ref}</dd>
        <dt>{copy.parent}</dt><dd>{parent.agent_id}</dd>
        <dt>{copy.operator}</dt><dd>{parent.operator_ref}</dd>
        <dt>{copy.parallel}</dt><dd>{plan.min_parallel} – {plan.max_parallel} · {copy.join}</dd>
        <dt>{copy.fields}</dt><dd><code>{value.return_fields[0]}</code></dd>
        <dt>{copy.start}</dt><dd><Moment locale={locale} value={plan.start_by} /></dd>
        <dt>{copy.finish}</dt><dd><Moment locale={locale} value={plan.finish_by} /></dd>
        <dt>{copy.expires}</dt><dd><Moment locale={locale} value={value.expires_at} /></dd>
        <dt>{copy.launchIntent}</dt><dd className="cw-code">{plan.launch_intent}</dd>
        <dt>{copy.previewId}</dt><dd className="cw-code">{value.preview_ref}</dd>
      </dl>
      <h3>{copy.exact}</h3>
      <div className="cw-inset cw-plain" dir="auto">{plan.launch_input.input.message}</div>
    </section>
    <p id={boundary}>{copy.privacy}</p>
    <ol className="cw-grid" aria-describedby={boundary}>
      {plan.children.map((task, index) => {
        const target = targets[index];
        return <li key={task.slot} className="cw-panel cw-stack">
          <div className="cw-row cw-between">
            <h3>{index + 1}. <bdi>{target.name}</bdi></h3>
            <span className="cw-code">{task.slot}</span>
          </div>
          <dl>
            <dt>{copy.agent}</dt><dd>{task.target_ref}</dd>
            <dt>{copy.operator}</dt><dd>{target.operator_ref}</dd>
            <dt>{copy.cost}</dt><dd>{task.cost_cap} {copy.units}</dd>
            <dt>{copy.finish}</dt><dd><Moment locale={locale} value={plan.finish_by} /></dd>
          </dl>
          <div className="cw-inset cw-plain" dir="auto">{task.input.message}</div>
        </li>;
      })}
    </ol>
  </div>;
}

export function Review({ copy, locale, busy, value, edit, approve, cancel }: Common & {
  value: Preview;
  edit: () => void;
  approve: () => void;
  cancel: () => void;
}) {
  const [agreed, setAgreed] = useState(false);
  const expired = useExpired(Math.min(utcTime(value.expires_at), utcTime(value.plan.start_by)));
  return <div className="cw-stack">
    <Heading>{copy.review}</Heading>
    <PlanDetails copy={copy} locale={locale} value={value} />
    {expired ? <p className="cw-alert" role="alert">{copy.expired}</p> : <label className="cw-check">
      <input type="checkbox" name="approve" checked={agreed} disabled={busy} onChange={event => setAgreed(event.target.checked)} />
      {copy.confirm}
    </label>}
    <div className="cw-row cw-dock">
      {!expired && <button type="button" className="cw-primary" disabled={busy || !agreed} onClick={approve}>{copy.approve}</button>}
      <button type="button" className="cw-button" disabled={busy} onClick={edit}>{copy.edit}</button>
      <button type="button" className="cw-button" disabled={busy} onClick={cancel}>{copy.cancel}</button>
    </div>
  </div>;
}

function Batch({ copy, locale, batch }: Text & { batch: NonNullable<Receipt["batch"]> }) {
  return <section className="cw-panel cw-stack">
    <header className="cw-row cw-between">
      <h3>{copy.batch}</h3>
      <strong className="cw-badge">{copy.states[batch.state]}</strong>
    </header>
    <p className="cw-code">{batch.batch_ref} · {copy.revision} {batch.revision}</p>
    <ol>
      {batch.slots.map(item => <li key={item.slot} className="cw-strip cw-stack">
        <div className="cw-row cw-between">
          <bdi className="cw-code">{item.slot}</bdi>
          <strong>{copy.states[item.state]}</strong>
        </div>
        {item.state === "unknown" && <p className="cw-alert">{copy.uncertain}</p>}
        {(item.run_id || item.started_at || item.finished_at) && <dl>
          {item.run_id && <><dt>{copy.childRun}</dt><dd className="cw-code">{item.run_id}</dd></>}
          {item.started_at && <><dt>{copy.started}</dt><dd><Moment locale={locale} value={item.started_at} /></dd></>}
          {item.finished_at && <><dt>{copy.finished}</dt><dd><Moment locale={locale} value={item.finished_at} /></dd></>}
        </dl>}
      </li>)}
    </ol>
  </section>;
}

export function RecordView({ copy, locale, busy, intent, value, approved, check, launch, revoke, back }: Common & {
  intent: string;
  value?: Receipt;
  approved?: Preview;
  check: () => void;
  launch: () => void;
  revoke: () => void;
  back: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const expired = useExpired(value ? Math.min(utcTime(value.expires_at), utcTime(value.start_by)) : 0);
  const fresh = approved && value?.state === "authorized" && matchesPreview(value, approved)
    && value.allowed.includes("launch") && !expired && !value.pending_stop;
  const revocable = value?.authorization_ref && ["authorized", "consumed"].includes(value.state) && value.allowed.includes("revoke");
  return <div className="cw-stack">
    <section className="cw-stack cw-panel">
      <header className="cw-row cw-between">
        <Heading>{copy.status}</Heading>
        {value && <strong className="cw-badge">{copy.states[value.state]}</strong>}
      </header>
      <dl>
        <dt>{copy.launchIntent}</dt><dd className="cw-code">{intent}</dd>
        {value && <>
          {value.authorization_ref && <><dt>{copy.authId}</dt><dd className="cw-code">{value.authorization_ref}</dd></>}
          <dt>{copy.start}</dt><dd><Moment locale={locale} value={value.start_by} /></dd>
          <dt>{copy.finish}</dt><dd><Moment locale={locale} value={value.finish_by} /></dd>
          <dt>{copy.expires}</dt><dd><Moment locale={locale} value={value.expires_at} /></dd>
        </>}
      </dl>
      {!value && !busy && <p className="cw-alert" role="alert">{copy.unverified}</p>}
      {value?.pending_stop && <p className="cw-alert" role="status">{copy.pendingStop}</p>}
      {value?.state === "authorized" && !fresh && <p className="cw-muted">{expired ? copy.expired : copy.noLaunch}</p>}
      {value?.run_id && <div><Link prefetch={false} className="cw-link" href={"/run/" + value.run_id}>{copy.openRun}</Link></div>}
    </section>
    {value?.batch && <Batch copy={copy} locale={locale} batch={value.batch} />}
    {fresh && <PlanDetails copy={copy} locale={locale} value={approved} />}
    {confirm && revocable && <p id="delegation-revoke-question" role="status" className="cw-alert">{copy.revokeQuestion}</p>}
    <div className="cw-row cw-dock">
      {fresh && !confirm && <button type="button" className="cw-primary" disabled={busy} onClick={launch}>{copy.launch}</button>}
      <button type="button" className="cw-button" disabled={busy} onClick={check}>{copy.check}</button>
      {revocable && <>
        <button type="button" className="cw-danger" disabled={busy}
          aria-describedby={confirm ? "delegation-revoke-question" : undefined}
          onClick={() => { if (confirm) revoke(); setConfirm(!confirm); }}>
          {confirm ? copy.confirmRevoke : copy.revoke}
        </button>
        {confirm && <button type="button" className="cw-button" disabled={busy} onClick={() => setConfirm(false)}>{copy.cancel}</button>}
      </>}
      <button type="button" className="cw-button" disabled={busy} onClick={back}>{copy.back}</button>
    </div>
  </div>;
}
