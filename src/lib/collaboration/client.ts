import { z } from "zod";

import {
  ID, Positive, Preview, PreviewRef, Revision, Stage, Stamp, Text, page,
} from "@/lib/collaboration/contract";
import { extensionCommands } from "@/lib/collaboration/extensions/index";
import {
  WorkError, asFailure, parseBody, readJSON, record, type TicketRef,
} from "@/lib/collaboration/wire";

export { WorkError, readJSON, workFeatures, type TicketRef } from "@/lib/collaboration/wire";
export type Command = {
  kind: string;
  target: Record<string, string>;
  condition: string | null;
  input: Record<string, unknown>;
  bytes?: Uint8Array;
  headers?: Record<string, string>;
};
export type CommandRule = {
  method?: "POST" | "PATCH" | "PUT";
  path: string;
  condition: string | null;
  status?: 200 | 201;
  result: z.ZodType;
  replayed?: z.ZodType;
  validate?: (result: Record<string, unknown>, command: Command) => boolean;
};

const entry = "/api/v1/collaboration";
const item = "/items/{item_id}";
const updated = { item_id: ID, revision: Revision };
const issuedOffer = z.strictObject({ ...updated, offer_id: ID, version: Positive, expires_at: Stamp });
const term = { ...updated, term_id: ID, term_version: Positive };
const leave = z.strictObject({ outcome: z.enum(["ended","already_ended"]) });
const block = { ...updated, blocker_id: ID, version: Positive };
const submitted = { ...updated, delivery_id: ID, version: Positive };
const review = { ...updated, delivery_id: ID, review_id: ID };
const vote = { round_id: ID, vote_id: ID };
const verdict = z.enum(["accepted", "changes_requested"]);
const processed = z.strictObject({ outcome: z.literal("processed") });
const saved = z.strictObject({ outcome: z.literal("saved") });
const offerStage = (stage: z.infer<typeof Stage>) => z.strictObject({ offer_id: ID, stage: z.literal(stage), version: Positive });
const info = (input: unknown) => record(input) ? input : {};
const stageResult = (path: string, stage: z.infer<typeof Stage>): CommandRule => ({
  path: "/offers/{offer_id}/" + path, condition: "F", result: offerStage(stage),
});
const checkReview = (r: Record<string, unknown>, c: Command) => r.delivery_id === info(c.input.base).delivery_id;
const checkChoice = (r: Record<string, unknown>, c: Command) => info(c.input.decision).outcome === r.outcome;

const rules: Record<string, CommandRule> = {
  ...extensionCommands,
  "item.create": {
    path: "/items", condition: null, status: 201,
    result: z.strictObject({ ...updated, outcome: z.enum(["created", "located"]) }),
  },
  "item.edit": { path: item, condition: "J", method: "PATCH", result: z.strictObject({ ...updated, changed: z.boolean() }) },
  "item.publish": {
    path: item + "/publish", condition: "J",
    result: z.strictObject({ ...updated, state: z.enum(["open","working"]), brief_ref: ID }),
    validate: (r,c) => r.brief_ref === c.input.brief_ref && r.state === (c.input.mode === "self" ? "working" : "open"),
  },
  "item.cancel": {
    path: item + "/cancel", condition: "J", result: z.strictObject({ outcome: z.literal("canceled"), item_code: ID.optional() }),
  },
  "offer.issue": {
    path: item + "/offers", condition: "J", status: 201,
    result: issuedOffer.extend({ fragment: Text }), replayed: issuedOffer,
  },
  "offer.apply": { path: "/offers/apply", condition: null, result: offerStage("applied") },
  "offer.verify": stageResult("verify", "verified"),
  "offer.decline": stageResult("decline", "declined"),
  "offer.revoke": stageResult("revoke", "revoked"),
  "offer.accept": {
    path: "/offers/{offer_id}/accept", condition: "F", result: z.strictObject({ ...term, offer_id: ID }),
  },
  "seat.take": { path: item + "/take-review", condition: "J", result: z.strictObject(term) },
  "term.end": { path: item + "/terms/{term_id}/end", condition: "T", result: leave.extend({ term_code: ID.optional() }) },
  "access.end": { path: "/terms/{term_ref}/end", condition: "T", result: leave },
  "blocker.open": { path: item + "/blockers", condition: "J", status: 201, result: z.strictObject({ ...block, state: z.literal("open") }) },
  "blocker.answer": { path: item + "/blockers/{blocker_id}/answer", condition: "J", result: z.strictObject({ ...block, state: z.literal("answered") }) },
  "blocker.resolve": { path: item + "/blockers/{blocker_id}/resolve", condition: "J", result: z.strictObject({ ...block, state: z.literal("closed") }) },
  "delivery.preview": {
    path: item + "/previews", condition: "J", status: 201, result: Preview, replayed: PreviewRef,
    validate: (r,c) => {
      if (!r.confirmation) return true;
      const preview = Preview.parse(r);
      const draft = info(c.input.draft);
      const material = preview.disclosure;
      return preview.confirmation.audience[1].term_id === c.input.lead_term && draft.summary === material.summary
        && Boolean(draft.source_ref) === Boolean(material.source_fact)
        && Array.isArray(draft.findings) && draft.findings.length === material.findings.length
        && material.findings.every((f,i) => {
          const entry = info((draft.findings as unknown[])[i]);
          return Object.entries(f).every(([key, value]) => entry[key] === value);
        });
    },
  },
  "delivery.submit": {
    path: item + "/deliveries", condition: "J", status: 201,
    result: z.union([z.strictObject({ ...submitted, review_id: ID }), z.strictObject({ ...submitted, round_id: ID })]),
    validate: (r,c) => {
      const confirmation = info(c.input.confirmation);
      return r.version === confirmation.version && Array.isArray(confirmation.audience)
        && Boolean(r.round_id) === (confirmation.audience.length > 3);
    },
  },
  "review.decide": {
    path: item + "/reviews/{review_id}/decision", condition: "J",
    result: z.strictObject({ ...review, decision_id: ID, outcome: verdict }),
    validate: (r,c) => checkReview(r,c) && checkChoice(r,c),
  },
  "review.withdraw": {
    path: item + "/reviews/{review_id}/withdraw", condition: "J",
    result: z.strictObject({ ...review, outcome: z.literal("void") }), validate: checkReview,
  },
  "round.vote": {
    path: item + "/rounds/{round_id}/votes", condition: "V",
    result: z.union([
      z.strictObject({ ...vote, outcome: z.literal("recorded") }),
      z.strictObject({ ...vote, outcome: verdict, result_id: ID }),
    ]),
    validate: (r,c) => r.outcome === "recorded" ? info(c.input.decision).outcome === "accepted" : checkChoice(r,c),
  },
  "round.withdraw": {
    path: item + "/rounds/{round_id}/withdraw", condition: "J",
    result: z.strictObject({ ...updated, delivery_id: ID, round_id: ID, outcome: z.literal("void") }), validate: checkReview,
  },
  "preference.set": {
    path: "/preferences/{subject}", condition: "P", method: "PUT",
    result: saved.extend({ preference_version: Positive }), replayed: z.union([saved, saved.extend({ preference_version: Positive })]),
  },
  "notice.read": { path: "/notices/{notice_id}/read", condition: "N", result: processed },
  "notice.range": { path: "/notices/read-through", condition: "N", result: processed },
};

function ruleFor(kind: string) {
  if (!Object.hasOwn(rules, kind)) throw new WorkError("unavailable");
  return rules[kind];
}

export function routeOf(command: Command) {
  const rule = ruleFor(command.kind);
  const keys = new Set<string>();
  const path = rule.path.replace(/\{([a-z_]+)\}/g, (_, key: string) => {
    const id = command.target[key];
    if (!ID.safeParse(id).success) throw new WorkError("unavailable");
    keys.add(key);
    return encodeURIComponent(id);
  });
  if (keys.size !== Object.keys(command.target).length
    || (rule.condition === null ? command.condition !== null
      : !command.condition || !new RegExp("^" + rule.condition + "(0|[1-9][0-9]*)$").test(command.condition))) {
    throw new WorkError("unavailable", "invalid_binding");
  }
  return { path, method: rule.method ?? "POST", status: rule.status ?? 200 };
}

const envelope = z.strictObject({
  schema: z.literal(1), op_ref: ID, kind: ID, state: z.literal("committed"), replayed: z.boolean(),
  result: z.record(z.string(), z.unknown()),
});
export function checkReceipt(status: number, body: unknown, command: Command, opRef: string) {
  const receipt = parseBody(envelope, body);
  const rule = ruleFor(command.kind);
  const located = command.kind === "item.create" && receipt.result.outcome === "located";
  const expected = receipt.replayed || located ? 200 : rule.status ?? 200;
  if (receipt.op_ref !== opRef || receipt.kind !== command.kind || status !== expected
    || (located && !command.input.create_id)) throw new WorkError("uncertain", "invalid_response");
  parseBody(receipt.replayed ? rule.replayed ?? rule.result : rule.result, receipt.result);
  const wrongTarget = Object.entries(command.target).some(([key,value]) => {
    if (!(key in receipt.result)) return false;
    const replacesTurn = command.kind === "session.resend" && key === "turn_id";
    return replacesTurn ? receipt.result[key] === value : receipt.result[key] !== value;
  });
  if (wrongTarget || (rule.validate && !rule.validate(receipt.result, command))) {
    throw new WorkError("uncertain", "invalid_response");
  }
  return receipt;
}

const ticketFields = {
  intent_id: Text, op_ref: ID, kind: ID, issued_at: Stamp, admit_until: Stamp, retain_until: Stamp, create_id: ID.optional(),
};
const issued = z.strictObject({ ...ticketFields, state: z.literal("open"), key: Text });
export const Ticket = z.strictObject({
  ...ticketFields, state: z.enum(["open", "committed", "rejected", "closed_unused"]),
  result: z.record(z.string(), z.unknown()).optional(), reason: ID.nullable().optional(), status: Positive.optional(),
  target: z.record(z.string(), ID).optional(), item_code: ID.optional(), term_code: ID.optional(), version: Positive.optional(),
  condition: Text.nullable().optional(), error: z.strictObject({ code: ID, reason: ID.optional(), status: Positive.optional() }).optional(),
}).refine(row => {
  if (!Object.hasOwn(rules,row.kind) || Date.parse(row.issued_at) >= Date.parse(row.admit_until)
    || Date.parse(row.admit_until) > Date.parse(row.retain_until)) return false;
  if (row.state === "open") return !row.result && !row.status && !row.reason && !row.error;
  if (row.state === "closed_unused") return !row.result && !row.status && !row.error;
  if (row.state === "rejected") return !row.result && (!row.status || row.status >= 400 && row.status < 500);
  const rule = rules[row.kind];
  const expected = row.kind === "item.create" && row.result?.outcome === "located" ? 200 : rule.status ?? 200;
  return !row.error && !row.reason && (!row.status || row.status === expected)
    && Boolean(row.result && (rule.replayed ?? rule.result).safeParse(row.result).success);
});
export type Ticket = z.infer<typeof Ticket>;
export const TicketPage = page(Ticket);

function validPath(path: string) {
  const parts = path.split("?")[0].split("/");
  return parts.length >= 2 && parts[0] === "" && !path.includes("#") && parts.slice(1).every(part => {
    try {
      return ID.safeParse(decodeURIComponent(part)).success;
    } catch {
      return false;
    }
  });
}
function encoded(value: unknown, max: number) {
  const text = JSON.stringify(value);
  if (new TextEncoder().encode(text).length > max * 1024) throw new WorkError("rejected", "too_large");
  return text;
}

type ClientOptions = { jwt: string; window: string; sender?: typeof fetch; access?: boolean; signal?: AbortSignal };
export class WorkClient {
  private readonly auth: ClientOptions;
  #interrupted = new Map<string,{ command:Command; issue?:string }>();
  constructor(options: ClientOptions) {
    this.auth = options;
    options.signal?.addEventListener("abort",() => this.#interrupted.clear(),{once:true});
  }

  canReissue(ref:TicketRef) {
    const held = this.#interrupted.get(ref.intent_id);
    return !this.auth.signal?.aborted && !ref.op_ref && held?.command.kind === ref.kind && Boolean(held.issue);
  }

  conflicts(ref:TicketRef, command:Command) {
    if (ref.kind !== command.kind) return false;
    const held = this.#interrupted.get(ref.intent_id)?.command;
    if (!held) return Boolean(ref.op_ref);
    const target = Object.entries(held.target);
    if (held.kind === "item.create") {
      if (command.input.create_id) return command.input.create_id === held.input.create_id;
      return JSON.stringify(command.input.draft) === JSON.stringify(held.input.draft);
    }
    if (!target.length) return JSON.stringify(held.input) === JSON.stringify(command.input);
    return target.length === Object.keys(command.target).length &&
      target.every(([key,value]) => command.target[key] === value);
  }

  async reissue(ref:TicketRef) {
    const held = this.#interrupted.get(ref.intent_id);
    if (!held || !this.canReissue(ref)) throw new WorkError("unavailable");
    const response = await this.exchange("/operations",{method:"POST",body:held.issue});
    const body = await readJSON(response);
    const ticket = response.status === 201 ? parseBody(issued,body) : parseBody(Ticket,body);
    if (ticket.intent_id !== ref.intent_id || ticket.kind !== ref.kind
      || (ref.kind === "item.create" && !ticket.create_id) || this.auth.signal?.aborted) throw new WorkError("uncertain");
    delete held.issue;
    return {intent_id:ticket.intent_id,op_ref:ticket.op_ref,kind:ticket.kind,
      admit_until:ticket.admit_until,retain_until:ticket.retain_until,...(ticket.create_id ? {create_id:ticket.create_id} : {})};
  }

  private async exchange(path: string, opts: RequestInit = {}) {
    const { jwt, sender = fetch, access, signal } = this.auth;
    if (!jwt) throw new WorkError("signed_out");
    if (!validPath(path) || (access && !/^\/(?:terms|operations)(?:$|[/?])/.test(path))
      || (!access && path.startsWith("/access/"))) throw new WorkError("unavailable");
    const headers = new Headers(opts.headers);
    headers.set("Authorization", "Bearer " + jwt);
    if (!headers.has("Accept")) headers.set("Accept", "application/json");
    if (opts.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const signals = [signal, opts.signal, AbortSignal.timeout(20000)].filter((s): s is AbortSignal => Boolean(s));
    const active = AbortSignal.any(signals);
    try {
      active.throwIfAborted();
      const response = await sender(entry + (access ? "/access" : "") + path, {
        method: "GET", ...opts, headers, cache: "no-store", credentials: "omit",
        referrerPolicy: "no-referrer", redirect: "error", signal: active,
      });
      active.throwIfAborted();
      return response;
    } catch (error) {
      throw asFailure(error);
    }
  }

  async read<S extends z.ZodType>(path: string, schema: S, signal?: AbortSignal): Promise<z.output<S>> {
    const response = await this.exchange(path, { signal });
    const body = await readJSON(response);
    if (response.status !== 200 || signal?.aborted || this.auth.signal?.aborted) throw new WorkError("retryable");
    const checked = parseBody(schema, body);
    const ids: Record<string,string> = {
      items: "item_id", offers: "offer_id", blockers: "blocker_id", reviews: "review_id", rounds: "round_id",
      deliveries: "delivery_id", operations: "op_ref", files: "file_id", notices: "notice_id",
      plans: "plan_id", flows: "flow_id", inclusions: "inclusion_id",
    };
    const parts = path.split("?")[0].split("/");
    for (let i = 1; i + 1 < parts.length; i += 2) {
      const name = ids[parts[i]];
      if (!name) continue;
      const actual = body[name] ?? (name === "delivery_id" && record(body.base) ? body.base.delivery_id : undefined);
      if (actual !== undefined && actual !== decodeURIComponent(parts[i + 1])) {
        throw new WorkError("retryable", "wrong_target");
      }
    }
    return checked;
  }

  async binary(path: string, signal?: AbortSignal) {
    const session = /^\/sessions\/[^/?]+\/turns\/[^/?]+\/files\/[^/?]+$/.test(path);
    const chunk = /^\/items\/[^/?]+\/deliveries\/[^/?]+\/files\/[^/?]+\/chunks\/\d+$/.test(path);
    if (!session && !chunk) throw new WorkError("unavailable");
    const limit = session ? 30000000 : 1048576;
    const response = await this.exchange(path, { headers: { Accept: "application/octet-stream" }, signal });
    if (response.status !== 200) await readJSON(response);
    const declared = response.headers.get("content-length");
    if (response.status !== 200 || response.redirected || !response.body
      || response.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/octet-stream"
      || (declared !== null && (!/^\d+$/.test(declared) || Number(declared) > limit))) {
      await response.body?.cancel().catch(() => {});
      throw new WorkError("retryable","invalid_response");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const {value,done} = await reader.read();
        if (signal?.aborted || this.auth.signal?.aborted) throw new WorkError("retryable");
        if (done) break;
        length += value.byteLength;
        if (length > limit) throw new WorkError("retryable","too_large");
        chunks.push(value);
      }
      if ((!length && chunk) || (declared !== null && Number(declared) !== length)) throw new WorkError("retryable","invalid_response");
      const bytes = new Uint8Array(length);
      let offset = 0;
      for (const piece of chunks) { bytes.set(piece,offset); offset += piece.length; }
      return bytes;
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw asFailure(error);
    } finally {
      reader.releaseLock();
    }
  }

  async send(command: Command, remember?: (ref: TicketRef) => void) {
    if (Boolean(this.auth.access) !== (command.kind === "access.end") || !this.auth.window) throw new WorkError("unavailable");
    const { method, path } = routeOf(command);
    const { kind, condition, target } = command;
    const input = JSON.parse(encoded(command.input,240)) as Record<string,unknown>;
    const bound = { kind, condition, target: { ...target }, input };
    let ref: TicketRef = { intent_id: this.auth.window + "." + crypto.randomUUID(), kind };
    const issue = encoded({ ...bound, intent_id: ref.intent_id, schema: 1 },256);
    const bytes = command.bytes?.slice();
    if (bytes && (kind !== "file.chunk" || !bytes.length || bytes.length > 1048576)) throw new WorkError("rejected","too_large");
    remember?.(ref);
    try {
      const issueResponse = await this.exchange("/operations", { method: "POST", body: issue });
      const issuedBody = await readJSON(issueResponse);
      if (issueResponse.status === 200) {
        const previous = parseBody(Ticket, issuedBody);
        if (previous.kind === kind && previous.intent_id === ref.intent_id) ref = { ...ref, op_ref: previous.op_ref };
        throw new WorkError("uncertain");
      }
      if (issueResponse.status !== 201) throw new WorkError("uncertain");
      const ticket = parseBody(issued, issuedBody);
      if (ticket.intent_id !== ref.intent_id || ticket.kind !== kind || (kind === "item.create" && !ticket.create_id)
        || (input.create_id && input.create_id !== ticket.create_id)) throw new WorkError("uncertain");
      ref = { ...ref, op_ref: ticket.op_ref, admit_until: ticket.admit_until, retain_until: ticket.retain_until,
        ...(ticket.create_id ? { create_id: ticket.create_id } : {}) };
      remember?.(ref);
      if (kind === "item.create") input.create_id = ticket.create_id;
      const headers = new Headers({ "X-Collaboration-Schema": "1", "Idempotency-Key": ticket.key });
      if (condition) headers.set("If-Match", '"' + condition + '"');
      if (bytes) headers.set("Content-Type", "application/octet-stream");
      const response = await this.exchange(path, { method, headers, body: bytes ?? encoded(input, 240) });
      const body = await readJSON(response);
      if (this.auth.signal?.aborted) throw new WorkError("uncertain");
      return checkReceipt(response.status,body,bound,ticket.op_ref);
    } catch (error) {
      const failure = asFailure(error);
      if (failure.state === "signed_out" || failure.state === "unavailable" || failure.state === "rejected") throw failure;
      if (!this.auth.signal?.aborted) {
        this.#interrupted.set(ref.intent_id,{ command:bound, ...(!ref.op_ref ? {issue} : {}) });
      }
      throw new WorkError("uncertain", failure.reason, failure.retryAfter, ref);
    }
  }

  async check(ref: TicketRef, settle = false, signal?: AbortSignal): Promise<Ticket> {
    if (Boolean(this.auth.access) !== (ref.kind === "access.end")) throw new WorkError("unavailable");
    let current: Ticket | undefined;
    if (!ref.op_ref) {
      if (settle) throw new WorkError("unavailable");
      const page = await this.read("/operations?" + new URLSearchParams({ recent: "1", intent_id: ref.intent_id }),TicketPage,signal);
      if (page.items.length === 1 && !page.next_cursor) current = page.items[0];
    } else {
      const path = "/operations/" + encodeURIComponent(ref.op_ref);
      const response = await this.exchange(path + (settle ? "/settle" : ""), settle ? { method: "POST", body: "{}", signal } : { signal });
      const body = await readJSON(response);
      if (response.status !== 200) throw new WorkError("uncertain");
      current = parseBody(Ticket,body);
    }
    if (!current || current.kind !== ref.kind || current.intent_id !== ref.intent_id
      || (ref.op_ref && current.op_ref !== ref.op_ref) || (ref.create_id && current.create_id && current.create_id !== ref.create_id)
      || this.auth.signal?.aborted || signal?.aborted) {
      throw new WorkError("uncertain");
    }
    const held = this.#interrupted.get(ref.intent_id);
    if (held) {
      if (current.condition && current.condition !== held.command.condition) throw new WorkError("uncertain");
      if (current.state === "committed") checkReceipt(200,{
        kind:current.kind,schema:1,op_ref:current.op_ref,state:"committed",replayed:true,result:current.result,
      },held.command,current.op_ref);
      if (current.state !== "open") this.#interrupted.delete(ref.intent_id);
      else delete held.issue;
    }
    return current;
  }
}
