import { McpMetadataEditor } from "@/components/resources/mcp-metadata-editor";
import Link from "next/link";
import { notFound } from "next/navigation";

import { AgentPolicy } from "@/components/collaboration/requests";
import { InvitationSetting } from "@/components/collaboration/sharing";
import { AgentOfflineWaitSetting } from "@/components/creator/agent-offline-wait-setting";
import {
  AgentSettingsPanel,
  type EditableAgent,
} from "@/components/creator/agent-settings-panel";
import { Topbar } from "@/components/layout/topbar";
import { fetchAgentOfflineWaitSeconds } from "@/lib/agent-owner-settings";
import { auth } from "@/lib/auth";
import { fetchCreatorAgentByParam } from "@/lib/creator-agent";
import {
  redirectCreatorAgentLogin,
  rethrowCreatorAgentPageError,
} from "@/lib/creator-agent-page";
import { getLocale } from "@/lib/i18n-server";
import { getPlatformFeatures } from "@/lib/platform-features-server";

function normalizeAgent(agent: EditableAgent): EditableAgent {
  return {
    ...agent,
    connection_mode: agent.connection_mode ?? "direct_http",
    tags: agent.tags ?? [],
  };
}

export default async function AgentSettingsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id: slugParam }, session] = await Promise.all([params, auth()]);
  const callbackUrl = `/hub/agents/${encodeURIComponent(slugParam)}/settings`;
  if (!session) {
    redirectCreatorAgentLogin(callbackUrl);
  }

  const locale = await getLocale();
  const copy =
    locale === "zh"
      ? {
          hub: "Agent 管理",
          current: "设置",
          kicker: "Agent 设置 / 所有者可编辑",
          title: "Agent 设置",
          lead: "编辑所有者可维护的基础信息、连接方式和可见性。实例认证、健康度和统计为只读信息。",
          back: "返回 Agent 管理",
        }
      : {
          hub: "Agent Console",
          current: "Settings",
          kicker: "Agent settings / Owner editable",
          title: "Agent settings",
          lead: "Edit owner-managed basic information, connection, and visibility. Instance certification, health, and metrics are read-only here.",
          back: "Back to Agent Console",
        };

  let found: EditableAgent | null;
  const featuresPromise = getPlatformFeatures();
  try {
    found = await fetchCreatorAgentByParam<EditableAgent>(slugParam);
  } catch (error) {
    rethrowCreatorAgentPageError(error, callbackUrl);
  }
  const agent = found ? normalizeAgent(found) : null;

  if (!agent) {
    notFound();
  }
  const features = agent.connection_mode === "runtime" ? await featuresPromise : null;
  const offlineWaitSeconds = features
    ? await fetchAgentOfflineWaitSeconds(features, agent)
    : null;

  return (
    <>
      <Topbar />
      <main className="mx-auto max-w-7xl px-6 pb-16">
        <div className="ol-breadcrumb">
          <Link href="/hub">{copy.hub}</Link>
          <span className="sep">/</span>
          <span>Agent</span>
          <span className="sep">/</span>
          <span className="current">{copy.current}</span>
        </div>

        <div className="ol-page-head">
          <div className="ol-page-title">
            <div className="ol-kicker">{copy.kicker}</div>
            <h1>
              {agent.name} · {copy.title}
            </h1>
            <p>{copy.lead}</p>
          </div>
          <Link
            href="/hub"
            className="inline-flex h-9 items-center justify-center rounded-xl border border-[color:var(--ol-line)] bg-white px-3 text-[13px] font-bold text-[color:var(--ol-muted)] hover:bg-[color:var(--ol-soft)]"
          >
            {copy.back}
          </Link>
        </div>

        <AgentSettingsPanel agent={agent} locale={locale} />
        <InvitationSetting agentId={agent.id} locale={locale} />
        {features?.agentInteractions && (
          <AgentPolicy id={agent.id} name={agent.name} locale={locale}/>
        )}
        {offlineWaitSeconds !== null ? (
          <AgentOfflineWaitSetting
            key={agent.id}
            agentId={agent.id}
            initialSeconds={offlineWaitSeconds}
            locale={locale}
          />
        ) : null}
        {agent.connection_mode === "mcp_server" && (
          <McpMetadataEditor
            key={agent.id}
            agentId={agent.id}
            locale={locale}
          />
        )}
      </main>
    </>
  );
}
