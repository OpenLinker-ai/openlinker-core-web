import { z } from "zod";
import { ID, Natural, Positive, Review, Round } from "@/lib/collaboration/contract";
import { Comments, sameValue, type Comment } from "@/lib/collaboration/extensions/parts";
import type { NextPanelProps } from "../client";
import { normalizedText, segmentParts } from "./coordinates";
import { findRows, listSchema, revision, unique } from "./shared";

const assessment = z.union([Review, Round]);
const identity = z.strictObject({ acting_ref: ID, role: z.enum(["author", "lead"]) });
const identities = z.array(identity).max(2).refine(rows => unique(rows, row => row.acting_ref) && unique(rows, row => row.role));
const span = z.strictObject({ field: z.literal("evidence"), criterion_id: ID, start: Natural, end: Positive });
const annotation = z.strictObject({
  comment_id: ID, criterion_id: ID, C: revision("C"), source_delivery_id: ID, delivery_id: ID,
  source_revision: Positive, target_revision: Positive, anchor_id: ID.nullable(),
  source_selection: span.nullable(), selection: span.nullable(), mapping_revision: Natural,
  disposition: z.enum(["unanchored", "anchored", "original", "moved", "unresolved", "placed", "removed"]),
  acting: z.strictObject({ anchor: identities, place: identities }),
});
const annotations = listSchema(annotation, row => row.comment_id);
type Row = z.infer<typeof annotation>;
type Edition = Review | Round;
export type Location = {
  row: Row; text: string; criterion: string; source: string; target: string; same: boolean;
};
export type Versions = { item: string; delivery: string; source: string };

function evidence(edition: Edition, criterion: string, span: Row["selection"]) {
  const field = edition.findings.find(row => row.criterion_id === criterion);
  if (!field || (span && span.criterion_id !== criterion)) throw Error("unrelated_criterion");
  const text = normalizedText(field.evidence);
  if (span) segmentParts(text, span);
  return text;
}

function resolveRow(before: Edition, after: Edition, comment: Comment | undefined, row: Row): Location {
  const same = before.base.delivery_id === after.base.delivery_id;
  const { disposition, acting, anchor_id, mapping_revision, selection, source_selection } = row;
  if (row.source_delivery_id !== before.base.delivery_id || row.delivery_id !== after.base.delivery_id
    || row.source_revision !== before.base.version || row.target_revision !== after.base.version
    || !comment || row.C !== "C" + comment.version || comment.criterion_id !== row.criterion_id
    || (acting.anchor.length && (!same || comment.resolved || anchor_id || acting.anchor.some(i => i.role !== "author")))
    || (acting.place.length && (same || !anchor_id))
    || (same && (mapping_revision || !["unanchored", "anchored", "unresolved"].includes(disposition)))
    || (disposition === "unanchored" && (!same || anchor_id || source_selection || selection))
    || (disposition !== "unanchored" && !anchor_id)
    || (disposition === "anchored" && (!same || !source_selection || !sameValue(selection, source_selection)))
    || (["original", "moved"].includes(disposition) && (!selection || !source_selection || mapping_revision))
    || (["placed", "removed"].includes(disposition) && !mapping_revision)
    || (disposition === "placed" && !selection)
    || (["removed", "unresolved"].includes(disposition) && selection)) throw Error("invalid_annotation");
  const source = evidence(before, row.criterion_id, source_selection);
  const target = evidence(after, row.criterion_id, selection);
  if (["original", "moved"].includes(disposition)
    && segmentParts(source, source_selection!)[1] !== segmentParts(target, selection!)[1]) throw Error("invalid_location");
  const criterion = before.brief.criteria.find(item => item.id === row.criterion_id)!.text;
  return { row, text: comment.text, criterion, source, target, same };
}

export async function locate(
  client: NextPanelProps["client"], signal: AbortSignal, versions: Versions, path: string, url: string,
) {
  const { item, delivery, source } = versions;
  const compare = delivery !== source;
  const [page, detail] = await Promise.all([
    client.read(url, signal).then(data => annotations.parse(data)),
    client.original(path + "/" + encodeURIComponent(delivery) + (compare ? "?compare_to=" + encodeURIComponent(source) : ""), signal),
  ]);
  const { compare_to, ...primary } = detail;
  const after = assessment.parse(primary);
  const before = compare ? assessment.parse(compare_to) : after;
  if (before.item_id !== item || after.item_id !== item || before.base.delivery_id !== source || after.base.delivery_id !== delivery
    || (compare && before.base.version >= after.base.version) || (!compare && compare_to !== undefined)) throw Error("wrong_edition");
  const ids = new Set(page.items.map(row => row.comment_id));
  const comments = await findRows(path + "/" + encodeURIComponent(source) + "/comments", Comments,
    link => client.original(link, signal), comment => ids.has(comment.comment_id), ids.size);
  const byId = new Map(comments.map(row => [row.comment_id, row]));
  return {
    items: page.items.map(row => resolveRow(before, after, byId.get(row.comment_id), row)),
    next_cursor: page.next_cursor, from: before.base.version, to: after.base.version,
  };
}
