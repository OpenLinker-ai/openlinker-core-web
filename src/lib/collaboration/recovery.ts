import { z } from "zod";

import { ID, Stamp, Text, type Capabilities } from "@/lib/collaboration/contract";
import type { TicketRef } from "@/lib/collaboration/wire";

const prefix = "ol:work:pending:";
const fallback = new Map<string, { rows: TicketRef[]; unsaved: boolean }>();
const safeReceipt = z.strictObject({
  intent_id:Text,kind:ID,op_ref:ID.optional(),create_id:ID.optional(),
  admit_until:Stamp.optional(),retain_until:Stamp.optional(),
});

export function receiptStore(caps:Capabilities,access:boolean,personal = false) {
  const key = prefix + JSON.stringify([caps.deployment,caps.account_ref,caps.login_version ?? "",access ? "access" : personal ? "personal-plans" : "work"]);
  const allowed = (kind:string) => personal ? kind === "plan.disable" || kind === "plan.delete" : (kind === "access.end") === access;
  function read():TicketRef[] {
    const memory = fallback.get(key);
    let raw: unknown = memory?.rows ?? [];
    if (!memory?.unsaved) {
      try {
        raw = JSON.parse(sessionStorage.getItem(key) ?? "[]");
      } catch {}
    }
    const rows = new Map<string,TicketRef>();
    for (const item of Array.isArray(raw) ? raw : [raw]) {
      const receipt = safeReceipt.safeParse(item);
      if (!receipt.success || !allowed(receipt.data.kind)) continue;
      const ref = receipt.data;
      if (ref.retain_until && Date.parse(ref.retain_until) <= Date.now()) continue;
      if (!rows.has(ref.intent_id)) rows.set(ref.intent_id,ref);
    }
    return [...rows.values()];
  }
  function write(rows:TicketRef[]) {
    try {
      if (rows.length) sessionStorage.setItem(key,JSON.stringify(rows));
      else sessionStorage.removeItem(key);
      if (rows.length) fallback.set(key,{rows,unsaved:false});
      else fallback.delete(key);
    } catch {
      fallback.set(key,{rows,unsaved:true});
    }
  }
  function remember(ref:TicketRef) {
    const { intent_id, op_ref, kind, admit_until, retain_until, create_id } = ref;
    const entry = safeReceipt.parse({intent_id,op_ref,kind,admit_until,retain_until,create_id});
    if (!allowed(entry.kind)) return;
    write([entry,...read().filter(row => row.intent_id !== intent_id)]);
  }
  function forget(intentId:string) {
    write(read().filter(row => row.intent_id !== intentId));
  }
  return {read,remember,forget};
}

export function clearReceipts() {
  fallback.clear();
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const key = sessionStorage.key(i);
      if (key?.startsWith(prefix)) sessionStorage.removeItem(key);
    }
  } catch {}
}
