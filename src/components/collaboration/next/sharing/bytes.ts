import { z } from "zod";
import { Positive, Stamp } from "@/lib/collaboration/contract";

export const byteLimit = 10 * 1024 * 1024;
export const chunkSize = 1024 * 1024;
export const digestSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const mediaType = z.enum(["text/plain", "image/png"]);
export const materialSchema = z.strictObject({
  file_ref: z.uuid(), media_type: mediaType, size: Positive.max(byteLimit), digest: digestSchema, expires_at: Stamp,
});
const materialBody = materialSchema.extend({ data_base64: z.string().min(4).max(Math.ceil(byteLimit / 3) * 4) });
export type Material = z.infer<typeof materialSchema>;
export type Inspected = Awaited<ReturnType<typeof inspectMaterial>>;

export function validMaterials(value: unknown): value is Material[] {
  const result = z.array(materialSchema).min(1).max(3).safeParse(value);
  if (!result.success) return false;
  const items = result.data;
  return items.every(m => Date.parse(m.expires_at) > Date.now())
    && items.reduce((sum, item) => sum + item.size, 0) <= byteLimit
    && new Set(items.map(m => m.file_ref)).size === items.length;
}

export async function digest(bytes: Uint8Array<ArrayBuffer>) {
  const raw = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  return Array.from(raw, byte => byte.toString(16).padStart(2, "0")).join("");
}

function checkPng(data: Uint8Array) {
  if (![137,80,78,71,13,10,26,10].every((b, i) => b === data[i])) throw Error("invalid_png");
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let pixels = false;
  for (let i = 8; i + 12 <= data.length;) {
    const size = view.getUint32(i);
    const end = i + 12 + size;
    const kind = String.fromCharCode(...data.subarray(i + 4, i + 8));
    if (end > data.length || ["acTL","fcTL","fdAT"].includes(kind)) throw Error("invalid_png");
    if (i === 8) {
      if (kind !== "IHDR" || size !== 13) throw Error("invalid_png");
      const area = view.getUint32(i + 8) * view.getUint32(i + 12);
      if (!area || area > 16000000) throw Error("invalid_png");
    } else if (kind === "IHDR") throw Error("invalid_png");
    if (kind === "IDAT" && size) pixels = true;
    if (kind === "IEND" && !size && pixels && end === data.length) return;
    i = end;
  }
  throw Error("invalid_png");
}

function checkBytes(type: Material["media_type"], data: Uint8Array) {
  if (!data.length || data.length > byteLimit) throw Error("invalid_size");
  if (type === "image/png") {
    checkPng(data);
    return null;
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(data);
}

export async function inspectFile(file: File) {
  const type = mediaType.parse(file.type);
  if (file.size < 1 || file.size > byteLimit) throw Error("invalid_size");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size) throw Error("invalid_size");
  checkBytes(type, bytes);
  return { bytes, media_type: type, size: bytes.length, digest: await digest(bytes) };
}

export async function inspectMaterial(response: unknown, id: string, expected?: Material) {
  const { data_base64, ...material } = materialBody.parse(response);
  if (material.file_ref !== id || Date.parse(material.expires_at) <= Date.now()
    || data_base64.length !== Math.ceil(material.size / 3) * 4
    || (expected && (material.digest !== expected.digest || material.media_type !== expected.media_type
      || material.size !== expected.size || expected.file_ref !== id || Date.parse(expected.expires_at) <= Date.now()))) {
    throw Error("changed_material");
  }
  const value = atob(data_base64);
  if (value.length !== material.size || btoa(value) !== data_base64) throw Error("invalid_content");
  const bytes = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) bytes[i] = value.charCodeAt(i);
  if (await digest(bytes) !== material.digest) throw Error("invalid_content");
  const text = checkBytes(material.media_type, bytes);
  return { material, bytes, text };
}
