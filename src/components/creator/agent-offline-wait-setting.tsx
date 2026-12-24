"use client";

import type { FormEvent } from "react";
import { useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { useApi } from "@/hooks/use-api";
import { localizedErrorMessage } from "@/lib/api";
import { readPlatformFeaturesInBrowser } from "@/lib/platform-features-client";
import type { Locale } from "@/lib/i18n";
import { agentPresenceMessages } from "@/messages/agent-presence";

const PRESET_SECONDS = [60, 300, 600, 1800, 3600, 7200, 21600, 43200, 86400];

type OwnerSettings = {
  agent_id: string;
  offline_wait_seconds?: number;
};

function durationLabel(seconds: number, locale: Locale): string {
  const units = agentPresenceMessages[locale].offlineWait.units;
  if (seconds % 3600 === 0) return units.hour(seconds / 3600);
  if (seconds % 60 === 0) return units.minute(seconds / 60);
  return units.second(seconds);
}

export function AgentOfflineWaitSetting({
  agentId,
  initialSeconds,
  locale,
}: {
  agentId: string;
  initialSeconds: number;
  locale: Locale;
}) {
  const copy = agentPresenceMessages[locale].offlineWait;
  const { fetch: apiFetch } = useApi();
  const router = useRouter();
  const selectId = useId();
  const [savedSeconds, setSavedSeconds] = useState(initialSeconds);
  const [seconds, setSeconds] = useState(initialSeconds);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = useMemo(
    () => [...new Set([...PRESET_SECONDS, savedSeconds])].sort((a, b) => a - b),
    [savedSeconds],
  );
  const unchanged = seconds === savedSeconds;

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (saving || unchanged) return;
    setSaving(true);
    setError(null);
    try {
      const features = await readPlatformFeaturesInBrowser();
      if (!features.agentPresence) {
        router.refresh();
        return;
      }
      const updated = await apiFetch<OwnerSettings>(
        `/api/v1/creator/agents/${encodeURIComponent(agentId)}/owner-settings`,
        { method: "PUT", body: { offline_wait_seconds: seconds } },
      );
      const stored =
        typeof updated?.offline_wait_seconds === "number" ? updated.offline_wait_seconds : seconds;
      setSavedSeconds(stored);
      setSeconds(stored);
    } catch (err) {
      setError(localizedErrorMessage(err, locale, copy.failed));
      const status = typeof err === "object" && err !== null && "status" in err ? Number(err.status) : 0;
      if ([403, 404].includes(status)) {
        router.refresh();
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <section data-offline-wait className="ol-panel ol-panel-pad mt-4">
      <form className="flex flex-wrap items-end justify-between gap-4" onSubmit={handleSubmit}>
        <div className="min-w-0">
          <label htmlFor={selectId} className="block text-[16px] font-black text-[color:var(--ol-ink)]">
            {copy.title}
          </label>
          <p className="mt-1 text-[13px] font-semibold text-[color:var(--ol-muted)]">{copy.lead}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            id={selectId}
            value={String(seconds)}
            disabled={saving}
            onChange={(event) => {
              setSeconds(Number(event.target.value));
              setError(null);
            }}
            className="h-10 rounded-[12px] border border-[color:var(--ol-line)] bg-white px-3 text-[13px] font-extrabold text-[color:var(--ol-ink)] outline-none transition focus:border-[color:var(--ol-primary)] focus:ring-2 focus:ring-[rgba(15,145,135,0.12)]"
          >
            {options.map((option) => (
              <option key={option} value={String(option)}>
                {durationLabel(option, locale)}
              </option>
            ))}
          </select>
          <button
            type="submit"
            className="ol-mini-btn ol-mini-btn-primary h-10 px-4"
            disabled={saving || unchanged}
          >
            {saving ? copy.saving : copy.save}
          </button>
        </div>
      </form>
      {error ? (
        <p role="alert" className="ol-publish-field-error mt-3">
          {error}
        </p>
      ) : null}
    </section>
  );
}
