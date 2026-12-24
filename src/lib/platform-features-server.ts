import { getApiBaseUrlForPath } from "@/lib/api-root";
import {
  PLATFORM_DISCOVERY_PATH,
  createPlatformFeaturesReader,
} from "@/lib/platform-features.mjs";

const DISCOVERY_TIMEOUT_MS = 2_000;

async function loadDiscovery(): Promise<unknown> {
  const response = await fetch(
    `${getApiBaseUrlForPath(PLATFORM_DISCOVERY_PATH)}${PLATFORM_DISCOVERY_PATH}`,
    {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error(`discovery responded with HTTP ${response.status}`);
  return response.json();
}

export const getPlatformFeatures = createPlatformFeaturesReader({ load: loadDiscovery });
