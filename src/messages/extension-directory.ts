import type { Locale } from "@/lib/i18n";

export const extensionDirectoryMessages: Record<
  Locale,
  {
    title: string;
    lead: string;
    skillTerm: string;
    skillMeaning: string;
    mcpTerm: string;
    mcpMeaning: string;
    typeNav: string;
    skillTab: string;
    mcpTab: string;
    sourceNav: string;
    platformSource: string;
    catalogSource: string;
    allProviders: string;
    official: string;
    updated: string;
    removeFilter: string;
    tools: string;
    more: string;
  }
> = {
  zh: {
    title: "Skill 与 MCP",
    lead: "给 Agent 增加能力：",
    skillTerm: "Skill",
    skillMeaning: " 是导入后由 Agent 读取的指令包，",
    mcpTerm: "MCP",
    mcpMeaning: " 是连接后可直接调用的工具服务。",
    typeNav: "Skill 或 MCP",
    skillTab: "Skill",
    mcpTab: "MCP",
    sourceNav: "来源",
    platformSource: "平台发布",
    catalogSource: "Registry 目录",
    allProviders: "全部环境",
    official: "官方",
    updated: "更新于",
    removeFilter: "移除筛选",
    tools: "工具",
    more: "更多操作",
  },
  en: {
    title: "Skills & MCP",
    lead: "Add abilities to an Agent: ",
    skillTerm: "Skills",
    skillMeaning: " are instruction packages an Agent reads after import; ",
    mcpTerm: "MCP",
    mcpMeaning: " services are tools it calls once connected.",
    typeNav: "Skill or MCP",
    skillTab: "Skills",
    mcpTab: "MCP",
    sourceNav: "Source",
    platformSource: "Published here",
    catalogSource: "Registry catalog",
    allProviders: "All runtimes",
    official: "Official",
    updated: "Updated",
    removeFilter: "Remove filter",
    tools: "Tools",
    more: "More actions",
  },
};
