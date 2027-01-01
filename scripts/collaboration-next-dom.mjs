import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { fixture, loadSources } from "./collaboration-harness.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.nextSession; export const signOut=async()=>{};",
  "next/link": 'import React from "react";export default ({prefetch,children,...props})=>React.createElement("a",props,children);',
  "next/navigation": "export const notFound=()=>{throw Error('not-found')};export const useRouter=()=>({push:href=>{globalThis.destination=href},replace:href=>{globalThis.destination=href},refresh:()=>{}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const redirect=href=>{throw Error('redirect:'+href)};",
  "@/lib/auth": "export const auth=async()=>globalThis.nextSession.data;",
  "@/lib/i18n-server": "export const getLocale=async()=>globalThis.nextLocale;",
  "@/components/layout/topbar": "export const Topbar=()=>null;",
  "@/components/my/workspace-switcher": "export const MyWorkspaceSwitcher=()=>null;",
});

const dom = new JSDOM("<!doctype html><html><body></body></html>", {
  url: "https://web.example.test/my/workbench", pretendToBeVisual: true,
});
for (const key of ["window","self","document","location","history","navigator","HTMLElement","HTMLInputElement","MouseEvent","Event","FormData","sessionStorage","localStorage"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
export const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
export const session = (id = "me") => ({ data: { user: { id }, jwt: "test-" + id }, status: "authenticated" });
globalThis.nextSession = session();
globalThis.nextLocale = "en";
export const button = (host, name) => {
  const node = [...host.querySelectorAll("button")].find(el => {
    const label = el.getAttribute("aria-label") || el.textContent.trim();
    return name instanceof RegExp ? name.test(label) : label === name;
  });
  assert.ok(node, "Missing button " + name + " in " + host.textContent.slice(0, 600));
  return node;
};
export function shown(host) {
  const copy = host.cloneNode(true);
  copy.querySelectorAll("[hidden]").forEach(node => node.remove());
  return copy.textContent;
}
export const click = node => act(async () => node.click());
export const event = name => act(async () => window.dispatchEvent(new Event(name)));
export async function waitFor(predicate) {
  const end = performance.now() + 5000;
  while (!predicate() && performance.now() < end) {
    await act(async () => new Promise(resolve => setTimeout(resolve, 5)));
  }
  assert.ok(predicate(), "Expected the UI to settle");
}
export const choose = (input, value) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
});
export async function mounted(element, reply, check, options = {}) {
  const prev = globalThis.fetch;
  const { calls, sender } = fixture(reply);
  globalThis.fetch = sender;
  globalThis.nextSession = session();
  globalThis.nextLocale = options.locale ?? "en";
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const render = () => act(async () => { root.render(await element()); });
  try {
    await render();
    await check({ host, calls, render });
  } finally {
    await act(async () => root.unmount());
    host.remove();
    globalThis.nextSession = session();
    globalThis.nextLocale = "en";
    globalThis.fetch = prev;
    sessionStorage.clear();
    localStorage.clear();
    history.replaceState(null, "", "/my/workbench");
  }
}
