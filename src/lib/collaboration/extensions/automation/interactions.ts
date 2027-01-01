import { z } from "zod";
import { Input, isoBefore, Natural, Positive, text, Timestamp, Token, Uuid } from "./shared";

const details = {
  id: Uuid, run_id: Uuid, agent_id: Uuid, attempt_id: Uuid, tool: Token, policy_version: Positive,
  args_binding: z.string().regex(/^[0-9a-f]{64}$/i), deadline: Timestamp, status: z.literal("pending"), node_id: Uuid.optional(),
};
export const Interaction = z.discriminatedUnion("kind", [
  z.strictObject({
    ...details, kind: z.literal("question"), environment: z.literal("sandbox"), prompt: text(8192),
  }),
  z.strictObject({
    ...details, kind: z.literal("approval"), environment: z.enum(["sandbox", "external", "owner_credentials"]),
    credential_owner: Uuid.optional(), arguments: Input, target_agent_id: Uuid.optional(), prompt: z.string().optional(),
  }),
]).refine(row => row.kind !== "approval" || (row.environment === "owner_credentials") === Boolean(row.credential_owner));
export type Interaction = z.infer<typeof Interaction>;
export const Pending = z.strictObject({ items: z.array(Interaction) });
const requestKind = z.enum(["approval", "question"]);
const next = z.string().min(1).max(4096).nullable();
export const PendingRequests = z.strictObject({
  items: z.array(z.strictObject({
    id: Uuid, kind: requestKind, deadline: Timestamp, status: z.literal("pending"),
  })).max(100),
  next,
}).refine(page => new Set(page.items.map(row => row.id)).size === page.items.length);
export const DecisionReceipt = z.strictObject({
  request_ref: Uuid,
  kind: requestKind,
  decision: z.enum(["approve", "deny", "responded", "expired", "canceled"]),
  decided_at: Timestamp,
  ack_state: z.enum(["pending", "delivered", "unknown"]),
  execution_state: z.enum(["unknown", "not_applicable", "started"]),
  checked_at: Timestamp,
  allowed: z.tuple([z.literal("lookup")]),
}).refine(row => !(row.kind === "question" && row.decision === "approve")
  && !(row.kind === "approval" && row.decision === "responded")
  && (row.decision !== "deny" || row.execution_state === "not_applicable")
  && (row.execution_state !== "started" || row.decision === "approve"));
export type DecisionReceipt = z.infer<typeof DecisionReceipt>;
export const PersonalReceipts = z.strictObject({ items: z.array(DecisionReceipt).max(100), next })
  .refine(page => new Set(page.items.map(row => row.request_ref)).size === page.items.length);
export const InteractionHistory = z.strictObject({ items: z.array(z.strictObject({
  id: Uuid, kind: z.enum(["question", "approval"]), deadline: Timestamp,
  status: z.enum(["pending", "answered", "expired", "canceled", "aborted", "ineffective", "delivered", "execution_unknown", "started"]),
})) });
export type Decision = "approve" | "deny" | "answer";
export function answerBody(request: Interaction, decision: Decision, answer: string) {
  const row = Interaction.parse(request);
  if (!isoBefore(row.deadline) || (decision !== "deny" && decision !== (row.kind === "approval" ? "approve" : "answer"))) {
    throw new Error("request_closed");
  }
  const binding = { decision, args_binding: row.args_binding, policy_version: row.policy_version };
  if (decision !== "answer") return binding;
  if (new TextEncoder().encode(answer).length > 8192) throw new Error("answer_too_long");
  return { ...binding, answer: text(8192).parse(answer) };
}

const Rule = z.strictObject({
  question: z.boolean(), bound_mcp: z.enum(["fixed", "deny", "ask"]),
  sandbox_tool: z.enum(["fixed", "deny", "ask", "auto"]), sandbox_approver: z.enum(["owner", "executor"]),
});
export type Rule = z.infer<typeof Rule>;
export const audiences = ["owner", "invited", "public"] as const;
export const InteractionPolicy = z.strictObject({
  enabled: z.boolean(), version: Natural, supported: z.array(Token), owner: Rule, invited: Rule, public: Rule,
});
export type InteractionPolicy = z.infer<typeof InteractionPolicy>;
export function capabilities(policy: InteractionPolicy) {
  const has = (key: string) => policy.supported.includes(key);
  return {
    question: has("question"), mcp: has("bound_mcp"), sandbox: has("sandbox_tool"),
    auto: has("sandbox_tool"),
  };
}

export function policyBody(raw: InteractionPolicy) {
  const policy = InteractionPolicy.parse(raw);
  const support = capabilities(policy);
  function validated(rule: Rule, self = false): Rule {
    const safe: Rule = {
      question: support.question && rule.question, bound_mcp: support.mcp ? rule.bound_mcp : "fixed",
      sandbox_tool: support.sandbox && ((self && support.auto) || rule.sandbox_tool !== "auto") ? rule.sandbox_tool : "fixed",
      sandbox_approver: support.sandbox ? rule.sandbox_approver : "owner",
    };
    if (policy.enabled && Object.keys(safe).some(key => safe[key as keyof Rule] !== rule[key as keyof Rule])) {
      throw new Error("unsupported_policy");
    }
    return safe;
  }
  const result = {
    version: policy.version, enabled: policy.enabled, owner: validated(policy.owner, true),
    invited: validated(policy.invited), public: validated(policy.public),
  };
  if (policy.enabled && !audiences.some(key => {
    const r = result[key];
    return r.question || r.bound_mcp !== "fixed" || r.sandbox_tool !== "fixed";
  })) throw new Error("empty_policy");
  return result;
}
