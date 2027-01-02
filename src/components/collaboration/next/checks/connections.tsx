"use client";

import { useState } from "react";
import { z } from "zod";
import { ID, Positive, Text } from "@/lib/collaboration/contract";
import { checkMessages } from "@/messages/collaboration-checks";
import { Utc } from "./schedule";
import { Confirmation, Deadline, DuringRead, Notice, useAction, useNow, useRecord, type Panel } from "./shared";

const Resource = z.object({ target_ref: ID, alias: Text, branch: Text });
const Connection = z.object({
  connection_ref: ID, version: Positive, label: Text, expires_at: Utc, purposes: z.array(ID),
  targets: z.array(Resource).refine(rows => new Set(rows.map(row => row.target_ref)).size === rows.length),
  rule_refs: z.array(ID), provider_refs: z.array(ID), disclosure_refs: z.array(ID),
});
export type Connection = z.infer<typeof Connection>;
const Directory = z.object({
  items: z.array(Connection).refine(rows => new Set(rows.map(row => row.connection_ref)).size === rows.length),
  providers: z.array(z.object({ provider_ref: ID, label: Text })),
});
const Link = z.object({
  link_ref: ID, expires_at: Utc, authorization_url: z.url().refine(value => {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash;
  }),
});
export const linkRoot = "/api/v1/connection-links";
type Purpose = "read" | "configure" | "execute";

export function useConnections(panel: Panel, purpose: Purpose, selection: string, requireExecution = false) {
  const now = useNow();
  const read = useRecord(panel, "/connections?purpose=" + purpose, Directory, "directory");
  const execution = useRecord(panel, requireExecution ? "/connections?purpose=execute" : null, Directory, "directory");
  const options: Connection[] = [];
  for (const row of read.data?.items ?? []) {
    if (Date.parse(row.expires_at) <= now || !row.purposes.includes(purpose)) continue;
    if (!requireExecution) {
      options.push(row);
      continue;
    }
    const extra = execution.data?.items.find(entry => entry.connection_ref === row.connection_ref && entry.version === row.version
      && entry.purposes.includes("execute") && Date.parse(entry.expires_at) > now);
    if (!extra || !row.purposes.includes("execute")) continue;
    const targets = row.targets.filter(target => extra.targets.some(t => t.target_ref === target.target_ref
      && t.alias === target.alias && t.branch === target.branch));
    if (targets.length) options.push({ ...row, targets, provider_refs: row.provider_refs.filter(id => extra.provider_refs.includes(id)) });
  }
  return { ...read, pending: read.pending || execution.pending, failed: read.failed || execution.failed,
    options, current: options.find(row => row.connection_ref === selection) };
}

export function ConnectionPicker({ panel, source, onSelect }: {
  panel: Panel; source: ReturnType<typeof useConnections>; onSelect: (id: string) => void;
}) {
  const t = checkMessages[panel.locale];
  if (source.failed) return <Notice panel={panel} locale={panel.locale}/>;
  return <div className="cw-stack">
    <label className="cw-field">{t.connection}
      <select disabled={!source.options.length} value={source.current?.connection_ref ?? ""}
        onChange={event => onSelect(event.target.value)}>
        <option value="">{source.options.length ? t.choose : source.pending ? t.loading : t.noAccess}</option>
        {source.options.map(row => <option key={row.connection_ref} value={row.connection_ref}>{row.label}</option>)}
      </select>
    </label>
    {source.current && <Deadline locale={panel.locale} value={source.current.expires_at}/>}
    {!source.pending && !source.options.length && <a className="cw-link" href="/my/workbench?panel=checks#connections">{t.myConnections}</a>}
  </div>;
}

export function Connections({ panel }: { panel: Panel }) {
  const { client, locale } = panel;
  const t = checkMessages[locale];
  const now = useNow();
  const read = useRecord(panel, "/connections?purpose=read", Directory, "directory");
  const [provider, setProvider] = useState("");
  const [started, setStarted] = useState<z.infer<typeof Link> | null>(null);
  const [removed, setRemoved] = useState<string[]>([]);
  const [intent, setIntent] = useState<string | null>(null);
  const { busy, blocked, failed, perform } = useAction(panel);
  const canLink = client.available("tracking") && client.features.tracking?.mode === "on";
  const available = canLink && read.data?.providers.some(row => row.provider_ref === provider);
  const authorize = started && available && Date.parse(started.expires_at) > now ? started : null;
  const start = () => perform(async () => {
    if (!available || read.pending) return;
    const id = intent ?? crypto.randomUUID();
    setIntent(id);
    const response = await client.link(linkRoot, { provider_ref: provider, intent_id: id });
    if (!client.signal.aborted) {
      const next = Link.parse(response);
      if (Date.parse(next.expires_at) <= Date.now()) throw new Error("expired");
      setStarted(next);
      setIntent(null);
    }
  });
  const disconnect = (row: Connection) => perform(async () => {
    if (read.pending || !read.data?.items.includes(row)) return;
    const response = await client.link(linkRoot + "/" + encodeURIComponent(row.connection_ref) + "/disconnect", { version: row.version });
    if (response.disconnected !== true) throw new Error("not_disconnected");
    if (client.signal.aborted) return;
    setRemoved(ids => [...ids, row.connection_ref]);
    setStarted(null);
    panel.refresh();
  });
  return <section id="connections" className="cw-panel cw-stack">
    <h2>{t.myConnections}</h2>
    {!read.data ? <Notice panel={panel} locale={locale} pending={read.pending}/> :
      <DuringRead pending={read.pending}>
        {read.data.items.filter(row => !removed.includes(row.connection_ref)).map(row => <article key={row.connection_ref + row.version} className="cw-strip cw-stack">
          <div className="cw-row">
            <strong>{row.label}</strong>
            {(["read","configure","disclose","execute"] as const).filter(p => row.purposes.includes(p)).map(p =>
              <span key={p} className="cw-badge">{t[p]}</span>)}
          </div>
          <Deadline locale={locale} value={row.expires_at}/>
          <Confirmation locale={locale} busy={blocked || read.pending} trigger={t.disconnect} confirm={t.confirmDisconnect}
            onConfirm={() => void disconnect(row)}><p>{row.label} · {t.disconnectHelp}</p></Confirmation>
        </article>)}
        {removed.length > 0 && <p role="status">{t.disconnected}</p>}
        {canLink && read.data.providers.length ? <fieldset disabled={busy} className="cw-stack">
          <label className="cw-field">{t.identityProvider}
            <select value={available ? provider : ""} onChange={event => {
              setProvider(event.target.value);
              setIntent(null);
              setStarted(null);
            }}>
              <option value="">{t.choose}</option>
              {read.data.providers.map(row => <option key={row.provider_ref} value={row.provider_ref}>{row.label}</option>)}
            </select>
          </label>
          {authorize ? <div className="cw-stack">
            <a className="cw-primary" referrerPolicy="no-referrer" rel="noopener noreferrer" href={authorize.authorization_url}>{t.continueLink}</a>
            <Deadline locale={locale} value={authorize.expires_at}/>
          </div> : <div><button type="button" className="cw-primary" disabled={!available || blocked || read.pending} onClick={() => void start()}>{t.link}</button></div>}
        </fieldset> : !read.data.items.length && <p className="cw-muted">{t.noAccess}</p>}
        {failed && <p className="cw-alert" role="alert">{t.linkFailed}</p>}
      </DuringRead>}
  </section>;
}
