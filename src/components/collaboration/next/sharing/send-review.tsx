import type { ReactNode } from "react";
import { Action, Deadline, Fault, Screen, useExpiredAt, useShare } from "./shared";
import { Audience } from "./audience";
import { validPreview, type Preview, type Scope } from "./session-contract";
import type { Material } from "./bytes";

export function SendReview({ reply, scope, text, files = [], current, checking, submit, back, children }: {
  reply: Preview; scope: Scope; text: string; files?: Material[]; current: boolean; checking: boolean;
  submit: () => Promise<void>; back: () => void; children?: ReactNode;
}) {
  const { t, locale, busy } = useShare();
  const expired = useExpiredAt(reply.expires_at);
  const expiredFile = useExpiredAt(files.map(file => file.expires_at).sort((a, b) => Date.parse(a) - Date.parse(b))[0]);
  const valid = current && !expired && !expiredFile && validPreview(scope, reply, text, files);
  return <Screen title={t.sendReview} back={() => { if (!busy) back(); }}>
    {!valid ? <Fault>{t.invalidPreview}</Fault> : <>
      <p className="cw-plain cw-panel" dir="auto">{reply.display.message}</p>
      {children}
      <Audience scope={scope} />
      {files.length > 0 && <>
        <p>{t.purpose} · {t.inputOnly}</p>
        <p>{t.retention}</p>
        <p>{t.adoptWarning}</p>
      </>}
      <p>{t.ownerWarning}</p>
      <div>{t.previewUntil} <Deadline stamp={reply.expires_at} locale={locale} /></div>
    </>}
    <div className="cw-row">
      {valid && <Action primary disabled={checking} onClick={async () => {
        if (!validPreview(scope, reply, text, files)) { back(); return; }
        await submit();
      }}>{files.length ? t.adoptOnce : t.confirmRun}</Action>}
      <Action onClick={back}>{t.back}</Action>
    </div>
  </Screen>;
}
