import { audience, brief, disclosure, findings, examplePage } from "./collaboration-harness.mjs";

export const expires = "2099-01-01T00:00:00Z";
export const terms = audience.map((a, index) => ({ ...a, mine: index === 1, term_version: 1, term_code: "T" + index, display_name: disclosure.display[a.person_ref] }));
export const item = { item_id: "I", item_code: "W101", revision: "J7", mode: "request", policy: "assignable",
  state: "working", brief_ref: "B", brief, roles: ["L"], title: brief.title, due_at: brief.due_at, due_zone: brief.due_zone,
  review_id: null, frozen: false, terms, allowed_actions: ["preview"], extensions: {}, next_version: 2 };
export const work = { item_id: "I", revision: "J7", lead_term: "T-B", brief_ref: "B", criteria: brief.criteria, roles_ready: true,
  may_prepare: true, missing: [], handover: null, blocker: null, last_change: null, allowed_actions: ["preview"], next_version: 2 };
export const draft = { summary: "Complete", findings, source_ref: null, extensions: {} };
export const child = { state: "linked", generation: 1, link_revision: 3, purpose: "Confirm stock", purpose_ref: "P1",
  link_ref: "L1", confirmed: true, retention_days: 90, audience: [audience[0], audience[1], { ...audience[2], person_ref: "PA" }], display: { PA: "甲", PB: "乙" } };
export const excerpt = { field: "summary", criterion_id: null, start: 4, end: 8 };
export const segment = { ...excerpt, text: "Pass" };
export const candidate = { delivery_id: "D21", version: 1, status: "accepted", ranges: [segment] };
export const requirement = { criterion_ids: ["K1"], requirement: "Inspect warehouse A" };
export const part = { ...requirement, generation: 1, required: true, status: "accepted", part_id: "P1", child_id: "I2", candidate };
export const parts = { item_id: "I", revision: "J7", lead_term: "T-B", next_version: 2, items: [part], child: null };
export const selection = { part_id: "P1", generation: 1, delivery_id: "D21", purpose: "Quality checks", ranges: [excerpt] };
export const submission = { draft_id: "A1", content_rev: 2, target_version: 2, inclusion_refs: [{ id: "K11", version: 3 }], dependencies_ref: "DEP" };
export const inclusion = { inclusion_id: "K11", version: 3, state: "agreed", expires_at: expires };
export const detail = { ...inclusion, disclosure: { draft_id: "A1", content_rev: 2, target_version: 2, parent_code: "W101",
  criteria: brief.criteria.slice(0, 1), purpose: "Quality checks", coordinator: "乙", segments: [segment], audience,
  display: disclosure.display, retention_days: 90, content_ref: "Content1", disclosure_ref: "Disclosed1" } };
export const assembly = { draft_id: "A1", version: 4, content_rev: 2, target_version: 2, expires_at: expires, state: "ready", draft,
  selections: [selection], inclusions: [{ ...inclusion, part_id: "P1" }], submission };
export const current = { item_id: "I", revision: "J7", assembly };
export const comment = { comment_id: "CO", criterion_id: "K1", author_term: "T-A", text: "Correct this", mentions: ["T-B"],
  reply_to: null, created_at: "2026-12-27T03:00:00Z", resolved: false, version: 3, can_resolve: true };
export const file = { file_id: "F", version: 3, criterion_id: "K1", name: "proof.txt", media_type: "text/plain", size: 3,
  sha256: "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad", expires_at: expires, chunk_count: 1 };
export const ready = { ...file, item_id: "I", upload_generation: 1, target_version: 2, upload_until: expires,
  received: [0], status: "ready", scan_until: null, ready_until: expires };
export const page = (...items) => ({ ...examplePage, items });
