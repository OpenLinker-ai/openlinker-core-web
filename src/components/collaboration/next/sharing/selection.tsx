import { useId, useRef, useState } from "react";
import { fromSelection, segmentParts, type Range } from "./coordinates";
import { Action, Fault, useShare } from "./shared";

export function Passage({ text, selected }: { text: string; selected?: Range | null }) {
  if (!selected) return <p dir="auto" className="cw-plain">{text}</p>;
  const [before, marked, after] = segmentParts(text, selected);
  return <p dir="auto" className="cw-plain">{before}<mark>{marked}</mark>{after}</p>;
}

export function Selection({ text, label, selected, choose, mask }: {
  text: string; label: string; selected?: Range | null;
  choose: (selection: Range | null) => void; mask?: (range: Range) => void;
}) {
  const { t } = useShare();
  const ref = useRef<HTMLTextAreaElement>(null);
  const hint = useId();
  const [error, setError] = useState(false);
  function pick(redact = false, all = false) {
    const field = ref.current;
    if (!field || field.value !== text) return;
    try {
      const range = fromSelection(text, all ? 0 : field.selectionStart, all ? text.length : field.selectionEnd);
      setError(false);
      if (redact) mask?.(range);
      else choose(range);
    } catch {
      if (!redact) choose(null);
      setError(true);
      field.focus();
    }
  }
  return <div className="cw-stack">
    <label className="cw-field">{label}
      <textarea ref={ref} value={text} readOnly dir="auto" spellCheck={false} autoComplete="off"
        aria-describedby={hint} rows={Math.max(3, Math.min(12, text.split("\n").length + Math.ceil(text.length / 60)))} />
    </label>
    <p id={hint} className="cw-muted">{t.selectionHint}</p>
    <div className="cw-row">
      <Action onClick={() => pick()}>{t.useSelection}</Action>
      {mask && <>
        <Action onClick={() => pick(false, true)}>{t.fullText}</Action>
        <Action disabled={!selected} onClick={() => pick(true)}>{t.mask}</Action>
      </>}
    </div>
    {error && <Fault>{t.invalidRange}</Fault>}
    {selected && <div className="cw-row" role="status">
      <span className="cw-badge">{t.selected} [{selected.start}, {selected.end})</span>
      {!mask && <mark dir="auto" className="cw-plain">{segmentParts(text, selected)[1]}</mark>}
    </div>}
  </div>;
}
