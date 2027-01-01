import { WorkError } from "@/lib/collaboration/wire";
import { loginInfo } from "./devices/identity";
import { savedRef, type Discovery, type Pending } from "./protocol";

const namespace = "ol:work:next:";
const waiting = namespace + "pending:";
const choices = namespace + "filters:";

export function clearNextStorage() {
  try {
    for (let i = window.sessionStorage.length - 1; i >= 0; i--) {
      const key = window.sessionStorage.key(i);
      if (key?.startsWith(namespace)) window.sessionStorage.removeItem(key);
    }
  } catch {}
}

export async function partition(caps: Discovery, account: string, jwt: string) {
  const key = JSON.stringify([caps.schema, caps.deployment_ref, account, caps.actor_epoch, loginInfo(jwt)?.login_ref ?? ""]);
  if (!globalThis.crypto?.subtle) return encodeURIComponent(key);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key)));
  return Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
}

export function receiptList(scope: string) {
  const key = waiting + scope;
  function read(): Pending[] {
    try {
      const rows: unknown = JSON.parse(window.sessionStorage.getItem(key) ?? "[]");
      const ids = new Set<string>();
      const result: Pending[] = [];
      if (Array.isArray(rows)) for (const row of rows) {
        const parsed = savedRef.safeParse(row);
        if (!parsed.success || ids.has(parsed.data.intent_id)) continue;
        ids.add(parsed.data.intent_id);
        result.push(parsed.data);
      }
      return result;
    } catch {
      return [];
    }
  }
  function store(rows: Pending[], required = false) {
    try {
      const data = JSON.stringify(rows);
      if (!rows.length) window.sessionStorage.removeItem(key);
      else window.sessionStorage.setItem(key, data);
      if (required && window.sessionStorage.getItem(key) !== data) throw new Error();
    } catch {
      if (required) throw new WorkError("unavailable", "save_intent");
    }
  }
  function remove(intent: string) {
    store(read().filter(row => row.intent_id !== intent));
  }
  function save(ref: Pending, required = false) {
    store([savedRef.parse(ref), ...read().filter(row => row.intent_id !== ref.intent_id)], required);
  }
  return { save, read, remove };
}

export function loadChoices(scope: string): unknown {
  try {
    return JSON.parse(window.sessionStorage.getItem(choices + scope) ?? "{}");
  } catch {
    return {};
  }
}

export function saveChoices(scope: string, filters: Record<string, string>) {
  try {
    window.sessionStorage.setItem(choices + scope, JSON.stringify(filters));
  } catch {}
}
