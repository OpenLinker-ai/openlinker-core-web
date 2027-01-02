"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { z } from "zod";
import { ID, Positive } from "@/lib/collaboration/contract";
import type { Locale } from "@/lib/i18n";
import { checkMessages } from "@/messages/collaboration-checks";
import { NextProvider, useNextPanel } from "@/components/collaboration/next/provider";
import { linkRoot } from "./connections";
import { checksPath } from "./shared";

const route = "/my/workbench/connection-callback";
const value = z.string().regex(/^[\x21-\x7e]{1,2048}$/);
const Response = z.strictObject({ link_ref: ID, code: value, state: value });
const Confirmed = z.object({ connection_ref: ID, version: Positive });

function capture() {
  const { hash, search, pathname } = window.location;
  if (pathname !== route) return null;
  window.history.replaceState(null, "", route);
  if (search || !hash || hash.length > 8192 || /%(?![0-9a-fA-F]{2})/.test(hash)) return null;
  const fields = new URLSearchParams(hash.slice(1));
  if (fields.size !== 3) return null;
  const parsed = Response.safeParse(Object.fromEntries(fields));
  return parsed.success ? parsed.data : null;
}

function useCapture() {
  const secret = useRef<z.infer<typeof Response> | null | undefined>(undefined);
  const [stage, setStage] = useState<"loading" | "ready" | "busy" | "failed" | "done">("loading");
  const erase = useCallback(() => {
    secret.current = null;
    setStage("failed");
  }, []);
  useLayoutEffect(() => {
    if (secret.current === undefined) secret.current = capture();
    let active = true;
    const events = ["pagehide", "offline", "openlinker:logout", "openlinker:session-ended"];
    for (const event of events) window.addEventListener(event, erase);
    queueMicrotask(() => {
      if (active) setStage(secret.current ? "ready" : "failed");
    });
    return () => {
      active = false;
      for (const event of events) window.removeEventListener(event, erase);
    };
  }, [erase]);
  const take = () => {
    const response = secret.current;
    secret.current = null;
    if (response) setStage("busy");
    return response;
  };
  const settle = (ok: boolean) => setStage(previous => previous === "busy" && ok ? "done" : "failed");
  return { stage, erase, take, settle };
}

function Receipt({ locale, captured }: { locale: Locale; captured: ReturnType<typeof useCapture> }) {
  const panel = useNextPanel();
  const client = panel?.client;
  const permitted = client?.available("tracking") && client.features.tracking?.mode === "on";
  const { stage, erase, take, settle } = captured;
  const t = checkMessages[locale];
  useLayoutEffect(() => {
    if (client?.signal.aborted || (client && !permitted)) queueMicrotask(erase);
    client?.signal.addEventListener("abort", erase, { once: true });
    return () => client?.signal.removeEventListener("abort", erase);
  }, [client, erase, permitted]);
  const confirm = async () => {
    if (!client || !permitted || client.signal.aborted || stage !== "ready" || panel?.busy) return;
    const response = take();
    if (!response) return;
    try {
      const { link_ref, code, state } = response;
      const result = await client.link(linkRoot + "/" + encodeURIComponent(link_ref) + "/confirm", { code, state });
      settle(!client.signal.aborted && Confirmed.safeParse(result).success);
    } catch {
      settle(false);
    }
  };
  return <section className="cw-panel cw-stack">
    <h1>{t.myConnections}</h1>
    {stage === "done" ? <p role="status">{t.linked}</p>
      : stage === "failed" || panel === null || client?.signal.aborted || (client && !permitted) ? <p className="cw-alert" role="alert">{t.linkFailed}</p>
        : stage === "ready" && panel && permitted ? <>
          <p>{t.linkHelp}</p>
          <div><button className="cw-primary" type="button" disabled={panel.busy} onClick={() => void confirm()}>{t.confirmLink}</button></div>
        </> : <p role="status">{t.loading}</p>}
    <a className="cw-link" href={checksPath() + "#connections"}>{t.backToChecks}</a>
  </section>;
}

export default function ConnectionCallback({ locale }: { locale: Locale }) {
  const captured = useCapture();
  return <NextProvider locale={locale}><Receipt locale={locale} captured={captured}/></NextProvider>;
}
