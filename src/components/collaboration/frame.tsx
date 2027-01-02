import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { ReactNode } from "react";

import { WorkApp } from "@/components/collaboration/app";
import { Topbar } from "@/components/layout/topbar";
import { MyWorkspaceSwitcher } from "@/components/my/workspace-switcher";
import { auth } from "@/lib/auth";
import { homePath } from "@/lib/collaboration/model";
import { workLink, type Search } from "@/lib/collaboration/routes";
import type { Locale } from "@/lib/i18n";
import { getLocale } from "@/lib/i18n-server";
import { collaborationMessages } from "@/messages/collaboration";

export function CollaborationFrame({ locale, title, children, compact = false, control = false }: {
  locale:Locale; title:string; children:ReactNode; compact?:boolean; control?:boolean;
}) {
  const copy = collaborationMessages[locale];
  return <>
    <Topbar/>
    <main className={"mx-auto w-full px-4 pb-16 sm:px-6 " + (compact ? "max-w-2xl pt-10" : "max-w-7xl")}>
      {!compact && <>
        <div className="ol-breadcrumb">
          <Link href="/my" prefetch={false}>{copy.workspace}</Link>
          <span className="sep">/</span><span className="current">{title}</span>
        </div>
        {!control && <MyWorkspaceSwitcher locale={locale} className="mt-5"/>}
      </>}
      <div className="mt-7">{children}</div>
    </main>
  </>;
}

export async function workPage(search:Search,itemId?:string) {
  const target = workLink(search,itemId);
  if (!target) notFound();
  const session = await auth();
  if (!session) {
    redirect("/login?callbackUrl=" + encodeURIComponent(homePath));
  }
  const locale = await getLocale();
  return <CollaborationFrame locale={locale} title={collaborationMessages[locale].title}>
    <WorkApp locale={locale} {...target}/>
  </CollaborationFrame>;
}
