"use client";

import { useRef, useState } from "react";
import { z } from "zod";
import { ID, type Item } from "@/lib/collaboration/contract";
import { sameValue } from "@/lib/collaboration/extensions/parts";
import { checkMessages } from "@/messages/collaboration-checks";
import { ConnectionPicker, useConnections, type Connection } from "./connections";
import { Schedule, windowValid, type Plan } from "./planning";
import { checksPath, Deadline, FocusTitle, Notice, useAction, useNow, useRecord, type Panel } from "./shared";
import { Disclosure, Preview, Rule, Service, TermsSummary } from "./terms";

export type Publication = {
  mode: string; policy: string; initial_reviewer: string; owner_term: string; brief_ref: string;
  extensions: Record<string, unknown>;
};
const Rules = z.object({ items: z.array(Rule) });
const Services = z.object({ items: z.array(Service) });
const Disclosures = z.object({ items: z.array(Disclosure) });
const Created = z.object({ group_id: ID, item_id: ID.optional() });
type Options = { panel: Panel; item: Item; publication?: Publication; valid?: boolean };
type Selection = {
  connection: Connection; targets: Connection["targets"]; rule: z.infer<typeof Rule>;
  service?: z.infer<typeof Service>; disclosure?: z.infer<typeof Disclosure>;
};

export function mayPublish(panel: Panel | null | undefined, item: Item) {
  return Boolean(panel && item.state === "draft" && !item.child && !item.frozen
    && item.terms.some(term => term.slot === "O" && term.mine)
    && panel.client.can("required.policy") && panel.client.can("required.publish"));
}

function CatalogChoice({ label, choices, select, value, panel }: {
  label: string; choices: { key: string; label: string }[]; value: string;
  select: (value: string) => void; panel: Panel;
}) {
  const t = checkMessages[panel.locale];
  return <label className="cw-field">{label}
    <select value={choices.some(c => c.key === value) ? value : ""} onChange={event => select(event.target.value)} disabled={!choices.length}>
      <option value="">{choices.length ? t.choose : t.noAccess}</option>
      {choices.map(c => <option value={c.key} key={c.key}>{c.label}</option>)}
    </select>
  </label>;
}

function sameService(a: z.infer<typeof Service>, b: z.infer<typeof Service>) {
  return sameValue({ ...a, completion_range: null }, { ...b, completion_range: null });
}

function TermsAction({ panel, item, publication, selection, plan, valid }: Options & { selection: Selection | null; plan: Plan | null }) {
  const { locale, client } = panel;
  const t = checkMessages[locale];
  const required = Boolean(publication);
  const { busy, blocked, perform, failed } = useAction(panel);
  const [receipt, setReceipt] = useState<Preview | null>(null);
  const [created, setCreated] = useState("");
  const [accepted, setAccepted] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const now = useNow();
  const target = { item_id: item.item_id };
  const condition = item.revision;
  const ready = valid && selection && (!required || (selection.service && selection.disclosure && plan));
  const usable = (p: Preview, time: number) => {
    if (!selection || Date.parse(p.expires_at) <= time || Date.parse(selection.connection.expires_at) <= time) return false;
    const { display } = p;
    if (display.required !== required || !sameValue(display.rule, selection.rule)
      || !sameValue(display.targets, selection.targets.map(({ alias, branch }) => ({ alias, branch })))) return false;
    return !display.required || Boolean(selection.service && sameService(selection.service, display.provider)
      && sameValue(display.disclosure, selection.disclosure) && sameValue(display.coordination, plan)
      && windowValid(display.common_start, display.common_end, time));
  };
  const review = () => perform(async () => {
    if (!ready || !selection || Date.parse(selection.connection.expires_at) <= Date.now()) return;
    setAccepted(false);
    setReceipt(null);
    const choice = { connection_ref: selection.connection.connection_ref, rule_ref: selection.rule.rule_ref,
      targets: selection.targets.map(row => row.target_ref) };
    const result = await panel.run({
      kind: required ? "required.policy" : "tracking.preview", target, condition,
      input: required ? { ...choice, publication, coordination: plan, provider_ref: selection.service?.provider_ref,
        disclosure_ref: selection.disclosure?.disclosure_ref } : choice,
    });
    if (client.signal.aborted || !result) return;
    const response = Preview.parse(result);
    if (!usable(response, Date.now())) throw new Error("invalid_preview");
    setReceipt(response);
  });
  const submit = () => perform(async () => {
    if (!ready || !receipt || !usable(receipt, Date.now()) || (required && !accepted)) return;
    setReceipt(null);
    setAccepted(false);
    const result = await panel.run({
      kind: required ? "required.publish" : "tracking.create", condition, target,
      input: required ? { publication, coordination: plan, preview_ref: receipt.preview_ref } : { preview_ref: receipt.preview_ref },
    });
    if (!result || client.signal.aborted) return;
    const group = Created.parse(result);
    if (required && group.item_id !== item.item_id) throw new Error("invalid_item");
    setCreated(group.group_id);
  });
  if (created) return <div className="cw-inset cw-stack">
    <p role="status">{required ? t.published : t.trackDone}</p>
    <a className="cw-link" href={checksPath({ group_id: created })}>{t.openChecks}</a>
  </div>;
  const expanded = Boolean(receipt && usable(receipt, now));
  const edit = () => {
    setReceipt(null);
    setAccepted(false);
    trigger.current?.focus();
  };
  return <div className="cw-stack">
    <div><button ref={trigger} className="cw-button" type="button" disabled={!ready || blocked} aria-expanded={expanded}
      onClick={() => void review()}>{required ? t.policyPreview : t.trackPreview}</button></div>
    {(failed || (receipt && !expanded)) && <p className="cw-alert" role="alert">{t.invalidPreview}</p>}
    {expanded && receipt && <section className="cw-stack cw-strip" onKeyDown={event => {
      if (event.key === "Escape" && !busy) { event.preventDefault(); edit(); }
    }}>
      <FocusTitle>{required ? t.terms : t.privateTracking}</FocusTitle>
      <TermsSummary locale={locale} terms={receipt.display}/>
      <Deadline locale={locale} value={receipt.expires_at}/>
      {required && <label className="cw-check">
        <input type="checkbox" checked={accepted} disabled={busy} onChange={event => setAccepted(event.target.checked)}/>
        {t.policyAck}
      </label>}
      <div className="cw-row">
        <button className="cw-button" type="button" onClick={edit} disabled={busy}>{t.back}</button>
        <button className="cw-primary" type="button" disabled={blocked || !ready || (required && !accepted)}
          onClick={() => void submit()}>{required ? t.policyConfirm : t.trackConfirm}</button>
      </div>
    </section>}
  </div>;
}

export function PolicyForm({ panel, item, publication, valid = true }: Options) {
  const t = checkMessages[panel.locale];
  const required = Boolean(publication);
  const [connectionId, setConnection] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const [ruleId, setRule] = useState("");
  const [serviceId, setService] = useState("");
  const [disclosureId, setDisclosure] = useState("");
  const directory = useConnections(panel, required ? "configure" : "read", connectionId, publication?.mode === "self");
  const connection = directory.current;
  const rules = useRecord(panel, "/rules", Rules, "directory");
  const services = useRecord(panel, required ? "/providers" : null, Services, "directory");
  const disclosures = useRecord(panel, required ? "/disclosures" : null, Disclosures, "directory");
  const reads = [directory, rules, services, disclosures];
  const pending = reads.some(r => r.pending);
  if (reads.some(r => r.failed)) return <Notice locale={panel.locale} panel={panel}/>;
  const allowedRules = rules.data?.items.filter(r => connection?.rule_refs.includes(r.rule_ref)) ?? [];
  const allowedServices = services.data?.items.filter(s => connection?.provider_refs.includes(s.provider_ref)) ?? [];
  const allowedDisclosures = disclosures.data?.items.filter(d => connection?.disclosure_refs.includes(d.disclosure_ref)) ?? [];
  const rule = allowedRules.find(row => row.rule_ref === ruleId);
  const service = allowedServices.find(row => row.provider_ref === serviceId);
  const disclosure = allowedDisclosures.find(row => row.disclosure_ref === disclosureId);
  const targets = selected.flatMap(id => connection?.targets.filter(row => row.target_ref === id) ?? []);
  const selection = connection && rule && selected.length === targets.length && targets.length > 0 && targets.length <= 8
    && (!required || (service && disclosure)) ? { connection, targets, rule, service, disclosure } : null;
  const key = JSON.stringify([item.item_id, item.revision, publication, connection, selected, rule,
    service && { ...service, completion_range: null }, disclosure]);
  const action = (plan: Plan | null) => <TermsAction key={JSON.stringify([key, plan])} panel={panel} item={item} publication={publication}
    valid={valid && !pending} selection={selection} plan={plan}/>;
  return <fieldset className="cw-stack" disabled={panel.busy}>
    <legend>{required ? t.terms : t.privateTracking}</legend>
    <ConnectionPicker panel={panel} source={directory} onSelect={id => {
      setConnection(id);
      setSelected([]);
      setRule("");
      setService("");
      setDisclosure("");
    }}/>
    {connection && <>
      <fieldset>
        <legend>{t.targets} · {targets.length}/8</legend>
        <p className="cw-muted">{t.targetLimit}</p>
        {connection.targets.map(row => {
          const checked = selected.includes(row.target_ref);
          return <label key={row.target_ref} className="cw-check">
            <input type="checkbox" checked={checked} disabled={!checked && selected.length >= 8}
              onChange={event => setSelected(event.target.checked ? [...selected, row.target_ref] : selected.filter(id => id !== row.target_ref))}/>
            <span>{row.alias} · {row.branch}</span>
          </label>;
        })}
      </fieldset>
      {targets.length > 1 && <ol>{targets.map((target, i) => <li key={target.target_ref} className="cw-row">
        <span>{i + 1}. {target.alias}</span>
        {[-1, 1].map(step => <button type="button" className="cw-link" key={step}
          disabled={!targets[i + step]} aria-label={(step < 0 ? t.moveUp : t.moveDown) + " " + target.alias}
          onClick={() => {
            const copy = [...selected];
            copy.splice(i + step, 0, ...copy.splice(i, 1));
            setSelected(copy);
          }}>{step < 0 ? t.moveUp : t.moveDown}</button>)}
      </li>)}</ol>}
      <CatalogChoice panel={panel} label={t.rules} choices={allowedRules.map(row => ({ key: row.rule_ref, label: row.label }))}
        value={ruleId} select={setRule}/>
      {required && <>
        <CatalogChoice panel={panel} label={t.provider} choices={allowedServices.map(row => ({ key: row.provider_ref, label: row.label }))}
          value={serviceId} select={setService}/>
        <CatalogChoice panel={panel} label={t.disclosures} choices={allowedDisclosures.map(row => ({ key: row.disclosure_ref, label: row.label }))}
          value={disclosureId} select={setDisclosure}/>
      </>}
    </>}
    {connection && service ? <Schedule key={key} locale={panel.locale} completion={service.completion_range}
      hardUntil={connection.expires_at}>{action}</Schedule> : action(null)}
  </fieldset>;
}
