import { apiFetchAuthed } from "@/lib/api";
import type { PlatformFeatures } from "@/lib/platform-features.mjs";

type OwnerSettingsResponse = {
  agent_id?: string;
  offline_wait_seconds?: unknown;
};

export async function fetchAgentOfflineWaitSeconds(
  features: PlatformFeatures,
  agent: { id: string; connection_mode?: string },
): Promise<number | null> {
  if (!features.agentPresence || agent.connection_mode !== "runtime") return null;
  try {
    const settings = await apiFetchAuthed<OwnerSettingsResponse>(
      `/api/v1/creator/agents/${encodeURIComponent(agent.id)}/owner-settings`,
    );
    const seconds = settings?.offline_wait_seconds;
    return typeof seconds === "number" && Number.isInteger(seconds) ? seconds : null;
  } catch {
    return null;
  }
}
