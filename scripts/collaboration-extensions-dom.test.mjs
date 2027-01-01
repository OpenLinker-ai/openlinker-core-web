import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { loadSources, brief, disclosure, audience } from "./collaboration-harness.mjs";
import {
  item, work, draft, child, requirement, part, parts, current, assembly, detail, inclusion, comment, page, file, ready, submission,
} from "./collaboration-extensions-fixtures.mjs";

loadSources({
  "@/components/collaboration/context": "export const failureText=()=>'';export const useWork=()=>globalThis.collaborationEnv; export const useRead=(path,schema)=>globalThis.readView(path,schema);",
  "@/components/collaboration/extensions/automation/index": [
    'import { createElement, useEffect } from "react"',
    'export const AutomationHome=()=>globalThis.automation ? createElement("aside",null,"Home module") : null',
    'export const AutomationItem=()=>globalThis.automation ? createElement("aside",null,"Item module") : null',
    'export const AutomationEvidence=()=>globalThis.automation ? createElement("aside",null,"Evidence module") : null',
    'export function AutomationPublish({onChange}) { useEffect(()=>{if(globalThis.automation) onChange({flow:"X"},true)},[onChange]);return null }',
    'export function AutomationDraft({onChange}) { useEffect(()=>{if(globalThis.automation) onChange({flow:"Y"},true)},[onChange]);return null }',
  ].join("\n"),
  "@/lib/collaboration/extensions/automation/index": 'export const automationCommands={"demo.run":{condition:"W"}};',
  "next/link": 'import { createElement } from "react"; export default ({prefetch,children,...props})=>createElement("a",props,children);',
});
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://web.example.test/my/collaboration", pretendToBeVisual: true });
for (const key of ["window","document","location","navigator","HTMLElement","HTMLInputElement","HTMLTextAreaElement","Event","MouseEvent","FormData","sessionStorage","localStorage"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { ExtensionHome, ExtensionPublish, ExtensionDraft, ExtensionItem, ExtensionEvidence } = await import("@/components/collaboration/extensions/index");
const { extensionCommands } = await import("@/lib/collaboration/extensions/index");

function setup(features = ["parts", "files"]) {
  const commands = [], patches = [], loads = [], paths = [], views = new Map();
  const caps = { mode: "on", account_ref: "acct", features, allowed_actions: ["item.publish", "delivery.preview", ...Object.keys(extensionCommands)] };
  const env = { locale: "zh", caps, copy: { cancel: "取消" }, features: { extensions: features, finishing: [] }, busy: false, epoch: 1, refresh() {},
    client: {}, run: async command => { commands.push(command); return { ...command.target }; } };
  globalThis.collaborationEnv = env;
  globalThis.automation = false;
  globalThis.readView = (path, schema) => {
    if (path) paths.push(path);
    const parsed = schema.safeParse(views.get(path));
    if (!parsed.success) return { data: null, state: "retryable", reload() {} };
    return { data: parsed.data, state: parsed.data.items?.length === 0 ? "loaded_empty" : "loaded", reload() {} };
  };
  const props = { item, work, draft, onChange: (patch, valid) => {
    assert.ok(patches.length < 100, "unstable patch loop");
    patches.push({ patch, valid });
  }, onLoad: value => loads.push(value) };
  views.set("/items/I/parts", { ...parts, items: [] });
  views.set("/items/I/assemblies/current", { ...current, assembly: null });
  views.set("/items/I/files", page());
  views.set("/items/I", item);
  return { env, views, props, commands, loads, paths, patches, latest: () => patches.at(-1) };
}

async function mount(render, verify) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const rerender = () => act(async () => root.render(render()));
  try {
    await rerender();
    await verify(host, rerender);
    for (const control of host.querySelectorAll("input,textarea,select")) {
      assert.ok(control.labels?.length || control.getAttribute("aria-label"), "unlabelled " + control.outerHTML);
    }
    for (const control of host.querySelectorAll("button")) assert.equal(control.type, "button", control.textContent);
    assert.equal(host.querySelector("form form"), null);
    assert.equal(localStorage.length + sessionStorage.length, 0);
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
}
const click = node => act(async () => node.click());
const button = (host, label) => {
  const node = [...host.querySelectorAll("button")].find(btn => typeof label === "string" ? btn.textContent.trim() === label : label.test(btn.textContent.trim()));
  assert.ok(node, String(label) + " missing in " + host.textContent);
  return node;
};
const control = (host, label) => {
  const node = [...host.querySelectorAll("input,textarea,select")].find(input => label.test(input.getAttribute("aria-label") || [...input.labels].map(l => l.textContent).join(" ")));
  assert.ok(node, String(label) + " missing in " + host.textContent);
  return node;
};
const type = (node, value) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value").set.call(node, value);
  node.dispatchEvent(new Event(node.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
});

test("disabled features and absent actions expose no private requests or new commitments", async () => {
  const { paths, props, env, commands } = setup([]);
  await mount(() => h("div", null, h(ExtensionHome), h(ExtensionItem, { item }), h(ExtensionPublish, { ...props, brief }),
    h(ExtensionDraft, props), h(ExtensionEvidence, { itemId: "I", disclosure })), async host => {
    assert.equal(host.textContent, "");
    assert.deepEqual(paths, []);
    assert.equal(commands.length, 0);
  });
  env.caps.features = ["parts", "files"];
  env.caps.allowed_actions = [];
  await mount(() => h(ExtensionPublish, { ...props, brief }), async host => assert.equal(host.querySelector("button"), null));
});

test("both publish patches merge with automation, validity follows edits and removal, with the original criterion order", async () => {
  const { props, latest } = setup();
  globalThis.automation = true;
  assert.equal(extensionCommands["demo.run"].condition, "W");
  await mount(() => h("form", null, h(ExtensionPublish, { brief, onChange: props.onChange })), async host => {
    assert.deepEqual(latest(), { valid: true, patch: { flow: "X" } });
    await click(button(host, "添加必需分工"));
    assert.equal(latest().valid, false);
    await type(control(host, /分工要求/), requirement.requirement);
    await click(control(host, /K2/));
    await click(control(host, /K1/));
    await click(button(host, "添加文件要求"));
    assert.deepEqual(latest(), { valid: true, patch: { parts: [{ ...requirement, criterion_ids: ["K1", "K2"] }],
      file_requirements: [{ criterion_id: "K1", min_count: 1 }], flow: "X" } });
    await click(button(host, "移除分工"));
    assert.deepEqual(latest().patch, { file_requirements: [{ criterion_id: "K1", min_count: 1 }], flow: "X" });
    await click(button(host, "移除文件要求"));
    assert.deepEqual(latest().patch, { flow: "X" });
  });
});

test("an empty slot starts with a blank independent brief and requires explicit dual-role acceptance", async () => {
  const { views, commands } = setup(["parts"]);
  const missing = { ...part, status: "missing", child_id: null, candidate: null };
  views.set("/items/I/parts", { ...parts, items: [missing] });
  await mount(() => h(ExtensionItem, { item }), async host => {
    await click(button(host, "新建子项"));
    const title = control(host, /子项标题/);
    assert.equal(title.value, "");
    await type(title, "Child");
    await type(control(host, /子项标准/), "Test one");
    await type(control(host, /子项用途/), "QA");
    assert.ok(button(host, "创建并发布子项").disabled);
    await click(control(host, /唯一验收人/));
    await click(button(host, "创建并发布子项"));
    assert.deepEqual(commands[0], { kind: "part.child", condition: "J7", target: { item_id: "I", part_id: "P1" },
      input: { lead_term: "T-B", generation: 1, purpose: "QA", accept_dual_role: true,
        draft: { title: "Child", criteria: [{ text: "Test one" }], due_at: null, due_zone: null, external_ref: null } } });
  });
});

test("owner sees only progress, no private child link or candidate even from a mismatched projection", async () => {
  const { views } = setup(["parts"]);
  const owner = { ...item, roles: ["O"], terms: item.terms.map(t => ({ ...t, mine: t.slot === "O" })) };
  views.set("/items/I/parts", parts);
  await mount(() => h(ExtensionItem, { item: owner }), async host => {
    assert.equal(host.querySelector("a"), null);
    assert.doesNotMatch(host.textContent, /Pass|I2|新建子项|解除关联|添加可选分工/);
  });
});

test("detached child blocks draft and allows only a freshly bound personal purpose confirmation", async () => {
  const { views, commands, props, latest } = setup(["parts"]);
  const link = { ...child, state: "standalone", confirmed: false, purpose: "Retest only" };
  views.set("/items/I/parts", { ...parts, child: link, items: [] });
  const instance = { ...item, child: link };
  await mount(() => h("div", null, h(ExtensionItem, { item: instance }), h(ExtensionDraft, { ...props, item: instance })),
    async host => {
      assert.match(host.textContent, /Retest only/);
      assert.equal(latest().valid, false);
      await click(button(host, "确认独立用途"));
      assert.deepEqual(commands[0], { kind: "part.confirm", condition: "J7", target: { item_id: "I" },
        input: { lead_term: "T-B", purpose_ref: "P1", link_ref: "L1" } });
    });
});

test("child delivery has no implicit permission, only precise highlighted text may be proposed and editing clears the grant", async () => {
  const { views, props, latest } = setup(["parts"]);
  views.set("/items/I/parts", { ...parts, child, items: [] });
  let source = { ...draft, summary: "e\u0301\r\n😀中文" };
  await mount(() => h("form", null, h(ExtensionDraft, { ...props, item: { ...item, child }, draft: source })), async (host, rerender) => {
    assert.deepEqual(latest(), { valid: true, patch: { assembly: { link_ref: "L1", ranges: [], sole_author: false, can_disclose: false } } });
    const area = control(host, /选择摘要原文/);
    assert.equal(area.value, "é\n😀中文");
    area.setSelectionRange(2, 5);
    await click(button(host, /选取摘要/));
    assert.equal(latest().valid, false);
    await click(control(host, /唯一作者/));
    await click(control(host, /有权披露/));
    assert.deepEqual(latest().patch.assembly.ranges, [{ field: "summary", criterion_id: null, start: 2, end: 4 }]);
    assert.equal(latest().valid, true);
    assert.match(host.textContent, /😀中/);
    source = { ...source, summary: "New text" };
    await rerender();
    assert.deepEqual(latest().patch.assembly.ranges, []);
    assert.equal(control(host, /选择摘要原文/).value, "New text");
  });
});

test("the lead creates a proposal from an allowed segment, saves a private draft and asks only for outstanding seats", async () => {
  const { views, props, commands, latest } = setup(["parts"]);
  views.set("/items/I/parts", parts);
  const parent = { ...item, extensions: { parts: [requirement] } };
  await mount(() => h("form", null, h(ExtensionDraft, { ...props, item: parent })), async (host, rerender) => {
    assert.equal(latest().valid, false);
    await click(control(host, /Pass/));
    await type(control(host, /选段用途/), "Quality checks");
    await click(button(host, "保存汇总稿"));
    assert.deepEqual(commands[0], { kind: "assembly.create", condition: "J7", target: { item_id: "I" },
      input: { lead_term: "T-B", target_version: 2, draft, selections: assembly.selections } });
    views.set("/items/I/assemblies/current", { ...current, assembly: { ...assembly, state: "editing", submission: null, inclusions: [] } });
    await rerender();
    await click(button(host, "征求许可"));
    assert.deepEqual(commands[1], { kind: "assembly.request", target: { draft_id: "A1" }, condition: "A4",
      input: { lead_term: "T-B", content_rev: 2, part_ids: ["P1"] } });
    views.set("/items/I/assemblies/current", current);
    await rerender();
    assert.deepEqual(latest(), { valid: true, patch: { assembly: submission } });
    await click(button(host, "放弃汇总稿"));
    assert.equal(commands.length, 2);
    await click(button(host, "确认放弃汇总稿"));
    assert.deepEqual(commands[2], { kind: "assembly.abandon", condition: "A4", target: { draft_id: "A1" }, input: { lead_term: "T-B", content_rev: 2 } });
  });
});

test("the controlled draft loads only on request and any local change invalidates the saved consent patch", async () => {
  const { views, props, latest, loads } = setup(["parts"]);
  views.set("/items/I/parts", parts);
  views.set("/items/I/assemblies/current", current);
  let source = { ...draft, summary: "Edited" };
  await mount(() => h(ExtensionDraft, { ...props, draft: source }), async (host, rerender) => {
    assert.equal(loads.length, 0);
    assert.equal(latest().valid, false);
    await click(button(host, "载入汇总稿"));
    assert.deepEqual(loads, [draft]);
    source = draft;
    await rerender();
    assert.deepEqual(latest(), { valid: true, patch: { assembly: submission } });
    source = { ...draft, summary: "Changed" };
    await rerender();
    assert.equal(latest().valid, false);
    assert.equal(latest().patch.assembly, undefined);
  });
});

test("personal disclosure is scoped to one author, requires explicit agreement, and cannot be revived by an obsolete response", async () => {
  const { views, commands, env } = setup(["parts"]);
  views.set("/inclusions?view=mine", page({ ...inclusion, state: "proposed" }));
  views.set("/inclusions/K11", { ...detail, state: "proposed" });
  await mount(() => h(ExtensionHome), async (host, rerender) => {
    await click(button(host, /查看许可/));
    assert.match(host.textContent, /Quality checks/);
    assert.match(host.textContent, /Pass/);
    assert.match(host.textContent, /Content1/);
    assert.equal(host.querySelector("a"), null);
    assert.ok(button(host, "同意选入").disabled);
    await click(control(host, /仅同意/));
    await click(button(host, "同意选入"));
    assert.deepEqual(commands[0], { kind: "inclusion.agree", condition: "K3", target: { inclusion_id: "K11" },
      input: { draft_id: "A1", content_rev: 2, disclosure_ref: "Disclosed1" } });
    views.set("/inclusions/K11", { ...detail, inclusion_id: "other" });
    await rerender();
    assert.doesNotMatch(host.textContent, /Quality checks|Pass/);
    env.locale = "en";
    views.set("/inclusions/K11", detail);
    await rerender();
    await click(control(host, /Stop receiving/));
    await click(button(host, "Revoke consent"));
    assert.equal(commands.at(-1).input.mute, true);
    assert.equal(commands.at(-1).kind, "inclusion.revoke");
  });
});

test("discussion is anchored to a criterion and version, supports a correction reply and explicit resolution, and closes on completion", async () => {
  const { views, commands } = setup(["parts"]);
  views.set("/items/I/deliveries/D/comments", page(comment));
  const props = { itemId: "I", deliveryId: "D", audience, disclosure };
  let currentItem = item;
  await mount(() => h(ExtensionEvidence, { ...props, item: currentItem }), async (host, rerender) => {
    assert.match(host.textContent, /Correct this/);
    await click(button(host, "回复"));
    await type(control(host, /讨论内容/), "Corrected\r\nhttps://example.test");
    await click(control(host, /提及.*甲/));
    await click(button(host, "发送回复"));
    assert.deepEqual(commands[0], { kind: "comment.create", target: { item_id: "I", delivery_id: "D" }, condition: "C3",
      input: { actor_term: "T-B", criterion_id: "K1", reply_to: "CO", text: "Corrected\nhttps://example.test", mentions: ["T-A"] } });
    await click(button(host, "标为已解决"));
    assert.deepEqual(commands[1], { kind: "comment.resolve", condition: "C3",
      target: { item_id: "I", delivery_id: "D", comment_id: "CO" }, input: { actor_term: "T-B" } });
    currentItem = { ...item, state: "accepted" };
    await rerender();
    assert.match(host.textContent, /Correct this/);
    assert.equal(host.querySelector("textarea"), null);
    assert.doesNotMatch(host.textContent, /标为已解决|发送回复/);
    assert.equal(host.querySelector("a"), null);
  });
});

test("mandatory files use only ready matches and remove stale selections on status changes while preserving the other patch", async () => {
  const { views, props, latest } = setup(["files"]);
  globalThis.automation = true;
  const subject = { ...item, extensions: { file_requirements: [{ criterion_id: "K1", min_count: 1 }] } };
  views.set("/items/I/files", page(ready));
  await mount(() => h("form", null, h(ExtensionDraft, { ...props, item: subject })), async (host, rerender) => {
    assert.equal(latest().valid, false);
    await click(control(host, /proof.txt/));
    assert.deepEqual(latest(), { valid: true, patch: { files: [{ file_id: "F", version: 3, criterion_id: "K1" }], flow: "Y" } });
    views.set("/items/I/files", page({ ...ready, status: "rejected" }));
    await rerender();
    assert.equal(latest().valid, false);
    assert.equal(latest().patch.files, undefined);
    assert.equal(latest().patch.flow, "Y");
  });
});

test("preview lists exact evidence without loading bytes, authorization is checked before the controlled download", async () => {
  const { env, views, paths } = setup(["files"]);
  const shown = { ...disclosure, files: [file], contributions: [{ criterion_ids: ["K1"], purpose: "Check", author_ref: "C1", segments: [{ text: "<script>quote</script>" }] }] };
  let id;
  const down = [];
  const result = { item_id: "I", delivery_id: "D", files: [{ ...file, availability: "available", attention: false }] };
  views.set("/items/I/deliveries/D/files", result);
  env.client.binary = async path => { down.push(path); return new TextEncoder().encode("abc"); };
  const original = dom.window.HTMLAnchorElement.prototype.click;
  const saved = [];
  let completed;
  const downloaded = new Promise(resolve => { completed = resolve; });
  dom.window.HTMLAnchorElement.prototype.click = function () { saved.push(this.download); completed(); };
  try {
    await mount(() => h(ExtensionEvidence, { itemId: "I", deliveryId: id, disclosure: shown }), async (host, rerender) => {
      assert.match(host.textContent, /proof.txt/);
      assert.match(host.textContent, /<script>quote/);
      assert.equal(host.querySelector("script"), null);
      assert.equal(host.querySelector("a"), null);
      assert.deepEqual(paths, []);
      id = "D";
      await rerender();
      await click(button(host, /下载/));
      await act(async () => {
        const timeout = AbortSignal.timeout(3000);
        await Promise.race([downloaded, new Promise((_, reject) => {
          timeout.addEventListener("abort", () => reject(new Error("No download after verification")), { once: true });
        })]);
      });
      assert.deepEqual(down, ["/items/I/deliveries/D/files/F/chunks/0"]);
      assert.deepEqual(saved, ["proof.txt"]);
      views.set("/items/I/deliveries/D/files", { ...result, files: [{ ...file, availability: "unknown", attention: true }] });
      await rerender();
      assert.match(host.textContent, /24/);
      assert.doesNotMatch(host.textContent, /下载文件/);
      views.set("/items/I/deliveries/D/files", { ...result, delivery_id: "X" });
      await rerender();
      assert.equal(host.querySelector("a"), null);
      assert.equal(down.length, 1);
    });
  } finally {
    dom.window.HTMLAnchorElement.prototype.click = original;
  }
});
