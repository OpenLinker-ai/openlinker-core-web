import { notFound, redirect } from "next/navigation";
import { CollaborationFrame } from "@/components/collaboration/frame";
import { parseLocation } from "@/components/collaboration/next/routes";
import { Workbench } from "@/components/collaboration/next/workbench";
import { auth } from "@/lib/auth";
import type { Search } from "@/lib/collaboration/routes";
import { getLocale } from "@/lib/i18n-server";
import { workbenchMessages } from "@/messages/collaboration-next";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" } as const;

export default async function WorkbenchPage({ searchParams }: { searchParams: Promise<Search> }) {
  if (!await auth()) redirect("/login?callbackUrl=/my/workbench");
  const location = parseLocation(await searchParams);
  if (!location) notFound();
  const locale = await getLocale();
  return <CollaborationFrame locale={locale} title={workbenchMessages[locale].title}>
    <Workbench locale={locale} location={location}/>
  </CollaborationFrame>;
}
