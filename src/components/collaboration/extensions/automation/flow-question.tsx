import { useState } from "react";
import type { Item, Term } from "@/lib/collaboration/contract";
import { questionCommand, type Flow, type Stage } from "@/lib/collaboration/extensions/automation/flows";
import { clean, isoBefore, parseInput } from "@/lib/collaboration/extensions/automation/shared";
import { Visibility } from "./gates";
import { Button, Field, useAutomation, useExpired } from "./shared";

type Option = { key: number; label: string; input: string };
const emptyOption = (key: number): Option => ({ key, label: "", input: "{}" });

export function QuestionEditor({ flow, stage, item, lead }: {
  flow: Flow; stage: Stage; item: Item; lead: Term;
}) {
  const { copy, run, can } = useAutomation();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState("");
  const [question, setQuestion] = useState("");
  const [evidence, setEvidence] = useState("");
  const [expires, setExpires] = useState("");
  const [options, setOptions] = useState([emptyOption(1)]);
  const [next, setNext] = useState(2);
  const candidates = item.terms.filter(t => !t.mine && t.person_ref !== lead.person_ref);
  const answerer = candidates.find(t => t.term_id === target);
  const until = expires ? expires + "Z" : null;
  const expired = useExpired(until);
  const duplicate = new Set(options.map(o => o.label.normalize("NFC"))).size !== options.length;
  const valid = !duplicate && answerer && clean(question, 1000) && clean(evidence, 1000) && (!until || !expired)
    && options.every(o => clean(o.label, 120) && parseInput(o.input));
  function update(key: number, patch: Partial<Option>) {
    setOptions(options.map(entry => entry.key === key ? { ...entry, ...patch } : entry));
  }
  async function send() {
    if (!can("flow.question") || !valid || (until && !isoBefore(until))) return;
    const command = questionCommand(flow, stage, {
      answer_term: target, question: clean(question, 1000), evidence: clean(evidence, 1000),
      material_until: until ? new Date(until).toISOString() : null,
      options: options.map(o => ({ label: clean(o.label, 120), input: parseInput(o.input) })),
    });
    if (await run(command)) setOpen(false);
  }
  if (!candidates.length) return <p className="cw-muted">{copy.needAnswerer}</p>;
  if (!open) return <div><Button primary onClick={() => setOpen(true)}>{copy.askGate}</Button></div>;
  return <fieldset className="cw-stack">
    <legend>{copy.askGate}</legend>
    <p className="cw-muted">{copy.handwritten}</p>
    <label className="cw-field">{copy.answerer}
      <select required value={answerer?.term_id ?? ""} onChange={e => setTarget(e.target.value)}>
        <option value="">{copy.choose}</option>
        {candidates.map(t => <option key={t.term_id} value={t.term_id}>
          {t.slot} · {t.display_name ?? t.person_ref} · {t.person_ref}
        </option>)}
      </select>
    </label>
    <Visibility executor={lead.person_ref} answerer={answerer?.person_ref} />
    <Field multiline required label={copy.yourQuestion} value={question} set={setQuestion}
      invalid={question && !clean(question, 1000) ? copy.invalidText : undefined} />
    <Field multiline required label={copy.evidence} value={evidence} set={setEvidence}
      invalid={evidence && !clean(evidence, 1000) ? copy.invalidText : undefined} />
    <Field type="datetime-local" label={copy.until} value={expires} set={setExpires}
      invalid={until && expired ? copy.chooseFuture : undefined} />
    {options.map((o, i) => <div key={o.key} className="cw-inset cw-stack">
      <Field required label={copy.option + " " + (i + 1)} value={o.label} set={label => update(o.key, { label })}
        invalid={o.label && !clean(o.label, 120) ? copy.invalidText : undefined} />
      <Field required multiline label={copy.mappedInput + " " + (i + 1) + " · JSON"} value={o.input}
        set={input => update(o.key, { input })} invalid={parseInput(o.input) ? undefined : copy.badInput} />
      {options.length > 1 && <div><Button label={copy.removeOption + " " + (i + 1)}
        onClick={() => setOptions(options.filter(row => row.key !== o.key))}>{copy.removeOption}</Button></div>}
    </div>)}
    {duplicate && <p role="status" className="cw-mark">{copy.duplicateChoice}</p>}
    <div className="cw-row">
      {options.length < 10 && <Button onClick={() => {
        setOptions([...options, emptyOption(next)]);
        setNext(next + 1);
      }}>{copy.addOption}</Button>}
      <Button primary disabled={!valid} onClick={send}>{copy.sendQuestion}</Button>
      <Button onClick={() => setOpen(false)}>{copy.cancel}</Button>
    </div>
  </fieldset>;
}
