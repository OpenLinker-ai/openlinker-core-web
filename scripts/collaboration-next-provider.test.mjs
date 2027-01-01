import test from "node:test";
import assert from "node:assert/strict";
import { act, button, click, event, h, mounted, session, shown, waitFor } from "./collaboration-next-dom.mjs";
import { json } from "./collaboration-harness.mjs";
import { at, capability, deskCommand, operation, prefix } from "./collaboration-next-fixtures.mjs";

const discover = prefix + "/capabilities?schema=2";
const issued = prefix + "/operations";
const component = async () => import("@/components/collaboration/next/provider");
const guard = async () => import("@/components/collaboration/next/session-guard");
const readyPanel = host => waitFor(() => host.querySelector("article"));

async function build(options = {}) {
  const { NextProvider, useNextPanel } = await component();
  const { NextSessionGuard } = await guard();
  const history = [];
  let last;
  function Probe() {
    const panel = useNextPanel();
    history.push(panel === undefined ? "unknown" : panel === null ? "legacy" : panel.epoch);
    if (!panel) return h("span", null, panel === null ? "legacy" : "unknown");
    last = panel;
    return h("article", null,
      h("span", null, "private-" + globalThis.nextSession.data?.user.id + "-" + panel.epoch),
      h("button", { disabled: panel.busy, onClick: () => panel.run(deskCommand) }, "Send"),
      h("button", { onClick: panel.refresh }, "Read again"));
  }
  const node = () => h("main", null, h(NextSessionGuard), h(NextProvider, {
    locale: globalThis.nextLocale, optional: options.optional, onCommit: options.onCommit,
  }, h(Probe)));
  return { history, node, Probe, last: () => last };
}

test("V15 legacy bridge distinguishes absent provider, in-flight discovery, 404 and transient discovery failure", async () => {
  const { history, node, Probe } = await build({ optional: true });
  const ready = Promise.withResolvers();
  await mounted(() => h(Probe), () => { throw Error(); }, async ({ host }) => assert.equal(host.textContent, "legacy"));
  await mounted(node, () => ready.promise, async ({ host }) => {
    assert.match(host.textContent, /unknown/);
    await act(async () => ready.resolve(json({}, 404)));
    assert.match(host.textContent, /legacy/);
    assert.ok(history.includes("unknown"));
  });
  let attempts = 0;
  await mounted(node, () => ++attempts > 1 ? json(capability()) : json({}, 503), async ({ host }) => {
    assert.match(host.textContent, /unknown/);
    assert.doesNotMatch(host.textContent, /legacy/);
    await event("focus");
    await readyPanel(host);
    assert.match(host.textContent, /private-me/);
    assert.equal(attempts, 2);
  });
});

test("V15 W13 hide first on logout, offline, browser cache or account change, reject late reads and never replay a click", async () => {
  const { node, last } = await build();
  const wait = Promise.withResolvers();
  await mounted(node, c => c.path === discover ? json(capability()) : wait.promise, async ({ host, calls, render }) => {
    await readyPanel(host);
    assert.match(host.textContent, /private-me/);
    const first = last();
    await click(button(host, "Send"));
    assert.equal(calls.filter(c => c.method === "POST").length, 1);
    assert.equal(sessionStorage.length, 1);
    await event("offline");
    assert.ok(first.client.signal.aborted);
    assert.doesNotMatch(host.textContent, /private-me/);
    assert.match(host.textContent, /offline/i);
    await act(async () => wait.resolve(json({ ...operation(calls[1].body), key: "must-not-be-sent" }, 201)));
    await event("online");
    await readyPanel(host);
    assert.match(host.textContent, /private-me/);
    assert.match(host.textContent, /Not verified yet/);
    assert.equal(calls.filter(c => c.method === "POST").length, 1);
    const old = last().client;
    const panel = host.querySelector("article");
    await event("pagehide");
    assert.doesNotMatch(shown(host), /private-me/);
    await event("pageshow");
    await waitFor(() => /private-me/.test(shown(host)));
    assert.equal(host.querySelector("article"), panel);
    assert.equal(last().client, old);
    assert.equal(calls.filter(c => c.method === "POST").length, 1);
    globalThis.nextSession = session("other");
    await render();
    await readyPanel(host);
    assert.match(host.textContent, /private-other/);
    assert.doesNotMatch(host.textContent, /private-me|Not verified yet/);
    assert.equal(sessionStorage.length, 0);
    const second = last().client;
    await event("openlinker:logout");
    assert.ok(second.signal.aborted);
    assert.doesNotMatch(host.textContent, /private-/);
    await event("focus");
    assert.doesNotMatch(host.textContent, /private-/);
    assert.equal(calls.filter(c => c.method === "POST").length, 1);
  });
});

test("V15 cross-tab logout clears both protocols and immediately blocks the current view, leaving unrelated storage alone", async () => {
  const channels = [];
  const Original = window.BroadcastChannel;
  window.BroadcastChannel = class {
    constructor(name) { this.name = name; channels.push(this); }
    addEventListener(name, fn) { if (name === "message") this.onmessage = fn; }
    removeEventListener() {}
    close() { this.closed = true; }
    postMessage(payload) { this.sent = payload; }
  };
  try {
    const { node } = await build();
    let payload;
    await mounted(node, () => json(capability()), async ({ host }) => {
      await readyPanel(host);
      sessionStorage.setItem("ol:work:pending:old", "[]");
      sessionStorage.setItem("ol:work:next:pending:new", "[]");
      sessionStorage.setItem("unrelated", "stay");
      await event("openlinker:logout");
      assert.doesNotMatch(host.textContent, /private-/);
      assert.equal(sessionStorage.length, 1);
      payload = channels.find(c => c.sent)?.sent;
      assert.ok(payload);
      assert.doesNotMatch(JSON.stringify(payload), /test-me|private-|op_ref/);
    });
    await mounted(node, () => json(capability()), async ({ host }) => {
      await readyPanel(host);
      assert.match(host.textContent, /private-me/);
      const receiver = channels.find(c => !c.closed);
      await act(async () => receiver.onmessage({ data: payload }));
      assert.doesNotMatch(host.textContent, /private-/);
      assert.equal(receiver.sent, undefined);
    });
  } finally {
    window.BroadcastChannel = Original;
  }
});

test("W10 missing issue is explicitly settled only after user confirmation, not on reconnect, refresh or worker update", async () => {
  let body;
  const { node } = await build();
  await mounted(node, c => {
    if (c.path === discover) return json(capability());
    if (c.path === issued) { body = c.body; throw Error("request lost"); }
    if (c.path === issued + "/settle-intent") return json(operation({ ...body, kind: null }, "closed_unused"));
    return json({}, 404);
  }, async ({ host, calls }) => {
    await readyPanel(host);
    await click(button(host, "Send"));
    assert.match(host.textContent, /Not verified yet/);
    await event("openlinker:workbench-refresh");
    await click(button(host, "Check status"));
    assert.equal(calls.at(-1).path, issued + "?intent_id=" + body.intent_id);
    assert.match(host.textContent, /Not verified yet/);
    assert.equal(calls.filter(c => c.method === "POST").length, 1);
    await click(button(host, "Stop waiting"));
    const dialog = host.querySelector("dialog[open]");
    assert.ok(dialog);
    assert.equal(calls.filter(c => c.method === "POST").length, 1);
    await click(button(dialog, "Close unused request"));
    assert.equal(calls.filter(c => c.method === "POST").length, 2);
    assert.match(host.textContent, /Closed without use/);
    assert.equal(sessionStorage.length, 0);
  });
});

test("W10 an explicit check and separate confirmation are required to resend the original open ticket", async () => {
  let ticket;
  let commit = 0;
  let refreshed = 0;
  const { node } = await build({ onCommit: () => refreshed++ });
  await mounted(node, c => {
    if (c.path === discover) return json(capability());
    if (c.path === issued) {
      ticket = operation(c.body);
      return json({ ...ticket, key: "one-time" }, 201);
    }
    if (c.method === "GET") return json(ticket);
    if (++commit < 2) throw Error("not for display");
    return json({ ...ticket, state: "committed", result: { preference_version: 2, until: at(450000) } });
  }, async ({ host, calls }) => {
    await readyPanel(host);
    await click(button(host, "Send"));
    assert.doesNotMatch(host.textContent, /Resend original|one-time|not for display/);
    await click(button(host, "Check status"));
    await click(button(host, "Resend original"));
    assert.equal(commit, 1);
    await click(button(host.querySelector("dialog"), "Confirm resend"));
    assert.equal(commit, 2);
    assert.equal(refreshed, 1);
    assert.equal(calls.filter(c => c.path === issued).length, 1);
    assert.match(host.textContent, /Recorded/);
  });
});

test("W10 W13 stale refresh or a newer account generation cannot re-enable the previous panel", async () => {
  const { node, last } = await build();
  const wait = Promise.withResolvers();
  let attempt = 0;
  await mounted(node, () => {
    attempt++;
    if (attempt === 2) return wait.promise;
    return json(capability({ actor_epoch: attempt > 3 ? "other-person" : "actor-7" }));
  }, async ({ host }) => {
    await readyPanel(host);
    const client = last().client;
    await event("openlinker:workbench-refresh");
    await event("openlinker:workbench-refresh");
    assert.ok(!client.signal.aborted);
    const newest = last().epoch;
    await act(async () => wait.resolve(json({}, 401)));
    assert.equal(last().epoch, newest);
    assert.match(host.textContent, /private-me/);
    await event("openlinker:workbench-refresh");
    assert.ok(client.signal.aborted);
    assert.doesNotMatch(host.textContent, /private-me/);
    assert.match(host.textContent, /Sign in/i);
  });
});

test("W13 tab visibility rechecks authority, 401 removes private details and unverified intent data", async () => {
  const { node, last } = await build();
  let active = true;
  await mounted(node, c => c.path === discover && active ? json(capability()) : json({}, 401), async ({ host }) => {
    await readyPanel(host);
    Object.defineProperty(document, "hidden", { value: true, configurable: true });
    try {
      await act(async () => document.dispatchEvent(new Event("visibilitychange")));
      assert.doesNotMatch(shown(host), /private-me/);
    } finally {
      delete document.hidden;
    }
    await act(async () => document.dispatchEvent(new Event("visibilitychange")));
    await readyPanel(host);
    assert.match(host.textContent, /private-me/);
    active = false;
    await act(async () => { await assert.rejects(last().client.read("/desk")); });
    assert.doesNotMatch(host.textContent, /private-me/);
    assert.match(host.textContent, /Sign in/i);
    assert.equal(sessionStorage.length, 0);
  });
});
