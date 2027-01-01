import { z } from "zod";
import type { Command, WorkClient } from "@/lib/collaboration/client";
import { ID, Natural, Positive, Stamp, page, type Brief } from "@/lib/collaboration/contract";
import {
  Availability, EvidenceFile, FileName, FileRefs, MediaType, chunkSize, fileFields, fileGeometry, fitsStorage, uniqueFiles, type FileRef,
} from "./evidence";

export { FileRefs, fitsStorage, type FileRef };
export { fileRef } from "./evidence";

export const Upload = z.strictObject({
  ...fileFields, item_id: ID, upload_generation: Positive, target_version: Positive,
  upload_until: Stamp, received: z.array(Natural).max(10), scan_until: Stamp.nullable(), ready_until: Stamp.nullable(),
  status: z.enum(["reserved", "uploaded", "scanning", "ready", "bound", "rejected", "expired", "canceled"]),
}).refine(fileGeometry).refine(file =>
  file.received.every((index, position) => index === position && index < file.chunk_count)
  && (!["uploaded", "scanning", "ready"].includes(file.status) || file.received.length === file.chunk_count)
  && (file.status !== "ready" || file.ready_until !== null)
  && (file.status !== "scanning" || file.scan_until !== null));
export type Upload = z.infer<typeof Upload>;
export const UploadPage = page(Upload).refine(p => p.next_cursor === null && uniqueFiles(p.items));

const AvailableFile = z.strictObject({ ...fileFields, availability: Availability, attention: z.boolean() })
  .refine(fileGeometry).refine(f => !f.attention || f.availability === "unknown");
export const FileAvailability = z.strictObject({ item_id: ID, delivery_id: ID, files: z.array(AvailableFile).refine(uniqueFiles) });
export type FileAvailability = z.infer<typeof FileAvailability>;

export const FileRequirements = z.array(z.strictObject({ criterion_id: ID, min_count: Positive.max(5) })).max(5)
  .refine(rows => new Set(rows.map(row => row.criterion_id)).size === rows.length
    && rows.reduce((sum, entry) => sum + entry.min_count, 0) <= 5);
export type FileRequirement = z.infer<typeof FileRequirements>[number];

export function fileRequirements(requirements: unknown, criteria: Brief["criteria"]) {
  const result = FileRequirements.safeParse(requirements);
  return result.success && result.data.every(row => criteria.some(c => c.id === row.criterion_id));
}

const day = 86400000;
export function minFileExpiry(now: number, dueAt: string | null) {
  return Math.max(now + 7 * day, dueAt ? Date.parse(dueAt) + day : 0);
}

export function usableFile(file: Upload, now: number, dueAt: string | null) {
  return file.status === "ready" && file.ready_until !== null && Date.parse(file.ready_until) > now
    && Date.parse(file.expires_at) >= minFileExpiry(now, dueAt);
}

type FileChoice = {
  selected: FileRef[];
  files: Upload[];
  requirements: FileRequirement[];
  criteria: Brief["criteria"];
  itemId: string;
  targetVersion: number;
  dueAt: string | null;
  now: number;
};

export function filePatch({ selected, files, requirements, criteria, itemId, targetVersion, dueAt, now }: FileChoice) {
  if (!fileRequirements(requirements, criteria) || !FileRefs.safeParse(selected).success
    || !uniqueFiles(files) || files.some(file => file.item_id !== itemId || file.target_version !== targetVersion
      || !criteria.some(c => c.id === file.criterion_id))) return null;
  if (!requirements.every(row => selected.filter(f => f.criterion_id === row.criterion_id).length >= row.min_count)
    || !selected.every(ref => files.some(file => file.file_id === ref.file_id && file.version === ref.version
      && file.criterion_id === ref.criterion_id && usableFile(file, now, dueAt)))) return null;
  return selected.length ? { files: selected } : {};
}

export function matchesEvidence(disclosed: EvidenceFile[], actual: FileAvailability | null, itemId: string, deliveryId: string) {
  return actual && actual.item_id === itemId && actual.delivery_id === deliveryId && disclosed.length === actual.files.length
    && disclosed.every((file, index) => {
      const current = actual.files[index];
      return file.file_id === current.file_id && file.version === current.version && file.criterion_id === current.criterion_id
        && file.name === current.name && file.media_type === current.media_type && file.size === current.size
        && file.sha256 === current.sha256 && file.expires_at === current.expires_at && file.chunk_count === current.chunk_count;
    }) ? actual.files : null;
}

async function sha256(bytes: Uint8Array) {
  const digest = await crypto.subtle.digest("SHA-256", bytes.slice());
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

function looksLikePNG(bytes: Uint8Array) {
  return bytes.byteLength >= 45 && [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]
    .every((byte, index) => bytes[index] === byte)
    && [0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130].every((byte, index) => bytes[bytes.length - 12 + index] === byte);
}

export async function checkFile(file: File) {
  const name = FileName.parse(file.name.normalize("NFC"));
  const type = MediaType.parse(file.type || (name.toLowerCase().endsWith(".txt") ? "text/plain"
    : name.toLowerCase().endsWith(".png") ? "image/png" : ""));
  if (!fitsStorage([file.size])) throw new Error("size");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (file.size !== bytes.byteLength) throw new Error("size");
  if (type === "image/png") {
    if (!looksLikePNG(bytes)) throw new Error("format");
  } else {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (/\p{Cc}/u.test(text.replace(/[\t\r\n]/g, ""))) throw new Error("format");
  }
  return { bytes, name, media_type: type, size: bytes.length, sha256: await sha256(bytes) };
}

type Reservation = {
  itemId: string;
  revision: string;
  leadTerm: string;
  targetVersion: number;
  criterionId: string;
  expiresAt: string;
  file: Awaited<ReturnType<typeof checkFile>>;
};

export function reserveFile({ itemId, revision, leadTerm, targetVersion, criterionId, expiresAt, file }: Reservation): Command {
  const { name, media_type, size, sha256 } = file;
  return {
    kind: "file.reserve", target: { item_id: itemId }, condition: revision,
    input: { lead_term: leadTerm, target_version: targetVersion, criterion_id: criterionId, name, media_type, size, sha256, expires_at: expiresAt },
  };
}

type Transfer = {
  file: Upload;
  bytes?: Uint8Array;
  client: WorkClient;
  run: (command: Command) => Promise<Record<string, unknown> | null>;
  signal: AbortSignal;
  onProgress?: (confirmed: number) => void;
};

export function uploadPath(itemId: string, fileId: string) {
  return "/items/" + encodeURIComponent(itemId) + "/files/" + encodeURIComponent(fileId);
}

export async function transferFile({ file, bytes, client, run, signal, onProgress }: Transfer) {
  signal.throwIfAborted();
  const { file_id, item_id, upload_generation, target_version, chunk_count, criterion_id } = Upload.parse(file);
  if (file.status !== "reserved" && file.status !== "uploaded") throw new Error("closed");
  if (file.received.length < chunk_count) {
    if (!bytes || file.size !== bytes.length || await sha256(bytes) !== file.sha256) throw new Error("mismatch");
    for (let index = file.received.length; index < chunk_count; index++) {
      signal.throwIfAborted();
      const offset = index * chunkSize;
      const chunk = bytes.slice(offset, offset + chunkSize);
      const input = { upload_generation, offset, length: chunk.length, sha256: await sha256(chunk) };
      signal.throwIfAborted();
      const result = await run({
        kind: "file.chunk", target: { item_id, file_id, index: String(index) }, condition: "C" + upload_generation,
        input, bytes: chunk,
      });
      signal.throwIfAborted();
      if (result?.status !== "stored" || result.upload_generation !== upload_generation || result.index !== String(index)
        || result.file_id !== file_id || result.item_id !== item_id) throw new Error("unconfirmed");
      onProgress?.(index + 1);
    }
  }
  signal.throwIfAborted();
  const latest = await client.read(uploadPath(item_id, file_id), Upload, signal);
  signal.throwIfAborted();
  if (latest.item_id !== item_id || latest.file_id !== file_id || latest.upload_generation !== upload_generation
    || latest.target_version !== target_version || latest.criterion_id !== criterion_id || latest.status !== "uploaded"
    || latest.sha256 !== file.sha256 || latest.size !== file.size || latest.received.length !== chunk_count
    || latest.media_type !== file.media_type || latest.expires_at !== file.expires_at || latest.name !== file.name) {
    throw new Error("mismatch");
  }
  const result = await run({
    kind: "file.complete", target: { item_id, file_id }, condition: "U" + latest.version, input: { upload_generation },
  });
  signal.throwIfAborted();
  if (!result || result.file_id !== file_id || result.item_id !== item_id
    || (result.status !== "scanning" && result.status !== "rejected")) throw new Error("unconfirmed");
  return result;
}

export function deliveryPath(itemId: string, deliveryId: string) {
  return "/items/" + encodeURIComponent(itemId) + "/deliveries/" + encodeURIComponent(deliveryId);
}

export async function downloadEvidence(client: WorkClient, itemId: string, deliveryId: string, file: EvidenceFile, signal: AbortSignal) {
  const { file_id, size, chunk_count, availability, expires_at } = EvidenceFile.parse(file);
  if ((availability && availability !== "available") || Date.parse(expires_at) <= Date.now()) throw new Error("unavailable");
  const path = deliveryPath(itemId, deliveryId) + "/files/" + encodeURIComponent(file_id) + "/chunks/";
  const buffer = new Uint8Array(size);
  for (let index = 0; index < chunk_count; index++) {
    signal.throwIfAborted();
    const bytes = await client.binary(path + index, signal);
    signal.throwIfAborted();
    const offset = index * chunkSize;
    if (bytes.length !== Math.min(chunkSize, size - offset)) throw new Error("length");
    buffer.set(bytes, offset);
  }
  if (await sha256(buffer) !== file.sha256) throw new Error("checksum");
  signal.throwIfAborted();
  return buffer;
}
