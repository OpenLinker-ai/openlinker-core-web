import assert from "node:assert/strict";
import test from "node:test";
import {
  act, button, change, claims, click, delayed, field, flush, h, iso, jwt, login, mount, network, now, property, shown, uuid,
} from "./collaboration-next-devices-fixtures.mjs";

const { default: Page } = await import("@/app/my/delegations/page");
const { Delegations } = await import("@/components/collaboration/next/devices/delegations");
const prefix = "/api/v1/runtime/";
const options = prefix + "delegation-options";
const previews = prefix + "delegation-previews";
const auths = prefix + "delegation-authorizations";
const launch = prefix + "authorized-runs";
const revocation = auths + "/" + uuid(9) + "/revoke";
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const names = ["Inventory", "Reports", "Labels", "Audits"];
const targets = names.map((name, i) => ({ name, target_ref: uuid(i + 2), operator_ref: uuid(i + 22), cost_cap: i + 3 }));
const parent = { agent_id: uuid(1), operator_ref: uuid(20), name: "Review coordinator" };
const messages = ["  two words\nnext line   ", "检查第二份 🌏"];
const user = claims();
const partial = {
  batch_ref: uuid(80), revision: 6, state: "stopping", join: "all", pending_stop: true, next_seq: 9,
  slots: [
    { slot: "task-1", state: "succeeded", run_id: uuid(81), started_at: iso(now() - 100), finished_at: iso(now() - 60) },
    { slot: "task-2", state: "failed", run_id: uuid(82), error_code: "child_not_successful" },
    { slot: "task-3", state: "stop_requested", run_id: uuid(83) },
    { slot: "task-4", state: "unknown" },
  ],
};
function receipt(overrides = {}) {
  return {
    launch_intent: uuid(77), authorization_ref: uuid(9), preview_ref: uuid(8), state: "authorized",
    expires_at: iso(now() + 265), start_by: iso(now() + 600), finish_by: iso(now() + 3600),
    pending_stop: false, allowed: ["lookup", "launch", "revoke"], ...overrides,
  };
}
function reply(body, status = 200) {
  return Response.json(body, { status, headers: { "cache-control": "private, no-store" } });
}

async function fixture(t, config = {}) {
  login(user);
  property(navigator, "onLine", true);
  history.replaceState({}, "", "/my/delegations");
  const state = {
    parents: [{ ...parent, max_parallel: 3, targets }], receipt: null, recent: [], ...config,
  };
  let preview;
  const calls = network(t, async req => {
    const { path, body, method } = req;
    if (path === options || path === options + "?agent_id=" + parent.agent_id) {
      if (state.lostAccess) return reply({}, 401);
      if (state.noHost) return reply({}, 404);
      return reply({ as_of: iso(now()), parents: state.parents });
    }
    if (path === auths && method === "GET") return reply({ items: state.recent });
    if (path.startsWith(auths) && method === "GET") {
      if (state.delayed) await state.delayed.promise;
      return state.receipt && !state.notFound ? reply(state.receipt) : reply({}, 404);
    }
    if (path === previews) {
      preview = {
        plan: structuredClone(body), preview_ref: uuid(8), expires_at: iso(now() + 265),
        actor_ref: user.sub, payer_ref: user.sub, parent: { ...parent },
        targets: body.children.map(child => ({ ...targets.find(item => item.target_ref === child.target_ref) })),
        return_fields: ["summary"], isolation: "native_readonly_v1",
      };
      state.receipt = receipt({
        launch_intent: body.launch_intent, start_by: body.start_by, finish_by: body.finish_by,
        state: "previewed", allowed: ["lookup"], authorization_ref: undefined, expires_at: preview.expires_at,
      });
      state.mutate?.(preview);
      if (state.blockPreview) await state.blockPreview.promise;
      if (state.lose === path) throw Error("uncertain");
      return reply(preview, 201);
    }
    if (path === auths && method === "POST") {
      state.receipt = { ...state.receipt, state: "authorized", authorization_ref: uuid(9), allowed: ["lookup", "launch", "revoke"] };
      if (state.blockApproval) await state.blockApproval.promise;
      if (state.lose === path) throw Error("uncertain");
      return reply(state.receipt, 201);
    }
    if (path === launch) {
      state.receipt = { ...state.receipt, state: "consumed", run_id: uuid(11), allowed: ["lookup", "revoke"] };
      if (state.lose === path) throw Error("uncertain");
      return reply(state.receipt, 202);
    }
    if (path === revocation) {
      state.receipt = { ...state.receipt, state: "revoked", pending_stop: true, allowed: ["lookup"] };
      if (state.lose === path) throw Error("uncertain");
      return reply(state.receipt);
    }
    throw Error("unexpected request");
  });
  const tree = state.locale ? h(Delegations, { locale: state.locale }) : await Page({ searchParams: Promise.resolve(state.params || {}) });
  const view = await mount(t, () => state.locale ? h(Delegations, { locale: state.locale }) : tree);
  const { root } = view;
  const prepare = async () => {
    await click(button(root, "Prepare delegation"));
    await change(field(root, "parent"), parent.agent_id);
    await change(field(root, "parentMessage"), "Prepare a factual report");
    for (let i = 0; i < 2; i++) {
      await change(field(root, "target" + i), targets[i].target_ref);
      await change(field(root, "message" + i), messages[i]);
    }
  };
  const previewPlan = async () => { await prepare(); await click(button(root, "Preview plan")); };
  const approve = async () => {
    assert.equal(button(root, "Approve this plan").disabled, true);
    await click(field(root, "approve"));
    await click(button(root, "Approve this plan"));
  };
  const writes = () => calls.filter(req => req.method === "POST");
  return { ...view, state, calls, writes, prepare, previewPlan, approve };
}

test("D01 workbench-independent private route checks a single valid locator and preserves the original sign-in boundary", async () => {
  login(null);
  await assert.rejects(() => Page({ searchParams: Promise.resolve({ intent_id: uuid(9) }) }), /redirect .*login.*delegations/);
  login(user);
  for (const params of [{ intent_id: "invalid" }, { intent_id: [uuid(2), uuid(2)] }, { agent_id: uuid(2), intent_id: uuid(3) }, { owner: uuid(3) }]) {
    await assert.rejects(() => Page({ searchParams: Promise.resolve(params) }), /not found/);
  }
});

for (const [kind, config] of Object.entries({
  off: { parents: [] }, unknown: { noHost: true }, duplicate: { parents: [{ ...parent, max_parallel: 2, targets: [targets[0], targets[0]] }] },
  missing: { parents: [{ ...parent, max_parallel: 2, targets: [targets[0]] }] },
  invalid: { parents: [{ ...parent, max_parallel: 5, targets }] },
})) test("D01 " + kind + " does not expose a batch, existing personal receipts stay available", async t => {
  const original = receipt();
  const f = await fixture(t, { ...config, recent: [original], receipt: original });
  assert.doesNotMatch(f.root.textContent, /Prepare delegation|Start parent run|Preview plan/);
  assert.match(f.root.textContent, /Authorized/);
  assert.deepEqual(f.writes(), []);
  assert.ok(f.calls.every(req => req.path.startsWith(prefix)));
});

test("D02 bilingual keyboard form enforces complete inputs, distinct targets, limits and strict parallel defaults", async t => {
  const f = await fixture(t, { locale: "en" });
  await f.prepare();
  const { root } = f;
  for (const name of ["minParallel", "maxParallel", "startBy", "finishBy", "message0", "message1", "target0", "target1"]) field(root, name);
  assert.equal(field(root, "minParallel").value, "2");
  assert.equal(field(root, "maxParallel").value, "2");
  assert.ok(![...field(root, "target1").options].some(opt => opt.value === targets[0].target_ref && !opt.disabled));
  for (const invalid of ["   ", "🌏".repeat(4001), "\ud800"]) {
    await change(field(root, "message0"), invalid);
    assert.equal(button(root, "Preview plan").disabled, true);
  }
  await change(field(root, "message0"), "🌏".repeat(4000));
  assert.equal(button(root, "Preview plan").disabled, false);
  await click(button(root, "Add task"));
  await click(button(root, "Add task"));
  assert.equal(root.querySelectorAll('select[name^="target"]').length, 4);
  assert.ok(![...root.querySelectorAll("button")].some(btn => !btn.disabled && btn.textContent === "Add task"));
  assert.equal(button(root, "Preview plan").disabled, true);
  assert.deepEqual(f.writes(), []);
  f.state.locale = "zh";
  await f.render();
  assert.match(root.textContent, /委派/);
  assert.doesNotMatch(root.textContent, /Preview plan/);
});

test("D02 serial admission requires an explicit choice, expired, equal and overlong deadlines never pass", async t => {
  const f = await fixture(t, { parents: [{ ...parent, max_parallel: 1, targets }] });
  await f.prepare();
  const { root } = f;
  assert.equal(button(root, "Preview plan").disabled, true);
  await click(field(root, "allowSerial"));
  assert.equal(field(root, "minParallel").value, "1");
  assert.equal(field(root, "maxParallel").value, "1");
  assert.equal(button(root, "Preview plan").disabled, false);
  const finish = field(root, "finishBy");
  await change(finish, field(root, "startBy").value);
  assert.equal(button(root, "Preview plan").disabled, true);
  await change(finish, "2099-12-31T22:00");
  assert.equal(button(root, "Preview plan").disabled, true);
  await change(finish, "2020-01-01T12:00");
  assert.equal(button(root, "Preview plan").disabled, true);
  assert.deepEqual(f.writes(), []);
});

test("D1 D2 real UI sends the ordered plan, separately approves, consumes once, then checks and requests stop", async t => {
  const f = await fixture(t, { params: { agent_id: parent.agent_id } });
  await f.previewPlan();
  const { root } = f;
  assert.ok(f.calls.some(req => req.path === options + "?agent_id=" + parent.agent_id));
  assert.equal(f.writes().length, 1);
  const plan = f.writes()[0].body;
  assert.deepEqual(Object.keys(plan).sort(), ["children", "cost_cap", "finish_by", "join", "launch_input", "launch_intent", "max_parallel", "min_parallel", "start_by"]);
  assert.match(plan.launch_intent, uuidPattern);
  assert.equal(plan.join, "all");
  assert.equal(plan.min_parallel, 2);
  assert.equal(plan.max_parallel, 2);
  assert.equal(plan.cost_cap, 7);
  assert.equal(plan.launch_input.agent_id, parent.agent_id);
  assert.equal(plan.children.length, 2);
  assert.equal(new Set(plan.children.map(item => item.slot)).size, 2);
  for (const [index, child] of plan.children.entries()) {
    assert.deepEqual(child, { slot: child.slot, target_ref: targets[index].target_ref, input: { message: messages[index] }, cost_cap: targets[index].cost_cap });
  }
  const text = plan.launch_input.input.message;
  assert.match(text, /Prepare a factual report[\s\S]*delegate_batch/);
  const tool = JSON.parse(text.slice(text.indexOf("{")));
  assert.deepEqual(tool, {
    request_key: plan.launch_intent, join: "all", min_parallel: 2, max_parallel: 2,
    children: plan.children.map(({ slot, target_ref, input }) => ({ slot, target_ref, input })),
  });
  for (const value of [text, ...messages, user.sub, parent.operator_ref, targets[0].operator_ref, targets[1].name, "summary"]) {
    assert.ok(root.textContent.includes(value), "preview must disclose exact values");
  }
  assert.match(root.textContent, /read.only/i);
  assert.match(root.textContent, /7 units/);
  assert.ok(root.querySelector('time[datetime="' + plan.start_by + '"]'));
  assert.ok(root.querySelector('time[datetime="' + plan.finish_by + '"]'));
  assert.ok(root.contains(document.activeElement));
  await f.approve();
  assert.equal(f.writes().length, 2);
  assert.deepEqual(f.writes()[1].body, { preview_ref: uuid(8), plan });
  await click(button(root, "Start parent run"));
  assert.deepEqual(f.writes()[2].body, {
    launch_intent: plan.launch_intent, authorization_ref: uuid(9), launch_input: plan.launch_input,
  });
  assert.ok(root.querySelector('a[href="/run/' + uuid(11) + '"]'));
  assert.doesNotMatch(root.textContent, /Start parent run|Prepare a factual report/);
  await click(button(root, "Revoke authorization"));
  assert.equal(f.writes().length, 3);
  await click(button(root, "Confirm revocation"));
  assert.deepEqual(f.writes().map(call => call.path), [previews, auths, launch, revocation]);
  assert.deepEqual(f.writes()[3].body, {});
  assert.match(root.textContent, /stop.*unconfirmed|waiting for stop confirmation/i);
  assert.doesNotMatch(root.textContent, /Confirm revocation|Start parent run/);
  const keys = f.writes().map(req => req.headers.get("idempotency-key"));
  assert.equal(new Set(keys).size, 4);
  for (const key of keys) assert.match(key, uuidPattern);
  for (const req of f.calls) {
    assert.equal(req.cache, "no-store");
    assert.equal(req.referrerPolicy, "no-referrer");
    assert.equal(req.credentials, "omit");
    assert.equal(req.redirect, "error");
    assert.equal(req.headers.get("authorization"), "Bearer " + jwt(user));
    assert.equal(req.headers.has("x-collaboration-schema"), false);
  }
  const saved = JSON.stringify(sessionStorage) + JSON.stringify(localStorage);
  for (const value of [...keys, ...messages, "Prepare a factual report", jwt(user)]) assert.ok(!saved.includes(value));
});

for (const [name, mutate] of Object.entries({
  child: p => { p.plan.children[0].input.message += " "; }, order: p => { p.plan.children.reverse(); },
  fee: p => { p.plan.cost_cap += 1; }, original: p => { p.plan.launch_input.input.message += " extra"; },
  owner: p => { p.actor_ref = uuid(55); }, payer: p => { p.payer_ref = uuid(55); },
  operator: p => { p.targets[1].operator_ref = uuid(70); }, private: p => { p.return_fields.push("trace"); },
  isolation: p => { p.isolation = "writable"; }, expired: p => { p.expires_at = iso(now()); },
  unknown: p => { p.extra = "not permitted"; },
})) test("D02 D03 preview with changed " + name + " cannot approve or start", async t => {
  const f = await fixture(t, { mutate });
  await f.previewPlan();
  assert.deepEqual(f.writes().map(req => req.path), [previews]);
  assert.doesNotMatch(f.root.textContent, /Approve this plan|Start parent run/);
  assert.ok(f.root.querySelector('[role="alert"]'));
});

for (const [name, lose] of Object.entries({ preview: previews, authorize: auths, start: launch, revoke: revocation })) {
  test("D03 lost " + name + " response checks the exact intent without another POST", async t => {
    const f = await fixture(t, { lose });
    await f.previewPlan();
    if (lose !== previews) await f.approve();
    if (lose === launch || lose === revocation) await click(button(f.root, "Start parent run"));
    if (lose === revocation) {
      await click(button(f.root, "Revoke authorization"));
      await click(button(f.root, "Confirm revocation"));
    }
    const id = f.writes()[0].body.launch_intent;
    assert.equal(f.writes().filter(req => req.path === lose).length, 1);
    const last = f.calls.findLastIndex(req => req.method === "POST");
    assert.equal(f.calls[last + 1]?.path, auths + "?intent_id=" + id);
    assert.equal(f.calls[last + 1]?.method, "GET");
    assert.doesNotMatch(f.root.textContent, /Approve this plan/);
    if (lose === launch || lose === revocation) assert.doesNotMatch(f.root.textContent, /Start parent run/);
  });
}

test("D03 two clicks are fenced, unknown outcome followed by 404 is not proof of non-execution", async t => {
  const f = await fixture(t, { blockPreview: delayed(), lose: previews, notFound: true });
  await f.prepare();
  const btn = button(f.root, "Preview plan");
  await act(async () => { btn.click(); btn.click(); });
  assert.equal(f.writes().length, 1);
  f.state.blockPreview.resolve();
  await flush();
  assert.match(f.root.textContent, /unverified|not verified/i);
  await click(button(f.root, "Check status"));
  assert.equal(f.writes().length, 1);
});

test("D2 deep-linked mixed results show each slot, a stop request and uncertain accounting without offering a retry", async t => {
  const current = receipt({ state: "consumed", allowed: ["lookup", "revoke"], run_id: uuid(11), pending_stop: true, batch: partial });
  const f = await fixture(t, { params: { intent_id: current.launch_intent }, receipt: current });
  assert.ok(f.calls.some(req => req.path === auths + "?intent_id=" + current.launch_intent));
  for (const label of ["task-1", "task-2", "task-3", "task-4", "Succeeded", "Failed", "Stop requested", "Unknown"]) {
    assert.ok(f.root.textContent.includes(label), label);
  }
  assert.doesNotMatch(f.root.textContent, /Retry task|All succeeded|Start parent run/);
  assert.ok(f.root.querySelector('a[href="/run/' + uuid(11) + '"]'));
  f.state.notFound = true;
  await click(button(f.root, "Check status"));
  assert.doesNotMatch(f.root.textContent, /task-1|task-2|Revoke authorization/);
});

test("D2 no authority from an old receipt, conflicting id, successful batch with failed slot, or missing evidence", async t => {
  const current = receipt({ state: "consumed", allowed: ["lookup"], run_id: uuid(11), batch: { ...partial, state: "succeeded" } });
  const f = await fixture(t, { params: { intent_id: current.launch_intent }, receipt: current });
  assert.doesNotMatch(f.root.textContent, /All succeeded|Start parent run|Revoke authorization/);
  assert.ok(f.root.querySelector('[role="alert"]'));
  f.state.receipt = receipt({ launch_intent: uuid(55), run_id: uuid(67) });
  await click(button(f.root, "Check status"));
  assert.equal(f.root.querySelector('a[href="/run/' + uuid(67) + '"]'), null);
  assert.deepEqual(f.writes(), []);
});

test("C05 V16 offline and logout immediately hide the frozen parent message, pending responses cannot reopen it", async t => {
  const f = await fixture(t);
  await f.previewPlan();
  assert.match(f.root.textContent, /Prepare a factual report/);
  property(navigator, "onLine", false);
  await act(async () => window.dispatchEvent(new Event("offline")));
  assert.doesNotMatch(shown(f.root), /Prepare a factual report|Approve this plan|Start parent run/);
  property(navigator, "onLine", true);
  await act(async () => window.dispatchEvent(new Event("online")));
  await flush();
  await act(async () => window.dispatchEvent(new Event("openlinker:logout")));
  assert.doesNotMatch(f.root.textContent, /Prepare delegation|Approve this plan|Start parent run/);
  assert.deepEqual(f.writes().map(req => req.path), [previews]);
});

test("D03 edited drafts require a fresh preview and a new intent, with no implicit approval", async t => {
  const f = await fixture(t);
  await f.previewPlan();
  const first = f.writes()[0].body;
  await click(button(f.root, "Edit plan"));
  await change(field(f.root, "message1"), "Revised input");
  assert.doesNotMatch(f.root.textContent, /Approve this plan/);
  await click(button(f.root, "Preview plan"));
  assert.deepEqual(f.writes().map(req => req.path), [previews, previews]);
  assert.notEqual(f.writes()[1].body.launch_intent, first.launch_intent);
  assert.equal(f.writes()[1].body.children[1].input.message, "Revised input");
});

test("D2 pre-existing authorization cannot launch from just a receipt, and revocation rechecks the same reference", async t => {
  const current = receipt();
  const f = await fixture(t, { recent: [current], receipt: current, params: { intent_id: current.launch_intent } });
  assert.doesNotMatch(f.root.textContent, /Start parent run/);
  await click(button(f.root, "Revoke authorization"));
  await click(button(f.root, "Confirm revocation"));
  assert.deepEqual(f.writes().map(req => req.path), [revocation]);
  assert.doesNotMatch(f.root.textContent, /Start parent run|Confirm revocation/);
});

test("D2 hidden tab cancels outstanding private reads and does not render a late response under a replacement identity", async t => {
  const f = await fixture(t, { params: { intent_id: uuid(77) }, receipt: receipt({ batch: partial, state: "consumed", run_id: uuid(11) }), delayed: delayed() });
  const check = f.calls.find(req => req.path.includes("?intent_id="));
  assert.ok(check);
  await act(async () => window.dispatchEvent(new Event("pagehide")));
  f.state.delayed.resolve();
  await flush();
  assert.ok(check.signal.aborted);
  assert.doesNotMatch(f.root.textContent, /task-1|task-3|Revoke authorization/);
});

async function visibility(hidden) {
  property(document, "hidden", hidden);
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
  await flush();
}

test("D2 W13 a hidden tab keeps the same person's draft, then rechecks the login before showing it again", async t => {
  const f = await fixture(t);
  await f.prepare();
  t.after(() => { delete document.hidden; });
  const form = f.root.querySelector("form");
  await visibility(true);
  assert.doesNotMatch(shown(f.root), /Preview plan/);
  const before = f.calls.length;
  await visibility(false);
  assert.ok(f.calls.length > before);
  assert.equal(f.root.querySelector("form"), form);
  assert.equal(field(f.root, "parentMessage").value, "Prepare a factual report");
  assert.equal(field(f.root, "message1").value, messages[1]);
  assert.match(shown(f.root), /Preview plan/);
  assert.deepEqual(f.writes(), []);
  await visibility(true);
  login(claims(2));
  await f.render();
  await visibility(false);
  assert.equal(f.root.querySelector("form"), null);
  assert.doesNotMatch(f.root.textContent, /Prepare a factual report/);
});

test("D2 W13 an approved but unstarted plan can still be started once after returning to the tab", async t => {
  const f = await fixture(t);
  await f.previewPlan();
  await f.approve();
  t.after(() => { delete document.hidden; });
  await visibility(true);
  assert.doesNotMatch(shown(f.root), /Start parent run/);
  await visibility(false);
  await click(button(f.root, "Start parent run"));
  assert.equal(f.writes().filter(req => req.path === launch).length, 1);
});

test("D2 W13 leaving during a preview keeps the draft under a new request", async t => {
  const f = await fixture(t, { blockPreview: delayed() });
  await f.previewPlan();
  t.after(() => { delete document.hidden; });
  await visibility(true);
  await visibility(false);
  assert.equal(field(f.root, "parentMessage").value, "Prepare a factual report");
  assert.doesNotMatch(f.root.textContent, /Approve this plan/);
  f.state.blockPreview.resolve();
  await flush();
  assert.doesNotMatch(f.root.textContent, /Approve this plan/);
  f.state.blockPreview = null;
  await click(button(f.root, "Preview plan"));
  const [first, second] = f.writes().map(req => req.body.launch_intent);
  assert.notEqual(first, second);
  assert.match(shown(f.root), /Approve this plan/);
});

test("D2 W13 leaving during approval looks up the original request before anything can start", async t => {
  const f = await fixture(t, { blockApproval: delayed() });
  await f.previewPlan();
  await f.approve();
  t.after(() => { delete document.hidden; });
  await visibility(true);
  f.state.blockApproval.resolve();
  await flush();
  const before = f.calls.length;
  await visibility(false);
  const intent = f.writes()[0].body.launch_intent;
  assert.ok(f.calls.slice(before).some(req => req.path === auths + "?intent_id=" + intent));
  assert.equal(f.writes().filter(req => req.path === auths).length, 1);
  assert.match(shown(f.root), /Start parent run/);
});

test("D01 a nil reference cannot silently open a personal list", async () => {
  login(user);
  for (const key of ["agent_id", "intent_id"]) {
    await assert.rejects(() => Page({ searchParams: Promise.resolve({ [key]: "00000000-0000-0000-0000-000000000000" }) }), /not found/);
  }
});

test("D03 checking a recent authorization addresses the selected authorization and compares its original intent", async t => {
  const original = receipt();
  const f = await fixture(t, { recent: [original], receipt: original });
  await click(button(f.root, "View details"));
  assert.equal(f.calls.at(-1).path, auths + "/" + original.authorization_ref);
  assert.ok(button(f.root, "Revoke authorization"));
  assert.doesNotMatch(f.root.textContent, /Start parent run/);
  f.state.receipt = receipt({ launch_intent: uuid(90) });
  await click(button(f.root, "Check status"));
  assert.doesNotMatch(f.root.textContent, /Revoke authorization|Start parent run/);
  assert.ok(f.root.querySelector('[role="alert"]'));
});

test("D02 a revoked runtime login aborts simultaneous history reads and clears personal results", async t => {
  const f = await fixture(t, { lostAccess: true, recent: [receipt()] });
  assert.doesNotMatch(f.root.textContent, /Authorized|View details|Prepare delegation/);
  assert.equal(f.calls.find(call => call.path === auths)?.signal.aborted, true);
});

test("D2 pending stop evidence must agree with unresolved slots", async t => {
  const invalid = receipt({
    state: "consumed", allowed: ["lookup", "revoke"], run_id: uuid(11), pending_stop: false,
    batch: { ...partial, pending_stop: false },
  });
  const f = await fixture(t, { params: { intent_id: invalid.launch_intent }, receipt: invalid });
  assert.doesNotMatch(f.root.textContent, /task-1|Revoke authorization|Start parent run/);
  assert.ok(f.root.querySelector('[role="alert"]'));
});

for (const lang of ["en", "zh"]) test("D01 D02 " + lang + " confirms the protected child boundary before approval and launch", async t => {
  const f = await fixture(t, { locale: "en" });
  await f.prepare();
  const zh = lang === "zh";
  f.state.locale = lang;
  await f.render();
  const { root } = f;
  await click(button(root, zh ? "预览方案" : "Preview plan"));
  const disclosure = () => {
    const list = root.querySelector("ol");
    assert.equal(list?.children.length, 2);
    const notice = document.getElementById(list.getAttribute("aria-describedby"));
    assert.ok(notice && root.contains(notice));
    assert.match(notice.textContent, zh ? /子任务.*只读.*隔离/ : /child tasks.*read-only.*isolat/i);
    assert.match(notice.textContent, zh ? /保留.*核准.*原指令/ : /keep.*approved original instructions/i);
    assert.match(notice.textContent, zh ? /不.*私有会话、工具或记忆/ : /without.*private sessions, tools or memory/i);
    assert.match(notice.textContent, zh ? /父任务.*原有权限/ : /parent run.*usual permissions/i);
    assert.doesNotMatch(root.textContent, /native_readonly|readonly_stateless/);
  };
  disclosure();
  const approve = button(root, zh ? "确认批准此方案" : "Approve this plan");
  assert.ok(approve.disabled);
  await click(field(root, "approve"));
  await click(approve);
  disclosure();
  await click(button(root, zh ? "启动父运行" : "Start parent run"));
  assert.deepEqual(f.writes().map(call => call.path), [previews, auths, launch]);
  assert.doesNotMatch(root.textContent, /approved original instructions|核准.*原指令/);
});

for (const [kind, isolation] of Object.entries({
  old: "readonly_stateless", future: "native_readonly_v2", absent: undefined,
  padded: "native_readonly_v1 ", empty: null, wrongType: ["native_readonly_v1"],
})) test("D03 " + kind + " child protocol prevents a new batch but preserves lookup and revocation", async t => {
  const original = receipt();
  const f = await fixture(t, { recent: [original], mutate: preview => { preview.isolation = isolation; } });
  await f.previewPlan();
  const { root } = f;
  assert.match(root.querySelector('[role="alert"]')?.textContent ?? "", /cannot verify child task isolation/i);
  assert.doesNotMatch(root.textContent, /Approve this plan|Start parent run|native_readonly|readonly_stateless|Prepare a factual report/);
  assert.equal(f.calls.at(-1).path, auths + "?intent_id=" + f.writes()[0].body.launch_intent);
  await click(button(root, "Back to delegations"));
  await click(button(root, "Check access again"));
  assert.doesNotMatch(root.textContent, /Prepare delegation|Preview plan/);
  assert.match(root.textContent, /view and revoke/i);
  f.state.receipt = original;
  await click(button(root, "View details"));
  await click(button(root, "Check status"));
  assert.ok(root.textContent.includes(original.authorization_ref));
  assert.doesNotMatch(root.textContent, /Approve this plan|Start parent run|approved original instructions/);
  await click(button(root, "Revoke authorization"));
  assert.deepEqual(f.writes().map(req => req.path), [previews]);
  await click(button(root, "Confirm revocation"));
  assert.deepEqual(f.writes().map(req => req.path), [previews, revocation]);
  assert.match(root.textContent, /Authorization revoked/);
});

test("D03 Chinese warning survives a missing receipt without retrying an incompatible preview", async t => {
  const f = await fixture(t, { locale: "en", notFound: true, mutate: p => { p.isolation = "future-private-value"; } });
  await f.prepare();
  f.state.locale = "zh";
  await f.render();
  await click(button(f.root, "预览方案"));
  await click(button(f.root, "查证状态"));
  assert.match(f.root.textContent, /无法核实子任务的隔离.*查看和撤销/);
  assert.doesNotMatch(f.root.textContent, /future-private-value|确认批准此方案|启动父运行|原指令/);
  assert.deepEqual(f.writes().map(req => req.path), [previews]);
});
