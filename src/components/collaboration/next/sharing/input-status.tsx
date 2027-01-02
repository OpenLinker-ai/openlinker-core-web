import { useState } from "react";
import { z } from "zod";
import { Natural, Positive } from "@/lib/collaboration/contract";
import { byteLimit, mediaType } from "./bytes";
import { MaterialView, readMaterial } from "./material-view";
import { Action, part, ReadState, Screen, unique, useResource, useShare } from "./shared";
import type { Scope } from "./session-contract";

const state = z.enum(["confirmed", "withheld", "transferring", "received", "unknown", "terminal"]);
const receipt = z.strictObject({
  session_id: z.uuid(), turn_id: z.uuid(), run_id: z.uuid().nullable(), state,
  items: z.array(z.strictObject({
    index: Natural, media_type: mediaType, size: Positive.max(byteLimit), state,
    confirmed_bytes: Natural, authorized_bytes: Natural, file_ref: z.uuid().nullable(),
  })).max(4),
}).refine(({ items }) => items.every((item, index) => item.index === index
  && (index !== 0 || (item.media_type === "text/plain" && item.file_ref === null))
  && item.confirmed_bytes <= item.authorized_bytes && item.authorized_bytes <= item.size
  && (item.state !== "received" || item.confirmed_bytes === item.size))
  && items.slice(1).reduce((total, item) => total + item.size, 0) <= byteLimit
  && unique(items.filter(item => item.file_ref), item => item.file_ref!));
type Usage = z.infer<typeof receipt>["items"][number];

function SessionCopy({ item, session }: { item: Usage; session: string }) {
  const { client, t } = useShare();
  const [visible, show] = useState(false);
  const body = useResource(visible ? item.file_ref : null, async signal => {
    const data = await readMaterial(client, session, item.file_ref!, signal);
    if (data.material.size !== item.size || data.material.media_type !== item.media_type) throw Error("wrong_content");
    return data;
  });
  return <>
    <div><Action expanded={visible} onClick={() => show(!visible)}>{visible ? t.closePreview : t.copy}</Action></div>
    {visible && <>
      <ReadState query={body} />
      {body.data && <MaterialView content={body.data} index={item.index} />}
    </>}
  </>;
}

export function InputStatus({ scope, turn, back }: { scope: Scope; turn: string; back: () => void }) {
  const { client, t, locale } = useShare();
  const page = useResource(scope.session_id + "/" + turn, async signal => {
    const data = receipt.parse(await client.read("/sessions/" + part(scope.session_id) + "/input-status/" + part(turn), signal));
    if (data.session_id !== scope.session_id || data.turn_id !== turn || (scope.role !== "owner" && data.run_id))
      throw Error("wrong_status");
    return data;
  });
  const data = page.data;
  const label = (name: Usage["state"]) => name === "received" ? t.delivered : t[name];
  return <Screen title={t.status} back={back}>
    <ReadState query={page} />
    {data && <>
      <div className="cw-row cw-between">
        <strong>{label(data.state)}</strong>
        {data.run_id && <a className="cw-button" href={"/run/" + data.run_id}>{t.viewRun}</a>}
      </div>
      <p className="cw-muted">{t.receiptHelp}</p>
      <ol>{data.items.map(item => <li key={item.index} className="cw-strip cw-stack">
        <div className="cw-row cw-between">
          <strong>{item.index ? t.ordinal + " " + item.index : t.content} · {item.media_type}</strong>
          <span className="cw-badge">{label(item.state)}</span>
        </div>
        <div className="cw-row">
          <span>{item.confirmed_bytes === 1 ? t.confirmedByte : t.confirmedBytes.replace("{n}", item.confirmed_bytes.toLocaleString(locale))}</span>
          <span>{item.authorized_bytes === 1 ? t.authorizedByte : t.authorizedBytes.replace("{n}", item.authorized_bytes.toLocaleString(locale))}</span>
          <span>{item.size.toLocaleString(locale)} {t.bytes}</span>
        </div>
        {item.file_ref && <SessionCopy key={item.file_ref} session={scope.session_id} item={item} />}
      </li>)}</ol>
    </>}
    <div className="cw-row">
      <Action onClick={back}>{t.back}</Action>
      {data && <Action disabled={page.checking} onClick={page.reload}>{t.refresh}</Action>}
    </div>
  </Screen>;
}
