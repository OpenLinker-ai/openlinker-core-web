import Link from "next/link";
import { useState } from "react";
import { useRead } from "@/components/collaboration/context";
import type { Item } from "@/lib/collaboration/contract";
import {
  Child, Parts, normalized, partRequirements, type Part, type PartRequirement,
} from "@/lib/collaboration/extensions/parts";
import { chooseOffset, itemPath } from "@/lib/collaboration/model";
import { RequirementFields } from "./publish";
import { Check, ConfirmAction, ReadNotice, Recipients, useExtension } from "./shared";

export function ChildDisclosure({ child }: { child: unknown }) {
  const { t } = useExtension();
  if (!child) return null;
  const parsed = Child.safeParse(child);
  if (!parsed.success) return <p role="alert" className="cw-alert">{t.unavailable}</p>;
  const link = parsed.data;
  return <section className="cw-stack cw-inset" aria-label={t.childInfo}>
    <div className="cw-row cw-between">
      <h3>{t.childInfo}</h3>
      <span className="cw-badge">{t[link.state]} · {t.generation} {link.generation}</span>
    </div>
    {link.purpose && <p className="cw-plain"><strong>{t.purpose}</strong> · {link.purpose}</p>}
    <p>{link.state === "linked" ? t.linkNotice : t.detachedNotice}</p>
    {link.state === "detached" && <p>{t.standaloneOnly}</p>}
    {link.state !== "linked" && <p className="cw-muted">{link.confirmed ? t.purposeAccepted : t.waitPurpose}</p>}
    <Recipients audience={link.audience} display={link.display} />
    <p className="cw-muted">{t.retention}</p>
  </section>;
}

function ChildActions({ item, link }: { item: Item; link: Child }) {
  const { t, busy, run, allowed } = useExtension();
  const [purpose, setPurpose] = useState("");
  const owner = item.terms.find(term => term.mine && term.slot === "O");
  const lead = item.terms.find(term => term.mine && term.slot === "L");
  if (link.state === "linked" || !["open", "working"].includes(item.state) || link.confirmed) return null;
  const target = { item_id: item.item_id };
  if (owner && allowed("part.purpose")) return <fieldset disabled={busy}>
    <label className="cw-field">{t.newPurpose}
      <textarea rows={2} value={purpose} onChange={e => setPurpose(e.target.value)} />
    </label>
    <div><button className="cw-primary" type="button" disabled={!normalized(purpose)} onClick={() => void run({
      kind: "part.purpose", target, condition: item.revision, input: { owner_term: owner.term_id, purpose: normalized(purpose) },
    })}>{t.setPurpose}</button></div>
  </fieldset>;
  if (lead && link.state === "standalone" && link.purpose_ref && link.purpose && allowed("part.confirm")
    && link.audience.some(row => row.slot === "R1") && link.audience.some(row => row.term_id === lead.term_id)) return <div>
    <button className="cw-primary" type="button" disabled={busy} onClick={() => void run({
      kind: "part.confirm", target, condition: item.revision,
      input: { lead_term: lead.term_id, purpose_ref: link.purpose_ref, link_ref: link.link_ref },
    })}>{t.confirmPurpose}</button>
  </div>;
  return null;
}

function AddOptional({ item, leadTerm }: { item: Item; leadTerm: string }) {
  const { t, busy, run } = useExtension();
  const [row, setRow] = useState<PartRequirement | null>(null);
  if (!row) return <div><button className="cw-button" type="button" disabled={busy}
    onClick={() => setRow({ criterion_ids: [], requirement: "" })}>{t.addOptional}</button></div>;
  const valid = partRequirements([row], item.brief.criteria);
  return <fieldset disabled={busy} className="cw-inset">
    <legend>{t.addOptional}</legend>
    <RequirementFields criteria={item.brief.criteria} value={row} onChange={setRow} />
    {!valid && <p className="cw-muted">{t.partLimit}</p>}
    <div className="cw-row">
      <button type="button" className="cw-button" onClick={() => setRow(null)}>{t.dismiss}</button>
      <button type="button" className="cw-primary" disabled={!valid} onClick={async () => {
        const result = await run({
          kind: "part.create", target: { item_id: item.item_id }, condition: item.revision,
          input: { lead_term: leadTerm, criterion_ids: row.criterion_ids, requirement: normalized(row.requirement) },
        });
        if (result) setRow(null);
      }}>{t.saveOptional}</button>
    </div>
  </fieldset>;
}

type SeatProps = { item: Item; part: Part; leadTerm: string };

function NewChild({ item, part, leadTerm, close }: SeatProps & { close: () => void }) {
  const { t, busy, run } = useExtension();
  const [title, setTitle] = useState("");
  const [purpose, setPurpose] = useState("");
  const [criteria, setCriteria] = useState([""]);
  const [due, setDue] = useState("");
  const [zone, setZone] = useState(() => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
  const [choice, setChoice] = useState("");
  const [reference, setReference] = useState("");
  const [agreed, setAgreed] = useState(false);
  const offsets = due ? chooseOffset(due, zone) : [];
  const stamp = offsets.length === 1 ? offsets[0] : offsets.find(value => value === choice);
  const valid = normalized(title, 120) && normalized(purpose) && criteria.every(text => normalized(text, 500))
    && (!due || Boolean(stamp)) && (!reference || Boolean(normalized(reference, 128)));
  async function create() {
    if (!valid || !agreed) return;
    const result = await run({
      kind: "part.child", target: { item_id: item.item_id, part_id: part.part_id }, condition: item.revision,
      input: {
        lead_term: leadTerm, generation: part.generation, purpose: normalized(purpose), accept_dual_role: true,
        draft: {
          title: normalized(title, 120), criteria: criteria.map(text => ({ text: normalized(text, 500) })),
          due_at: stamp ?? null, due_zone: due ? zone : null, external_ref: reference ? normalized(reference, 128) : null,
        },
      },
    });
    if (result) close();
  }
  return <fieldset className="cw-inset" disabled={busy}>
    <legend>{t.childBrief}</legend>
    <label className="cw-field">{t.childTitle}<input value={title} onChange={e => setTitle(e.target.value)} /></label>
    <label className="cw-field">{t.childPurpose}<textarea rows={2} value={purpose} onChange={e => setPurpose(e.target.value)} /></label>
    {criteria.map((text, index) => <div key={index} className="cw-row">
      <label className="cw-field cw-grow">{t.childCriterion} {index + 1}
        <textarea rows={2} value={text} onChange={e => {
          const value = e.target.value;
          setCriteria(old => old.map((row, i) => index === i ? value : row));
        }} />
      </label>
      {criteria.length > 1 && <button type="button" className="cw-button" onClick={() => setCriteria(old => old.filter((_, i) => i !== index))}>
        {t.removeCriterion} {index + 1}
      </button>}
    </div>)}
    <div><button type="button" className="cw-button" disabled={criteria.length >= 20}
      onClick={() => setCriteria(old => [...old, ""])}>{t.addCriterion}</button></div>
    <div className="cw-grid">
      <label className="cw-field">{t.due}
        <input type="datetime-local" value={due} onChange={e => { setDue(e.target.value); setChoice(""); }} />
      </label>
      {due && <label className="cw-field">{t.zone}
        <input value={zone} onChange={e => { setZone(e.target.value); setChoice(""); }} />
      </label>}
      <label className="cw-field">{t.externalRef}<input value={reference} onChange={e => setReference(e.target.value)} /></label>
    </div>
    {due && !offsets.length && <p role="alert" className="cw-alert">{t.invalidTime}</p>}
    {offsets.length > 1 && <label className="cw-field">{t.offset}
      <select value={choice} onChange={e => setChoice(e.target.value)}>
        <option value="">{t.choose}</option>
        {offsets.map(value => <option value={value} key={value}>{value}</option>)}
      </select>
    </label>}
    {!valid && <p className="cw-muted">{t.childFields}</p>}
    <Check checked={agreed} onChange={setAgreed}>{t.dualRole}</Check>
    <div className="cw-row">
      <button type="button" className="cw-button" onClick={close}>{t.dismiss}</button>
      <button type="button" className="cw-primary" disabled={!valid || !agreed} onClick={create}>{t.postChild}</button>
    </div>
  </fieldset>;
}

function SeatActions({ item, part, leadTerm }: SeatProps) {
  const { t, allowed, active, busy, run } = useExtension();
  const [open, setOpen] = useState(false);
  if (part.status === "missing") {
    if (item.state !== "working" || !active("parts") || !allowed("part.child")) return null;
    return open
      ? <NewChild {...{ item, part, leadTerm }} close={() => setOpen(false)} />
      : <div><button type="button" className="cw-button" disabled={busy} onClick={() => setOpen(true)}>{t.newChild}</button></div>;
  }
  return <div className="cw-row">
    {part.child_id && <Link prefetch={false} className="cw-link" href={itemPath(part.child_id)}>{t.openChild}</Link>}
    {item.state === "working" && allowed("part.detach") && <ConfirmAction label={t.unlink} confirm={t.confirmUnlink}
      onConfirm={() => run({
        kind: "part.detach", target: { item_id: item.item_id, part_id: part.part_id }, condition: item.revision,
        input: { lead_term: leadTerm, generation: part.generation },
      })}>{t.unlinkWarning}</ConfirmAction>}
  </div>;
}

export function AssignmentPanel({ item }: { item: Item }) {
  const { t, allowed, active, caps } = useExtension();
  const enabled = caps.features.includes("parts") && !item.frozen && item.state !== "draft"
    && item.terms.some(term => term.mine && (term.slot === "L" || term.slot === "O"));
  const view = useRead(enabled ? "/items/" + encodeURIComponent(item.item_id) + "/parts" : null, Parts);
  if (!enabled) return null;
  const group = view.data;
  if (!group) return <ReadNotice view={view} />;
  const lead = item.terms.find(term => term.mine && term.slot === "L");
  if (group.item_id !== item.item_id || group.revision !== item.revision || (lead && lead.term_id !== group.lead_term)
    || (item.child && item.child.link_ref !== group.child?.link_ref)) return <ReadNotice view={view} changed />;
  if (group.child?.confirmed && lead && item.state === "working") return null;
  if (group.child) return <section className="cw-panel cw-stack">
    <ChildDisclosure child={group.child} />
    <ChildActions key={group.child.link_ref} item={item} link={group.child} />
  </section>;
  const mayAdd = lead && item.state === "working" && group.items.length < 10 && active("parts") && allowed("part.create");
  if (!group.items.length && !mayAdd) return null;
  return <section className="cw-panel cw-stack" aria-label={t.partTitle}>
    <div className="cw-row cw-between">
      <h2>{t.partTitle}</h2>
      <button type="button" className="cw-link" onClick={view.reload}>{t.refresh}</button>
    </div>
    {!group.items.length && <p className="cw-muted">{t.noParts}</p>}
    {group.items.map((part, index) => <article className="cw-strip cw-stack" key={part.part_id + "-" + part.generation}>
      <div className="cw-row cw-between">
        <h3>{index + 1} · {part.criterion_ids.join(" / ")} · {part.required ? t.required : t.optional}</h3>
        <span className="cw-badge">{t[part.status]}</span>
      </div>
      <p className="cw-plain">{part.requirement}</p>
      {lead && <SeatActions item={item} part={part} leadTerm={lead.term_id} />}
    </article>)}
    {mayAdd && <AddOptional item={item} leadTerm={lead.term_id} />}
  </section>;
}
