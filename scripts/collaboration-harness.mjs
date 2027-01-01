import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const root = new URL("../src/", import.meta.url);

export function loadSources(mocks = {}) {
  registerHooks({
    resolve(specifier, context, next) {
      if (Object.hasOwn(mocks, specifier)) {
        return { url: "data:text/javascript," + encodeURIComponent(mocks[specifier]), shortCircuit: true };
      }
      if (context.parentURL?.startsWith("data:")) return next(specifier, { ...context, parentURL: import.meta.url });
      if (specifier.startsWith("@/") || (specifier.startsWith(".") && context.parentURL?.startsWith(root.href))) {
        const path = fileURLToPath(specifier.startsWith("@/")
          ? new URL(specifier.slice(2), root) : new URL(specifier, context.parentURL));
        const found = [path, path + ".ts", path + ".tsx", path + ".mjs"].find(existsSync);
        if (found) return next(pathToFileURL(found).href, context);
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (!url.startsWith(root.href) || !/\.tsx?$/.test(url)) return next(url, context);
      const source = ts.transpileModule(readFileSync(new URL(url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
      }).outputText;
      return { format: "module", shortCircuit: true, source };
    },
  });
}

export const time = "2027-01-03T01:05:00Z";
export const brief = {
  title: "三仓巡检", criteria: [{ id: "K1", text: "覆盖三个仓" }, { id: "K2", text: "失败项附复测结论" }],
  due_at: "2027-01-01T09:00:00Z", due_zone: "Asia/Singapore", external_ref: "OPS-184",
};
export const findings = [
  { criterion_id: "K1", result: "met", evidence: "已覆盖 A、B、C", evidence_ref: null },
  { criterion_id: "K2", result: "met", evidence: "仓 C 复测 18 项通过", evidence_ref: "TEST-2" },
];
export const audience = [
  { slot: "O", term_id: "T-A", person_ref: "PA" },
  { slot: "L", term_id: "T-B", person_ref: "PB" },
  { slot: "R1", term_id: "T-C", person_ref: "PC" },
];
export const base = {
  delivery_id: "D2", version: 2, brief_ref: "K", manifest_ref: "H2", lead_term: "T-B", reviewer_term: "T-C",
};
export const disclosure = {
  brief, policy: "independent", display: { PA: "甲", PB: "乙", PC: "丙" }, summary: "仓 C 完成复测",
  findings, source_fact: null, files: [],
};
export const review = {
  item_id: "I", revision: "J16", review_id: "Q2", status: "pending", my_term: "T-C",
  base, audience, ...disclosure, allowed_actions: ["accept", "request_changes"],
};
export const preview = {
  preview_id: "PV1", version: 2, expires_at: time,
  confirmation: {
    version: 2, brief_ref: "K", manifest_ref: "H2", display_revision: "N1", audience,
    close_offers: [{ closure_ref: "CO-7", slot: "L", version: 3 }],
    close_blocker: { id: "W1", version: 2, state: "answered" }, dependencies_ref: "DEP1",
  },
  disclosure: { ...disclosure, contributions: [] },
};
export const accept = {
  kind: "review.decide", target: { item_id: "I", review_id: "Q2" }, condition: "J16",
  input: { base, decision: { outcome: "accepted", criterion_ids: ["K1", "K2"], reason: null } },
};
export const accepted = {
  schema: 1, op_ref: "OP4", kind: "review.decide", state: "committed", replayed: false,
  result: { item_id: "I", revision: "J17", delivery_id: "D2", review_id: "Q2", decision_id: "F2", outcome: "accepted" },
};
export const intent = "window.demo-identifier";
export const ticket = {
  intent_id: intent, op_ref: "OP4", kind: "review.decide", state: "open", issued_at: "2026-12-27T04:00:00Z",
  admit_until: "2026-12-28T04:00:00Z", retain_until: "2027-01-26T04:00:00Z",
};
export const draft = { title: "Inspect", criteria: [{ text: "Check" }], due_at: null, due_zone: null, external_ref: null };
export const examplePage = { items: [], next_cursor: null, as_of: time };
export const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "private, no-store" } });
export function fixture(reply) {
  const calls = [];
  async function sender(url, options) {
    const call = { path: String(url), ...options, headers: new Headers(options.headers) };
    if (typeof options.body === "string") call.body = JSON.parse(options.body);
    calls.push(call);
    return reply(call, calls.length);
  }
  return { calls, sender };
}
