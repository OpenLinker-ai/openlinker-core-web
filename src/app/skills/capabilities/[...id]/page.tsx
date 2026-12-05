import { permanentRedirect } from "next/navigation";
import { legacyCapabilityTarget } from "@/lib/extension-directory.mjs";

export default async function LegacyCapabilityPage({
  params,
}: {
  params: Promise<{ id: string[] }>;
}) {
  permanentRedirect(legacyCapabilityTarget((await params).id));
}
