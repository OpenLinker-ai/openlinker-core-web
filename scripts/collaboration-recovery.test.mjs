import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { examplePage, fixture, json, loadSources, ticket } from "./collaboration-harness.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.workSession;",
  "next/link": 'import React from "react"; export default ({prefetch,children,...props})=>React.createElement("a",props,children);',
});
const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://web.example.test/my/collaboration", pretendToBeVisual: true,
});
for (const key of ["window", "self", "document", "location", "history", "navigator", "HTMLElement", "Event", "sessionStorage", "localStorage"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { WorkProvider, useWork } = await import("@/components/collaboration/context");
const { receiptStore, clearReceipts } = await import("@/lib/collaboration/recovery");
const { collaborationMessages: messages } = await import("@/messages/collaboration");

const active = { data: { jwt: "private-token", user: { id: "self" } }, status: "authenticated" };
const caps = {
  schema: 1, account_ref: "self", deployment: "site", login_version: 3,
  mode: "on", features: ["items"], allowed_actions: ["item.cancel"],
  intent_window: "window", window_expires_at: "2099-01-01T00:00:00Z",
};
const open = (intent_id, op_ref) => ({
  ...ticket, kind: "item.cancel", intent_id, op_ref, retain_until: "2099-01-02T00:00:00Z",
});
const existing = "ol:work:pending:" + JSON.stringify(["site", "self", 3, "work"]);
const click = button => act(async () => button.click());
function button(host, label) {
  const value = [...host.querySelectorAll("button")].find(el => el.textContent.trim() === label);
  assert.ok(value, "expected button " + label);
  return value;
}
function Work() {
  const { run, busy } = useWork();
  return h("div", {}, ["A", "B", "C"].map(key => h("button", {
    key, disabled: busy, onClick: () => run({
      kind: "item.cancel", target: { item_id: "private-target-" + key }, condition: "J47",
      input: { owner_term: "private-term", reason: "private-body" },
    }),
  }, key)));
}
async function scenario(reply, exercise, locale = "zh") {
  globalThis.workSession = active;
  const { sender, calls } = fixture(call => {
    if (call.path.endsWith("/openlinker.json")) return json({ features: { work_items: "on" } });
    if (call.path.endsWith("/capabilities")) return json(caps);
    return reply(call);
  });
  globalThis.fetch = sender;
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  let turn = 0;
  const remount = () => act(async () => root.render(h(WorkProvider, { locale, key: ++turn }, h(Work))));
  try {
    await remount();
    await exercise(host, remount, calls, messages[locale]);
  } finally {
    await act(async () => root.unmount());
    clearReceipts();
    host.remove();
  }
}
function onlyReferences() {
  const all = JSON.stringify(sessionStorage);
  assert.doesNotMatch(all, /private-|J47|one-use|Bearer|applicant|reason/);
  assert.equal(localStorage.length, 0);
  for (let i = 0; i < sessionStorage.length; i++) {
    const value = JSON.parse(sessionStorage.getItem(sessionStorage.key(i)));
    for (const ref of Array.isArray(value) ? value : [value]) {
      assert.ok(Object.keys(ref).every(k => ["intent_id", "op_ref", "kind", "create_id", "admit_until", "retain_until"].includes(k)));
    }
  }
  return all;
}

test("an unissued intent survives reload and empty checks, allowing a separate target without another submission", async () => {
  let original;
  let discovered = false;
  await scenario(call => {
    if (call.path.endsWith("/operations")) {
      if (!original) {
        original = call.body.intent_id;
        throw Error("offline before receipt");
      }
      return json({ ...open(call.body.intent_id, "OP-B"), key: "one-use" }, 201);
    }
    if (call.path.includes("/operations?")) {
      assert.equal(new URL(call.path, location.origin).searchParams.get("intent_id"), original);
      return json({ ...examplePage, items: discovered ? [open(original, "OP-A")] : [] });
    }
    if (call.path.endsWith("/OP-A/settle")) return json({ ...open(original, "OP-A"), state: "closed_unused" });
    if (call.path.endsWith("/private-target-B/cancel")) {
      return json({ schema: 1, op_ref: "OP-B", kind: "item.cancel", state: "committed", replayed: false, result: { outcome: "canceled" } });
    }
    return json({}, 404);
  }, async (host, remount, calls, copy) => {
    await click(button(host, "A"));
    assert.ok(onlyReferences().includes(original));
    await remount();
    await click(button(host, copy.openTicket));
    assert.ok(host.textContent.includes(copy.pending));
    assert.ok(host.textContent.includes(original));
    assert.ok(!host.textContent.includes(copy.restoreIssue));
    assert.ok(!host.textContent.includes(copy.settle));
    assert.equal(button(host, "A").disabled, true);
    await click(button(host, copy.deferCheck));
    assert.equal(button(host, "B").disabled, false);
    await click(button(host, "B"));
    assert.ok(host.textContent.includes("OP-B"));
    assert.ok(host.textContent.includes(original));
    assert.ok(onlyReferences().includes(original));
    assert.equal(calls.filter(call => call.method === "POST").length, 3);
    assert.equal(calls.filter(call => call.path.endsWith("/private-target-A/cancel")).length, 0);
    discovered = true;
    await click(button(host, copy.openTicket));
    assert.ok(host.textContent.includes("OP-A"));
    await click(button(host, copy.settle));
    assert.equal(calls.filter(call => call.path.endsWith("/OP-A/settle")).length, 1);
    assert.ok(!host.textContent.includes(copy.pending));
    assert.equal(sessionStorage.length, 0);
  });
});

test("multiple unknown operations remain individually recoverable after reload and settling one cannot clear another", async () => {
  const issued = [];
  let first = "";
  await scenario(call => {
    if (call.path.endsWith("/operations")) {
      issued.push(call.body);
      if (!first) {
        first = call.body.intent_id;
        throw Error("offline");
      }
      return json({ ...open(call.body.intent_id, "OP-B"), key: "one-use" }, 201);
    }
    if (call.path.includes("/operations?")) return json(examplePage);
    if (call.path.endsWith("/OP-B/settle")) return json({ ...open(issued[1].intent_id, "OP-B"), state: "closed_unused" });
    return new Response(null, { status: 204 });
  }, async (host, remount, calls, copy) => {
    await click(button(host, "A"));
    await click(button(host, copy.deferCheck));
    await click(button(host, "A"));
    assert.equal(issued.length, 1);
    assert.equal(button(host, "B").disabled, true);
    await click(button(host, copy.deferCheck));
    await click(button(host, "B"));
    assert.equal(issued.length, 2);
    const saved = onlyReferences();
    assert.ok(saved.includes(first));
    assert.ok(saved.includes("OP-B"));
    await remount();
    assert.ok(host.textContent.includes(first) && host.textContent.includes("OP-B"));
    assert.equal([...host.querySelectorAll("button")].filter(b => b.textContent === copy.settle).length, 1);
    await click(button(host, copy.settle));
    assert.ok(onlyReferences().includes(first) && !onlyReferences().includes("OP-B"));
    assert.ok(host.textContent.includes(first));
    assert.equal(calls.filter(call => call.path.endsWith("/settle")).length, 1);
    assert.equal(issued.length, 2);
  }, "en");
});

test("storage denial preserves separate references in the active tab and logout clears the fallback", async () => {
  const storage = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, get() { throw Error("disabled"); } });
  try {
    const intents = [];
    await scenario(call => {
      if (call.path.endsWith("/operations")) {
        intents.push(call.body.intent_id);
        throw Error("offline");
      }
      return json(examplePage);
    }, async (host, remount, calls, copy) => {
      await click(button(host, "A"));
      await click(button(host, copy.deferCheck));
      await click(button(host, "B"));
      await remount();
      assert.equal(intents.length, 2);
      for (const id of intents) assert.ok(host.textContent.includes(id));
      assert.equal(localStorage.length, 0);
      globalThis.workSession = { data: null, status: "unauthenticated" };
      await remount();
      globalThis.workSession = active;
      await remount();
      assert.ok(!host.textContent.includes(copy.pending));
      assert.equal(calls.filter(call => call.method === "POST").length, 2);
    });
  } finally {
    Object.defineProperty(globalThis, "sessionStorage", storage);
  }
});

test("legacy receipts retain scope, invalid rows cannot discard valid siblings and forgetting one is exact", () => {
  try {
    const ref = { intent_id: "window.first", kind: "item.cancel" };
    sessionStorage.setItem(existing, JSON.stringify(ref));
    const store = receiptStore(caps, false);
    assert.deepEqual(store.read(), [ref]);
    const second = { ...ref, intent_id: "window.second", op_ref: "OTHER" };
    store.remember({ ...second, request: "private-body" });
    onlyReferences();
    assert.deepEqual(store.read().map(row => row.intent_id).sort(), [ref.intent_id, second.intent_id]);
    for (const patch of [{ login_version: 4 }, { account_ref: "another" }, { deployment: "another" }]) {
      assert.deepEqual(receiptStore({ ...caps, ...patch }, false).read(), []);
    }
    assert.deepEqual(receiptStore(caps, true).read(), []);
    sessionStorage.setItem(existing, JSON.stringify([
      ref, { ...ref, key: "private-key" }, second, { ...ref, kind: "access.end" },
      { ...ref, intent_id: "window.expired", retain_until: "2001-01-01T00:00:00Z" },
    ]));
    store.forget(second.intent_id);
    assert.deepEqual(store.read(), [ref]);
    onlyReferences();
    store.forget(ref.intent_id);
    assert.equal(sessionStorage.length, 0);
  } finally {
    clearReceipts();
  }
});

test("an ambiguous lookup cannot authorize settlement or move the waiting intent to another ticket", async () => {
  let original;
  let multiple = false;
  await scenario(call => {
    if (call.path.endsWith("/operations")) {
      original = call.body.intent_id;
      throw Error("offline");
    }
    if (call.path.includes("/operations?")) {
      const other = open("window.other", "OP-WRONG");
      return json({ ...examplePage, items: multiple ? [open(original, "OP-SHADOW"), other] : [other] });
    }
    return json({}, 404);
  }, async (host, remount, calls, copy) => {
    await click(button(host, "A"));
    await remount();
    await click(button(host, copy.openTicket));
    multiple = true;
    await click(button(host, copy.openTicket));
    assert.ok(host.textContent.includes(original));
    assert.ok(!host.textContent.includes(copy.settle));
    assert.doesNotMatch(onlyReferences(), /OP-WRONG|OP-SHADOW/);
    assert.equal(calls.filter(call => call.method === "POST").length, 1);
  });
});
