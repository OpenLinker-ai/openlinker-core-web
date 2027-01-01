import { z } from "zod";

export type TicketRef = {
  intent_id: string;
  kind: string;
  op_ref?: string;
  admit_until?: string;
  retain_until?: string;
  create_id?: string;
};
export type FailureState = "unavailable" | "retryable" | "signed_out" | "rejected" | "uncertain";
export class WorkError extends Error {
  state: FailureState;
  reason: string;
  retryAfter: number;
  ticket?: TicketRef;
  status?: number;

  constructor(state: FailureState, reason = "unavailable", retryAfter = 0, ticket?: TicketRef, status?: number) {
    super(reason);
    this.state = state;
    this.reason = reason;
    this.retryAfter = retryAfter;
    this.ticket = ticket;
    this.status = status;
  }
}
export const asFailure = (error: unknown) => error instanceof WorkError ? error : new WorkError("retryable", "network");

export function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

const originalArguments = new WeakMap<object, string>();
export function argumentText(request: object) {
  return originalArguments.get(request);
}

function strictJson(text: string, exactArguments = false) {
  const fail = () => { throw new WorkError("retryable", "invalid_response"); };
  const stack: Set<string>[] = [];
  const tokens = /"|[{}[\]]|-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?/g;
  const ends = /["\\]/g;
  let start = -1;
  let end = -1;
  let offset = 0;
  const parts: string[] = [];
  let match;
  while ((match = tokens.exec(text))) {
    const token = match[0];
    if (token === "{" || token === "[") {
      if (stack.length >= 64) fail();
      stack.push(new Set());
    } else if (token === "}" || token === "]") {
      stack.pop();
      if (start >= 0 && end < 0 && stack.length === 1 && token === "}") end = tokens.lastIndex;
    } else if (token === '"') {
      ends.lastIndex = tokens.lastIndex;
      while (true) {
        const delimiter = ends.exec(text);
        if (!delimiter) return fail();
        if (delimiter[0] === '"') break;
        ends.lastIndex++;
      }
      tokens.lastIndex = ends.lastIndex;
      const string = JSON.parse(text.slice(match.index, tokens.lastIndex)) as string;
      if (/[\ud800-\udfff]/u.test(string)) fail();
      let next = tokens.lastIndex;
      while (next < text.length && /\s/.test(text[next])) next++;
      if (text[next] === ":") {
        const keys = stack[stack.length - 1];
        if (!keys || keys.has(string)) fail();
        keys.add(string);
        if (exactArguments && stack.length === 1 && string === "arguments") {
          next++;
          while (next < text.length && /\s/.test(text[next])) next++;
          if (text[next] !== "{") fail();
          start = next;
        }
      }
    } else if (start >= 0 && end < 0 && stack.length >= 2) {
      if (!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[Ee][+-]?\d+)?$/.test(token)) fail();
      if (!/^-?\d+$/.test(token) || !Number.isSafeInteger(Number(token))) {
        parts.push(text.slice(offset, match.index), JSON.stringify(token));
        offset = tokens.lastIndex;
      }
    } else if (!/^-?(?:0|[1-9]\d*)$/.test(token) || !Number.isSafeInteger(Number(token))) fail();
  }
  if (offset) JSON.parse(text);
  const body: unknown = JSON.parse(offset ? parts.join("") + text.slice(offset) : text);
  if (!record(body)) throw new WorkError("retryable", "invalid_response");
  if (exactArguments && start >= 0) {
    if (end <= start || body.kind !== "approval" || !record(body.arguments)) fail();
    originalArguments.set(body, text.slice(start, end));
  }
  return body;
}

async function decodeBody(response: Response, limit = 8 * 1024 * 1024, exactArguments = false) {
  const contentType = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (response.redirected || contentType !== "application/json" || !response.body) {
    throw new WorkError("retryable", "invalid_response");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > limit) {
        await reader.cancel();
        throw new WorkError("retryable", "too_large");
      }
      text += decoder.decode(value, { stream: true });
    }
    return strictJson(text + decoder.decode(), exactArguments);
  } catch {
    throw new WorkError("retryable", "invalid_response");
  } finally {
    reader.releaseLock();
  }
}

export function responseObject(response: Response) {
  return decodeBody(response);
}

export async function readJSON(response: Response, mode?: "session-material") {
  const status = response.status;
  if (status === 401) throw new WorkError("signed_out", "unavailable", 0, undefined, status);
  if (status === 403 || status === 404) throw new WorkError("unavailable", status === 403 ? "forbidden" : "unavailable", 0, undefined, status);
  if (status === 200 || status === 201) return decodeBody(response, mode === "session-material" ? 14 * 1024 * 1024 : undefined);
  const body = await responseObject(response).catch(() => null);
  const error = body && record(body.error) ? body.error : null;
  const details = error && record(error.details) ? error.details : null;
  const reason = typeof details?.reason === "string" && /^[a-z_]{1,60}$/.test(details.reason)
    ? details.reason : status === 413 ? "too_large" : "unavailable";
  const wait = details?.retry_after_seconds ?? Number(response.headers.get("retry-after"));
  const retryAfter = Number.isSafeInteger(wait) && Number(wait) > 0 ? Number(wait) : 0;
  const definite = (status === 409 || status === 410 || status === 422) && details?.ticket_state === "rejected"
    && !["key_conflict", "ticket_closed", "intent_conflict"].includes(reason);
  throw new WorkError(definite ? "rejected" : "retryable", reason, retryAfter, undefined, status);
}

export function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) throw new WorkError("retryable", "invalid_response");
  return parsed.data;
}

type Mode = "off" | "on" | "drain";
const mode = (value: unknown): Mode => value === "on" || value === "drain" ? value : "off";
export function workFeatures(document: unknown) {
  const features = record(document) && record(document.features) ? document.features : {};
  const items = mode(features.work_items);
  const sharing = mode(features.agent_sharing);
  const sources = items === "on" && features.work_sources_v1 === true;
  const extensions = record(features.work_extensions_v1) ? features.work_extensions_v1 : {};
  const enabled = Object.entries(extensions)
    .filter(([, value]) => value === "on" || value === "finishing").map(([key]) => key);
  return {
    mode: items, sharing, sources, jointSources: sources && sharing === "on" && features.work_p1_sources_v1 === true,
    notices: items !== "off" && features.work_notices_v1 === true,
    extensions: enabled.filter(key => items !== "off" || key === "interactions"),
    finishing: enabled.filter(key => extensions[key] === "finishing"),
  };
}
export type Features = ReturnType<typeof workFeatures>;

export async function discover(signal?: AbortSignal, fetcher = fetch) {
  const response = await fetcher("/.well-known/openlinker.json", {
    headers: { Accept: "application/json" }, method: "GET", cache: "no-store", credentials: "omit",
    redirect: "error", referrerPolicy: "no-referrer",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(5000)]) : AbortSignal.timeout(5000),
  });
  if (response.status !== 200) throw new WorkError("retryable");
  return workFeatures(await readJSON(response));
}

export async function requestJSON<S extends z.ZodType>(jwt: string, path: string, schema: S,
  options: { method?: "GET" | "POST" | "PUT"; body?: unknown; signal?: AbortSignal; status?: number } = {},
) {
  if (!jwt) throw new WorkError("signed_out");
  if (!path.startsWith("/api/v1/") || path.includes("..") || path.includes("\\") || path.includes("#")) {
    throw new WorkError("unavailable");
  }
  const response = await fetch(path, {
    method: options.method ?? "GET", headers: {
      Authorization: "Bearer " + jwt, Accept: "application/json", ...(options.body ? { "Content-Type": "application/json" } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
    signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(15000)]) : AbortSignal.timeout(15000),
  });
  const exact = response.status === 200 && (options.method ?? "GET") === "GET" &&
    /^\/api\/v1\/interactions\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(path);
  const raw = exact ? await decodeBody(response, undefined, true) : await readJSON(response);
  if (options.signal?.aborted || (options.status && response.status !== options.status)) {
    throw new WorkError("retryable", "invalid_response");
  }
  const result = parseBody(schema, raw);
  const args = originalArguments.get(raw);
  if (args && record(result)) originalArguments.set(result, args);
  return result;
}
