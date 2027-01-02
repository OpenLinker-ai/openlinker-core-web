import { z } from "zod";

import { ID } from "@/lib/collaboration/contract";

export const workspaceViews = ["list","leading","waiting","offers","drafts","closed","archived","mine","operations","creations"] as const;
const view = z.enum([...workspaceViews,"new","personal-plans"]);
const detail = z.enum(["blocker","review","round","delivery"]);
const tools = { gate:"gates",session:"sessions",roster:"rosters",plan:"plans" } as const;
export type AutomationTarget = { panel:typeof tools[keyof typeof tools]; id:string } | { panel:"transition"; id?:undefined };
export type Search = Record<string,string | string[] | undefined>;
export type WorkLink =
  | { view:z.infer<typeof view>; inclusionId?:string; automation?:AutomationTarget; operationId?:string }
  | { view:"offer"; offerId:string }
  | { view:"proof"; proofId:string }
  | { view:"item"; itemId:string; selected?:{type:z.infer<typeof detail>; id:string}; flowId?:string }
  | { view:"access" | "join" | "inbox" };

export function workLink(values:Search,itemId?:string): WorkLink | null {
  const keys = Object.keys(values);
  if (keys.length > 1) return null;
  const key = keys[0];
  const id = key ? values[key] : undefined;
  if (key && (typeof id !== "string" || !ID.safeParse(id).success)) return null;
  if (itemId !== undefined) {
    if (!ID.safeParse(itemId).success) return null;
    if (!keys.length) return { view:"item",itemId };
    if (key === "flow" && typeof id === "string" && z.uuid().safeParse(id).success) return {view:"item",itemId,flowId:id};
    const selected = detail.safeParse(key);
    return selected.success && typeof id === "string" ? {view:"item",itemId,selected:{type:selected.data,id}} : null;
  }
  if (!keys.length) return {view:"list"};
  if (typeof id !== "string") return null;
  if (key === "view") {
    if (id === "transition") return {view:"list",automation:{panel:"transition"}};
    const mode = view.safeParse(id);
    return mode.success ? {view:mode.data} : null;
  }
  if (key === "offer") return {view:"offer",offerId:id};
  if (key === "proof") return {view:"proof",proofId:id};
  if (key === "inclusion") return {view:"list",inclusionId:id};
  if (key === "operation") return {view:"operations",operationId:id};
  if (Object.hasOwn(tools,key) && z.uuid().safeParse(id).success) {
    return {view:"list",automation:{panel:tools[key as keyof typeof tools],id}};
  }
  return null;
}
