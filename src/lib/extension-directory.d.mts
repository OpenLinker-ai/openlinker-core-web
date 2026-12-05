export type ExtensionType = "skill" | "mcp";
export type ExtensionSource = "platform" | "catalog";
export function extensionTabs(
  type: ExtensionType,
  source: ExtensionSource,
): { type: ExtensionType; href: string; current: boolean }[];
export function capabilityPath(id: string): string;
export function legacyCapabilityTarget(segments: string[] | undefined): string;
export function legacySkillsTarget(
  searchParams?: Record<string, string | string[] | undefined>,
): string | null;
export function directoryPageItems(current: number, totalPages: number): (number | "gap")[];
export function packageVersionLabel(version: unknown): string | null;
