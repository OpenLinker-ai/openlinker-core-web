import { notFound } from "next/navigation";

import { CollaborationFrame } from "@/components/collaboration/frame";
import { Collaborators } from "@/components/collaboration/sharing";
import { auth } from "@/lib/auth";
import { fetchCreatorAgentByParam } from "@/lib/creator-agent";
import { redirectCreatorAgentLogin, rethrowCreatorAgentPageError } from "@/lib/creator-agent-page";
import { getLocale } from "@/lib/i18n-server";
import { getPlatformFeatures } from "@/lib/platform-features-server";
import { sharingMessages } from "@/messages/agent-sharing";

export default async function CollaboratorsPage({ params }: { params:Promise<{id:string}> }) {
  const [{id:slugParam},session] = await Promise.all([params,auth()]);
  const callbackUrl = "/hub/agents/" + encodeURIComponent(slugParam) + "/collaborators";
  if (!session) redirectCreatorAgentLogin(callbackUrl);
  const [features,locale,agent] = await Promise.all([
    getPlatformFeatures(),getLocale(),
    fetchCreatorAgentByParam(slugParam).catch(error => rethrowCreatorAgentPageError(error,callbackUrl)),
  ]);
  if (!features.agentSharing || !agent) notFound();
  return <CollaborationFrame locale={locale} title={sharingMessages[locale].people}>
    <h1 className="mb-5 text-2xl font-bold">{agent.name}</h1>
    <Collaborators agentId={agent.id} locale={locale}/>
  </CollaborationFrame>;
}

export const metadata = { robots:{index:false,follow:false},referrer:"no-referrer" } as const;
