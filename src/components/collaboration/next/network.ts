import { asFailure, readJSON, WorkError } from "@/lib/collaboration/wire";
import { inputJSON, invalid } from "./protocol";
import { prefix } from "./registry";

const uuid = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const material = new RegExp("^" + prefix + "/sessions/" + uuid + "/materials/" + uuid + "$");
const linkRoute = new RegExp("^/api/v1/connection-links/" + uuid + "/(confirm|disconnect)$");
const original = "/api/v1/collaboration";

export type Options = {
  jwt: string;
  account: string;
  signal: AbortSignal;
  sender?: typeof fetch;
  onSignOut?: () => void;
};

type Request = {
  method?: "POST" | "PUT" | "PATCH";
  headers?: Record<string, string>;
  body?: string | Uint8Array<ArrayBuffer>;
  signal?: AbortSignal;
};

function pathAllowed(path: string) {
  const [base, query, extra] = path.split("?");
  if (extra !== undefined || !/^\/[a-zA-Z0-9_:.-]+(?:\/[a-zA-Z0-9_:.-]+)*$/.test(base)
    || base.includes("..") || base.split("/").includes(".") || /[#\\\s]/.test(path)) return false;
  if (query !== undefined) {
    const names = new Set<string>();
    for (const [key, value] of new URLSearchParams(query)) {
      if (names.has(key) || !/^[a-z0-9_]+$/.test(key) || value.length > 4096 || value.includes("\ufffd")) return false;
      names.add(key);
    }
  }
  return true;
}

export function network({ jwt, signal, sender = fetch, onSignOut }: Options) {
  const invalidated = new AbortController();
  const active = AbortSignal.any([signal, invalidated.signal]);
  function signOut() {
    if (active.aborted) return;
    invalidated.abort();
    onSignOut?.();
  }
  async function request(path: string, options: Request = {}) {
    if (!jwt || active.aborted) throw new WorkError("signed_out");
    if (!pathAllowed(path) || !path.startsWith("/api/v1/")) throw new WorkError("unavailable");
    if (typeof window !== "undefined" && window.navigator.onLine === false) throw new WorkError("retryable", "network");
    const next = path.startsWith(prefix + "/");
    const headers = new Headers({ Accept: "application/json", Authorization: "Bearer " + jwt, ...options.headers });
    if (next) headers.set("X-Collaboration-Schema", "2");
    if (typeof options.body === "string") headers.set("Content-Type", "application/json");
    const large = !options.method && material.test(path);
    const signals = [active, AbortSignal.timeout(large ? 120000 : 30000)];
    if (options.signal) signals.push(options.signal);
    const stop = AbortSignal.any(signals);
    try {
      stop.throwIfAborted();
      const response = await sender(path, {
        headers, method: options.method ?? "GET", body: options.body, signal: stop,
        cache: "no-store", credentials: "omit", redirect: "error", referrerPolicy: "strict-origin",
      });
      stop.throwIfAborted();
      const data = await readJSON(response, large ? "session-material" : undefined);
      stop.throwIfAborted();
      return { status: response.status, data };
    } catch (error) {
      const failure = asFailure(error);
      if (!stop.aborted && failure.state === "signed_out") signOut();
      throw failure;
    }
  }
  async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
    const { status, data } = await request(path, { signal });
    if (status !== 200) invalid();
    return data as T;
  }
  async function read<T = Record<string, unknown>>(path: string, signal?: AbortSignal) {
    if (!path.startsWith("/")) throw new WorkError("unavailable");
    return get<T>(prefix + path, signal);
  }
  async function api<T = Record<string, unknown>>(path: string, signal?: AbortSignal) {
    if (path.startsWith(prefix) || path.startsWith("/api/v1/auth/")) throw new WorkError("unavailable");
    return get<T>(path, signal);
  }
  async function old<T = Record<string, unknown>>(path: string, signal?: AbortSignal) {
    if (!path.startsWith("/")) throw new WorkError("unavailable");
    return api<T>(original + path, signal);
  }
  async function link(path: string, input: Record<string, unknown>) {
    const create = path === "/api/v1/connection-links";
    const match = linkRoute.exec(path);
    if (!create && !match) throw new WorkError("unavailable");
    const keys = create ? ["provider_ref", "intent_id"] : match?.[1] === "confirm" ? ["code", "state"] : ["version"];
    if (Object.keys(input).length !== keys.length || keys.some(key => !Object.hasOwn(input, key))) {
      throw new WorkError("rejected", "invalid_input");
    }
    const { status, data } = await request(path, { method: "POST", body: inputJSON(input) });
    if (status !== (create ? 201 : 200)) invalid();
    return data;
  }
  return { request, read, api, original: old, link, signal: active, signOut };
}
