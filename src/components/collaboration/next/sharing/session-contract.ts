import { z } from "zod";
import { ID, Natural, Positive, Stamp, Text } from "@/lib/collaboration/contract";
import { Session, sharedText } from "@/lib/collaboration/extensions/automation/sessions";
import { sameValue } from "@/lib/collaboration/extensions/parts";
import { materialSchema, validMaterials, type Material } from "./bytes";
import { personSchema, readable, revision, unique } from "./shared";

export const nativeEnvironment = "native_readonly_v1";
const closing = new Set(["session.leave", "session.remove", "session.withdraw", "session.archive"]);
const guest = z.enum(["observer", "proposer"]);
const member = personSchema.extend({ member_id: z.uuid(), role: guest });
const members = z.array(member).refine(rows => unique(rows, row => row.member_id) && unique(rows, row => row.account_ref));
const audience = {
  audience_ref: ID, members, owner: personSchema, executor: personSchema, payer: personSchema,
  agent_ref: z.uuid(), cost_cents: Natural, environment: Text,
};
export const isolation = z.strictObject({
  agent_ref: z.uuid(), display_name: Text, items: z.array(z.strictObject({
    isolation_ref: ID, policy_version: Positive, environment: Text, proposal_files: z.boolean(), cost_cents: Natural,
  })).refine(items => unique(items, item => item.isolation_ref))
    .transform(items => items.filter(item => item.environment === nativeEnvironment)),
});
const shared = z.strictObject({
  ...audience, session_id: z.uuid(), protected: z.literal(true), revision: revision("S"),
  state: z.enum(["gathering", "sealed"]), role: z.enum(["owner", ...guest.options]), member_id: z.uuid().nullable(),
  pending_count: Natural, proposal_files: z.boolean(), allowed: z.array(ID).refine(kinds => unique(kinds, kind => kind)),
  resendable_turns: z.array(z.uuid()).refine(turns => unique(turns, id => id)),
});
export type Scope = z.infer<typeof shared>;
const context = z.discriminatedUnion("protected", [shared, z.strictObject({ session_id: z.uuid(), protected: z.literal(false) })]);

export function verifySession(id: string, current: unknown, range: unknown) {
  const session = Session.parse(current);
  const scope = context.parse(range);
  if (session.session_id !== id || scope.session_id !== id || !unique(session.members, row => row.member_id)
    || !unique(session.turns, row => row.turn_id) || !unique(session.proposals, row => row.proposal_id)) throw Error("wrong_session");
  if (!scope.protected) return { session, scope: null };
  const active = session.members.filter(row => row.status === "active");
  const pending = session.members.filter(row => row.status !== "active" && readable(row.expires_at!));
  if (session.agent_id !== scope.agent_ref || session.role !== scope.role || session.member_id !== scope.member_id
    || session.revision !== scope.revision || (scope.state === "sealed" && scope.pending_count > 0)
    || (scope.state === "gathering" && (session.turns.length || session.proposals.length || scope.resendable_turns.length))
    || scope.members.some(row => row.account_ref === scope.owner.account_ref)
    || (session.role === "owner"
      ? pending.length > scope.pending_count || active.length !== scope.members.length || !active.every(row =>
        scope.members.some(person => person.member_id === row.member_id && person.role === row.role))
      : !scope.members.some(person => person.member_id === session.member_id && person.role === session.role)
        || scope.resendable_turns.length)) throw Error("changed_scope");
  if (scope.environment !== nativeEnvironment) return {
    session, scope: { ...scope, proposal_files: false, resendable_turns: [], allowed: scope.allowed.filter(kind => closing.has(kind)) },
  };
  return { session, scope };
}

export const message = Text.refine(value => Array.from(value).length <= 4000 && sharedText(value));
export const sender = z.strictObject({
  preview_ref: ID, expires_at: Stamp, display: z.strictObject({
    ...audience, message, files: z.array(materialSchema).max(3), purpose: z.literal("session_input").nullable(),
  }),
});
export type Preview = z.infer<typeof sender>;
export type SendInput = { message: string; origin_turn: string | null; proposal_ref: string | null };
export const sentTurn = z.strictObject({ session_id: z.uuid(), turn_id: z.uuid() });

export function validPreview(scope: Scope, preview: Preview, text: string, files: Material[]) {
  const { audience_ref, members, owner, executor, payer, agent_ref, cost_cents, environment } = scope;
  return environment === nativeEnvironment && scope.role === "owner" && scope.state === "sealed" && !scope.pending_count && members.length > 0
    && readable(preview.expires_at) && Date.parse(preview.expires_at) <= Date.now() + 300000
    && (!files.length || validMaterials(files))
    && sameValue(preview.display, { message: text, audience_ref, members, owner, executor, payer, agent_ref, cost_cents,
      environment, files, purpose: files.length ? "session_input" : null });
}
