import { notFound, redirect } from "next/navigation";

import { CollaborationFrame } from "@/components/collaboration/frame";
import { Delegations } from "@/components/collaboration/next/devices/delegations";
import { idPattern } from "@/components/collaboration/next/devices/identity";
import { auth } from "@/lib/auth";
import type { Search } from "@/lib/collaboration/routes";
import { getLocale } from "@/lib/i18n-server";
import { delegationMessages } from "@/messages/collaboration-delegations";

export default async function DelegationsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const session = await auth();
  if (!session?.jwt || session.authError) redirect("/login?callbackUrl=/my/delegations");
  const values = await searchParams;
  const keys = Object.keys(values);
  if (keys.length > 1 || keys.some(name => !["agent_id", "intent_id"].includes(name)
    || typeof values[name] !== "string" || !idPattern.test(values[name]))) notFound();
  const locale = await getLocale();
  return <CollaborationFrame locale={locale} title={delegationMessages[locale].title}>
    <Delegations locale={locale}
      agentId={typeof values.agent_id === "string" ? values.agent_id : undefined}
      intentId={typeof values.intent_id === "string" ? values.intent_id : undefined} />
  </CollaborationFrame>;
}

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" } as const;
