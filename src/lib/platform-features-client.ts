import {
  PLATFORM_DISCOVERY_PATH,
  PLATFORM_FEATURES_OFF,
  platformFeaturesFromDiscovery,
} from "@/lib/platform-features.mjs";

const DISCOVERY_TIMEOUT_MS = 2_000;

export async function readPlatformFeaturesInBrowser() {
  try {
    const response = await fetch(PLATFORM_DISCOVERY_PATH, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(DISCOVERY_TIMEOUT_MS),
    });
    if (!response.ok) return PLATFORM_FEATURES_OFF;
    return platformFeaturesFromDiscovery(await response.json());
  } catch {
    return PLATFORM_FEATURES_OFF;
  }
}
