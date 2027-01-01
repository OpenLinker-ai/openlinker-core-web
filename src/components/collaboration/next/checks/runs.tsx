"use client";

import { useState } from "react";
import type { Locale } from "@/lib/i18n";
import { checkMessages } from "@/messages/collaboration-checks";
import { Proof, Run, Runs, type Group } from "./contract";
import { ProofSummary } from "./proof";
import { checksPath, Confirmation, Deadline, DuringRead, groupPath, Notice, Stamp, useAction, useNow, useRecord, type Panel } from "./shared";
import { money } from "./terms";

export function Usage({ locale, row }: { locale: Locale; row: Pick<Group, "used" | "reserved" | "remaining" | "limit"> }) {
  const t = checkMessages[locale];
  if (row.used + row.reserved + row.remaining !== row.limit) return <p role="alert" className="cw-alert">{t.usageUnavailable}</p>;
  return <div className="cw-row">
    <span>{t.used} <strong>{row.used}</strong></span>
    <span>{t.reserved} <strong>{row.reserved}</strong></span>
    <span>{t.remainingRuns} <strong>{row.remaining}</strong></span>
    <span>{t.runLimit} <strong>{row.limit}</strong></span>
  </div>;
}

export function RunProof({ panel, groupId, proofRef }: { panel: Panel; groupId: string; proofRef: string }) {
  const { locale } = panel;
  const t = checkMessages[locale];
  const read = useRecord(panel, groupPath(groupId) + "/proofs/" + encodeURIComponent(proofRef), Proof);
  const now = useNow();
  const proof = read.data?.proof_ref === proofRef ? read.data : null;
  if (!proof) return <Notice locale={locale} panel={panel} pending={read.pending}/>;
  return <DuringRead pending={read.pending}>
    <ProofSummary locale={locale} projection={proof.projection} frozen={!proof.applicable}/>
    {proof.applicable && Date.parse(proof.expires_at) > now ?
      <Deadline locale={locale} value={proof.expires_at} label={t.proofExpires}/> : <p role="status">{t.unusable}</p>}
    {proof.applicable && proof.observed_until && <Deadline locale={locale} value={proof.observed_until} label={t.observationExpires}/>}
  </DuringRead>;
}

const status = (row: Run, locale: Locale) => {
  const t = checkMessages[locale];
  return row.status === "unknown" ? t.unknownRun : row.status === "reserved" ? t.localReservation : t[row.status];
};

function RunStatus({ panel, row, groupId, currency }: { panel: Panel; row: Run; groupId: string; currency?: string }) {
  const { locale, client } = panel;
  const t = checkMessages[locale];
  const { blocked, perform, failed } = useAction(panel);
  const [requested, setRequested] = useState(false);
  const full = "limit" in row ? row : null;
  const canStop = row.can_stop && client.can("regression.stop") && !requested
    && ["reserved","dispatching","running","unknown"].includes(row.status);
  const stop = () => perform(async () => {
    if (!canStop) return;
    const result = await panel.run({ kind: "regression.stop", target: { group_id: groupId, run_ref: row.run_ref }, condition: row.E, input: {} });
    if (!result) return;
    if (result.run_ref !== row.run_ref || typeof result.stop_state !== "string") throw new Error("invalid_run");
    setRequested(true);
  });
  return <section className="cw-stack cw-inset">
    <div className="cw-row">
      <h3>{t.attempt} {row.seq}</h3>
      <span className="cw-badge">{status(row, locale)}</span>
    </div>
    <p className="cw-code">{row.run_ref}</p>
    {row.reason === "custody" && <p>{t.stopOnly}</p>}
    {full && <Usage locale={locale} row={full}/>}
    <dl>
      {full?.accepted_at && <><dt>{t.acceptedAt}</dt><dd><Stamp locale={locale} value={full.accepted_at}/></dd></>}
      {full?.started_at && <><dt>{t.startedAt}</dt><dd><Stamp locale={locale} value={full.started_at}/></dd></>}
      {full?.ended_at && <><dt>{t.endedAt}</dt><dd><Stamp locale={locale} value={full.ended_at}/></dd></>}
      {row.next_check_at && <><dt>{t.nextCheck}</dt><dd><Stamp locale={locale} value={row.next_check_at}/></dd></>}
      {full?.cost != null && <><dt>{t.cost}</dt><dd>{currency ? money(locale, full.cost, currency) : full.cost + " " + t.amountMinor}</dd></>}
    </dl>
    {row.reason === "source_pending" && <p className="cw-alert">{t.sourcePending}</p>}
    {requested && <p role="status">{t.stop_requested}</p>}
    {canStop && <Confirmation trigger={t.stop} confirm={t.stopConfirm} locale={locale} busy={blocked} onConfirm={() => void stop()}>
      <p>{t.stopHelp}</p>
    </Confirmation>}
    {failed && <p role="alert" className="cw-alert">{t.unknown}</p>}
    {full?.status === "verified" && (!full.applicable || !full.proof_ref) && <p>{t.unusable}</p>}
    {full?.status === "verified" && full.applicable && full.proof_ref &&
      <RunProof panel={panel} groupId={groupId} proofRef={full.proof_ref}/>}
  </section>;
}

export function RunDetail({ panel, groupId, runRef, currency }: { panel: Panel; groupId: string; runRef: string; currency?: string }) {
  const path = groupPath(groupId) + "/runs/" + encodeURIComponent(runRef);
  const read = useRecord(panel, path, Run);
  const { locale } = panel;
  const t = checkMessages[locale];
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h2>{t.runDetail}</h2>
      <button className="cw-button" type="button" onClick={panel.refresh} disabled={panel.busy}>{t.recheck}</button>
    </div>
    {read.data?.run_ref === runRef ? <DuringRead pending={read.pending}>
      <RunStatus key={runRef + "/" + read.data.E} panel={panel} row={read.data} groupId={groupId} currency={currency}/>
      {panel.target.run_ref === runRef && read.data.reason !== "custody" &&
        <a className="cw-link" href={checksPath({ group_id: groupId })}>{t.openChecks}</a>}
    </DuringRead> : <Notice panel={panel} locale={locale} pending={read.pending}/>}
  </section>;
}

export function RunHistory({ panel, group }: { panel: Panel; group: Group }) {
  const { locale } = panel;
  const t = checkMessages[locale];
  const read = useRecord(panel, groupPath(group.group_id) + "/runs", Runs, "directory");
  return <section className="cw-panel cw-stack">
    <h3>{t.runHistory}</h3>
    {read.data ? <DuringRead pending={read.pending}>
      {read.data.items.length ? <ol>{read.data.items.map(row => <li className="cw-row cw-strip" key={row.run_ref}>
        <a className="cw-link" href={checksPath({ group_id: group.group_id, run_ref: row.run_ref })}>{t.attempt} {row.seq}</a>
        <span>{status(row, locale)}</span>
        {"accepted_at" in row && row.accepted_at && <Stamp locale={locale} value={row.accepted_at}/>}
      </li>)}</ol> : <p className="cw-muted">{t.noRuns}</p>}
    </DuringRead> : <Notice panel={panel} locale={locale} pending={read.pending}/>}
  </section>;
}
