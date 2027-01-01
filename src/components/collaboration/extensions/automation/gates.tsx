import { useId, useState } from "react";
import { useRead } from "@/components/collaboration/context";
import { Gate, Gates, gateAnswer } from "@/lib/collaboration/extensions/automation/flows";
import { clean, isoBefore } from "@/lib/collaboration/extensions/automation/shared";
import { Button, Confirm, Field, Json, Pager, Status, Time, useAutomation, useExpired, usePage } from "./shared";

export function Visibility({ executor, answerer }: { executor: string; answerer?: string | null }) {
  const { copy } = useAutomation();
  return <div className="cw-inset cw-stack">
    <div>{copy.workflowOwner} · <bdi className="cw-code">{executor}</bdi></div>
    <div>{copy.agent_owner} · <bdi className="cw-code">{executor}</bdi></div>
    <div>{copy.visibleTo} · <bdi>{executor}</bdi>{answerer && <> · <bdi>{answerer}</bdi></>}</div>
    <div>{copy.privateWorkflow} · {copy.retention}</div>
    {answerer && <div>{copy.noteScope}</div>}
  </div>;
}

export function QuestionBody({ gate }: { gate: Gate }) {
  const { copy } = useAutomation();
  return <>
    <div className="cw-row cw-between">
      <strong>{copy.stage} {gate.ordinal} · {copy.gateRound} {gate.round}</strong>
      {gate.answer_by && gate.status === "pending" && <span>{copy.answerBy} <Time value={gate.answer_by} /></span>}
      {gate.confirm_by && gate.status === "answered" && <span>{copy.confirmBy} <Time value={gate.confirm_by} /></span>}
    </div>
    {gate.material_until && <span>{copy.materialExpires} <Time value={gate.material_until} /></span>}
    <span>{copy.planRevision} · {gate.plan_revision}</span>
    {gate.question && <p className="cw-plain" dir="auto">{gate.question}</p>}
    {gate.evidence && <div><strong>{copy.evidence}</strong><p className="cw-plain" dir="auto">{gate.evidence}</p></div>}
    <Visibility executor={gate.executor_ref} answerer={gate.answerer_ref} />
  </>;
}

function Answer({ gate }: { gate: Gate }) {
  const { copy, can, run } = useAutomation();
  const [choice, setChoice] = useState("");
  const [note, setNote] = useState("");
  const [sent, setSent] = useState(false);
  const id = useId();
  const expired = useExpired(gate.answer_by);
  const valid = !note.trim() || Boolean(clean(note, 1000));
  async function decide(outcome: "select" | "supplement" | "reject") {
    if (!can("gate.answer") || sent || !valid || !isoBefore(gate.answer_by)) return;
    if (await run(gateAnswer(gate, outcome, choice, note))) setSent(true);
  }
  if (sent) return <p role="status">{copy.answered}</p>;
  if (expired || !can("gate.answer")) return <p role="alert">{copy.newRequest}</p>;
  return <div className="cw-stack">
    <QuestionBody gate={gate} />
    <div>{copy.workflow} · <span className="cw-code">{gate.workflow_id}</span> · {copy.versionTag.replace("{number}", String(gate.expected_current_version))}</div>
    <div>{copy.definition} · <span className="cw-code">{gate.definition_id}</span></div>
    <div>{copy.attempts} · {gate.max_attempts}</div>
    <fieldset className="cw-stack">
      <legend>{copy.actualInput}</legend>
      {gate.options.map(option => <div key={option.label}>
        <label className="cw-check">
          <input type="radio" name={id} checked={choice === option.label} value={option.label}
            onChange={() => setChoice(option.label)} />
          <bdi>{option.label}</bdi>
        </label>
        <Json value={option.input} />
      </div>)}
    </fieldset>
    <Field multiline label={copy.note} value={note} set={setNote} invalid={valid ? undefined : copy.invalidText} />
    <div className="cw-row">
      <Button primary disabled={!choice || !valid} onClick={() => decide("select")}>{copy.sendChoice}</Button>
      <Button disabled={!valid} onClick={() => decide("supplement")}>{copy.moreEvidence}</Button>
      <Confirm danger label={copy.rejectPath} action={copy.rejectConfirm} disabled={!valid} onConfirm={() => decide("reject")}>
        <p>{copy.rejectImpact}</p>
      </Confirm>
    </div>
  </div>;
}

function ReviewGate({ row }: { row: Gate }) {
  const { copy } = useAutomation();
  const detail = useRead("/gates/" + encodeURIComponent(row.gate_id), Gate);
  if (!detail.data) return <Status query={detail} />;
  if (JSON.stringify(detail.data) !== JSON.stringify(row)) return <p role="alert">{copy.newRequest}</p>;
  return <Answer key={row.gate_id + row.version} gate={detail.data} />;
}

function LinkedGate({ id }: { id: string }) {
  const { copy } = useAutomation();
  const detail = useRead("/gates/" + encodeURIComponent(id), Gate);
  if (!detail.data) return <Status query={detail}/>;
  if (detail.data.gate_id !== id || detail.data.status !== "pending") return <p role="alert">{copy.newRequest}</p>;
  return <Answer key={JSON.stringify(detail.data)} gate={detail.data}/>;
}

export function GatePanel({ initialId }: { initialId?: string } = {}) {
  const { copy, can } = useAutomation();
  const [linked, setLinked] = useState(initialId);
  const [selected, setSelected] = useState<Gate | null>(null);
  const query = usePage(selected || linked ? null : "/gates?view=mine", Gates);
  if (linked) return <div className="cw-stack">
    <div><Button onClick={() => setLinked(undefined)}>{copy.back}</Button></div>
    <LinkedGate id={linked}/>
  </div>;
  if (selected) return <div className="cw-stack">
    <div><Button onClick={() => setSelected(null)}>{copy.back}</Button></div>
    <ReviewGate row={selected} />
  </div>;
  return <div className="cw-stack">
    <div><Button onClick={query.reload}>{copy.refresh}</Button></div>
    <Status query={query} empty={copy.noGates} />
    {query.data?.items.map(row => <div key={row.gate_id} className="cw-strip cw-row cw-between">
      <div className="cw-grow">
        <strong>{copy.stage} {row.ordinal} · {copy.gateRound} {row.round}</strong>
        <div>{copy.executor} · <bdi>{row.executor_ref}</bdi></div>
        {row.answer_by && <div>{copy.answerBy} <Time value={row.answer_by} /></div>}
      </div>
      {can("gate.answer") && <Button onClick={() => setSelected(row)}>{copy.reviewQuestion}</Button>}
    </div>)}
    <Pager query={query} />
  </div>;
}
