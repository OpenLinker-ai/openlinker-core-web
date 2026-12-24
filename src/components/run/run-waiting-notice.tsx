import { Icon } from "@/components/ui/icon";
import type { RunWaitNoticeKind } from "@/lib/agent-presence.mjs";
import type { Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { agentPresenceMessages } from "@/messages/agent-presence";

export function RunWaitingNotice({
  kind,
  locale,
  className,
}: {
  kind: RunWaitNoticeKind | null;
  locale: Locale;
  className?: string;
}) {
  if (!kind) return null;
  return (
    <p
      role="status"
      data-run-waiting={kind}
      className={cn(
        "flex items-start gap-2 rounded-[14px] border border-[color:var(--ol-line)] bg-[color:var(--ol-blue-soft)] px-4 py-3 text-[13px] font-bold leading-relaxed text-[color:var(--ol-blue)]",
        className,
      )}
    >
      <Icon name="refresh" size="sm" className="mt-[3px] shrink-0" />
      <span className="min-w-0">{agentPresenceMessages[locale].runWaiting[kind]}</span>
    </p>
  );
}
