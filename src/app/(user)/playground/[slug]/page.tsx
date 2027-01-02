/**
 * Playground 页（Server Component）。
 *
 * 数据：
 *   - GET /api/v1/agents/:slug   公开接口，agent 详情
 *   - 公开接口 404 时，GET /api/v1/creator/agents/by-slug/:slug 兜底查询自己的 private Agent
 *
 * 鉴权：proxy.ts 已经做了未登录跳转，这里仍 defensive 走一遍 auth() 兜底，
 *       并把 callbackUrl 带回，使登录后能跳回当前 playground。
 *
 * 视觉：参考 prototype/openlinker-flow-10-playground.png
 *   - 顶部 Topbar
 *   - 面包屑：首页 / Registry / [Agent 名] / Playground
 *   - <PlaygroundRunner /> 渲染会话、Trace 和结果主区
 */

import Link from "next/link";
import { resourceJourneyMessages } from "@/messages/resource-journey";
import { playgroundPrefillIsValid } from "@/lib/playground-input.mjs";
import { resourceAgentCallable } from "@/lib/resource-journey";
import { parseSkillTrial } from "@/lib/skill-association";
import { notFound, redirect } from "next/navigation";

import { Topbar } from "@/components/layout/topbar";
import { PlaygroundRunner } from "@/components/playground/runner";
import { ApiError, apiFetch } from "@/lib/api";
import { auth } from "@/lib/auth";
import {
  availabilityStatusHint,
  availabilityStatusLabel,
} from "@/lib/i18n-labels";
import { getLocale } from "@/lib/i18n-server";
import { getPlatformFeatures } from "@/lib/platform-features-server";
import { sharedPlaygroundAgent } from "@/lib/collaboration/shared-agent";
import { sharingMessages } from "@/messages/agent-sharing";

interface AgentDetail {
  shared?: boolean;
  id: string;
  slug: string;
  name: string;
  description: string;
  price_per_call_cents: number;
  tags: string[];
  visibility?: string;
  connection_mode?: string;
  connection_state?: string;
  availability?: {
    status?: "unknown" | "healthy" | "degraded" | "unreachable" | string;
    label?: string;
    hint?: string;
    last_successful_run_at?: string;
  };
  readiness?: {
    callable?: boolean;
  };
  creator: { display_name: string };
  capability?: {
    input_schema: Record<string, unknown>;
    version: number;
  };
  examples?: {
    id: string;
    title: string;
    input_json: Record<string, unknown>;
  }[];
}

export default async function PlaygroundPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{
    prefill?: string;
    replay?: string;
    example?: string;
    autorun?: string;
    skill_package?: string | string[];
    skill_version?: string | string[];
    skill_binding?: string | string[];
    skill_digest?: string | string[];
  }>;
}) {
  const { slug } = await params;
  const query = await searchParams;
  const hasSkillContext = ["skill_package", "skill_version", "skill_binding", "skill_digest"].some((key) => key in query);
  const skillTrial = parseSkillTrial(query);
  const { prefill, replay, example, autorun } = query;

  const session = await auth();
  if (!session) {
    const params = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => typeof entry[1] === "string"));
    const callback = `/playground/${encodeURIComponent(slug)}${params.size ? `?${params}` : ""}`;
    redirect(`/login?${new URLSearchParams({ callbackUrl: callback })}`);
  }
  const locale = await getLocale();
  const copy =
    locale === "zh"
      ? {
          home: "首页",
          market: "Agent 库",
          myAgent: "我的 Agent",
          playground: "试用台",
          heading: "试用 Agent",
          lead: "会话保存在本机，刷新可继续；登出不清除，多标签页可能互相覆盖。",
          unavailableTitle: "试用台暂不可用",
          unavailableLead: "该 Agent 暂不可调用，或还没有成功通过健康检查。请稍后重试，或在 Agent 管理中运行健康检查。",
          back: "返回",
        }
      : {
          home: "Home",
          market: "Registry",
          myAgent: "My Agent",
          playground: "Playground",
          heading: "Try the Agent",
          lead: "Chats stay in this browser after refresh and sign-out. Multiple tabs may overwrite each other.",
          unavailableTitle: "Playground unavailable",
          unavailableLead: "This Agent is not callable yet or has not passed a health check. Try again later, or run a health check from Agent Console.",
          back: "Back",
        };

  const featuresPromise = getPlatformFeatures();
  const [agent, features] = await Promise.all([
    fetchPlaygroundAgent(slug, featuresPromise, session.jwt),
    featuresPromise,
  ]);
  const isPrivateOwnerAgent = agent.visibility === "private";
  const collectionHref = agent.shared ? "/hub/shared" : skillTrial ? `/hub/skills/${encodeURIComponent(skillTrial.package_id)}/associate?${new URLSearchParams({ version: skillTrial.version_id })}` : isPrivateOwnerAgent ? "/hub/agents" : "/registry";
  const collectionLabel = agent.shared ? sharingMessages[locale].shared : skillTrial ? resourceJourneyMessages[locale].associate : isPrivateOwnerAgent ? copy.myAgent : copy.market;
  const callable = resourceAgentCallable(agent) && !(agent.shared && hasSkillContext);
  const availabilityStatus = agent.availability?.status ?? "unknown";
  const availabilityLabel = availabilityStatusLabel(
    availabilityStatus,
    locale,
    agent.availability?.label,
  );
  const availabilityHint = availabilityStatusHint(
    availabilityStatus,
    locale,
    agent.availability?.hint,
  );

  if (!callable) {
    return (
      <>
        <Topbar />
        <main className="mx-auto w-full max-w-7xl px-6 py-6">
          <nav className="flex min-w-0 flex-wrap items-center gap-1.5 text-[13px] font-bold text-[color:var(--ol-muted)]">
            <Link href="/" className="hover:text-[color:var(--ol-ink)]">
              {copy.home}
            </Link>
            <span className="text-[color:var(--ol-subtle)]">/</span>
            <Link href={collectionHref} className="hover:text-[color:var(--ol-ink)]">
              {collectionLabel}
            </Link>
            <span className="text-[color:var(--ol-subtle)]">/</span>
            <span className="text-[color:var(--ol-ink)]">{copy.playground}</span>
          </nav>
          <section className="ol-panel ol-panel-pad mt-6 max-w-2xl">
            <div className="ol-kicker">{availabilityLabel}</div>
            <h1 className="mt-2 text-[28px] font-black text-[color:var(--ol-ink)]">
              {copy.unavailableTitle}
            </h1>
            <p className="mt-2 text-[14px] leading-6 text-[color:var(--ol-muted)]">
              {availabilityHint || copy.unavailableLead}
            </p>
            <Link href={collectionHref} className="ol-mini-btn ol-mini-btn-primary mt-5">
              {copy.back} {collectionLabel}
            </Link>
          </section>
        </main>
      </>
    );
  }

  const selectedExample = example
    ? agent.examples?.find((item) => item.id === example)
    : undefined;

  const invalidAutorunPrefill = autorun === "1" && (Boolean(example) || !playgroundPrefillIsValid(prefill, agent.capability?.input_schema));
  return (
    <>
      <Topbar />
      <main data-workspace-fill className="mx-auto grid w-full max-w-[1760px] gap-4 px-4 py-4 sm:px-6 min-[1120px]:min-h-0 min-[1120px]:flex-1 min-[1120px]:grid-rows-[auto_minmax(0,1fr)] min-[1120px]:overflow-hidden">
        {/* 面包屑 */}
        <nav className="flex min-w-0 flex-wrap items-center gap-1.5 text-[13px] font-bold text-[color:var(--ol-muted)]">
          <Link href="/" className="hover:text-[color:var(--ol-ink)]">
            {copy.home}
          </Link>
          <span className="text-[color:var(--ol-subtle)]">/</span>
          <Link href={collectionHref} className="hover:text-[color:var(--ol-ink)]">
            {collectionLabel}
          </Link>
          <span className="text-[color:var(--ol-subtle)]">/</span>
          {isPrivateOwnerAgent ? (
            <span className="max-w-full truncate text-[color:var(--ol-muted)]">{agent.name}</span>
          ) : (
            <Link
              href={`/agents/${agent.slug}`}
              className="max-w-full truncate hover:text-[color:var(--ol-ink)]"
            >
              {agent.name}
            </Link>
          )}
          <span className="text-[color:var(--ol-subtle)]">/</span>
          <span className="text-[color:var(--ol-ink)]">{copy.playground}</span>
        </nav>

        {/* 这一层才是 main 这个 grid 的子项：没有 min-w-0，里面的内容就能把整列撑宽。 */}
        <div className="min-h-0 min-w-0">
          {invalidAutorunPrefill && <p role="alert" className="mb-3 break-words text-sm text-[color:var(--ol-amber)]">{resourceJourneyMessages[locale].reviewPrefill}</p>}
          {agent.shared && agent.connection_state === "missing_feature" && <p role="status" className="mb-3 text-sm">{sharingMessages[locale].missing_feature}</p>}
          <PlaygroundRunner
            key={`${session.user?.id ?? ""}:${agent.id}:${example ?? ""}:${prefill ?? ""}:${replay ?? ""}:${JSON.stringify(skillTrial)}`}
            userId={session.user?.id}
            agent={agent}
            prefill={prefill}
            replay={replay}
            selectedExample={selectedExample?.input_json}
            examples={agent.examples ?? []}
            inputSchema={agent.capability?.input_schema}
            autorun={!agent.shared && autorun === "1" && !hasSkillContext && !invalidAutorunPrefill}
            skillTrial={agent.shared ? undefined : skillTrial}
            presenceEnabled={features.agentPresence}
            locale={locale}
          />
        </div>
      </main>
    </>
  );
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const locale = await getLocale();
  return { title: `${locale === "zh" ? "试用台" : "Playground"} · ${slug}` };
}

async function fetchPlaygroundAgent(slug: string, features: ReturnType<typeof getPlatformFeatures>, token?: string): Promise<AgentDetail> {
  const encodedSlug = encodeURIComponent(slug);
  try {
    return await apiFetch<AgentDetail>(`/api/v1/agents/${encodedSlug}`);
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404 && token)) {
      if (e instanceof ApiError && e.status === 404) notFound();
      throw e;
    }
  }

  try {
    return await apiFetch<AgentDetail>(
      `/api/v1/creator/agents/by-slug/${encodedSlug}`,
      { token },
    );
  } catch (e) {
    if (!(e instanceof ApiError && e.status === 404 && token)) throw e;
  }

  if (!(await features).agentSharing) notFound();
  const shared = await sharedPlaygroundAgent(slug, token);
  if (!shared) notFound();
  return shared;
}
