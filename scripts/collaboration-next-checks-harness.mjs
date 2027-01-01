import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { loadSources, brief, fixture, json, examplePage } from "./collaboration-harness.mjs";
import { item, work, expires, terms } from "./collaboration-extensions-fixtures.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.checksSession;",
  "next/link": 'import { createElement } from "react"; export default ({prefetch,children,...props})=>createElement("a",props,children);',
  "next/navigation": "export const useRouter=()=>({push:href=>{globalThis.destination=href},replace:href=>{globalThis.destination=href},refresh:()=>{}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);",
  "@/components/collaboration/next/provider": "export const useNextPanel=()=>globalThis.checksPanel; export const NextProvider=({children})=>globalThis.checksSuspended?null:children; export const NextBridge=NextProvider;",
});
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://web.example.test/my/collaboration", pretendToBeVisual: true });
for (const key of ["window","self","document","location","history","navigator","HTMLElement","HTMLInputElement","HTMLTextAreaElement","HTMLSelectElement","Event","MouseEvent","KeyboardEvent","FormData","sessionStorage","localStorage"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
export const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
export const { WorkApp } = await import("@/components/collaboration/app");
export const { WorkProvider } = await import("@/components/collaboration/context");
export const { ReviewPanel, History } = await import("@/components/collaboration/delivery");
export const offer = {
  offer_id: "F4", stage: "verified", slot: "L", version: 3, expires_at: expires, policy: "independent",
  brief, brief_ref: "B", effects_ref: "EF4", allowed_actions: ["offer.accept", "offer.decline"],
  effects: { slot: "L", replacing: false, has_lead_after: true, reviewers_ready_after: true,
    can_submit_after: true, prior_read_after: false, closes_mine: [] },
};
export const owned = { ...item, state: "draft", roles: ["O"], mode: null, policy: null, terms: [{ ...terms[0], mine: true }],
  allowed_actions: ["item.publish", "item.edit"] };

export function scenario({ locale = "zh", target = {}, action = null, extensions = [], allowed, mode = "on" } = {}) {
  globalThis.checksSession = { status: "authenticated", data: { jwt: "synthetic", user: { id: "self" } } };
  globalThis.destination = null;
  const abort = new AbortController();
  const reads = [], writes = [], original = new Map([["/items/I", item], ["/items/I/work", work], ["/offers/F4", offer]]);
  const next = new Map(), results = new Map();
  const lookup = async (store, key, ...args) => {
    const value = store.get(key);
    if (value instanceof Error) throw value;
    return structuredClone(typeof value === "function" ? await value(...args) : value);
  };
  const caps = { schema: 1, account_ref: "self", deployment: "test", mode, features: ["items", ...extensions],
    allowed_actions: ["item.publish", "delivery.preview", "delivery.submit", "review.decide", "round.vote", "offer.accept", "offer.decline", "assembly.create", "assembly.edit", "assembly.request", "assembly.abandon"],
    intent_window: "only-here", window_expires_at: expires };
  const { calls, sender } = fixture(async call => {
    if (call.path.endsWith("/openlinker.json")) return json({ features: { work_items: mode, work_extensions_v1: Object.fromEntries(extensions.map(feature => [feature, "on"])) } });
    if (call.path.endsWith("/capabilities")) return json(caps);
    const path = call.path.split("/collaboration").at(-1);
    if (call.method !== "GET") return json({}, 409);
    const value = await lookup(original, path);
    return value instanceof Response ? value : value === null ? json({}, 404) : json(value ?? examplePage);
  });
  globalThis.fetch = sender;
  const features = Object.fromEntries(["desk", "tracking", "regression", "required_checks"].map(name =>
    [name, { mode: "on", generation: 1, can_read: true, allowed_kinds: allowed ?? [], limits: {} }]));
  const client = {
    signal: abort.signal, features,
    available: name => features[name]?.can_read === true,
    can: kind => !allowed || allowed.includes(kind),
    read: async (path, signal) => {
      reads.push(path);
      if (!next.has(path)) throw new Error("Unregistered read");
      return lookup(next, path, signal);
    },
    original: async path => {
      reads.push("original" + path);
      if (!original.has(path)) throw new Error("Unregistered original read");
      return lookup(original, path);
    },
  };
  const panel = {
    locale, target, action, client, epoch: 1, busy: false, refresh() { panel.epoch++; },
    run: async command => {
      writes.push(structuredClone(command));
      assert.ok(client.can(command.kind), command.kind + " was not allowed");
      return (await lookup(results, command.kind, command)) ?? null;
    },
  };
  globalThis.checksPanel = panel;
  return { panel, abort, original, next, results, reads, writes, calls, caps, client };
}

export async function mount(make, check) {
  const host = document.createElement("div");
  host.className = "cw";
  document.body.append(host);
  const root = createRoot(host);
  const render = () => act(async () => root.render(make()));
  try {
    await render();
    await check(host, render);
    for (const field of host.querySelectorAll("input:not([type=hidden]),textarea,select")) {
      assert.ok(field.labels?.length || field.getAttribute("aria-label") || field.getAttribute("aria-labelledby"), "Accessible field name");
    }
    assert.equal(host.querySelector("form form"), null);
    assert.equal(storageText().includes("SECRET"), false);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    sessionStorage.clear();
    localStorage.clear();
    delete globalThis.checksPanel;
    delete globalThis.checksSuspended;
    delete globalThis.checksSession;
    delete globalThis.fetch;
    history.replaceState(null, "", "/my/collaboration");
  }
}

export const storageText = () => JSON.stringify([localStorage, sessionStorage]);
export const click = node => act(async () => node.click());
export const type = (node, value) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value").set.call(node, value);
  node.dispatchEvent(new Event(node.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
});
const matches = (label, text) => typeof label === "string" ? text.trim() === label : label.test(text.trim());
export const findButton = (host, label) => [...host.querySelectorAll("button")].find(node => !node.closest("[hidden]") && matches(label, node.textContent));
export const button = (host, label) => {
  const node = findButton(host, label);
  assert.ok(node, "Missing button " + String(label));
  return node;
};
export const field = (host, label) => {
  const node = [...host.querySelectorAll("input,textarea,select")].find(input =>
    !input.closest("[hidden]") && matches(label, input.getAttribute("aria-label") || [...input.labels].map(l => l.textContent).join(" ")));
  assert.ok(node, "Missing input " + String(label));
  return node;
};
export const deferred = () => {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { resolve, promise };
};
export const originalView = (view, props = {}, locale = "zh") => h(WorkApp, { locale, view, ...props });
export const oldCommands = calls => calls.filter(call => call.method !== "GET").map(call => call.body?.kind ?? call.path);
