"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { Icon, type IconName } from "@/components/ui/icon";
import { useApi } from "@/hooks/use-api";
import { useHydrated } from "@/hooks/use-hydrated";
import type { Locale } from "@/lib/i18n";
import {
  availabilityStatusLabel,
  localizedBackendText,
  localizedBackendTextList,
} from "@/lib/i18n-labels";
import { cn } from "@/lib/utils";
import { readPlatformFeaturesInBrowser } from "@/lib/platform-features-client";
import { sharingMessages } from "@/messages/agent-sharing";
import { agentPresenceMessages } from "@/messages/agent-presence";

type NotificationTone = "issue" | "recovered" | "waiting" | "notice";

type NotificationItem = {
  id: string;
  agentId: string;
  title: string;
  body: string;
  createdAt: string;
  href: string;
  icon: IconName;
  unread: boolean;
  tone: NotificationTone;
  source: "availability_alert" | "notification";
};

export type NotificationRecord = {
  id: string;
  kind: string;
  resource?: { type?: string; id?: string; slug?: string; name?: string };
  payload?: Record<string, unknown>;
  occurrence_count?: number;
  last_occurred_at?: string;
  read_at?: string | null;
  source_alert_id?: string | null;
  created_at?: string;
};

export type NotificationPage = {
  items: NotificationRecord[];
  unread: number;
  next_cursor?: string;
};

const TONE_CHIP: Record<NotificationTone, string> = {
  issue: "ol-chip-amber",
  recovered: "ol-chip-green",
  waiting: "ol-chip-blue",
  notice: "",
};

function readPath(item: NotificationItem): string {
  const id = encodeURIComponent(item.id);
  return item.source === "notification"
    ? `/api/v1/notifications/${id}/read`
    : `/api/v1/creator/availability-alerts/${id}/read`;
}

export type AvailabilityAlert = {
  id: string;
  agent_id: string;
  agent_slug?: string;
  agent_name?: string;
  type: string;
  severity: string;
  availability_status: string;
  consecutive_failures: number;
  title: string;
  message: string;
  last_error?: string;
  repair_hints?: string[];
  read_at?: string;
  created_at: string;
  updated_at: string;
};

export function InboxCenter({
  availabilityAlerts = [],
  notifications,
  locale = "zh",
}: {
  availabilityAlerts?: AvailabilityAlert[];
  notifications?: NotificationPage | null;
  locale?: Locale;
}) {
  const { fetch: apiFetch } = useApi();
  const router = useRouter();
  const hydrated = useHydrated();
  const records = notifications ?? null;
  const [items, setItems] = useState<NotificationItem[]>(() =>
    records
      ? uniqueItems(records.items.map((record) => recordToNotification(record, availabilityAlerts, locale)))
      : availabilityAlerts.map((alert) => alertToNotification(alert, locale)),
  );
  const [serverUnread, setServerUnread] = useState(records?.unread ?? 0);
  const [nextCursor, setNextCursor] = useState(records?.next_cursor ?? "");
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [pendingReadIDs, setPendingReadIDs] = useState<Set<string>>(() => new Set());
  const syncGenerationRef = useRef(0);
  const inFlightReadIDsRef = useRef(new Set<string>());
  const markAllInFlightRef = useRef(false);
  const loadMoreInFlightRef = useRef(false);
  const recordCopy = agentPresenceMessages[locale].inbox;
  const alertCopy =
    locale === "zh"
      ? {
          kicker: "通知中心",
          scopeTitle: "告警范围",
          scopeBody: "仅显示服务端可用性巡检产生的 Agent 异常与恢复记录。",
          total: "全部告警",
          markAll: "全部已读",
          stream: "可用性告警",
          unread: (n: number) => `${n} 未读`,
          empty: "暂无可用性告警。巡检发现 Agent 异常或恢复后，记录会出现在这里。",
          new: "新",
          read: "已读",
          issue: "连接异常",
          recovered: "已恢复",
          overview: "告警概览",
          affectedAgents: "涉及 Agent",
          shortcuts: "快捷入口",
          usage: "运行历史",
          hub: "Agent 管理",
          notifications: "通知设置",
        }
      : {
          kicker: "Inbox",
          scopeTitle: "Alert scope",
          scopeBody: "Only Agent failures and recoveries reported by server-side availability probes appear here.",
          total: "All alerts",
          markAll: "Mark all read",
          stream: "Availability alerts",
          unread: (n: number) => `${n} unread`,
          empty: "No availability alerts. A record will appear when a probe detects an Agent failure or recovery.",
          new: "New",
          read: "Read",
          issue: "Connection issue",
          recovered: "Recovered",
          overview: "Alert overview",
          affectedAgents: "Affected Agents",
          shortcuts: "Shortcuts",
          usage: "Run history",
          hub: "Agent Console",
          notifications: "Notification settings",
        };
  const copy = records
    ? {
        ...alertCopy,
        scopeTitle: recordCopy.heading,
        scopeBody: "",
        stream: recordCopy.stream,
        empty: recordCopy.empty,
        overview: recordCopy.overview,
        markAll: recordCopy.markShown,
      }
    : alertCopy;

  useEffect(() => {
    const generation = ++syncGenerationRef.current;
    let active = true;
    queueMicrotask(() => {
      if (!active || generation !== syncGenerationRef.current) return;
      setItems(
        records
          ? uniqueItems(records.items.map((record) => recordToNotification(record, availabilityAlerts, locale)))
          : availabilityAlerts.map((alert) => alertToNotification(alert, locale)),
      );
      setServerUnread(records?.unread ?? 0);
      setNextCursor(records?.next_cursor ?? "");
      setLoadError(false);
      setActionError(false);
      setMarkingAll(false);
      setPendingReadIDs(new Set());
      setLoadingMore(false);
      inFlightReadIDsRef.current.clear();
      markAllInFlightRef.current = false;
      loadMoreInFlightRef.current = false;
    });
    return () => {
      active = false;
    };
  }, [availabilityAlerts, locale, records]);

  const loadedUnread = items.filter((item) => item.unread).length;
  const unreadCount = records ? Math.max(serverUnread, loadedUnread) : loadedUnread;
  const affectedAgentCount = new Set(items.map((item) => item.agentId)).size;
  const leadMetric = records
    ? { label: recordCopy.shown, value: items.length }
    : { label: copy.total, value: items.length };
  const readMetric = records
    ? { label: recordCopy.unreadMetric, value: unreadCount }
    : { label: copy.read, value: items.length - unreadCount };

  const checkNotificationsEnabled = async () => {
    if (!records) return true;
    const features = await readPlatformFeaturesInBrowser();
    if (features.agentPresence || features.agentSharing) return true;
    router.refresh();
    return false;
  };

  const markRead = async (id: string) => {
    const item = items.find((candidate) => candidate.id === id);
    if (!item || (records && !item.unread) || markAllInFlightRef.current || inFlightReadIDsRef.current.has(id)) return;
    const generation = syncGenerationRef.current;
    const appliedDelta = item.unread ? 1 : 0;
    inFlightReadIDsRef.current.add(id);
    setPendingReadIDs((current) => new Set(current).add(id));
    try {
      if (!(await checkNotificationsEnabled()) || generation !== syncGenerationRef.current) return;
      setActionError(false);
      setItems((current) =>
        current.map((candidate) => (candidate.id === id ? { ...candidate, unread: false } : candidate)),
      );
      if (appliedDelta) setServerUnread((current) => Math.max(0, current - appliedDelta));
      await apiFetch(readPath(item), { method: "POST" });
    } catch (error) {
      if (generation === syncGenerationRef.current && item.source === "notification") {
        setItems((current) =>
          current.map((candidate) => (candidate.id === id ? { ...candidate, unread: true } : candidate)),
        );
        if (appliedDelta) setServerUnread((current) => current + appliedDelta);
        setActionError(true);
        if (typeof error === "object" && error !== null && "status" in error && [403, 404].includes(Number(error.status))) {
          router.refresh();
        }
      }
    } finally {
      if (generation === syncGenerationRef.current) {
        inFlightReadIDsRef.current.delete(id);
        setPendingReadIDs((current) => {
          const next = new Set(current);
          next.delete(id);
          return next;
        });
      }
    }
  };

  const markAllRead = async () => {
    if (markAllInFlightRef.current || inFlightReadIDsRef.current.size > 0) return;
    markAllInFlightRef.current = true;
    setMarkingAll(true);
    const generation = syncGenerationRef.current;
    try {
      if (records && !(await checkNotificationsEnabled())) return;
      if (generation !== syncGenerationRef.current) return;
      const unread = items.filter((item) => item.unread);
      const initialServerUnread = serverUnread;
      setActionError(false);
      setItems((current) => current.map((item) => ({ ...item, unread: false })));
      setServerUnread(Math.max(0, initialServerUnread - unread.length));
      const outcomes = await Promise.all(
        unread.map(async (item) => {
          try {
            await apiFetch(readPath(item), { method: "POST" });
            return { item, error: null };
          } catch (error) {
            return { item, error };
          }
        }),
      );
      if (generation !== syncGenerationRef.current) return;
      const failed = outcomes.filter(({ item, error }) => item.source === "notification" && error);
      if (failed.length > 0) {
        const failedIDs = new Set(failed.map(({ item }) => item.id));
        setItems((current) =>
          current.map((item) => (failedIDs.has(item.id) ? { ...item, unread: true } : item)),
        );
        setServerUnread(Math.max(0, initialServerUnread - unread.length + failed.length));
        setActionError(true);
        if (failed.some(({ error }) => typeof error === "object" && error !== null && "status" in error && [403, 404].includes(Number(error.status)))) {
          router.refresh();
        }
      }
    } finally {
      if (generation === syncGenerationRef.current) {
        markAllInFlightRef.current = false;
        setMarkingAll(false);
      }
    }
  };

  const loadMore = async () => {
    if (!nextCursor || loadingMore || loadMoreInFlightRef.current) return;
    loadMoreInFlightRef.current = true;
    setLoadingMore(true);
    setLoadError(false);
    const generation = syncGenerationRef.current;
    try {
      if (!(await checkNotificationsEnabled()) || generation !== syncGenerationRef.current) return;
      const page = await apiFetch<NotificationPage>(
        `/api/v1/notifications?${new URLSearchParams({ cursor: nextCursor })}`,
      );
      const incoming = (page.items ?? []).map((record) =>
        recordToNotification(record, availabilityAlerts, locale),
      );
      if (generation !== syncGenerationRef.current) return;
      setItems((current) => uniqueItems([...current, ...incoming]));
      setServerUnread(page.unread ?? 0);
      setNextCursor(page.next_cursor ?? "");
    } catch (error) {
      if (generation !== syncGenerationRef.current) return;
      setLoadError(true);
      if (typeof error === "object" && error !== null && "status" in error && [403, 404].includes(Number(error.status))) {
        router.refresh();
      }
    } finally {
      if (generation === syncGenerationRef.current) {
        loadMoreInFlightRef.current = false;
        setLoadingMore(false);
      }
    }
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[240px_minmax(0,1fr)_310px]">
      <aside className="ol-panel ol-panel-pad h-fit">
        <div className="ol-kicker">{copy.kicker}</div>
        <h2 className="mt-2 text-[18px] font-black text-[color:var(--ol-ink)]">
          {copy.scopeTitle}
        </h2>
        {copy.scopeBody ? (
          <p className="mt-3 text-[12.5px] leading-relaxed text-[color:var(--ol-muted)]">
            {copy.scopeBody}
          </p>
        ) : null}
        <div className="mt-4 grid grid-cols-2 gap-3">
          <Metric label={leadMetric.label} value={String(leadMetric.value)} />
          <Metric label={readMetric.label} value={String(readMetric.value)} />
        </div>
        <button
          type="button"
          onClick={markAllRead}
          disabled={loadedUnread === 0 || markingAll || pendingReadIDs.size > 0}
          className="mt-5 inline-flex h-10 w-full items-center justify-center gap-2 rounded-[13px] border border-[color:var(--ol-line)] bg-white text-[13px] font-black text-[color:var(--ol-ink)] hover:border-[color:var(--ol-primary)]/40"
        >
          <Icon name="check" size="sm" />
          {copy.markAll}
        </button>
      </aside>

      <section className="ol-panel overflow-hidden">
        <div className="ol-panel-head">
          <strong>{copy.stream}</strong>
          <span className="ol-chip ol-chip-mint">{copy.unread(unreadCount)}</span>
        </div>
        {actionError ? (
          <p role="alert" className="border-b border-[color:var(--ol-line)] px-4 py-3 text-[12.5px] font-bold text-[color:var(--ol-amber)]">
            {recordCopy.markFailed}
          </p>
        ) : null}
        <div className="grid gap-0">
          {items.length === 0 ? (
            <div className="p-10 text-center text-[13px] font-semibold text-[color:var(--ol-muted)]">
              {copy.empty}
            </div>
          ) : null}
          {items.map((item) => (
            <article
              key={item.id}
              data-notification-id={item.id}
              className={cn(
                "grid gap-4 border-b border-[color:var(--ol-line)] bg-white p-4 last:border-b-0 md:grid-cols-[44px_minmax(0,1fr)_110px]",
                item.unread && "bg-[color:var(--ol-mint)]/55",
              )}
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-[color:var(--ol-blue-soft)] text-[color:var(--ol-blue)]">
                <Icon name={item.icon} size="sm" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={cn("ol-chip", TONE_CHIP[item.tone])}>
                    {item.tone === "recovered"
                      ? copy.recovered
                      : item.tone === "issue"
                        ? copy.issue
                        : item.tone === "waiting"
                          ? recordCopy.waiting
                          : recordCopy.notice}
                  </span>
                  {item.unread ? <span className="ol-chip ol-chip-green">{copy.new}</span> : null}
                </div>
                <h3 className="mt-2 text-[15px] font-black text-[color:var(--ol-ink)]">
                  <Link href={item.href} onClick={() => markRead(item.id)}>
                    {item.title}
                  </Link>
                </h3>
                <p className="mt-1 text-[13px] leading-relaxed text-[color:var(--ol-muted)]">
                  {item.body}
                </p>
              </div>
              <div className="flex flex-row items-center justify-between gap-2 md:flex-col md:items-end">
                <span className="text-[12px] font-bold text-[color:var(--ol-subtle)]">
                  {formatTime(item.createdAt, locale, hydrated)}
                </span>
                <button
                  type="button"
                  onClick={() => markRead(item.id)}
                  disabled={!item.unread || pendingReadIDs.has(item.id)}
                  className="inline-flex h-8 items-center rounded-[11px] border border-[color:var(--ol-line)] bg-white px-2.5 text-[12px] font-black text-[color:var(--ol-muted)] disabled:cursor-default disabled:opacity-50"
                >
                  {copy.read}
                </button>
              </div>
            </article>
          ))}
        </div>
        {records && nextCursor ? (
          <div className="border-t border-[color:var(--ol-line)] p-4 text-center">
            {loadError ? (
              <p role="alert" className="mb-3 text-[12.5px] font-bold text-[color:var(--ol-amber)]">
                {recordCopy.loadFailed}
              </p>
            ) : null}
            <button
              type="button"
              onClick={loadMore}
              disabled={loadingMore}
              className="inline-flex h-9 items-center justify-center rounded-[12px] border border-[color:var(--ol-line)] bg-white px-4 text-[12.5px] font-black text-[color:var(--ol-ink)] hover:border-[color:var(--ol-primary)]/40 disabled:opacity-60"
            >
              {loadingMore ? recordCopy.loading : recordCopy.loadMore}
            </button>
          </div>
        ) : null}
      </section>

      <aside className="space-y-4">
        <div className="ol-panel ol-panel-pad">
          <h2 className="text-[16px] font-black text-[color:var(--ol-ink)]">
            {copy.overview}
          </h2>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <Metric label={leadMetric.label} value={String(leadMetric.value)} />
            <Metric label={copy.unread(unreadCount)} value={String(unreadCount)} />
            <Metric label={copy.affectedAgents} value={String(affectedAgentCount)} />
          </div>
        </div>
        <div className="ol-panel ol-panel-pad">
          <h2 className="text-[16px] font-black text-[color:var(--ol-ink)]">
            {copy.shortcuts}
          </h2>
          <div className="mt-4 grid gap-2">
            <Link className="ol-filter-item active" href="/run">
              {copy.usage} <span>→</span>
            </Link>
            <Link className="ol-filter-item" href="/hub">
              {copy.hub} <span>→</span>
            </Link>
            <Link className="ol-filter-item" href="/settings?tab=notifications">
              {copy.notifications} <span>→</span>
            </Link>
          </div>
        </div>
      </aside>
    </div>
  );
}

function alertToNotification(alert: AvailabilityAlert, locale: Locale): NotificationItem {
  const isRecovered = alert.type === "availability_recovered";
  const name = alert.agent_name || alert.agent_slug || "Agent";
  const status = availabilityStatusLabel(alert.availability_status, locale);
  const visibleError = localizedBackendText(alert.last_error, locale, "");
  const localizedHints = localizedBackendTextList(alert.repair_hints ?? [], locale);
  const title = isRecovered
    ? locale === "zh"
      ? `${name} 可用性已恢复`
      : `${name} availability recovered`
    : locale === "zh"
      ? `${name} 可用性异常`
      : `${name} availability issue`;
  let body = isRecovered
    ? locale === "zh"
      ? `服务端巡检已通过，当前状态为${status}。`
      : `The server-side probe passed. Current status: ${status}.`
    : locale === "zh"
      ? `服务端巡检已连续失败 ${alert.consecutive_failures} 次，当前状态为${status}。`
      : `The server-side probe failed ${alert.consecutive_failures} consecutive ${alert.consecutive_failures === 1 ? "time" : "times"}. Current status: ${status}.`;
  if (visibleError) {
    body += locale === "zh" ? ` 最近错误：${visibleError}` : ` Latest error: ${visibleError}`;
  }
  if (localizedHints.length > 0) {
    body += locale === "zh"
      ? ` 修复建议：${localizedHints.join("；")}`
      : ` Suggested checks: ${localizedHints.join("; ")}`;
  } else if (!isRecovered) {
    body += locale === "zh"
      ? " 请进入 Agent 接入页检查连接配置。"
      : " Open Agent setup to check the connection configuration.";
  }
  return {
    id: alert.id,
    agentId: alert.agent_id,
    title,
    body,
    createdAt: alert.created_at,
    href: `/hub/agents/${encodeURIComponent(alert.agent_id)}/onboarding`,
    icon: isRecovered ? "check" : "warn",
    unread: !alert.read_at,
    tone: isRecovered ? "recovered" : "issue",
    source: "availability_alert",
  };
}

function uniqueItems(items: NotificationItem[]): NotificationItem[] {
  const seen = new Set<string>();
  return items.filter((item) => (seen.has(item.id) ? false : Boolean(seen.add(item.id))));
}

function recordToNotification(
  record: NotificationRecord,
  alerts: AvailabilityAlert[],
  locale: Locale,
): NotificationItem {
  const copy = agentPresenceMessages[locale].inbox;
  const payload = record.payload ?? {};
  const agentId = record.resource?.id ?? "";
  const name = record.resource?.name || record.resource?.slug || "Agent";
  const occurredAt = record.last_occurred_at ?? record.created_at ?? "";
  const shared = {
    id: record.id,
    agentId,
    createdAt: occurredAt,
    unread: !record.read_at,
    source: "notification" as const,
  };
  if (record.kind === "agent_availability_failed" || record.kind === "agent_availability_recovered") {
    const detail = record.source_alert_id
      ? alerts.find((alert) => alert.id === record.source_alert_id)
      : undefined;
    const alert: AvailabilityAlert = detail ?? {
      id: record.source_alert_id ?? record.id,
      agent_id: agentId,
      agent_slug: record.resource?.slug,
      agent_name: record.resource?.name,
      type: record.kind.slice("agent_".length),
      severity: typeof payload.severity === "string" ? payload.severity : "",
      availability_status:
        typeof payload.availability_status === "string" ? payload.availability_status : "unknown",
      consecutive_failures:
        typeof payload.consecutive_failures === "number" ? payload.consecutive_failures : 0,
      title: "",
      message: "",
      created_at: occurredAt,
      updated_at: occurredAt,
    };
    return { ...alertToNotification(alert, locale), ...shared };
  }
  const href = agentId ? `/hub/agents/${encodeURIComponent(agentId)}/onboarding` : "/hub";
  const sharing = sharingMessages[locale];
  if (record.kind === "collaboration_applied") {
    return {
      ...shared, title:name + " · " + sharing.applied, body:sharing.incoming,
      href:agentId ? "/hub/agents/" + encodeURIComponent(agentId) + "/collaborators" : "/hub/agents",
      icon:"bell", tone:"notice",
    };
  }
  if (record.kind === "collaboration_confirmed" || record.kind === "collaboration_declined") {
    return {
      ...shared, title:name + " · " + (record.kind === "collaboration_confirmed" ? sharing.approved : sharing.rejected),
      body:sharing.details, href:"/hub/shared", icon:"bell", tone:"notice",
    };
  }
  if (record.kind === "agent_run_waiting" && payload.waiting_reason === "missing_feature") {
    return { ...shared, title:copy.waitingTitle(name),body:sharing.upgrade,href,icon:"bell",tone:"notice" };
  }
  if (record.kind === "agent_run_waiting") {
    const count = Math.max(1, record.occurrence_count ?? 1);
    return {
      ...shared,
      title: payload.waiting_reason === "offline" ? copy.waitingOfflineTitle(name) : copy.waitingTitle(name),
      body: payload.waiting_reason === "offline" ? copy.waitingOffline(count) : copy.waitingOther(count),
      href,
      icon: "bell",
      tone: payload.waiting_reason === "offline" ? "notice" : "waiting",
    };
  }
  return {
    ...shared,
    title: copy.genericTitle(name),
    body: copy.genericBody,
    href,
    icon: "bell",
    tone: "notice",
  };
}

function formatTime(value: string, locale: Locale, hydrated: boolean) {
  if (!value) return "";
  return new Date(value).toLocaleString(locale === "zh" ? "zh-CN" : "en-US", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    ...(hydrated ? {} : { timeZone: "UTC" }),
  });
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-[14px] bg-[color:var(--ol-soft)] p-3">
      <span className="block text-[11px] font-black uppercase tracking-[0.06em] text-[color:var(--ol-subtle)]">
        {label}
      </span>
      <strong className="mt-1 block text-[18px] text-[color:var(--ol-ink)]">
        {value}
      </strong>
    </div>
  );
}
