import Link from "next/link";
import { resourceMetadataMessages } from "@/messages/resource-metadata";
import {
  resourceReturnPath,
  withResourceReturn,
} from "@/lib/resource-sharing.mjs";
import {
  directoryPageItems,
  packageVersionLabel,
} from "@/lib/extension-directory.mjs";
import { resourceUseMessages } from "@/messages/resource-use";
import { mcpSectionHref } from "@/lib/resource-journey";
import { ChevronLeft, ChevronRight, Package, Plug, Search, X } from "lucide-react";
import { apiFetch } from "@/lib/api";
import type { Locale } from "@/lib/i18n";
import type { SkillPackage } from "@/lib/skill-packages";
import { resourceSharingMessages } from "@/messages/resource-sharing";
import { extensionDirectoryMessages } from "@/messages/extension-directory";

type Entry = SkillPackage & { slug?: string; mcp_tool_name?: string };
const PAGE_SIZE = 12;
const PROVIDERS = ["", "claude", "codex"] as const;

const cardClass =
  "ol-panel relative flex min-w-0 flex-col gap-3 p-5 transition hover:border-[color:var(--ol-primary)] focus-within:border-[color:var(--ol-primary)]";
const tileClass = "grid size-10 shrink-0 place-items-center rounded-[12px]";
const tagClass =
  "rounded-md bg-[color:var(--ol-soft)] px-2 py-0.5 text-[11.5px] font-semibold text-[color:var(--ol-muted)]";

function dateLabel(value?: string) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toISOString().slice(0, 10) : null;
}

export async function ResourceDirectory({
  locale,
  mcp = false,
  query = "",
  page = 1,
  provider = "",
  capability = "",
  tag = "",
  sort = "newest",
  invalidFilters = false,
}: {
  locale: Locale;
  mcp?: boolean;
  query?: string;
  page?: number;
  provider?: string;
  capability?: string;
  tag?: string;
  sort?: string;
  invalidFilters?: boolean;
}) {
  const c = resourceSharingMessages[locale];
  const m = resourceMetadataMessages[locale];
  const u = resourceUseMessages[locale];
  const t = extensionDirectoryMessages[locale];
  const filtered = Boolean(query || provider || capability || tag);
  const current =
    Number.isSafeInteger(page) && page > 0 ? Math.min(page, 10000) : 1;
  const state = { q: query, provider: mcp ? "" : provider, capability, tag: mcp ? tag : "", sort };
  const params = new URLSearchParams({
    capability,
    sort,
    ...(mcp ? { tag } : { provider }),
    q: query,
    page: String(current),
    size: String(PAGE_SIZE),
  });
  let data: {
    items: Entry[];
    total: number;
    page: number;
    size: number;
  } | null = null;
  try {
    if (!invalidFilters)
      data = await apiFetch(
        mcp
          ? `/api/v1/mcp-services?${params}`
          : `/api/v1/skill-packages?${params}`,
        { cache: "no-store" },
      );
  } catch {}
  const path = mcp ? "/mcps" : "/skills";
  const href = (overrides: Partial<typeof state> & { page?: number } = {}) => {
    const next = { ...state, ...overrides };
    const query = new URLSearchParams(mcp ? {} : { tab: "packages" });
    for (const key of ["q", "provider", "capability", "tag"] as const)
      if (next[key]) query.set(key, next[key]);
    if (next.sort && next.sort !== "newest") query.set("sort", next.sort);
    query.set("page", String(overrides.page ?? 1));
    return `${path}?${query}`;
  };
  const here = href({ page: current });
  const back = resourceReturnPath(here, mcp);
  const totalPages = data ? Math.ceil(data.total / PAGE_SIZE) : 0;
  const pages = directoryPageItems(current, totalPages);
  const showPlatform = mcp && !filtered && current === 1 && !invalidFilters;
  const activeFilters = [
    capability && { key: "capability" as const, label: capability },
    tag && { key: "tag" as const, label: tag },
  ].filter(Boolean) as { key: "capability" | "tag"; label: string }[];

  return (
    <div className="space-y-5">
      <form action={path} className="flex flex-wrap items-center gap-2">
        {!mcp && <input type="hidden" name="tab" value="packages" />}
        {!mcp && provider && <input type="hidden" name="provider" value={provider} />}
        {capability && <input type="hidden" name="capability" value={capability} />}
        {mcp && tag && <input type="hidden" name="tag" value={tag} />}
        <label className="flex min-w-[220px] flex-1 items-center gap-2 rounded-[12px] border border-[color:var(--ol-line)] bg-[color:var(--ol-surface)] px-3 focus-within:border-[color:var(--ol-primary)]">
          <Search size={16} className="shrink-0 text-[color:var(--ol-subtle)]" aria-hidden />
          <span className="sr-only">{c.query}</span>
          <input
            key={query}
            name="q"
            defaultValue={query}
            placeholder={c.query}
            maxLength={200}
            className="h-11 w-full bg-transparent text-sm outline-none"
          />
        </label>
        <label className="shrink-0">
          <span className="sr-only">{m.sort}</span>
          <select
            key={sort}
            name="sort"
            defaultValue={sort}
            className="h-11 rounded-[12px] border border-[color:var(--ol-line)] bg-[color:var(--ol-surface)] px-3 text-sm"
          >
            <option value="newest">{m.newest}</option>
            <option value="name">{m.name}</option>
          </select>
        </label>
        <button className="ol-mini-btn ol-mini-btn-primary h-11 shrink-0 px-5">{c.search}</button>
      </form>
      {(!mcp || activeFilters.length > 0 || filtered || sort !== "newest") && (
        <div className="flex flex-wrap items-center gap-2">
          {!mcp &&
            PROVIDERS.map((p) => (
              <Link
                key={p || "all"}
                data-provider={p}
                href={href({ provider: p })}
                aria-current={provider === p ? "true" : undefined}
                className={`ol-filter-chip ${provider === p ? "active" : ""}`}
              >
                {p === "" ? t.allProviders : p === "claude" ? m.claude : m.codex}
              </Link>
            ))}
          {activeFilters.map((f) => (
            <Link
              key={f.key}
              href={href({ [f.key]: "" })}
              className="ol-filter-chip active"
              aria-label={`${t.removeFilter}: ${f.label}`}
            >
              {f.key === "capability" ? m.capability : m.tag}: {f.label}
              <X size={12} aria-hidden />
            </Link>
          ))}
          {(filtered || invalidFilters || sort !== "newest") && (
            <Link href={mcp ? "/mcps" : "/skills"} className="ml-auto text-sm font-semibold text-[color:var(--ol-muted)] hover:text-[color:var(--ol-ink)]">
              {m.reset}
            </Link>
          )}
        </div>
      )}
      {invalidFilters ? (
        <div className="ol-panel p-8" role="alert">
          <p>{m.invalidFilters}</p>
        </div>
      ) : !data ? (
        <div className="ol-panel p-8" role="alert">
          <p>{c.failed}</p>
          <Link className="ol-mini-btn mt-4" href={here}>
            {c.retry}
          </Link>
        </div>
      ) : !data.items.length && !showPlatform ? (
        <div className="ol-panel p-10 text-center">
          <h2 className="text-lg font-bold">
            {filtered || current > 1 ? u.noResults : mcp ? c.mcpEmpty : c.empty}
          </h2>
          <p className="mt-3 text-sm text-[color:var(--ol-muted)]">
            {filtered || current > 1
              ? u.noResultsHint
              : mcp
                ? c.mcpEmptyHint
                : c.emptyHint}
          </p>
          {(filtered || current > 1) && (
            <Link href={mcp ? "/mcps" : "/skills"} className="ol-mini-btn mt-4">
              {c.returnDirectory}
            </Link>
          )}
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {showPlatform && (
            <div data-directory-card className={`${cardClass} border-[color:var(--ol-violet)]/35`}>
              <div className="flex items-center gap-3">
                <span className={`${tileClass} bg-[color:var(--ol-violet)]/10 text-[color:var(--ol-violet)]`}>
                  <Plug size={19} aria-hidden />
                </span>
                <h2 className="min-w-0 flex-1 truncate text-[15.5px] font-bold">
                  <Link
                    href={withResourceReturn("/mcps/platform", back)}
                    className="after:absolute after:inset-0 focus-visible:outline-none"
                  >
                    {c.platform}
                  </Link>
                </h2>
                <span className="rounded-full bg-[color:var(--ol-violet)]/10 px-2 py-0.5 text-[11px] font-bold text-[color:var(--ol-violet)]">
                  {t.official}
                </span>
              </div>
              <p className="line-clamp-2 text-sm leading-relaxed text-[color:var(--ol-muted)]">
                {c.platformHint}
              </p>
            </div>
          )}
          {data.items.map((item) => {
            const latest = item.versions?.[0];
            const versionLabel = packageVersionLabel(latest?.version);
            const updated = dateLabel(latest?.created_at);
            const detail = withResourceReturn(
              mcp
                ? `/mcps/services/${encodeURIComponent(item.slug ?? "")}`
                : `/skills/packages/${item.id}`,
              back,
            );
            return (
              <div key={item.id} data-directory-card className={cardClass}>
                <div className="flex items-center gap-3">
                  <span
                    className={`${tileClass} ${
                      mcp
                        ? "bg-[color:var(--ol-violet)]/10 text-[color:var(--ol-violet)]"
                        : "bg-[color:var(--ol-mint)] text-[color:var(--ol-primary)]"
                    }`}
                  >
                    {mcp ? <Plug size={19} aria-hidden /> : <Package size={19} aria-hidden />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-[15.5px] font-bold">
                      <Link
                        href={detail}
                        className="after:absolute after:inset-0 focus-visible:outline-none"
                      >
                        {item.name}
                      </Link>
                    </h2>
                    {!mcp && item.metadata?.publisher_name && (
                      <p
                        className="truncate text-xs text-[color:var(--ol-muted)]"
                        title={m.publisher_name}
                      >
                        {item.metadata.publisher_name}
                      </p>
                    )}
                  </div>
                </div>
                <p className="line-clamp-2 text-sm leading-relaxed text-[color:var(--ol-muted)]">
                  {item.description}
                </p>
                <div className="mt-auto flex flex-wrap items-center gap-1.5 pt-1 text-xs text-[color:var(--ol-muted)]">
                  {mcp && item.mcp_tool_name && (
                    <code className={`${tagClass} break-all font-mono`}>{item.mcp_tool_name}</code>
                  )}
                  {!mcp &&
                    latest?.providers.map((p) => (
                      <span key={p} className={tagClass}>
                        {p === "claude" ? m.claude : p === "codex" ? m.codex : p}
                      </span>
                    ))}
                  {!mcp && versionLabel && <span className={tagClass}>{versionLabel}</span>}
                  <span className="flex-1" />
                  {mcp && item.slug && (
                    <Link
                      href={mcpSectionHref(item.slug, "connect", here)}
                      className="relative z-10 inline-flex items-center gap-1 font-bold text-[color:var(--ol-primary)] hover:underline"
                    >
                      <Plug size={13} aria-hidden />
                      {c.mcpConnect}
                      <span className="sr-only"> {item.name}</span>
                    </Link>
                  )}
                  {!mcp && updated && (
                    <span>
                      {t.updated} <time dateTime={latest!.created_at}>{updated}</time>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {data && pages.length > 0 && (
        <nav
          aria-label={mcp ? u.mcpBrowse : c.browse}
          className="flex items-center justify-center gap-1.5 pt-2"
        >
          {current > 1 ? (
            <Link className="ol-pager-item" href={href({ page: current - 1 })} aria-label={c.previous}>
              <ChevronLeft size={16} aria-hidden />
            </Link>
          ) : (
            <span className="ol-pager-item opacity-40" aria-hidden>
              <ChevronLeft size={16} />
            </span>
          )}
          {pages.map((n, i) =>
            n === "gap" ? (
              <span key={`gap-${i}`} className="px-1 text-sm text-[color:var(--ol-muted)]" aria-hidden>
                …
              </span>
            ) : (
              <Link
                key={n}
                data-page={n}
                href={href({ page: n })}
                aria-current={n === current ? "page" : undefined}
                className={`ol-pager-item ${n === current ? "active" : ""}`}
              >
                {n}
              </Link>
            ),
          )}
          {current < totalPages ? (
            <Link className="ol-pager-item" href={href({ page: current + 1 })} aria-label={c.next}>
              <ChevronRight size={16} aria-hidden />
            </Link>
          ) : (
            <span className="ol-pager-item opacity-40" aria-hidden>
              <ChevronRight size={16} />
            </span>
          )}
        </nav>
      )}
    </div>
  );
}
