import type { Locale } from "@/lib/i18n";

export const DELIVERY_EVENT_OPTIONS = [
  { value: "run.completed", label: { zh: "完成", en: "Completed" }, hint: { zh: "运行成功完成后通知", en: "Notify after a run completes successfully" } },
  { value: "run.failed", label: { zh: "失败", en: "Failed" }, hint: { zh: "失败、超时或异常时通知", en: "Notify on failure, timeout, or exception" } },
  { value: "run.canceled", label: { zh: "取消", en: "Canceled" }, hint: { zh: "用户或协议客户端取消时通知", en: "Notify when a user or protocol client cancels" } },
] as const;

const STREAM_ONLY_EVENTS: Record<Locale, Array<{ event: string; desc: string }>> = {
  zh: [
    { event: "run.created", desc: "创建运行，校验请求并生成 run_id" },
    { event: "run.started", desc: "调用端点已触发" },
    { event: "run.message.delta", desc: "Agent 流式返回消息片段" },
    { event: "run.artifact.delta", desc: "Agent 推送中间产物" },
  ],
  en: [
    { event: "run.created", desc: "Create a run, validate the request, and generate run_id" },
    { event: "run.started", desc: "Invocation endpoint is called" },
    { event: "run.message.delta", desc: "Agent streams message fragments" },
    { event: "run.artifact.delta", desc: "Agent pushes intermediate artifacts" },
  ],
};

export type RunEventRow = { event: string; desc: string; channels: Array<"SSE" | "POST"> };

export function runEventRows(locale: Locale): RunEventRow[] {
  return [
    ...STREAM_ONLY_EVENTS[locale].map((row) => ({ ...row, channels: ["SSE" as const] })),
    ...DELIVERY_EVENT_OPTIONS.map((option) => ({
      event: option.value,
      desc: option.hint[locale],
      channels: ["SSE" as const, "POST" as const],
    })),
  ];
}
