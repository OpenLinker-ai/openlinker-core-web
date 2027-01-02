import { workPage } from "@/components/collaboration/frame";
import type { Search } from "@/lib/collaboration/routes";

export default async function CollaborationPage({ searchParams }: { searchParams:Promise<Search> }) {
  return workPage(await searchParams);
}

export const metadata = { robots:{index:false,follow:false},referrer:"no-referrer" } as const;
