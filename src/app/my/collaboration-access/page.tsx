import { redirect } from "next/navigation";

import { WorkApp } from "@/components/collaboration/app";
import { CollaborationFrame } from "@/components/collaboration/frame";
import { auth } from "@/lib/auth";
import { getLocale } from "@/lib/i18n-server";
import { collaborationMessages } from "@/messages/collaboration";

export default async function AccessPage() {
  if (!await auth()) redirect("/login?callbackUrl=/my/collaboration-access");
  const locale = await getLocale();
  return <CollaborationFrame locale={locale} title={collaborationMessages[locale].access} control>
    <WorkApp locale={locale} view="access"/>
  </CollaborationFrame>;
}

export const metadata = { robots:{index:false,follow:false},referrer:"no-referrer" } as const;
