import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { loadSources, json, review } from "./collaboration-harness.mjs";
import { id, page, session, sessionMember, turn, proposal, future } from "./collaboration-automation-fixtures.mjs";

export { id, page, session, sessionMember, turn, proposal, future };
export const choice = "甲\né👩‍💻乙";
export const recipient = { display_name: "Alex <em>β</em>", account_ref: "U-ALEX-8" };
export const self = { display_name: "Morgan", account_ref: "U-MORGAN" };
export const source = { source_ref: turn.turn_id, source_version: 3, allowed_field: "message", expires_at: future };
export const candidate = { ...source, statement_ref: "statement-1", T: "T4" };
export const declaration = {
  declaration_ref: "decl-1", source_ref: source.source_ref, source_version: 3, T: "T18",
  allowed: ["snapshot.undeclare"], expires_at: future,
};
export const pending = {
  invitation_id: "inv-1", application_ref: "apply-1", Y: "Y12", state: "pending", applicant: recipient,
  expires_at: future, allowed: ["snapshot.close", "snapshot.preview"],
};
export const mine = {
  application_ref: "apply-2", Y: "Y2", state: "pending", applicant: self,
  expires_at: future, allowed: ["snapshot.withdraw"],
};
export const received = { snapshot_id: "excerpt-1", Y: "Y6", expires_at: future, allowed: ["snapshot.dismiss"] };
export const sent = { snapshot_id: "excerpt-2", Y: "Y8", expires_at: future, allowed: ["snapshot.revoke"] };
export const expires = (milliseconds = 240000) => new Date(Date.now() + milliseconds).toISOString();
export const snapshotDisplay = (text = "甲\n█👩‍💻乙") => ({
  preview_ref: "preview-1", expires_at: expires(),
  display: { text, recipient, expires_at: expires(86300000), allowed: ["snapshot.create"] },
});
export function snapshotPages() {
  return {
    "/snapshot-candidates": page(candidate), "/snapshot-declarations": page(declaration),
    "/snapshot-sources": page({ ...source, text: choice }),
    "/snapshot-invitations": page(pending), "/snapshot-applications": page(mine),
    "/snapshots?direction=received": page(received), "/snapshots?direction=sent": page(sent),
    "/snapshots/excerpt-1": { ...received, text: "<img src=\"https://example.test/tracker\"> █" },
    "/snapshots/excerpt-2": { ...sent, text: "Only this version" },
  };
}
export const participant = { member_id: sessionMember.member_id, role: "proposer", ...recipient };
export const scope = {
  session_id: session.session_id, protected: true, state: "sealed", role: "owner", member_id: null,
  revision: session.revision, pending_count: 0, audience_ref: "aud-4", members: [participant],
  owner: self, executor: self, payer: self, agent_ref: session.agent_id, cost_cents: 125, environment: "native_readonly_v1",
  proposal_files: true, allowed: ["fresh.preview","fresh.send","session.remove","session.withdraw"],
  resendable_turns: [turn.turn_id],
};
export const sealed = { ...session, members: [sessionMember] };
export const sessionPath = "/sessions/" + session.session_id;
export const filesPath = sessionPath + "/file-proposals";
export const statusPath = sessionPath + "/input-status/" + turn.turn_id;
export const original = path => "original:" + path;
export function sessionPages(current = scope, detail = sealed) {
  return {
    [original("/sessions")]: page({
      session_id: detail.session_id, agent_id: detail.agent_id, title: detail.title, role: detail.role,
      revision: detail.revision, state: detail.state, shareable: detail.shareable, waiting: detail.waiting, updated_at: detail.updated_at,
    }),
    [original(sessionPath)]: detail, [original(sessionPath + "/turns")]: page(...detail.turns),
    [original("/session-invitations")]: page(), [sessionPath + "/scope"]: current,
    [filesPath]: page(),
  };
}
export const proposer = {
  ...scope, member_id: sessionMember.member_id, role: "proposer",
  allowed: ["proposal.reserve","proposal.create","session.propose","session.withdraw","session.leave"], resendable_turns: [],
};
export const guest = { ...sealed, member_id: sessionMember.member_id, role: "proposer", members: [], proposals: [] };
export const sendDisplay = (message, files = []) => ({
  preview_ref: "preview-2", expires_at: expires(), display: {
    message, members: scope.members, owner: self, executor: self, payer: self, agent_ref: session.agent_id,
    cost_cents: scope.cost_cents, environment: scope.environment, audience_ref: scope.audience_ref, files,
    purpose: files.length ? "session_input" : null,
  },
});
export const digest = bytes => createHash("sha256").update(bytes).digest("hex");
export const material = (text, name = id(81)) => ({
  file_ref: name, media_type: "text/plain", size: Buffer.byteLength(text), digest: digest(text), expires_at: future,
});
export const file = material("Actual text\n");
export const second = material("Second file", id(82));
export const fileRow = {
  proposal_id: id(90), session_id: session.session_id, member_id: sessionMember.member_id, kind: "files",
  revision: "Q1", expires_at: future, allowed: ["proposal.decline", "proposal.preview", "proposal.adopt"],
};
export const fileDetail = {
  ...fileRow, text: "Review these", purpose: "session_input", audience_ref: scope.audience_ref, files: [file, second],
};
export const materialResponse = (meta, value) => ({ ...meta, data_base64: Buffer.from(value).toString("base64") });
export function proposalPages(detail = fileDetail) {
  const { text, purpose, audience_ref, files, ...row } = detail;
  assert.ok(text && purpose && audience_ref && files);
  return {
    ...sessionPages(), [filesPath]: page(row), [filesPath + "/" + row.proposal_id]: detail,
    [sessionPath + "/materials/" + file.file_ref]: materialResponse(file, "Actual text\n"),
    [sessionPath + "/materials/" + second.file_ref]: materialResponse(second, "Second file"),
  };
}
export const sourceVersion = {
  ...review, base: { ...review.base, delivery_id: "D1", version: 1 },
  findings: [{ ...review.findings[0], evidence: "甲\r\ne\u0301👩‍💻乙" }, review.findings[1]],
};
export const targetVersion = {
  ...review, base: { ...review.base, delivery_id: "D3", version: 3 },
  findings: [{ ...review.findings[0], evidence: "Three 🌾 lines" }, review.findings[1]],
};
export const comment = {
  comment_id: "C-15", criterion_id: "K1", reply_to: null, author_term: "T-C", text: "Check this exact phrase",
  mentions: [], created_at: "2026-12-05T01:00:01Z", version: 5, resolved: false, can_resolve: true,
};
export const author = { acting_ref: "author-03", role: "author" };
export const lead = { acting_ref: "lead-07", role: "lead" };
export const mapping = {
  comment_id: comment.comment_id, criterion_id: "K1", C: "C5", source_delivery_id: "D1", delivery_id: "D3",
  source_revision: 1, target_revision: 3, anchor_id: "anchor-4",
  source_selection: { field: "evidence", criterion_id: "K1", start: 3, end: 6 },
  selection: null, disposition: "unresolved", mapping_revision: 0, acting: { anchor: [], place: [author, lead] },
};
export const unanchored = {
  ...mapping, delivery_id: "D1", target_revision: 1, anchor_id: null, source_selection: null,
  disposition: "unanchored", acting: { anchor: [author], place: [] },
};
export const comparisonTarget = { item_id: "I", delivery_id: "D3", source_delivery_id: "D1" };
export const basePath = "/items/I/deliveries";
export const comparisonPath = basePath + "/D3/annotations?source_delivery_id=D1";
export function annotationPages() {
  return {
    [original(basePath)]: page(...[sourceVersion, targetVersion].map(row => ({
      delivery_id: row.base.delivery_id, version: row.base.version, status: row.status, created_at: "2026-12-04T03:00:00Z",
    }))),
    [original(basePath + "/D1")]: sourceVersion, [original(basePath + "/D3")]: targetVersion,
    [original(basePath + "/D3?compare_to=D1")]: { ...targetVersion, compare_to: sourceVersion },
    [original(basePath + "/D1/comments")]: page(comment), [comparisonPath]: page(mapping),
    [basePath + "/D1/annotations"]: page(unanchored),
  };
}

loadSources({
  "next-auth/react": "export const useSession=()=>({status:'authenticated',data:{jwt:'synthetic'}})",
  "next/link": 'import React from "react";export default ({prefetch,children,...props})=>React.createElement("a",props,children)',
  "@/components/collaboration/context": [
    "export const WorkProvider=({children})=>children",
    "export const useWork=()=>globalThis.sharingWork",
    "export const useRead=(path,schema)=>globalThis.sharingWork.read(path,schema)",
    "export const failureText=()=>String('Unavailable')",
  ].join(";"),
  "@/components/collaboration/next/provider": "export const useNextPanel=()=>globalThis.sharingPanel",
  "../provider": "export const useNextPanel=()=>globalThis.sharingPanel",
});
const dom = new JSDOM("<!doctype html><body></body>", { url: "https://example.test/my/workbench", pretendToBeVisual: true });
for (const key of [
  "window","self","document","location","navigator","HTMLElement","HTMLInputElement","HTMLTextAreaElement",
  "HTMLSelectElement","Event","MouseEvent","KeyboardEvent","FormData","sessionStorage","localStorage",
]) Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
export const text = node => node.textContent.trim();
export const buttons = host => [...host.querySelectorAll("button")];
export function button(host, label) {
  const found = buttons(host).find(b => typeof label === "string" ? text(b) === label : label.test(text(b)));
  assert.ok(found, "Missing button " + label + " among " + buttons(host).map(text).join(" | "));
  assert.equal(found.type, "button");
  return found;
}
export function control(host, label) {
  const found = [...host.querySelectorAll("input,textarea,select")].find(c =>
    c.getAttribute("aria-label") === label || c.labels?.[0]?.textContent.trim().startsWith(label));
  assert.ok(found, "Missing control " + label);
  return found;
}
export async function click(host, label, twice = false) {
  const b = button(host, label);
  assert.equal(b.matches(":disabled"), false, label + " is disabled");
  await act(async () => { b.focus(); b.click(); if (twice) b.click(); });
}
export async function change(host, label, value) {
  const field = control(host, label);
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value").set.call(field, value);
    field.dispatchEvent(new Event(field.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
  });
}
export const check = (host, label) => act(async () => control(host, label).click());
export async function selectText(host, label, start, end) {
  const field = control(host, label);
  assert.ok(field.readOnly);
  await act(async () => {
    field.focus();
    field.setSelectionRange(start, end);
    field.dispatchEvent(new Event("select", { bubbles: true }));
  });
}
export const escape = () => act(async () => document.activeElement.dispatchEvent(
  new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
export const addFiles = (host, label, files) => act(async () => {
  const field = control(host, label);
  Object.defineProperty(field, "files", { configurable: true, value: files });
  field.dispatchEvent(new Event("change", { bubbles: true }));
});
export async function until(predicate) {
  for (let n = 0; n < 100; n++) {
    if (predicate()) return;
    await act(async () => { await delay(5); });
  }
  assert.fail("The expected state did not appear");
}
export const sessionTarget = { session_id: session.session_id };
export const proposalTarget = { ...sessionTarget, proposal_id: fileRow.proposal_id };
export const flags = ["snapshots","fresh_sessions","proposal_files","annotations"];
export async function withPanel(options, drive) {
  const { responses = {}, features = flags, denied = [], locale = "en", target = {}, run, component, props } = options;
  const source = component ?? "@/components/collaboration/next/sharing/index";
  const Element = (await import(source))[options.name ?? "default"];
  const host = document.createElement("div");
  host.className = "cw";
  document.body.append(host);
  const root = createRoot(host);
  const commands = [], reads = [], old = [], calls = [];
  const controller = new AbortController();
  const result = (path, signal) => {
    reads.push(path);
    signal?.throwIfAborted();
    const data = responses[path];
    if (data === undefined || data instanceof Error) throw data ?? new Error("missing fixture " + path);
    return typeof data === "function" ? data(signal) : structuredClone(data);
  };
  const client = {
    read: async (path, signal) => result(path, signal),
    original: async (path, signal) => result(original(path), signal),
    api: async (path, signal) => result(path, signal),
    can: kind => !denied.includes(kind) && features.includes({
      snapshot: "snapshots", fresh: "fresh_sessions", proposal: "proposal_files", annotation: "annotations",
    }[kind.split(".")[0]]),
    available: feature => features.includes(feature),
    features: Object.fromEntries(features.map(f => [f, { mode: "on", generation: 1, can_read: true, limits: {}, allowed_kinds: [] }])),
    signal: controller.signal,
  };
  const panel = {
    locale, client, epoch: 1, busy: false, target, action: null, refresh: () => { panel.epoch++; },
    run: async command => {
      commands.push(command);
      return run ? await run(command, commands.length) : {};
    },
  };
  const work = {
    locale, epoch: 1, busy: false, refresh: () => { work.epoch++; }, watch: () => () => {}, identify: () => {},
    features: { finishing: [], sharing: "on" }, available: () => true,
    caps: {
      mode: "on", features: ["sessions","items","parts"], allowed_actions: [
        "session.invite","session.apply","session.confirm","session.remove","session.leave","session.propose",
        "session.withdraw","session.send","session.adopt","session.resend","session.create","session.rename","session.archive",
      ],
    },
    run: async command => { old.push(command); return options.legacy ? options.legacy(command) : { outcome: "ended" }; },
    read: (path, schema) => {
      const raw = responses[original(path)];
      const parsed = schema.safeParse(raw);
      return { data: parsed.data ?? null, state: parsed.success ? "loaded" : "unavailable", reload: () => {} };
    },
    client: { read: async (path, schema, signal) => schema.parse(await result(original(path), signal)) },
  };
  globalThis.sharingWork = work;
  globalThis.sharingPanel = options.noNext ? null : panel;
  const oldFetch = globalThis.fetch;
  globalThis.fetch = async (url, options) => {
    calls.push([url, options]);
    return json(result(String(url), options?.signal));
  };
  const render = (update = {}) => act(async () => {
    Object.assign(panel, update);
    root.render(h(Element, component ? props : { ...panel }));
  });
  const reload = () => render({ epoch: panel.epoch + 1 });
  try {
    await render();
    await drive({ host, commands, old, reads, calls, client, panel, render, reload, controller, responses });
    assert.equal(localStorage.length + sessionStorage.length, 0);
    assert.equal(host.querySelector("form"), null);
    for (const field of host.querySelectorAll("input,textarea,select")) {
      assert.ok(field.labels?.length || field.getAttribute("aria-label"), "Inputs have accessible names");
    }
  } finally {
    controller.abort();
    await act(async () => root.unmount());
    host.remove();
    globalThis.fetch = oldFetch;
    delete globalThis.sharingWork;
    delete globalThis.sharingPanel;
  }
}
