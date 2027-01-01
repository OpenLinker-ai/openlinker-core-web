import assert from "node:assert/strict";
import test from "node:test";
import { click, createElement, dom, render } from "./tsx-dom-harness.mjs";

const { ConnectConsole } = await import("../src/components/connect/connect-console.tsx");

test.after(() => dom.window.close());

test("the Runtime instructions name the local agents that Agent Node can connect", async (t) => {
  for (const locale of ["zh", "en"]) {
    const { container } = await render(t, createElement(ConnectConsole, { locale }));
    const modes = [...container.querySelectorAll("button")];
    let code = "";
    for (const button of modes) {
      if (code.includes("RuntimeWorker")) break;
      await click(button);
      code = container.querySelector("pre")?.textContent ?? "";
    }
    const guidance = code.split("\n").at(-1);
    for (const name of ["Codex", "Claude", "Gemini CLI", "Agent Node Adapter"]) assert.ok(guidance.includes(name), `${locale}: ${guidance}`);
    assert.equal(/[\p{Script=Han}]/u.test(code), locale === "zh", guidance);
  }
});
