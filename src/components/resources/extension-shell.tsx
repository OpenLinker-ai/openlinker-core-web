import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight, Package, Plug } from "lucide-react";
import type { Locale } from "@/lib/i18n";
import {
  extensionTabs,
  type ExtensionSource,
  type ExtensionType,
} from "@/lib/extension-directory.mjs";
import { extensionDirectoryMessages } from "@/messages/extension-directory";
import { resourceSharingMessages } from "@/messages/resource-sharing";

export function ExtensionShell({
  locale,
  type,
  source,
  catalogAvailable,
  children,
}: {
  locale: Locale;
  type: ExtensionType;
  source: ExtensionSource;
  catalogAvailable: boolean;
  children?: ReactNode;
}) {
  const t = extensionDirectoryMessages[locale];
  const c = resourceSharingMessages[locale];
  const base = type === "mcp" ? "/mcps" : "/skills";
  const sources: [ExtensionSource, string, string][] = [
    ["platform", t.platformSource, base],
    ["catalog", t.catalogSource, `${base}?tab=catalog`],
  ];
  return (
    <main className="mx-auto max-w-7xl px-4 pb-16 pt-8 sm:px-6 md:pt-10">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-3xl font-black tracking-tight text-[color:var(--ol-ink)]">
            {t.title}
          </h1>
          <p className="mt-2 max-w-3xl text-[15px] leading-relaxed text-[color:var(--ol-muted)]">
            {t.lead}
            <strong className="font-bold text-[color:var(--ol-ink)]">{t.skillTerm}</strong>
            {t.skillMeaning}
            <strong className="font-bold text-[color:var(--ol-ink)]">{t.mcpTerm}</strong>
            {t.mcpMeaning}
          </p>
        </div>
        <Link
          className="ol-mini-btn ol-mini-btn-primary"
          href={type === "mcp" ? "/publish" : "/hub/skills"}
        >
          {type === "mcp" ? c.register : c.manage}
          <ArrowUpRight size={15} />
        </Link>
      </header>
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <nav
          aria-label={t.typeNav}
          className="inline-flex rounded-[14px] border border-[color:var(--ol-line)] bg-[color:var(--ol-surface)] p-1"
        >
          {extensionTabs(type, source).map((tab) => (
            <Link
              key={tab.type}
              href={tab.href}
              aria-current={tab.current ? "page" : undefined}
              className={`inline-flex items-center gap-2 rounded-[10px] px-4 py-2 text-sm font-bold transition ${
                tab.current
                  ? "bg-[color:var(--ol-ink)] text-white"
                  : "text-[color:var(--ol-muted)] hover:text-[color:var(--ol-ink)]"
              }`}
            >
              {tab.type === "mcp" ? <Plug size={15} /> : <Package size={15} />}
              {tab.type === "mcp" ? t.mcpTab : t.skillTab}
            </Link>
          ))}
        </nav>
        {catalogAvailable && (
          <nav aria-label={t.sourceNav} className="flex flex-wrap gap-2">
            {sources.map(([key, label, href]) => (
              <Link
                key={key}
                href={href}
                aria-current={source === key ? "page" : undefined}
                className={`ol-filter-chip ${source === key ? "active" : ""}`}
              >
                {label}
              </Link>
            ))}
          </nav>
        )}
      </div>
      <div className="mt-6">{children}</div>
    </main>
  );
}
