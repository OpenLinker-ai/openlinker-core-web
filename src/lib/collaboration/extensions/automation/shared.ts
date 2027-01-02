import { z } from "zod";
import type { Capabilities } from "@/lib/collaboration/contract";
import { normalizeText } from "@/lib/collaboration/model";

export const Uuid = z.uuid();
export const Timestamp = z.iso.datetime({ offset: true });
export const Positive = z.int().positive();
export const Natural = z.int().nonnegative();
export const Token = z.string().min(1).max(1024).refine(value => Boolean(value.trim()));
export const Input = z.record(z.string(), z.json());
export const page = <S extends z.ZodType>(row: S) => z.strictObject({
  items: z.array(row), next_cursor: z.string().min(1).nullable(), as_of: Timestamp,
});
export const text = (limit: number) => z.string().refine(value => {
  try {
    normalizeText(value, limit);
    return true;
  } catch {
    return false;
  }
});
export function clean(value: string, limit: number) {
  try {
    return normalizeText(value, limit);
  } catch {
    return null;
  }
}
export function parseInput(raw: string) {
  if (raw.length > 240 * 1024) return null;
  try {
    let keys = 0;
    let depth = 0;
    for (const [token] of raw.matchAll(/"(?:\\.|[^"\\])*"\s*:?|[{}[\]]|-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?/g)) {
      if (token.startsWith('"')) {
        if (token.endsWith(":")) keys++;
      } else if (token === "{" || token === "[") {
        if (++depth > 48) return null;
      } else if (token === "}" || token === "]") depth--;
      else if (!/^-?\d+$/.test(token) || !Number.isSafeInteger(Number(token))) return null;
    }
    const data: unknown = JSON.parse(raw, (key, value: unknown) => {
      if (key === "__proto__" || /[\ud800-\udfff]/u.test(key) ||
        (typeof value === "string" && /[\ud800-\udfff]/u.test(value))) throw new Error("invalid_input");
      if (value !== null && typeof value === "object" && !Array.isArray(value)) keys -= Object.keys(value).length;
      return value;
    });
    return keys === 0 ? Input.parse(data) : null;
  } catch {
    return null;
  }
}
const finishing = new Set([
  "session.leave", "session.remove", "session.withdraw", "flow.cancel", "plan.disable",
  "plan.unbind", "plan.delete", "roster.leave", "roster.remove", "roster.close",
]);
export function permission(caps: Capabilities, feature: string, kind: string) {
  return caps.features.includes(feature) && caps.allowed_actions.includes(kind)
    && (caps.mode === "on" || (caps.mode === "drain" && finishing.has(kind)));
}
export function isoBefore(stamp: string | null, now = Date.now()) {
  return stamp !== null && now < Date.parse(stamp);
}
