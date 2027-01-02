import { z } from "zod";
import type { CommandRule } from "@/lib/collaboration/client";
import { ID, Positive, Revision, Stamp } from "@/lib/collaboration/contract";
import { automationCommands } from "@/lib/collaboration/extensions/automation/index";

export { validEvidence } from "./evidence";

const item = "/items/{item_id}";
const parts = item + "/parts";
const assembly = "/assemblies/{draft_id}";
const comments = item + "/deliveries/{delivery_id}/comments";
const files = item + "/files";
const updated = { item_id: ID, revision: Revision };
const slot = z.strictObject({ ...updated, part_id: ID, generation: Positive });
const purpose = z.strictObject({ ...updated, purpose_ref: ID });
const draft = z.strictObject({
  draft_id: ID, version: Positive, content_rev: Positive, state: z.enum(["editing", "collecting", "ready"]),
});
const comment = { comment_id: ID, version: Positive };
const file = { item_id: ID, file_id: ID, version: Positive };
const advanced: NonNullable<CommandRule["validate"]> = (result, command) =>
  result.version === Number(command.condition?.slice(1)) + 1;
const inclusion = (verb: string, state: string): CommandRule => ({
  path: "/inclusions/{inclusion_id}/" + verb, condition: "K",
  result: z.strictObject({ inclusion_id: ID, version: Positive, state: z.literal(state) }),
  validate: advanced,
});

export const extensionCommands: Record<string, CommandRule> = {
  ...automationCommands,
  "part.create": { path: parts, condition: "J", status: 201, result: slot },
  "part.child": {
    path: parts + "/{part_id}/children", condition: "J", status: 201,
    result: slot.extend({ child_id: ID }),
    validate: (result, command) => result.generation === command.input.generation && result.child_id !== result.item_id,
  },
  "part.detach": {
    path: parts + "/{part_id}/detach", condition: "J", result: slot,
    validate: (result, command) => result.generation === Number(command.input.generation) + 1,
  },
  "part.purpose": { path: item + "/standalone-purpose", condition: "J", result: purpose },
  "part.confirm": {
    path: item + "/confirm-standalone", condition: "J", result: purpose,
    validate: (result, command) => result.purpose_ref === command.input.purpose_ref,
  },
  "assembly.create": {
    path: item + "/assemblies", condition: "J", status: 201,
    result: draft.extend({ state: z.literal("editing") }),
  },
  "assembly.edit": { path: assembly, method: "PATCH", condition: "A", result: draft },
  "assembly.request": {
    path: assembly + "/request-consent", condition: "A", result: draft,
    validate: (result, command) => result.content_rev === command.input.content_rev,
  },
  "assembly.abandon": {
    path: assembly + "/abandon", condition: "A", result: draft.extend({ state: z.literal("abandoned") }),
    validate: (result, command) => result.content_rev === command.input.content_rev,
  },
  "inclusion.agree": inclusion("agree", "agreed"),
  "inclusion.decline": inclusion("decline", "declined"),
  "inclusion.revoke": inclusion("revoke", "revoked"),
  "comment.create": {
    path: comments, condition: "C", status: 201, result: z.strictObject({ ...comment, resolved: z.literal(false) }),
    validate: advanced,
  },
  "comment.resolve": {
    path: comments + "/{comment_id}/resolve", condition: "C",
    result: z.strictObject({ ...comment, resolved: z.literal(true) }),
    validate: advanced,
  },
  "file.reserve": {
    path: files, condition: "J", status: 201,
    result: z.strictObject({
      ...file, upload_generation: Positive, chunk_count: Positive.max(10), upload_until: Stamp,
      expires_at: Stamp, status: z.literal("reserved"),
    }),
    validate: (result, command) => result.chunk_count === Math.ceil(Number(command.input.size) / 1048576)
      && Date.parse(String(result.expires_at)) === Date.parse(String(command.input.expires_at)),
  },
  "file.chunk": {
    path: files + "/{file_id}/chunks/{index}", method: "PUT", condition: "C",
    result: z.strictObject({
      item_id: ID, file_id: ID, index: z.string().regex(/^[0-9]$/), upload_generation: Positive, status: z.literal("stored"),
    }),
    validate: (result, command) => result.upload_generation === command.input.upload_generation
      && command.condition === "C" + result.upload_generation,
  },
  "file.complete": {
    path: files + "/{file_id}/complete", condition: "U",
    result: z.strictObject({ ...file, status: z.enum(["scanning", "rejected"]) }), validate: advanced,
  },
  "file.cancel": {
    path: files + "/{file_id}/cancel", condition: "U", result: z.strictObject({ ...file, status: z.literal("canceled") }), validate: advanced,
  },
};
