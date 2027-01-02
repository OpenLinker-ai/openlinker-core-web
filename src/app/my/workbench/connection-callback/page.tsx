import { redirect } from "next/navigation";
import ConnectionCallback from "@/components/collaboration/next/checks/callback";
import { auth } from "@/lib/auth";
import { getLocale } from "@/lib/i18n-server";
import "@/components/collaboration/work.css";

export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" } as const;

export default async function ConnectionCallbackPage() {
  const session = await auth();
  if (!session) redirect("/login?callbackUrl=%2Fmy%2Fworkbench#");
  return <main className="cw mx-auto max-w-2xl px-4 py-12">
    <ConnectionCallback locale={await getLocale()}/>
  </main>;
}
