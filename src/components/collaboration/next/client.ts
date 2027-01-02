import { z } from "zod";
import { asFailure, parseBody, WorkError } from "@/lib/collaboration/wire";
import { network, type Options } from "./network";
import {
  allowed, capabilities, inputJSON, invalid, issued, pageCursor, parseOperation, prepare, reference,
  type Discovery, type Intent, type NextCommand, type NextFeature, type Operation, type Pending, type Prepared,
} from "./protocol";
import { commandRule, parents, prefix } from "./registry";
import { clearNextStorage, partition, receiptList } from "./storage";

export type { Intent, NextCommand, NextFeature, Operation, Pending } from "./protocol";

export interface NextClient {
  read<T = Record<string, unknown>>(path: string, signal?: AbortSignal): Promise<T>;
  original<T = Record<string, unknown>>(path: string, signal?: AbortSignal): Promise<T>;
  api<T = Record<string, unknown>>(path: string, signal?: AbortSignal): Promise<T>;
  link(path: string, input: Record<string, unknown>): Promise<Record<string, unknown>>;
  can(kind: string): boolean;
  available(feature: string): boolean;
  features: Record<string, NextFeature>;
  signal: AbortSignal;
}

export type NextPanelProps = {
  locale: "zh" | "en";
  client: NextClient;
  epoch: number;
  busy: boolean;
  target: Record<string, string>;
  action: Record<string, unknown> | null;
  refresh: () => void;
  run: <T = Record<string, unknown>>(command: NextCommand) => Promise<T | null>;
};

type Envelope = { request: Prepared; key: string; ref: Pending; verified: boolean };
const discover = "/capabilities?schema=2";
const recentPage = z.strictObject({ items: z.array(z.unknown()).max(20), next: pageCursor.nullable() });

function policy(caps: Discovery, kind: string) {
  function lineage(feature: string): string {
    const current = caps.features[feature];
    return [feature, current?.mode, current?.generation, ...parents[feature].map(lineage)].join(":");
  }
  const rule = commandRule(kind);
  return rule && allowed(caps, kind) ? lineage(rule.feature) : "";
}

export async function connectNext(options: Options) {
  if (!options.jwt || !options.account) throw new WorkError("signed_out");
  const http = network({ ...options, onSignOut: () => {
    clearNextStorage();
    options.onSignOut?.();
  } });
  const { signal } = http;
  let caps = parseBody(capabilities, await http.read(discover));
  let clock = performance.now();
  const scope = await partition(caps, options.account, options.jwt);
  signal.throwIfAborted();
  const saved = receiptList(scope);
  const packets = new Map<string, Envelope>();
  const sending = new Set<string>();
  const checking = new Set<string>();
  const now = () => Date.parse(caps.server_time) + performance.now() - clock;
  const pending = () => signal.aborted ? [] : saved.read();
  const available = (feature: string) => !signal.aborted && Object.hasOwn(parents, feature)
    && caps.features[feature]?.can_read === true;
  const can = (kind: string) => !signal.aborted && allowed(caps, kind) && now() < Date.parse(caps.intent_window.ends_at);
  signal.addEventListener("abort", () => packets.clear(), { once: true });

  async function refresh(signal?: AbortSignal) {
    const next = parseBody(capabilities, await http.read(discover, signal));
    if (next.actor_epoch !== caps.actor_epoch || next.deployment_ref !== caps.deployment_ref) {
      http.signOut();
      throw new WorkError("signed_out");
    }
    for (const [key, value] of packets) {
      if (policy(caps, value.ref.kind) !== policy(next, value.ref.kind)) packets.delete(key);
    }
    clock = performance.now();
    caps = next;
  }

  function forget(intent: string) {
    packets.delete(intent);
    saved.remove(intent);
  }

  function track(ticket: Operation) {
    if (signal.aborted) throw new WorkError("signed_out");
    if (ticket.state !== "open") {
      forget(ticket.intent_id);
    } else {
      const current = pending().find(ref => ref.intent_id === ticket.intent_id && ref.kind === ticket.kind);
      if (current) saved.save({ ...current, op_ref: ticket.op_ref, admit_until: ticket.admit_until, retain_until: ticket.retain_until });
    }
    return ticket;
  }

  function uncertain(ref: Pending, error: unknown): never {
    const failure = asFailure(error);
    if (failure.state === "signed_out" || signal.aborted) throw new WorkError("signed_out");
    if (failure.state === "rejected" && failure.status) {
      forget(ref.intent_id);
      throw failure;
    }
    throw new WorkError("uncertain", failure.reason, failure.retryAfter, ref, failure.status);
  }

  async function deliver({ request, ref, key }: Envelope, retry: boolean) {
    const { rule, business, path, body, header } = request;
    const headers: Record<string, string> = { "Idempotency-Key": key };
    if (business.condition) headers["If-Match"] = '"' + business.condition + '"';
    if (header) {
      headers["Content-Type"] = "application/octet-stream";
      headers["X-Collaboration-Descriptor"] = header;
    }
    try {
      const { data, status } = await http.request(prefix + path, { method: rule.method, headers, body });
      if (status !== rule.first && (!retry || status !== 200)) invalid();
      const ticket = parseOperation(data, ref, status === rule.first);
      if (ticket.state !== "committed") invalid();
      return track(ticket);
    } catch (error) {
      uncertain(ref, error);
    }
  }

  async function submit(command: NextCommand) {
    const { kind } = command;
    if (!can(kind)) throw new WorkError("unavailable", "blocked");
    if (sending.has(kind) || pending().some(row => row.kind === kind)) throw new WorkError("uncertain", "pending");
    sending.add(kind);
    try {
      const originalPolicy = policy(caps, kind);
      const request = await prepare(command);
      if (!can(kind) || policy(caps, kind) !== originalPolicy) throw new WorkError("unavailable", "blocked");
      const intent = caps.intent_window.ref + "." + crypto.randomUUID();
      const body = inputJSON({ ...request.business, intent_id: intent, schema: 2 });
      const ref = { intent_id: intent, kind, window_ends_at: caps.intent_window.ends_at };
      saved.save(ref, true);
      let envelope: Envelope;
      try {
        const { data, status } = await http.request(prefix + "/operations", { method: "POST", body });
        const { ticket, key } = issued(data, ref, status);
        if (ticket.state !== "open") {
          track(ticket);
          if (ticket.state === "committed") return ticket;
          throw new WorkError("rejected", ticket.reason ?? "ticket_closed", 0, undefined, 409);
        }
        const full = { ...ref, op_ref: ticket.op_ref, admit_until: ticket.admit_until, retain_until: ticket.retain_until };
        saved.save(full);
        if (!key || !can(kind) || policy(caps, kind) !== originalPolicy || Date.parse(ticket.admit_until) <= now()) invalid();
        envelope = { ref: full, request, key, verified: false };
        if (kind !== "device.subscribe") packets.set(intent, envelope);
      } catch (error) {
        const failure = asFailure(error);
        if (failure.status && [400, 403, 404, 413, 422, 428].includes(failure.status)) {
          forget(intent);
          throw failure;
        }
        uncertain(ref, error);
      }
      return await deliver(envelope, false);
    } finally {
      sending.delete(kind);
    }
  }

  async function examine(ref: Intent, settle: boolean, signal?: AbortSignal) {
    if (checking.has(ref.intent_id) || !ref.kind || sending.has(ref.kind) || !commandRule(ref.kind)
      || (ref.op_ref && !reference.safeParse(ref.op_ref).success)) throw new WorkError("unavailable");
    const known = pending().find(item => item.intent_id === ref.intent_id && item.kind === ref.kind);
    if (!known && !ref.op_ref) throw new WorkError("unavailable");
    if (known?.op_ref && ref.op_ref && known.op_ref !== ref.op_ref) throw new WorkError("unavailable");
    const target = known?.op_ref ?? ref.op_ref;
    const exact = target ? "/" + target : "?intent_id=" + encodeURIComponent(ref.intent_id);
    const control = target ? "/" + target + "/settle" : "/settle-intent";
    const packet = packets.get(ref.intent_id);
    if (packet) packet.verified = false;
    checking.add(ref.intent_id);
    try {
      const { data, status } = await http.request(prefix + "/operations" + (settle ? control : exact), settle
        ? { method: "POST", body: inputJSON(target ? {} : { intent_id: ref.intent_id }), signal } : { signal });
      if (status !== 200) invalid();
      const ticket = parseOperation(data, { ...ref, op_ref: target });
      if (settle && ticket.state === "open") invalid();
      if (packet && ticket.state === "open" && packet.ref.op_ref === ticket.op_ref
        && packet.ref.admit_until === ticket.admit_until) packet.verified = true;
      return track(ticket);
    } finally {
      checking.delete(ref.intent_id);
    }
  }

  function canRetry(ref: Intent) {
    const packet = packets.get(ref.intent_id);
    return Boolean(packet?.verified && packet.ref.kind === ref.kind && packet.ref.op_ref === ref.op_ref
      && packet.ref.admit_until && now() < Date.parse(packet.ref.admit_until) && can(packet.ref.kind)
      && !sending.has(packet.ref.kind) && !checking.has(ref.intent_id)
      && pending().some(row => row.intent_id === ref.intent_id && row.op_ref === ref.op_ref));
  }
  async function retry(ref: Intent) {
    const packet = packets.get(ref.intent_id);
    if (!packet || !canRetry(ref)) throw new WorkError("unavailable");
    packet.verified = false;
    sending.add(packet.ref.kind);
    try {
      return await deliver(packet, true);
    } finally {
      sending.delete(packet.ref.kind);
    }
  }
  async function recent(cursor?: string, signal?: AbortSignal) {
    const query = cursor ? "&cursor=" + encodeURIComponent(cursor) : "";
    const raw = await http.read("/operations?recent=1&limit=20" + query, signal);
    const page = parseBody(recentPage, raw);
    return { items: page.items.map(item => parseOperation(item)), next: page.next };
  }
  return {
    scope, now, signal, can, available, pending, canRetry, retry, submit, refresh, recent,
    read: http.read, original: http.original, link: http.link, api: http.api,
    get features() { return caps.features; },
    lookup: (ref: Intent, signal?: AbortSignal) => examine(ref, false, signal),
    settle: (ref: Intent) => examine(ref, true),
  };
}
export type NextConnection = Awaited<ReturnType<typeof connectNext>>;
