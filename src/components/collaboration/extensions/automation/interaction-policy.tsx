import { useState } from "react";
import type { NamedAgent } from "@/lib/collaboration/extensions/automation/core";
import {
  audiences, capabilities, policyBody, type InteractionPolicy, type Rule,
} from "@/lib/collaboration/extensions/automation/interactions";
import { AgentDirectory } from "./agents";
import { Button, Check, Confirm, Status, usePrivateAutomation, useCoreRead, useCoreWrite } from "./shared";

type Audience = typeof audiences[number];
function supportedPolicy(policy: InteractionPolicy) {
  try {
    policyBody(policy);
    return true;
  } catch {
    return false;
  }
}

function Editor({ agent, initial, refresh, refreshing }: {
  agent: NamedAgent; initial: InteractionPolicy; refresh: () => void; refreshing: boolean;
}) {
  const { copy, features } = usePrivateAutomation();
  const [policy, setPolicy] = useState(initial);
  const { submit, state } = useCoreWrite();
  const support = capabilities(initial);
  const available = support.question || support.mcp || support.sandbox;
  const valid = supportedPolicy(policy);
  const titles = { owner: copy.audienceOwner, invited: copy.audienceInvited, public: copy.audiencePublic };
  function update(role: Audience, patch: Partial<Rule>) {
    setPolicy({ ...policy, [role]: { ...policy[role], ...patch } });
  }
  if (state === "done" || state === "unknown") return <div className="cw-row">
    <p role={state === "done" ? "status" : "alert"}>{state === "done" ? copy.policySaved : copy.unknownWrite}</p>
    <Button onClick={refresh}>{copy.refresh}</Button>
  </div>;
  if (features?.finishing.includes("interactions")) return <div className="cw-stack">
    <div className="cw-row"><strong>{agent.name}</strong><span className="cw-badge">{copy.policyVersion} {initial.version}</span></div>
    <span className="cw-code">{agent.id}</span>
    {initial.enabled ? <Confirm danger label={copy.disablePolicy} action={copy.confirmDisable}
      disabled={refreshing || state !== "ready"}
      onConfirm={() => submit((api, signal) => api.savePolicy(agent.id, { ...initial, enabled: false }, signal))}>
      <p>{copy.policyStopImpact}</p>
    </Confirm> : <p role="status">{copy.policyOff}</p>}
  </div>;
  return <div className="cw-stack">
    <div className="cw-row"><strong>{agent.name}</strong><span className="cw-badge">{copy.policyVersion} {initial.version}</span></div>
    <span className="cw-code">{agent.id}</span>
    {!available && <p>{copy.policyUnavailable}</p>}
    {(available || initial.enabled) && <>
      <p className="cw-muted">{copy.policyHint}</p>
      <Check label={copy.policyEnabled} value={policy.enabled} set={enabled => setPolicy({ ...policy, enabled })} />
      {policy.enabled && available && audiences.map(role => {
        const label = titles[role] + " · ";
        const rule = policy[role];
        return <fieldset className="cw-stack" key={role} disabled={state === "sending"}>
          <legend>{titles[role]}</legend>
          {support.question && <Check label={label + copy.allowQuestion} value={rule.question}
            set={question => update(role, { question })} />}
          <div className="cw-grid">
            {support.mcp && <label className="cw-field">{label + copy.boundMcp}
              <select value={rule.bound_mcp} onChange={e => update(role, { bound_mcp: e.target.value as Rule["bound_mcp"] })}>
                <option value="fixed">{copy.fixed}</option>
                <option value="deny">{copy.deny}</option>
                <option value="ask">{copy.ask}</option>
              </select>
            </label>}
            {support.sandbox && <label className="cw-field">{label + copy.sandboxTool}
              <select value={rule.sandbox_tool} onChange={e => update(role, { sandbox_tool: e.target.value as Rule["sandbox_tool"] })}>
                <option value="fixed">{copy.fixed}</option>
                <option value="deny">{copy.deny}</option>
                <option value="ask">{copy.ask}</option>
                {role === "owner" && support.auto && <option value="auto">{copy.auto}</option>}
              </select>
            </label>}
            {support.sandbox && rule.sandbox_tool === "ask" && <label className="cw-field">{label + copy.sandboxApprover}
              <select value={rule.sandbox_approver} onChange={e => update(role, { sandbox_approver: e.target.value as Rule["sandbox_approver"] })}>
                <option value="owner">{copy.owner}</option>
                <option value="executor">{copy.executor}</option>
              </select>
            </label>}
          </div>
        </fieldset>;
      })}
      {!valid && <p role="status" className="cw-mark">{copy.policyInvalid}</p>}
      <div><Button primary disabled={!valid || refreshing || state !== "ready"}
        onClick={() => submit((api, signal) => api.savePolicy(agent.id, policy, signal))}>
        {state === "sending" ? copy.responseSending : copy.savePolicy}
      </Button></div>
    </>}
  </div>;
}

export function Policy({ agent }: { agent: NamedAgent }) {
  const query = useCoreRead("policy:" + agent.id, (api, signal) => api.policy(agent.id, signal));
  if (!query.data) return <Status query={query} />;
  return <Editor key={JSON.stringify(query.data)} agent={agent} initial={query.data} refresh={query.reload} refreshing={query.refreshing} />;
}

export function PolicyPanel() {
  const { copy } = usePrivateAutomation();
  const [agent, setAgent] = useState<NamedAgent | null>(null);
  return agent ? <div className="cw-stack">
    <div><Button onClick={() => setAgent(null)}>{copy.selectAgent}</Button></div>
    <Policy agent={agent} />
  </div> : <AgentDirectory scope="owned" render={row =>
    <Button label={row.name + " · " + row.id} onClick={() => setAgent(row)}>{row.name}</Button>} />;
}
