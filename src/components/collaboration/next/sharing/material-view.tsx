import { useEffect, useRef, useState } from "react";
import type { NextClient } from "../client";
import { inspectMaterial, type Inspected, type Material } from "./bytes";
import { Deadline, Fault, part, useExpiredAt, useShare } from "./shared";

export async function readMaterial(client: NextClient, session: string, file: string, signal: AbortSignal, expected?: Material) {
  const value = await client.read("/sessions/" + part(session) + "/materials/" + part(file), signal);
  signal.throwIfAborted();
  const inspected = await inspectMaterial(value, file, expected);
  if (inspected.text === null) {
    const bitmap = await createImageBitmap(new Blob([inspected.bytes], { type: "image/png" }));
    bitmap.close();
  }
  signal.throwIfAborted();
  return inspected;
}

function Picture({ bytes }: { bytes: Uint8Array<ArrayBuffer> }) {
  const { t } = useShare();
  const canvas = useRef<HTMLCanvasElement>(null);
  const [error, fail] = useState(false);
  useEffect(() => {
    const el = canvas.current;
    if (!el) return;
    let closed = false;
    void createImageBitmap(new Blob([bytes], { type: "image/png" })).then(bitmap => {
      try {
        if (closed) return;
        el.width = bitmap.width;
        el.height = bitmap.height;
        const context = el.getContext("2d");
        if (!context) throw Error("image_unavailable");
        context.drawImage(bitmap, 0, 0);
      } finally { bitmap.close(); }
    }).catch(() => { if (!closed) fail(true); });
    return () => { closed = true; el.width = 0; el.height = 0; };
  }, [bytes]);
  if (error) return <Fault>{t.invalidFiles}</Fault>;
  return <canvas ref={canvas} role="img" aria-label={t.png} className="h-auto max-w-full" />;
}

export function MaterialView({ content, index }: { content: Inspected; index: number }) {
  const { t, locale } = useShare();
  const { material, text, bytes } = content;
  const expired = useExpiredAt(material.expires_at);
  if (expired) return <Fault>{t.expired}</Fault>;
  const label = t.ordinal + " " + index;
  return <section className="cw-stack min-w-0" aria-label={label}>
    <div className="cw-row cw-between">
      <strong>{label} · {material.media_type}</strong>
      <span>{material.size.toLocaleString(locale)} {t.bytes}</span>
    </div>
    <p className="cw-code">{t.digest} · <bdi>{material.digest}</bdi></p>
    <div>{t.expires} · <Deadline locale={locale} stamp={material.expires_at} /></div>
    {text === null ? <Picture bytes={bytes} /> :
      <pre className="cw-inset cw-plain max-h-80 overflow-auto" dir="auto" tabIndex={0}>{text}</pre>}
  </section>;
}

export function Materials({ files }: { files: Inspected[] }) {
  return <ol>{files.map((content, index) => <li key={content.material.file_ref} className="cw-strip">
    <MaterialView content={content} index={index + 1} />
  </li>)}</ol>;
}
