import { useEffect, useEffectEvent, useState } from "react";
import { useRead } from "@/components/collaboration/context";
import type { Term } from "@/lib/collaboration/contract";
import type { NamedAgent, Workflow } from "@/lib/collaboration/extensions/automation/core";
import { Session, Sessions } from "@/lib/collaboration/extensions/automation/sessions";
import { StageInput, canRetry, controlInput, type Flow, type Stage } from "@/lib/collaboration/extensions/automation/flows";
import { parseInput } from "@/lib/collaboration/extensions/automation/shared";
import { Button, Field, Pager, Status, useAutomation, useCoreRead, usePage } from "./shared";
import { Visibility } from "./gates";
import { DefinitionChanges } from "./definition-changes";

type Draft = { key: number; id: string; workflow: Workflow | null; verified: boolean; text: string; attempts: number };
function blank(key: number): Draft {
  return { key, id: "", workflow: null, verified: false, text: "{}", attempts: 1 };
}
function reviewedDefinition(prior: Stage | undefined, workflow: Workflow) {
  if (!prior || prior.workflow_id !== workflow.id) return true;
  if (prior.current_version !== workflow.version) return false;
  const current = prior.version === workflow.version ? prior.definition_id : prior.definition_changes?.current_definition_id;
  return current === workflow.version_id;
}
function stageInput(row: Draft, prior?: Stage) {
  if (!row.verified || !row.workflow || row.workflow.id !== row.id || !reviewedDefinition(prior, row.workflow)) return null;
  const parsed = StageInput.safeParse({
    workflow_id: row.id, definition_id: row.workflow.version_id, version: row.workflow.version,
    expected_current_version: row.workflow.version, input: parseInput(row.text), max_attempts: row.attempts,
  });
  return parsed.data ?? null;
}
function StageField({ row, n, choices, update, remove, prior }: {
  row: Draft; n: number; choices: NamedAgent[]; update: (patch: Partial<Draft>) => void; remove?: () => void;
  prior?: Stage;
}) {
  const { copy, refresh } = useAutomation();
  const query = useCoreRead(row.id ? "workflow:" + row.id : null, (api, signal) => api.workflow(row.id, signal));
  const unreviewed = query.data && !reviewedDefinition(prior, query.data);
  const changed = Boolean(row.workflow && query.data && (row.workflow.version !== query.data.version ||
    row.workflow.version_id !== query.data.version_id));
  const verified = Boolean(query.data && !query.refreshing && !changed);
  const resolve = useEffectEvent((current: Workflow | null, valid: boolean) => {
    const workflow = row.workflow ?? current;
    if (workflow !== row.workflow || row.verified !== valid) update({ workflow, verified: valid });
  });
  useEffect(() => { resolve(query.data, verified); }, [query.data, verified]);
  const list = row.workflow && !choices.some(w => w.id === row.workflow?.id) ? [row.workflow, ...choices] : choices;
  return <fieldset className="cw-stack">
    <legend>{copy.stage} {n}</legend>
    {prior && prior.current_version !== prior.version && <DefinitionChanges stage={prior} />}
    <div className="cw-grid">
      <label className="cw-field">{copy.workflow} {n}
        <select value={row.id} required onChange={e => update({ id: e.target.value, workflow: null, verified: false })}>
          <option value="">{copy.choose}</option>
          {list.map(w => <option value={w.id} key={w.id}>{w.name} · {w.id}</option>)}
        </select>
      </label>
      <label className="cw-field">{copy.attempts} {n}
        <select value={row.attempts} onChange={e => update({ attempts: Number(e.target.value) })}>
          {Array.from({ length: 10 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
        </select>
      </label>
    </div>
    {row.id && <Status query={query} />}
    {unreviewed && <div className="cw-row" role="status">
      <span>{copy.versionRefresh}</span>
      <Button onClick={() => refresh()}>{copy.refresh}</Button>
    </div>}
    {changed && row.workflow && <div className="cw-stack">
      <p className="cw-mark" role="status">{copy.versionChanged}</p>
      <div className="cw-row">
        <strong>{copy.originalVersion} · {copy.versionTag.replace("{number}", String(row.workflow.version))}</strong>
        <span className="cw-code">{copy.definition} · {row.workflow.version_id}</span>
      </div>
    </div>}
    {query.data && <div className="cw-row">
      <strong>{query.data.name} · {copy.versionTag.replace("{number}", String(query.data.version))}</strong>
      <span className="cw-code">{copy.definition} · {query.data.version_id}</span>
      {changed && !unreviewed && <Button disabled={query.refreshing} onClick={() => update({ workflow: query.data, verified: true })}>
        {copy.useDefinition}
      </Button>}
    </div>}
    <Field multiline required label={copy.input + " " + n + " · JSON"} value={row.text}
      set={text => update({ text })} invalid={parseInput(row.text) ? undefined : copy.badInput} />
    {remove && <div><Button label={copy.removeStage + " " + n} onClick={remove}>{copy.removeStage}</Button></div>}
  </fieldset>;
}

type Selection = { itemId: string; revision: string; lead: Term; onClose: () => void };
type Retry = { flow: Flow; start: Stage };

function WorkflowEditor({ lead, itemId, revision, onClose, sessionId, retry }: Selection & { sessionId: string; retry?: Retry }) {
  const { copy, run, can } = useAutomation();
  const [page, setPage] = useState(1);
  const [rows, setRows] = useState(() =>
    Array.from({ length: retry ? retry.flow.stages.length - retry.start.ordinal + 1 : 1 }, (_, i) => blank(i)));
  const [counter, setCounter] = useState(rows.length);
  const workflows = useCoreRead("workflows:" + page, (api, signal) => api.workflows(page, signal));
  const previous = (index: number) => retry?.flow.stages[retry.start.ordinal - 1 + index];
  const stages = rows.map((row, index) => stageInput(row, previous(index)));
  const ready = sessionId && workflows.data && !workflows.refreshing && stages.every(Boolean);
  async function save() {
    if (!ready) return;
    if (retry) {
      if (!can("flow.retry") || !canRetry(retry.flow) || retry.flow.lead_term !== lead.term_id) return;
      if (await run({
        kind: "flow.retry", target: { flow_id: retry.flow.flow_id }, condition: "W" + retry.flow.version,
        input: { ...controlInput(retry.flow, retry.start), stage_id: retry.start.stage_id, stages },
      })) onClose();
    } else if (can("flow.create") && await run({
      kind: "flow.create", target: { item_id: itemId }, condition: revision,
      input: { lead_term: lead.term_id, session_id: sessionId, stages },
    })) onClose();
  }
  return <div className="cw-stack">
    <p className="cw-muted">{retry ? copy.retryImpact : copy.newStageHint}</p>
    <Visibility executor={lead.person_ref} />
    <Status query={workflows} />
    {workflows.data && !workflows.data.items.length && <p className="cw-muted">{copy.noWorkflows}</p>}
    <div className="cw-row">
      {page > 1 && <Button onClick={() => setPage(page - 1)}>{copy.previous}</Button>}
      {workflows.data && workflows.data.total > page * 50 && <Button onClick={() => setPage(page + 1)}>{copy.next}</Button>}
    </div>
    {rows.map((row, i) => <StageField key={row.key} n={(retry?.start.ordinal ?? 1) + i}
      row={row} choices={workflows.data?.items ?? []} prior={previous(i)}
      update={patch => setRows(list => list.map(entry => row.key === entry.key ? { ...entry, ...patch } : entry))}
      remove={!retry && rows.length > 1 ? () => setRows(rows.filter(other => other.key !== row.key)) : undefined} />)}
    <div className="cw-row">
      {!retry && rows.length < 10 && <Button onClick={() => {
        setRows([...rows, blank(counter)]);
        setCounter(counter + 1);
      }}>{copy.addStage}</Button>}
      <Button primary disabled={!ready} onClick={save}>{retry ? copy.newPlan : copy.saveStages}</Button>
      <Button onClick={onClose}>{copy.cancel}</Button>
    </div>
  </div>;
}

export function Replan({ flow, start, ...props }: Retry & Selection) {
  return <WorkflowEditor {...props} retry={{ flow, start }} sessionId={flow.session_id} />;
}

export function CreateFlow(props: Selection) {
  const { copy } = useAutomation();
  const [sessionId, setSessionId] = useState("");
  const sessions = usePage("/sessions", Sessions);
  const available = sessions.data?.items.filter(s => s.role === "owner" && s.state === "active" && s.shareable);
  const selected = available?.find(s => s.session_id === sessionId);
  const detail = useRead(selected ? "/sessions/" + encodeURIComponent(selected.session_id) : null, Session);
  const valid = Boolean(selected && detail.data && detail.data.session_id === sessionId && detail.data.revision === selected.revision
    && detail.data.state === "active" && detail.data.role === "owner" && detail.data.shareable);
  return <div className="cw-stack">
    <Status query={sessions} />
    {available && (available.length ? <label className="cw-field">{copy.ownedSession}
      <select value={selected?.session_id ?? ""} required onChange={e => setSessionId(e.target.value)}>
        <option value="">{copy.choose}</option>
        {available.map(s => <option value={s.session_id} key={s.session_id}>{s.title} · {s.session_id}</option>)}
      </select>
    </label> : <p className="cw-muted">{copy.noOwnedSessions}</p>)}
    <Pager query={sessions} />
    {selected && <Status query={detail} />}
    {selected && detail.data && !valid && <p role="alert">{copy.unavailable}</p>}
    {valid ? <WorkflowEditor {...props} key={sessionId} sessionId={sessionId} /> :
      <div><Button onClick={props.onClose}>{copy.cancel}</Button></div>}
  </div>;
}
