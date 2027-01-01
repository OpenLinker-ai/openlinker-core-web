import assert from "node:assert/strict";
import test from "node:test";
import { expires } from "./collaboration-extensions-fixtures.mjs";
import { scenario, mount, click, button, field, type, findButton, owned, oldCommands } from "./collaboration-next-checks-harness.mjs";
import { setup, openItem, openOffer, configure, publication, policyPreview, coordination, requirements, eligibility,
  connection, connections, plain, trackDisplay } from "./collaboration-next-checks-fixtures.mjs";

const policyCase = options => {
  const s = scenario(options);
  setup(s.next);
  s.original.set("/items/I", owned);
  s.results.set("required.policy", policyPreview);
  s.results.set("required.publish", { item_id: "I", group_id: "G3", revision: "J8" });
  return s;
};

test("G16 G17 each of the four original role combinations binds publication, brief and coordination through both writes", async () => {
  for (const [index, choice] of [publication, { ...publication, initial_reviewer: "pending" },
    { ...publication, initial_reviewer: "pending", policy: "independent" },
    { ...publication, initial_reviewer: "pending", policy: "independent", mode: "self" }].entries()) {
    const { reads, calls, writes } = policyCase();
    await mount(openItem, async host => {
      await click(field(host, /交付必须附回归证明/));
      await click(host.querySelectorAll("input[name=policy]")[index]);
      await configure(host);
      assert.doesNotMatch(host.textContent, /SECRET/);
      assert.ok(reads.includes("/connections?purpose=configure"));
      await click(button(host, "预览交付约定"));
      assert.deepEqual(writes, [{ kind: "required.policy", target: { item_id: "I" }, condition: "J7", input: {
        connection_ref: "C1", targets: ["T1"], rule_ref: "R1", provider_ref: "P1", disclosure_ref: "S1", publication: choice, coordination,
      } }]);
      for (const text of ["Review-1","main","test-all","Build","linux-2026","Combined suite","Cost centre B","USD","actual-commit","额外提交","24","3","不可更改"]) {
        assert.ok(host.textContent.includes(text), text);
      }
      const submit = button(host, "按此约定发布");
      assert.equal(submit.disabled, true);
      await click(field(host, /我已核对交付约定/));
      await click(submit);
      assert.deepEqual(writes[1], { kind: "required.publish", target: { item_id: "I" }, condition: "J7", input: {
        preview_ref: "PP", publication: choice, coordination,
      } });
      assert.deepEqual(oldCommands(calls), []);
    });
  }
});

test("G16 a request needs configuration only, self also needs execution, changing seats or role drops the prior preview", async () => {
  const { next, calls, writes } = policyCase({ extensions: ["consensus"] });
  next.set("/connections?purpose=configure", { ...connections, items: [{ ...connection, purposes: ["configure"] }] });
  await mount(openItem, async host => {
    await click(field(host, /交付必须附回归证明/));
    await configure(host);
    await click(button(host, "预览交付约定"));
    assert.ok(button(host, "按此约定发布"));
    await type(field(host, /验收席|验收人数/), "3");
    assert.ok(!findButton(host, "按此约定发布"));
    await configure(host);
    await click(button(host, "预览交付约定"));
    assert.deepEqual(writes.at(-1).input.publication.extensions, { review_mode: "unanimous", reviewer_count: 3, owner_slot: "R1" });
    await click(host.querySelectorAll("input[name=policy]")[3]);
    assert.ok(!findButton(host,"按此约定发布"));
    assert.doesNotMatch(host.textContent, /My installation/);
    assert.deepEqual(oldCommands(calls), []);
  });
});

test("G16 one-time policy disclosure, expiry, exact targets and time boundaries fail closed", async () => {
  for (const preview of [{ preview_ref: "PP", expires_at: expires }, { ...policyPreview, expires_at: "2020-01-01T01:00:00Z" },
    { ...policyPreview, display: { ...policyPreview.display, targets: [{ alias: "other", branch: "main" }] } },
    { ...policyPreview, display: { ...policyPreview.display, common_end: "2098-11-09T05:00:00Z" } }]) {
    const { results, writes } = policyCase();
    results.set("required.policy", preview);
    await mount(openItem, async host => {
      await click(field(host, /交付必须附回归证明/));
      await configure(host);
      await click(button(host, "预览交付约定"));
      assert.ok(!findButton(host, "按此约定发布"));
      assert.equal(writes.length, 1);
    });
  }
});

test("G07 F-bound eligibility only accepts the verified offer, never a raw reference or the legacy path", async () => {
  const { next, results, calls, writes } = scenario();
  setup(next);
  results.set("required.eligibility", eligibility);
  results.set("required.take", { item_id: "I", term_id: "T-B" });
  await mount(openOffer, async host => {
    assert.ok(!findButton(host, "确认接手"));
    assert.ok(!findButton(host, "接手并遵守约定"));
    assert.ok(button(host, /拒绝|谢绝|放弃|婉拒/));
    await type(field(host, /本人连接/), "C1");
    await click(button(host, "核验接手资格"));
    assert.deepEqual(writes, [{ kind: "required.eligibility", target: { offer_id: "F4" }, condition: "F3", input: { connection_ref: "C1" } }]);
    const accept = button(host, "接手并遵守约定");
    assert.equal(accept.disabled, true);
    await click(field(host, /接手仅取得/));
    await click(accept);
    assert.deepEqual(writes[1], { kind: "required.take", target: { offer_id: "F4" }, condition: "F3",
      input: { eligibility_ref: "EL1", acceptance: { slot: "L", brief_ref: "B", effects_ref: "EF4" } } });
    assert.ok(globalThis.destination?.includes("I"));
    assert.deepEqual(oldCommands(calls), []);
  });
});

test("G07 a partial or unrecognised disclosure never grants eligibility or exposes ordinary acceptance", async () => {
  for (const bad of [{}, ...[{ target_count: 9 }, { checks: undefined }, { reviews: undefined }, { suites: [] },
    { environment: "" }, { attempt_limit: 4 }, { proof_seconds: 0 }].map(delta => ({ ...requirements.requirements, ...delta }))]) {
    const { next, calls, writes } = scenario();
    setup(next);
    next.set("/offers/F4/requirements", { ...requirements, requirements: bad });
    await mount(openOffer, async host => {
      assert.ok(!findButton(host, "核验接手资格"));
      assert.ok(!findButton(host, "确认接手"));
      assert.ok(findButton(host, /拒绝|谢绝|放弃|婉拒/));
      assert.deepEqual(writes, []);
      assert.deepEqual(oldCommands(calls), []);
    });
  }
});

test("G07 changes of connection or eligibility and losing permission never downgrade to ordinary acceptance", async () => {
  for (const mode of ["change","expired","disallowed"]) {
    const { next, results, writes, calls } = scenario({ allowed: mode === "disallowed" ? [] : undefined });
    setup(next);
    next.set("/offers/F4/requirements", requirements);
    next.set("/connections?purpose=execute", { ...connections, items: [connection, { ...connection, connection_ref: "C2", label: "Other" }] });
    results.set("required.eligibility", mode === "expired" ? { ...eligibility, expires_at: "2020-01-01T01:00:00Z" } : eligibility);
    await mount(openOffer, async host => {
      if (mode !== "disallowed") {
        await type(field(host, /本人连接/), "C1");
        await click(button(host, "核验接手资格"));
        if (mode === "change") {
          assert.ok(button(host, "接手并遵守约定"));
          await type(field(host, /本人连接/), "C2");
        }
      }
      assert.ok(!findButton(host, "接手并遵守约定"));
      assert.ok(!findButton(host, "确认接手"));
      assert.ok(!writes.some(w => w.kind === "required.take"));
      assert.deepEqual(oldCommands(calls), []);
    });
  }
});

test("G01 G08 tracking requires a qualified lead, ordered selection, review and J, and keeps standard delivery", async () => {
  const { next, results, writes, calls } = scenario();
  setup(next);
  next.set("/items/I/checks", plain);
  results.set("tracking.preview", { preview_ref: "TP", expires_at: expires, display: trackDisplay });
  results.set("tracking.create", { group_id: "G1", revision: 1 });
  await mount(openItem, async host => {
    assert.ok(button(host, "预览交付"));
    await click(button(host, "新增个人跟踪"));
    await configure(host, false);
    for (let i = 2; i <= 8; i++) await click(field(host, new RegExp("Review-" + i + " ")));
    assert.equal(field(host, /Review-9 /).disabled, true);
    for (let i = 2; i <= 8; i++) await click(field(host, new RegExp("Review-" + i + " ")));
    await click(button(host, "预览跟踪"));
    assert.deepEqual(writes, [{ kind: "tracking.preview", target: { item_id: "I" }, condition: "J7",
      input: { connection_ref: "C1", targets: ["T1"], rule_ref: "R1" } }]);
    assert.match(host.textContent, /test-all/);
    await click(button(host, "确认开始跟踪"));
    assert.deepEqual(writes[1], { kind: "tracking.create", target: { item_id: "I" }, condition: "J7", input: { preview_ref: "TP" } });
    assert.ok(!findButton(host, "开始回归"));
    assert.deepEqual(oldCommands(calls), []);
  });
});
