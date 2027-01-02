import { useEffect, useState } from "react";
import { z } from "zod";
import { Button, useAutomation } from "@/components/collaboration/extensions/automation/shared";
import type { Turn } from "@/lib/collaboration/extensions/automation/sessions";
import { asFailure } from "@/lib/collaboration/wire";
import { messages } from "./messages";

const id = z.guid().refine(value => value === value.toLowerCase() && value !== "00000000-0000-0000-0000-000000000000");
const preview = z.strictObject({ file_id: id, name: z.string().min(1), kind: z.literal("artifact"), text: z.string() });
const state = z.enum(["ok", "pending", "incomplete", "invalid_shape", "too_large", "conflict"]);
const path = /^\/api\/v1\/runs\/([0-9a-f-]{36})\/artifacts$/;
const status = z.strictObject({
  items: z.array(z.strictObject({
    item_ref: id, name: z.string().min(1), state, reason: z.enum([...state.options, "unverified_source",
      "missing_id", "not_shared", "missing_tail", "source_changed", "unverified_history"]),
    private_path: z.string().refine(value => id.safeParse(path.exec(value)?.[1]).success).nullable(),
  })).refine(items => items.length === new Set(items.map(row => row.item_ref)).size),
});

function useArtifact<S extends z.ZodType>(url: string, schema: S) {
  const { client, epoch, identify, watch } = useAutomation();
  const [value, setValue] = useState<{ url: string; epoch: number; data: z.output<S> | null } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const pending = client.read(url, schema, controller.signal).then(data => {
      if (!controller.signal.aborted) setValue({ url, epoch, data });
    }, error => {
      if (!controller.signal.aborted) {
        identify?.(asFailure(error));
        setValue({ url, epoch, data: null });
      }
    });
    const release = watch?.(pending);
    return () => { controller.abort(); release?.(); };
  }, [client, epoch, identify, schema, url, watch]);
  return value?.url === url && value.epoch === epoch ? value.data : undefined;
}

type File = Turn["files"][number];

function Body({ file, base }: { file: File; base: string }) {
  const { locale } = useAutomation();
  const t = messages[locale];
  const data = useArtifact(base + "/files/" + encodeURIComponent(file.file_id) + "/preview", preview);
  if (data === undefined) return <p role="status">{t.loading}</p>;
  if (!data || data.file_id !== file.file_id || data.kind !== file.kind || data.name !== file.name)
    return <p className="cw-alert" role="alert">{t.failed}</p>;
  return <p className="cw-plain cw-inset" dir="auto">{data.text}</p>;
}

function Diagnostics({ base }: { base: string }) {
  const { locale } = useAutomation();
  const t = messages[locale];
  const data = useArtifact(base + "/artifact-status", status);
  if (data === undefined) return <p role="status">{t.loading}</p>;
  if (!data) return <p className="cw-alert" role="alert">{t.failed}</p>;
  return <div className="cw-inset cw-stack">
    {!data.items.length && <p className="cw-muted">{t.noArt}</p>}
    {data.items.map(row => <div key={row.item_ref} className="cw-row">
      <strong><bdi>{row.name}</bdi></strong>
      <span className="cw-badge">{row.state === "pending" ? t.verifying : t[row.state]}</span>
      {row.reason !== row.state && <span>{row.reason === "pending" ? t.verifying : t[row.reason]}</span>}
      {row.private_path && <a className="cw-button" href={"/run/" + row.private_path.split("/")[4]}>{t.privateRun}</a>}
    </div>)}
    <p className="cw-muted">{t.artHelp}</p>
  </div>;
}

export function Artifacts({ sessionId, turnId, file }: { sessionId: string; turnId: string; file?: File }) {
  const { locale } = useAutomation();
  const t = messages[locale];
  const [open, toggle] = useState(false);
  const base = "/sessions/" + encodeURIComponent(sessionId) + "/turns/" + encodeURIComponent(turnId);
  if (file && file.kind !== "artifact") return null;
  return <div className="cw-stack" onKeyDown={event => {
    if (open && event.key === "Escape") { event.stopPropagation(); toggle(false); }
  }}>
    <div><Button expanded={open} onClick={() => toggle(!open)}>
      {open ? t.closePreview : file ? t.artPreview : t.artStatus}
    </Button></div>
    {open && (file ? <Body base={base} file={file} /> : <Diagnostics base={base} />)}
  </div>;
}
