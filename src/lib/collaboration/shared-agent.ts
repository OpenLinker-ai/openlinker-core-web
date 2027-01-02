import { getApiBaseUrlForPath } from "@/lib/api-root";
import { SharedAgent } from "@/lib/collaboration/contract";
import { parseBody, readJSON, WorkError } from "@/lib/collaboration/wire";

export async function sharedPlaygroundAgent(slug:string, jwt:string) {
  if (!jwt || !slug || slug === "." || slug === "..") return null;
  const path = "/api/v1/collaboration/shared-agents/by-slug/" + encodeURIComponent(slug);
  const response = await fetch(getApiBaseUrlForPath(path) + path,{
    headers:{Authorization:"Bearer " + jwt,Accept:"application/json"},cache:"no-store",redirect:"error",
    credentials:"omit",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(8000),
  });
  if (response.status === 404 || response.status === 403) return null;
  const data = parseBody(SharedAgent,await readJSON(response));
  if (response.status !== 200 || data.slug !== slug) throw new WorkError("retryable");
  return {
    id:data.id,slug:data.slug,name:data.name,description:data.description,connection_mode:data.connection_mode,
    connection_state:data.connection_status,shared:true,visibility:"private",tags:[],price_per_call_cents:0,
    readiness:{callable:data.can_run},creator:{display_name:""},
  };
}
