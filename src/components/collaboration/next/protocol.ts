import { z } from "zod";
import { parseBody, record, WorkError } from "@/lib/collaboration/wire";
import { commandRule, parents } from "./registry";

export type NextCommand = {
  kind: string;
  target: Record<string, string>;
  condition: string | null;
  input: Record<string, unknown>;
  bytes?: Uint8Array;
};

export const reference = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9_.:-]{0,1023}$/).refine(value => !value.includes(".."));
export const timestamp = z.iso.datetime();
export const pageCursor = z.string().min(1).max(4096).regex(/^[^\s#\\]+$/);
const windowRef = z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/);
const issuedIntent = z.string().regex(/^[A-Za-z0-9_-]{1,1024}\.[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
const dictionary = z.record(z.string(), z.unknown());
const feature = z.object({
  mode: z.enum(["on", "finishing", "disabled"]), generation: z.int().nonnegative(),
  can_read: z.boolean(), allowed_kinds: z.array(z.string()), limits: dictionary,
});

export type NextFeature = z.infer<typeof feature>;
export const capabilities = z.object({
  schema: z.literal(2), deployment_ref: reference, actor_epoch: reference, policy_epoch: reference,
  server_time: timestamp, intent_window: z.object({ ref: windowRef, starts_at: timestamp, ends_at: timestamp }),
  features: z.record(z.string(), feature), routes: z.record(z.string(), z.object({ method: z.string(), path: z.string() })),
  limits: z.object({ page_size: z.literal(20), max_page_size: z.literal(100) }),
}).refine(value => {
  const start = Date.parse(value.intent_window.starts_at);
  const end = Date.parse(value.intent_window.ends_at);
  const now = Date.parse(value.server_time);
  return start <= now && now < end && end - start <= 86400000;
});

export type Discovery = z.infer<typeof capabilities>;

export function allowed(caps: Discovery, kind: string) {
  const rule = commandRule(kind);
  if (!rule) return false;
  const actual = caps.routes[kind];
  if (!actual || actual.method !== rule.method || actual.path !== rule.path ||
    !caps.features[rule.feature]?.allowed_kinds.includes(kind)) return false;
  function active(name: string): boolean {
    const state = caps.features[name];
    return state?.can_read && (state.mode === "on" || (state.mode === "finishing" && rule?.finish === true))
      && parents[name].every(active);
  }
  return active(rule.feature);
}

const kindSchema = z.string().refine(kind => Boolean(commandRule(kind)));
const times = { admit_until: timestamp, retain_until: timestamp };
const identity = { intent_id: issuedIntent, kind: kindSchema, window_ends_at: timestamp };

export const savedRef = z.union([
  z.strictObject(identity), z.strictObject({ ...identity, op_ref: reference, ...times }),
]);
export type Pending = z.infer<typeof savedRef> & { op_ref?: string; admit_until?: string; retain_until?: string };

const operation = z.strictObject({
  intent_id: issuedIntent.nullable(), kind: kindSchema.nullable(), op_ref: reference,
  state: z.enum(["open", "committed", "closed_unused", "rejected"]), issued_at: timestamp, ...times,
  result: dictionary.optional(), status: z.union([z.literal(200), z.literal(201), z.int().min(400).max(499)]).optional(),
  reason: z.string().regex(/^[a-z_]{1,60}$/).optional(),
});
export type Operation = z.infer<typeof operation> & { intent_id: string };
export type Intent = Pick<Operation, "intent_id" | "kind"> & { op_ref?: string };

export function invalid(): never {
  throw new WorkError("retryable", "invalid_response");
}

function resultValue(name: string, value: unknown) {
  if (name === "revision" && typeof value === "string") return /^[A-Z][1-9]\d*$/.test(value);
  if (["preference_version", "revision", "seq", "version", "mapping_revision"].includes(name)) {
    return Number.isSafeInteger(value) && Number(value) > 0;
  }
  if (["recorded", "queued", "closed", "dismissed", "received", "ended", "disabled"].includes(name)) {
    return typeof value === "boolean";
  }
  if (name === "until" || name === "expires_at") return timestamp.safeParse(value).success;
  if (["disclosure", "confirmation", "display"].includes(name)) return record(value);
  return reference.safeParse(value).success;
}

function sameKeys(body: Record<string, unknown>, required: string[]) {
  return Object.keys(body).length === required.length && required.every(key => Object.hasOwn(body, key));
}

export function parseOperation(raw: unknown, expected?: Intent, first = false) {
  const parsed = parseBody(operation, raw);
  if (parsed.intent_id === null && (parsed.kind !== null || parsed.state !== "closed_unused" || expected?.op_ref)) invalid();
  const ticket: Operation = { ...parsed, intent_id: parsed.intent_id ?? expected?.intent_id ?? "" };
  if (expected && (expected.intent_id !== ticket.intent_id || (expected.op_ref && expected.op_ref !== ticket.op_ref)
    || (expected.kind !== ticket.kind && ticket.kind !== null))) invalid();
  if ((!ticket.kind && ticket.state !== "closed_unused") || Date.parse(ticket.issued_at) > Date.parse(ticket.admit_until)
    || Date.parse(ticket.admit_until) > Date.parse(ticket.retain_until)) invalid();
  if (ticket.state === "committed" && ticket.kind) {
    const rule = commandRule(ticket.kind);
    if (!rule || !ticket.result || (ticket.status !== undefined && ticket.status !== rule.first)) invalid();
    const keys = [...rule.result];
    if (first) {
      if (ticket.kind === "snapshot.issue") keys.push("invitation_code");
      if (ticket.kind === "required.preview") keys.push("confirmation", "disclosure");
      else if (ticket.kind.endsWith(".preview") || ticket.kind === "required.policy") keys.push("display");
    }
    if (!sameKeys(ticket.result, keys) || Object.entries(ticket.result).some(([key, val]) => !resultValue(key, val))) invalid();
  } else if (ticket.result || first) invalid();
  if (ticket.state === "rejected" && ticket.status && ticket.status < 400) invalid();
  if (ticket.state !== "rejected" && ticket.state !== "committed" && ticket.status) invalid();
  if ((ticket.state === "open" || ticket.state === "committed") && ticket.reason) invalid();
  return ticket;
}

export function issued(raw: Record<string, unknown>, expected: Pending, status: number) {
  const { key, ...body } = raw;
  const ticket = parseOperation(body, expected);
  if (status === 201 && (ticket.state !== "open" || typeof key !== "string" || !/^[!-~]{1,1024}$/.test(key))) invalid();
  if (status !== 201 && key !== undefined) invalid();
  return { ticket, key: typeof key === "string" ? key : null };
}

function failInput(): never {
  throw new WorkError("rejected", "invalid_input");
}

function checkValue(value: unknown, depth = 0) {
  if (depth > 60) failInput();
  if (typeof value === "string") {
    if (/[\ud800-\udfff]/u.test(value)) failInput();
  } else if (Array.isArray(value)) {
    for (const element of value) checkValue(element, depth + 1);
  } else if (record(value)) {
    if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) failInput();
    for (const [key, element] of Object.entries(value)) {
      if (key === "__proto__" || /[\ud800-\udfff]/u.test(key)) failInput();
      checkValue(element, depth + 1);
    }
  } else if (value !== null && typeof value !== "boolean" && !Number.isSafeInteger(value)) failInput();
}

export function inputJSON(input: Record<string, unknown>) {
  checkValue(input);
  const encoded = JSON.stringify(input);
  if (new TextEncoder().encode(encoded).length > 1024 * 1024) throw new WorkError("rejected", "too_large");
  return encoded;
}

const part = z.strictObject({
  offset: z.int().nonnegative(), size: z.int().positive().max(1024 * 1024), digest: z.string().regex(/^[a-f0-9]{64}$/),
});

export async function prepare(candidate: NextCommand) {
  const rule = commandRule(candidate.kind);
  if (!rule || !record(candidate.input) || !record(candidate.target)) failInput();
  if (rule.condition === null ? candidate.condition !== null : typeof candidate.condition !== "string"
    || candidate.condition[0] !== rule.condition || !/^[A-Z][1-9]\d*$/.test(candidate.condition)
    || !Number.isSafeInteger(Number(candidate.condition.slice(1)))) failInput();
  const params: string[] = [];
  const path = rule.path.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = candidate.target[key];
    if (!reference.safeParse(value).success || (key === "index" && !/^(?:0|[1-9]\d*)$/.test(value))) failInput();
    params.push(key);
    return encodeURIComponent(value);
  });
  if (!sameKeys(candidate.target, params) || !sameKeys(candidate.input, rule.input)) failInput();
  const encoded = inputJSON(candidate.input);
  const input = JSON.parse(encoded) as Record<string, unknown>;
  const business = { kind: candidate.kind, target: { ...candidate.target }, condition: candidate.condition, input };
  if (candidate.kind !== "proposal.chunk") {
    if (candidate.bytes !== undefined) failInput();
    return { rule, business, path, body: encoded };
  }
  const descriptor = part.safeParse(input.descriptor);
  if (!descriptor.success || !(candidate.bytes instanceof Uint8Array) || descriptor.data.size !== candidate.bytes.byteLength) failInput();
  const bytes = new Uint8Array(candidate.bytes);
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, "0")).join("");
  if (hex !== descriptor.data.digest) failInput();
  const header = btoa(JSON.stringify(input.descriptor)).replaceAll("/", "_").replaceAll("+", "-").replace(/=+$/, "");
  return { rule, business, path, body: bytes, header };
}

export type Prepared = Awaited<ReturnType<typeof prepare>>;
