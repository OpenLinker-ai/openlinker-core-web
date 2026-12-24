import { agentConnectionState, type AgentConnectionState } from "@/lib/agent-presence.mjs";
import type { Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { agentPresenceMessages } from "@/messages/agent-presence";

const TONE: Record<AgentConnectionState, string> = {
  available: "ol-chip-green",
  full: "ol-chip-amber",
  draining: "ol-chip-blue",
  offline: "",
};

export function AgentConnectionBadge({
  enabled,
  state,
  locale,
  className,
}: {
  enabled: boolean | undefined;
  state: string | null | undefined;
  locale: Locale;
  className?: string;
}) {
  const known = agentConnectionState(enabled, state);
  if (!known) return null;
  const copy = agentPresenceMessages[locale].connection;
  return (
    <span data-connection-state={known} className={cn("ol-chip", TONE[known], className)}>
      <span className="sr-only">{copy.label}</span>
      {copy.states[known]}
    </span>
  );
}
