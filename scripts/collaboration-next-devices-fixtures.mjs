import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { loadSources } from "./collaboration-harness.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.deviceSession; export const signOut=async options=>globalThis.exitDevice(options);",
  "next/link": 'import React from "react"; export default ({prefetch,children,...props})=>React.createElement("a",props,children);',
  "next/navigation": "export const usePathname=()=>location.pathname; export const notFound=()=>{throw Error('not found')}; export const redirect=url=>{throw Error('redirect '+url)};",
  "@/lib/auth": "export const auth=async()=>globalThis.deviceSession.data;",
  "@/lib/i18n-server": "export const getLocale=async()=>'en';",
  "@/components/collaboration/frame": 'import React from "react";export const CollaborationFrame=({children})=>React.createElement("main",null,children);',
  "@/components/ui/icon": "export const Icon=()=>null;",
});
export const origin = "https://portal.example.test";
const dom = new JSDOM("<!doctype html><html lang='en'><body></body></html>", {
  url: origin + "/my/workbench?panel=devices", pretendToBeVisual: true,
});
export function property(object, key, value) {
  Object.defineProperty(object, key, { value, configurable: true, writable: true });
}
for (const key of ["window", "self", "document", "location", "navigator", "history", "HTMLElement", "HTMLInputElement",
  "HTMLTextAreaElement", "HTMLSelectElement", "MouseEvent", "Event", "MessageEvent", "KeyboardEvent", "CustomEvent",
  "FormData", "sessionStorage", "localStorage"]) property(globalThis, key, dom.window[key]);
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
export const { act, createElement: h, Fragment } = await import("react");
const { createRoot } = await import("react-dom/client");

export const uuid = n => String(n).padStart(8, "0") + "-0000-4000-8000-" + String(n).padStart(12, "0");
export const now = () => Math.floor(Date.now() / 1000);
export const iso = seconds => new Date(seconds * 1000).toISOString();
export const claims = (n = 1) => ({
  login_ref: uuid(n), login_site: origin, login_generation: 1, login_end: now() + 7200, exp: now() + 3600, sub: uuid(101),
});
export function jwt(payload) {
  return "header." + Buffer.from(JSON.stringify(payload)).toString("base64url") + ".synthetic";
}
export function login(payload) {
  globalThis.deviceSession = payload ? { status: "authenticated", data: { jwt: jwt(payload), user: { id: payload.sub } } }
    : { status: "unauthenticated", data: null };
}
export const response204 = headers => new Response(null, { status: 204, headers });
export const flush = async () => { await act(async () => { await new Promise(resolve => setImmediate(resolve)); }); };
export function shown(root) {
  const copy = root.cloneNode(true);
  copy.querySelectorAll("[hidden]").forEach(node => node.remove());
  return copy.textContent;
}
export const click = async node => { assert.ok(node); await act(async () => { node.click(); }); await flush(); };
export const button = (root, name) => {
  const item = [...root.querySelectorAll("button")].find(node => node.textContent.trim() === name);
  assert.ok(item, "missing button " + name);
  return item;
};
export function field(root, name) {
  const node = root.querySelector('[name="' + name + '"]');
  assert.ok(node && (node.labels?.length || node.getAttribute("aria-label")), "missing accessible input " + name);
  return node;
}
export async function change(input, value) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set.call(input, value);
    input.dispatchEvent(new Event(input.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
export async function mount(t, tree) {
  const root = document.createElement("div");
  document.body.append(root);
  const renderer = createRoot(root);
  const render = async () => { await act(async () => renderer.render(tree())); await flush(); };
  t.after(async () => {
    await act(async () => renderer.unmount());
    root.remove();
    localStorage.clear();
    sessionStorage.clear();
  });
  await render();
  return { root, render };
}
export function network(t, reply) {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init = {}) => {
    const request = { path: String(url), ...init, method: init.method || "GET", headers: new Headers(init.headers) };
    if (typeof request.body === "string") request.body = JSON.parse(request.body);
    calls.push(request);
    return reply(request);
  });
  return calls;
}
export function delayed() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}
export function deviceStore() {
  const databases = new Map();
  const stored = () => JSON.stringify([...databases.values()].flatMap(db => [...db.values()].flatMap(rows => [...rows.values()])));
  const db = {
    stored,
    open(name) {
      const request = {};
      queueMicrotask(() => {
        if (db.denied) return request.onerror?.();
        const fresh = !databases.has(name);
        if (fresh) databases.set(name, new Map());
        const tables = databases.get(name);
        request.result = {
          close() {},
          createObjectStore: table => tables.set(table, new Map()),
          objectStoreNames: { contains: table => tables.has(table) },
          transaction(table) {
            const rows = tables.get(table);
            assert.ok(rows);
            const tx = {
              abort() { this.aborted = true; queueMicrotask(() => this.onabort?.()); },
              objectStore() {
                return {
                  get(key) {
                    const read = {};
                    queueMicrotask(() => {
                      read.result = structuredClone(rows.get(key));
                      read.onsuccess?.({ target: read });
                      queueMicrotask(() => { if (!tx.aborted) tx.oncomplete?.(); });
                    });
                    return read;
                  },
                  put(value, key) { rows.set(key, structuredClone(value)); },
                  delete(key) { rows.delete(key); },
                };
              },
            };
            return tx;
          },
        };
        if (fresh) request.onupgradeneeded?.();
        request.onsuccess?.({ target: request });
      });
      return request;
    },
  };
  property(window, "indexedDB", db);
  property(globalThis, "indexedDB", db);
  return db;
}
