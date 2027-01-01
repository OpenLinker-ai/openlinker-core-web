import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Artifacts } from "@/components/collaboration/next/sharing/artifacts";
import { SourceEntry } from "@/components/collaboration/next/sharing/entry";
import { proposalCommand, sharedText, Turns, validSessionFiles, type Proposal, type Session, type Turn } from "@/lib/collaboration/extensions/automation/sessions";
import { asFailure } from "@/lib/collaboration/wire";
import { clean } from "@/lib/collaboration/extensions/automation/shared";
import { Button, Confirm, Field, Json, Pager, Status, Time, statusName, useAutomation, useExpired, usePage, usePrivateCore } from "./shared";

function SessionFile({ file, sessionId, turnId }: { file: Turn["files"][number]; sessionId: string; turnId: string }) {
  const { copy, client, identify } = useAutomation();
  const [error, setError] = useState(false);
  const download = useRef<AbortController | null>(null);
  useEffect(() => () => download.current?.abort(), [client, sessionId, turnId, file.file_id]);
  async function fetchFile() {
    const request = new AbortController();
    download.current = request;
    setError(false);
    try {
      const path = "/sessions/" + encodeURIComponent(sessionId) + "/turns/" + encodeURIComponent(turnId)
        + "/files/" + encodeURIComponent(file.file_id);
      const bytes = await client.binary(path, request.signal);
      if (request.signal.aborted) return;
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = file.name.replace(/[/\\\u202a-\u202e\u2066-\u2069]/gu, "_");
        link.click();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch (reason) {
      if (!request.signal.aborted) {
        identify?.(asFailure(reason));
        setError(true);
      }
    }
  }
  return <div className="cw-stack">
    <Button onClick={fetchFile}>{copy.download} · <bdi>{file.name}</bdi></Button>
    {file.kind === "artifact" && <Artifacts sessionId={sessionId} turnId={turnId} file={file} />}
    {error && <span className="cw-alert" role="alert">{copy.downloadError}</span>}
  </div>;
}

type TimelineProps = { session: Session; fixed?: (turn: Turn) => ReactNode };

function Timeline({ session, turns, fixed }: TimelineProps & { turns: Turn[] }) {
  const { copy, run, can } = useAutomation();
  const resend = !fixed && session.role === "owner" && session.shareable && session.state === "active" && can("session.resend");
  return <ol>
    {turns.map(turn => <li key={turn.turn_id} className="cw-strip cw-stack">
      <div className="cw-row cw-muted">
        <Time value={turn.created_at} />
        <span className="cw-badge">{statusName(copy, turn.status)}</span>
      </div>
      {turn.input && <div className="cw-inset">
        <strong>{copy.message}</strong><p className="cw-plain" dir="auto">{turn.input}</p>
      </div>}
      {turn.output && <div>
        <strong>{copy.response}</strong><p className="cw-plain" dir="auto">{turn.output}</p>
      </div>}
      {turn.activity.length > 0 && <details open={!turn.finished_at}>
        <summary>{copy.activity}</summary>
        <ol>{turn.activity.map((activity, i) => <li key={i} className="cw-plain" dir="auto">
          {activity.text ?? statusName(copy, activity.kind)}
        </li>)}</ol>
      </details>}
      {turn.files.length > 0 && <div className="cw-row">
        {turn.files.map(file => <SessionFile key={file.file_id} sessionId={session.session_id} turnId={turn.turn_id} file={file} />)}
      </div>}
      <div className="cw-row">
        {session.role === "owner" && <Artifacts sessionId={session.session_id} turnId={turn.turn_id} />}
        {!fixed && session.role === "owner" && turn.input && !turn.files.some(file => file.kind === "attachment")
          && <SourceEntry sessionId={session.session_id} turnId={turn.turn_id} />}
        {fixed?.(turn)}
      </div>
      {resend && turn.input && !turn.files.some(file => file.kind === "attachment") && <Confirm label={copy.resend} action={copy.confirmResend} onConfirm={() => run({
        kind: "session.resend", target: { session_id: session.session_id, turn_id: turn.turn_id }, condition: null, input: {},
      })}>
        <p>{copy.newTurnHint} {copy.asOwner}</p>
        <Json value={{ message: turn.input }} />
      </Confirm>}
    </li>)}
  </ol>;
}

function Compose({ session }: { session: Session }) {
  const { copy, can, run, identify, busy, locale } = useAutomation();
  const api = usePrivateCore();
  const [message, setMessage] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [selection, setSelection] = useState(0);
  const [invalid, setInvalid] = useState(false);
  const [failure, setFailure] = useState(false);
  const [progress, setProgress] = useState(0);
  const upload = useRef<AbortController | null>(null);
  const hint = useId();
  const target = { session_id: session.session_id };
  const owner = session.role === "owner" && can("session.send");
  const proposer = session.role === "proposer" && session.member_id && can("session.propose");
  useEffect(() => () => upload.current?.abort(), [api, owner, session.session_id]);
  if (session.state !== "active" || (!owner && !proposer)) return null;
  const text = clean(message, 4000);
  const valid = text && sharedText(text);
  const locked = busy || progress > 0;
  function select(next: File[]) {
    const allowed = validSessionFiles(next);
    if (allowed) setFiles(next);
    setInvalid(!allowed);
    setFailure(false);
    setSelection(n => n + 1);
  }
  async function post() {
    if (!valid || locked || upload.current || invalid) return null;
    const urls: string[] = [];
    if (owner && files.length) {
      if (!api || !validSessionFiles(files)) return null;
      const operation = new AbortController();
      upload.current = operation;
      setFailure(false);
      try {
        for (const file of files) {
          setProgress(urls.length + 1);
          const address = await api.upload(file, operation.signal);
          operation.signal.throwIfAborted();
          if (urls.includes(address)) throw new Error("duplicate_attachment");
          urls.push(address);
        }
      } catch (reason) {
        if (!operation.signal.aborted) {
          identify?.(asFailure(reason));
          setFailure(true);
          setSelection(n => n + 1);
        }
        return null;
      } finally {
        upload.current = null;
        if (!operation.signal.aborted) setProgress(0);
      }
    }
    const command = owner
      ? { kind: "session.send", input: { text, reference: null, ...(urls.length ? { file_urls: urls } : {}) } }
      : { kind: "session.propose", input: { text, member_id: session.member_id } };
    const result = await run({ ...command, target, condition: null });
    if (result) {
      setMessage("");
      select([]);
    } else if (files.length) setSelection(n => n + 1);
    return result;
  }
  return <fieldset className="cw-stack" disabled={locked} aria-label={copy.newMessage}>
    <Field label={copy.newMessage} value={message} set={setMessage} multiline invalid={message && !valid ? copy.invalidSharedText : undefined} />
    {owner ? <>
      <label className="cw-field">{copy.attachFiles}
        <input type="file" multiple disabled={!api || locked} aria-invalid={invalid || undefined} aria-describedby={hint}
          onChange={event => {
            const added = Array.from(event.currentTarget.files ?? []);
            event.currentTarget.value = "";
            if (added.length) select([...files, ...added]);
          }} />
      </label>
      <div id={hint} className="cw-muted">{copy.attachmentLimits}</div>
      {invalid && <div className="cw-row">
        <span role="alert" className="cw-alert">{copy.badAttachments}</span>
        <Button onClick={() => select([])}>{copy.clearAttachments}</Button>
      </div>}
      {files.map((file, index) => <div className="cw-row" key={index}>
        <Button disabled={locked} onClick={() => select(files.filter((_, i) => i !== index))}>
          {copy.remove} · <bdi>{file.name}</bdi>
        </Button>
        <span className="cw-muted">{copy.fileSize.replace("{size}", file.size.toLocaleString(locale))}</span>
      </div>)}
      {failure && <p className="cw-alert" role="alert">{copy.uploadFailure}</p>}
      {progress > 0 && <p role="status">{copy.uploadProgress.replace("{n}", String(progress)).replace("{count}", String(files.length))}</p>}
      <Confirm key={selection + ":" + message} label={copy.sendMessage} action={copy.sendConfirm}
        disabled={!valid || invalid || locked || Boolean(files.length && !api)} onConfirm={post}>
        <p>{copy.asOwner}</p>
        {files.length > 0 && <p>{copy.attachmentScope}</p>}
        <Json value={{ message: text }} />
      </Confirm>
    </> : <>
      <p className="cw-muted">{copy.proposeHint}</p>
      <div><Button primary disabled={!valid} onClick={post}>{copy.propose}</Button></div>
    </>}
  </fieldset>;
}

function PendingProposal({ session, proposal }: { session: Session; proposal: Proposal }) {
  const { copy, can, run } = useAutomation();
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState(proposal.text);
  const expired = useExpired(proposal.expires_at);
  const owner = session.role === "owner";
  const changed = message !== proposal.text;
  const text = changed ? clean(message, 4000) : proposal.text;
  const valid = text && sharedText(text);
  const member = session.members.find(m => m.member_id === proposal.member_id);
  if (expired) return <p className="cw-muted">{copy.expired}</p>;
  return <div className="cw-inset cw-stack">
    <div className="cw-row cw-muted">
      <strong>{member?.applicant_ref ?? copy.proposer}</strong>
      <span>{copy.expires} <Time value={proposal.expires_at} /></span>
    </div>
    <p className="cw-plain" dir="auto">{proposal.text}</p>
    {owner && session.state === "active" && can("session.adopt") && (editing ? <>
      {can("session.send") && <Field multiline label={copy.message} value={message} set={setMessage}
        invalid={!valid ? copy.invalidSharedText : undefined} />}
      <p>{copy.asOwner}</p>
      {changed && <p className="cw-muted">{copy.ownMessage}</p>}
      {valid && <Json value={{ message: text }} />}
      <div className="cw-row">
        <Button primary disabled={!valid || (changed && !can("session.send"))} onClick={async () => {
          let command;
          try {
            command = proposalCommand(session, proposal, message);
          } catch {
            setEditing(false);
            return;
          }
          if (await run(command)) setEditing(false);
        }}>{changed ? copy.sendEdited : copy.adopt}</Button>
        <Button onClick={() => { setMessage(proposal.text); setEditing(false); }}>{copy.cancel}</Button>
      </div>
    </> : <div><Button onClick={() => setEditing(true)}>{copy.reviewProposal}</Button></div>)}
    {can("session.withdraw") && <Confirm label={owner ? copy.declineProposal : copy.withdrawProposal} action={copy.confirmWithdrawal}
      onConfirm={() => run({ kind: "session.withdraw", condition: proposal.version,
        target: { session_id: session.session_id, proposal_id: proposal.proposal_id }, input: {} })}>
      <p className="cw-plain">{proposal.text}</p>
    </Confirm>}
  </div>;
}

export function SessionTurns({ session, fixed }: TimelineProps) {
  const { copy } = useAutomation();
  const [history, setHistory] = useState(false);
  const query = usePage(history ? "/sessions/" + encodeURIComponent(session.session_id) + "/turns" : null, Turns);
  return <div className="cw-stack">
    {!fixed && session.proposals.length > 0 && <section className="cw-stack">
      <h3>{copy.proposals}</h3>
      {session.proposals.map(row => <PendingProposal key={row.proposal_id + row.version} session={session} proposal={row} />)}
    </section>}
    <section className="cw-stack">
      <div className="cw-row cw-between">
        <h3>{copy.turns}</h3>
        {(history || session.turns.length >= 20) &&
          <Button onClick={() => setHistory(!history)}>{history ? copy.back : copy.earlierTurns}</Button>}
      </div>
      {history ? <>
        <Status query={query} empty={copy.noTurns} />
        {query.data && <Timeline session={session} turns={[...query.data.items].reverse()} fixed={fixed} />}
        <Pager query={query} />
      </> : session.turns.length ? <Timeline session={session} turns={session.turns} fixed={fixed} /> : <p className="cw-muted">{copy.noTurns}</p>}
      {!fixed && session.state === "active" && <Compose key={session.member_id ?? session.role} session={session} />}
    </section>
  </div>;
}
