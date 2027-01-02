import { CollaborationFrame } from "@/components/collaboration/frame";
import { AgentInvite } from "@/components/collaboration/sharing";
import { getLocale } from "@/lib/i18n-server";
import { sharingMessages } from "@/messages/agent-sharing";

export default async function InvitePage() {
  const locale = await getLocale();
  return <CollaborationFrame locale={locale} title={sharingMessages[locale].invite} compact>
    <AgentInvite locale={locale}/>
  </CollaborationFrame>;
}

export const metadata = { robots:{index:false,follow:false},referrer:"no-referrer" } as const;
