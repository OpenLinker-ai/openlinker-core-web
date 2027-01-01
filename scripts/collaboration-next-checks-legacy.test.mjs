import assert from "node:assert/strict";
import test from "node:test";
import { review } from "./collaboration-harness.mjs";
import { item, page, child, file } from "./collaboration-extensions-fixtures.mjs";
import {
  h, act, scenario, mount, click, button, field, findButton, deferred, offer, owned, originalView, oldCommands,
  WorkProvider, ReviewPanel, History,
} from "./collaboration-next-checks-harness.mjs";

const openOffer = () => originalView("offer", { offerId: "F4" });
const openItem = () => originalView("item", { itemId: "I" });
const openReview = () => h(WorkProvider, { locale: "zh" }, h(ReviewPanel, { review }));

test("G07 V09 verified lead cannot fall back to the ordinary accept path while discovery or the exact F is unconfirmed", async () => {
  for (const condition of [undefined, new Error("offline"), { F: "F2", required: false }, { F: "F3" }, { F: "F3", required: true }]) {
    const { next, calls, reads, writes } = scenario();
    if (condition === undefined) globalThis.checksPanel = undefined;
    else next.set("/offers/F4/requirements", condition);
    await mount(openOffer, async host => {
      assert.ok(host.textContent.includes(offer.brief.title));
      assert.ok(!findButton(host, "确认接手"));
      assert.ok(button(host, /拒绝|谢绝|放弃|婉拒/));
      if (condition !== undefined) assert.ok(reads.includes("/offers/F4/requirements"));
      assert.deepEqual(oldCommands(calls), []);
      assert.deepEqual(writes, []);
    });
  }
});

test("G16 ordinary lead after a matching requirements read, a reviewer and a legacy-only site keep the original offer path", async () => {
  for (const mode of ["ordinary", "reviewer", "legacy"]) {
    const { original, next, reads } = scenario();
    if (mode === "legacy") globalThis.checksPanel = null;
    if (mode === "reviewer") original.set("/offers/F4", { ...offer, slot: "R1", effects: { ...offer.effects, slot: "R1" } });
    next.set("/offers/F4/requirements", { F: "F3", required: false, requirements: null });
    await mount(openOffer, async host => {
      assert.equal(button(host, "确认接手").disabled, true);
      await click(field(host, /接手仅取得/));
      assert.equal(button(host, "确认接手").disabled, false);
      assert.equal(reads.includes("/offers/F4/requirements"), mode === "ordinary");
    });
  }
});

test("H01 a late unprotected invitation response cannot enable a new version", async () => {
  const { next, original, calls } = scenario();
  const late = deferred();
  next.set("/offers/F4/requirements", () => late.promise);
  await mount(openOffer, async (host, render) => {
    assert.ok(!findButton(host, "确认接手"));
    original.set("/offers/F4", { ...offer, version: 4, effects_ref: "EF5" });
    next.set("/offers/F4/requirements", { F: "F4", required: true });
    await act(async () => {
      globalThis.checksPanel = { ...globalThis.checksPanel, epoch: 2 };
      late.resolve({ F: "F3", required: false, requirements: null });
    });
    await render();
    assert.ok(!findButton(host, "确认接手"));
    assert.deepEqual(oldCommands(calls), []);
  });
});

test("V08 G16 only an eligible ordinary parent draft exposes a choice before publication", async () => {
  for (const kind of ["parent", "child", "unsupported"]) {
    const { original, calls, writes } = scenario({ allowed: kind === "unsupported" ? [] : ["required.policy", "required.publish"] });
    original.set("/items/I", kind === "child" ? { ...owned, child } : owned);
    await mount(openItem, async host => {
      assert.ok(button(host, "发布事项"));
      if (kind === "parent") {
        await click(field(host, /交付必须附回归证明/));
        assert.ok(!findButton(host, "发布事项"));
        await click(field(host, /普通交付/));
        assert.ok(button(host, "发布事项"));
      } else assert.doesNotMatch(host.textContent, /交付必须附回归证明/);
      assert.deepEqual(writes, []);
      assert.deepEqual(oldCommands(calls), []);
    });
  }
});

test("G15 G17 unavailable or protected checks never mount the ordinary assembly or delivery path", async () => {
  for (const value of [new Error("offline"), {}, { required: true, item_id: "I", groups: [] }, { required: false, item_id: "wrong", groups: [] }]) {
    const { next, reads, calls } = scenario();
    next.set("/items/I/checks", value);
    await mount(openItem, async host => {
      assert.ok(host.textContent.includes(item.title));
      assert.ok(!findButton(host, "预览交付"));
      assert.ok(!host.querySelector("[data-action=submit-delivery]"));
      assert.ok(reads.includes("/items/I/checks"));
      assert.deepEqual(oldCommands(calls), []);
    });
  }
});

test("V11 G19 unknown proof or seat state cannot issue an old decision but keeps the authorized original material", async () => {
  const { next, calls, writes } = scenario();
  next.set("/items/I/checks", new Error("unreachable"));
  await mount(openReview, async host => {
    assert.ok(host.textContent.includes(review.summary));
    assert.ok(!findButton(host, "签收 V2"));
    assert.ok(!host.querySelector("input[name=decision]"));
    assert.deepEqual(oldCommands(calls), []);
    assert.deepEqual(writes, []);
  });
});

test("W2 G18 G22 loss of access to the comparison keeps this version without the other version's text or identifiers", async () => {
  const { original } = scenario();
  globalThis.checksPanel = null;
  original.set("/items/I/deliveries", page({ delivery_id: "D1", version: 1, status: "changes_requested" },
    { delivery_id: "D2", version: 2, status: "pending" }));
  original.set("/items/I/deliveries/D2", review);
  original.set("/items/I/deliveries/D2?compare_to=D1", null);
  await mount(() => h(WorkProvider, { locale: "zh" }, h(History, { item, selected: { type: "delivery", id: "D2" } })), async host => {
    assert.ok(host.textContent.includes(review.summary));
    await click(button(host, "对比版本"));
    assert.ok(host.textContent.includes(review.summary));
    assert.match(host.textContent, /仅显示当前版本/);
    assert.doesNotMatch(host.textContent, /SECRET/);
  });
});

test("W2 the version comparison only offers earlier versions and distinguishes changed evidence and criteria", async () => {
  const { original } = scenario();
  globalThis.checksPanel = null;
  original.set("/items/I/deliveries", page(...[1,2,3].map(version => ({ delivery_id: "D" + version, version, status: "pending" }))));
  original.set("/items/I/deliveries/D2", review);
  original.set("/items/I/deliveries/D2?compare_to=D1", { ...review, compare_to: {
    ...review, review_id: "Q1", base: { ...review.base, delivery_id: "D1", version: 1 }, summary: "Previous summary",
    status: "changes_requested", files: [file], decision: { outcome: "changes_requested", reason: "Inspect the report", criterion_ids: ["K1"] },
    brief: { ...review.brief, criteria: [{ id: "K1", text: "Previous criterion" }, review.brief.criteria[1]] },
    findings: [{ ...review.findings[0], evidence: "Previous evidence" }, review.findings[1]],
  } });
  await mount(() => h(WorkProvider, { locale: "en" }, h(History, { item, selected: { type: "delivery", id: "D2" } })), async host => {
    assert.equal([...host.querySelectorAll("button")].filter(n => n.textContent === "Compare versions").length, 1);
    await click(button(host, "Compare versions"));
    for (const text of ["Previous summary", "Previous criterion", "Previous evidence", review.summary, file.name, "Inspect the report"]) {
      assert.ok(host.textContent.includes(text));
    }
  });
});
