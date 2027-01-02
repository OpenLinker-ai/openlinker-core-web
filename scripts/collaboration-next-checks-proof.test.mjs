import assert from "node:assert/strict";
import test from "node:test";
import { accept, audience, disclosure, findings, preview, review } from "./collaboration-harness.mjs";
import { assembly, detail, draft, expires, item, page, parts, selection, submission } from "./collaboration-extensions-fixtures.mjs";
import { scenario, mount, click, button, field, type, findButton, h, oldCommands, WorkProvider, ReviewPanel } from "./collaboration-next-checks-harness.mjs";
import { openItem, setup, projection, protectedItem, group, proof } from "./collaboration-next-checks-fixtures.mjs";
const { PersonalPermissions } = await import("@/components/collaboration/extensions/inclusions");

const historical = { delivery_id: "D2", version: 2, manifest_version: 2, manifest_ref: "H2", proof_ref: "P3", projection, status: "pending",
  corrected: false, corrected_at: null };
const reviewAs = q => () => h(WorkProvider, { locale: "zh" }, h(ReviewPanel, { review: q }));
const { review_id, ...seat } = review;
const { reviewer_term, ...base } = review.base;
const round = { ...seat, round_id: "R2", base: { ...base, seat_term: reviewer_term, round_ref: "ROUND", set_ref: "SET" },
  seat_version: 1, voted: false, audience: [...audience, { slot: "R2", term_id: "T-D", person_ref: "PD" }] };
const forReview = q => ({ ...protectedItem, J: q.revision, item_revision: q.revision, attestations: [historical], review: {
  ...("review_id" in q ? { J: q.revision, review_id } : { V: "V1", round_id: q.round_id, voted: false }),
  item_id: "I", base: q.base, proof_ref: "P3", projection, findings, allowed_actions: q.allowed_actions,
} });
const deliveryPreview = {
  preview_id: "PV1", expires_at: expires,
  confirmation: { ...preview.confirmation, manifest_version: 2, brief_ref: "B" },
  disclosure: { ...preview.disclosure, policy: item.policy, summary: draft.summary, proof_ref: "P3", projection, submit_until: expires },
};
const combined = { target_version: 2, draft, selections: [selection] };
const approved = { ...draft, extensions: { assembly: submission } };
const frozen = { item_id: "I", draft_id: "A1", A: "A4", J: "J7", content_rev: 2, state: "ready", assembly: combined, requested_parts: [],
  inclusions: assembly.inclusions, proof_ref: "P3", projection, audience, display: disclosure.display, permitted: true,
  draft: approved, expires_at: expires, submit_until: expires, request_by: "2098-12-31T23:00:00Z", applicable: true };
const proposed = { ...frozen, state: "editing", permitted: false, draft: null, inclusions: [], requested_parts: ["P1"] };
const authorEntry = { ...detail, state: "proposed" };
const authorChecks = { required: true, version: 3, content_rev: 2, proof_ref: "P3", projection, submit_until: expires };

function prep(options) {
  const s = scenario(options);
  setup(s.next);
  s.results.set("required.preview", deliveryPreview);
  s.results.set("required.submit", { delivery_id: "D2", version: 2, receipt_ref: "RECEIPT" });
  return s;
}
const withParts = (value, options = {}) => {
  const s = prep({ ...options, extensions: ["parts"] });
  s.next.set("/items/I/checks", { ...protectedItem, draft_id: value ? "A1" : null });
  s.original.set("/items/I/parts", parts);
  s.original.set("/items/I/assemblies/current", { item_id: "I", revision: "J7", assembly: null });
  if (value) s.next.set("/assemblies/A1", value);
  return s;
};
const fill = async host => {
  await type(host.querySelector("textarea[name=summary]"), draft.summary);
  for (const [i, f] of findings.entries()) {
    await type(host.querySelectorAll("select[name=finding]")[i], f.result);
    await type(host.querySelectorAll("textarea[name=evidence]")[i], f.evidence);
    if (f.evidence_ref) await type(host.querySelectorAll("input[name=evidence_ref]")[i], f.evidence_ref);
  }
};
const enabled = (host, name) => findButton(host, name)?.disabled === false;

test("G15-B G17 V10 single delivery uses the original editor and every disclosure confirmation with J and frozen proof", async () => {
  const { writes, calls } = prep();
  await mount(openItem, async host => {
    assert.ok(!findButton(host, "预览交付"));
    await fill(host);
    await click(button(host, "预览凭证交付"));
    assert.deepEqual(writes, [{ kind: "required.preview", target: { item_id: "I" }, condition: "J7", input: { draft, proof_ref: "P3" } }]);
    for (const text of [draft.summary, "CO-7", "W1", "ab86980", "Combined suite", "Network was excluded", "丙"]) assert.ok(host.textContent.includes(text), text);
    const submit = host.querySelector("[data-action=submit-delivery]");
    assert.equal(submit?.disabled, true);
    const confirmations = [...submit.closest("section").querySelectorAll("input[type=checkbox]")];
    assert.ok(confirmations.length >= 3);
    for (const confirm of confirmations) {
      assert.equal(submit.disabled, true);
      await click(confirm);
    }
    await click(submit);
    assert.deepEqual(writes[1], { kind: "required.submit", target: { item_id: "I" }, condition: "J7", input: {
      draft, proof_ref: "P3", confirmation: deliveryPreview.confirmation, preview_id: "PV1",
    } });
    assert.match(globalThis.destination, /delivery=D2/);
    assert.deepEqual(oldCommands(calls), []);
  });
});

test("G17 proof observation that reaches 120 seconds at confirmation cannot authorize a click between renders", async () => {
  const { next, writes, calls } = prep();
  const deadline = Date.now() + 120_000;
  next.set("/check-groups/G3/proofs/P3", { ...proof, observed_until: new Date(deadline).toISOString() });
  await mount(openItem, async host => {
    await fill(host);
    await click(button(host, "预览凭证交付"));
    const submit = host.querySelector("[data-action=submit-delivery]");
    for (const confirm of submit.closest("section").querySelectorAll("input[type=checkbox]")) await click(confirm);
    assert.equal(submit.disabled, false);
    const clock = Date.now;
    try {
      Date.now = () => deadline;
      await click(submit);
    } finally {
      Date.now = clock;
    }
    assert.deepEqual(writes.map(row => row.kind), ["required.preview"]);
    assert.deepEqual(oldCommands(calls), []);
  });
});

test("G15-B G17 no ordinary or protected submission when the grant is unusable, the group or item changed, or no proof was disclosed", async () => {
  for (const [key, value] of [
    ["/items/I/checks", { ...protectedItem, item_revision: "J6" }], ["/items/I/checks", { ...protectedItem, protected: false }],
    ["/check-groups/G3", { ...group, X: "X9" }], ["/check-groups/G3", { ...group, bound: false }],
    ["/check-groups/G3", { ...group, proof_ref: undefined }], ["/check-groups/G3/proofs/P3", { ...proof, applicable: false }],
    ["/check-groups/G3/proofs/P3", { ...proof, expires_at: "2020-01-01T01:00:00Z" }],
    ["/check-groups/G3/proofs/P3", { ...proof, projection: null }],
  ]) {
    const { next, writes, calls } = prep();
    next.set(key, value);
    await mount(openItem, async host => {
      assert.ok(!findButton(host, "预览交付"));
      assert.equal(enabled(host, "预览凭证交付"), false);
      assert.deepEqual(oldCommands(calls), []);
      assert.deepEqual(writes, []);
    });
  }
});

test("G17 lost confirmation, wrong manifest version, proof, body, audience, expiration or preview always require fresh review", async () => {
  for (const replacement of [
    { preview_id: "PV1", expires_at: expires }, { ...deliveryPreview, confirmation: { ...deliveryPreview.confirmation, manifest_version: 1 } },
    { ...deliveryPreview, confirmation: { ...deliveryPreview.confirmation, audience: [audience[0], { ...audience[1], term_id: "other" }, audience[2]] } },
    ...[{ proof_ref: "OLD" }, { summary: "other" }, { submit_until: "2020-01-01T00:00:00Z" }, { projection: { ...projection, policy_ref: "OLD" } }]
      .map(change => ({ ...deliveryPreview, disclosure: { ...deliveryPreview.disclosure, ...change } })),
  ]) {
    const { results, writes } = prep();
    results.set("required.preview", replacement);
    await mount(openItem, async host => {
      await fill(host);
      await click(button(host, "预览凭证交付"));
      assert.ok(!host.querySelector("[data-action=submit-delivery]"));
      assert.equal(writes.length, 1);
    });
  }
});

test("G16 mandatory contributions create only through the protected command with original excerpts, version and purpose", async () => {
  const { writes, calls } = withParts();
  await mount(openItem, async host => {
    await fill(host);
    assert.equal(enabled(host, "预览凭证交付"), false);
    await click(field(host, "Pass"));
    await type(field(host, "选段用途"), selection.purpose);
    await click(button(host, "保存汇总稿"));
    assert.deepEqual(writes, [{ kind: "required.assembly", target: { item_id: "I" }, condition: "J7",
      input: { proof_ref: "P3", draft: combined } }]);
    assert.deepEqual(oldCommands(calls), []);
  });
});

test("G16 G17 requests and changes use A, never content revision, and re-consent on replacement", async () => {
  for (const op of ["consent","edit","replace","withheld"]) {
    const { writes, calls } = withParts(op === "consent" ? proposed : op === "replace" || op === "withheld"
      ? { ...frozen, proof_ref: "OLD", applicable: false, projection: op === "withheld" ? null : projection, draft: null, permitted: false } : frozen);
    await mount(openItem, async host => {
      await click(button(host, "载入汇总稿"));
      assert.ok(host.textContent.includes("ab86980"));
      if (op === "consent") {
        await click(field(host, /核对了选段、用途/));
        await click(button(host, "按此证明征求许可"));
        assert.deepEqual(writes, [{ kind: "required.consent", target: { draft_id: "A1" }, condition: "A4", input: { proof_ref: "P3" } }]);
      } else {
        const summary = op === "edit" ? "Edited" : draft.summary;
        if (op === "edit") await type(host.querySelector("textarea[name=summary]"), summary);
        assert.equal(enabled(host, "预览凭证交付"), false);
        assert.equal(enabled(host, "保存汇总稿"), false);
        await click(field(host, /确认原有许可将失效/));
        await click(button(host, "保存汇总稿"));
        assert.deepEqual(writes, [{ kind: "required.edit", target: { draft_id: "A1" }, condition: "A4",
          input: { draft: { ...combined, draft: { ...draft, summary } }, proof_ref: "P3" } }]);
      }
      assert.deepEqual(oldCommands(calls), []);
    });
  }
});

test("G17 consent order, expiry, full coverage, current J and unmodified server draft are rechecked before preview", async () => {
  for (const change of [null, { permitted: false }, { applicable: false }, { J: "J8" }, { draft: null }, { draft: { ...approved, summary: "changed" } },
    { draft: { ...approved, extensions: { assembly: { ...submission, inclusion_refs: [{ id: "other", version: 3 }] } } } },
    { inclusions: [{ ...frozen.inclusions[0], state: "revoked" }] }, { submit_until: "2020-01-01T00:00:00Z" }, { inclusions: [] }]) {
    const { writes } = withParts({ ...frozen, ...change });
    await mount(openItem, async host => {
      const load = findButton(host, "载入汇总稿");
      if (load) await click(load);
      assert.ok(!findButton(host, "预览交付"));
      if (change) {
        assert.equal(enabled(host, "预览凭证交付"), false);
        assert.deepEqual(writes, []);
      } else {
        await click(button(host, "预览凭证交付"));
        assert.deepEqual(writes[0]?.input, { draft: approved, proof_ref: "P3" });
      }
    });
  }
});

test("G16 the original author can decline on loss of proof but can agree only to the exact frozen parent disclosure", async () => {
  for (const response of [authorChecks, new Error("lost"), { ...authorChecks, version: 4 }, { ...authorChecks, content_rev: 7 },
    { ...authorChecks, submit_until: "2020-01-01T01:00:00Z" }, { ...authorChecks, projection: null }]) {
    const { original, next, calls, caps } = prep({ extensions: ["parts"] });
    caps.allowed_actions.push("inclusion.agree","inclusion.decline","inclusion.revoke");
    next.set("/inclusions/K11/requirements", response);
    original.set("/inclusions?view=mine", page({ ...assembly.inclusions[0], part_id: undefined, state: "proposed" }));
    original.set("/inclusions/K11", authorEntry);
    await mount(() => h(WorkProvider, { locale: "zh" }, h(PersonalPermissions, { inclusionId: "K11" })), async host => {
      assert.ok(button(host, "拒绝选入"));
      if (response === authorChecks) {
        assert.match(host.textContent, /ab86980/);
        assert.match(host.textContent, /Quality checks/);
        const agree = button(host, "同意选入");
        assert.equal(agree.disabled, true);
        await click(field(host, /我只同意|我同意|本次|仅同意/));
        assert.equal(agree.disabled, false);
      } else assert.ok(!findButton(host, "同意选入"));
      assert.deepEqual(oldCommands(calls), []);
    });
  }
});

test("G18 V11 single and unanimous approval require the exact frozen projection, per-seat version and all criteria", async () => {
  for (const q of [review, round]) {
    const { next, results, writes, calls, reads } = prep({ extensions: ["consensus"] });
    next.set("/items/I/checks", forReview(q));
    const single = q === review;
    const kind = single ? "required.decide" : "required.vote";
    results.set(kind, single ? { outcome: "accepted", decision_ref: "D4" } : { recorded: true });
    await mount(reviewAs(q), async host => {
      assert.match(host.textContent, /ab86980/);
      assert.match(host.textContent, /Network was excluded/);
      const submit = button(host, single ? "签收 V2" : "投票同意 V2");
      assert.equal(submit.disabled, true);
      await click(field(host, /失败项附复测结论/));
      assert.equal(submit.disabled, true);
      await click(field(host, /覆盖三个仓/));
      await click(submit);
      assert.deepEqual(writes, [{ kind, target: single ? accept.target : { item_id: "I", round_id: "R2" },
        condition: single ? "J16" : "V1", input: { base: q.base, proof_ref: "P3", decision: accept.input.decision } }]);
      assert.ok(!reads.some(r => /connections|runs|check-groups/.test(r)));
      assert.deepEqual(oldCommands(calls), []);
      if (!single) assert.match(host.textContent, /已记录本人意见/);
    });
  }
});

test("G18 G19 seat mismatch, corrected disclosure, missing details, already voted or reused execution manifest never enable a decision", async () => {
  const baseRead = forReview(round);
  for (const response of [{ ...baseRead, review: null },
    ...[{ V: "V2" }, { voted: true }, { proof_ref: "P4" }, { base: { ...round.base, seat_term: "T-D" } },
      { findings: [...findings].reverse() }, { allowed_actions: [] }, { projection: { ...projection, result: "unknown" } }]
      .map(change => ({ ...baseRead, review: { ...baseRead.review, ...change } })),
    ...[{ corrected: true, corrected_at: "2026-12-24T00:00:00Z", projection: null }, { manifest_ref: "EXM" }, { proof_ref: "P4" }]
      .map(change => ({ ...baseRead, attestations: [{ ...historical, ...change }] }))]) {
    const { next, calls } = prep({ extensions: ["consensus"] });
    next.set("/items/I/checks", response);
    await mount(reviewAs(round), async host => {
      assert.ok(host.textContent.includes(review.summary));
      assert.ok(!findButton(host, "投票同意 V2"));
      assert.ok(!findButton(host, "退修 V2"));
      assert.deepEqual(oldCommands(calls), []);
      if (response.attestations[0].corrected) assert.match(host.textContent, /已更正/);
    });
  }
});

test("G18 a narrowed seat only offers revision and still enforces affected criteria and reason", async () => {
  for (const q of [review, round]) {
    const { next, writes, calls } = prep({ extensions: ["consensus"] });
    const checked = forReview(q);
    checked.review.allowed_actions = ["request_changes"];
    next.set("/items/I/checks", checked);
    await mount(reviewAs(q), async host => {
      assert.ok(!findButton(host, /^(签收|投票同意) V2$/));
      assert.ok(button(host, "退修 V2").disabled);
      await click(field(host, /覆盖三个仓/));
      assert.ok(button(host, "退修 V2").disabled);
      await type(host.querySelector("textarea"), "Need evidence");
      await click(button(host, "退修 V2"));
      assert.equal(writes[0]?.input.decision.outcome, "changes_requested");
      assert.deepEqual(oldCommands(calls), []);
    });
  }
});

test("G18 changes require a reason and the affected criteria, preserving the original decision rules", async () => {
  const { next, writes } = prep();
  next.set("/items/I/checks", forReview(review));
  await mount(reviewAs(review), async host => {
    await click(field(host, "退修"));
    await click(field(host, /覆盖三个仓/));
    assert.equal(enabled(host, "退修 V2"), false);
    await type(host.querySelector("textarea"), "Missing documents");
    await click(button(host, "退修 V2"));
    assert.deepEqual(writes[0]?.input, { base: review.base, proof_ref: "P3", decision: {
      outcome: "changes_requested", criterion_ids: ["K1"], reason: "Missing documents",
    } });
  });
});
