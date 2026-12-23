export type PlatformFeatures = {
  readonly agentPresence: boolean;
};

export const PLATFORM_DISCOVERY_PATH: string;
export const PLATFORM_FEATURES_TTL_MS: number;
export const PLATFORM_FEATURES_OFF: PlatformFeatures;

export function platformFeaturesFromDiscovery(document: unknown): PlatformFeatures;

export function createPlatformFeaturesReader(options: {
  load: () => unknown | Promise<unknown>;
  now?: () => number;
  ttlMs?: number;
}): () => Promise<PlatformFeatures>;
