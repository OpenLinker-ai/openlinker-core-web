import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { loadSources } from "./collaboration-harness.mjs";
import { future, id } from "./collaboration-automation-fixtures.mjs";

loadSources();
const bytes = () => import("@/components/collaboration/next/sharing/bytes");
const original = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
const make = (data, media_type = "image/png") => ({
  file_ref: id(91), media_type, size: data.length, digest: createHash("sha256").update(data).digest("hex"),
  data_base64: Buffer.from(data).toString("base64"), expires_at: future,
});

test("S08 exact 10 MiB text fits the private JSON cap, retains bytes and rejects malformed UTF-8 or trailing data", async () => {
  const { inspectMaterial } = await bytes();
  const raw = Buffer.alloc(10 * 1048576, "z");
  const response = make(raw, "text/plain");
  assert.ok(Buffer.byteLength(JSON.stringify(response)) <= 14 * 1048576);
  assert.equal((await inspectMaterial(response, response.file_ref)).text.length, raw.length);
  const bom = Buffer.from([239,187,191,60,98,62,13,10]);
  assert.equal((await inspectMaterial(make(bom, "text/plain"), response.file_ref)).text, "\ufeff<b>\r\n");
  for (const value of [
    make(Buffer.from([0x80]), "text/plain"), make(Buffer.alloc(0), "text/plain"),
    make(Buffer.alloc(raw.length + 1, "x"), "text/plain"), make(Buffer.from("no"), "image/png"),
    { ...response, data_base64: "AAAA!==" }, { ...response, size: 5 },
    { ...response, digest: "0".repeat(64) }, { ...response, file_ref: id(92) },
    { ...response, expires_at: "2020-01-01T00:00:00Z" }, { ...response, source_url: "https://example.test" },
  ]) await assert.rejects(() => inspectMaterial(value, id(91)));
});

test("S08 PNG inspection validates type, one frame, bounded dimensions, digest and no trailing content", async () => {
  const { inspectMaterial } = await bytes();
  const picture = make(original);
  const view = await inspectMaterial(picture, picture.file_ref);
  assert.deepEqual(Buffer.from(view.bytes), original);
  assert.equal(view.text, null);
  const huge = Buffer.from(original);
  huge.writeUInt32BE(16000001,16);
  for (const data of [
    original.subarray(0,32), Buffer.concat([original,Buffer.from("appended text")]), huge,
    Buffer.concat([original.subarray(0,33),Buffer.from([0,0,0,0,97,99,84,76,0,0,0,0]),original.subarray(33)]),
  ]) await assert.rejects(() => inspectMaterial(make(data), picture.file_ref));
});

test("S08 author order cannot hide duplicates, exceed the total limit or use another upload purpose", async () => {
  const { validMaterials } = await bytes();
  const { data_base64, ...a } = make(original);
  assert.equal(data_base64, original.toString("base64"));
  const b = { ...a, file_ref: id(92), digest: "b".repeat(64) };
  const c = { ...a, file_ref: id(93), digest: "c".repeat(64) };
  assert.ok(validMaterials([a,b,c]));
  for (const items of [
    [], [a,a], [a,b,c,b], [a,{ ...b, size: 10 * 1048576 }], [{ ...a, expires_at: "2020-01-01T00:00:00Z" }],
    [{ ...a, digest: "" }], [{ ...a, size: 0 }], [{ ...a, purpose: "delivery" }],
  ]) assert.equal(validMaterials(items), false);
});
