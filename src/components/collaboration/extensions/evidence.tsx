import { useEffect, useRef, useState } from "react";
import { useRead } from "@/components/collaboration/context";
import type { Disclosure } from "@/lib/collaboration/contract";
import { validEvidence, type EvidenceFile } from "@/lib/collaboration/extensions/evidence";
import { FileAvailability, deliveryPath, downloadEvidence, matchesEvidence } from "@/lib/collaboration/extensions/files";
import { asFailure } from "@/lib/collaboration/wire";
import { DateStamp, ReadNotice, useClock, useExtension } from "./shared";

type Props = {
  itemId: string;
  deliveryId?: string;
  disclosure: Disclosure;
  onAvailabilityChange?: (ready: boolean) => void;
};

export function FileDetails({ file }: { file: EvidenceFile }) {
  const { t } = useExtension();
  return <div className="cw-stack">
    <div className="cw-row">
      <strong className="cw-plain">{file.name}</strong>
      <span className="cw-badge">{file.criterion_id}</span>
      <span>{file.media_type}</span><span>{file.size} {t.bytes}</span>
      <span>{t.expires} <DateStamp value={file.expires_at} /></span>
    </div>
    <div className="cw-row cw-muted">
      <span>{t.fileId} <span className="cw-code">{file.file_id}</span></span>
      <span>{t.fileVersion} {file.version}</span>
      <span>{t.fingerprint} <span className="cw-code">{file.sha256}</span></span>
    </div>
  </div>;
}

function Download({ itemId, deliveryId, file, failed }: {
  itemId: string; deliveryId: string; file: EvidenceFile; failed: () => void;
}) {
  const { t, client, identify } = useExtension();
  const controller = useRef<AbortController | null>(null);
  const [working, setWorking] = useState(false);
  useEffect(() => () => controller.current?.abort(), []);
  async function save() {
    if (controller.current) return;
    const abort = new AbortController();
    controller.current = abort;
    setWorking(true);
    try {
      const bytes = await downloadEvidence(client, itemId, deliveryId, file, abort.signal);
      abort.signal.throwIfAborted();
      if (Date.parse(file.expires_at) <= Date.now()) throw new Error("expired");
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/octet-stream" }));
      const link = document.createElement("a");
      try {
        const suffix = file.media_type === "image/png" ? ".png" : ".txt";
        link.download = file.name.toLowerCase().endsWith(suffix) ? file.name : file.name + suffix;
        link.href = url;
        document.body.append(link);
        link.click();
      } finally {
        link.remove();
        URL.revokeObjectURL(url);
      }
    } catch (error) {
      if (!abort.signal.aborted) {
        identify?.(asFailure(error));
        failed();
      }
    } finally {
      controller.current = null;
      if (!abort.signal.aborted) setWorking(false);
    }
  }
  return <button type="button" disabled={working} className="cw-button" onClick={save}>
    {working ? t.downloading : t.download} · {file.name}
  </button>;
}

function EvidenceFiles({ itemId, deliveryId, disclosure, onAvailabilityChange, retry }: Props & { retry: () => void }) {
  const { t, caps } = useExtension();
  const [failed, setFailed] = useState<string[]>([]);
  const known = validEvidence(disclosure);
  const files = known ? disclosure.files : [];
  const enabled = caps.features.includes("files");
  const path = deliveryId && files.length && enabled ? deliveryPath(itemId, deliveryId) + "/files" : null;
  const view = useRead(path, FileAvailability);
  const current = deliveryId ? matchesEvidence(files, view.data, itemId, deliveryId) : null;
  const now = useClock(files.map(file => Date.parse(file.expires_at)));
  const ready = known && (!files.length || Boolean(enabled && current && !failed.length
    && current.every(file => file.availability === "available" && Date.parse(file.expires_at) > now)));
  const closed = "status" in disclosure && disclosure.status !== "pending";
  const lost = current?.some(file => Date.parse(file.expires_at) <= now || ["missing", "revoked", "expired"].includes(file.availability));
  useEffect(() => { onAvailabilityChange?.(ready); }, [onAvailabilityChange, ready]);
  if (!known) return <p role="alert" className="cw-alert">{t.unavailable}</p>;
  if (!files.length) return null;
  return <section className="cw-stack" aria-label={t.fileTitle}>
    <div className="cw-row cw-between">
      <h3>{t.fileTitle} · {files.length}</h3>
      {path && <button className="cw-link" type="button" onClick={retry}>{t.readFiles}</button>}
    </div>
    {deliveryId && !enabled && <p role="alert" className="cw-alert">{t.unavailableFiles}</p>}
    {path && !current && <ReadNotice view={view} changed={Boolean(view.data)} />}
    {files.map((file, index) => {
      const live = current?.[index];
      const availability = Date.parse(file.expires_at) <= now ? "expired" : live?.availability;
      const invalid = failed.includes(file.file_id);
      return <article key={file.file_id} className="cw-stack cw-strip">
        <FileDetails file={file} />
        {deliveryId && live && availability && <div className="cw-row">
          <span className="cw-badge">{t[availability === "missing" ? "missingFile" : availability === "revoked" ? "revokedFile" : availability]}</span>
          {invalid ? <p role="alert" className="cw-alert">{t.downloadFailed}</p>
            : availability === "available" && <Download itemId={itemId} deliveryId={deliveryId}
              file={live} failed={() => setFailed(prev => [...prev, file.file_id])} />}
          {live.attention && <span className="cw-alert">{t.attention}</span>}
        </div>}
      </article>;
    })}
    {deliveryId && !ready && (!enabled || view.state !== "loading") && <p role="status" className="cw-muted">
      {closed ? t.historyFiles : lost ? t.lostFiles : t.pauseReview}
    </p>}
  </section>;
}

export function Evidence({ disclosure, ...props }: Props) {
  const { t, epoch } = useExtension();
  const [attempt, setAttempt] = useState(0);
  const contributions = validEvidence(disclosure) ? disclosure.contributions : null;
  return <>
    {!props.deliveryId && (Boolean(contributions?.length) || disclosure.files.length > 0) && <p className="cw-muted">{t.disclosed}</p>}
    {Boolean(contributions?.length) && <section className="cw-stack" aria-label={t.contributions}>
      <h3>{t.contributions}</h3>
      {contributions?.map((entry, i) => <article className="cw-stack cw-strip" key={i}>
        <div className="cw-row">
          <strong>{i + 1} · {entry.criterion_ids.join(" / ")}</strong>
          <span>{t.author} <span className="cw-code">{entry.author_ref}</span></span>
        </div>
        <p className="cw-plain">{t.purpose} · {entry.purpose}</p>
        {entry.segments.map((segment, j) => <blockquote className="cw-plain cw-receipt" key={j}>{segment.text}</blockquote>)}
      </article>)}
    </section>}
    <EvidenceFiles key={JSON.stringify([props.itemId, props.deliveryId, epoch, attempt])} {...props}
      disclosure={disclosure} retry={() => setAttempt(v => v + 1)} />
  </>;
}
