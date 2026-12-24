export const PLATFORM_DISCOVERY_PATH = "/.well-known/openlinker.json";
export const PLATFORM_FEATURES_NEGATIVE_TTL_MS = 15_000;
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
  negativeTtlMs = PLATFORM_FEATURES_NEGATIVE_TTL_MS,
}) {
  let negativeCacheExpiresAt = 0;
  let inFlight = null;
  return async function readPlatformFeatures() {
    if (negativeCacheExpiresAt > now()) return PLATFORM_FEATURES_OFF;
    if (!inFlight) {
      inFlight = Promise.resolve()
        .then(load)
        .then(
          (document) => {
            const features = platformFeaturesFromDiscovery(document);
            negativeCacheExpiresAt = features.agentPresence ? 0 : now() + negativeTtlMs;
            return features;
          },
          () => {
            negativeCacheExpiresAt = now() + negativeTtlMs;
            return PLATFORM_FEATURES_OFF;
          },
        )
        .finally(() => {
          inFlight = null;
        });
    }
    return inFlight;
  };
}
