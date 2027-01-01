import { z } from "zod";
import type { CommandRule } from "@/lib/collaboration/client";
import { page, text, Timestamp, Token, Uuid } from "./shared";

const revision = z.string().regex(/^R[1-9]\d*$/);
const role = z.enum(["manager", "member", "invited"]);
const changed = z.strictObject({ roster_id: Uuid, revision, membership_id: Uuid });
const roster = changed.extend({ name: text(120), role });
export type Roster = z.infer<typeof roster>;
export const Rosters = page(roster);
export const Members = page(z.strictObject({
  membership_id: Uuid, role, display_name: z.string().nullable(), account_ref: Token,
}));
export const Transitions = page(z.strictObject({
  category: z.enum([
    "term", "offer", "agent", "credential", "agent_credential", "grant", "copy", "source", "roster",
    "plan", "period", "connection", "binding", "source_event", "session", "session_member", "flow", "interaction", "inclusion",
  ]),
  reference: Token, status: z.enum(["ended", "valid", "holder_action", "needs_check"]),
  responsible: z.enum([
    "self", "applicant", "item_owner", "agent_owner", "credential_owner", "recipient", "execution_owner",
    "roster_manager", "plan_owner", "connection_owner", "session_owner", "executor",
  ]),
  at: Timestamp,
}));
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
export const Statistics = z.discriminatedUnion("status", [
  z.strictObject({ month, status: z.literal("insufficient"), gap_band: z.null() }),
  z.strictObject({ month, status: z.literal("published"), gap_band: z.enum(["5–9", "10–19", "20–49", "50–99", "100+"]) }),
]);
const path = "/rosters/{roster_id}";
const membership = path + "/members/{membership_id}";
const ended = z.strictObject({ outcome: z.literal("ended"), event_ref: Uuid });
export const RosterEvent = z.strictObject({
  event_ref: Uuid, kind: z.enum(["leave", "remove", "close", "disabled", "expired"]),
  status: z.literal("ended"), at: Timestamp,
});

export const rosterCommands: Record<string, CommandRule> = {
  "roster.create": { path: "/rosters", condition: null, status: 201, result: changed },
  "roster.invite": { path: path + "/invitations", condition: "R", status: 201, result: changed },
  "roster.accept": { path: membership + "/accept", condition: "R", result: changed },
  "roster.transfer": { path: membership + "/transfer", condition: "R", result: changed },
  "roster.leave": { path: membership + "/leave", condition: "R", result: ended },
  "roster.remove": { path: membership + "/remove", condition: "R", result: ended },
  "roster.close": { path: path + "/close", condition: "R", result: ended },
};
