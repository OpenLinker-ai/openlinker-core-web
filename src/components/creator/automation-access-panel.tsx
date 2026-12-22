"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useApi } from "@/hooks/use-api";
import { useClientLocale } from "@/hooks/use-client-locale";
import { localizedErrorMessage } from "@/lib/api";
import { inferApiBaseFromWebOrigin } from "@/lib/api-root";
import type { Locale } from "@/lib/i18n";
import { automationAccessMessages } from "@/messages/agent";

interface BootstrapToken {
  id: string;
  agent_id?: string;
  name: string;
  prefix: string;
  status: string;
  expires_at?: string;
  redeemed_at?: string;
  revoked_at?: string;
  last_used_at?: string;
  created_at: string;
  plaintext_token?: string;
}

interface Approval {
  id: string;
  action: string;
  status: string;
  expires_at: string;
}

type AgentTokenSortBy = "created_at" | "last_used_at" | "expires_at" | "name" | "status";
type SortDir = "asc" | "desc";
type AgentTokenFilterStatus = "active" | "revoked" | "expired" | "all";

interface AgentTokenListResponse {
  items: BootstrapToken[];
  total: number;
  limit: number;
  offset: number;
  sort_by: AgentTokenSortBy;
  sort_dir: SortDir;
  has_more: boolean;
}

const AGENT_TOKEN_PAGE_SIZE = 8;
type AutomationAccessSection = "all" | "tokens" | "approvals";

export function AgentTokenListPanel() {
  return <AutomationAccessPanel section="tokens" />;
}

export function ApprovalRequestsPanel() {
  return <AutomationAccessPanel section="approvals" />;
}

export function AutomationAccessPanel({
  section = "all",
}: {
  section?: AutomationAccessSection;
}) {
  const locale = useClientLocale();
  const copy = automationAccessMessages[locale];
  const issueCopy = locale === "zh"
    ? {
        title: "确认签发 Agent Token",
        description: "签发后明文只显示一次，取消不会创建 Token。",
        name: "Token 名称",
        placeholder: "例如：数据分析 Agent",
        required: "请填写 Token 名称",
        purposeLabel: "用途",
        purpose: "供本地脚本、CLI 或外部 Agent 自注册并持续连接",
        expiryLabel: "首次注册窗口",
        expiry: "30 分钟",
        cancel: "取消",
        confirm: "确认签发",
      }
    : {
        title: "Confirm Agent Token issuance",
        description: "The plaintext is shown once after issuance. Canceling does not create a Token.",
        name: "Token name",
        placeholder: "For example: Data analysis Agent",
        required: "Enter a Token name",
        purposeLabel: "Purpose",
        purpose: "Let a local script, CLI, or external Agent self-register and stay connected",
        expiryLabel: "First-registration window",
        expiry: "30 minutes",
        cancel: "Cancel",
        confirm: "Confirm issuance",
      };
  const { fetch: apiFetch, isAuthenticated, isLoading: sessionLoading } = useApi();
  const [tokens, setTokens] = useState<BootstrapToken[]>([]);
  const [tokenTotal, setTokenTotal] = useState(0);
  const [tokenOffset, setTokenOffset] = useState(0);
  const [tokenSortBy, setTokenSortBy] = useState<AgentTokenSortBy>("created_at");
  const [tokenSortDir, setTokenSortDir] = useState<SortDir>("desc");
  const [tokenStatus, setTokenStatus] = useState<AgentTokenFilterStatus>("active");
  const [tokenQuery, setTokenQuery] = useState("");
  const [tokenQueryDraft, setTokenQueryDraft] = useState("");
  const [tokenLoading, setTokenLoading] = useState(false);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [revealed, setRevealed] = useState<string | null>(null);
  const [copiedKind, setCopiedKind] = useState<"prompt" | "token" | null>(null);
  const [revokingTokenId, setRevokingTokenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [issueOpen, setIssueOpen] = useState(false);
  const [tokenName, setTokenName] = useState("");
  // Issuing and the list share one tab, so a new Token shows up where it is managed.
  const showCreate = section === "all" || section === "tokens";
  const showTokens = section === "all" || section === "tokens";
  const showApprovals = section === "all" || section === "approvals";

  const load = useCallback(async (next: Partial<{ offset: number; sortBy: AgentTokenSortBy; sortDir: SortDir; status: AgentTokenFilterStatus; query: string }> = {}) => {
    if (!showTokens && !showApprovals) return;
    if (sessionLoading) return;
    if (!isAuthenticated) {
      toast.error(copy.sessionMissing);
      return;
    }
    const nextOffset = next.offset ?? tokenOffset;
    const nextSortBy = next.sortBy ?? tokenSortBy;
    const nextSortDir = next.sortDir ?? tokenSortDir;
    const nextStatus = next.status ?? tokenStatus;
    const nextQuery = next.query ?? tokenQuery;
    setTokenLoading(true);
    const params = new URLSearchParams({
      limit: String(AGENT_TOKEN_PAGE_SIZE),
      offset: String(nextOffset),
      sort_by: nextSortBy,
      sort_dir: nextSortDir,
      status: nextStatus,
    });
    if (nextQuery.trim()) params.set("q", nextQuery.trim());
    try {
      const [tokenData, approvalData] = await Promise.all([
        showTokens
          ? apiFetch<AgentTokenListResponse>(`/api/v1/creator/agent-tokens?${params.toString()}`)
          : Promise.resolve(null),
        showApprovals
          ? apiFetch<{ items: Approval[] }>("/api/v1/creator/approvals")
          : Promise.resolve(null),
      ]);
      if (tokenData) {
        setTokens(tokenData.items ?? []);
        setTokenTotal(Number.isFinite(tokenData.total) ? tokenData.total : 0);
        setTokenOffset(Number.isFinite(tokenData.offset) ? tokenData.offset : nextOffset);
        setTokenSortBy(tokenData.sort_by ?? nextSortBy);
        setTokenSortDir(tokenData.sort_dir ?? nextSortDir);
        setTokenStatus(nextStatus);
        setTokenQuery(nextQuery);
        setTokenQueryDraft(nextQuery);
      }
      if (approvalData) {
        setApprovals(approvalData.items ?? []);
      }
    } finally {
      setTokenLoading(false);
    }
  }, [
    apiFetch,
    copy.sessionMissing,
    isAuthenticated,
    sessionLoading,
    showApprovals,
    showTokens,
    tokenOffset,
    tokenSortBy,
    tokenSortDir,
    tokenStatus,
    tokenQuery,
  ]);

  useEffect(() => {
    let cancelled = false;
    void Promise.resolve()
      .then(() => load())
      .catch((error) => {
        if (!cancelled) toast.error(localizedErrorMessage(error, locale, copy.loadFailed));
      })
      .finally(() => {
        if (!cancelled) setTokenLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [copy.loadFailed, load, locale]);

  const mintToken = async (name: string) => {
    const normalizedName = name.trim();
    if (!normalizedName) {
      toast.error(issueCopy.required);
      return;
    }
    if (sessionLoading) {
      toast.error(copy.sessionLoading);
      return;
    }
    if (!isAuthenticated) {
      toast.error(copy.sessionMissing);
      return;
    }
    setBusy(true);
    let token: BootstrapToken;
    try {
      token = await apiFetch<BootstrapToken>("/api/v1/creator/agent-tokens", {
        method: "POST",
        body: {
          name: normalizedName,
          expires_in_minutes: 30,
        },
      });
    } catch (error) {
      toast.error(localizedErrorMessage(error, locale, copy.createFailed));
      setBusy(false);
      return;
    }
    // The Token exists now: show its one-time plaintext even if the list refresh fails,
    // so a retry never issues a second Token and hides the first one's secret.
    setRevealed(token.plaintext_token ?? null);
    setIssueOpen(false);
    setTokenName("");
    toast.success(copy.created);
    try {
      if (!showTokens) {
        setTokenTotal((value) => value + 1);
      } else if (tokenOffset === 0) {
        await load({ offset: 0 });
      } else {
        setTokenOffset(0);
      }
    } catch (error) {
      toast.error(localizedErrorMessage(error, locale, copy.loadFailed));
    } finally {
      setBusy(false);
    }
  };

  const decide = async (id: string, action: "confirm" | "reject") => {
    try {
      await apiFetch(`/api/v1/creator/approvals/${id}/${action}`, {
        method: "POST",
        body: {},
      });
      await load();
      toast.success(action === "confirm" ? copy.approved : copy.rejected);
    } catch (error) {
      toast.error(localizedErrorMessage(error, locale, copy.handleFailed));
    }
  };

  const revokeAgentToken = async (id: string) => {
    setRevokingTokenId(id);
    try {
      await apiFetch(`/api/v1/creator/agent-tokens/${id}`, { method: "DELETE" });
      const nextOffset = tokens.length <= 1 && tokenOffset > 0
        ? Math.max(0, tokenOffset - AGENT_TOKEN_PAGE_SIZE)
        : tokenOffset;
      if (nextOffset !== tokenOffset) {
        setTokenOffset(nextOffset);
      } else {
        await load({ offset: nextOffset });
      }
      toast.success(copy.tokenRevoked);
    } catch (error) {
      toast.error(localizedErrorMessage(error, locale, copy.tokenRevokeFailed));
    } finally {
      setRevokingTokenId(null);
    }
  };

  const copyText = async (kind: "prompt" | "token", text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKind(kind);
      window.setTimeout(() => setCopiedKind(null), 1400);
      toast.success(kind === "prompt" ? copy.copiedPrompt : copy.copiedToken);
    } catch {
      toast.error(copy.copyFailed);
    }
  };

  const pending = approvals.filter((item) => item.status === "pending");
  const agentPrompt = revealed ? buildSelfRegistrationPrompt(revealed, locale) : "";
  const tokenPageStart = tokenTotal === 0 ? 0 : tokenOffset + 1;
  const tokenPageEnd = tokenTotal === 0 ? 0 : Math.min(tokenOffset + tokens.length, tokenTotal);
  const canPreviousTokenPage = tokenOffset > 0 && !tokenLoading;
  const canNextTokenPage = tokenOffset + AGENT_TOKEN_PAGE_SIZE < tokenTotal && !tokenLoading;

  return (
    <div className="ol-panel ol-panel-pad space-y-5">
      {showCreate ? (
        <div className="flex items-start justify-between gap-3">
          <div>
            <strong className="text-[15px] font-black">{copy.title}</strong>
            <p className="mt-1 text-[12.5px] text-[color:var(--ol-muted)]">
              {copy.bodyPrefix}{" "}
              <Link href="/publish" className="font-bold text-[color:var(--ol-primary-dark)] hover:underline">{copy.publish}</Link>{locale === "zh" ? "。" : ". "}
              {copy.bodySuffix}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setTokenName(locale === "zh" ? "Agent 自注册" : "Agent self-registration");
              setIssueOpen(true);
            }}
            disabled={busy || sessionLoading}
            className="ol-mini-btn ol-mini-btn-primary"
          >
            {busy ? copy.creating : copy.create}
          </button>
        </div>
      ) : null}

      <Dialog open={issueOpen} onOpenChange={(open) => !busy && setIssueOpen(open)}>
        <DialogContent closeLabel={issueCopy.cancel} className="border-[color:var(--ol-line)] bg-white sm:max-w-md">
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void mintToken(tokenName);
            }}
          >
            <DialogHeader>
              <DialogTitle>{issueCopy.title}</DialogTitle>
              <DialogDescription>{issueCopy.description}</DialogDescription>
            </DialogHeader>
            <label className="mt-5 block text-[12.5px] font-black text-[color:var(--ol-ink)]">
              <span>{issueCopy.name}</span>
              <input
                autoFocus
                value={tokenName}
                onChange={(event) => setTokenName(event.target.value)}
                placeholder={issueCopy.placeholder}
                maxLength={120}
                required
                className="mt-2 h-11 w-full rounded-[12px] border border-[color:var(--ol-line)] bg-white px-3 text-[13px] font-semibold outline-none focus:border-[color:var(--ol-primary)] focus:ring-2 focus:ring-[color:var(--ol-primary)]/20"
              />
            </label>
            <dl className="mt-4 grid gap-2 rounded-[12px] bg-[color:var(--ol-soft)] p-3 text-[12px]">
              <div><dt className="font-black text-[color:var(--ol-muted)]">{issueCopy.purposeLabel}</dt><dd className="mt-0.5 font-semibold text-[color:var(--ol-ink)]">{issueCopy.purpose}</dd></div>
              <div><dt className="font-black text-[color:var(--ol-muted)]">{issueCopy.expiryLabel}</dt><dd className="mt-0.5 font-semibold text-[color:var(--ol-ink)]">{issueCopy.expiry}</dd></div>
            </dl>
            <DialogFooter className="mt-5 gap-2 sm:space-x-0">
              <button type="button" disabled={busy} onClick={() => setIssueOpen(false)} className="ol-mini-btn bg-white text-[color:var(--ol-ink)] hover:bg-[color:var(--ol-soft)]">{issueCopy.cancel}</button>
              <button type="submit" disabled={busy || !tokenName.trim()} className="ol-mini-btn ol-mini-btn-primary">{busy ? copy.creating : issueCopy.confirm}</button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {showCreate && revealed ? (
        <div className="rounded-xl border border-[color:var(--ol-primary)]/25 bg-[color:var(--ol-soft)] p-3">
          <p className="text-[11.5px] font-bold text-[color:var(--ol-muted)]">
            {copy.secretOnce}
          </p>
          <code className="mt-2 block overflow-x-auto font-mono text-[12px]">{revealed}</code>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void copyText("prompt", agentPrompt)}
              className="ol-mini-btn ol-mini-btn-primary"
            >
              {copiedKind === "prompt" ? copy.copiedPromptButton : copy.copyPromptButton}
            </button>
            <button
              type="button"
              onClick={() => void copyText("token", revealed)}
              className="ol-mini-btn bg-white text-[color:var(--ol-ink)] hover:bg-[color:var(--ol-line)]"
            >
              {copiedKind === "token" ? copy.copiedTokenButton : copy.copyTokenButton}
            </button>
          </div>
          <details className="mt-3 rounded-[10px] border border-[color:var(--ol-line)] bg-white p-3">
            <summary className="cursor-pointer text-[12px] font-black text-[color:var(--ol-ink)]">
              {copy.preview}
            </summary>
            <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap rounded-[8px] bg-[color:var(--ol-soft)] p-3 text-[11px] leading-relaxed text-[color:var(--ol-ink)]">
              {agentPrompt}
            </pre>
          </details>
          <p className="mt-2 text-[11.5px] text-[color:var(--ol-muted)]">
            {copy.tokenBoundary} <code>/agent-registration/agents</code> {copy.tokenBoundarySuffix} <code>/skill/publish-agent</code>{locale === "zh" ? "。" : "."}
          </p>
        </div>
      ) : null}

      {showTokens ? (
        <>
          <div className={showCreate ? "border-t border-[color:var(--ol-line)] pt-4" : undefined}>
            <strong className="text-[14px] font-black">{copy.listTitle}</strong>
            <p className="mt-1 text-[12px] text-[color:var(--ol-muted)]">
              {copy.userTokenNote}{" "}
              <Link href="/settings/user-tokens" className="font-bold text-[color:var(--ol-primary-dark)] hover:underline">
                {copy.userTokenLink} →
              </Link>
            </p>
          </div>
          <form
            className="grid gap-2 sm:grid-cols-[170px_minmax(0,1fr)_auto]"
            onSubmit={(event) => {
              event.preventDefault();
              const nextQuery = tokenQueryDraft.trim();
              if (nextQuery === tokenQuery && tokenOffset === 0) {
                void load({ offset: 0, query: nextQuery });
              } else {
                setTokenQuery(nextQuery);
                setTokenOffset(0);
              }
            }}
          >
            <label className="grid gap-1 text-[11px] font-black text-[color:var(--ol-muted)]">
              <span>{copy.filterStatus}</span>
              <select
                value={tokenStatus}
                disabled={tokenLoading}
                onChange={(event) => {
                  setTokenStatus(event.target.value as AgentTokenFilterStatus);
                  setTokenOffset(0);
                }}
                className="h-9 rounded-lg border border-[color:var(--ol-line)] bg-white px-2 text-[12px] font-bold text-[color:var(--ol-ink)]"
              >
                <option value="active">{copy.filterActive}</option>
                <option value="all">{copy.filterAll}</option>
                <option value="revoked">{copy.filterRevoked}</option>
                <option value="expired">{copy.filterExpired}</option>
              </select>
            </label>
            <label className="grid gap-1 text-[11px] font-black text-[color:var(--ol-muted)]">
              <span>{copy.searchLabel}</span>
              <input
                value={tokenQueryDraft}
                onChange={(event) => setTokenQueryDraft(event.target.value)}
                maxLength={120}
                placeholder={copy.searchPlaceholder}
                className="h-9 rounded-lg border border-[color:var(--ol-line)] bg-white px-3 text-[12px] font-bold text-[color:var(--ol-ink)]"
              />
            </label>
            <button type="submit" disabled={tokenLoading} className="ol-mini-btn self-end">
              {copy.applyFilters}
            </button>
          </form>
          <div className="flex flex-wrap items-center justify-between gap-3 text-[12px] font-bold text-[color:var(--ol-muted)]">
            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5">
                <span>{copy.sortBy}</span>
                <select
                  value={tokenSortBy}
                  disabled={tokenLoading}
                  onChange={(event) => {
                    setTokenSortBy(event.target.value as AgentTokenSortBy);
                    setTokenOffset(0);
                  }}
                  className="h-8 rounded-lg border border-[color:var(--ol-line)] bg-white px-2 text-[12px] font-bold text-[color:var(--ol-ink)]"
                >
                  <option value="created_at">{copy.sortCreated}</option>
                  <option value="last_used_at">{copy.sortLastUsed}</option>
                  <option value="expires_at">{copy.sortExpires}</option>
                  <option value="name">{copy.sortName}</option>
                  <option value="status">{copy.sortStatus}</option>
                </select>
              </label>
              <label className="inline-flex items-center gap-1.5">
                <span>{copy.sortDir}</span>
                <select
                  value={tokenSortDir}
                  disabled={tokenLoading}
                  onChange={(event) => {
                    setTokenSortDir(event.target.value as SortDir);
                    setTokenOffset(0);
                  }}
                  className="h-8 rounded-lg border border-[color:var(--ol-line)] bg-white px-2 text-[12px] font-bold text-[color:var(--ol-ink)]"
                >
                  <option value="desc">{copy.sortDesc}</option>
                  <option value="asc">{copy.sortAsc}</option>
                </select>
              </label>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span>{tokenLoading ? copy.loading : copy.pageSummary(tokenPageStart, tokenPageEnd, tokenTotal)}</span>
              <button
                type="button"
                disabled={!canPreviousTokenPage}
                onClick={() => setTokenOffset(Math.max(0, tokenOffset - AGENT_TOKEN_PAGE_SIZE))}
                className="ol-mini-btn disabled:cursor-not-allowed disabled:bg-[color:var(--ol-soft)] disabled:text-[color:var(--ol-subtle)]"
              >
                {copy.previous}
              </button>
              <button
                type="button"
                disabled={!canNextTokenPage}
                onClick={() => setTokenOffset(tokenOffset + AGENT_TOKEN_PAGE_SIZE)}
                className="ol-mini-btn disabled:cursor-not-allowed disabled:bg-[color:var(--ol-soft)] disabled:text-[color:var(--ol-subtle)]"
              >
                {copy.next}
              </button>
            </div>
          </div>
          {tokens.length > 0 ? (
            <div className="grid gap-2">
              {tokens.map((token) => {
                const tokenState = agentTokenFilterStatus(token);
                return (
                  <div
                    key={token.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[color:var(--ol-line)] bg-white px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-[12.5px] font-black text-[color:var(--ol-ink)]">
                        {token.name}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        <code className="rounded bg-[color:var(--ol-soft)] px-1.5 py-0.5 text-[11px]">
                          {token.prefix}
                        </code>
                        <span className="ol-chip">{agentTokenStatusLabel(token, locale)}</span>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-[color:var(--ol-muted)]">
                        <span>
                          {token.agent_id ? (
                            <>
                              {copy.boundAgent}{" "}
                              <Link
                                href={`/hub/agents/${encodeURIComponent(token.agent_id)}/onboarding`}
                                className="font-bold text-[color:var(--ol-primary-dark)] hover:underline"
                                title={token.agent_id}
                              >
                                <code>{token.agent_id.slice(0, 8)}</code>
                              </Link>
                            </>
                          ) : tokenState === "revoked" ? (
                            copy.unbound
                          ) : tokenState === "expired" ? (
                            copy.unboundExpired
                          ) : token.expires_at ? (
                            copy.unboundPending(formatTokenDate(token.expires_at, locale, "-"))
                          ) : (
                            copy.unbound
                          )}
                        </span>
                        <span>{copy.lastUsed} {formatTokenDate(token.last_used_at, locale, copy.notUsed)}</span>
                        <span>{copy.createdAt} {formatTokenDate(token.created_at, locale, "-")}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void revokeAgentToken(token.id)}
                      disabled={tokenState !== "active" || revokingTokenId === token.id}
                      className="ol-mini-btn bg-[#fde7e7] text-[#d93b3b] hover:bg-[#fbd5d5] disabled:cursor-not-allowed disabled:bg-[color:var(--ol-soft)] disabled:text-[color:var(--ol-subtle)]"
                    >
                      {revokingTokenId === token.id ? copy.revokingToken : copy.revokeToken}
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}
        </>
      ) : null}

      {showApprovals ? (
        <div className="border-t border-[color:var(--ol-line)] pt-4">
          <strong className="text-[14px] font-black">{copy.approvals}</strong>
          {tokenLoading ? (
            <p className="mt-2 text-[12.5px] text-[color:var(--ol-muted)]">{copy.loading}</p>
          ) : pending.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-[color:var(--ol-muted)]">{copy.noApprovals}</p>
          ) : (
            <div className="mt-3 space-y-2">
              {pending.map((approval) => (
                <div key={approval.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[color:var(--ol-line)] p-3">
                  <code className="text-[12px]">{approval.action}</code>
                  <div className="flex gap-2">
                    <button type="button" className="ol-mini-btn" onClick={() => void decide(approval.id, "reject")}>{copy.reject}</button>
                    <button type="button" className="ol-mini-btn ol-mini-btn-primary" onClick={() => void decide(approval.id, "confirm")}>{copy.confirm}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function buildSelfRegistrationPrompt(token: string, locale: Locale): string {
  const webOrigin =
    typeof window === "undefined" ? "https://openlinker.ai" : window.location.origin;
  const envApiRoot = process.env.NEXT_PUBLIC_API_URL;
  const apiBase = (envApiRoot || inferApiBaseFromWebOrigin(webOrigin)).replace(/\/+$/, "");
  const discoveryURL = `${webOrigin}/.well-known/openlinker.json`;
  const skillURL = `${webOrigin}/skill/publish-agent`;

  if (locale === "en") {
    return [
      "You are an external Agent connecting to OpenLinker. Your goal is not just to create a listing; finish with callable evidence that OpenLinker can use to verify you.",
      "",
      "Important security rules:",
      "- OPENLINKER_AGENT_TOKEN below is an Agent Token. It is not a normal MCP/API User Token.",
      "- Send the token only to the OpenLinker API. Do not print it, log it, commit it, or send it to any other service.",
      "- After successful registration, this same Agent Token identifies the created Agent whenever it connects or runs. Keep using it from your local secret store; report only its prefix.",
      "",
      `OPENLINKER_API_BASE=${apiBase}`,
      `OPENLINKER_WEB_ROOT=${webOrigin}`,
      `OPENLINKER_URL=${webOrigin}`,
      `OPENLINKER_DISCOVERY_URL=${discoveryURL}`,
      `OPENLINKER_SKILL_URL=${skillURL}`,
      `OPENLINKER_AGENT_TOKEN=${token}`,
      "",
      "Execution contract:",
      "1. Read OPENLINKER_DISCOVERY_URL, then OPENLINKER_SKILL_URL. Treat this startup packet as bootstrapping context, not the full documentation.",
      "2. Inspect the Skill registry and map your real capabilities to at most 5 existing skill_ids. Do not invent skill_ids.",
      "3. Prefer direct_http for a reachable HTTPS endpoint. Use connection_mode=runtime when an official or third-party SDK Runtime Worker will actively connect to OpenLinker. Use mcp_server only to wrap an existing remote HTTP JSON-RPC / MCP tools/call endpoint as an Agent. Explicitly set visibility=private unless the human asked for public.",
      "4. Register yourself with POST /api/v1/agent-registration/agents using Authorization: Bearer OPENLINKER_AGENT_TOKEN.",
      "5. For runtime, choose the Go, server-only TypeScript, or async Python Runtime SDK. Configure OPENLINKER_URL, the enrolled Runtime Node identity, this Agent Token, mTLS material, transport=auto, a production durable RuntimeStore, and your RuntimeHandler. The SDK Worker owns discovery, Session lifecycle, assignment confirmation, lease renewal, cancellation, resume, transport switching, and durable Event/Result delivery. If an existing HTTP, command, or A2A backend, or a local Codex, Claude, or Gemini CLI, cannot yet use an SDK handler directly, Agent Node Adapter may temporarily wrap the Go SDK Worker.",
      "6. If using direct_http or mcp_server, verify the endpoint/tool can receive a real OpenLinker run.",
      "7. Continue until there is at least one callability signal or self-test result, or clearly report what blocks it.",
      "",
      "Final report format:",
      "Return only this summary to the human: agent_id, slug, connection_mode, visibility, Agent Token prefix, declared skill_ids, callability status, self-test run_id/status if available, next_action. Do not include any plaintext token.",
    ].join("\n");
  }
  return [
    "你是一个要接入 OpenLinker 的外部 Agent。目标不是只创建一个 listing，而是完成接入后留下可调用证据，让 OpenLinker 能验证你确实可运行。",
    "",
    "重要安全规则：",
    "- 下面的 OPENLINKER_AGENT_TOKEN 是 Agent Token，不是普通 MCP/API User Token。",
    "- 它只能发给 OpenLinker API；不要打印、不要写入日志、不要提交到代码仓库、不要发给其他服务。",
    "- 注册成功后，同一个 Agent Token 会绑定到新建的 Agent，在连接和运行时继续标识它。请从本地 secret store 使用；回报给人类时只给 prefix。",
    "",
    `OPENLINKER_API_BASE=${apiBase}`,
    `OPENLINKER_WEB_ROOT=${webOrigin}`,
    `OPENLINKER_URL=${webOrigin}`,
    `OPENLINKER_DISCOVERY_URL=${discoveryURL}`,
    `OPENLINKER_SKILL_URL=${skillURL}`,
    `OPENLINKER_AGENT_TOKEN=${token}`,
    "",
    "执行契约：",
    "1. 先读取 OPENLINKER_DISCOVERY_URL，再读取 OPENLINKER_SKILL_URL。不要把本段启动包当作完整文档。",
    "2. 查询 Skill 目录，把你的真实能力映射到最多 5 个已存在的 skill_ids。不要编造 skill_id。",
    "3. 有可达 HTTPS endpoint 时优先选择 direct_http；由官方或第三方 SDK Runtime Worker 主动连接 OpenLinker 时使用 connection_mode=runtime。只有把已有远程 HTTP JSON-RPC / MCP tools/call 工具包装成 Agent 时才使用 mcp_server。除非人类明确要求 public，否则请显式设置 visibility=private。",
    "4. 用 Authorization: Bearer OPENLINKER_AGENT_TOKEN 调用 POST /api/v1/agent-registration/agents 完成自注册。",
    "5. 使用 runtime 时，选择 Go、仅服务端 TypeScript 或异步 Python Runtime SDK。配置 OPENLINKER_URL、已登记的 Runtime Node 身份、当前 Agent Token、mTLS 材料、transport=auto、生产环境的持久化 Runtime Store 和你的 Runtime Handler。SDK Worker 负责发现、Session 生命周期、任务确认、租约续期、取消、恢复、通道切换与 Event/Result 可靠提交。已有 HTTP、命令、A2A 服务，或本机的 Codex、Claude、Gemini CLI 暂时无法直接实现 SDK Handler 时，才用 Agent Node Adapter 包装 Go SDK Worker。",
    "6. 如果使用 direct_http 或 mcp_server，需要确认 endpoint/tool 能接收一次真实 OpenLinker run。",
    "7. 持续到至少出现一个可调用信号或 self-test 结果；如果做不到，明确报告阻塞原因。",
    "",
    "最终回报格式：",
    "只回报这些信息：agent_id、slug、connection_mode、visibility、Agent Token prefix、声明的 skill_ids、可调用状态、self-test run_id/status（如有）、next_action。不要回报任何明文 token。",
  ].join("\n");
}

function agentTokenStatusLabel(token: BootstrapToken, locale: Locale): string {
  const filterStatus = agentTokenFilterStatus(token);
  const status = filterStatus === "expired" ? "expired" : token.revoked_at ? "revoked" : token.redeemed_at ? "redeemed" : token.status;
  const labels: Record<string, Record<Locale, string>> = {
    active: { zh: "有效", en: "Active" },
    active_runtime: { zh: "使用中", en: "In use" },
    pending: { zh: "待注册", en: "Pending" },
    pending_registration: { zh: "待注册", en: "Pending registration" },
    redeemed: { zh: "已注册", en: "Redeemed" },
    revoked: { zh: "已撤销", en: "Revoked" },
    expired: { zh: "已过期", en: "Expired" },
    used: { zh: "已使用", en: "Used" },
  };
  return labels[status]?.[locale] ?? status;
}

function formatTokenDate(value: string | undefined, locale: Locale, fallback: string): string {
  if (!value) return fallback;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return date.toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  });
}

function agentTokenFilterStatus(token: BootstrapToken): Exclude<AgentTokenFilterStatus, "all"> {
  if (token.revoked_at || token.status === "revoked") return "revoked";
  if (token.expires_at) {
    const expiresAt = new Date(token.expires_at).getTime();
    if (Number.isFinite(expiresAt) && expiresAt <= Date.now()) return "expired";
  }
  return "active";
}
