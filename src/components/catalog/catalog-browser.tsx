"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Package, Plug, Search, X } from "lucide-react";
import { toast } from "sonner";
import { useSession } from "next-auth/react";
import { useApi } from "@/hooks/use-api";
import { getApiBaseUrlForPath } from "@/lib/api-root";
import { catalogErrorText } from "@/lib/catalog-errors";
import type { Locale } from "@/lib/i18n";
import {
  catalogBindingPath,
  catalogEntryPath,
  catalogQueryKey,
  skillTitle,
  catalogFilePath,
  catalogListPath,
  draftErrorKey,
  entryModeKey,
  mcpDiscoveryFailureText,
  mcpBindingPayload,
  platformMcpTool,
  mcpDiscoveryOutcome,
  licenseText,
  remoteTransportKey,
  runtimeAgents,
  serverCard,
  skillBindingPayload,
  entrySourceKey,
  type CatalogKind,
} from "@/lib/catalog.mjs";
import { catalogMessages } from "@/messages/catalog";
import {
  CatalogPublisher,
  EntryActions,
  ReviewBadge,
  useCatalogMe,
} from "@/components/catalog/catalog-publisher";

type Registry = { name: string; audience: string; personalized: boolean };
type SkillItem = {
  upstream?: string;
  managed?: boolean;
  namespace: string;
  name: string;
  display_name?: string;
  description?: string;
  mode?: string;
  status?: string;
  latest_version?: string | null;
};
type ServerItem = {
  name: string;
  mode?: string;
  status?: string;
  version?: string;
  server?: { title?: string; description?: string };
};
type SkillVersion = {
  version: string;
  mode?: string;
  core_compatible?: boolean;
  yanked?: unknown;
  files?: { path: string; size: number }[];
  license?: { kind?: string; id?: string; approved?: boolean };
  artifact?: { digest?: string };
  content_access?: { full_text?: boolean };
  source_url?: string;
  locator?: { kind?: string } | null;
};
type Review = { review?: { state?: string; reason?: string } };
type SkillDetail = SkillItem &
  Review & {
    claimed?: boolean;
    upstream?: string;
    versions?: { version: string; yanked?: boolean }[];
  };
type Draft = {
  server: string;
  version: string;
  name: string;
  slug: string;
  description: string;
  endpoint_url: string;
  mcp_transport: string;
  endpoint_auth_header_name: string;
  remotes: { type: string; url: string }[];
  platform_agent_id?: string;
  platform_tool?: { name: string; title: string; description: string };
};

const inputClass =
  "w-full rounded-xl border border-[color:var(--ol-line)] bg-white px-3 py-2 text-sm";
const primaryClass =
  "ol-mini-btn bg-[color:var(--ol-primary)]! text-white! disabled:cursor-not-allowed disabled:opacity-50";

function errorCode(error: unknown) {
  return error && typeof error === "object" && "code" in error
    ? String((error as { code: unknown }).code)
    : "";
}

type InitialQuery = {
  registry: string;
  q: string;
  entry: { namespace: string; name: string } | null;
};

export function CatalogBrowser(props: {
  locale: Locale;
  kind: CatalogKind;
  registries: Registry[];
  initial?: InitialQuery;
}) {
  const { data, status } = useSession();
  const viewer = status === "loading" ? "" : (data?.user?.id ?? "anonymous");
  if (!viewer) return null;
  return (
    <CatalogView
      key={`${viewer}:${catalogQueryKey(props.initial)}`}
      viewer={viewer}
      {...props}
    />
  );
}

function CatalogView({
  viewer,
  locale,
  kind,
  registries,
  initial,
}: {
  viewer: string;
  locale: Locale;
  kind: CatalogKind;
  registries: Registry[];
  initial?: InitialQuery;
}) {
  const copy = catalogMessages[locale];
  const known = registries.some((r) => r.name === initial?.registry);
  const [registry, setRegistry] = useState(
    known ? initial!.registry : (registries[0]?.name ?? ""),
  );
  const [draftQuery, setDraftQuery] = useState(initial?.q ?? "");
  const [query, setQuery] = useState(initial?.q ?? "");
  const [selected, setSelected] = useState<{
    namespace: string;
    name: string;
  } | null>(known ? (initial?.entry ?? null) : null);
  const detailRef = useRef<HTMLElement>(null);
  const { fetch, isAuthenticated, isLoading } = useApi();
  const me = useCatalogMe(registry, viewer);
  const list = useInfiniteQuery({
    queryKey: ["catalog", viewer, kind, registry, query],
    enabled: Boolean(registry) && !isLoading,
    initialPageParam: "",
    queryFn: ({ pageParam }) =>
      fetch<{
        skills?: SkillItem[];
        servers?: ServerItem[];
        next_cursor?: string;
        metadata?: { nextCursor?: string };
      }>(catalogListPath(registry, kind, { q: query, cursor: pageParam }), {
        cache: "no-store",
        signOutOnUnauthorized: false,
      }),
    getNextPageParam: (last) =>
      last.next_cursor || last.metadata?.nextCursor || undefined,
  });
  const items = (list.data?.pages ?? []).flatMap((p) =>
    kind === "skills"
      ? (p.skills ?? []).map((s) => ({
          namespace: s.namespace,
          name: s.name,
          title: skillTitle(s),
          description: s.description,
          mode: s.mode,
          status: s.status,
          source: entrySourceKey(s),
        }))
      : (p.servers ?? []).flatMap((s) => {
          const card = serverCard(s);
          return card ? [card] : [];
        }),
  );
  return (
    <div
      className={`grid items-start gap-6 ${selected ? "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]" : ""}`}
    >
      <section className="min-w-0 space-y-4" aria-label={copy.tab}>
        {me.data && (
          <CatalogPublisher
            key={`${registry}/${kind}`}
            locale={locale}
            kind={kind}
            registry={registry}
            viewer={viewer}
            me={me.data}
          />
        )}
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(draftQuery.trim());
            setSelected(null);
          }}
        >
          {registries.length > 1 && (
            <select
              aria-label={copy.tab}
              className="h-11 max-w-40 rounded-[12px] border border-[color:var(--ol-line)] bg-[color:var(--ol-surface)] px-3 text-sm"
              value={registry}
              onChange={(e) => {
                setRegistry(e.target.value);
                setSelected(null);
              }}
            >
              {registries.map((r) => (
                <option key={r.name} value={r.name}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
          <label className="flex min-w-[200px] flex-1 items-center gap-2 rounded-[12px] border border-[color:var(--ol-line)] bg-[color:var(--ol-surface)] px-3 focus-within:border-[color:var(--ol-primary)]">
            <Search
              size={16}
              className="shrink-0 text-[color:var(--ol-subtle)]"
              aria-hidden
            />
            <input
              className="h-11 w-full bg-transparent text-sm outline-none"
              value={draftQuery}
              placeholder={copy.search}
              aria-label={copy.search}
              maxLength={200}
              onChange={(e) => setDraftQuery(e.target.value)}
            />
          </label>
          <button
            className="ol-mini-btn ol-mini-btn-primary h-11 shrink-0 px-4"
            type="submit"
            aria-label={copy.search}
          >
            <Search size={15} />
          </button>
        </form>
        {list.isError && (
          <p className="text-sm text-[color:var(--ol-muted)]">
            {copy.unavailable}
          </p>
        )}
        {list.isSuccess && items.length === 0 && (
          <p className="text-sm text-[color:var(--ol-muted)]">{copy.empty}</p>
        )}
        <ul
          className={`grid gap-3 ${selected ? "" : "md:grid-cols-2 xl:grid-cols-3"}`}
        >
          {items.map((item) => {
            const active =
              selected?.namespace === item.namespace &&
              selected?.name === item.name;
            return (
              <li key={`${item.namespace}/${item.name}`} className="min-w-0">
                <button
                  type="button"
                  aria-pressed={active}
                  className={`ol-panel flex h-full w-full min-w-0 flex-col gap-3 p-5 text-left transition hover:border-[color:var(--ol-primary)] ${active ? "border-[color:var(--ol-primary)]! bg-[color:var(--ol-mint)]/40!" : ""}`}
                  onClick={() => {
                    setSelected({ namespace: item.namespace, name: item.name });
                    if (window.matchMedia("(max-width: 1023px)").matches)
                      requestAnimationFrame(() =>
                        detailRef.current?.scrollIntoView({
                          behavior: "smooth",
                          block: "start",
                        }),
                      );
                  }}
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <span
                      className={`grid size-10 shrink-0 place-items-center rounded-[12px] ${
                        kind === "mcp"
                          ? "bg-[color:var(--ol-violet)]/10 text-[color:var(--ol-violet)]"
                          : "bg-[color:var(--ol-mint)] text-[color:var(--ol-primary)]"
                      }`}
                    >
                      {kind === "mcp" ? (
                        <Plug size={19} aria-hidden />
                      ) : (
                        <Package size={19} aria-hidden />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15.5px] font-bold">
                        {item.title}
                      </span>
                      <span className="block truncate text-xs text-[color:var(--ol-muted)]">
                        {item.namespace}
                      </span>
                    </span>
                  </span>
                  {item.description && (
                    <span className="line-clamp-2 text-sm leading-relaxed text-[color:var(--ol-muted)]">
                      {item.description}
                    </span>
                  )}
                  {(item.source ||
                    item.status === "deprecated" ||
                    item.status === "deleted") && (
                    <span className="mt-auto flex flex-wrap gap-1.5 pt-1">
                      {item.source && (
                        <span className="rounded-md bg-[color:var(--ol-soft)] px-2 py-0.5 text-[11.5px] font-semibold text-[color:var(--ol-muted)]">
                          {copy[item.source]}
                        </span>
                      )}
                      {(item.status === "deprecated" ||
                        item.status === "deleted") && (
                        <span className="rounded-md bg-[color:var(--ol-soft)] px-2 py-0.5 text-[11.5px] font-semibold text-[color:var(--ol-muted)]">
                          {copy[item.status]}
                        </span>
                      )}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {list.hasNextPage && (
          <button
            className="ol-mini-btn"
            type="button"
            disabled={list.isFetchingNextPage}
            onClick={() => list.fetchNextPage()}
          >
            {copy.more}
          </button>
        )}
      </section>
      <section
        ref={detailRef}
        aria-live="polite"
        className={selected ? "relative order-first min-w-0 scroll-mt-44 lg:sticky lg:top-24 lg:order-none" : "hidden"}
      >
        {selected && (
          <button
            type="button"
            aria-label={copy.close}
            className="absolute right-3 top-3 z-10 grid size-8 place-items-center rounded-full text-[color:var(--ol-muted)] transition hover:bg-[color:var(--ol-soft)] hover:text-[color:var(--ol-ink)]"
            onClick={() => setSelected(null)}
          >
            <X size={16} aria-hidden />
          </button>
        )}
        {selected &&
          (kind === "skills" ? (
            <SkillPanel
              key={`${registry}/${selected.namespace}/${selected.name}`}
              locale={locale}
              registry={registry}
              entry={selected}
              signedIn={isAuthenticated}
              viewer={viewer}
              onMoved={setSelected}
            />
          ) : (
            <ServerPanel
              key={`${registry}/${selected.namespace}/${selected.name}`}
              locale={locale}
              registry={registry}
              entry={selected}
              signedIn={isAuthenticated}
              viewer={viewer}
            />
          ))}
      </section>
    </div>
  );
}

function SkillPanel({
  locale,
  registry,
  entry,
  signedIn,
  viewer,
  onMoved,
}: {
  locale: Locale;
  registry: string;
  entry: { namespace: string; name: string };
  signedIn: boolean;
  viewer: string;
  onMoved: (entry: { namespace: string; name: string }) => void;
}) {
  const copy = catalogMessages[locale];
  const { fetch, token } = useApi();
  const [version, setVersion] = useState("");
  const [file, setFile] = useState("");
  const [agentId, setAgentId] = useState("");
  const [boundAgent, setBoundAgent] = useState("");
  const [busy, setBusy] = useState(false);
  const agents = useRuntimeAgents(viewer, signedIn);
  const detail = useQuery({
    queryKey: [viewer, "catalog-skill", registry, entry.namespace, entry.name],
    queryFn: () =>
      fetch<SkillDetail>(
        catalogEntryPath(registry, "skills", entry.namespace, entry.name),
        { cache: "no-store", signOutOnUnauthorized: false },
      ),
  });
  const versions = (detail.data?.versions ?? []).filter((v) => !v.yanked);
  const current =
    version || detail.data?.latest_version || versions[0]?.version || "";
  const ver = useQuery({
    queryKey: [
      viewer,
      "catalog-skill-version",
      registry,
      entry.namespace,
      entry.name,
      current,
    ],
    enabled: Boolean(current),
    queryFn: () =>
      fetch<SkillVersion>(
        catalogEntryPath(
          registry,
          "skills",
          entry.namespace,
          entry.name,
          current,
        ),
        { cache: "no-store", signOutOnUnauthorized: false },
      ),
  });
  const text = useQuery({
    queryKey: [
      viewer,
      "catalog-skill-file",
      registry,
      entry.namespace,
      entry.name,
      current,
      file,
    ],
    enabled: Boolean(current && file),
    queryFn: async () => {
      const path = catalogFilePath(
        registry,
        entry.namespace,
        entry.name,
        current,
        file,
      );
      const res = await window.fetch(
        `${getApiBaseUrlForPath(path, "GET")}${path}`,
        {
          cache: "no-store",
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        },
      );
      if (!res.ok) throw new Error(copy.content);
      return res.text();
    },
  });
  if (detail.isError)
    return (
      <p className="text-sm text-[color:var(--ol-muted)]">{copy.unavailable}</p>
    );
  if (!detail.data) return null;
  const v = ver.data;
  const license = v ? licenseText(v.license) : null;
  const chosen = agentId || agents.data?.[0]?.id || "";
  const runBind = async () => {
    if (!v?.artifact?.digest || !chosen) return;
    setBusy(true);
    try {
      await fetch(
        catalogBindingPath(registry, "skills", entry.namespace, entry.name, current),
        {
          method: "POST",
          body: skillBindingPayload({ agentId: chosen, digest: v.artifact.digest }),
        },
      );
      setBoundAgent(chosen);
      toast.success(copy.bound);
    } catch (error) {
      toast.error(catalogErrorText(error, locale, copy.failed));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="ol-panel space-y-5 p-6">
      <header className="pr-8">
        <h2 className="text-xl font-black">{skillTitle(detail.data)}</h2>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--ol-muted)]">
          {entry.namespace}
          <ReviewBadge locale={locale} entry={detail.data} />
        </div>
        {detail.data.description && (
          <p className="mt-3 text-sm text-[color:var(--ol-muted)]">
            {detail.data.description}
          </p>
        )}
      </header>
      {versions.length > 0 && (
        <select
          className={`${inputClass} max-w-48`}
          aria-label={copy.versions}
          value={current}
          onChange={(e) => {
            setVersion(e.target.value);
            setFile("");
            setBoundAgent("");
          }}
        >
          {versions.map((x) => (
            <option key={x.version} value={x.version}>
              {x.version}
            </option>
          ))}
        </select>
      )}
      {ver.isError && (
        <p className="text-sm text-[color:var(--ol-muted)]">
          {copy.unavailable}
        </p>
      )}
      {v && (
        <>
          <div className="flex flex-wrap gap-2">
            {entryModeKey(v) && (
              <span className="ol-chip">{copy[entryModeKey(v)!]}</span>
            )}
            <span className="ol-chip">
              {license ? `${copy.license}: ${license}` : copy.licenseUnknown}
            </span>
            {v.core_compatible === false && (
              <span className="ol-chip">{copy.incompatible}</span>
            )}
            {v.source_url && (
              <a
                className="ol-chip"
                href={v.source_url}
                target="_blank"
                rel="noopener noreferrer"
              >
                {copy.source}
                <ArrowUpRight size={12} />
              </a>
            )}
          </div>
          {(v.files ?? []).length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-bold">{copy.files}</h3>
              <ul className="flex flex-wrap gap-2">
                {(v.files ?? []).map((f) => (
                  <li key={f.path}>
                    <button
                      type="button"
                      className={`ol-chip ${file === f.path ? "active" : ""}`}
                      onClick={() => setFile(f.path)}
                      disabled={!v.content_access?.full_text}
                    >
                      {f.path}
                    </button>
                  </li>
                ))}
              </ul>
              {file && (
                <pre className="mt-3 max-h-96 overflow-auto rounded-xl bg-[color:var(--ol-surface-2,#f6f7f9)] p-4 text-xs whitespace-pre-wrap">
                  {text.isError ? copy.content : (text.data ?? "")}
                </pre>
              )}
            </div>
          )}
          <div className="space-y-3 border-t border-[color:var(--ol-line)] pt-4">
            {!signedIn ? (
              <p className="text-sm text-[color:var(--ol-muted)]">
                {copy.signIn}
              </p>
            ) : boundAgent ? (
              <AgentLink locale={locale} agentId={boundAgent} />
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <AgentSelect
                  locale={locale}
                  agents={agents.data}
                  value={chosen}
                  onChange={setAgentId}
                />
                {chosen && (
                  <button
                    className={primaryClass}
                    type="button"
                    disabled={
                      busy || v.core_compatible === false || Boolean(v.yanked)
                    }
                    onClick={runBind}
                  >
                    {busy ? copy.binding : copy.bindTo}
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {signedIn && (
        <EntryActions
          locale={locale}
          registry={registry}
          viewer={viewer}
          kind="skills"
          entry={entry}
          detail={{ ...detail.data, locator: ver.data?.locator }}
          onMoved={onMoved}
        />
      )}
    </article>
  );
}

function ServerPanel({
  locale,
  registry,
  entry,
  signedIn,
  viewer,
}: {
  locale: Locale;
  registry: string;
  entry: { namespace: string; name: string };
  signedIn: boolean;
  viewer: string;
}) {
  const copy = catalogMessages[locale];
  const { fetch } = useApi();
  const [form, setForm] = useState({
    toolName: "",
    credential: "",
    acknowledged: false,
  });
  const [tools, setTools] = useState<string[]>([]);
  const [discovery, setDiscovery] = useState<{
    kind: "found" | "empty" | "forbidden" | "failed";
    count: number;
    message: string;
  } | null>(null);
  const [discovering, setDiscovering] = useState(false);
  const [agentId, setAgentId] = useState("");
  const [boundAgent, setBoundAgent] = useState("");
  const [busy, setBusy] = useState(false);
  const agents = useRuntimeAgents(viewer, signedIn);
  const latest = useQuery({
    queryKey: [viewer, "catalog-server", registry, entry.namespace, entry.name],
    queryFn: () =>
      fetch<{
        version: string;
        status: string;
        review?: { state?: string; reason?: string };
        server: {
          title?: string;
          description?: string;
          remotes?: { type: string; url: string }[];
          packages?: unknown[];
        };
      }>(
        catalogEntryPath(
          registry,
          "mcp",
          entry.namespace,
          entry.name,
          "latest",
        ),
        { cache: "no-store", signOutOnUnauthorized: false },
      ),
  });
  const draft = useQuery({
    queryKey: [
      viewer,
      "catalog-draft",
      registry,
      entry.namespace,
      entry.name,
      latest.data?.version,
      signedIn,
    ],
    enabled: signedIn && Boolean(latest.data?.version),
    retry: false,
    queryFn: () =>
      fetch<Draft>(
        `${catalogEntryPath(registry, "mcp", entry.namespace, entry.name, latest.data!.version)}/registration-draft`,
        { cache: "no-store" },
      ),
  });
  if (latest.isError)
    return (
      <p className="text-sm text-[color:var(--ol-muted)]">{copy.unavailable}</p>
    );
  if (!latest.data) return null;
  const s = latest.data.server;
  const inactive =
    latest.data.status === "deprecated" || latest.data.status === "deleted";
  const draftCode = errorCode(draft.error);
  const chosen = agentId || agents.data?.[0]?.id || "";
  const platform = platformMcpTool(draft.data);
  const discover = async () => {
    if (!draft.data) return;
    setDiscovering(true);
    setDiscovery(null);
    try {
      const res = await fetch<{ tools: { name: string }[] }>(
        "/api/v1/creator/agents/mcp-tools/discover",
        {
          method: "POST",
          body: {
            endpoint_url: draft.data.endpoint_url,
            mcp_transport: draft.data.mcp_transport,
            endpoint_auth_header: form.credential.trim(),
            endpoint_auth_header_name: draft.data.endpoint_auth_header_name,
          },
        },
      );
      setTools(res.tools.map((t) => t.name));
      setDiscovery({ ...mcpDiscoveryOutcome(res), message: "" });
      if (!form.toolName && res.tools[0])
        setForm((f) => ({ ...f, toolName: res.tools[0].name }));
    } catch (error) {
      setTools([]);
      const outcome = mcpDiscoveryOutcome({ error });
      setDiscovery({
        kind: outcome.kind,
        count: outcome.count,
        message: outcome.reason
          ? mcpDiscoveryFailureText(outcome.reason, copy)
          : catalogErrorText(error, locale, copy.failed),
      });
    } finally {
      setDiscovering(false);
    }
  };
  const submit = async () => {
    setBusy(true);
    try {
      await fetch(
        catalogBindingPath(registry, "mcp", entry.namespace, entry.name, latest.data!.version),
        {
          method: "POST",
          body: mcpBindingPayload({
            agentId: chosen,
            toolName: platform ? platform.toolName : form.toolName,
            credential: platform ? "" : form.credential,
            acknowledged: form.acknowledged,
          }),
        },
      );
      setBoundAgent(chosen);
      toast.success(copy.bound);
    } catch (error) {
      const outcome = mcpDiscoveryOutcome({ error });
      toast.error(
        outcome.reason
          ? mcpDiscoveryFailureText(outcome.reason, copy)
          : catalogErrorText(error, locale, copy.failed),
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className="ol-panel space-y-5 p-6">
      <header className="pr-8">
        <h2 className="text-xl font-black">
          {s.title || `${entry.namespace}/${entry.name}`}
        </h2>
        <div className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--ol-muted)]">
          {entry.namespace}/{entry.name} · {latest.data.version}
          <ReviewBadge locale={locale} entry={latest.data} />
        </div>
        {s.description && (
          <p className="mt-3 text-sm text-[color:var(--ol-muted)]">
            {s.description}
          </p>
        )}
      </header>
      <ul className="space-y-2 text-sm">
        {(s.remotes ?? []).map((r) => {
          const t = remoteTransportKey(r.type);
          return (
            <li
              key={`${r.type}-${r.url}`}
              className="flex flex-wrap items-center gap-2"
            >
              {t && <span className="ol-chip">{copy[t]}</span>}
              <code className="break-all">{r.url}</code>
            </li>
          );
        })}
      </ul>
      {inactive && <p className="text-sm font-bold">{copy.inactive}</p>}
      {!inactive && draft.isError && (
        <p className="text-sm text-[color:var(--ol-muted)]">
          {copy[draftErrorKey(draftCode)]}
        </p>
      )}
      <div className="space-y-3 border-t border-[color:var(--ol-line)] pt-4">
        {!signedIn ? (
          <p className="text-sm text-[color:var(--ol-muted)]">{copy.signIn}</p>
        ) : boundAgent ? (
          <AgentLink locale={locale} agentId={boundAgent} />
        ) : draft.data && !inactive ? (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
          >
            <AgentSelect
              locale={locale}
              agents={agents.data}
              value={chosen}
              onChange={setAgentId}
            />
            {platform && (
              <p className="text-sm" aria-label={copy.tool}>
                <span className="ol-chip">{platform.title || platform.toolName}</span>{" "}
                <code>{platform.toolName}</code>
              </p>
            )}
            {!platform && draft.data.endpoint_auth_header_name && (
              <input
                className={inputClass}
                type="password"
                autoComplete="off"
                aria-label={`${copy.credential} (${draft.data.endpoint_auth_header_name})`}
                placeholder={`${draft.data.endpoint_auth_header_name}`}
                value={form.credential}
                onChange={(e) =>
                  setForm({ ...form, credential: e.target.value })
                }
              />
            )}
            {!platform && (
              <div className="flex gap-2">
                <input
                  className={inputClass}
                  list={`tools-${entry.name}`}
                  aria-label={copy.tool}
                  placeholder={copy.tool}
                  value={form.toolName}
                  onChange={(e) => setForm({ ...form, toolName: e.target.value })}
                  required
                />
                <datalist id={`tools-${entry.name}`}>
                  {tools.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
                <button
                  className="ol-mini-btn shrink-0"
                  type="button"
                  onClick={discover}
                  disabled={discovering}
                >
                  {discovering ? copy.discovering : copy.discover}
                </button>
              </div>
            )}
            {!platform && discovery && (
              <p
                role={discovery.kind === "found" ? "status" : "alert"}
                className={
                  discovery.kind === "found"
                    ? "text-sm text-[color:var(--ol-muted)]"
                    : "text-sm font-bold text-red-700"
                }
              >
                {discovery.kind === "found" && copy.discoveredTools.replace("{count}", String(discovery.count))}
                {discovery.kind === "empty" && copy.discoveredNone}
                {discovery.kind === "forbidden" && (
                  <>
                    {copy.discoverForbidden}{" "}
                    <Link className="underline" href="/publish">
                      {copy.becomeCreator}
                    </Link>
                  </>
                )}
                {discovery.kind === "failed" && copy.discoverFailed.replace("{reason}", discovery.message)}
              </p>
            )}
            <label className="flex items-start gap-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={form.acknowledged}
                onChange={(e) =>
                  setForm({ ...form, acknowledged: e.target.checked })
                }
                required
              />
              {copy.acknowledge}
            </label>
            <button
              className={primaryClass}
              type="submit"
              disabled={busy || !chosen || !form.acknowledged}
            >
              {busy ? copy.binding : copy.bindTo}
            </button>
          </form>
        ) : null}
      </div>
      {signedIn && (
        <EntryActions
          locale={locale}
          registry={registry}
          viewer={viewer}
          kind="mcp"
          entry={entry}
          detail={undefined}
        />
      )}
    </article>
  );
}

function useRuntimeAgents(viewer: string, enabled: boolean) {
  const { fetch } = useApi();
  return useQuery({
    queryKey: [viewer, "catalog-runtime-agents"],
    enabled,
    retry: false,
    queryFn: async () => {
      try {
        return runtimeAgents(
          await fetch<unknown>("/api/v1/creator/agents?limit=100&offset=0", {
            cache: "no-store",
            signOutOnUnauthorized: false,
          }),
        );
      } catch {
        return [];
      }
    },
  });
}

function AgentSelect({
  locale,
  agents,
  value,
  onChange,
}: {
  locale: Locale;
  agents: { id: string; name: string }[] | undefined;
  value: string;
  onChange: (id: string) => void;
}) {
  const copy = catalogMessages[locale];
  if (!agents) return null;
  if (agents.length === 0)
    return (
      <p className="flex flex-wrap items-center gap-2 text-sm text-[color:var(--ol-muted)]">
        {copy.noRuntimeAgent}
        <Link className="ol-mini-btn" href="/publish">
          {copy.connectAgent}
          <ArrowUpRight size={14} />
        </Link>
      </p>
    );
  return (
    <select
      className={`${inputClass} max-w-64`}
      aria-label={copy.agent}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      {agents.map((a) => (
        <option key={a.id} value={a.id}>
          {a.name}
        </option>
      ))}
    </select>
  );
}

function AgentLink({ locale, agentId }: { locale: Locale; agentId: string }) {
  const copy = catalogMessages[locale];
  return (
    <Link
      className={primaryClass}
      href={`/hub/agents/${agentId}/onboarding#agent-resources`}
    >
      {copy.openAgent}
      <ArrowUpRight size={15} />
    </Link>
  );
}
