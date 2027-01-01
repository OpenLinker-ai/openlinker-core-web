"use client";

import { useRef, useState } from "react";
import { z } from "zod";
import { ID, Natural, Positive } from "@/lib/collaboration/contract";
import { sameValue } from "@/lib/collaboration/extensions/parts";
import { checkMessages } from "@/messages/collaboration-checks";
import { Manifest, type Group, type Target } from "./contract";
import { Arrangement, Completion, Schedule, WindowSummary, windowValid, type Plan } from "./planning";
import { Usage } from "./runs";
import { Utc } from "./schedule";
import { Deadline, FocusTitle, Stamp, useAction, useNow, type Panel } from "./shared";
import { CostDetails } from "./terms";
import { allows } from "./tracking";

const Result = z.object({
  preview_ref: ID, expires_at: Utc,
  display: z.object({
    manifest: Manifest, expected_seq: Positive, coordination: Arrangement, completion_range: Completion,
    used: Natural.max(3), reserved: Natural.max(3), remaining: Natural.max(3),
    common_start: Utc, common_end: Utc, latest_submit_at: Utc,
    limit: z.literal(3).optional(), attempt_limit: z.literal(3).optional(), proof_seconds: z.literal(86400).optional(),
    allow_extra_commits: z.literal(true).optional(),
  }),
});
type Result = z.infer<typeof Result>;
const Reserved = z.object({ run_ref: ID, seq: Positive });
export type Reservation = z.infer<typeof Reserved>;
type Ready = Group & Required<Pick<Group, "manifest_ref" | "manifest" | "authors" | "expected_seq" | "planning_ref" | "completion_range" | "expires_at">>;
type Props = { panel: Panel; group: Group; targets: Target[]; reserved: (result: Reservation) => void };

function canPlan(panel: Panel, group: Group, targets: Target[], now: number): group is Ready {
  return Boolean(group.required && group.bound && group.prior_cleared && group.expected_seq && !group.proof_ref
    && group.reason === "ready" && group.used + group.remaining === group.limit && group.reserved === 0 && group.remaining > 0
    && group.manifest_ref && group.manifest && group.planning_ref && group.authors !== undefined && group.completion_range
    && group.expires_at && Date.parse(group.expires_at) > now && panel.client.can("regression.start")
    && allows(panel, group, "regression.preview") && targets.length > 0 && targets.every(target =>
      target.freshness === "current" && target.state === "merged" && target.checks === "passed"
      && target.observation_ref && target.merge_commit && target.observed_at && target.merged_at));
}

function ActualManifest({ panel, receipt }: { panel: Panel; receipt: Result }) {
  const { locale } = panel;
  const t = checkMessages[locale];
  const { display } = receipt;
  const { manifest, completion_range: range } = display;
  const disclosure = manifest.disclosure;
  return <>
    <FocusTitle>{t.attempt} {display.expected_seq}</FocusTitle>
    <Usage locale={locale} row={{ ...display, limit: 3 }}/>
    <h4>{t.checkouts}</h4>
    <ol>{manifest.checkouts.map((row, i) => <li key={i} className="cw-stack cw-strip">
      <strong>{row.alias} · {row.branch}</strong>
      <span className="cw-code">{row.commit}</span>
      <p>{row.extra_commits ? t.extra : t.exact}</p>
    </li>)}</ol>
    <p>{t.provider} · {manifest.provider}</p>
    <CostDetails locale={locale} row={manifest}/>
    <p>{t.disclosures} · {typeof disclosure === "string" ? disclosure : [disclosure.label, ...disclosure.fields].join(" · ")}</p>
    <p>{t.authors} · {display.coordination.source_count}</p>
    <p>{t.expected} · <Stamp locale={locale} value={range[0]}/>{" – "}<Stamp locale={locale} value={range[1]}/></p>
    <WindowSummary locale={locale} start={display.common_start} end={display.common_end}/>
    <p>{t.scheduleOnly}</p>
    <p>{t.budgetHelp}</p>
    <p>{t.regressionHelp}</p>
    <Deadline locale={locale} value={receipt.expires_at}/>
  </>;
}

function ExecutionConfirm({ panel, group, targets, plan, reserved }: Props & { group: Ready; plan: Plan | null }) {
  const { locale, client } = panel;
  const t = checkMessages[locale];
  const { busy, blocked, failed, perform } = useAction(panel);
  const now = useNow();
  const [preview, setPreview] = useState<Result | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const target = { group_id: group.group_id };
  const condition = group.X;
  const binding = { manifest_ref: group.manifest_ref, expected_seq: group.expected_seq };
  const valid = (receipt: Result, at: number) => Date.parse(receipt.expires_at) > at &&
    windowValid(receipt.display.common_start, receipt.display.common_end, at)
    && windowValid(receipt.display.common_start, receipt.display.latest_submit_at, at);
  const prepare = () => perform(async () => {
    if (!plan || !canPlan(panel, group, targets, Date.now())) return;
    setPreview(null);
    setAccepted(false);
    const result = await panel.run({ kind: "regression.preview", target, condition, input: { ...binding, coordination: plan } });
    if (!result || client.signal.aborted) return;
    const response = Result.parse(result);
    const { display } = response;
    if (!valid(response, Date.now()) || display.expected_seq !== group.expected_seq || !sameValue(display.manifest, group.manifest)
      || !sameValue(display.coordination, plan) || display.used !== group.used || display.remaining !== group.remaining
      || display.reserved !== group.reserved) throw new Error("preview_changed");
    setPreview(response);
  });
  const submit = () => perform(async () => {
    if (!preview || !plan || !accepted || !valid(preview, Date.now()) || !canPlan(panel, group, targets, Date.now())) return;
    setAccepted(false);
    setPreview(null);
    setUncertain(true);
    const result = await panel.run({ kind: "regression.start", target, condition, input: { ...binding, preview_ref: preview.preview_ref } });
    if (!result || client.signal.aborted) return;
    const row = Reserved.parse(result);
    if (row.seq !== group.expected_seq) throw new Error("wrong_run");
    reserved(row);
  });
  const back = () => {
    setPreview(null);
    setAccepted(false);
    trigger.current?.focus();
  };
  if (uncertain) return <p role="status">{t.postConfirm}</p>;
  const current = preview && valid(preview, now);
  return <div className="cw-stack">
    <div><button ref={trigger} type="button" className="cw-button" onClick={() => void prepare()}
      disabled={!plan || blocked} aria-expanded={Boolean(current)}>{t.regressionPreview}</button></div>
    {(failed || (preview && !current)) && <p role="alert" className="cw-alert">{t.invalidPreview}</p>}
    {preview && current && <section className="cw-stack cw-inset" onKeyDown={event => {
      if (event.key === "Escape" && !busy) { event.preventDefault(); back(); }
    }}>
      <ActualManifest panel={panel} receipt={preview}/>
      <label className="cw-check">
        <input type="checkbox" disabled={busy} checked={accepted} onChange={event => setAccepted(event.target.checked)}/>
        {t.regressionAck}
      </label>
      <div className="cw-row">
        <button type="button" className="cw-button" disabled={busy} onClick={back}>{t.back}</button>
        <button type="button" className="cw-primary" disabled={!accepted || blocked} onClick={() => void submit()}>{t.regressionStart}</button>
      </div>
    </section>}
  </div>;
}

export function Execution({ panel, group, targets, reserved }: Props) {
  const now = useNow();
  if (!canPlan(panel, group, targets, now)) return null;
  const scope = group.planning_scope_ref ?? group.planning_ref;
  const key = JSON.stringify([group.group_id, group.X, group.expected_seq, scope, group.authors, group.manifest_ref,
    group.manifest, group.used, group.reserved, targets.map(row => [row.target_ref, row.observation_ref])]);
  return <section className="cw-panel cw-stack">
    <h3>{checkMessages[panel.locale].regressionPreview} · {group.expected_seq}</h3>
    <Schedule key={key} locale={panel.locale} completion={group.completion_range} hardUntil={group.hard_until ?? null}
      execution={{ ref: group.planning_ref, authors: group.authors }}>
      {plan => <ExecutionConfirm key={JSON.stringify(plan && { ...plan, planning_ref: scope })}
        panel={panel} group={group} targets={targets} plan={plan} reserved={reserved}/>}
    </Schedule>
  </section>;
}
