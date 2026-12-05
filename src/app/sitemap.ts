import {
  fetchCompleteSkillCatalog,
  capabilityPath,
} from "@/lib/skill-package-catalog";
import type { MetadataRoute } from "next";
import { notFound } from "next/navigation";

import {
  publicIndexingEnabled,
  publicSitemapEntries,
  publicWebOrigin,
} from "@/lib/public-discovery.mjs";

export const dynamic = "force-dynamic";

const stablePublicPaths = [
  "/",
  "/a2a",
  "/capabilities",
  "/connect",
  "/mcps",
  "/privacy",
  "/registry",
  "/skills",
  "/status",
  "/terms",
] as const;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (!publicIndexingEnabled()) notFound();

  const skills = await fetchCompleteSkillCatalog().catch(() => []);
  return publicSitemapEntries(publicWebOrigin(), [
    ...stablePublicPaths,
    ...skills.map((s) => capabilityPath(s.id)),
  ]);
}
