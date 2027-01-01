import { WorkApp } from "@/components/collaboration/app";
import { CollaborationFrame } from "@/components/collaboration/frame";
import { getLocale } from "@/lib/i18n-server";
import { collaborationMessages } from "@/messages/collaboration";

export default async function JoinPage() {
  const locale = await getLocale();
  return <CollaborationFrame locale={locale} title={collaborationMessages[locale].join} compact>
    <WorkApp locale={locale} view="join"/>
  </CollaborationFrame>;
}

export const metadata = { robots:{index:false,follow:false},referrer:"no-referrer" } as const;
