import { useState, type ReactNode } from "react";
import type { AgentScope, NamedAgent } from "@/lib/collaboration/extensions/automation/core";
import { Button, Status, usePrivateAutomation, useCoreRead } from "./shared";

export function AgentDirectory({ scope, render }: {
  scope: AgentScope; render: (agent: NamedAgent) => ReactNode;
}) {
  const { copy } = usePrivateAutomation();
  const [page, setPage] = useState(1);
  const agents = useCoreRead("agents:" + scope + ":" + page, (api, signal) => api.agents(scope, page, signal));
  return <div className="cw-stack">
    <Status query={agents} />
    {agents.data && <>
      {agents.data.items.length ? <div className="cw-row">
        {agents.data.items.map(agent => <div key={agent.id}>{render(agent)}</div>)}
      </div> : <p className="cw-muted">{copy.noAgents}</p>}
      {scope !== "shared" && <div className="cw-row">
        {page > 1 && <Button onClick={() => setPage(page - 1)}>{copy.previous}</Button>}
        {agents.data.total > page * 50 && <Button onClick={() => setPage(page + 1)}>{copy.next}</Button>}
      </div>}
    </>}
  </div>;
}

export function AgentPicker({ selected, onSelect, allowShared }: {
  selected: NamedAgent | null; onSelect: (agent: NamedAgent | null) => void; allowShared?: boolean;
}) {
  const { copy, features } = usePrivateAutomation();
  const [scope, setScope] = useState<AgentScope>("owned");
  const shared = allowShared && features?.sharing === "on";
  if (selected) return <div className="cw-row cw-between">
    <div><strong>{selected.name}</strong><div className="cw-code">{selected.id}</div></div>
    <Button onClick={() => onSelect(null)}>{copy.selectAgent}</Button>
  </div>;
  return <fieldset>
    <legend>{copy.selectAgent}</legend>
    <label className="cw-field">{copy.agentSource}
      <select value={scope} onChange={e => setScope(e.target.value as AgentScope)}>
        <option value="owned">{copy.owned}</option>
        <option value="public">{copy.publicAgents}</option>
        {shared && <option value="shared">{copy.sharedAgents}</option>}
      </select>
    </label>
    {(scope !== "shared" || shared) && <AgentDirectory key={scope} scope={scope}
      render={agent => <Button label={agent.name + " · " + agent.id} onClick={() => onSelect(agent)}>{agent.name}</Button>} />}
  </fieldset>;
}
