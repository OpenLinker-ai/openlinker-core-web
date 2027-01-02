import { createContext, useContext, useState } from "react";
import type { Item, Term } from "@/lib/collaboration/contract";
import { useRead } from "@/components/collaboration/context";
import {
  Flow, FlowPage, allowedInFlow, canConfirm, canRetry, controlInput, currentStage, gateConfirmation, type FlowRow, type Stage,
} from "@/lib/collaboration/extensions/automation/flows";
import { Button, Check, Confirm, Json, Pager, Status, statusName, useAutomation, useExpired, usePage } from "./shared";
import { QuestionBody } from "./gates";
import { CreateFlow, Replan } from "./stage-editor";
import { DefinitionChanges } from "./definition-changes";
import { QuestionEditor } from "./flow-question";

function ConfirmStart({ flow, stage }: { flow: Flow; stage: Stage }) {
  const { copy, run, can } = useAutomation();
  const [checked, setChecked] = useState(false);
  const [sent, setSent] = useState(false);
  const expired = useExpired(stage.gate && "confirm_by" in stage.gate ? stage.gate.confirm_by : null);
  async function start() {
    if (!checked || sent || !can("gate.confirm") || !canConfirm(flow, stage)) return;
    if (await run(gateConfirmation(flow, stage))) setSent(true);
  }
  if (sent || !can("gate.confirm")) return null;
  if (expired) return <p role="status">{copy.expired}</p>;
  if (!canConfirm(flow, stage)) return null;
  return <div className="cw-stack">
    <Check label={copy.reviewed} value={checked} set={setChecked} />
    <div><Button primary disabled={!checked} onClick={start}>{copy.confirmStart}</Button></div>
  </div>;
}

function StageCard({ flow, stage, lead, item, retry }: {
  flow: Flow; stage: Stage; lead: Term; item: Item; retry: (() => void) | null;
}) {
  const { copy, can } = useAutomation();
  const gate = stage.gate && "options" in stage.gate ? stage.gate : null;
  const actual = gate?.options.find(o => o.label === gate.choice) ?? (stage.ordinal === 1 ? gate?.options[0] : null);
  const current = currentStage(flow).stage_id === stage.stage_id;
  const sameVersion = stage.current_version === stage.expected_current_version;
  const mayAsk = current && stage.ordinal > 1 && flow.status === "planning" && !flow.paused && sameVersion
    && can("flow.question") && allowedInFlow(flow, "flow.question");
  return <section className="cw-inset cw-stack">
    <div className="cw-row cw-between">
      <strong>{copy.stage} {stage.ordinal} · {copy.generation} {stage.generation}</strong>
      <span className="cw-badge">{statusName(copy, stage.status)}</span>
    </div>
    <div className="cw-grid">
      <div>{copy.workflow}<div className="cw-code">{stage.workflow_id}</div></div>
      <div>{copy.definition}<div className="cw-code">{stage.definition_id}</div></div>
    </div>
    <div className="cw-row">
      <span>{copy.originalVersion} · {copy.versionTag.replace("{number}", String(stage.version))}</span>
      <span>{stage.current_version ? copy.currentVersion + " · " + copy.versionTag.replace("{number}", String(stage.current_version)) : copy.versionMissing}</span>
      <span>{copy.attempts} · {stage.max_attempts}</span>
    </div>
    {!sameVersion && <DefinitionChanges stage={stage} />}
    {stage.run_id && <div>{copy.run} · <span className="cw-code">{stage.run_id}</span></div>}
    {!gate && stage.gate && <span>{statusName(copy, stage.gate.status)} · {copy.gateRound} {stage.gate.round}</span>}
    {gate && <>
      <div className="cw-row">
        <span>{statusName(copy, gate.status)}</span>
        {gate.choice && stage.ordinal > 1 && <strong><bdi>{gate.choice}</bdi></strong>}
      </div>
      <QuestionBody gate={gate} />
      {gate.options.map(o => <div key={o.label}>
        <strong>{stage.ordinal === 1 ? copy.firstInput : <><bdi>{o.label}</bdi>{o === actual && <> · {copy.confirmedInput}</>}</>}</strong>
        <Json value={o.input} />
      </div>)}
      {gate.note && <div><strong>{copy.note}</strong><p className="cw-plain" dir="auto">{gate.note}</p></div>}
    </>}
    {!gate && <div><strong>{copy.input}</strong><Json value={stage.input} /></div>}
    {stage.output && <details>
      <summary>{copy.stageOutput}</summary>
      <Json value={stage.output} />
    </details>}
    {current && gate?.status === "answered" && flow.status === "ready_for_executor" && !flow.paused &&
      <ConfirmStart key={gate.gate_id + ":" + gate.version} stage={stage} flow={flow} />}
    {mayAsk && <QuestionEditor flow={flow} stage={stage} item={item} lead={lead} />}
    {retry && <div><Button onClick={retry}>{copy.retryFrom.replace("{n}", String(stage.ordinal))}</Button></div>}
  </section>;
}

function FlowControls({ flow }: { flow: Flow }) {
  const { copy, can, run } = useAutomation();
  const enabled = (kind: string) => flow.blocked && allowedInFlow(flow, kind) && can(kind);
  const toggle = flow.paused ? "flow.resume" : "flow.pause";
  function control(kind: string) {
    if (enabled(kind)) return run({
      kind, target: { flow_id: flow.flow_id }, condition: "W" + flow.version, input: controlInput(flow),
    });
  }
  const waiting = ["stopping", "reconciling"].includes(flow.status);
  return <div className="cw-stack">
    {flow.paused && <p role="status" className="cw-muted">{copy.pauseImpact}</p>}
    <div className="cw-row">
      {!waiting && enabled(toggle) && <Button onClick={() => control(toggle)}>
        {flow.paused ? copy.resumeWorkflow : copy.pauseWorkflow}
      </Button>}
      {enabled("flow.cancel") && flow.status !== "stopping" &&
        <Confirm danger label={copy.cancelWorkflow} action={copy.confirmCancelFlow} onConfirm={() => control("flow.cancel")}>
          <p>{copy.cancelFlowImpact}</p>
        </Confirm>}
    </div>
  </div>;
}

function Stages({ item, lead, flow, latest }: { item: Item; lead: Term; flow: Flow; latest: boolean }) {
  const { copy, can } = useAutomation();
  const [start, setStart] = useState<Stage | null>(null);
  const retry = latest && can("flow.retry") && canRetry(flow);
  if (start && retry) return <Replan itemId={item.item_id} revision={item.revision}
    lead={lead} flow={flow} start={start} onClose={() => setStart(null)} />;
  return <div className="cw-stack">
    <div className="cw-row">
      <span>{copy.planRevision} · {flow.plan_revision}</span>
      <span className="cw-code">{copy.session} · {flow.session_id}</span>
    </div>
    <FlowControls flow={flow} />
    {flow.stages.map(stage => <StageCard key={stage.stage_id} flow={flow} stage={stage}
      item={item} lead={lead} retry={retry && stage.ordinal <= currentStage(flow).ordinal ? () => setStart(stage) : null} />)}
  </div>;
}

function audienceMatches(flow: Flow, item: Item, lead: Term) {
  if (flow.lead_term !== lead.term_id) return false;
  return flow.stages.every(({ gate }) => {
    if (!gate || !("executor_ref" in gate)) return true;
    if (gate.executor_ref !== lead.person_ref) return false;
    if (gate.ordinal === 1 || gate.status === "consumed") return true;
    return item.terms.some(term => !term.mine && term.term_id === gate.answer_term && term.person_ref === gate.answerer_ref);
  });
}

function Detail({ item, row, lead, path, refresh, latest }: {
  item: Item; row: FlowRow; lead: Term; path: string; refresh: () => void; latest: boolean;
}) {
  const { copy } = useAutomation();
  const detail = useRead(path + "/" + encodeURIComponent(row.flow_id), Flow);
  const flow = detail.data;
  if (!flow) return <Status query={detail} />;
  if (!audienceMatches(flow, item, lead) || Object.entries(row).some(([key, value]) => flow[key as keyof FlowRow] !== value)) {
    return <div role="alert" className="cw-alert cw-row">
      <span>{copy.unverified}</span>
      <Button onClick={() => { refresh(); detail.reload(); }}>{copy.refresh}</Button>
    </div>;
  }
  return <Stages key={flow.flow_id + ":" + flow.version} item={item} lead={lead} flow={flow} latest={latest} />;
}

export const FlowLocation = createContext<string | undefined>(undefined);

function FlowList({ item }: { item: Item }) {
  const { copy, can, available } = useAutomation();
  const [selected, setSelected] = useState<string | null>(useContext(FlowLocation) ?? null);
  const path = "/items/" + encodeURIComponent(item.item_id) + "/flows";
  const flows = usePage(path, FlowPage);
  const lead = item.terms.find(term => term.mine && term.slot === "L");
  const eligible = lead && item.state === "working" && item.allowed_actions.includes("work")
    && available("sessions") && available("flows");
  const rows = flows.data?.items;
  const create = eligible && can("flow.create") && rows && !rows.some(row => row.blocked) && !flows.previous;
  if (!rows) return <Status query={flows} />;
  if (rows.some(row => row.item_id !== item.item_id)) return <p role="alert">{copy.unverified}</p>;
  if (!rows.length && !create && !flows.previous) return null;
  return <section className="cw-panel cw-stack">
    <div className="cw-row cw-between">
      <h3>{copy.workflows}</h3>
      <Button onClick={() => { setSelected(null); flows.reload(); }}>{copy.refresh}</Button>
    </div>
    {lead && create && (selected === "new" ?
      <CreateFlow itemId={item.item_id} revision={item.revision} lead={lead} onClose={() => setSelected(null)} /> :
      <div><Button primary onClick={() => setSelected("new")}>{copy.bindWorkflow}</Button></div>)}
    {rows.map(row => {
      const open = selected === row.flow_id;
      const view = eligible && row.is_executor;
      return <div className="cw-stack cw-strip" key={row.flow_id}>
        <div className="cw-row cw-between">
          <div className="cw-row">
            <strong>{statusName(copy, row.status)}</strong>
            {row.paused && <span className="cw-badge">{copy.paused}</span>}
          </div>
          {view && <Button expanded={open} onClick={() => setSelected(open ? null : row.flow_id)}>
            {open ? copy.close : copy.viewStages}
          </Button>}
        </div>
        {row.blocked && <p role="status" className="cw-muted">{item.state === "canceled" ? copy.executionPending : copy.workflowBlocked}</p>}
        {view && row.status === "completed" && <p className="cw-muted">{copy.finishedManual}</p>}
        {view && lead && open && <Detail item={item} lead={lead} row={row} path={path} refresh={flows.reload}
          latest={!flows.previous && row === rows[0]} />}
      </div>;
    })}
    <Pager query={flows} />
  </section>;
}

export function AutomationItem({ item }: { item: Item }) {
  const { has } = useAutomation();
  if (!has("flows") || item.frozen || ["draft", "frozen"].includes(item.state)) return null;
  return <FlowList key={item.item_id} item={item} />;
}
