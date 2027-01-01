import { useState } from "react";
import { z } from "zod";
import { AgentPicker } from "@/components/collaboration/extensions/automation/agents";
import { SessionDirectory, CheckedSession } from "@/components/collaboration/extensions/automation/sessions";
import { useAutomation } from "@/components/collaboration/extensions/automation/shared";
import type { NamedAgent } from "@/lib/collaboration/extensions/automation/core";
import { Price } from "./audience";
import { isolation } from "./session-contract";
import { Action, Fault, part, ReadState, revision, Screen, useResource, useShare } from "./shared";

const created = z.strictObject({ session_id: z.uuid(), revision: revision("S") });

function NewSession({ open, cancel }: { open: (id: string) => void; cancel: () => void }) {
  const { client, t, run, busy } = useShare();
  const [agent, choose] = useState<NamedAgent | null>(null);
  const options = useResource(agent?.id ?? null, async signal => {
    const data = isolation.parse(await client.read("/agents/" + part(agent!.id) + "/isolation", signal));
    if (data.agent_ref !== agent?.id) throw Error("wrong_agent");
    return data;
  });
  return <Screen title={t.newBlank} back={cancel}>
    <p>{t.blankHint}</p>
    <fieldset className="cw-stack min-w-0" disabled={busy}>
      <AgentPicker selected={agent} onSelect={choose} allowShared />
      {agent && <ReadState query={options} empty={t.noIsolation} />}
      {options.data?.items.map(item => <section className="cw-inset cw-stack" key={item.isolation_ref}>
        <h4 dir="auto">{options.data?.display_name} · {t.nativeEnvironment}</h4>
        <p className="cw-muted">{t.nativeHint}</p>
        <div className="cw-row">
          <span>{t.policy} · {item.policy_version}</span>
          {item.proposal_files && client.available("proposal_files") && <span className="cw-badge">{t.fileSupport}</span>}
        </div>
        <Price cents={item.cost_cents} />
        <div><Action primary disabled={options.checking || !client.can("fresh.create")} onClick={async () => {
          const result = await run({ kind: "fresh.create", condition: null, target: {},
            input: { agent_ref: agent!.id, isolation_ref: item.isolation_ref } });
          if (result) open(created.parse(result).session_id);
        }}>{t.startBlank}</Action></div>
      </section>)}
    </fieldset>
    <div><Action onClick={cancel}>{t.back}</Action></div>
  </Screen>;
}

export function Sessions({ target }: { target: Record<string, string> }) {
  const { t, client } = useShare();
  const work = useAutomation();
  const [selected, open] = useState(target.session_id ?? "");
  const [creating, create] = useState(false);
  const [epoch, reload] = useState(0);
  const reset = () => reload(n => n + 1);
  if (!work.has("sessions")) return <Fault>{t.noAccess}</Fault>;
  if (selected) return <CheckedSession key={selected + "/" + epoch} id={selected} reset={reset}
    target={selected === target.session_id ? target : {}} leave={() => open("")} />;
  if (creating && client.can("fresh.create")) return <NewSession cancel={() => create(false)}
    open={id => { create(false); open(id); }} />;
  return <>
    {client.can("fresh.create") && <div><Action primary onClick={() => create(true)}>{t.newBlank}</Action></div>}
    <SessionDirectory key={epoch} open={open} reset={reset} workbench />
  </>;
}
