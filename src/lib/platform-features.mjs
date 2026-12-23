export const PLATFORM_DISCOVERY_PATH = "/.well-known/openlinker.json";
export const PLATFORM_FEATURES_TTL_MS = 15_000;
export const PLATFORM_FEATURES_OFF = Object.freeze({ agentPresence: false });

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function platformFeaturesFromDiscovery(document) {
  const features = isRecord(document) && isRecord(document.features) ? document.features : null;
  return { agentPresence: features !== null && features.agent_presence === true };
}

export function createPlatformFeaturesReader({
  load,
  now = () => Date.now(),
  ttlMs = PLATFORM_FEATURES_TTL_MS,
}) {
  let cached = null;
  let inFlight = null;
  return async function readPlatformFeatures() {
    if (cached && cached.expiresAt > now()) return cached.features;
    if (!inFlight) {
      inFlight = Promise.resolve()
        .then(load)
        .then(platformFeaturesFromDiscovery, () => PLATFORM_FEATURES_OFF)
        .finally(() => {
          inFlight = null;
        });
    }
    const features = await inFlight;
    cached = { expiresAt: now() + ttlMs, features };
    return features;
  };
}
