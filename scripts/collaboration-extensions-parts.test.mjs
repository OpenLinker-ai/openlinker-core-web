import assert from "node:assert/strict";
import test from "node:test";
import { loadSources, brief, audience } from "./collaboration-harness.mjs";
import {
  part, parts, excerpt, segment, child, selection, draft, assembly, current, submission, requirement, detail, inclusion, comment, page,
} from "./collaboration-extensions-fixtures.mjs";

loadSources();
const {
  Parts, CurrentAssembly, InclusionDetail, Inclusions, Comments, partRequirements, authorRange,
  childPatch, assemblyInput, boundSubmission, inclusionCommand,
} = await import("@/lib/collaboration/extensions/parts");
const invalid = (schema, value) => assert.equal(schema.safeParse(value).success, false);
const now = Date.parse("2026-12-27T00:00:00Z");

test("mandatory parts freeze nonempty criteria in the original order, and only one level of active links is allowed", () => {
  assert.equal(partRequirements([requirement], brief.criteria), true);
  for (const list of [Array(11).fill(requirement), [{ ...requirement, requirement: " " }], [{ ...requirement, requirement: "a".repeat(1001) }],
    ...[[], ["K1", "K1"], ["K2", "K1"], ["K9"]].map(criterion_ids => [{ ...requirement, criterion_ids }])]) {
    assert.equal(partRequirements(list, brief.criteria), false);
  }
  assert.deepEqual(Parts.parse(parts), parts);
  assert.deepEqual(Parts.parse({ ...parts, child, items: [] }).child, child);
  for (const patch of [{ child }, { items: [part, part] }, { revision: "J0" }, { items: [{ ...part, generation: 0 }] },
    { items: [{ ...part, status: "missing" }] }, { items: [{ ...part, child_title: "secret" }] },
    { items: [{ ...part, candidate: { ...part.candidate, ranges: [{ ...segment, text: "Wrong" }] } }] },
    { child: { ...child, display: { other: "secret" } }, items: [] }]) invalid(Parts, { ...parts, ...patch });
});

test("UTF-16 selections become exact NFC code point offsets, never split glyphs, even when equal text repeats", () => {
  const field = { field: "summary", criterion_id: null };
  assert.deepEqual(authorRange("é\n😀中文", field, 2, 5), { ...field, start: 2, end: 4, text: "😀中" });
  assert.deepEqual(authorRange("PassPass", field, 4, 8), segment);
  for (const args of [["😀", field, 1, 2], ["👩‍🚀", field, 0, 2], ["abc", field, 2, 2], ["abc", field, -1, 2], ["abc", field, 0, 4]]) {
    assert.throws(() => authorRange(...args));
  }
  const input = { ...draft, summary: "e\u0301\r\n😀中文" };
  const range = { ...field, start: 2, end: 4, text: "😀中" };
  const consent = (ranges, sole = true, allowed = true, link = child, source = input) => childPatch(link, source, ranges, sole, allowed);
  assert.deepEqual(consent([]), { assembly: { link_ref: "L1", ranges: [], sole_author: false, can_disclose: false } });
  assert.deepEqual(consent([range]), { assembly: { link_ref: "L1", ranges: [{ ...field, start: 2, end: 4 }], sole_author: true, can_disclose: true } });
  assert.equal(consent([range], false), null);
  assert.equal(consent([range], true, false), null);
  assert.equal(consent([range], true, true, { ...child, state: "standalone" }), null);
  assert.equal(consent([], false, false, { ...child, confirmed: false, state: "detached" }), null);
  for (const ranges of [[range, range], [{ ...range, text: "new" }], [{ ...range, criterion_id: "K1" }],
    [{ ...range, field: "evidence", criterion_id: "unknown" }], [range, { ...range, start: 1, end: 4 }],
    [range, { ...field, start: 0, end: 1, text: "é" }]]) assert.equal(consent(ranges), null);
});

test("a contributor can limit a proposal to a single authorized interval, without disclosing source text in the parent write", () => {
  const first = { ...excerpt, start: 0, end: 3, text: "New" };
  const second = { ...excerpt, start: 4, end: 7, text: "New" };
  const views = { ...parts, items: [{ ...part, candidate: { ...part.candidate, ranges: [first, second] } }] };
  const entry = { ...selection, ranges: [{ ...excerpt, start: 4, end: 6 }] };
  const build = (selections, source = views, d = draft) => assemblyInput(source, d, selections);
  assert.deepEqual(build([entry]), { lead_term: "T-B", target_version: 2, draft, selections: [entry] });
  const withAssembly = { ...draft, extensions: { assembly: submission } };
  assert.deepEqual(build([entry], views, withAssembly).draft, draft);
  for (const list of [[], [entry, entry], [{ ...entry, generation: 2 }], [{ ...entry, delivery_id: "old" }],
    [{ ...entry, purpose: " " }], [{ ...entry, ranges: [] }], [{ ...entry, ranges: [{ ...excerpt, start: 1, end: 5 }] }],
    [{ ...entry, ranges: [{ ...excerpt, start: 4, end: 6, text: "Ne" }] }],
    [{ ...entry, ranges: [{ ...excerpt, start: 4, end: 6 }, { ...excerpt, start: 5, end: 7 }] }]]) {
    assert.equal(build(list), null);
  }
  assert.equal(build([entry], { ...views, lead_term: null }), null);
  assert.equal(build([entry], views, { ...draft, summary: " " }), null);
  const secondPart = { ...part, part_id: "P2" };
  assert.equal(build([entry, { ...entry, part_id: "P2" }], { ...views, items: [...views.items, secondPart] }), null);
});

test("one revoked or expired author, changed body, source, audience dependency, target or file set blocks the entire submission", () => {
  assert.deepEqual(CurrentAssembly.parse(current), current);
  const bind = (a, p = parts, d = draft, picks = [selection]) => boundSubmission(a, p, d, picks, now);
  assert.deepEqual(bind(assembly), { assembly: submission });
  assert.equal(bind(null), null);
  assert.deepEqual(bind(null, { ...parts, items: [] }, draft, []), {});
  assert.equal(bind(assembly, parts, { ...draft, summary: "Other" }), null);
  assert.equal(bind(assembly, parts, { ...draft, source_ref: "new" }), null);
  assert.equal(bind(assembly, parts, { ...draft, extensions: { files: [{ file_id: "F", version: 3, criterion_id: "K1" }] } }), null);
  assert.equal(bind(assembly, parts, draft, [{ ...selection, purpose: "Other" }]), null);
  assert.equal(bind(assembly, { ...parts, next_version: 3 }), null);
  assert.equal(bind(assembly, { ...parts, items: [{ ...part, status: "pending", candidate: { ...part.candidate, status: "pending" } }] }), null);
  for (const bad of [{ ...assembly, state: "collecting" }, { ...assembly, expires_at: new Date(now).toISOString() },
    { ...assembly, inclusions: [] }, { ...assembly, submission: null },
    ...[{ state: "revoked" }, { expires_at: new Date(now).toISOString() }, { version: 2 }, { part_id: "P2" }]
      .map(patch => ({ ...assembly, inclusions: [{ ...assembly.inclusions[0], ...patch }] })),
    ...[{ draft_id: "A2" }, { content_rev: 1 }, { target_version: 1 }, { inclusion_refs: [{ id: "K12", version: 3 }] }]
      .map(patch => ({ ...assembly, submission: { ...submission, ...patch } }))]) assert.equal(bind(bad), null);
  const other = { ...part, part_id: "P2", child_id: "I3", candidate: { ...part.candidate, delivery_id: "D22" } };
  const picks = [selection, { ...selection, part_id: "P2", delivery_id: "D22" }];
  const all = { ...assembly, selections: picks, inclusions: [...assembly.inclusions, { ...inclusion, part_id: "P2", inclusion_id: "K12" }],
    submission: { ...submission, inclusion_refs: [...submission.inclusion_refs, { id: "K12", version: 3 }] } };
  const both = { ...parts, items: [part, other] };
  assert.deepEqual(bind(all, both, draft, picks), { assembly: all.submission });
  assert.equal(bind(all, both, draft, [...picks].reverse()), null);
  assert.equal(bind({ ...all, inclusions: [all.inclusions[0], { ...all.inclusions[1], state: "revoked" }] }, both, draft, picks), null);
});

test("anonymous personal permits exclude parent drafts, include only the matching disclosure and use their own versions", () => {
  assert.deepEqual(Inclusions.parse(page(inclusion)), page(inclusion));
  assert.deepEqual(InclusionDetail.parse(detail), detail);
  assert.deepEqual(InclusionDetail.parse({ ...detail, state: "revoked", disclosure: null }).disclosure, null);
  invalid(Inclusions, page({ ...inclusion, parent_id: "secret" }));
  for (const patch of [{ state: "consumed" }, { disclosure: null }, { disclosure: { ...detail.disclosure, parent_id: "private" } },
    { disclosure: { ...detail.disclosure, audience: audience.slice(0, 2) } },
    { disclosure: { ...detail.disclosure, segments: [{ ...segment, execution_id: "private" }] } }]) {
    invalid(InclusionDetail, { ...detail, ...patch });
  }
  const input = { draft_id: "A1", content_rev: 2, disclosure_ref: "Disclosed1" };
  const proposed = { ...detail, state: "proposed" };
  for (const [row, verb, mute] of [[proposed, "agree", false], [proposed, "decline", true], [detail, "revoke", true]]) {
    assert.deepEqual(inclusionCommand(row, verb, mute, now), {
      kind: "inclusion." + verb, target: { inclusion_id: "K11" }, condition: "K3", input: mute ? { ...input, mute } : input,
    });
  }
  for (const [row, verb] of [[proposed, "revoke"], [detail, "agree"], [{ ...detail, expires_at: new Date(now).toISOString() }, "revoke"]]) {
    assert.throws(() => inclusionCommand(row, verb, false, now));
  }
});

test("thread responses are closed, root-bound and cannot introduce a second copy of the same mention", () => {
  assert.deepEqual(Comments.parse(page(comment)), page(comment));
  for (const bad of [{ reply_to: comment.comment_id }, { mentions: ["T-B", "T-B"] }, { text: "x".repeat(1001) },
    { version: 0 }, { detail_url: "https://example.test/" }]) invalid(Comments, page({ ...comment, ...bad }));
  invalid(Comments, page(comment, comment));
});
