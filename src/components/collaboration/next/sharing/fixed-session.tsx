import { useRef, useState, type ReactNode } from "react";
import { SessionTurns } from "@/components/collaboration/extensions/automation/session-turns";
import { useAutomation } from "@/components/collaboration/extensions/automation/shared";
import type { Proposal, Session, Turn } from "@/lib/collaboration/extensions/automation/sessions";
import { Action, Confirm, Deadline, Fault, focusReturn, PersonName, readable, useExpiredAt, useShare } from "./shared";
import { Audience } from "./audience";
import { SendReview } from "./send-review";
import { FileProposal, FileProposals } from "./file-proposals";
import { InputStatus } from "./input-status";
import { Uploads } from "./uploads";
import { message, sender, sentTurn, validPreview, type Preview, type Scope, type SendInput } from "./session-contract";

type Props = {
  scope: Scope; session: Session; controls: ReactNode; checking: boolean; refresh: () => void; target: Record<string, string>;
};
type TextReview = { input: SendInput; reply: Preview; revision: string; from: string };
type PreviewText = (text: string, from?: { turn: Turn } | { proposal: Proposal }) => Promise<void>;

function Gathering({ scope, session, controls, checking, refresh }: Props) {
  const { client, t, run } = useShare();
  const owner = scope.role === "owner";
  const ready = scope.pending_count === 0 && scope.members.length > 0 && session.state === "active";
  return <>
    <p>{t.memberScope}</p>
    <Audience scope={scope} />
    {controls}
    {owner && <>
      {scope.pending_count > 0 && <p role="status">{t.pendingMembers} · {scope.pending_count}</p>}
      {!scope.members.length && <p className="cw-muted">{t.needMembers}</p>}
      {scope.allowed.includes("fresh.seal") && client.can("fresh.seal") && <Confirm
        key={scope.revision} label={t.seal} disabled={!ready || checking} danger={false}
        details={<p>{t.sealEffect}</p>} onConfirm={async () => {
          const result = await run({ kind: "fresh.seal", target: { session_id: scope.session_id }, condition: scope.revision,
            input: { audience_ref: scope.audience_ref } });
          refresh();
          return result;
        }} />}
    </>}
  </>;
}

function Suggest({ scope, checking }: { scope: Scope; checking: boolean }) {
  const { t } = useShare();
  const work = useAutomation();
  const [value, change] = useState("");
  const valid = message.safeParse(value).success;
  if (!work.can("session.propose") || !scope.allowed.includes("session.propose")) return null;
  return <section className="cw-inset cw-stack">
    <label className="cw-field">{t.suggestion}
      <textarea autoComplete="off" dir="auto" value={value} rows={4} onChange={e => change(e.currentTarget.value)} />
    </label>
    <p className="cw-muted">{t.suggestionHint}</p>
    {value && !valid && <Fault>{t.invalidMessage}</Fault>}
    <div><Action primary disabled={!valid || checking || work.busy} onClick={async () => {
      const done = await work.run({ kind: "session.propose", target: { session_id: scope.session_id }, condition: null,
        input: { text: value, member_id: scope.member_id } });
      if (done) change("");
    }}>{t.suggest}</Action></div>
  </section>;
}

function Suggestion({ row, scope, checking, preview, edit }: {
  row: Proposal; scope: Scope; checking: boolean; preview?: PreviewText; edit: (text: string) => void;
}) {
  const { t, locale } = useShare();
  const work = useAutomation();
  const expired = useExpiredAt(row.expires_at);
  const author = scope.members.find(person => person.member_id === row.member_id && person.role === "proposer");
  const owner = scope.role === "owner";
  if (!author || expired || (!owner && author.member_id !== scope.member_id)) return null;
  return <article className="cw-inset cw-stack">
    <div className="cw-row cw-between">
      <PersonName person={author} />
      <Deadline stamp={row.expires_at} locale={locale} />
    </div>
    <p className="cw-plain" dir="auto">{row.text}</p>
    <div className="cw-row">
      {preview && <>
        <Action primary disabled={checking} focusKey={"suggest-" + row.proposal_id} onClick={() => preview(row.text, { proposal: row })}>
          {t.previewSuggestion}
        </Action>
        <Action onClick={() => edit(row.text)}>{t.separate}</Action>
      </>}
      {work.can("session.withdraw") && scope.allowed.includes("session.withdraw") &&
        <Confirm label={owner ? t.declineSuggestion : t.withdrawSuggestion} disabled={checking || work.busy}
          details={<p>{t.noRun}</p>} onConfirm={() => work.run({ kind: "session.withdraw", condition: row.version,
            target: { session_id: scope.session_id, proposal_id: row.proposal_id }, input: {} })} />}
    </div>
  </article>;
}

function canPreview(scope: Scope, session: Session) {
  return session.state === "active" && session.role === "owner" && scope.members.length > 0 && !scope.pending_count
    && scope.allowed.includes("fresh.preview") && scope.allowed.includes("fresh.send");
}

function activeInput(input: SendInput, session: Session, scope: Scope) {
  if (input.proposal_ref !== null) {
    return !input.origin_turn && session.proposals.some(row => row.proposal_id === input.proposal_ref
      && row.text === input.message && readable(row.expires_at));
  }
  return !input.origin_turn || scope.resendable_turns.includes(input.origin_turn);
}

export function FixedSession(props: Props) {
  return props.scope.state === "gathering" ? <Gathering {...props} /> : <Sealed {...props} />;
}

function Sealed({ session, scope, controls, checking, refresh, target }: Props) {
  const { client, run, t, busy } = useShare();
  const work = useAutomation();
  const [draft, setDraft] = useState("");
  const [separate, setSeparate] = useState(false);
  const [review, setReview] = useState<TextReview | null>(null);
  const [error, setError] = useState(false);
  const [sent, setSent] = useState("");
  const [status, setStatus] = useState(target.turn_id ?? "");
  const [uploadId, setUpload] = useState(target.upload_id);
  const [fileProposal, openProposal] = useState(() => target.proposal_id
    && !session.proposals.some(row => row.proposal_id === target.proposal_id) ? target.proposal_id : "");
  const editor = useRef<HTMLTextAreaElement>(null);
  const active = session.state === "active";
  const files = client.available("proposal_files") && scope.role !== "observer";
  const canSend = client.can("fresh.preview") && client.can("fresh.send") && canPreview(scope, session);
  const valid = message.safeParse(draft).success;
  const subject = { session_id: scope.session_id };
  const suggestion = session.proposals.find(row => row.proposal_id === review?.input.proposal_ref);
  const expired = useExpiredAt(suggestion?.expires_at);
  const preview: PreviewText = async (text, from) => {
    const turn = from && "turn" in from ? from.turn : null;
    const proposal = from && "proposal" in from ? from.proposal : null;
    const input = { message: text, origin_turn: turn?.turn_id ?? null, proposal_ref: proposal?.proposal_id ?? null };
    if (checking || !canSend || !message.safeParse(text).success || !activeInput(input, session, scope)
      || (turn && (turn.input !== text || turn.files.some(file => file.kind === "attachment")))) return;
    setError(false);
    const result = await run({ kind: "fresh.preview", target: subject, condition: scope.revision, input });
    const reply = sender.safeParse(result).data;
    if (!reply || !validPreview(scope, reply, text, [])) { setError(true); return; }
    const origin = turn ? "resend-" + turn.turn_id : proposal ? "suggest-" + proposal.proposal_id : "fresh-preview";
    setReview({ reply, input, revision: scope.revision, from: origin });
  };
  function edit(text: string) {
    setDraft(text);
    setSeparate(true);
    editor.current?.focus();
  }
  if (status) return <InputStatus scope={scope} turn={status} back={() => setStatus("")} />;
  if (files && fileProposal) return <FileProposal scope={scope} id={fileProposal} back={() => openProposal("")}
    confirmed={turn => { setSent(turn); openProposal(""); refresh(); }} checking={checking} active={active} />;
  if (review) return <SendReview reply={review.reply} scope={scope} text={review.input.message} checking={checking}
    current={canSend && scope.revision === review.revision && !expired && activeInput(review.input, session, scope)}
    back={() => { setReview(null); focusReturn(review.from); }} submit={async () => {
      if (!activeInput(review.input, session, scope)) { setReview(null); setError(true); return; }
      const result = await run({ kind: "fresh.send", target: subject, condition: review.revision,
        input: { ...review.input, preview_ref: review.reply.preview_ref } });
      setReview(null);
      const row = sentTurn.safeParse(result).data;
      if (row && row.session_id === scope.session_id && row.turn_id !== review.input.origin_turn) {
        setSent(row.turn_id);
        if (!review.input.origin_turn && !review.input.proposal_ref) { setDraft(""); setSeparate(false); }
      } else setError(true);
      refresh();
    }}>
    {review.input.origin_turn && <p>{t.resendHint}</p>}
    {suggestion && <p>{t.proposer} · <bdi className="cw-code">{suggestion.member_id}</bdi></p>}
  </SendReview>;
  return <>
    <Audience scope={scope} />
    {error && <Fault>{t.invalidPreview}</Fault>}
    {sent && <div className="cw-row" role="status">
      <span>{t.newTurn}</span><Action onClick={() => setStatus(sent)}>{t.status}</Action>
    </div>}
    <fieldset className="cw-stack min-w-0" disabled={busy || work.busy}>
      <div className="cw-layout">
        <div className="cw-stack">
          {canSend && <section className="cw-inset cw-stack">
            <label className="cw-field">{t.privateText}
              <textarea ref={editor} dir="auto" autoComplete="off" value={draft} rows={4} onChange={e => setDraft(e.currentTarget.value)} />
            </label>
            {separate && <p>{t.separateHint}</p>}
            {draft && !valid && <Fault>{t.invalidMessage}</Fault>}
            <div><Action primary disabled={!valid || checking} focusKey="fresh-preview" onClick={() => preview(draft)}>{t.previewSend}</Action></div>
          </section>}
          {active && scope.role === "proposer" && <Suggest scope={scope} checking={checking} />}
          {files && scope.role === "proposer" && <Uploads active={active} checking={checking} scope={scope} uploadId={uploadId}
            open={id => { setUpload(""); openProposal(id); }} onClear={() => setUpload("")} />}
          {session.proposals.length > 0 && <section className="cw-stack">
            <h3>{work.copy.proposals}</h3>
            {session.proposals.map(row => <Suggestion key={row.proposal_id + row.version}
              row={row} scope={scope} checking={checking} preview={canSend ? preview : undefined} edit={edit} />)}
          </section>}
          {files && <FileProposals scope={scope} open={openProposal} />}
          <SessionTurns session={session} fixed={turn => <>
            <Action onClick={() => setStatus(turn.turn_id)}>{t.status}</Action>
            {canSend && turn.input && scope.resendable_turns.includes(turn.turn_id)
              && !turn.files.some(file => file.kind === "attachment")
              && <Action disabled={checking} focusKey={"resend-" + turn.turn_id} onClick={() => preview(turn.input!, { turn })}>{t.previewResend}</Action>}
          </>} />
        </div>
        {controls}
      </div>
    </fieldset>
  </>;
}
