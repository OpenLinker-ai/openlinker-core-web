import { strict as assert } from "node:assert";
import { createInterface } from "node:readline";
import { setTimeout as pause } from "node:timers/promises";
import { JSDOM } from "jsdom";
import { loadSources } from "./collaboration-harness.mjs";

assert.equal(process.env.OL_COLLABORATION_WEB_DISPOSABLE, "yes");
const lineReader = createInterface({ input: process.stdin });
const input = lineReader[Symbol.asyncIterator]();
const receive = async () => JSON.parse((await input.next()).value);
const step = async name => {
  process.stdout.write(name + "\n");
  return receive();
};
const { core, site, item, accounts, entry } = await receive();
assert.match(core, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(site, "https://reviews.example.test");
process.env.CORE_API_URL = core;
process.env.CLOUD_API_URL = core;
process.env.NEXTAUTH_URL = site;
process.env.NEXT_PUBLIC_API_URL = core;
loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.liveSession;",
  "next/navigation": "export const useRouter=()=>({push:href=>{globalThis.destination=href},replace:href=>{globalThis.destination=href},refresh:()=>{}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);",
  "next/link": 'import { createElement } from "react"; export default ({prefetch,children,...props})=>createElement("a",props,children);',
});
const proxy = await import("@/app/api/v1/[...path]/route");
const directory = await import("@/app/.well-known/openlinker.json/route");
const direct = globalThis.fetch;
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: site + "/my/workbench", pretendToBeVisual: true });
for (const key of ["window","self","document","location","history","navigator","HTMLElement","HTMLInputElement","HTMLTextAreaElement","HTMLSelectElement","Event","MouseEvent","KeyboardEvent","FormData","sessionStorage","localStorage"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { NextProvider, useNextPanel } = await import("@/components/collaboration/next/provider");
const { default: Checks } = await import("@/components/collaboration/next/checks/index");
const { WorkProvider } = await import("@/components/collaboration/context");
const { PersonalPermissions } = await import("@/components/collaboration/extensions/inclusions");
const { default: Callback } = await import("@/components/collaboration/next/checks/callback");
let phase = "launch";
let exchanges = 0;
let network = 0;
const recent = [];
const tickets = [];
const committed = [];
const exposed = [];
const agreed = [];
const progress = name => process.stdout.write("progress " + name + "\n");
const watch = /^(?:operations|confirm|connection-links|checks|policy-previews|publish|eligibility|accept|recheck|bind|check-groups|check-previews|acknowledge|targets|previews|runs|proofs|delivery-previews|deliveries|decide|connections|capabilities|providers|rules|disclosures|work|items|offers|openlinker.json)$/;
globalThis.fetch = async (path, init) => {
  const url = new URL(path, site);
  if (url.origin === core) {
    network++;
    return direct(url, { ...init, redirect: "error" });
  }
  assert.equal(url.origin, site);
  assert.ok(url.pathname.startsWith("/api/v1/") || url.pathname === "/.well-known/openlinker.json");
  const headers = new Headers(init.headers);
  headers.set("host", url.host);
  headers.set("sec-fetch-site", "same-origin");
  if (init.method && init.method !== "GET") headers.set("origin", site);
  const request = new Request(url, { ...init, headers });
  const routed = url.pathname.startsWith("/.well-known/") ? directory : proxy;
  const response = await routed[request.method](request);
  const edge = url.pathname.split("/").filter(value => watch.test(value)).at(-1) ?? "other";
  recent.push(edge + ":" + response.status);
  if (recent.length > 8) recent.shift();
  exchanges++;
  const body = await response.clone().json().catch(() => null);
  if (url.pathname.startsWith("/api/v1/connection-links") && body?.connection_ref) exposed.push(body.connection_ref);
  if (request.method !== "GET" && url.pathname.startsWith("/api/v1/collaboration/") && response.ok) {
    if (!url.pathname.startsWith("/api/v1/collaboration/next/")) {
      assert.equal(entry.scenario, "assembly");
      assert.ok(edge === "operations" || /^\/api\/v1\/collaboration\/inclusions\/[^/]+\/agree$/.test(url.pathname));
      if (edge !== "operations") agreed.push(url.pathname.split("/").at(-2));
      return response;
    }
    if (edge === "operations") tickets.push(body.kind);
    else if (body?.state === "committed") committed.push(body.kind);
  }
  return response;
};
let host;
const see = async (name, available) => {
  phase = name;
  const deadline = Date.now() + 4500;
  while (Date.now() < deadline) {
    const ready = available();
    if (ready) return ready;
    await act(async () => pause(20));
  }
  throw new Error("timeout");
};
const visible = node => !node.closest("[hidden]");
const enabled = node => visible(node) && !node.matches(":disabled");
const locate = (selector, choose) => [...host.querySelectorAll(selector)].find(node => enabled(node) && choose(node));
const button = label => locate("button", node => node.textContent.trim() === label);
const field = label => locate("input,textarea,select", node => [...node.labels].some(row => row.textContent.includes(label)));
const click = async target => act(async () => target.click());
const press = async (name, label) => click(await see(name, () => button(label)));
const check = async (name, label) => click(await see(name, () => field(label)));
const type = async (node, value) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value").set.call(node, value);
  node.dispatchEvent(new Event(node.tagName === "SELECT" ? "change" : "input", { bubbles: true }));
});
const select = async (name, label) => {
  const node = await see(name, () => field(label)?.options?.length > 1 && field(label));
  const choices = [...node.options].filter(option => option.value && !option.disabled);
  assert.equal(choices.length, 1);
  await type(node, choices[0].value);
};
const written = async (kind, count = 1) => {
  await see(kind, () => committed.filter(value => value === kind).length === count);
  assert.equal(tickets.filter(value => value === kind).length, count);
  assert.equal(committed.filter(value => value === kind).length, count);
};
function Active({ target }) {
  const panel = useNextPanel();
  if (panel && target.inclusion_id) {
    return h(WorkProvider, { locale: "zh" }, h(PersonalPermissions, { inclusionId: target.inclusion_id }));
  }
  return panel ? h(Checks, { ...panel, target }) : null;
}
async function view(who, target, run, callback = "") {
  const { id, jwt } = accounts[who];
  globalThis.liveSession = { status: "authenticated", data: { jwt, user: { id } } };
  globalThis.destination = null;
  history.replaceState(null, "", callback || "/my/workbench");
  host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(callback ? h(Callback, { locale: "zh" }) :
      h(NextProvider, { locale: "zh" }, h(Active, { target }))));
    await run();
    for (const hidden of [jwt, ...exposed]) assert.ok(!JSON.stringify([sessionStorage, localStorage]).includes(hidden));
  } finally {
    await act(async () => root.unmount());
    host.remove();
    sessionStorage.clear();
    localStorage.clear();
    delete globalThis.liveSession;
  }
}
async function link(who) {
  let callback;
  await view(who, {}, async () => {
    await select("identity", "身份服务");
    await press("begin-link", "关联本人账号");
    const link = await see("external", () => host.querySelector('a[href^="https://identity.example.test/authorize?"]'));
    assert.match(link.rel, /noreferrer/);
    const { searchParams } = new URL(link.href);
    assert.equal(searchParams.get("redirect_uri"), site + "/my/workbench/connection-callback");
    callback = "/my/workbench/connection-callback#" + new URLSearchParams({
      code: "accepted", state: searchParams.get("state"), link_ref: searchParams.get("link_ref"),
    });
  });
  await view(who, {}, async () => {
    assert.equal(location.hash + location.search, "");
    await press("link-confirm", "确认关联本人账号");
    await see("linked", () => host.textContent.includes("关联成功"));
  }, callback);
}
async function configure(required) {
  await select("connection", "本人连接");
  await check("target", "change-1");
  await select("rule", "检查规则");
  if (required) {
    await select("provider", "回归服务");
    await select("disclosure", "披露范围");
    await check("policy-window", "确认已协调");
  }
}
async function fillDraft() {
  const summary = await see("draft", () => locate("textarea[name=summary]", () => true));
  await type(summary, "覆盖与复测记录");
  const fields = selector => [...host.querySelectorAll(selector)].filter(enabled);
  assert.equal(fields("select[name=finding]").length, 2);
  for (const finding of fields("select[name=finding]")) await type(finding, "met");
  for (const finding of fields("textarea[name=evidence]")) await type(finding, "已复核");
}
async function deliver() {
  await press("prepare", "预览凭证交付");
  await written("required.preview");
  const send = await see("confirmation", () => host.querySelector("[data-action=submit-delivery]"));
  assert.ok(send.disabled);
  for (const node of send.closest("section").querySelectorAll("input[type=checkbox]")) await click(node);
  await see("delivery", () => enabled(send));
  await click(send);
  await written("required.submit");
}
async function mark(label) {
  const decisions = await see("coverage", () => {
    const controls = [...host.querySelectorAll('aside input[type="checkbox"]')].filter(enabled);
    return controls.length === 2 && controls;
  });
  await click(decisions[0]);
  assert.ok(!button(label));
  await click(decisions[1]);
  assert.ok(decisions.every(node => node.checked));
}
async function exercise() {
  await link("O");
  await link("L");
  assert.equal(new Set(exposed).size, 2);
  await view("O", { item_id: item }, async () => {
    await check("required", "交付必须附回归证明");
    await click(host.querySelectorAll("input[name=policy]")[2]);
    await configure(true);
    await press("policy", "预览交付约定");
    await written("required.policy");
    await check("review-policy", "我已核对交付约定");
    for (const term of ["change-1", "main", "build", "smoke", "ci-v1", "USD"]) assert.ok(host.textContent.includes(term));
    await press("publish", "按此约定发布");
    await written("required.publish");
  });
  const { offer, group } = await step("published");
  await view("L", { offer_id: offer }, async () => {
    await select("offer-connection", "本人连接");
    assert.ok(!button("确认接手"));
    await press("eligibility", "核验接手资格");
    await written("required.eligibility");
    await check("accept-effects", "接手仅取得");
    await press("accept", "接手并遵守约定");
    await written("required.take");
    await see("accepted-lead", () => globalThis.destination?.includes(item));
  });
  await view("L", { group_id: group }, async () => {
    await select("rebind", "本人连接");
    await press("recheck", "核验现任资格");
    await written("required.recheck");
    await press("bind", "绑定此连接");
    await written("required.bind");
  });
  await step("bound");
  await view("L", { item_id: item }, async () => {
    await press("track", "新增个人跟踪");
    await configure(false);
    await check("second", "change-2");
    await press("tracking-preview", "预览跟踪");
    await written("tracking.preview");
    await press("tracking-create", "确认开始跟踪");
    await written("tracking.create");
  });
  const { tracking } = await step("tracked");
  await view("L", { group_id: tracking }, async () => {
    await see("partial", () => host.textContent.includes("等待检查") && host.textContent.includes("检查通过"));
    assert.equal([...host.querySelectorAll("button")].filter(node => enabled(node) && node.textContent === "登记已联系").length, 1);
    await press("contact", "登记已联系");
    await written("tracking.acknowledge");
    assert.ok(!button("预览回归"));
  });
  await step("contacted");
  await view("L", { group_id: tracking }, async () => {
    const targets = await see("rerun", () => host.querySelectorAll("article").length === 2 && [...host.querySelectorAll("article")]);
    assert.match(targets[0].textContent, /检查失败/);
    assert.match(targets[0].textContent, /已合入/);
    assert.match(targets[1].textContent, /草稿/);
    assert.ok(!button("登记已联系"));
  });
  await step("rerun");
  await view("L", { group_id: tracking }, async () => {
    await see("drift", () => host.textContent.includes("已合入") && host.textContent.includes("change-2"));
    assert.ok(!button("登记已联系"));
    await press("end", "结束个人跟踪");
    await press("end-confirm", "确认结束跟踪");
    await written("tracking.end");
  });
  await step("ended");
  await view("L", { group_id: group }, async () => {
    await check("coordination", "确认已协调");
    await press("plan", "预览回归");
    await written("regression.preview");
    await check("review-plan", "核对了实际检出");
    for (const term of ["smoke", "ci-v1", "USD", "fixture"]) assert.ok(host.textContent.includes(term));
    await press("start", "确认开始回归");
    await written("regression.start");
  });
  await step("started");
  await view("L", { item_id: item }, async () => {
    await fillDraft();
    await deliver();
  });
  const { review } = await step("submitted");
  await view("outside", { group_id: group }, async () => {
    const prior = exchanges;
    await see("outside", () => exchanges > prior && recent.includes("check-groups:404"));
    assert.doesNotMatch(host.textContent, /change-1|ci-v1|fixture|smoke/);
  });
  await view("R1", { item_id: item, review_id: review }, async () => {
    await mark("签收 V1");
    assert.match(host.textContent, /smoke/);
    assert.doesNotMatch(host.textContent, /fixture/);
    for (const value of exposed) assert.ok(!host.innerHTML.includes(value));
    await press("approve", "签收 V1");
    await written("required.decide");
  });
  assert.equal(tickets.length, 15);
  return "accepted";
}
async function custody() {
  const { group, run } = entry;
  const exact = { group_id: group, run_ref: run };
  await view("L", exact, async () => {
    await press("request-stop", "请求停止");
    await press("confirm-stop", "确认请求停止");
    await written("regression.stop");
    await see("in-flight", () => host.textContent.includes("等待核实停止"));
    assert.doesNotMatch(host.textContent, /已停止/);
  });
  await step("stop");
  await view("L", exact, async () => {
    await see("custody", () => host.textContent.includes("仅限核对或按权查停"));
    assert.match(host.textContent, /等待核实停止/);
    assert.doesNotMatch(host.textContent, /执行额度|剩余次数|打开检查详情|fixture|smoke|change-1|已停止/);
    assert.ok(!button("请求停止"));
  });
  await view("L2", { group_id: group }, async () => {
    await select("rebind", "本人连接");
    assert.match(host.textContent, /原执行尚未核清/);
    await press("recheck", "核验现任资格");
    await written("required.recheck");
    await press("bind", "绑定此连接");
    await written("required.bind");
    assert.ok(!button("预览回归"));
  });
  await step("rebound");
  await view("L", exact, async () => {
    await see("former", () => recent.includes("runs:404"));
    assert.ok(!host.textContent.includes(run));
  });
  await view("L2", { group_id: group }, async () => {
    await check("cleared", "确认已协调");
    await see("fresh", () => button("预览回归"));
    assert.ok(!host.textContent.includes(run));
  });
  assert.equal(tickets.length, 3);
  return "cleared";
}
async function assembly() {
  const scope = { item_id: item };
  await view("L", scope, async () => {
    await fillDraft();
    for (const author of ["D","H"]) {
      await check("range", "仓" + author);
      const purpose = await see("purpose", () => locate("textarea", node => [...node.labels].some(row => row.textContent.includes("选段用途")) && !node.value));
      await type(purpose, "核验来源");
    }
    await press("save", "保存汇总稿");
    await written("required.assembly");
  });
  await view("L", scope, async () => {
    await press("load", "载入汇总稿");
    await check("scope", "核对了选段、用途");
    await press("consent", "按此证明征求许可");
    await written("required.consent");
    assert.ok(!button("预览凭证交付"));
  });
  const actors = await step("requested");
  for (const who of ["D","H"]) {
    await view(who, { inclusion_id: actors[who] }, async () => {
      await check("permission", "仅同意按此用途");
      assert.ok(host.textContent.includes("仓" + who));
      assert.ok(!host.textContent.includes(who === "D" ? "仓H" : "仓D"));
      assert.match(host.textContent, /smoke/);
      assert.doesNotMatch(host.textContent, /fixture|private-|覆盖与复测记录/);
      await press("agree", "同意选入");
      await see("responded", () => agreed.includes(actors[who]));
    });
  }
  await step("granted");
  await view("L", scope, async () => {
    await press("ready", "载入汇总稿");
    await deliver();
  });
  const { round } = await step("delivered");
  const review = { ...scope, round_id: round };
  for (const who of ["R1","R2"]) {
    await view(who, review, async () => {
      await mark("投票同意 V1");
      assert.match(host.textContent, /smoke/);
      assert.doesNotMatch(host.textContent, /fixture|private-/);
      await press("vote", "投票同意 V1");
      await written("required.vote", who === "R1" ? 1 : 2);
    });
    await step(who === "R1" ? "voted" : "approved");
    if (who === "R1") {
      await view("R2", review, async () => {
        await see("hold", () => host.textContent.includes("smoke"));
        assert.equal(host.querySelectorAll("aside input[name=decision]").length, 0);
        assert.ok(!button("投票同意 V1"));
        assert.ok(!button("退修 V1"));
        assert.doesNotMatch(host.textContent, /已更正/);
      });
      await step("pending");
    }
  }
  await view("R1", review, async () => {
    await see("amended", () => host.textContent.includes("已更正"));
    assert.doesNotMatch(host.textContent, /smoke|fixture|private-/);
    assert.ok(!button("投票同意 V1"));
  });
  assert.equal(agreed.length, 2);
  assert.equal(tickets.length, 6);
  return "corrected";
}
async function revision() {
  const prior = { item_id: item, round_id: entry.round };
  await view("R1", prior, async () => {
    await mark("投票同意 V1");
    await press("vote", "投票同意 V1");
    await written("required.vote");
  });
  await view("R2", prior, async () => {
    await click(await see("revise", () => locate('aside input[value="changes_requested"]', () => true)));
    await click(await see("affected", () => locate("aside input[type=checkbox]", () => true)));
    assert.ok(!button("退修 V1"));
    await type(locate("aside textarea", () => true), "复核受影响的证据");
    await press("changes", "退修 V1");
    await written("required.vote", 2);
  });
  const { round } = await step("returned");
  await view("R1", prior, async () => {
    await see("history", () => host.textContent.includes("复核受影响的证据"));
    assert.ok(!button("投票同意 V1"));
    assert.ok(!button("退修 V1"));
  });
  for (const who of ["R1","R2"]) {
    await view(who, { item_id: item, round_id: round }, async () => {
      await mark("投票同意 V2");
      await press("vote", "投票同意 V2");
      await written("required.vote", who === "R1" ? 3 : 4);
    });
  }
  assert.equal(tickets.length, 4);
  return "approved";
}
async function late() {
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) {
      await view("L", { group_id: entry.group }, async () => {
        const zone = await see("zone", () => field("时区"));
        await type(zone, "UTC");
        const inputs = [...host.querySelectorAll("input[type=datetime-local]")].filter(enabled);
        assert.equal(inputs.length, 2);
        const now = Date.now();
        await type(inputs[0], new Date(now - 60_000).toISOString().slice(0, 16));
        await type(inputs[1], new Date(now + 12 * 3_600_000).toISOString().slice(0, 16));
        await check("coordinate", "确认已协调");
        await press("rerun", "预览回归");
        await written("regression.preview", attempt - 1);
        await check("terms", "核对了实际检出");
        await press("start", "确认开始回归");
        await written("regression.start", attempt - 1);
      });
      await step("started");
      await view("L", { item_id: item }, async () => {
        await press("prior", "载入汇总稿");
        await check("replace", "确认原有许可将失效");
        assert.ok(!button("预览凭证交付"));
        await press("save", "保存汇总稿");
        await written("required.edit", attempt - 1);
      });
      await step("edited");
    }
    await view("L", { item_id: item }, async () => {
      await press("draft", "载入汇总稿");
      await check("scope", "核对了选段、用途");
      await press("consent", "按此证明征求许可");
      await written("required.consent", attempt);
    });
    await step("asked");
    await view("L", { item_id: item }, async () => {
      await press("late", "载入汇总稿");
      await see("expired", () => host.textContent.includes("尚无可用于本次交付的回归证明"));
      assert.ok(!button("预览凭证交付"));
      assert.ok(!button("按此证明征求许可"));
      assert.ok(!button("预览交付"));
    });
  }
  await view("L", { group_id: entry.group }, async () => {
    await see("budget", () => host.textContent.includes("累计次数已用尽"));
    assert.ok(!button("预览回归"));
    assert.ok(!button("确认开始回归"));
  });
  assert.equal(tickets.length, 9);
  return "exhausted";
}
try {
  const done = await ({ delivery: exercise, custody, assembly, late, revision })[entry.scenario]();
  assert.equal(network, exchanges);
  progress("requests " + exchanges + " commands " + committed.length + " permissions " + agreed.length);
  process.stdout.write(done + "\n");
} catch (error) {
  const where = error.stack?.match(/checks-live\.mjs:(\d+)/)?.[1] ?? "0";
  progress("failed " + phase + " at " + where + " " + recent.join(","));
  process.exitCode = 1;
} finally {
  lineReader.close();
  globalThis.fetch = direct;
  dom.window.close();
}
