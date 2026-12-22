import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import { JSDOM } from "jsdom";
import ts from "typescript";

const sourceRoot = new URL("../src/", import.meta.url);

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/") || specifier.startsWith(".") && context.parentURL?.startsWith(sourceRoot.href)) {
      const base = fileURLToPath(specifier.startsWith("@/")
        ? new URL(specifier.slice(2), sourceRoot) : new URL(specifier, context.parentURL));
      const resolved = [base, `${base}.ts`, `${base}.tsx`].find(existsSync);
      assert.ok(resolved, `unresolved source import: ${specifier}`);
      return next(pathToFileURL(resolved).href, context);
    }
    return next(specifier === "next/link" || specifier === "next/navigation" ? `${specifier}.js` : specifier, context);
  },
  load(url, context, next) {
    if (url.startsWith(sourceRoot.href) && /\.tsx?$/.test(url)) {
      return {
        format: "module", shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
        }).outputText,
      };
    }
    return next(url, context);
  },
});

export const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://openlinker.test/" });
for (const key of ["window", "self", "document", "navigator", "HTMLElement", "MouseEvent", "KeyboardEvent", "Event", "Node"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SessionContext } = await import("next-auth/react");

export { act, createElement };

export async function render(t, element, session = { data: null, status: "unauthenticated" }) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const wrap = (child) => createElement(SessionContext.Provider, { value: { ...session, update: async () => null } }, child);
  await act(async () => root.render(wrap(element)));
  t.after(async () => {
    await act(() => root.unmount());
    container.remove();
  });
  return {
    container,
    rerender: (next) => act(async () => root.render(wrap(next))),
  };
}

export async function click(element) {
  assert.ok(element, "expected element exists");
  await act(async () => { element.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true })); });
}

export async function typeInto(element, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), "value").set;
  await act(async () => {
    setter.call(element, value);
    element.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
}
