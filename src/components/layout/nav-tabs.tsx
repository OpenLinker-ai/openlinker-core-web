/**
 * <NavTabs /> —— 顶部胶囊式导航条。
 *
 * 来自 prototype 的 .flow-tabs。
 *   首页 / Registry / 接入 / A2A / Agent 管理 / 调用记录
 */

"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import type { Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";

interface NavItem {
  label: Record<Locale, string>;
  href: string;
  match: (pathname: string) => boolean;
  current?: (pathname: string) => boolean;
}

const ITEMS: NavItem[] = [
  { label: { zh: "首页", en: "Home" }, href: "/", match: (p) => p === "/" },
  {
    label: { zh: "Skill 与 MCP", en: "Skills & MCP" },
    href: "/skills",
    match: (p) => p === "/skills" || p.startsWith("/skills/") || p === "/mcps" || p.startsWith("/mcps/"),
    current: (p) => p === "/skills" || p === "/mcps",
  },
  {
    label: { zh: "Agent 库", en: "Registry" },
    href: "/registry",
    match: (p) => p.startsWith("/registry") || p.startsWith("/agents") || p === "/capabilities" || p.startsWith("/capabilities/"),
  },
  {
    label: { zh: "接入", en: "Connect" },
    href: "/connect",
    match: (p) =>
      p.startsWith("/connect") ||
      p.startsWith("/publish"),
  },
  {
    label: { zh: "A2A", en: "A2A" },
    href: "/a2a",
    match: (p) => p.startsWith("/a2a"),
  },
  {
    label: { zh: "Agent 管理", en: "Agent Console" },
    href: "/hub/agents",
    match: (p) => p.startsWith("/hub"),
  },
  {
    label: { zh: "调用记录", en: "Call Records" },
    href: "/usage/records",
    match: (p) =>
      p.startsWith("/usage/records") ||
      p.startsWith("/runs") ||
      p.startsWith("/run"),
  },
];

function NavPendingDot({ locale }: { locale: Locale }) {
  const { pending } = useLinkStatus();

  return (
    <>
      <span
        className="ol-nav-pending-dot"
        aria-hidden="true"
        data-visible={pending ? "true" : undefined}
      />
      {pending && (
        <span className="sr-only">
          {locale === "zh" ? "页面加载中" : "Page loading"}
        </span>
      )}
    </>
  );
}

export function NavTabs({ className, locale = "zh" }: { className?: string; locale?: Locale }) {
  const pathname = usePathname() || "/";

  return (
    <nav
      className={cn("ol-flow-tabs", className)}
      aria-label={locale === "zh" ? "主导航" : "Primary navigation"}
    >
      {ITEMS.map((item) => {
        const isActive = item.match(pathname);
        return (
          <Link
            key={item.href}
            href={item.href}
            className={cn(isActive && "active")}
            aria-current={(item.current ? item.current(pathname) : pathname === item.href.split("?")[0]) ? "page" : undefined}
          >
            <span className="ol-nav-label">{item.label[locale]}</span>
            <NavPendingDot locale={locale} />
          </Link>
        );
      })}
    </nav>
  );
}
