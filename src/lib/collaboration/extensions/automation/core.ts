import { z } from "zod";
import { SharedAgent } from "@/lib/collaboration/contract";
import { parseBody, readJSON, requestJSON, WorkError } from "@/lib/collaboration/wire";
import { validSessionFiles } from "./sessions";
import { isoBefore, Natural, Positive, Timestamp, Token, Uuid } from "./shared";
import {
  answerBody, DecisionReceipt, Interaction, InteractionHistory, InteractionPolicy, Pending, PendingRequests,
  PersonalReceipts, policyBody, type Decision,
} from "./interactions";

const listed = z.object({ id: Uuid, name: Token });
const list = z.object({ items: z.array(listed), total: Natural });
const workflow = listed.extend({ status: z.literal("active"), version_id: Uuid, version: Positive });
const receipt = z.strictObject({ id: Uuid, status: z.literal("answered") });
const uploadReceipt = z.strictObject({
  url: z.url().regex(/^https?:\/\/[^/?#@\\\s]+\/api\/v1\/attachments\/[a-f0-9]{64}$/),
  kind: z.enum(["file", "image"]), media_type: Token, filename: Token, size: Positive,
  sha256: z.string().regex(/^[a-f0-9]{64}$/), expires_at: Timestamp,
});
const segment = (value: string) => encodeURIComponent(Uuid.parse(value));
const pageQuery = (cursor?: string) => "?limit=20" + (cursor ? "&cursor=" + encodeURIComponent(cursor) : "");
const policyPath = (id: string) => "/creator/agents/" + segment(id) + "/interaction-policy";
export type NamedAgent = z.infer<typeof listed>;
export type Workflow = z.infer<typeof workflow>;
export type AgentScope = "owned" | "public" | "shared";

export function privateCore(jwt: string) {
  const get = <S extends z.ZodType>(path: string, schema: S, signal?: AbortSignal) =>
    requestJSON(jwt, "/api/v1" + path, schema, { signal, status: 200 });
  return {
    upload: async (file: File, signal: AbortSignal) => {
      if (!jwt) throw new WorkError("signed_out");
      if (!validSessionFiles([file])) throw new WorkError("rejected");
      const active = AbortSignal.any([signal, AbortSignal.timeout(120000)]);
      active.throwIfAborted();
      const response = await fetch("/api/v1/attachments?filename=" + encodeURIComponent(file.name), {
        method: "POST", credentials: "omit", cache: "no-store", redirect: "error", referrerPolicy: "no-referrer",
        headers: { Authorization: "Bearer " + jwt, Accept: "application/json", "Content-Type": "application/octet-stream" },
        body: file, signal: active,
      });
      const result = parseBody(uploadReceipt, await readJSON(response));
      active.throwIfAborted();
      if (response.status !== 201 || result.size !== file.size || !isoBefore(result.expires_at)) {
        throw new WorkError("retryable", "invalid_response");
      }
      return result.url;
    },
    pending: (signal?: AbortSignal) => get("/interactions", Pending, signal),
    pendingPage: (cursor?: string, signal?: AbortSignal) =>
      get("/interactions/pending-page" + pageQuery(cursor), PendingRequests, signal),
    personalReceipts: (cursor?: string, signal?: AbortSignal) =>
      get("/interactions/receipts" + pageQuery(cursor), PersonalReceipts, signal),
    decisionReceipt: async (id: string, signal?: AbortSignal) => {
      try {
        return await get("/interactions/" + segment(id) + "/receipt", DecisionReceipt.refine(row => row.request_ref === id), signal);
      } catch (error) {
        if (error instanceof WorkError && error.status === 410) return null;
        throw error;
      }
    },
    request: async (id: string, signal?: AbortSignal) =>
      get("/interactions/" + segment(id), Interaction.refine(row => row.id === id), signal),
    history: (id: string, signal?: AbortSignal) => get("/runs/" + segment(id) + "/interactions", InteractionHistory, signal),
    answer: async (request: Interaction, decision: Decision, answer: string, signal?: AbortSignal) =>
      requestJSON(jwt, "/api/v1/interactions/" + segment(request.id) + "/answer", receipt.refine(row => row.id === request.id), {
        method: "POST", body: answerBody(request, decision, answer), status: 200, signal,
      }),
    policy: (id: string, signal?: AbortSignal) => get(policyPath(id), InteractionPolicy, signal),
    savePolicy: async (id: string, policy: InteractionPolicy, signal?: AbortSignal) => {
      const body = policyBody(policy);
      return requestJSON(jwt, "/api/v1" + policyPath(id), InteractionPolicy.refine(row =>
        row.version === policy.version + 1 && row.enabled === body.enabled &&
        (["owner", "invited", "public"] as const).every(role => Object.entries(body[role])
          .every(([key, value]) => row[role][key as keyof typeof row.owner] === value))),
      { method: "PUT", body, status: 200, signal });
    },
    agents: async (scope: AgentScope, page: number, signal?: AbortSignal) => {
      if (scope === "shared") {
        const data = await get("/collaboration/shared-agents", z.strictObject({ items: z.array(SharedAgent) }), signal);
        const items = data.items.filter(agent => agent.can_run).map(agent => listed.parse(agent));
        return { items, total: items.length };
      }
      const offset = (Positive.parse(page) - 1) * 50;
      const path = scope === "owned" ? "/creator/agents?limit=50&offset=" + offset + "&sort_by=name"
        : "/agents?callable_only=true&size=50&page=" + page;
      return get(path, list, signal);
    },
    workflows: (page: number, signal?: AbortSignal) =>
      get("/workflows?status=active&size=50&page=" + Positive.parse(page) + "&sort=updated_desc", list, signal),
    workflow: (id: string, signal?: AbortSignal) =>
      get("/workflows/" + segment(id), workflow.refine(row => row.id === id), signal),
  };
}
export type PrivateCore = ReturnType<typeof privateCore>;
