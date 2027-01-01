import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { loadSources, time, brief, fixture, json, ticket, accepted } from "./collaboration-harness.mjs";

loadSources();
const {
  Upload, UploadPage, FileAvailability, checkFile, filePatch, reserveFile, transferFile, downloadEvidence,
  fileRequirements, fitsStorage, minFileExpiry,
} = await import("@/lib/collaboration/extensions/files");
const { WorkClient } = await import("@/lib/collaboration/client");
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const chunk = 1024 * 1024;
const bytes = new Uint8Array(chunk + 3).fill(97);
const payload = (data = bytes, name = "file.txt", type = "text/plain") => new File([data], name, { type });
const end = "2099-02-01T00:00:00Z";
const proof = { file_id: "F", criterion_id: "K1", name: "file.txt", media_type: "text/plain", size: bytes.length,
  chunk_count: 2, sha256: hash(bytes), expires_at: end, version: 3 };
const uploaded = { ...proof, item_id: "I", upload_generation: 9, target_version: 2, received: [0, 1],
  upload_until: end, scan_until: null, ready_until: null, status: "uploaded" };
const ready = { ...uploaded, status: "ready", ready_until: end };
const empty = { ...uploaded, status: "reserved", received: [] };
const availability = { item_id: "I", delivery_id: "D", files: [{ ...proof, availability: "available", attention: false }] };
const requirement = { criterion_id: "K1", min_count: 1 };
const now = Date.parse("2026-12-31T09:00:00Z");

test("closed file projections reject impossible counts, duplicate identities, invalid enum values and leaked addresses", () => {
  assert.deepEqual(Upload.parse(ready), ready);
  for (const bad of [{ received: [1, 1] }, { received: [0, 2] }, { received: [0.5] }, { version: 0 }, { chunk_count: 1 },
    { media_type: "application/xhtml+xml" }, { name: "../x.txt" }, { status: "available" }, { sha256: "ABC" },
    { ready_until: "yesterday" }, { storage_url: "https://private.test/" }]) {
    assert.equal(Upload.safeParse({ ...ready, ...bad }).success, false, JSON.stringify(bad));
  }
  assert.equal(UploadPage.safeParse({ items: [ready, ready], next_cursor: null, as_of: time }).success, false);
  assert.deepEqual(FileAvailability.parse(availability), availability);
  for (const bad of [{ availability: "loading" }, { attention: true }, { name: "a\\b" }, { private_id: "hidden" }]) {
    assert.equal(FileAvailability.safeParse({ ...availability, files: [{ ...availability.files[0], ...bad }] }).success, false);
  }
});

test("requirements, 5-file count and 25 MiB total are binding even for optional additions", () => {
  assert.equal(fileRequirements([requirement], brief.criteria), true);
  for (const list of [[requirement, requirement], [{ ...requirement, criterion_id: "K3" }], [{ ...requirement, min_count: 0 }],
    [{ ...requirement, min_count: 4.5 }], [requirement, { criterion_id: "K2", min_count: 5 }]]) {
    assert.equal(fileRequirements(list, brief.criteria), false);
  }
  assert.equal(fitsStorage([chunk * 10, chunk * 9, chunk * 6]), true);
  for (const sizes of [[0], [chunk * 10 + 1], [1, 1, 1, 1, 1, 1], [chunk * 9, chunk * 9, chunk * 7 + 1]]) {
    assert.equal(fitsStorage(sizes), false);
  }
  assert.equal(minFileExpiry(now, brief.due_at), now + 7 * 86400000);
  assert.equal(minFileExpiry(now, "2027-02-01T09:00:00Z"), Date.parse("2027-02-02T09:00:00Z"));
  const selection = [{ file_id: "F", version: 3, criterion_id: "K1" }];
  const patch = (selected, files, changes = {}) => filePatch({
    selected, files, requirements: [requirement], criteria: brief.criteria, itemId: "I", targetVersion: 2, dueAt: brief.due_at, now, ...changes,
  });
  assert.deepEqual(patch(selection, [ready]), { files: selection });
  assert.deepEqual(patch([], [], { requirements: [] }), {});
  assert.equal(patch([], [ready]), null);
  assert.equal(patch([...selection, ...selection], [ready]), null);
  for (const bad of [{ item_id: "J" }, { status: "scanning" }, { status: "rejected" }, { target_version: 3 }, { version: 4 },
    { criterion_id: "K2" }, { ready_until: new Date(now).toISOString() }, { expires_at: new Date(now + 7 * 86400000 - 1).toISOString() }]) {
    assert.equal(patch(selection, [{ ...ready, ...bad }]), null, JSON.stringify(bad));
  }
  const exact = { ...ready, expires_at: new Date(now + 7 * 86400000).toISOString() };
  assert.deepEqual(patch(selection, [exact]), { files: selection });
  assert.equal(patch(selection, [exact], { now: now + 1 }), null);
});

test("reservation inspects real bytes and fixes the expected version, type, size, expiry and content digest", async () => {
  const actual = await checkFile(payload());
  assert.deepEqual(actual.bytes, bytes);
  assert.equal(actual.sha256, proof.sha256);
  const command = reserveFile({ itemId: "I", revision: "J7", leadTerm: "L", targetVersion: 2, criterionId: "K1", expiresAt: end, file: actual });
  assert.deepEqual(command, { kind: "file.reserve", target: { item_id: "I" }, condition: "J7", input: {
    lead_term: "L", target_version: 2, criterion_id: "K1", name: "file.txt", media_type: "text/plain",
    size: bytes.length, sha256: proof.sha256, expires_at: end,
  } });
  const utf8 = new TextEncoder().encode("é\r\n证据");
  assert.equal((await checkFile(payload(utf8))).sha256, hash(utf8));
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  assert.equal((await checkFile(payload(png, "tiny.png", "image/png"))).sha256, hash(png));
  for (const invalid of [payload([]), payload(Uint8Array.of(0xff)), payload(Uint8Array.of(0)), payload(utf8, "x.png", "image/png"),
    payload(utf8, "x.exe", "application/octet-stream"), payload(utf8, "../x"), payload(utf8, "x".repeat(121)),
    payload(new Uint8Array(10 * chunk + 1))]) await assert.rejects(checkFile(invalid));
});

test("the real client tickets each chunk separately, resumes only confirmed indexes and rereads the upload version before completion", async () => {
  for (const start of [empty, { ...empty, received: [0] }, uploaded]) {
    const sent = [];
    const { calls, sender } = fixture((call) => {
      if (call.method === "GET") {
        assert.equal(call.path, "/api/v1/collaboration/items/I/files/F");
        return json({ ...uploaded, version: 11 });
      }
      if (call.path.endsWith("/operations")) {
        const { kind, intent_id } = call.body;
        sent.push(call.body);
        return json({ ...ticket, kind, intent_id, key: "once-" + sent.length, op_ref: "OP" + sent.length }, 201);
      }
      const { kind, input, target } = sent.at(-1);
      const envelope = { ...accepted, kind, op_ref: "OP" + sent.length };
      assert.equal(call.headers.get("idempotency-key"), "once-" + sent.length);
      if (kind === "file.complete") {
        assert.equal(call.headers.get("if-match"), '"U11"');
        assert.deepEqual(input, { upload_generation: 9 });
        assert.deepEqual(call.body, input);
        return json({ ...envelope, result: { item_id: "I", file_id: "F", version: 12, status: "scanning" } });
      }
      const index = Number(target.index);
      const slice = bytes.slice(index * chunk, (index + 1) * chunk);
      assert.equal(call.path, "/api/v1/collaboration/items/I/files/F/chunks/" + index);
      assert.equal(call.method, "PUT");
      assert.equal(call.headers.get("content-type"), "application/octet-stream");
      assert.equal(call.headers.get("if-match"), '"C9"');
      assert.deepEqual(input, { upload_generation: 9, offset: index * chunk, length: slice.length, sha256: hash(slice) });
      assert.deepEqual(new Uint8Array(call.body), slice);
      return json({ ...envelope, result: { ...target, upload_generation: 9, status: "stored" } });
    });
    const client = new WorkClient({ jwt: "login", window: "window", sender });
    const result = await transferFile({
      file: start, bytes, client, run: async command => (await client.send(command)).result,
      signal: new AbortController().signal,
    });
    assert.equal(result.status, "scanning");
    assert.deepEqual(sent.filter(c => c.kind === "file.chunk").map(c => c.target.index), ["0", "1"].slice(start.received.length));
    assert.equal(new Set(sent.map(c => c.intent_id)).size, sent.length);
    assert.ok(calls.some(c => c.method === "GET"));
  }
});

test("transfer stops on the first unknown outcome, replaced generation, wrong bytes, missing chunk or canceled editor", async () => {
  for (const scenario of ["unknown", "generation", "wrong", "missing", "cancel"]) {
    const controller = new AbortController();
    const calls = [];
    const client = { read: async () => scenario === "generation" ? { ...uploaded, upload_generation: 10 } : empty };
    await assert.rejects(transferFile({
      file: empty, bytes: scenario === "wrong" ? bytes.slice(1) : bytes, client, signal: controller.signal,
      run: async command => {
        calls.push(command.kind);
        if (scenario === "cancel") controller.abort();
        if (scenario === "unknown") return null;
        return { ...command.target, status: "stored", upload_generation: 9 };
      },
    }));
    assert.ok(!calls.includes("file.complete"));
    assert.equal(calls.length, scenario === "wrong" ? 0 : ["unknown","cancel"].includes(scenario) ? 1 : 2);
  }
});

test("only original delivery chunks are read, no partial file can escape after interruption or checksum failure", async () => {
  for (const mode of ["ok", "revoked", "corrupt", "truncated", "abort"]) {
    const calls = [];
    const controller = new AbortController();
    const client = { binary: async (path, signal) => {
      const index = calls.length;
      calls.push(path);
      assert.equal(signal, controller.signal);
      if (mode === "abort") controller.abort();
      if (mode === "revoked" && index) throw new Error("unavailable");
      const data = bytes.slice(index * chunk, (index + 1) * chunk);
      if (mode === "corrupt") data[0] = 88;
      return mode === "truncated" ? data.slice(1) : data;
    } };
    const download = downloadEvidence(client, "I", "D", proof, controller.signal);
    if (mode === "ok") {
      assert.deepEqual(await download, bytes);
      assert.deepEqual(calls, [0, 1].map(i => "/items/I/deliveries/D/files/F/chunks/" + i));
    } else {
      await assert.rejects(download);
      if (mode === "abort" || mode === "truncated") assert.equal(calls.length, 1);
    }
  }
});
