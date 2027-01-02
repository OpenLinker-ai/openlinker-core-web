import { z } from "zod";

import { record, responseObject } from "@/lib/collaboration/wire";

import { idPattern, utcTime } from "./identity";

const id = z.string().regex(idPattern);
const timestamp = z.iso.datetime().refine(value => Number.isFinite(utcTime(value)));
const name = z.string().min(1).max(512).refine(value => value.trim().length > 0);
const atMostFour = z.int().min(1).max(4);
const cost = z.int().min(1).max(1_000_000_000);
const slot = z.string().regex(/^[A-Za-z0-9_-]{1,32}$/);
const target = z.strictObject({ target_ref: id, operator_ref: id, name, cost_cap: cost });
const parent = z.strictObject({ agent_id: id, operator_ref: id, name });
const unique = (values: string[]) => new Set(values).size === values.length;
const candidate = parent.extend({
  max_parallel: atMostFour, targets: z.array(target).min(2).max(32),
}).refine(value => unique([value.agent_id, ...value.targets.map(item => item.target_ref)]));
const options = z.strictObject({
  parents: z.array(candidate).refine(values => unique(values.map(value => value.agent_id))),
  as_of: timestamp,
});

export function validMessage(value: string, max: number) {
  return value.length <= max * 2 && Boolean(value.trim()) && !/[\u0000\ud800-\udfff]/u.test(value)
    && Array.from(value).length <= max;
}

const input = (limit: number) => z.strictObject({ message: z.string().refine(value => validMessage(value, limit)) });
const planSchema = z.strictObject({
  launch_intent: id,
  launch_input: z.strictObject({ agent_id: id, input: input(32000) }),
  join: z.literal("all"), min_parallel: atMostFour, max_parallel: atMostFour,
  start_by: timestamp, finish_by: timestamp, cost_cap: z.int().positive(),
  children: z.array(z.strictObject({ slot, target_ref: id, input: input(4000), cost_cap: cost })).min(2).max(4),
}).refine(value => value.min_parallel <= value.max_parallel && value.max_parallel <= value.children.length
  && unique([value.launch_input.agent_id, ...value.children.map(item => item.target_ref)])
  && unique(value.children.map(item => item.slot)) && value.cost_cap === value.children.reduce((sum, item) => sum + item.cost_cap, 0));
const isolation = z.literal("native_readonly_v1");
export class UnsupportedIsolation extends Error {}

const previewSchema = z.strictObject({
  preview_ref: id, expires_at: timestamp, actor_ref: id, payer_ref: id, plan: planSchema,
  parent, targets: z.array(target).min(2).max(4), return_fields: z.tuple([z.literal("summary")]),
  isolation,
});
const outcome = z.strictObject({
  slot,
  state: z.enum(["reserved", "admitted", "starting", "running", "unknown", "stop_requested", "succeeded", "failed", "denied", "canceled"]),
  run_id: id.optional(), started_at: timestamp.optional(), finished_at: timestamp.optional(),
  error_code: z.enum(["child_failed", "child_denied", "child_canceled", "child_unknown", "child_not_successful"]).optional(),
}).refine(value => !(value.started_at && value.finished_at && utcTime(value.started_at) > utcTime(value.finished_at))
  && !(value.state === "succeeded" && (value.error_code || !value.run_id)));
const batch = z.strictObject({
  batch_ref: id, revision: z.int().positive(), next_seq: z.int().positive(),
  state: z.enum(["reserved", "running", "stopping", "succeeded", "failed", "canceled"]),
  join: z.literal("all"), slots: z.array(outcome).min(2).max(4), pending_stop: z.boolean(),
}).refine(value => unique(value.slots.map(item => item.slot))
  && unique(value.slots.flatMap(item => item.run_id ? [item.run_id] : []))
  && (value.pending_stop || !value.slots.some(item => item.state === "unknown" || item.state === "stop_requested"))
  && (value.state !== "succeeded" || (!value.pending_stop && value.slots.every(item => item.state === "succeeded"))));
const receipt = z.strictObject({
  launch_intent: id, authorization_ref: id.optional(), preview_ref: id,
  state: z.enum(["previewed", "authorized", "consumed", "revoked", "closed", "expired"]),
  expires_at: timestamp, start_by: timestamp, finish_by: timestamp, run_id: id.optional(), batch: batch.optional(),
  pending_stop: z.boolean(), allowed: z.array(z.enum(["lookup", "launch", "revoke"])).max(3).refine(unique),
}).refine(value => {
  if (utcTime(value.start_by) >= utcTime(value.finish_by)) return false;
  if (value.state === "previewed" && (value.authorization_ref || value.run_id)) return false;
  if (value.state === "authorized" && (!value.authorization_ref || value.run_id)) return false;
  if (value.state === "consumed" && (!value.authorization_ref || !value.run_id)) return false;
  if (value.batch && (!value.run_id || value.batch.pending_stop !== value.pending_stop
    || value.batch.slots.some(item => item.run_id === value.run_id))) return false;
  return true;
});
const history = z.strictObject({
  items: z.array(receipt).max(100).refine(values => unique(values.map(value => value.launch_intent))),
});

export type Options = z.infer<typeof options>;
export type Candidate = z.infer<typeof candidate>;
export type Plan = z.infer<typeof planSchema>;
export type Preview = z.infer<typeof previewSchema>;
export type Receipt = z.infer<typeof receipt>;
export type Runtime = ReturnType<typeof runtime>;
export type Current = Pick<Receipt, "launch_intent"> & Partial<Pick<Receipt, "preview_ref" | "authorization_ref" | "run_id">>;

function check(condition: unknown): asserts condition {
  if (!condition) throw Error("invalid_receipt");
}

function matching(value: unknown, expected: Current) {
  const result = receipt.parse(value);
  check(result.launch_intent === expected.launch_intent
    && (!expected.preview_ref || result.preview_ref === expected.preview_ref)
    && (!expected.authorization_ref || result.authorization_ref === expected.authorization_ref)
    && (!expected.run_id || result.run_id === expected.run_id));
  return result;
}

export function matchesPreview(value: Receipt, approved: Preview) {
  return isolation.safeParse(approved.isolation).success
    && value.preview_ref === approved.preview_ref && value.launch_intent === approved.plan.launch_intent
    && utcTime(value.start_by) === utcTime(approved.plan.start_by) && utcTime(value.finish_by) === utcTime(approved.plan.finish_by)
    && utcTime(value.expires_at) <= utcTime(approved.expires_at);
}

export function runtime(jwt: string, actor: string, signal: AbortSignal) {
  const auths = "delegation-authorizations";
  async function request(path: string, status = 200, body?: object) {
    signal.throwIfAborted();
    check(jwt && id.safeParse(actor).success && navigator.onLine !== false);
    const headers = new Headers({ Authorization: "Bearer " + jwt, Accept: "application/json" });
    if (body) {
      headers.set("Content-Type", "application/json");
      headers.set("Idempotency-Key", id.parse(crypto.randomUUID()));
    }
    const stop = AbortSignal.any([signal, AbortSignal.timeout(30000)]);
    const response = await fetch("/api/v1/runtime/" + path, {
      method: body ? "POST" : "GET", body: body ? JSON.stringify(body) : undefined, headers,
      cache: "no-store", redirect: "error", mode: "same-origin", referrerPolicy: "no-referrer", credentials: "omit", signal: stop,
    });
    stop.throwIfAborted();
    if (response.status === 401) window.dispatchEvent(new window.Event("openlinker:logout"));
    check(response.status === status && !response.redirected);
    const result = await responseObject(response);
    stop.throwIfAborted();
    return result;
  }

  return {
    signal,
    async options(agent?: string) {
      const value = options.parse(await request("delegation-options" + (agent ? "?agent_id=" + id.parse(agent) : "")));
      check(!agent || value.parents.every(item => item.agent_id === agent));
      return value;
    },
    async recent() {
      return history.parse(await request(auths)).items;
    },
    async lookup(selected: Current, fromHistory = false) {
      const path = fromHistory && selected.authorization_ref
        ? "/" + id.parse(selected.authorization_ref)
        : "?intent_id=" + id.parse(selected.launch_intent);
      return matching(await request(auths + path), selected);
    },
    async preview(plan: Plan, source: Candidate) {
      const original = planSchema.parse(plan);
      const response = await request("delegation-previews", 201, original);
      if (!record(response) || !isolation.safeParse(response.isolation).success) throw new UnsupportedIsolation();
      const result = previewSchema.parse(response);
      const { parent, targets, expires_at } = result;
      const remaining = utcTime(expires_at) - Date.now();
      check(remaining > 0 && remaining <= 300000 && result.actor_ref === actor && result.payer_ref === actor
        && JSON.stringify(original) === JSON.stringify(result.plan) && parent.agent_id === source.agent_id
        && parent.agent_id === original.launch_input.agent_id && parent.operator_ref === source.operator_ref
        && parent.name === source.name && original.max_parallel <= source.max_parallel
        && targets.length === original.children.length && targets.every((item, index) => {
          const child = original.children[index];
          const offered = source.targets.find(entry => entry.target_ref === child.target_ref);
          return offered && offered.target_ref === item.target_ref && offered.name === item.name
            && offered.operator_ref === item.operator_ref && offered.cost_cap === item.cost_cap && child.cost_cap === item.cost_cap;
        }));
      return result;
    },
    async authorize(value: Preview) {
      const { preview_ref, plan } = value;
      check(isolation.safeParse(value.isolation).success
        && Date.now() < Math.min(utcTime(value.expires_at), utcTime(plan.start_by)));
      const result = matching(await request(auths, 201, { preview_ref, plan }), { launch_intent: plan.launch_intent, preview_ref });
      check(result.state === "authorized" && matchesPreview(result, value));
      return result;
    },
    async launch(value: Receipt, approved: Preview) {
      check(value.state === "authorized" && value.allowed.includes("launch") && value.authorization_ref
        && matchesPreview(value, approved) && Date.now() < Math.min(utcTime(value.expires_at), utcTime(value.start_by)));
      const result = matching(await request("authorized-runs", 202, {
        launch_intent: value.launch_intent, authorization_ref: value.authorization_ref, launch_input: approved.plan.launch_input,
      }), value);
      check(result.state === "consumed");
      return result;
    },
    async revoke(value: Receipt) {
      check(value.authorization_ref && value.allowed.includes("revoke") && ["authorized", "consumed"].includes(value.state));
      const result = matching(await request(auths + "/" + id.parse(value.authorization_ref) + "/revoke", 200, {}), value);
      check(result.state === "revoked" || result.state === "closed");
      return result;
    },
  };
}
