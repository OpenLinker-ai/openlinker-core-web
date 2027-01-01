"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";

import { CollaborationLinks } from "@/components/collaboration/navigation";
import { automationMessages } from "@/messages/collaboration-automation";
import { collaborationMessages } from "@/messages/collaboration";
import { workbenchMessages } from "@/messages/collaboration-next";
import { sharingMessages } from "@/messages/agent-sharing";

import { Icon, type IconName } from "@/components/ui/icon";
import type { Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type WorkspaceItem = {
  label: Record<Locale, string>;
  desc: Record<Locale, string>;
  href: string;
  icon: IconName;
  match: (pathname: string) => boolean;
};

const ITEMS: ReadonlyArray<WorkspaceItem> = [
  {
    label: { zh: "工作台", en: "Workspace" },
    desc: { zh: "我的总入口", en: "Home base" },
    href: "/my",
    icon: "home",
    match: (p) => p === "/my",
  },
  {
    label: { zh: "调用记录", en: "Call Records" },
    desc: { zh: "调用 / 事件", en: "Calls / events" },
    href: "/usage/records",
    icon: "chart",
    match: (p) =>
      p.startsWith("/usage/records") || p.startsWith("/runs") || p.startsWith("/run"),
  },
  {
    label: { zh: "Agent 管理", en: "Agent Console" },
    desc: { zh: "所有者工具", en: "Owner tools" },
    href: "/hub/agents",
    icon: "bot",
    match: (p) => p.startsWith("/hub"),
  },
  {
    label: { zh: "接入 Agent", en: "Connect Agent" },
    desc: { zh: "注册 / 连接", en: "Register / connect" },
    href: "/publish",
    icon: "edit",
    match: (p) => p.startsWith("/publish"),
  },
  {
    label: { zh: "设置", en: "Settings" },
    desc: { zh: "账户安全、User Token", en: "Security, User Tokens" },
    href: "/settings",
    icon: "gear",
    match: (p) => p.startsWith("/settings"),
  },
  {
    label: { zh: "通知", en: "Inbox" },
    desc: { zh: "事件中心", en: "Event center" },
    href: "/inbox",
    icon: "bell",
    match: (p) => p.startsWith("/inbox"),
  },
];

export function MyWorkspaceSwitcher({ className, locale = "zh" }: { className?: string; locale?: Locale }) {
  const pathname = usePathname() || "/";
  const [expanded,setExpanded] = useState(false);
  const activeLabel = pathname === "/hub/shared" ? sharingMessages[locale].shared
    : pathname === "/my/workbench" ? workbenchMessages[locale].title
    : pathname === "/my/agent-requests" ? automationMessages[locale].interactions
    : pathname === "/my/collaboration" || pathname.startsWith("/my/collaboration/") ? collaborationMessages[locale].title : null;
  const activeItem = ITEMS.find((item) => item.match(pathname)) ?? ITEMS[0];

  return (
    <section
      className={cn(
        "ol-panel overflow-hidden border-[color:var(--ol-line)]/80 bg-white/88",
        className,
      )}
      aria-label={locale === "zh" ? "我的工作台导航" : "Workspace navigation"}
    >
      <details onToggle={e => setExpanded(e.currentTarget.open)}>
        <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 marker:hidden [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-[color:var(--ol-mint)] text-[color:var(--ol-primary-dark)]">
              <Icon name={activeItem.icon} size="sm" />
            </span>
            <span className="min-w-0">
              <span className="ol-kicker block">{locale === "zh" ? "我的工作台" : "My workspace"}</span>
              <strong className="mt-0.5 block truncate text-[14px] font-black text-[color:var(--ol-ink)]">
                {locale === "zh" ? "当前：" : "Current: "}{activeLabel ?? activeItem.label[locale]}
              </strong>
            </span>
          </span>
          <span className="shrink-0 rounded-full border border-[color:var(--ol-line)] bg-white px-3 py-1.5 text-[12px] font-black text-[color:var(--ol-primary-dark)]">
            {locale === "zh" ? "展开切换" : "Switch"}
          </span>
        </summary>

        <nav
          className="grid gap-2 border-t border-[color:var(--ol-line)] px-3 py-3 sm:grid-cols-2 lg:grid-cols-6"
          aria-label={locale === "zh" ? "我的工作台快捷入口" : "Workspace shortcuts"}
        >
          {ITEMS.map((item) => {
            const active = !activeLabel && item.match(pathname);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-w-0 items-center gap-2.5 rounded-[13px] border px-3 py-2.5 transition-colors",
                  active
                    ? "border-[color:var(--ol-primary)]/30 bg-[color:var(--ol-mint)] text-[color:var(--ol-primary-dark)]"
                    : "border-[color:var(--ol-line)] bg-white text-[color:var(--ol-muted)] hover:border-[color:var(--ol-primary)]/35 hover:text-[color:var(--ol-ink)]",
                )}
              >
                <span
                  className={cn(
                    "grid h-9 w-9 shrink-0 place-items-center rounded-[12px]",
                    active
                      ? "bg-[color:var(--ol-primary)] text-white"
                      : "bg-[color:var(--ol-soft)] text-[color:var(--ol-muted)]",
                  )}
                >
                  <Icon name={item.icon} size="sm" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[12px] font-black">
                    {item.label[locale]}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] font-bold opacity-75">
                    {item.desc[locale]}
                  </span>
                </span>
              </Link>
            );
          })}
          {expanded && <CollaborationLinks locale={locale} compact/>}
        </nav>
      </details>
    </section>
  );
}
