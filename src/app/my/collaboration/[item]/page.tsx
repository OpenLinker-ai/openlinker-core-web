import { workPage } from "@/components/collaboration/frame";
import type { Search } from "@/lib/collaboration/routes";

export default async function ItemPage({ params, searchParams }: { params:Promise<{item:string}>; searchParams:Promise<Search> }) {
  const [{item},query] = await Promise.all([params,searchParams]);
  return workPage(query,item);
}

export const metadata = { robots:{index:false,follow:false},referrer:"no-referrer" } as const;
