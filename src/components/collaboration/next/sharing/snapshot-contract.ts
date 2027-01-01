import { z } from "zod";
import { ID, Positive, Stamp, Text } from "@/lib/collaboration/contract";
import { InvitationCode, sharedText } from "@/lib/collaboration/extensions/automation/sessions";
import { normalizedText } from "./coordinates";
import { listSchema, personSchema, revision } from "./shared";

const T = revision("T"), Y = revision("Y");
const base = { source_ref: ID, source_version: Positive, expires_at: Stamp };
const origin = { ...base, allowed_field: z.literal("message") };
const plain = Text.refine(sharedText).refine(text => text === normalizedText(text));
const excerpt = plain.refine(text => new TextEncoder().encode(text).byteLength <= 16384);
const candidate = z.strictObject({ ...origin, T, statement_ref: ID });
const declaration = z.strictObject({
  ...base, T, declaration_ref: ID, allowed: z.array(z.literal("snapshot.undeclare")).max(1),
});
const source = z.strictObject({ ...origin, text: plain });
export const candidates = listSchema(candidate, row => row.source_ref);
export const declarations = listSchema(declaration, row => row.declaration_ref);
export const sources = listSchema(source, row => row.source_ref);
export type Candidate = z.infer<typeof candidate>;
export type Source = z.infer<typeof source>;
export const issuedCode = z.strictObject({ invitation_id: ID, invitation_code: InvitationCode });
const request = { Y, expires_at: Stamp, state: z.enum(["issued", "pending", "closed", "created", "expired"]) };
const invitation = z.strictObject({
  ...request, invitation_id: ID, application_ref: ID.nullable(), applicant: personSchema.nullable(),
  allowed: z.array(z.enum(["snapshot.close", "snapshot.preview"])).max(2),
}).refine(row => (!row.applicant || row.application_ref !== null)
  && (row.state !== "pending" || row.application_ref !== null)
  && (!row.allowed.includes("snapshot.preview") || (row.state === "pending" && row.applicant !== null))
  && new Set(row.allowed).size === row.allowed.length);
export type Invitation = z.infer<typeof invitation>;
export const invitations = listSchema(invitation, row => row.invitation_id)
  .refine(({ items }) => {
    const refs = items.flatMap(item => item.application_ref ? [item.application_ref] : []);
    return new Set(refs).size === refs.length;
  });
export const applications = listSchema(z.strictObject({
  ...request, application_ref: ID, applicant: personSchema.nullable(), allowed: z.array(z.literal("snapshot.withdraw")).max(1),
}), row => row.application_ref);
export const snapshotPreview = z.strictObject({
  preview_ref: ID, expires_at: Stamp, display: z.strictObject({
    text: excerpt, recipient: personSchema, expires_at: Stamp, allowed: z.tuple([z.literal("snapshot.create")]),
  }),
});
export type SnapshotPreview = z.infer<typeof snapshotPreview>;
const row = z.strictObject({
  snapshot_id: ID, Y, expires_at: Stamp, allowed: z.array(z.enum(["snapshot.revoke", "snapshot.dismiss"])).max(1),
});
export type SnapshotRow = z.infer<typeof row>;
export const snapshots = listSchema(row, item => item.snapshot_id);
export const snapshot = row.extend({ text: excerpt });
