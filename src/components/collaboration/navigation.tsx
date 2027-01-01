"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useSession } from "next-auth/react";
import { useEffect, useState } from "react";

import { ActionPage, Capabilities, NoticePage, SharedAgent } from "@/lib/collaboration/contract";
import { discover, requestJSON } from "@/lib/collaboration/wire";
import type { Locale } from "@/lib/i18n";
import { sharingMessages } from "@/messages/agent-sharing";
import { automationMessages } from "@/messages/collaboration-automation";
import { collaborationMessages } from "@/messages/collaboration";
import { workbenchMessages } from "@/messages/collaboration-next";
import { connectNext } from "./next/client";
import { deskResponse } from "./next/desk-schema";
import { notices } from "./next/notices";
import { z } from "zod";

type Access = { jwt:string; account:string; sharing:boolean; items:boolean; notices:boolean; requests:boolean };
type Summary = { access: Access; actions?: number; unread?: number; attention?: boolean };

function useDeskSummary(access: Access | null) {
  const [summary, setSummary] = useState<Summary>();
  useEffect(() => {
    if (!access?.items) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(current: Access) {
      try {
        const client = await connectNext({ jwt: current.jwt, account: current.account, signal });
        if (!client.available("desk")) return;
        const [actions, latest, legacy] = await Promise.allSettled([
          client.read("/desk?lane=mine&limit=1").then(data => deskResponse.parse(data)),
          client.read("/desk/notices?limit=1").then(data => notices.parse(data)),
          current.notices ? client.original("/notices?limit=1").then(data => NoticePage.parse(data).notice_unread) : 0,
        ]);
        if (signal.aborted || client.signal.aborted) return;
        const page = actions.status === "fulfilled" && actions.value.lane === "mine" ? actions.value : null;
        const unread = latest.status === "fulfilled" && latest.value.complete && latest.value.unread !== null &&
          !latest.value.items.some(row => row.legacy_id) && legacy.status === "fulfilled"
          ? latest.value.unread + legacy.value : undefined;
        setSummary({ access: current, actions: page?.lane_counts?.mine.actions, unread, attention: Boolean(page?.lane_counts?.verify.actions) });
      } catch {}
    }
    void load(access);
    return () => controller.abort();
  }, [access]);
  return summary?.access === access ? summary : undefined;
}

function useCollaborationAccess(checkWork:boolean) {
  const { data, status } = useSession();
  const jwt = !data?.authError && status === "authenticated" ? data?.jwt : undefined;
  const account = data?.user?.id ?? "";
  const [state,setState] = useState<Access | null>(null);
  useEffect(() => {
    if (!jwt) return;
    let abort:AbortController;
    const update = async() => {
      abort?.abort();
      abort = new AbortController();
      const { signal } = abort;
      if (!jwt || document.hidden) return;
      const current = {jwt,account,sharing:false,items:false,notices:false,requests:false};
      try {
        const features = await discover(signal);
        current.sharing = features.sharing !== "off";
        current.requests = features.extensions.includes("interactions");
        if (checkWork && features.mode !== "off") {
          const caps = await requestJSON(jwt,"/api/v1/collaboration/capabilities",Capabilities,{signal,status:200});
          current.items = caps.mode === features.mode && caps.features.includes("items") && Date.parse(caps.window_expires_at) > Date.now();
          current.notices = current.items && features.notices && caps.features.includes("notices");
        }
      } catch {}
      if (!signal.aborted) setState(current);
    };
    void update();
    window.addEventListener("focus",update);
    document.addEventListener("visibilitychange",update);
    return () => {
      abort.abort();
      window.removeEventListener("focus",update);
      document.removeEventListener("visibilitychange",update);
    };
  },[jwt,account,checkWork]);
  return state && state.jwt === jwt && state.account === account ? state : null;
}

function EntryCounts({ access, locale }: { access: Access; locale: Locale }) {
  const copy = collaborationMessages[locale];
  const [groups,setGroups] = useState<{access:Access;total:number} | null>(null);
  const [unread,setUnread] = useState<{access:Access;total:number} | null>(null);
  useEffect(() => {
    const abort = new AbortController();
    const opts = {signal:abort.signal,status:200};
    const prefix = "/api/v1/collaboration";
    void requestJSON(access.jwt,prefix+"/actions?limit=1",ActionPage,opts)
      .then(page => { if (!abort.signal.aborted) setGroups({access,total:page.visible_groups}); })
      .catch(() => { if (!abort.signal.aborted) setGroups(null); });
    if (access.notices) void requestJSON(access.jwt,prefix+"/notices?limit=1",NoticePage,opts)
      .then(page => { if (!abort.signal.aborted) setUnread({access,total:page.notice_unread}); })
      .catch(() => { if (!abort.signal.aborted) setUnread(null); });
    return () => abort.abort();
  },[access]);
  return <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-[color:var(--ol-primary-dark)]">
    <span>{copy.myTasks} · {groups?.access === access ? groups.total : copy.unknownCount}</span>
    {access.notices && <span>{copy.unread} · {unread?.access === access ? unread.total : copy.unknownCount}</span>}
  </span>;
}

export function CollaborationLinks({ locale, compact = false }: { locale:Locale; compact?:boolean }) {
  const current = useCollaborationAccess(true);
  const desk = useDeskSummary(current);
  const workbench = workbenchMessages[locale];
  const path = usePathname();
  const copy = collaborationMessages[locale];
  const t = sharingMessages[locale];
  const entries = [
    ...(desk ? [{href:"/my/workbench",label:workbench.title,desc:workbench.summary}] : []),
    ...(current?.items ? [{href:"/my/collaboration",label:copy.title,desc:copy.subtitle}] : []),
    ...(current?.requests ? [{href:"/my/agent-requests",label:automationMessages[locale].interactions,desc:copy.requestsSummary}] : []),
    ...(current?.sharing ? [{href:"/hub/shared",label:t.shared,desc:t.sharedDesc}] : []),
  ];
  if (!entries.length) return null;
  const links = entries.map(({href,label,desc}) => {
    const active = path === href || path?.startsWith(href + "/");
    return <Link href={href} key={href} prefetch={false} aria-current={active ? "page" : undefined}
      className={"block min-w-0 rounded-2xl border px-4 py-3 transition-colors hover:border-[color:var(--ol-primary)] " +
        (active ? "border-[color:var(--ol-primary)] bg-[color:var(--ol-mint)]" : "border-[color:var(--ol-line)] bg-white")}>
      <span className="flex items-center justify-between gap-2 text-sm font-bold text-[color:var(--ol-primary-dark)]">
        {label}<span aria-hidden>→</span>
      </span>
      {!compact && <span className="mt-1 block text-xs text-[color:var(--ol-muted)]">{desc}</span>}
      {href === "/my/workbench" && desk && <span className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs font-semibold text-[color:var(--ol-primary-dark)]">
        <span>{copy.myTasks} · {desk.actions ?? copy.unknownCount}</span>
        <span>{copy.unread} · {desk.unread ?? copy.unknownCount}</span>
        {desk.attention && <span>{workbench.verify}</span>}
      </span>}
      {href === "/my/collaboration" && current?.items && !desk && <EntryCounts access={current} locale={locale}/>}
    </Link>;
  });
  return compact ? <>{links}</> : <nav aria-label={copy.title} className={"mt-5 grid gap-3 sm:grid-cols-2" + (links.length === 3 ? " lg:grid-cols-3" : "")}>{links}</nav>;
}

const shared = z.strictObject({items:z.array(SharedAgent)});
export function useSharedAgents() {
  const access = useCollaborationAccess(false);
  const [result,setResult] = useState<{access:Access;items:SharedAgent[]} | null>(null);
  useEffect(() => {
    if (!access?.sharing) return;
    const abort = new AbortController();
    void requestJSON(access.jwt,"/api/v1/collaboration/shared-agents",shared,{signal:abort.signal,status:200})
      .then(({items}) => { if (!abort.signal.aborted) setResult({access,items}); })
      .catch(() => { if (!abort.signal.aborted) setResult(null); });
    return () => abort.abort();
  },[access]);
  return { enabled:Boolean(access?.sharing), agents:access && result?.access === access ? result.items : [] };
}
