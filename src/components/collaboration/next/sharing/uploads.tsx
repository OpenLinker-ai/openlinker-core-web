import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { type Inspected, validMaterials } from "./bytes";
import { MaterialView, readMaterial } from "./material-view";
import { message, type Scope } from "./session-contract";
import { Action, Check, Confirm, Deadline, Fault, readable, ReadState, useExpiredAt, useResource, useShare } from "./shared";
import { readUpload, uploadFiles, validFiles, type Upload, type UploadRef } from "./upload-contract";

const resultSchema = z.strictObject({ proposal_id: z.uuid(), revision: z.literal("Q1") });
type Prepared = { progress: Upload; body?: Inspected };

function Progress({ item }: { item: Upload }) {
  const { t, locale } = useShare();
  const verified = item.chunks.filter(row => row.received);
  return <div className="cw-stack">
    <div className="cw-row cw-between">
      <span className="cw-badge">{item.state === "ready" ? t.uploaded : t.uploading}</span>
      <Deadline stamp={item.expires_at} locale={locale} />
    </div>
    {item.chunks.length > 0 && <div className="cw-row">
      <progress aria-label={t.authorizedChunks} value={verified.length} max={item.chunks.length} />
      <span>{t.authorizedChunks} · {verified.length} / {item.chunks.length}</span>
    </div>}
    <div className="cw-code">{item.media_type} · {item.size.toLocaleString(locale)} {t.bytes}</div>
  </div>;
}

function Resume({ item, start }: { item: Upload; start: (files: File[], resume: Upload) => void }) {
  const { t, client } = useShare();
  const [file, change] = useState<File | null>(null);
  const expired = useExpiredAt(item.expires_at);
  const valid = file && file.size === item.size && file.type === item.media_type;
  if (expired || item.state !== "uploading" || !client.can("proposal.complete")
    || (!item.allowed.includes("proposal.chunk") && !item.allowed.includes("proposal.complete"))) return null;
  return <>
    <label className="cw-field">{t.originalFile}
      <input type="file" accept={item.media_type} onChange={e => {
        change(e.currentTarget.files?.[0] ?? null);
        e.currentTarget.value = "";
      }} />
    </label>
    {file && !valid && <Fault>{t.invalidFiles}</Fault>}
    <div><Action disabled={!valid} onClick={() => { if (file && valid) start([file], item); }}>
      {t.resumeUpload}
    </Action></div>
  </>;
}

function CancelUpload({ item, session, cancel, changed }: {
  item: Upload; session: string; cancel: () => void; changed: () => void;
}) {
  const { run, client, t } = useShare();
  if (!client.can("proposal.cancel") || !item.allowed.includes("proposal.cancel")) return null;
  return <Confirm label={t.cancelUpload} details={<p>{t.cancelImpact}</p>} onConfirm={async () => {
    const current = await readUpload(client, session, { id: item.upload_id, digest: item.digest }, client.signal);
    if (current.revision !== item.revision || !current.allowed.includes("proposal.cancel")) {
      changed();
      return null;
    }
    const done = await run({ kind: "proposal.cancel", target: { upload_id: item.upload_id }, condition: current.revision, input: {} });
    if (done?.closed === true) cancel();
    else changed();
    return done;
  }} />;
}

type Props = {
  scope: Scope; checking: boolean; uploadId?: string; open: (id: string) => void;
  active: boolean; onClear: () => void;
};
export function Uploads({ scope, checking, uploadId, open, active, onClear }: Props) {
  const { client, run, t, locale } = useShare();
  const [text, change] = useState("");
  const [files, choose] = useState<File[]>([]);
  const [refs, setRefs] = useState<UploadRef[]>(() => uploadId ? [{ id: uploadId }] : []);
  const [working, setWorking] = useState(false);
  const [verified, verify] = useState(false);
  const [step, setStep] = useState<Upload | null>(null);
  const [fault, setFault] = useState("");
  const transfer = useRef<AbortController | null>(null);
  const enabled = active && scope.proposal_files && scope.state === "sealed" && scope.members.length > 0
    && scope.role === "proposer" && scope.allowed.includes("proposal.create") && client.can("proposal.create");
  const startable = enabled && scope.allowed.includes("proposal.reserve")
    && ["proposal.reserve", "proposal.chunk", "proposal.complete"].every(kind => client.can(kind));
  useEffect(() => () => transfer.current?.abort(), [client, scope.session_id, scope.audience_ref, enabled]);
  const batch = refs.map(ref => ref.id).sort().join("/");
  const prepared = useResource(!working && batch ? batch : null, async signal => {
    const results = new Map<string, Prepared>();
    for (const ref of refs) {
      const progress = await readUpload(client, scope.session_id, ref, signal);
      const record: Prepared = { progress };
      if (progress.state === "ready" && progress.file_ref && enabled && progress.allowed.includes("proposal.create")) {
        try { record.body = await readMaterial(client, scope.session_id, progress.file_ref, signal); }
        catch { signal.throwIfAborted(); }
      }
      results.set(ref.id, record);
    }
    return results;
  });
  const rows = refs.map(ref => prepared.data?.get(ref.id));
  const earliest = rows.flatMap(row => row ? [row.progress.expires_at, row.body?.material.expires_at ?? row.progress.expires_at] : [])
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const expired = useExpiredAt(earliest);
  const ordered = rows.flatMap(item => item?.body ? [item.body.material] : []);
  const ready = !expired && ordered.length === refs.length && validMaterials(ordered);
  const valid = message.safeParse(text).success;
  if (!startable && !refs.length) return null;
  function reset() {
    setFault("");
    verify(false);
  }
  function start(selected: File[], resume?: Upload) {
    if (transfer.current || !enabled || !validFiles(selected)) { setFault(t.invalidFiles); return; }
    reset();
    setStep(null);
    const controller = new AbortController();
    const signal = AbortSignal.any([client.signal, controller.signal]);
    transfer.current = controller;
    setWorking(true);
    let allocated = Boolean(resume);
    void uploadFiles(selected, {
      scope, client, run, signal, update: (ref, progress) => {
        if (signal.aborted) return;
        allocated = true;
        setRefs(current => current.some(row => row.id === ref.id) ? current : [...current, ref]);
        setStep(progress ?? null);
      },
    }, resume).catch(() => {
      if (!signal.aborted) setFault(allocated ? t.interrupted : t.invalidFiles);
    }).finally(() => {
      if (transfer.current !== controller) return;
      transfer.current = null;
      if (!client.signal.aborted) {
        if (allocated) choose([]);
        setWorking(false);
        setStep(null);
        prepared.reload();
      }
    });
  }
  function remove(id: string) {
    const remaining = refs.filter(row => row.id !== id);
    setRefs(remaining);
    reset();
    if (!remaining.length && uploadId) onClear();
  }
  function move(i: number, offset: number) {
    const reordered = refs.slice();
    const [moved] = reordered.splice(i, 1);
    reordered.splice(i + offset, 0, moved);
    setRefs(reordered);
    reset();
  }
  async function propose() {
    if (!verified || !ready || !valid || !enabled || checking || prepared.checking || !validMaterials(ordered)
      || rows.some(item => !item || !item.progress.allowed.includes("proposal.create") || !readable(item.progress.expires_at))) return;
    const response = await run({
      kind: "proposal.create", condition: scope.revision, target: { session_id: scope.session_id },
      input: { text, file_refs: ordered.map(file => file.file_ref), audience_ref: scope.audience_ref, purpose: "session_input" },
    });
    verify(false);
    const result = resultSchema.safeParse(response);
    if (result.success) { change(""); setRefs([]); open(result.data.proposal_id); }
    else { setFault(t.interrupted); prepared.reload(); }
  }
  return <section className="cw-inset cw-stack">
    <h3>{t.filesTitle}</h3>
    {enabled && <label className="cw-field">{t.fileText}
      <textarea rows={3} value={text} dir="auto" autoComplete="off" disabled={working}
        onChange={e => { change(e.currentTarget.value); verify(false); }} />
    </label>}
    {text && !valid && <Fault>{t.invalidMessage}</Fault>}
    {!refs.length && startable && !working && <>
      <p className="cw-muted">{t.filesHint}</p>
      <label className="cw-field">{t.files}
        <input type="file" multiple accept="text/plain,image/png" onChange={e => {
          const next = Array.from(e.currentTarget.files ?? []);
          e.currentTarget.value = "";
          if (!next.length) return;
          reset();
          choose(validFiles(next) ? next : []);
          if (!validFiles(next)) setFault(t.invalidFiles);
        }} />
      </label>
      {files.map((file, index) => <div className="cw-row cw-between" key={index}>
        <span>{t.ordinal} {index + 1} · {file.type} · {file.size.toLocaleString(locale)} {t.bytes}</span>
        <Action onClick={() => choose(files.filter((_, i) => i !== index))}>{t.remove}</Action>
      </div>)}
      <div><Action disabled={!files.length} onClick={() => start(files)}>{t.upload}</Action></div>
    </>}
    {working && <div className="cw-stack" role="status">{step ? <Progress item={step} /> : t.uploading}</div>}
    {fault && <Fault>{fault}</Fault>}
    {!working && refs.length > 0 && <>
      <ReadState query={prepared} />
      {expired && <Fault>{t.expired}</Fault>}
      {!expired && <ol>{rows.map((record, index) => record && <li className="cw-strip cw-stack" key={record.progress.upload_id}>
        <Progress item={record.progress} />
        {record.body ? <MaterialView content={record.body} index={index + 1} /> :
          record.progress.state === "ready" && enabled && <Fault retry={prepared.reload}>{t.invalidFiles}</Fault>}
        {enabled && <Resume item={record.progress} start={start} />}
        <div className="cw-row">
          {refs.length > 1 && enabled && <>
            <Action disabled={index === 0} onClick={() => move(index, -1)}>{t.moveUp}</Action>
            <Action disabled={index === refs.length - 1} onClick={() => move(index, 1)}>{t.moveDown}</Action>
          </>}
          <CancelUpload key={record.progress.revision} item={record.progress} session={scope.session_id}
            cancel={() => remove(record.progress.upload_id)} changed={() => { reset(); setFault(t.changed); prepared.reload(); }} />
        </div>
      </li>)}</ol>}
      {prepared.data && <div><Action disabled={prepared.checking} onClick={() => { reset(); prepared.reload(); }}>
        {t.checkUpload}
      </Action></div>}
      {!ready && ordered.length === refs.length && !expired && <Fault>{t.invalidFiles}</Fault>}
      {ready && enabled && <>
        <p>{t.fileUse}</p>
        <p>{t.purpose} · {t.inputOnly}</p>
        <p className="cw-muted">{t.retention}</p>
        <Check checked={verified} onChange={verify}>{t.fileConsent}</Check>
        <div><Action primary disabled={!verified || !valid || checking || prepared.checking} onClick={propose}>{t.submitProposal}</Action></div>
      </>}
    </>}
  </section>;
}
