import { useEffect, useRef, useState } from "react";
import type { Brief } from "@/lib/collaboration/contract";
import { fileLimit } from "@/lib/collaboration/extensions/evidence";
import {
  Upload, checkFile, fitsStorage, minFileExpiry, reserveFile, transferFile, uploadPath,
} from "@/lib/collaboration/extensions/files";
import { asFailure } from "@/lib/collaboration/wire";
import { useExtension } from "./shared";

type Scope = { itemId: string; targetVersion: number; revision: string; leadTerm: string; dueAt: string | null };
type Progress = { name: string; confirmed: number; count: number };
type Start = { existing: Upload; local?: File } | { local: File; criterion: string; expiresAt: string };
type Issue = "checkFailed" | "tooLarge" | "notOriginal" | "transferFailed" | "fileLimit" | "invalidExpiry" | "rejected";

function sameUpload(a: Upload, b: Upload) {
  return a.item_id === b.item_id && a.file_id === b.file_id && a.upload_generation === b.upload_generation
    && a.sha256 === b.sha256 && a.size === b.size && a.criterion_id === b.criterion_id
    && a.name === b.name && a.expires_at === b.expires_at && a.media_type === b.media_type
    && a.target_version === b.target_version && a.upload_until === b.upload_until;
}

export function useUpload(scope: Scope, files: Upload[]) {
  const { busy, client, run, refresh, identify } = useExtension();
  const [progress, setProgress] = useState<Progress | null>(null);
  const [issue, setIssue] = useState<Issue | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => {
    controller.current?.abort();
    controller.current = null;
  }, []);
  async function start(input: Start) {
    if (busy || controller.current) return;
    const { itemId, revision, leadTerm, targetVersion, dueAt } = scope;
    const { local } = input;
    const abort = new AbortController();
    const { signal } = abort;
    controller.current = abort;
    setIssue(null);
    setProgress({ name: "existing" in input ? input.existing.name : input.local.name, confirmed: 0, count: 0 });
    let checking = true;
    let changed = false;
    try {
      if (local && (local.size < 1 || local.size > fileLimit)) return setIssue("tooLarge");
      if (!("existing" in input) && !fitsStorage([...files.map(file => file.size), input.local.size])) return setIssue("fileLimit");
      const checked = local ? await checkFile(local) : null;
      signal.throwIfAborted();
      checking = false;
      let file: Upload;
      if ("existing" in input) {
        const original = input.existing;
        if (checked && (checked.sha256 !== original.sha256 || checked.size !== original.size
          || checked.media_type !== original.media_type)) return setIssue("notOriginal");
        file = await client.read(uploadPath(itemId, original.file_id), Upload, signal);
        if (!sameUpload(original, file)) throw new Error("mismatch");
      } else {
        if (!checked || !Number.isFinite(Date.parse(input.expiresAt))
          || Date.parse(input.expiresAt) < minFileExpiry(Date.now(), dueAt)) return setIssue("invalidExpiry");
        changed = true;
        const result = await run(reserveFile({
          itemId, revision, leadTerm, targetVersion, criterionId: input.criterion, expiresAt: input.expiresAt, file: checked,
        }), { refresh: false });
        signal.throwIfAborted();
        if (!result || result.item_id !== itemId || typeof result.file_id !== "string") throw new Error("unconfirmed");
        file = await client.read(uploadPath(itemId, result.file_id), Upload, signal);
        if (file.item_id !== itemId || file.file_id !== result.file_id || file.target_version !== targetVersion
          || file.upload_generation !== result.upload_generation || file.version !== result.version || file.status !== "reserved"
          || file.chunk_count !== result.chunk_count || file.criterion_id !== input.criterion || file.name !== checked.name
          || file.size !== checked.size || file.media_type !== checked.media_type || file.sha256 !== checked.sha256
          || Date.parse(file.expires_at) !== Date.parse(input.expiresAt)
          || Date.parse(file.upload_until) !== Date.parse(String(result.upload_until))) throw new Error("mismatch");
      }
      signal.throwIfAborted();
      if (Date.parse(file.upload_until) <= Date.now() || file.target_version !== targetVersion) throw new Error("expired");
      changed = true;
      setLast(file.file_id);
      const onProgress = (confirmed: number) => setProgress({ name: file.name, confirmed, count: file.chunk_count });
      onProgress(file.received.length);
      const completed = await transferFile({
        client, file, bytes: checked?.bytes, signal, onProgress, run: command => run(command, { refresh: false }),
      });
      if (completed.status === "rejected") setIssue("rejected");
      return true;
    } catch (error) {
      if (!signal.aborted) {
        if (!checking) identify?.(asFailure(error));
        setIssue(checking ? "checkFailed" : "transferFailed");
      }
    } finally {
      if (controller.current === abort) {
        controller.current = null;
        setProgress(null);
        if (changed) refresh();
      }
    }
  }
  return { progress, issue, last, start, pause: () => controller.current?.abort() };
}

type Uploader = ReturnType<typeof useUpload>;

export function TransferNotice({ transfer }: { transfer: Uploader }) {
  const { t } = useExtension();
  const { progress, issue, pause } = transfer;
  if (!progress) return issue ? <p role="alert" className="cw-alert">{t[issue]}</p> : null;
  return <div className="cw-row">
    <span role="status">{t.uploading} · {progress.name}</span>
    {progress.count > 0 && <label className="cw-row">
      {t.progress} {progress.confirmed} / {progress.count}
      <progress value={progress.confirmed} max={progress.count} />
    </label>}
    <button type="button" className="cw-button" onClick={pause}>{t.stopUpload}</button>
  </div>;
}

const types = ".txt,text/plain,.png,image/png";

export function NewUpload({ criteria, dueAt, transfer, now, files }: {
  criteria: Brief["criteria"]; dueAt: string | null; transfer: Uploader; now: number; files: Upload[];
}) {
  const { t } = useExtension();
  const [criterion, setCriterion] = useState(criteria[0].id);
  const [expiry, setExpiry] = useState(() => new Date(minFileExpiry(now, dueAt) + 86400000).toISOString().slice(0, 16));
  const [local, setLocal] = useState<File | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const at = Date.parse(expiry + "Z");
  const enough = Number.isFinite(at) && at >= minFileExpiry(now, dueAt);
  const fits = !local || fitsStorage([...files.map(file => file.size), local.size]);
  const valid = enough && fits && criteria.some(row => row.id === criterion);
  async function send() {
    if (!local || !valid) return;
    if (await transfer.start({ local, criterion, expiresAt: new Date(at).toISOString() })) {
      if (picker.current) picker.current.value = "";
      setLocal(null);
    }
  }
  if (files.length >= 5 || files.reduce((sum, file) => sum + file.size, 0) >= 25 * 1048576) {
    return <p className="cw-muted">{t.fileLimit}</p>;
  }
  return <div className="cw-stack cw-strip">
    <div className="cw-grid">
      <label className="cw-field">{t.criterion}
        <select value={criterion} onChange={e => setCriterion(e.target.value)}>
          {criteria.map(row => <option key={row.id} value={row.id}>{row.id} · {row.text}</option>)}
        </select>
      </label>
      <label className="cw-field">{t.fileExpiry}
        <input type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} />
      </label>
    </div>
    <p className="cw-muted">{t.expiryHint}</p>
    {!enough && <p role="alert" className="cw-alert">{t.invalidExpiry}</p>}
    <label className="cw-field">{t.fileLabel}
      <input ref={picker} type="file" accept={types} onChange={e => setLocal(e.target.files?.[0] ?? null)} />
    </label>
    {local && !fits && <p className="cw-alert" role="alert">{local.size > fileLimit || !local.size ? t.tooLarge : t.fileLimit}</p>}
    <div><button type="button" className="cw-button" disabled={!valid || !local} onClick={send}>{t.upload}</button></div>
  </div>;
}

export function ResumeUpload({ file, transfer }: { file: Upload; transfer: Uploader }) {
  const { t, allowed } = useExtension();
  const [local, setLocal] = useState<File | null>(null);
  const complete = file.status === "uploaded" || file.received.length === file.chunk_count;
  if (!allowed("file.complete") || (!complete && !allowed("file.chunk"))) return null;
  return <div className="cw-row">
    {!complete && <label className="cw-field cw-grow">{t.resumeLabel} · {file.name}
      <input type="file" accept={types} onChange={e => setLocal(e.target.files?.[0] ?? null)} />
    </label>}
    <button type="button" className="cw-button" disabled={!complete && !local} onClick={() =>
      void transfer.start({ existing: file, local: complete ? undefined : local ?? undefined })}>
      {complete ? t.finish : t.resume}
    </button>
  </div>;
}
