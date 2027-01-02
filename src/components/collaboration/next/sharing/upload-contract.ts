import { z } from "zod";
import { ID, Natural, Positive, Stamp } from "@/lib/collaboration/contract";
import type { NextClient, NextPanelProps } from "../client";
import { byteLimit, chunkSize, digest, digestSchema, inspectFile, mediaType } from "./bytes";
import { part, readable, revision, unique } from "./shared";
import type { Scope } from "./session-contract";

const chunk = z.strictObject({
  index: Natural, revision: revision("C"), offset: Natural, size: Positive.max(chunkSize), received: z.boolean(),
});
const record = z.strictObject({
  upload_id: z.uuid(), session_id: z.uuid(), revision: revision("U"), state: z.enum(["uploading", "ready", "proposed", "closed"]),
  expires_at: Stamp, media_type: mediaType, size: Positive.max(byteLimit), digest: digestSchema,
  chunks: z.array(chunk).max(byteLimit / chunkSize), file_ref: z.uuid().nullable(), allowed: z.array(ID),
}).refine(item => {
  const pending = item.state === "uploading";
  const ready = item.state === "ready";
  return (!pending || !item.file_ref) && (!ready || item.file_ref !== null)
    && (!pending && !item.chunks.length || item.chunks.length === Math.ceil(item.size / chunkSize))
    && item.chunks.every((row, i) => row.index === i && row.offset === i * chunkSize
      && row.size === Math.min(chunkSize, item.size - row.offset) && (!ready || row.received));
});
const reserved = z.strictObject({ upload_id: z.uuid(), expires_at: Stamp });
const completed = z.strictObject({ file_ref: z.uuid() });
const received = z.strictObject({ received: z.literal(true) });
export type Upload = z.infer<typeof record>;
type Raw = Awaited<ReturnType<typeof inspectFile>>;
export type UploadRef = { id: string; digest?: string; size?: number; media_type?: Raw["media_type"] };
type Transfer = {
  client: NextClient; run: NextPanelProps["run"]; scope: Scope; signal: AbortSignal;
  update: (ref: UploadRef, current?: Upload) => void;
};

export function validFiles(files: File[]) {
  return files.length > 0 && files.length <= 3 && files.every(file => file.size > 0 && mediaType.safeParse(file.type).success)
    && files.reduce((sum, file) => sum + file.size, 0) <= byteLimit && new Set(files).size === files.length;
}

export async function readUpload(client: NextClient, session: string, ref: UploadRef, signal: AbortSignal) {
  signal.throwIfAborted();
  const id = z.uuid().parse(ref.id);
  const item = record.parse(await client.read("/proposal-uploads/" + part(id), signal));
  signal.throwIfAborted();
  if (item.upload_id !== id || item.session_id !== session || (ref.digest && ref.digest !== item.digest)
    || (ref.size && ref.size !== item.size) || (ref.media_type && ref.media_type !== item.media_type)
    || !["uploading", "ready"].includes(item.state) || !readable(item.expires_at)) throw Error("invalid_upload");
  return item;
}

async function transfer(raw: Raw, ref: UploadRef, operation: Transfer) {
  const { client, run, signal, scope, update } = operation;
  const load = () => readUpload(client, scope.session_id, ref, signal);
  let current = await load();
  update(ref, current);
  if (current.state === "ready") return;
  for (let index = 0; index < current.chunks.length; index++) {
    const row = current.chunks[index];
    if (row.received) continue;
    const { offset, size } = row;
    const bytes = raw.bytes.slice(offset, offset + size);
    const descriptor = { offset, size, digest: await digest(bytes) };
    signal.throwIfAborted();
    if (!client.can("proposal.chunk") || !current.allowed.includes("proposal.chunk") || !readable(current.expires_at))
      throw Error("chunk_unavailable");
    received.parse(await run({ kind: "proposal.chunk", condition: row.revision,
      target: { upload_id: ref.id, index: String(index) }, input: { descriptor }, bytes }));
    current = await load();
    if (!current.chunks[index]?.received || !current.chunks.slice(0, index).every(c => c.received))
      throw Error("unconfirmed_chunk");
    update(ref, current);
  }
  if (current.state !== "uploading" || !current.chunks.every(row => row.received) || !client.can("proposal.complete")
    || !current.allowed.includes("proposal.complete") || !readable(current.expires_at)) throw Error("completion_unavailable");
  signal.throwIfAborted();
  const result = completed.parse(await run({ kind: "proposal.complete", target: { upload_id: ref.id },
    condition: current.revision, input: { digest: raw.digest } }));
  const ready = await load();
  if (ready.state !== "ready" || ready.file_ref !== result.file_ref) throw Error("wrong_material");
  update(ref, ready);
}

export async function uploadFiles(files: File[], operation: Transfer, resume?: Upload) {
  const { scope, signal, run, update, client } = operation;
  if (!validFiles(files) || (resume && files.length !== 1)) throw Error("invalid_files");
  const sources = await Promise.all(files.map(inspectFile));
  if (!unique(sources, item => item.digest)) throw Error("duplicate_file");
  const refs = new Set<string>();
  for (const raw of sources) {
    signal.throwIfAborted();
    const { media_type, size, digest } = raw;
    let id;
    if (resume) {
      if (raw.digest !== resume.digest || raw.media_type !== resume.media_type || raw.size !== resume.size
        || resume.session_id !== scope.session_id) throw Error("wrong_file");
      id = resume.upload_id;
    } else {
      if (!client.can("proposal.reserve") || !scope.allowed.includes("proposal.reserve")) throw Error("not_available");
      const answer = reserved.parse(await run({
        kind: "proposal.reserve", target: { session_id: scope.session_id }, condition: scope.revision,
        input: { descriptor: { media_type, size, digest, audience_ref: scope.audience_ref, purpose: "session_input" } },
      }));
      if (!readable(answer.expires_at)) throw Error("expired_upload");
      id = answer.upload_id;
    }
    signal.throwIfAborted();
    if (refs.has(id)) throw Error("duplicate_upload");
    refs.add(id);
    const ref = { id, media_type, size, digest };
    update(ref);
    await transfer(raw, ref, operation);
  }
}
