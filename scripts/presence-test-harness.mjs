import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import ts from "typescript";

const sourceRoot = new URL("../src/", import.meta.url);
const sourceExtensions = ["", ".ts", ".tsx"];

const defaultMocks = {
  "next/link":
    'import React from "react"; export default function Link({ prefetch, ...props }) { return React.createElement("a", props, props.children); }',
  "next/navigation":
    'export const notFound = () => { throw new Error("NOT_FOUND"); }; export const redirect = (url) => { throw new Error("REDIRECT:" + url); }; export const usePathname = () => window.location.pathname; export const useSearchParams = () => new URLSearchParams(window.location.search); const router = { push() {}, replace() {}, refresh() { globalThis.presenceTest.refreshes += 1; } }; export const useRouter = () => router;',
  "@/components/layout/topbar": "export const Topbar = () => null;",
  "@/components/my/workspace-switcher": "export const MyWorkspaceSwitcher = () => null;",
  "@/lib/auth": "export const auth = async () => globalThis.presenceTest.session;",
  "@/lib/i18n-server": "export const getLocale = async () => globalThis.presenceTest.locale;",
  "@/hooks/use-api":
    'import { apiFetch } from "@/lib/api"; const fetch = (path, options = {}) => apiFetch(path, { ...options, token: "test-token" }); export const useApi = () => ({ fetch, token: globalThis.presenceTest.streamToken, isAuthenticated: true, isLoading: false, status: "authenticated" });',
  sonner:
    "export const toast = { success() {}, error() {}, warning() {}, message() {} }; export const Toaster = () => null;",
};

function isFile(path) {
  return existsSync(path) && statSync(path).isFile();
}

function sourceBase(specifier, parentURL) {
  if (specifier.startsWith("@/")) return fileURLToPath(new URL(specifier.slice(2), sourceRoot));
  if (specifier.startsWith(".") && parentURL?.startsWith(sourceRoot.href)) {
    return fileURLToPath(new URL(specifier, parentURL));
  }
  return null;
}

export const DISCOVERY_PATH = "/.well-known/openlinker.json";

const realNow = Date.now.bind(Date);
let clockOffsetMs = 0;
Date.now = () => realNow() + clockOffsetMs;

export function expireFeatureCache() {
  clockOffsetMs += 60_000;
}

export async function installHarness({ mocks = {}, url = "https://web.example.test/" } = {}) {
  const allMocks = { ...defaultMocks, ...mocks };
  const mockByBase = new Map();
  for (const key of Object.keys(allMocks)) {
    if (key.startsWith("@/")) mockByBase.set(sourceBase(key), key);
  }
  const mockURL = (key) => `data:text/javascript,${encodeURIComponent(allMocks[key])}`;

  registerHooks({
    resolve(specifier, context, next) {
      const base = sourceBase(specifier, context.parentURL);
      if (base) {
        const mocked = mockByBase.get(base);
        if (mocked) return { url: mockURL(mocked), shortCircuit: true };
        const found = sourceExtensions.map((extension) => base + extension).find(isFile);
        assert.ok(found, `unresolved source import: ${specifier}`);
        return next(pathToFileURL(found).href, context);
      }
      if (Object.hasOwn(allMocks, specifier)) return { url: mockURL(specifier), shortCircuit: true };
      if (context.parentURL?.startsWith("data:")) {
        return next(specifier, { ...context, parentURL: import.meta.url });
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith(sourceRoot.href) && url.endsWith(".json")) {
        return {
          format: "module",
          shortCircuit: true,
          source: `export default ${readFileSync(new URL(url), "utf8")}`,
        };
      }
      if (url.startsWith(sourceRoot.href) && /\.tsx?$/.test(url)) {
        return {
          format: "module",
          shortCircuit: true,
          source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
            compilerOptions: {
              module: ts.ModuleKind.ESNext,
              jsx: ts.JsxEmit.ReactJSX,
              target: ts.ScriptTarget.ES2022,
            },
          }).outputText,
        };
      }
      return next(url, context);
    },
  });

  const dom = new JSDOM("<!doctype html><html><body></body></html>", { url, pretendToBeVisual: true });
  for (const key of [
    "window",
    "self",
    "document",
    "navigator",
    "localStorage",
    "sessionStorage",
    "HTMLElement",
    "MouseEvent",
    "KeyboardEvent",
    "CustomEvent",
    "Event",
    "Node",
  ]) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value: dom.window[key] });
  }
  dom.window.matchMedia = (query) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
  });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  dom.window.HTMLElement.prototype.scrollTo = () => {};
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  globalThis.presenceTest = {
    session: { jwt: "test-jwt", user: { id: "owner", email: "owner@example.test" } },
    locale: "en",
    streamToken: undefined,
    refreshes: 0,
  };

  const { act, createElement } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { SessionContext } = await import("next-auth/react");

  async function mount(t, element) {
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const session = {
      data: globalThis.presenceTest.session,
      status: globalThis.presenceTest.session ? "authenticated" : "unauthenticated",
      update: async () => null,
    };
    const wrap = (child) => createElement(SessionContext.Provider, { value: session }, child);
    await act(async () => root.render(wrap(element)));
    t.after(async () => {
      await act(async () => root.unmount());
      container.remove();
    });
    return {
      container,
      rerender: (next) => act(async () => root.render(wrap(next))),
    };
  }

  async function render(t, element) {
    return (await mount(t, element)).container;
  }

  async function settle() {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  async function click(element) {
    assert.ok(element, "expected element exists");
    await act(async () => {
      element.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    await settle();
  }

  async function choose(select, value) {
    assert.ok(select, "expected select exists");
    const setter = Object.getOwnPropertyDescriptor(dom.window.HTMLSelectElement.prototype, "value").set;
    await act(async () => {
      setter.call(select, value);
      select.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
  }

  return { act, createElement, mount, render, settle, click, choose };
}

export function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function recordFetch(handler) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const target = new URL(typeof input === "string" ? input : input.url, "https://web.example.test");
    const call = {
      method: (init.method ?? "GET").toUpperCase(),
      path: target.pathname,
      search: target.search,
      body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
    };
    Object.defineProperty(call, "init", { value: init, enumerable: false });
    Object.defineProperty(call, "relative", {
      value: typeof input === "string" && input.startsWith("/"),
      enumerable: false,
    });
    calls.push(call);
    const response = await handler(call);
    if (response === undefined) return json({ error: { code: "NOT_FOUND", message: "not registered" } }, 404);
    return response;
  };
  return calls;
}

export function discoveryDocument(agentPresence) {
  const document = { name: "OpenLinker", version: "test" };
  if (agentPresence === "missing-features") return document;
  if (agentPresence === "missing-field") return { ...document, features: {} };
  return { ...document, features: { agent_presence: agentPresence } };
}

export function requestedPaths(calls) {
  return calls.filter((call) => call.path !== DISCOVERY_PATH).map((call) => `${call.method} ${call.path}`);
}

export function discoveryReads(calls) {
  return calls.filter((call) => call.path === DISCOVERY_PATH).length;
}

export function gatedRequests(calls) {
  return requestedPaths(calls).filter((entry) => /\/api\/v1\/notifications|\/owner-settings/.test(entry));
}

export function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

export async function nextTurns(count = 5) {
  for (let turn = 0; turn < count; turn += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}
