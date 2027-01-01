import assert from "node:assert/strict";
import test from "node:test";
import { loadSources, brief, disclosure, time } from "./collaboration-harness.mjs";

loadSources();
const { extensionCommands, validEvidence } = await import("@/lib/collaboration/extensions/index");
const part = { item_id: "I", revision: "J9", part_id: "P", generation: 2 };
const assembly = { draft_id: "A", version: 2, content_rev: 1, state: "collecting" };
const file = { item_id: "I", file_id: "F", version: 2 };
const paths = {
  "part.create": ["POST", "/items/{item_id}/parts", "J", 201, part],
  "part.child": ["POST", "/items/{item_id}/parts/{part_id}/children", "J", 201, { ...part, child_id: "I2" }],
  "part.detach": ["POST", "/items/{item_id}/parts/{part_id}/detach", "J", 200, { ...part, generation: 3 }],
  "part.purpose": ["POST", "/items/{item_id}/standalone-purpose", "J", 200, { item_id: "I", revision: "J9", purpose_ref: "Purpose" }],
  "part.confirm": ["POST", "/items/{item_id}/confirm-standalone", "J", 200, { item_id: "I", revision: "J9", purpose_ref: "Purpose" }],
  "assembly.create": ["POST", "/items/{item_id}/assemblies", "J", 201, { ...assembly, state: "editing" }],
  "assembly.edit": ["PATCH", "/assemblies/{draft_id}", "A", 200, assembly],
  "assembly.request": ["POST", "/assemblies/{draft_id}/request-consent", "A", 200, assembly],
  "assembly.abandon": ["POST", "/assemblies/{draft_id}/abandon", "A", 200, { ...assembly, state: "abandoned" }],
  "inclusion.agree": ["POST", "/inclusions/{inclusion_id}/agree", "K", 200, { inclusion_id: "K", version: 2, state: "agreed" }],
  "inclusion.decline": ["POST", "/inclusions/{inclusion_id}/decline", "K", 200, { inclusion_id: "K", version: 2, state: "declined" }],
  "inclusion.revoke": ["POST", "/inclusions/{inclusion_id}/revoke", "K", 200, { inclusion_id: "K", version: 3, state: "revoked" }],
  "comment.create": ["POST", "/items/{item_id}/deliveries/{delivery_id}/comments", "C", 201, { comment_id: "C", version: 1, resolved: false }],
  "comment.resolve": ["POST", "/items/{item_id}/deliveries/{delivery_id}/comments/{comment_id}/resolve", "C", 200, { comment_id: "C", version: 2, resolved: true }],
  "file.reserve": ["POST", "/items/{item_id}/files", "J", 201, { ...file, upload_generation: 1, chunk_count: 2, upload_until: time, expires_at: time, status: "reserved" }],
  "file.chunk": ["PUT", "/items/{item_id}/files/{file_id}/chunks/{index}", "C", 200, { item_id: "I", file_id: "F", index: "0", upload_generation: 3, status: "stored" }],
  "file.complete": ["POST", "/items/{item_id}/files/{file_id}/complete", "U", 200, { ...file, status: "scanning" }],
  "file.cancel": ["POST", "/items/{item_id}/files/{file_id}/cancel", "U", 200, { ...file, status: "canceled" }],
};

test("extension dispatch binds methods, strong conditions, exact route keys, response status and all receipt fields", () => {
  for (const [kind, [method, path, condition, status, result]] of Object.entries(paths)) {
    const rule = extensionCommands[kind];
    assert.ok(rule, kind);
    assert.deepEqual([rule.method ?? "POST", rule.path, rule.condition, rule.status ?? 200], [method, path, condition, status], kind);
    assert.deepEqual(rule.result.parse(result), result);
    for (const key of Object.keys(result)) {
      const partial = { ...result };
      delete partial[key];
      assert.equal(rule.result.safeParse(partial).success, false, kind + "/" + key);
    }
    for (const patch of [{ text: "private" }, { version: 0 }, { state: "invalid" }, { status: "unknown" }]) {
      assert.equal(rule.result.safeParse({ ...result, ...patch }).success, false, kind);
    }
  }
  assert.ok(extensionCommands["file.complete"].result.safeParse({ ...file, status: "rejected" }).success);
  assert.equal(extensionCommands["inclusion.agree"].result.safeParse(paths["inclusion.revoke"][4]).success, false);
  assert.equal(extensionCommands["comment.resolve"].result.safeParse(paths["comment.create"][4]).success, false);
  assert.equal(extensionCommands["file.chunk"].result.safeParse({ ...paths["file.chunk"][4], index: 0 }).success, false);
});

test("evidence rejects cross-criterion files and private fields even when the main disclosure is otherwise well formed", () => {
  const proof = { file_id: "F1", version: 3, criterion_id: "K1", name: "inspect.txt", media_type: "text/plain",
    size: 5, sha256: "ab".repeat(32), expires_at: time, chunk_count: 1 };
  const quote = { criterion_ids: ["K1"], purpose: "Report", author_ref: "anon", segments: [{ text: "Pass" }] };
  const ok = { ...disclosure, files: [proof], contributions: [quote] };
  assert.equal(validEvidence(disclosure), true);
  assert.equal(validEvidence(ok), true);
  for (const files of [[proof, proof], [{ ...proof, criterion_id: "K7" }], [{ ...proof, size: 0 }], [{ ...proof, chunk_count: 2 }],
    [{ ...proof, media_type: "text/html" }], [{ ...proof, download: "https://private.test/" }],
    [{ ...proof, file_id: "../unsafe" }], [{ ...proof, name: "folder/test.txt" }], [{ ...proof, sha256: "abc" }]]) {
    assert.equal(validEvidence({ ...ok, files }), false);
  }
  for (const contributions of [[{ ...quote, criterion_ids: [] }], [{ ...quote, criterion_ids: ["K2", "K1"] }],
    [{ ...quote, criterion_ids: ["K1", "K1"] }], [{ ...quote, child_id: "Never" }],
    [{ ...quote, segments: [{ text: "Pass", run_id: "Never" }] }], [{ ...quote, segments: [] }]]) {
    assert.equal(validEvidence({ brief, files: [], contributions }), false);
  }
});
