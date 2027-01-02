import { useEffect, useState } from "react";
import { useRead } from "@/components/collaboration/context";
import type { DeliveryDraft, Item, Work } from "@/lib/collaboration/contract";
import {
  FileRefs, FileRequirements, Upload, UploadPage, filePatch, fileRef, fileRequirements, uploadPath, usableFile, type FileRef,
} from "@/lib/collaboration/extensions/files";
import { sameValue } from "@/lib/collaboration/extensions/parts";
import { FileDetails } from "./evidence";
import { Check, ConfirmAction, DateStamp, ReadNotice, Reorder, useClock, useExtension } from "./shared";
import { NewUpload, ResumeUpload, TransferNotice, useUpload } from "./upload";

type DraftProps = { item: Item; work: Work; draft: DeliveryDraft; onLoad: (draft: DeliveryDraft) => void };
const week = 7 * 86400000;

function loadRefs(draft: DeliveryDraft) {
  const refs = FileRefs.safeParse(draft.extensions.files === undefined ? [] : draft.extensions.files);
  return refs.success ? refs.data : null;
}

function UploadStatus({ file, now }: { file: Upload; now: number }) {
  const { t } = useExtension();
  const sending = file.status === "reserved" || file.status === "uploaded";
  const deadline = sending ? file.upload_until : file.status === "scanning" ? file.scan_until : file.ready_until;
  const state = deadline && Date.parse(deadline) <= now
    ? file.status === "scanning" ? "rejected" : "expired" : file.status;
  return <div className="cw-row">
    <span className="cw-badge">{t[state]}</span>
    {sending && <span>{t.progress} {file.received.length} / {file.chunk_count}</span>}
    {deadline && <span className="cw-muted">
      {sending ? t.uploadUntil : file.status === "scanning" ? t.scanUntil : t.readyUntil} <DateStamp value={deadline} />
    </span>}
  </div>;
}

function LastUpload({ itemId, fileId, targetVersion }: { itemId: string; fileId: string; targetVersion: number }) {
  const { t } = useExtension();
  const view = useRead(uploadPath(itemId, fileId), Upload);
  const file = view.data;
  if (!file) return <ReadNotice view={view} />;
  if (file.item_id !== itemId || file.file_id !== fileId || file.target_version !== targetVersion) {
    return <ReadNotice view={view} changed />;
  }
  return <p role="status" className="cw-muted">{file.name} · {t[file.status]}</p>;
}

function UploadRow({ file, transfer, now, dueAt, selected, toggle, reorder }: {
  file: Upload; transfer: ReturnType<typeof useUpload>; now: number; dueAt: string | null;
  selected: FileRef[]; toggle: (checked: boolean) => void; reorder: (refs: FileRef[]) => void;
}) {
  const { t, allowed, run } = useExtension();
  const usable = usableFile(file, now, dueAt);
  const index = selected.findIndex(row => row.file_id === file.file_id);
  const pending = file.status === "uploaded" || file.status === "reserved";
  const open = (pending && Date.parse(file.upload_until) > now)
    || (file.status === "scanning" && file.scan_until && Date.parse(file.scan_until) > now)
    || (file.status === "ready" && file.ready_until && Date.parse(file.ready_until) > now);
  async function cancel() {
    const outcome = await run({
      kind: "file.cancel", target: { item_id: file.item_id, file_id: file.file_id }, condition: "U" + file.version,
      input: { upload_generation: file.upload_generation },
    });
    if (outcome?.status === "canceled") toggle(false);
  }
  return <article className="cw-stack cw-strip">
    <FileDetails file={file} />
    <UploadStatus file={file} now={now} />
    {pending && open && <ResumeUpload file={file} transfer={transfer} />}
    {file.status === "ready" && !usable && open && <p className="cw-alert">{t.invalidExpiry}</p>}
    <div className="cw-row cw-between">
      {usable && <Check checked={index >= 0} onChange={toggle}>
        {index >= 0 ? index + 1 + " · " : ""}{t.choose} {file.name}
      </Check>}
      {usable && <Reorder index={index} items={selected} name={file.name} change={reorder} />}
      {open && allowed("file.cancel") && <ConfirmAction label={t.cancelUpload} confirm={t.confirmCancel} onConfirm={cancel}>
        <strong className="cw-plain">{file.name}</strong><p>{t.cancelWarning}</p>
      </ConfirmAction>}
    </div>
  </article>;
}

export function useDeliveryFiles({ item, work, draft, onLoad }: DraftProps) {
  const { t, caps, features, allowed, busy } = useExtension();
  const [selected, setSelected] = useState(() => loadRefs(draft));
  const itemId = item.item_id;
  const targetVersion = work.next_version ?? item.next_version ?? 0;
  const dueAt = item.brief.due_at;
  const enabled = caps.features.includes("files");
  const source = item.extensions?.file_requirements;
  const fallback = work.extensions?.file_requirements;
  const parsed = FileRequirements.safeParse(source !== undefined ? source : fallback !== undefined ? fallback : []);
  const requirements = parsed.data ?? [];
  const consistent = parsed.success && fileRequirements(requirements, work.criteria)
    && (source === undefined || fallback === undefined || sameValue(source, fallback));
  const bound = itemId === work.item_id && item.revision === work.revision && item.state === "working" && !item.frozen
    && item.terms.some(term => term.mine && term.slot === "L" && term.term_id === work.lead_term)
    && targetVersion > 0 && (!item.next_version || item.next_version === targetVersion);
  const path = enabled && bound && consistent ? "/items/" + encodeURIComponent(itemId) + "/files" : null;
  const uploads = useRead(path, UploadPage);
  const files = uploads.data?.items ?? [];
  const transfer = useUpload({ itemId, targetVersion, revision: work.revision, leadTerm: work.lead_term, dueAt }, files);
  const now = useClock(files.flatMap(file => [
    Date.parse(file.expires_at) - week + 1, Date.parse(file.upload_until),
    file.scan_until ? Date.parse(file.scan_until) : 0, file.ready_until ? Date.parse(file.ready_until) : 0,
  ]));
  const scanning = files.some(file => file.status === "scanning" && file.scan_until && Date.parse(file.scan_until) > now);
  const { data, reload } = uploads;
  useEffect(() => {
    if (!scanning || !data) return;
    const timer = setTimeout(reload, 4000);
    return () => clearTimeout(timer);
  }, [scanning, data, reload]);
  function restore(value: DeliveryDraft) {
    setSelected(loadRefs(value));
    onLoad(value);
  }
  const noFiles = selected?.length === 0 && requirements.length === 0;
  const invalid = { valid: false, patch: {}, onLoad: restore };
  if (!consistent) return { ...invalid, board: <p role="alert" className="cw-alert">{t.unknownFiles}</p> };
  if (!enabled) return {
    ...invalid, valid: noFiles, board: noFiles ? null : <p role="alert" className="cw-alert">{t.unavailableFiles}</p>,
  };
  const changed = !bound || files.some(file => file.item_id !== itemId || file.target_version !== targetVersion
    || !work.criteria.some(c => c.id === file.criterion_id));
  if (changed || !uploads.data) return { ...invalid, board: <ReadNotice view={uploads} changed={changed} /> };
  const usable = (selected ?? []).filter(ref => files.some(file => sameValue(fileRef(file), ref) && usableFile(file, now, dueAt)));
  const stale = !selected || selected.length !== usable.length;
  const patch = selected && filePatch({
    selected, files, requirements, criteria: work.criteria, itemId, targetVersion, dueAt, now,
  });
  const criteria = features.finishing.includes("files")
    ? work.criteria.filter(c => requirements.some(rule => rule.criterion_id === c.id)) : work.criteria;
  const canAdd = criteria.length > 0 && ["file.reserve", "file.chunk", "file.complete"].every(allowed);
  function toggle(file: Upload, checked: boolean) {
    setSelected(previous => {
      const others = (previous ?? []).filter(entry => entry.file_id !== file.file_id);
      return checked ? [...others, fileRef(file)] : others;
    });
  }
  const ordered = stale || !selected || selected.length < 2 ? files : [
    ...selected.flatMap(ref => files.filter(file => file.file_id === ref.file_id)),
    ...files.filter(file => !selected.some(ref => ref.file_id === file.file_id)),
  ];
  const board = <section className="cw-stack cw-inset" aria-label={t.fileTitle}>
    <div className="cw-row cw-between">
      <h3>{t.fileTitle} · {t.currentVersion} {targetVersion}</h3>
      <button className="cw-link" type="button" disabled={Boolean(transfer.progress)} onClick={reload}>{t.readUploads}</button>
    </div>
    <p className="cw-muted">{t.fileHint}</p>
    {requirements.length > 0 && <ul>{requirements.map(rule => {
      const count = usable.filter(file => file.criterion_id === rule.criterion_id).length;
      const label = work.criteria.find(row => row.id === rule.criterion_id)?.text;
      return <li key={rule.criterion_id} className="cw-row">
        <strong>{rule.criterion_id} · {label}</strong>
        <span>{t.fileMinimum} {rule.min_count}</span>
        {count < rule.min_count && <span className="cw-badge">{t.remaining} {rule.min_count - count}</span>}
      </li>;
    })}</ul>}
    <TransferNotice transfer={transfer} />
    {transfer.last && !transfer.progress && !files.some(file => file.file_id === transfer.last)
      && <LastUpload key={uploads.data.as_of} itemId={itemId} fileId={transfer.last} targetVersion={targetVersion} />}
    <fieldset className="cw-stack" disabled={busy || Boolean(transfer.progress)}>
      {stale && <div className="cw-row cw-alert" role="alert">
        <span>{t.missingFiles}</span>
        <button type="button" className="cw-button" onClick={() => setSelected(usable)}>{t.clearInvalid}</button>
      </div>}
      {ordered.map(file => <UploadRow key={file.file_id + "-" + file.upload_generation + "-" + file.version}
        {...{ file, now, dueAt, transfer }} selected={selected ?? []} reorder={setSelected} toggle={checked => toggle(file, checked)} />)}
      {canAdd && <NewUpload criteria={criteria} dueAt={dueAt} transfer={transfer} now={now} files={files} />}
    </fieldset>
    {!patch && !stale && <p className="cw-muted" role="status">{t.needsFiles}</p>}
  </section>;
  return { board, patch: patch ?? {}, valid: Boolean(patch && !transfer.progress), onLoad: restore };
}
