import { z } from "zod";
import { Actions, ID, Positive, Stamp, Text, type Brief } from "@/lib/collaboration/contract";

export const chunkSize = 1024 * 1024;
export const fileLimit = 10 * chunkSize;

export function fitsStorage(sizes: number[]) {
  return sizes.length <= 5 && sizes.every(size => Number.isSafeInteger(size) && size > 0 && size <= fileLimit)
    && sizes.reduce((sum, size) => sum + size, 0) <= 25 * chunkSize;
}

export const FileName = Text.refine(name => name.trim() !== "." && name.trim() !== ".." && !/[\\/\p{Cc}\p{Bidi_Control}\p{Cs}]/u.test(name)
  && Array.from(name).length <= 120);
export const FileRefs = z.array(z.strictObject({ file_id: ID, version: Positive, criterion_id: ID })).max(5)
  .refine(rows => new Set(rows.map(f => f.file_id)).size === rows.length);
export type FileRef = z.infer<typeof FileRefs>[number];
export const fileRef = ({ file_id, version, criterion_id }: FileRef) => ({ file_id, version, criterion_id });

export const MediaType = z.enum(["text/plain", "image/png"]);
export const Availability = z.enum(["available", "unknown", "expired", "missing", "revoked"]);
export const fileFields = {
  file_id: ID, version: Positive, criterion_id: ID, name: FileName, media_type: MediaType,
  size: Positive.max(fileLimit), sha256: z.string().regex(/^[a-f0-9]{64}$/), expires_at: Stamp, chunk_count: Positive.max(10),
};
export function fileGeometry(file: { size: number; chunk_count: number }) {
  return file.chunk_count === Math.ceil(file.size / chunkSize);
}
export const EvidenceFile = z.strictObject({
  ...fileFields, availability: Availability.optional(), attention: z.boolean().optional(),
}).refine(fileGeometry).refine(file => !file.attention || file.availability === "unknown");
export type EvidenceFile = z.infer<typeof EvidenceFile>;

export function uniqueFiles(files: { file_id: string; size: number }[]) {
  return new Set(files.map(file => file.file_id)).size === files.length && fitsStorage(files.map(file => file.size));
}

export function orderedCriteria(ids: string[], criteria: Brief["criteria"]) {
  const ordered = criteria.filter(c => ids.includes(c.id));
  return ids.length > 0 && ordered.length === ids.length && ordered.every((row, index) => row.id === ids[index]);
}

const evidence = z.object({
  files: z.array(EvidenceFile).refine(uniqueFiles),
  contributions: z.array(z.strictObject({
    criterion_ids: Actions.min(1).max(20), purpose: Text, author_ref: ID,
    segments: z.array(z.strictObject({ text: Text })).min(1),
  })).max(10).optional(),
});

const expected = z.object({
  files: FileRefs.default([]),
  assembly: z.object({
    inclusion_refs: z.array(z.strictObject({ id: ID, version: Positive })).min(1).max(10).optional(),
  }).optional(),
});

export function validEvidence(value: { brief: Brief; files: unknown; contributions?: unknown }, extensions?: Record<string, unknown>) {
  const result = evidence.safeParse(value);
  if (!result.success) return false;
  const { files, contributions = [] } = result.data;
  if (!files.every(file => value.brief.criteria.some(c => c.id === file.criterion_id))
    || !contributions.every(row => orderedCriteria(row.criterion_ids, value.brief.criteria))) return false;
  if (!extensions) return true;
  const original = expected.safeParse(extensions);
  return original.success && original.data.files.length === files.length
    && (original.data.assembly?.inclusion_refs?.length ?? 0) === contributions.length
    && original.data.files.every((ref, i) => ref.file_id === files[i].file_id
      && ref.version === files[i].version && ref.criterion_id === files[i].criterion_id);
}
