import { z } from "zod";
import { PLAYGROUND_ATTACHMENT_LIMIT } from "@/lib/playground-input.mjs";
import type { Command, CommandRule } from "@/lib/collaboration/client";
import { clean, isoBefore, page, text, Timestamp, Token, Uuid } from "./shared";

const revision = z.string().regex(/^S[1-9]\d*$/);
const version = z.string().regex(/^Q[1-9]\d*$/);
const guest = z.enum(["observer", "proposer"]);
const sessionRow = z.strictObject({
  session_id: Uuid, agent_id: Uuid, title: text(120).refine(sharedText), state: z.enum(["active", "archived"]), revision,
  role: z.enum(["owner", ...guest.options]), shareable: z.boolean(), waiting: z.boolean(), updated_at: Timestamp,
});
export const Sessions = page(sessionRow);
const member = { member_id: Uuid, role: guest };
const applied = z.strictObject({
  ...member, status: z.literal("applied"), version: z.literal("G2"), applicant_ref: Token, check_code: z.string().regex(/^\d{6}$/), expires_at: Timestamp,
});
const Member = z.discriminatedUnion("status", [
  applied,
  z.strictObject({
    ...member, status: z.literal("invited"), version: z.literal("G1"),
    applicant_ref: z.null(), check_code: z.null(), expires_at: Timestamp,
  }),
  z.strictObject({
    ...member, status: z.literal("active"), version: z.literal("G3"),
    applicant_ref: Token, check_code: z.null(), expires_at: z.null(),
  }),
]);
export const Invitations = page(applied);
export type Member = z.infer<typeof Member>;

export const InvitationCode = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export function sharedText(value: string) {
  if (/[\p{Bidi_Control}\ud800-\udfff]/u.test(value) || /\p{Cc}/u.test(value.replace(/[\n\t]/g, ""))) return false;
  let decoded = value;
  for (let round = 0; round <= 4; round++) {
    const flat = decoded.replace(/[\s\p{Cf}]/gu, "").replace(/\\/g, "/");
    if (/[0-9a-f]{64}|olatt_|\/attachments\/|\/api\/v1\/attachments|\/api\/v1\/files\//i.test(flat)) return false;
    if (!/%[0-9A-Fa-f]{2}/.test(flat)) return true;
    decoded = flat.replace(/(?:%[0-9A-Fa-f]{2})+/g, encoded => {
      try {
        return decodeURIComponent(encoded);
      } catch {
        return encoded.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      }
    });
  }
  return false;
}
export function validSessionFiles(files: readonly File[]) {
  return files.length <= PLAYGROUND_ATTACHMENT_LIMIT && files.every(file =>
    file.size > 0 && file.size <= 30_000_000 && file.name.trim() && !/[/\\\p{Cc}]/u.test(file.name) && sharedText(file.name));
}

const publicText = z.string().refine(sharedText);
const Proposal = z.strictObject({
  proposal_id: Uuid, member_id: Uuid, version, text: text(4000).refine(sharedText), expires_at: Timestamp,
});
export type Proposal = z.infer<typeof Proposal>;
const fileId = z.guid().refine(value => value === value.toLowerCase() && value !== "00000000-0000-0000-0000-000000000000");
const Turn = z.strictObject({
  turn_id: Uuid, status: z.enum(["pending", "queued", "running", "success", "failed", "canceled", "timeout", "timed_out", "cancel_requested"]),
  created_at: Timestamp, finished_at: Timestamp.nullable(), input: publicText.nullable(), output: publicText.nullable(),
  activity: z.array(z.union([
    z.strictObject({ kind: z.literal("message"), text: publicText }),
    z.strictObject({ kind: z.enum(["progress", "tool", "delegated", "delegation_finished", "waiting", "processed"]), text: z.null() }),
  ])),
  files: z.array(z.strictObject({ file_id: fileId, kind: z.enum(["attachment", "artifact"]), name: Token.refine(sharedText) })),
}).refine(turn => sharedText(turn.activity.map(e => e.text ?? "").join("")));
export type Turn = z.infer<typeof Turn>;
export const Turns = page(Turn);
export const SessionEvents = z.strictObject({
  items: z.array(z.strictObject({ session_id: Uuid, kind: Token, at: Timestamp })), cursor: z.string(), gap: z.boolean(),
});
export const Session = sessionRow.extend({
  member_id: Uuid.nullable(), members: z.array(Member), proposals: z.array(Proposal), turns: z.array(Turn).max(20),
}).refine(s => {
  if (s.role === "owner") return s.member_id === null && s.proposals.every(p =>
    s.members.some(m => m.member_id === p.member_id && m.role === "proposer" && m.status === "active"));
  return s.member_id !== null && !s.members.length && s.proposals.every(p => s.role === "proposer" && p.member_id === s.member_id);
});
export type Session = z.infer<typeof Session>;

export function proposalCommand(session: Session, original: Proposal, next: string): Command {
  const row = session.proposals.find(p => p.proposal_id === original.proposal_id);
  const valid = row && row.text === original.text && row.version === original.version && row.member_id === original.member_id
    && session.members.some(m => m.role === "proposer" && m.status === "active" && m.member_id === row.member_id);
  if (!valid || session.role !== "owner" || session.state !== "active" || !isoBefore(row.expires_at)
    || !clean(next, 4000) || !sharedText(next)) throw new Error("proposal_unavailable");
  const target = { session_id: session.session_id };
  if (row.text === next) return {
    kind: "session.adopt", target: { ...target, proposal_id: row.proposal_id }, condition: row.version,
    input: { text: row.text, member_id: row.member_id },
  };
  return {
    kind: "session.send", target, condition: null,
    input: { text: clean(next, 4000), reference: { proposal_id: row.proposal_id, member_id: row.member_id, version: row.version } },
  };
}

const path = "/sessions/{session_id}";
const proposal = path + "/proposals/{proposal_id}";
const membership = path + "/members/{member_id}";
const saved = z.strictObject({ session_id: Uuid, revision });
const invited = z.strictObject({ session_id: Uuid, member_id: Uuid, version: z.literal("G1") });
const created = z.strictObject({ session_id: Uuid, turn_id: Uuid });
const ended = z.strictObject({ outcome: z.literal("ended") });

export const sessionCommands: Record<string, CommandRule> = {
  "session.create": { path: "/sessions", condition: null, status: 201, result: saved },
  "session.rename": { path: path + "/rename", condition: "S", result: saved },
  "session.archive": { path: path + "/archive", condition: "S", result: saved },
  "session.invite": { path: path + "/invitations", condition: "S", status: 201,
    result: invited.extend({ fragment: InvitationCode }), replayed: invited },
  "session.apply": { path: "/session-invitations/apply", condition: null,
    result: z.strictObject({ member_id: Uuid, version: z.literal("G2") }) },
  "session.confirm": { path: membership + "/confirm", condition: "G",
    result: z.strictObject({ session_id: Uuid, member_id: Uuid, version: z.literal("G3") }) },
  "session.remove": { path: membership + "/remove", condition: "G", result: ended },
  "session.leave": { path: "/session-invitations/{member_id}/leave", condition: "G", result: ended },
  "session.propose": { path: path + "/proposals", condition: null, status: 201,
    result: z.strictObject({ session_id: Uuid, proposal_id: Uuid, version }) },
  "session.withdraw": { path: proposal + "/withdraw", condition: "Q", result: ended },
  "session.adopt": { path: proposal + "/adopt", condition: "Q", status: 201, result: created },
  "session.send": { path: path + "/messages", condition: null, status: 201, result: created },
  "session.resend": { path: path + "/turns/{turn_id}/resend", condition: null, status: 201, result: created,
    validate: (r, c) => r.turn_id !== c.target.turn_id },
};
