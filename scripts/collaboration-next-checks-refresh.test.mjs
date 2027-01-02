import assert from "node:assert/strict";
import test from "node:test";
import { act, click, h, mounted, waitFor } from "./collaboration-next-dom.mjs";
import { capability, prefix } from "./collaboration-next-fixtures.mjs";
import { examplePage, json, review } from "./collaboration-harness.mjs";
import { expires, item, work } from "./collaboration-extensions-fixtures.mjs";

const { WorkApp } = await import("@/components/collaboration/app");
const original = "/api/v1/collaboration";
const path = prefix + "/items/I/checks";
const unavailable = /暂时无法核对当前状态/;
const buttons = (host, label) => [...host.querySelectorAll("button")].filter(b => !b.closest("[hidden]") && b.textContent.trim() === label);
const preview = host => buttons(host, "预览交付").filter(b => !b.disabled).length;
const recheck = host => buttons(host, "重新核对");
const plain = revision => ({ item_id: "I", J: revision, item_revision: revision, required: false, protected: false,
  draft_id: null, review: null, attestations: [], items: [] });
const held = () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  return { pending, resolve };
};

async function open(check, selected) {
  const page = { revision: "J7", checks: () => json(plain(page.revision)) };
  const caps = capability();
  for (const [name, entry] of Object.entries(caps.features)) {
    if (!["desk", "handover", "snapshots", "annotations"].includes(name)) {
      Object.assign(entry, { mode: "disabled", can_read: false, allowed_kinds: [] });
    }
  }
  const v1 = { ...review, revision: "J7", review_id: "Q1", my_term: "T-B", allowed_actions: ["withdraw"],
    base: { ...review.base, delivery_id: "D1", version: 1, brief_ref: "B" } };
  await mounted(() => h(WorkApp, { locale: "zh", view: "item", itemId: "I", selected }), call => {
    if (call.path.endsWith("/openlinker.json")) return json({ features: { work_items: "on" } });
    if (call.path === prefix + "/capabilities?schema=2") return json(caps);
    if (call.path === original + "/capabilities") return json({ schema: 1, account_ref: "self", deployment: "test", mode: "on",
      features: ["items"], allowed_actions: ["delivery.preview", "delivery.submit"], intent_window: "here", window_expires_at: expires });
    const pending = selected && page.revision === "J7";
    const change = { version: 1, delivery_id: "D1", review_id: "Q1", reason: "补齐第二项", criterion_ids: ["K2"] };
    if (call.path === original + "/items/I") return json(pending ? { ...item, state: "review", review_id: "Q1" } : { ...item, revision: page.revision });
    if (call.path === original + "/items/I/work") return json({ ...work, revision: page.revision,
      may_prepare: !pending, last_change: selected && !pending ? change : null });
    if (call.path === original + "/items/I/reviews/Q1") return json(pending ? v1 : { ...v1, revision: page.revision,
      allowed_actions: [], status: "changes_requested", decision: { outcome: "changes_requested", reason: change.reason, criterion_ids: change.criterion_ids } });
    if (call.path === path) return page.checks();
    return json(examplePage);
  }, async ({ host, calls }) => {
    const reads = () => calls.filter(c => c.path === path);
    await waitFor(() => selected ? host.textContent.includes(v1.summary) && reads().length === 2 : preview(host) === 1);
    assert.equal(recheck(host).length, 1);
    await check(host, page, reads);
    assert.ok(calls.every(c => c.method === "GET"));
  }, { locale: "zh" });
}

test("G15 the original item refresh verifies the new J without showing a stale error or exposing a write", async () => {
  await open(async (host, page, reads) => {
    const next = held();
    page.revision = "J8";
    page.checks = () => next.pending;
    await click(recheck(host)[0]);
    assert.doesNotMatch(host.textContent, unavailable);
    assert.equal(recheck(host).length, 1);
    assert.equal(preview(host), 0);
    assert.equal(reads().length, 2);
    await act(async () => next.resolve(json(plain("J8"))));
    await waitFor(() => preview(host) === 1);
    assert.doesNotMatch(host.textContent, unavailable);
  });
});

test("G15 a failed check at the same J leaves one original refresh that verifies both views", async () => {
  await open(async (host, page, reads) => {
    page.checks = () => json({}, 503);
    await click(recheck(host)[0]);
    assert.equal(preview(host), 0);
    assert.match(host.textContent, unavailable);
    assert.equal(recheck(host).length, 1);
    page.checks = () => json(plain(page.revision));
    await click(recheck(host)[0]);
    await waitFor(() => preview(host) === 1);
    assert.doesNotMatch(host.textContent, unavailable);
    assert.equal(reads().length, 3);
  });
});

test("G15 late ordinary checks cannot override loss of authority or a protected item", async () => {
  await open(async (host, page, reads) => {
    const prior = held();
    page.checks = () => prior.pending;
    await click(recheck(host)[0]);
    assert.equal(preview(host), 0);
    page.revision = "J8";
    page.checks = () => json({ ...plain(page.revision), required: true, protected: true });
    await click(recheck(host)[0]);
    assert.ok(reads()[1].signal.aborted);
    await act(async () => prior.resolve(json(plain("J7"))));
    assert.equal(preview(host), 0);
    assert.equal(recheck(host).length, 1);
    assert.equal(reads().length, 3);
  });
});

test("G15 a persistent wrong item, revision or missing protection flag cannot open delivery", async () => {
  await open(async (host, page, reads) => {
    for (const reply of [{ ...plain("J7"), item_id: "other" }, plain("J6"), { ...plain("J7"), protected: undefined }]) {
      page.checks = () => json(reply);
      await click(recheck(host)[0]);
      assert.equal(preview(host), 0);
      assert.equal(recheck(host).length, 1);
      assert.match(host.textContent, unavailable);
    }
    assert.equal(reads().length, 4);
  });
});

test("G15 an assigned lead can refresh the open V1 review after changes are requested and prepare V2 in place", async () => {
  await open(async (host, page, reads) => {
    assert.equal(preview(host), 0);
    assert.ok(host.textContent.includes(review.summary));
    page.revision = "J8";
    await click(recheck(host)[0]);
    assert.doesNotMatch(host.textContent, unavailable);
    assert.equal(recheck(host).length, 1);
    assert.equal(preview(host), 1);
    assert.ok(host.textContent.includes("补齐第二项"));
    assert.ok(host.textContent.includes(review.summary));
    assert.ok([...host.querySelectorAll("h2")].some(h => !h.closest("[hidden]") && h.textContent === "交付 · V2"));
    assert.equal(reads().length, 4);
  }, { type: "review", id: "Q1" });
});

test("G15 the same displayed review rechecks its own authority when the original item refreshes", async () => {
  await open(async (host, page, reads) => {
    page.checks = () => json({}, 503);
    await click(recheck(host)[0]);
    assert.equal(reads().length, 4);
    assert.match(host.textContent, unavailable);
    assert.equal(recheck(host).length, 1);
    page.checks = () => json(plain(page.revision));
    await click(recheck(host)[0]);
    assert.equal(reads().length, 6);
    assert.doesNotMatch(host.textContent, unavailable);
    assert.equal(recheck(host).length, 1);
    assert.equal(preview(host), 0);
  }, { type: "review", id: "Q1" });
});
