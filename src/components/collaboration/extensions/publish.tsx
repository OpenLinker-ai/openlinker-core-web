import { useState } from "react";
import type { Brief } from "@/lib/collaboration/contract";
import { fileRequirements, type FileRequirement } from "@/lib/collaboration/extensions/files";
import { normalized, partRequirements, type PartRequirement } from "@/lib/collaboration/extensions/parts";
import { Check, Report, useExtension, type Change, type Patch } from "./shared";

export function RequirementFields({ value, criteria, onChange }: {
  value: PartRequirement; criteria: Brief["criteria"]; onChange: (value: PartRequirement) => void;
}) {
  const { t } = useExtension();
  return <>
    <label className="cw-field">{t.partRequirement}
      <textarea rows={2} value={value.requirement} onChange={event => onChange({ ...value, requirement: event.target.value })} />
    </label>
    <fieldset>
      <legend>{t.criteria}</legend>
      <div>
        {criteria.map(c => <Check key={c.id} checked={value.criterion_ids.includes(c.id)} onChange={checked => {
          const ids = criteria.filter(row => row.id === c.id ? checked : value.criterion_ids.includes(row.id)).map(row => row.id);
          onChange({ ...value, criterion_ids: ids });
        }}>{c.id} · {c.text}</Check>)}
      </div>
    </fieldset>
  </>;
}

export function PublishOptions({ brief, other, onChange }: {
  brief: Brief; other: { patch: Patch; valid: boolean }; onChange: Change;
}) {
  const { t, busy, allowed, active } = useExtension();
  const [parts, setParts] = useState<PartRequirement[]>([]);
  const [rules, setRules] = useState<FileRequirement[]>([]);
  const canAssign = allowed("item.publish") && active("parts");
  const canRequire = allowed("item.publish") && active("files");
  const validParts = !parts.length || (canAssign && partRequirements(parts, brief.criteria));
  const validFiles = !rules.length || (canRequire && fileRequirements(rules, brief.criteria));
  const free = brief.criteria.filter(row => !rules.some(rule => rule.criterion_id === row.id));
  const total = rules.reduce((sum, row) => sum + row.min_count, 0);
  const patch = {
    ...other.patch,
    ...(validParts && parts.length ? { parts: parts.map(row => ({ ...row, requirement: normalized(row.requirement) })) } : {}),
    ...(validFiles && rules.length ? { file_requirements: rules } : {}),
  };
  function editRule(index: number, change: Partial<FileRequirement>) {
    setRules(old => old.map((rule, i) => i === index ? { ...rule, ...change } : rule));
  }
  return <>
    <Report patch={patch} valid={other.valid && validParts && validFiles} onChange={onChange} />
    {(canAssign || canRequire) && <fieldset disabled={busy} className="cw-stack">
      <legend>{t.publishTitle}</legend>
      {(parts.length > 0 || rules.length > 0) && <p className="cw-muted">{t.publishHint}</p>}
      {canAssign && parts.map((entry, index) => <fieldset className="cw-inset" key={index}>
        <legend>{t.part} {index + 1} · {t.required}</legend>
        <RequirementFields value={entry} criteria={brief.criteria} onChange={next => {
          setParts(old => old.map((row, i) => i === index ? next : row));
        }} />
        <div><button type="button" className="cw-button" onClick={() => setParts(old => old.filter((_, i) => i !== index))}>
          {t.removePart}
        </button></div>
      </fieldset>)}
      {!validParts && <p role="status" className="cw-muted">{t.partLimit}</p>}
      {canRequire && rules.map((entry, index) => <div key={index} className="cw-row cw-inset">
        <label className="cw-field cw-grow">{t.criterion}
          <select value={entry.criterion_id} onChange={event => editRule(index, { criterion_id: event.target.value })}>
            {brief.criteria.map(row => <option key={row.id} value={row.id}
              disabled={entry.criterion_id !== row.id && !free.includes(row)}>{row.id} · {row.text}</option>)}
          </select>
        </label>
        <label className="cw-field">{t.fileMinimum}
          <select value={entry.min_count} onChange={event => editRule(index, { min_count: Number(event.target.value) })}>
            {[1, 2, 3, 4, 5].map(n => <option disabled={total - entry.min_count + n > 5} value={n} key={n}>{n}</option>)}
          </select>
        </label>
        <button type="button" className="cw-button" onClick={() => setRules(old => old.filter((_, i) => i !== index))}>
          {t.removeFileRule}
        </button>
      </div>)}
      {(!validFiles || total === 5) && <p className="cw-muted" role="status">{t.fileRuleLimit}</p>}
      <div className="cw-row">
        {canAssign && <button className="cw-button" type="button" disabled={parts.length >= 10}
          onClick={() => setParts(old => [...old, { criterion_ids: [], requirement: "" }])}>{t.addRequired}</button>}
        {canRequire && <button className="cw-button" type="button" disabled={total >= 5 || !free.length}
          onClick={() => setRules(old => [...old, { criterion_id: free[0].id, min_count: 1 }])}>{t.addFileRule}</button>}
      </div>
    </fieldset>}
  </>;
}
