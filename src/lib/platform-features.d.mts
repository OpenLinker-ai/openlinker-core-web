export type PlatformFeatures = {
  readonly agentPresence: boolean;
  readonly agentSharing?: "on" | "drain";
  readonly agentInteractions?: "on" | "finishing";
  readonly workItems?: "on" | "drain";
};

export const PLATFORM_DISCOVERY_PATH: string;
export const PLATFORM_FEATURES_NEGATIVE_TTL_MS: number;
export const PLATFORM_FEATURES_OFF: PlatformFeatures;

export function platformFeaturesFromDiscovery(document: unknown): PlatformFeatures;

export function createPlatformFeaturesReader(options: {
  load: () => unknown | Promise<unknown>;
  now?: () => number;
  negativeTtlMs?: number;
}): () => Promise<PlatformFeatures>;
