import { redirect } from "next/navigation";

import { CollaborationFrame } from "@/components/collaboration/frame";
import { SharedAgents } from "@/components/collaboration/sharing";
import { auth } from "@/lib/auth";
import { getLocale } from "@/lib/i18n-server";
import { sharingMessages } from "@/messages/agent-sharing";

export default async function SharedAgentsPage() {
  if (!await auth()) redirect("/login?callbackUrl=/hub/shared");
  const locale = await getLocale();
  return <CollaborationFrame locale={locale} title={sharingMessages[locale].shared}>
    <SharedAgents locale={locale}/>
  </CollaborationFrame>;
}

export const metadata = { robots:{index:false,follow:false},referrer:"no-referrer" } as const;
