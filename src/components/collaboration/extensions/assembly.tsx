import { useRef, useState } from "react";
import { useRead } from "@/components/collaboration/context";
import {
  activeProof, boundProof, deliveryBody, loadedAssembly, RequiredConsent, saveAssembly, SavedProof, useRequirement,
} from "@/components/collaboration/next/checks/required";
import { useRechecking } from "@/components/collaboration/next/checks/shared";
import type { DeliveryDraft, Item, Work } from "@/lib/collaboration/contract";
import {
  CurrentAssembly, Parts, assemblyInput, authorRange, boundSubmission, childPatch, contains, coordinatesOf,
  normalized, partRequirements, sameContent, sameValue, selectionText,
  type Assembly, type Child, type Excerpt, type Part, type Segment, type Selection,
} from "@/lib/collaboration/extensions/parts";
import { ChildDisclosure } from "./parts";
import { Check, ConfirmAction, DateStamp, ReadNotice, Reorder, Report, useClock, useExtension, type Change } from "./shared";

type DraftProps = {
  item: Item;
  work: Work;
  draft: DeliveryDraft;
  valid: boolean;
  onLoad: (draft: DeliveryDraft) => void;
  onChange: Change;
};

function RangePicker({ field, source, offset = 0, add, narrow = false }: {
  field: Pick<Excerpt, "field" | "criterion_id">; source: string; offset?: number;
  add: (segment: Segment) => boolean; narrow?: boolean;
}) {
  const { t } = useExtension();
  const input = useRef<HTMLTextAreaElement>(null);
  const [invalid, setInvalid] = useState(false);
  const summary = field.field === "summary";
  const text = normalized(source, summary ? 4000 : 2000);
  const label = narrow ? t.trimLabel : summary ? t.selectSummary : t.selectEvidence + " · " + field.criterion_id;
  const action = narrow ? t.useSelection : summary ? t.pickSummary : t.pickEvidence + " · " + field.criterion_id;
  function pick() {
    const area = input.current;
    if (!area) return;
    try {
      const range = authorRange(text, field, area.selectionStart, area.selectionEnd);
      setInvalid(!add({ ...range, start: range.start + offset, end: range.end + offset }));
    } catch {
      setInvalid(true);
    }
  }
  if (!text) return null;
  return <div className="cw-stack">
    <label className="cw-field">{label}
      <textarea ref={input} rows={3} readOnly value={text} onSelect={() => setInvalid(false)} />
    </label>
    <div className="cw-row">
      <button type="button" className="cw-button" onClick={pick}>{action}</button>
      {invalid && <span role="alert" className="cw-alert">{t.rangeError}</span>}
    </div>
  </div>;
}

function AuthorEditor({ draft, link, onChange, valid }: Pick<DraftProps, "draft" | "onChange" | "valid"> & { link: Child }) {
  const { t, active, busy } = useExtension();
  const [ranges, setRanges] = useState<Segment[]>([]);
  const [sole, setSole] = useState(false);
  const [disclose, setDisclose] = useState(false);
  const fields = [
    { field: "summary" as const, criterion_id: null, text: draft.summary },
    ...draft.findings.map(f => ({ field: "evidence" as const, criterion_id: f.criterion_id, text: f.evidence })),
  ];
  function change(next: Segment[]) {
    setRanges(next);
    setSole(false);
    setDisclose(false);
  }
  function add(segment: Segment) {
    const index = (s: Segment) => fields.findIndex(field => field.criterion_id === s.criterion_id);
    const next = [...ranges, segment].sort((a, b) => index(a) - index(b) || a.start - b.start);
    if (!childPatch(link, draft, next, true, true)) return false;
    change(next);
    return true;
  }
  const patch = childPatch(link, draft, ranges, sole, disclose);
  return <>
    <Report patch={{ ...draft.extensions, ...patch }} valid={valid && Boolean(patch)} onChange={onChange} />
    {link.state === "linked" && active("parts") && <fieldset className="cw-inset" disabled={busy}>
      <legend>{t.authorTitle}</legend>
      <p>{t.authorHelp}</p>
      <p className="cw-muted">{t.selectHelp}</p>
      {fields.map(field => <RangePicker key={field.criterion_id ?? "summary"} field={field} source={field.text} add={add} />)}
      <ul aria-live="polite">{ranges.map((entry, index) => <li key={index} className="cw-row cw-strip">
        <span className="cw-code">{entry.criterion_id ?? t.summary} · [{entry.start}, {entry.end})</span>
        <mark className="cw-plain cw-badge cw-grow">{entry.text}</mark>
        <button type="button" className="cw-button" onClick={() => change(ranges.filter((_, i) => i !== index))}>{t.remove} {index + 1}</button>
      </li>)}</ul>
      {ranges.length > 0 && <div>
        <Check checked={sole} onChange={setSole}>{t.sole}</Check>
        <Check checked={disclose} onChange={setDisclose}>{t.disclose}</Check>
      </div>}
    </fieldset>}
    {link.state !== "linked" && !patch && <p role="status" className="cw-alert">{t.waitPurpose}</p>}
  </>;
}

function ChoosePassages({ part, choice, update, editable }: {
  part: Part; choice: Selection | undefined; update: (next: Selection | null) => void; editable: boolean;
}) {
  const { t } = useExtension();
  const candidate = part.candidate;
  const ranges = choice?.ranges ?? [];
  function change(next: Excerpt[]) {
    if (!candidate) return;
    update(next.length ? {
      part_id: part.part_id, generation: part.generation, delivery_id: candidate.delivery_id,
      purpose: choice?.purpose ?? "", ranges: next,
    } : null);
  }
  function add(segment: Segment) {
    if (!candidate || ranges.some(row => row.criterion_id === segment.criterion_id && row.end > segment.start && segment.end > row.start)) {
      return false;
    }
    const index = (entry: Excerpt) => candidate.ranges.findIndex(range => contains(range, entry));
    change([...ranges, coordinatesOf(segment)].sort((a, b) => index(a) - index(b) || a.start - b.start));
    return true;
  }
  return <fieldset className="cw-strip" disabled={!editable}>
    <legend>{part.criterion_ids.join(" / ")} · {part.required ? t.required : t.optional} · {t[part.status]}</legend>
    <p className="cw-plain">{part.requirement}</p>
    {!candidate?.ranges.length && <p className="cw-muted">{t.noExcerpt}</p>}
    {candidate?.ranges.map((segment, index) => {
      const included = ranges.filter(row => contains(segment, row));
      const full = included.some(row => row.start === segment.start && row.end === segment.end);
      return <div key={index} className="cw-inset">
        <p className="cw-muted">{t.currentVersion} {candidate.version} · {segment.criterion_id ?? t.summary} · [{segment.start}, {segment.end})</p>
        <Check checked={full} disabled={Boolean(included.length && !full)} onChange={value => {
          if (value) add(segment);
          else change(ranges.filter(row => !contains(segment, row)));
        }}><span className="cw-plain">{segment.text}</span></Check>
        {!full && editable && <details>
          <summary>{t.trim}</summary>
          <RangePicker field={segment} source={segment.text} offset={segment.start} add={add} narrow />
        </details>}
        {!full && included.map(row => <div key={row.start} className="cw-row">
          <mark className="cw-badge cw-plain">{selectionText(part, row)}</mark>
          <button type="button" className="cw-button" onClick={() => change(ranges.filter(range => range !== row))}>
            {t.remove} [{row.start}, {row.end})
          </button>
        </div>)}
      </div>;
    })}
    {choice && <label className="cw-field">{t.rangePurpose}
      <textarea rows={2} value={choice.purpose} onChange={event => update({ ...choice, purpose: event.target.value })} />
    </label>}
  </fieldset>;
}

function ConsentRequest({ saved, parts, now }: { saved: Assembly; parts: Parts; now: number }) {
  const { t, busy, run, allowed, active } = useExtension();
  const rechecking = useRechecking();
  const [excluded, setExcluded] = useState<string[]>([]);
  if (!allowed("assembly.request") || !active("parts") || !parts.lead_term) return null;
  const available = saved.selections.filter(pick => !saved.inclusions.some(grant =>
    grant.part_id === pick.part_id && ["proposed", "agreed"].includes(grant.state) && Date.parse(grant.expires_at) > now));
  if (!available.length) return null;
  const selected = available.map(row => row.part_id).filter(id => !excluded.includes(id));
  return <fieldset disabled={busy}>
    <legend>{t.outstanding}</legend>
    <div>{available.map(pick => <Check key={pick.part_id} checked={selected.includes(pick.part_id)}
      onChange={checked => setExcluded(old => checked ? old.filter(id => id !== pick.part_id) : [...old, pick.part_id])}>
      {parts.items.find(seat => seat.part_id === pick.part_id)?.requirement} · {pick.purpose}
    </Check>)}</div>
    <div><button className="cw-primary" type="button" disabled={!selected.length || rechecking} onClick={() => void run({
      kind: "assembly.request", condition: "A" + saved.version, target: { draft_id: saved.draft_id },
      input: { lead_term: parts.lead_term, content_rev: saved.content_rev, part_ids: selected },
    })}>{saved.inclusions.some(row => selected.includes(row.part_id)) ? t.requestAgain : t.request}</button></div>
  </fieldset>;
}

function AssemblyEditor({ parts, saved, draft, valid, onChange, onLoad, original }: DraftProps & {
  parts: Parts; saved: Assembly | null; original?: Assembly | null;
}) {
  const { t, busy: originalBusy, allowed, active, run, refresh } = useExtension();
  const scope = useRequirement();
  const busy = originalBusy || Boolean(scope?.panel.busy);
  const rechecking = useRechecking();
  const [choices, setChoices] = useState<Selection[]>(() => saved?.selections ?? []);
  const [confirmation, setConfirmation] = useState<string | null>(null);
  const now = useClock(saved ? [Date.parse(saved.expires_at), ...saved.inclusions.map(i => Date.parse(i.expires_at))] : []);
  const expired = Boolean(saved && Date.parse(saved.expires_at) <= now);
  const input = valid ? assemblyInput(parts, draft, choices) : null;
  const matching = !scope || !saved || boundProof(scope, now);
  const same = Boolean(saved && sameContent(saved, input) && matching);
  const bound = valid ? boundSubmission(saved, parts, draft, choices, now) : null;
  const patch = scope && saved && (!matching || !bound || !input || !deliveryBody(scope,
    { ...input.draft, extensions: { ...input.draft.extensions, ...bound } }, now)) ? null : bound;
  const canEdit = active("parts") && !expired && (scope ? Boolean(activeProof(scope, now)
    && scope.panel.client.can(saved ? "required.edit" : "required.assembly")) : allowed(saved ? "assembly.edit" : "assembly.create"));
  const abandon = scope ? original && original.draft_id === saved?.draft_id && original.content_rev === saved.content_rev ? original : null : saved;
  const requiresConfirmation = Boolean(!same && saved?.inclusions.some(i => i.state === "agreed" || i.state === "proposed"));
  const binding = requiresConfirmation && input ? JSON.stringify([input, saved?.version, saved?.inclusions, scope?.proof?.proof_ref]) : null;
  const confirmedEdit = Boolean(binding && binding === confirmation);
  function edit(next: Selection[]) {
    setChoices(next);
    setConfirmation(null);
  }
  function update(id: string, next: Selection | null) {
    if (!next) return edit(choices.filter(p => p.part_id !== id));
    edit(choices.some(p => p.part_id === id) ? choices.map(row => row.part_id === id ? next : row) : [...choices, next]);
  }
  async function save() {
    if (rechecking || !input || same || !canEdit || (requiresConfirmation && !confirmedEdit)) return;
    if (scope) return saveAssembly(scope, parts, saved, input);
    await run(saved ? {
      kind: "assembly.edit", target: { draft_id: saved.draft_id }, condition: "A" + saved.version, input,
    } : {
      kind: "assembly.create", target: { item_id: parts.item_id }, condition: parts.revision, input,
    });
  }
  return <>
    <Report patch={{ ...draft.extensions, ...patch }} onChange={onChange} valid={Boolean(patch)} />
    <section className="cw-stack cw-inset" aria-label={t.assembly}>
      <div className="cw-row cw-between">
        <h3>{t.assembly} · {t.currentVersion} {parts.next_version}</h3>
        <button className="cw-link" type="button" disabled={busy} onClick={() => { refresh(); scope?.panel.refresh(); }}>{t.refreshParts}</button>
      </div>
      <p>{t.noCopy}</p>
      {saved && <div className="cw-stack">
        <div className="cw-row">
          <span className="cw-badge">{t[saved.state]}</span>
          <span className="cw-code">{t.draftId} {saved.draft_id}</span>
          <span>{t.revision} {saved.content_rev}</span>
          <span>{t.expires} <DateStamp value={saved.expires_at} /></span>
        </div>
        <div className="cw-row">
          {!expired && <button type="button" className="cw-button" disabled={busy} onClick={() => {
            edit(saved.selections);
            onLoad(saved.draft);
          }}>{t.loadDraft}</button>}
          {abandon && allowed("assembly.abandon") && <ConfirmAction label={t.abandon} confirm={t.confirmAbandon} disabled={rechecking} onConfirm={() => run({
            kind: "assembly.abandon", target: { draft_id: abandon.draft_id }, condition: "A" + abandon.version,
            input: { lead_term: parts.lead_term, content_rev: abandon.content_rev },
          })}>{t.abandonWarning}</ConfirmAction>}
        </div>
        {scope && !matching && <SavedProof scope={scope}/>}
        {!same && !expired && <p className="cw-muted">{t.unsaved} {t.replacesLocal}</p>}
      </div>}
      {expired ? <p role="alert" className="cw-alert">{t.expiredDraft}</p> : <>
        {parts.items.some(part => part.required && !part.candidate?.ranges.length)
          && <p role="status" className="cw-muted">{t.missingParts}</p>}
        {parts.items.map(part => <ChoosePassages
          key={part.part_id + "-" + part.generation + "-" + (part.candidate?.delivery_id ?? "")}
          part={part} choice={choices.find(row => row.part_id === part.part_id)}
          update={next => update(part.part_id, next)} editable={canEdit && !busy} />)}
        {choices.length > 0 && <div className="cw-stack">
          <h4>{t.order}</h4>
          <ol aria-live="polite">
            {choices.map((choice, index) => {
              const grant = saved?.inclusions.find(row => row.part_id === choice.part_id);
              const seat = parts.items.find(p => p.part_id === choice.part_id);
              const state = grant && ["agreed", "proposed"].includes(grant.state) && Date.parse(grant.expires_at) <= now
                ? "expired" : grant?.state;
              return <li className="cw-strip cw-stack" key={choice.part_id}>
                <div className="cw-row">
                  <strong className="cw-grow">{index + 1} · {seat?.requirement}</strong>
                  {canEdit && <Reorder items={choices} index={index} name={seat?.requirement ?? choice.part_id} change={edit} />}
                </div>
                {seat && choice.ranges.map((range, i) => <blockquote key={i} className="cw-plain cw-receipt">
                  {selectionText(seat, range)}
                </blockquote>)}
                {same && <div className="cw-row">
                  <span className="cw-badge">{state ? t[state] : t.noRequest}</span>
                  {grant && <span className="cw-muted">{t.expires} <DateStamp value={grant.expires_at} /></span>}
                </div>}
              </li>;
            })}
          </ol>
          <p className="cw-muted">{t.consentWarning}</p>
          {canEdit && !same && <>
            {!input && <p className="cw-muted">{t.saveHelp}</p>}
            {binding && <Check checked={confirmedEdit} onChange={checked => setConfirmation(checked ? binding : null)}>
              {t.reviewChanges}
            </Check>}
            <div><button type="button" className="cw-button" disabled={!input || busy || rechecking || (requiresConfirmation && !confirmedEdit)}
              onClick={save}>{t.saveDraft}</button></div>
          </>}
          {saved && same && <>
            {scope ? active("parts") && <RequiredConsent key={saved.version} scope={scope} parts={parts}/>
              : <ConsentRequest key={saved.version} saved={saved} parts={parts} now={now} />}
            {!patch && <p className="cw-muted" role="status">{t.waitAccepted}</p>}
          </>}
        </div>}
      </>}
    </section>
  </>;
}

export function AssignmentDraft(props: DraftProps) {
  const { item, work, draft, onChange, valid } = props;
  const scope = useRequirement();
  const { t, caps } = useExtension();
  const enabled = caps.features.includes("parts");
  const root = "/items/" + encodeURIComponent(item.item_id);
  const bound = item.item_id === work.item_id && item.revision === work.revision && item.state === "working" && !item.frozen
    && item.terms.some(term => term.mine && term.slot === "L" && term.term_id === work.lead_term);
  const view = useRead(enabled && bound ? root + "/parts" : null, Parts);
  const parts = view.data;
  const source = item.extensions?.parts;
  const fallback = work.extensions?.parts;
  const required = source !== undefined ? source : fallback !== undefined ? fallback : [];
  const declared = source !== undefined || fallback !== undefined;
  const consistent = (source === undefined || fallback === undefined || sameValue(source, fallback))
    && (!item.child || !work.child || sameValue(item.child, work.child));
  const requiredSeats = parts?.items.filter(p => p.required).map(p => ({
    requirement: p.requirement, criterion_ids: p.criterion_ids,
  }));
  const child = item.child ?? work.child;
  const needCurrent = enabled && !child && parts && !parts.child && parts.items.length > 0;
  const current = useRead(needCurrent ? root + "/assemblies/current" : null, CurrentAssembly);
  const invalid = <Report patch={draft.extensions} valid={false} onChange={onChange} />;
  const plain = <Report patch={draft.extensions} valid={valid} onChange={onChange} />;
  if (!enabled) {
    if (!consistent || child || !sameValue(required, [])) return <>{invalid}<p role="alert" className="cw-alert">{t.unavailableParts}</p></>;
    return plain;
  }
  if (!bound || !consistent || !parts) return <>{invalid}<ReadNotice view={view} changed={!bound || !consistent} /></>;
  if (parts.item_id !== item.item_id || parts.lead_term !== work.lead_term || parts.revision !== work.revision
    || (work.next_version && parts.next_version !== work.next_version) || (child && child.link_ref !== parts.child?.link_ref)
    || (item.next_version && parts.next_version !== item.next_version)
    || !partRequirements(required, work.criteria) || (declared && !sameValue(requiredSeats, required))) {
    return <>{invalid}<ReadNotice view={view} changed /></>;
  }
  if (parts.child) {
    const editorKey = JSON.stringify([parts.child.link_ref, draft.summary, draft.findings.map(f => [f.criterion_id, f.evidence])]);
    return <>
      {parts.child.confirmed && <ChildDisclosure child={parts.child} />}
      <AuthorEditor {...{ draft, valid, onChange }} link={parts.child} key={editorKey} />
    </>;
  }
  if (!needCurrent) return plain;
  const loaded = scope ? loadedAssembly(scope, parts) : current.data;
  if (!loaded) return <>{invalid}<ReadNotice view={current} changed={Boolean(scope && !scope.pending)} /></>;
  const saved = loaded.assembly;
  if (loaded.item_id !== item.item_id || loaded.revision !== parts.revision || (saved && (
    saved.target_version !== parts.next_version || saved.draft.findings.length !== work.criteria.length
    || saved.draft.findings.some((finding, i) => finding.criterion_id !== work.criteria[i].id)
    || saved.selections.some(choice => !parts.items.some(seat => seat.part_id === choice.part_id
      && seat.generation === choice.generation && seat.candidate?.delivery_id === choice.delivery_id))
  ))) return <>{invalid}<ReadNotice view={current} changed /></>;
  const key = JSON.stringify([saved?.draft_id, saved?.content_rev, parts.items.map(p => [p.part_id, p.generation, p.candidate?.delivery_id])]);
  return <AssemblyEditor {...props} key={key} parts={parts} saved={saved} original={current.data?.assembly} />;
}
