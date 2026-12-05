import type { Locale } from "@/lib/i18n";

export const capabilityDirectoryMessages: Record<
  Locale,
  { title: string; lead: string; back: string }
> = {
  zh: {
    title: "按能力找 Agent",
    lead: "能力标签统一描述 Agent 会做什么，用于 Agent 声明、能力测评和市场筛选。",
    back: "全部能力",
  },
  en: {
    title: "Find Agents by capability",
    lead: "Capability tags describe what an Agent can do. Agent claims, benchmarks and market filters all use them.",
    back: "All capabilities",
  },
};
