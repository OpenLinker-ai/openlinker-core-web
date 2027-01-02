import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { argumentText, WorkError } from "@/lib/collaboration/wire";
import { Uuid, isoBefore } from "@/lib/collaboration/extensions/automation/shared";
import { answerBody, type Decision, type DecisionReceipt, type Interaction } from "@/lib/collaboration/extensions/automation/interactions";
import { PolicyPanel } from "./interaction-policy";
import {
  Button, Check, Field, Json, Status, Time, statusName, usePrivateAutomation, useCoreRead, useCoreWrite, useExpired,
} from "./shared";

export function History({ runId }: { runId: string }) {
  const { copy } = usePrivateAutomation();
  const query = useCoreRead("history:" + runId, (api, signal) => api.history(runId, signal));
  return <section className="cw-inset cw-stack" aria-label={copy.runHistory}>
    <div className="cw-row cw-between">
      <span className="cw-code">{copy.run} {runId}</span>
      <Button onClick={query.reload}>{copy.refresh}</Button>
    </div>
    <Status query={query} />
    {query.data && !query.data.items.length && <p className="cw-muted">{copy.noHistory}</p>}
    {query.data?.items.map(row => <div className="cw-strip cw-stack" key={row.id}>
      <div className="cw-row cw-between"><strong>{copy[row.kind]}</strong><span>{statusName(copy, row.status)}</span></div>
      <div className="cw-code">{row.id}</div>
      <span>{copy.deadline} <Time value={row.deadline} /></span>
    </div>)}
  </section>;
}

function RunLookup() {
  const { copy } = usePrivateAutomation();
  const [id, setId] = useState("");
  const [selected, setSelected] = useState("");
  const valid = Uuid.safeParse(id.trim()).success;
  return <div className="cw-stack">
    <Field label={copy.runId} value={id} set={value => { setId(value); setSelected(""); }} />
    <div><Button disabled={!valid} onClick={() => setSelected(id.trim())}>{copy.checkRun}</Button></div>
    {selected && <History runId={selected} />}
  </div>;
}

function canAnswer(row: Interaction, text: string) {
  try {
    answerBody(row, "answer", text);
    return true;
  } catch {
    return false;
  }
}

function DecisionPanel({ row, refreshing, submitted }: { row: Interaction; refreshing: boolean; submitted?: () => void }) {
  const { copy } = usePrivateAutomation();
  const { submit, state } = useCoreWrite();
  const [answer, setAnswer] = useState("");
  const [checked, setChecked] = useState(false);
  const [history, setHistory] = useState(false);
  const expired = useExpired(row.deadline);
  const valid = row.kind === "approval" ? checked : canAnswer(row, answer);
  async function decide(decision: Decision) {
    if (refreshing || !isoBefore(row.deadline) || (decision !== "deny" && !valid)) return;
    await submit((api, signal) => api.answer(row, decision, answer, signal));
    submitted?.();
  }
  if (state === "done" || state === "unknown" || expired) return <div className="cw-stack">
    <p role={state === "done" ? "status" : "alert"}>
      {state === "done" ? copy.responseSaved : state === "unknown" ? copy.unknownWrite : copy.newRequest}
    </p>
    <div><Button expanded={history} onClick={() => setHistory(!history)}>{copy.runHistory}</Button></div>
    {history && <History runId={row.run_id} />}
  </div>;
  return <div className="cw-stack">
    <div className="cw-row cw-between"><strong>{copy[row.kind]} · {row.tool}</strong>
      <span>{copy.deadline} <Time value={row.deadline} /></span></div>
    <div className="cw-grid">
      <div>{copy.agent}<div className="cw-code">{row.agent_id}</div></div>
      <div>{copy.environment}<div>{copy[row.environment]}</div></div>
      {row.kind === "approval" && row.target_agent_id &&
        <div>{copy.targetAgent}<div className="cw-code">{row.target_agent_id}</div></div>}
      {row.kind === "approval" && row.credential_owner &&
        <div>{copy.credentialOwner}<div className="cw-code">{row.credential_owner}</div></div>}
      <div>{copy.run}<div className="cw-code">{row.run_id}</div></div>
      <div>{copy.attempt}<div className="cw-code">{row.attempt_id}</div></div>
      {row.node_id && <div>{copy.executionNode}<div className="cw-code">{row.node_id}</div></div>}
      <div>{copy.policyVersion} {row.policy_version}</div>
    </div>
    {row.prompt && <p dir="auto" className="cw-plain">{row.prompt}</p>}
    {row.kind === "approval" && <>
      <strong>{copy.actualArguments}</strong>
      {argumentText(row) ? <pre dir="ltr" className="cw-inset cw-code cw-plain">{argumentText(row)}</pre> : <Json value={row.arguments}/>}
      <details><summary>{copy.parameterBinding}</summary><div className="cw-code">{row.args_binding}</div></details>
    </>}
    {row.kind === "approval" ?
      <Check label={copy.checkedArguments} value={checked} set={setChecked} /> :
      <Field multiline required label={copy.yourAnswer} value={answer} set={setAnswer}
        invalid={answer && !valid ? copy.invalidText : undefined} />}
    <div className="cw-row">
      <Button primary disabled={!valid || refreshing || state !== "ready"}
        onClick={() => decide(row.kind === "approval" ? "approve" : "answer")}>
        {row.kind === "approval" ? copy.approveOnce : copy.sendAnswer}
      </Button>
      <Button danger disabled={refreshing || state !== "ready"} onClick={() => decide("deny")}>{copy.deny}</Button>
      {state === "sending" && <span role="status">{copy.responseSending}</span>}
    </div>
  </div>;
}

function Review({ listed }: { listed: Interaction }) {
  const { copy } = usePrivateAutomation();
  const detail = useCoreRead("request:" + listed.id, (api, signal) => api.request(listed.id, signal));
  if (!detail.data) return <Status query={detail} />;
  if (JSON.stringify(detail.data) !== JSON.stringify(listed)) return <p role="alert">{copy.newRequest}</p>;
  return <DecisionPanel row={detail.data} refreshing={detail.refreshing} />;
}

function PendingList() {
  const { copy } = usePrivateAutomation();
  const [selected, setSelected] = useState<Interaction | null>(null);
  const query = useCoreRead(selected ? null : "pending", (api, signal) => api.pending(signal));
  if (selected) return <div className="cw-stack">
    <div><Button onClick={() => setSelected(null)}>{copy.back}</Button></div>
    <Review listed={selected} />
  </div>;
  return <div className="cw-stack">
    <div><Button onClick={query.reload}>{copy.refresh}</Button></div>
    <Status query={query} />
    {query.data && !query.data.items.length && <p className="cw-muted">{copy.noRequests}</p>}
    {query.data?.items.map(row => <div key={row.id} className="cw-strip cw-row cw-between">
      <div className="cw-grow">
        <strong>{row.tool}</strong> · {copy[row.environment]}
        <div className="cw-code">{copy.agent} {row.agent_id}</div>
        <div>{copy.deadline} <Time value={row.deadline} /></div>
      </div>
      <Button onClick={() => setSelected(row)}>{row.kind === "approval" ? copy.reviewApproval : copy.reviewQuestion}</Button>
    </div>)}
  </div>;
}

function Receipt({ row }: { row: DecisionReceipt }) {
  const { copy } = usePrivateAutomation();
  const decision = {
    approve: copy.receiptApproved, deny: copy.receiptDenied, responded: copy.receiptResponded,
    expired: copy.receiptExpired, canceled: copy.receiptCanceled,
  }[row.decision];
  const acknowledgement = { pending: copy.ackPending, delivered: copy.ackDelivered, unknown: copy.ackUnknown }[row.ack_state];
  const execution = { unknown: copy.executionUnknown, started: copy.executionStarted, not_applicable: copy.executionNA }[row.execution_state];
  return <article className="cw-strip cw-stack">
    <div className="cw-row cw-between"><strong>{copy[row.kind]} · {decision}</strong>
      <span className="cw-code">{row.request_ref}</span>
    </div>
    <div className="cw-row"><span>{acknowledgement}</span><span>{execution}</span></div>
    <div className="cw-row cw-muted">
      <span>{copy.decisionTime} <Time value={row.decided_at}/></span>
      <span>{copy.checkedTime} <Time value={row.checked_at}/></span>
    </div>
  </article>;
}

function ExactRequest({ id, receiptOnly, back }: { id: string; receiptOnly: boolean; back: () => void }) {
  const { copy } = usePrivateAutomation();
  const [submitted, setSubmitted] = useState(false);
  const check = receiptOnly || submitted;
  const pending = useCoreRead(check ? null : "pending:" + id, (api, signal) => api.request(id, signal));
  const expired = useExpired(pending.data?.deadline ?? null);
  const closed = check || pending.state === "unavailable" || Boolean(pending.data && expired);
  const receipt = useCoreRead(closed ? "receipt:" + id : null, async (api, signal) => {
    try {
      return { receipt: await api.decisionReceipt(id, signal) };
    } catch (error) {
      if (error instanceof WorkError && error.status === 403) throw new WorkError("unavailable");
      throw error;
    }
  });
  const query = closed ? receipt : pending;
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => { title.current?.focus(); }, [id, check]);
  const row = !closed && pending.data;
  return <section className="cw-stack">
    <div className="cw-row cw-between">
      <Button onClick={back}>{copy.back}</Button>
      <Button onClick={query.reload}>{copy.refresh}</Button>
    </div>
    <h3 tabIndex={-1} ref={title}>{copy.requestCode} <span className="cw-code">{id}</span></h3>
    {row ? <DecisionPanel key={JSON.stringify([row, argumentText(row)])} row={row} refreshing={query.refreshing} submitted={() => setSubmitted(true)}/>
      : receipt.data?.receipt ? <Receipt row={receipt.data.receipt}/>
      : query.state === "loading" ? <p role="status">{copy.loading}</p>
      : <p role="alert" className="cw-alert">{receipt.data?.receipt === null ? copy.receiptMissing : copy.receiptUnverified}</p>}
  </section>;
}

function RequestPages({ records, requestRef }: { records: boolean; requestRef?: string }) {
  const { copy } = usePrivateAutomation();
  const [selection, setSelection] = useState(requestRef);
  const [cursors, setCursors] = useState<string[]>([]);
  const [returnTo, setReturnTo] = useState<string>();
  const list = useRef<HTMLDivElement>(null);
  const cursor = cursors.at(-1);
  const pending = useCoreRead(records || selection ? null : "pending-page:" + (cursor ?? ""), (api, signal) => api.pendingPage(cursor, signal));
  const history = useCoreRead(!records || selection ? null : "receipts:" + (cursor ?? ""), (api, signal) => api.personalReceipts(cursor, signal));
  const view = records ? history : pending;
  const next = view.data?.next;
  useEffect(() => {
    if (!returnTo || selection || view.state === "loading") return;
    const container = list.current;
    const trigger = container?.querySelector<HTMLButtonElement>('[data-request="' + returnTo + '"] button');
    (trigger ?? container)?.focus();
  }, [returnTo, selection, view.state]);
  if (selection) return <ExactRequest key={selection} id={selection} receiptOnly={records}
    back={() => { setReturnTo(selection); setSelection(undefined); }}/>;
  return <div className="cw-stack" ref={list} tabIndex={-1}>
    <div><Button onClick={view.reload}>{copy.refresh}</Button></div>
    <Status query={view}/>
    {view.data && !view.data.items.length && !next && <p className="cw-muted">{records ? copy.noPersonalReceipts : copy.noRequests}</p>}
    {pending.data?.items.map(row => <div className="cw-strip cw-row cw-between" key={row.id} data-request={row.id}>
      <div className="cw-grow">
        <strong>{copy[row.kind]}</strong>
        <div className="cw-code">{row.id}</div>
        <span>{copy.deadline} <Time value={row.deadline}/></span>
      </div>
      <Button onClick={() => setSelection(row.id)}>{row.kind === "approval" ? copy.reviewApproval : copy.reviewQuestion}</Button>
    </div>)}
    {history.data?.items.map(row => <div key={row.request_ref} data-request={row.request_ref}>
      <Receipt row={row}/>
      <Button onClick={() => setSelection(row.request_ref)}>{copy.receiptLookup}</Button>
    </div>)}
    <div className="cw-row">
      {cursors.length > 0 && <Button onClick={() => setCursors(cursors.slice(0, -1))}>{copy.previous}</Button>}
      {next && !cursors.includes(next) && <Button onClick={() => setCursors([...cursors, next])}>{copy.next}</Button>}
    </div>
  </div>;
}

export function InteractionPanel({ standalone = false, requestRef }: { standalone?: boolean; requestRef?: string } = {}) {
  const { copy, features } = usePrivateAutomation();
  const enabled = !standalone || features.extensions.includes("interactions");
  const [tab, setTab] = useState<"pending" | "policies" | "history" | "records" | "closed">(enabled ? "pending" : requestRef ? "records" : "closed");
  return <div className="cw-stack">
    <div className="cw-tabs">
      {enabled && <button type="button" aria-current={tab === "pending" || undefined} onClick={() => setTab("pending")}>{copy.pending}</button>}
      {standalone && <button type="button" aria-current={tab === "records" || undefined} onClick={() => setTab("records")}>{copy.personalReceipts}</button>}
      {enabled && <button type="button" aria-current={tab === "history" || undefined} onClick={() => setTab("history")}>{copy.lookupRun}</button>}
      {enabled && <button type="button" aria-current={tab === "policies" || undefined}
        onClick={() => setTab("policies")}>{copy.policies}</button>}
    </div>
    {tab === "history" ? <RunLookup /> : tab === "policies" ? <PolicyPanel />
      : tab === "closed" ? <p className="cw-muted">{copy.receiptOnly}</p>
      : standalone ? <RequestPages key={tab} records={tab === "records"} requestRef={tab === "pending" || !enabled ? requestRef : undefined}/>
      : <><Link className="cw-link" prefetch={false} href="/my/agent-requests">{copy.openRequests}</Link><PendingList/></>}
  </div>;
}
