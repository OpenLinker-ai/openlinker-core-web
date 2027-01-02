import { notFound, redirect } from "next/navigation";

import { CollaborationFrame } from "@/components/collaboration/frame";
import { AgentRequests } from "@/components/collaboration/requests";
import { auth } from "@/lib/auth";
import { Uuid } from "@/lib/collaboration/extensions/automation/shared";
import type { Search } from "@/lib/collaboration/routes";
import { getLocale } from "@/lib/i18n-server";
import { automationMessages } from "@/messages/collaboration-automation";

export default async function AgentRequestsPage(props: { searchParams: Promise<Search> }) {
  if (!await auth()) redirect("/login?callbackUrl=/my/agent-requests");
  const search = await props?.searchParams ?? {};
  if (Object.keys(search).some(key => key !== "request_ref") || (search.request_ref !== undefined && !Uuid.safeParse(search.request_ref).success)) notFound();
  const locale = await getLocale();
  return <CollaborationFrame locale={locale} title={automationMessages[locale].interactions}>
    <AgentRequests locale={locale} requestRef={typeof search.request_ref === "string" ? search.request_ref : undefined}/>
  </CollaborationFrame>;
}

export const metadata = { robots:{index:false,follow:false},referrer:"no-referrer" } as const;
