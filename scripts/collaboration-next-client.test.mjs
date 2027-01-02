import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { JSDOM } from "jsdom";
import { createHash } from "node:crypto";
import { loadSources, fixture, json } from "./collaboration-harness.mjs";
import { id } from "./collaboration-automation-fixtures.mjs";
import { at, capability, deskCommand, expected, operation, prefix } from "./collaboration-next-fixtures.mjs";

loadSources();
const dom = new JSDOM("", { url: "https://example.test/my/workbench", pretendToBeVisual: true });
const { window } = dom;
Object.assign(globalThis, { window, document: window.document, sessionStorage: window.sessionStorage });
beforeEach(() => sessionStorage.clear());
const getClient = () => import("@/components/collaboration/next/client");
const discoverPath = prefix + "/capabilities?schema=2";
const open = async (handler, options = {}) => {
  const { connectNext } = await getClient();
  const { calls, sender } = fixture(c => c.path === discoverPath ? json(options.caps ?? capability()) : handler(c));
  const controller = new AbortController();
  const api = await connectNext({ jwt: "synthetic", account: options.account ?? "me", signal: controller.signal, sender });
  return { api, calls, controller };
};
const snapshot = () => Object.keys(sessionStorage).map(k => JSON.parse(sessionStorage.getItem(k))).flat();
const sample = c => {
  const target = {};
  const path = c.path.replace(/\{(\w+)\}/g, (_, key) => target[key] = key === "index" ? "0" : "a-" + key);
  const input = Object.fromEntries(c.input.map(name => [name, "value-" + name]));
  const condition = c.condition ? c.condition + "4" : null;
  const bytes = c.kind === "proposal.chunk" ? new Uint8Array([0,255,123,21]) : undefined;
  if (bytes) input.descriptor = { offset: 0, size: bytes.length, digest: createHash("sha256").update(bytes).digest("hex") };
  if (c.kind === "desk.snooze") input.until = at(7200000);
  if (c.kind === "desk.remind") input.recipient_ref = "other";
  const values = {
    expires_at: at(60000), until: at(3600000), preference_version: 2, revision: 2, version: 3, seq: 4,
    recorded: true, queued: true, closed: true, dismissed: true, received: true, ended: true, disabled: true,
    outcome: "accepted", mapping_revision: 2, stop_state: "requested",
  };
  const result = Object.fromEntries(c.result.map(key => [key, target[key] ?? values[key] ?? "ok-" + key]));
  if (c.kind === "snapshot.issue") result.invitation_code = "private-code";
  if (c.kind === "required.preview") Object.assign(result, { confirmation: {}, disclosure: {} });
  if (c.kind === "required.policy" || (c.kind !== "required.preview" && c.kind.endsWith(".preview"))) result.display = {};
  return { command: { kind: c.kind, condition, target, input, ...(bytes ? { bytes } : {}) }, path, result };
};

test("GOV C02 C05 actual signing and commit for every registered route, verb, condition, JSON field and binary descriptor", async () => {
  assert.equal(expected.length, 52);
  for (const rule of expected) {
    const { command, path, result } = sample(rule);
    let ticket;
    let savedBeforeIssue;
    const { api, calls } = await open(c => {
      if (c.path === prefix + "/operations") {
        savedBeforeIssue = snapshot();
        ticket = operation(c.body);
        return json({ ...ticket, key: "one-time-sensitive" }, 201);
      }
      return json({ ...ticket, state: "committed", result }, rule.first);
    });
    const response = await api.submit(command);
    assert.deepEqual(response.result, result, rule.kind);
    const [discovery, issue, commit] = calls;
    assert.equal(calls.length, 3);
    assert.equal(discovery.path, discoverPath);
    assert.equal(issue.method, "POST");
    const { bytes, ...business } = command;
    assert.deepEqual(issue.body, { ...business, intent_id: ticket.intent_id, schema: 2 });
    assert.match(ticket.intent_id, /^window\.[0-9a-f-]{36}$/);
    assert.equal(savedBeforeIssue[0].intent_id, ticket.intent_id);
    assert.deepEqual(Object.keys(savedBeforeIssue[0]).sort(), ["intent_id", "kind", "window_ends_at"]);
    assert.equal(commit.method, rule.method);
    assert.equal(commit.path, prefix + path);
    assert.equal(commit.headers.get("if-match"), rule.condition ? '"' + rule.condition + '4"' : null);
    assert.equal(commit.headers.get("idempotency-key"), "one-time-sensitive");
    assert.equal(issue.headers.has("idempotency-key"), false);
    if (bytes) {
      assert.deepEqual([...commit.body], [...bytes]);
      assert.equal(commit.headers.get("content-type"), "application/octet-stream");
      assert.equal(commit.headers.get("x-collaboration-descriptor"), Buffer.from(JSON.stringify(command.input.descriptor)).toString("base64url"));
    } else {
      assert.deepEqual(commit.body, command.input);
      assert.equal(commit.headers.get("content-type"), "application/json");
    }
    for (const c of calls) {
      assert.equal(c.headers.get("x-collaboration-schema"), "2");
      assert.equal(c.headers.get("authorization"), "Bearer synthetic");
      assert.equal(c.cache, "no-store");
      assert.equal(c.redirect, "error");
      assert.equal(c.referrerPolicy, "strict-origin");
      assert.equal(c.credentials, "omit");
    }
    assert.deepEqual(api.pending(), []);
  }
});

test("GOV unknown versions, server route overrides, scope drift, finishing ancestors and unregistered input cannot start work", async () => {
  for (const changes of [{ schema: 1 }, { actor_epoch: "" }, { server_time: "?" }, { limits: null }, { intent_window: null }]) {
    await assert.rejects(open(() => json({}), { caps: capability(changes) }));
  }
  const caps = capability();
  caps.features.desk.mode = "finishing";
  caps.routes["tracking.create"].path = "/elsewhere";
  const { api, calls } = await open(() => json({}), { caps });
  assert.equal(api.can("desk.snooze"), false);
  assert.equal(api.can("desk.resume"), true);
  assert.equal(api.can("tracking.create"), false);
  assert.equal(api.can("regression.start"), false);
  assert.equal(api.can("made-up"), false);
  for (const change of [
    {}, { kind: "wrong" }, { condition: "N1" }, { condition: "D0" }, { condition: 'W/"D3"' },
    { condition: "D2,D3" }, { target: { action_ref: "../unsafe" } }, { target: {} },
    { target: { action_ref: "a", caller: "other" } }, { input: { until: at(20), actor: "other" } },
    { input: { until: undefined } }, { bytes: new Uint8Array([0]) },
  ]) await assert.rejects(api.submit({ ...deskCommand, ...change }));
  assert.equal(calls.length, 1);
  caps.features.desk.mode = "on";
  const active = await open(() => json({}), { caps });
  assert.ok(active.api.can("desk.snooze"));
  assert.equal(active.api.can("tracking.create"), false);
  for (const change of [
    { condition: "D0" }, { condition: "N1" }, { input: {} }, { target: { action_ref: "a?b" } },
    { input: { until: at(600), caller: "other" } }, { target: { action_ref: "a", caller: "other" } },
    { input: { until: "bad\ud800" } }, { input: { until: Number.MAX_SAFE_INTEGER + 1 } }, { input: { until: 1.25 } },
  ]) await assert.rejects(active.api.submit({ ...deskCommand, ...change }));
  assert.equal(active.calls.length, 1);
  for (const path of ["//x.invalid", "https://x.invalid", "/../api", "/%2e%2e/access", "/x#private", "/x?cursor=1&cursor=2", "/x\\y"]) {
    await assert.rejects(active.api.read(path));
  }
  await assert.rejects(active.api.api("/api/v1/collaboration/next/desk"));
  await assert.rejects(active.api.original("/next/operations"));
  assert.equal(active.calls.length, 1);
});

test("GOV V02 missing first issue keeps only an isolated intent, lookup is read only and settle-intent is keyless", async () => {
  let body;
  const { api, calls } = await open(c => {
    if (c.path === prefix + "/operations") {
      body = c.body;
      throw Error("network");
    }
    if (c.method === "GET") return json({}, 404);
    return json(operation({ ...body, kind: null }, "closed_unused"));
  });
  await assert.rejects(api.submit(deskCommand), { state: "uncertain" });
  const [ref] = api.pending();
  assert.equal(ref.intent_id, body.intent_id);
  assert.equal(ref.op_ref, undefined);
  assert.doesNotMatch(JSON.stringify(snapshot()), /synthetic|private-action|until|D12/);
  for (const options of [{ account: "other" }, { caps: capability({ actor_epoch: "next-actor" }) }, { caps: capability({ deployment_ref: "second" }) }]) {
    const other = await open(() => json({}), options);
    assert.deepEqual(other.api.pending(), []);
  }
  await assert.rejects(api.lookup(ref));
  assert.equal(calls.at(-1).path, prefix + "/operations?intent_id=" + body.intent_id);
  await assert.rejects(api.submit(deskCommand));
  assert.equal(calls.filter(c => c.method === "POST").length, 1);
  const answer = await api.settle(ref);
  assert.equal(answer.state, "closed_unused");
  assert.equal(calls.at(-1).path, prefix + "/operations/settle-intent");
  assert.deepEqual(calls.at(-1).body, { intent_id: ref.intent_id });
  assert.equal(calls.at(-1).headers.get("Idempotency-Key"), null);
  assert.deepEqual(api.pending(), []);
});

test("V02 rechecking an open ticket never reissues it, only the original tab can explicitly resend the exact input", async () => {
  let ticket;
  let attempts = 0;
  const command = structuredClone(deskCommand);
  const { api, calls } = await open(c => {
    if (c.path === prefix + "/operations") {
      ticket = operation(c.body);
      return json({ ...ticket, key: "hidden-key" }, 201);
    }
    if (c.method === "GET") return json(ticket);
    if (++attempts === 1) return json({}, 503);
    return json({ ...ticket, state: "committed", result: { preference_version: 2, until: at(3600000) } });
  });
  await assert.rejects(api.submit(command), { state: "uncertain" });
  const [ref] = api.pending();
  assert.deepEqual(Object.keys(snapshot()[0]).sort(), ["admit_until","intent_id","kind","op_ref","retain_until","window_ends_at"]);
  assert.doesNotMatch(JSON.stringify(sessionStorage), /hidden-key|private-action|recipient|D12/);
  assert.equal(api.canRetry(ref), false);
  assert.equal((await api.lookup(ref)).state, "open");
  assert.equal(calls.at(-1).headers.get("Idempotency-Key"), null);
  assert.equal(api.canRetry(ref), true);
  const other = await open(() => json(ticket));
  await other.api.lookup(ref);
  assert.equal(other.api.canRetry(ref), false);
  await assert.rejects(other.api.retry(ref));
  command.input.until = at(8000);
  await api.retry(ref);
  assert.deepEqual(calls.at(-1).body, calls[2].body);
  assert.equal(calls.at(-1).headers.get("Idempotency-Key"), "hidden-key");
  assert.equal(calls.filter(c => c.path === prefix + "/operations").length, 1);
  assert.deepEqual(api.pending(), []);
});

test("V02 keyless issue, invalid success, malformed detail and after-commit loss cannot invent a receipt or expose invitation codes", async () => {
  for (const mode of ["no-key","wrong-ticket","wrong-kind","wrong-status","bad-code","unexpected-result","truncated","offline"]) {
    sessionStorage.clear();
    let ticket;
    const { api, calls } = await open(c => {
      if (c.path === prefix + "/operations") {
        ticket = operation(c.body);
        return mode === "no-key" ? json(ticket) : json({ ...ticket, key: "once" }, 201);
      }
      const result = { invitation_id: "safe" };
      if (c.method === "GET" || c.path.endsWith("/settle")) return json({ ...ticket, state: "committed", result });
      if (mode === "truncated") return new Response('{"state":"committed","state":"committed"}', { status: 201, headers: { "Content-Type": "application/json" } });
      if (mode === "offline") throw Error("not in logs");
      return json({ ...ticket, state: "committed", op_ref: mode === "wrong-ticket" ? "other" : ticket.op_ref,
        kind: mode === "wrong-kind" ? "fresh.send" : ticket.kind,
        result: { ...result, invitation_code: mode === "bad-code" ? false : "secret", ...(mode === "unexpected-result" ? { key: "disallowed" } : {}) },
      }, mode === "wrong-status" ? 404 : 201);
    });
    await assert.rejects(api.submit({ kind: "snapshot.issue", target: {}, condition: null, input: { expires_at: at(60000) } }), { state: "uncertain" });
    assert.equal(calls.length, mode === "no-key" ? 2 : 3);
    const [ref] = api.pending();
    assert.equal(ref.op_ref, ticket.op_ref);
    const result = await api.settle(ref);
    assert.equal(calls.at(-1).path, prefix + "/operations/op-1/settle");
    assert.deepEqual(calls.at(-1).body, {});
    assert.deepEqual(result.result, { invitation_id: "safe" });
    assert.deepEqual(api.pending(), []);
  }
});

test("V15 loss of authority aborts late data, 401 clears stored refs, and old-domain links never carry collaboration tickets", async () => {
  const wait = Promise.withResolvers();
  const { api, calls, controller } = await open(() => wait.promise);
  const pending = api.read("/desk");
  controller.abort();
  wait.resolve(json({ secret: "too late" }));
  await assert.rejects(pending);
  assert.equal(calls.at(-1).signal.aborted, true);
  const second = await open(c => c.method === "POST" ? json({}, 503) : json({}, 401));
  await assert.rejects(second.api.submit(deskCommand));
  assert.equal(second.api.pending().length, 1);
  await assert.rejects(second.api.read("/desk"), { state: "signed_out" });
  assert.equal(snapshot().length, 0);
  const linked = await open(c => json({ value: true }, c.path.endsWith("connection-links") ? 201 : 200));
  const base = "/api/v1/connection-links";
  await linked.api.link(base, { provider_ref: "prov", intent_id: id(1) });
  await linked.api.link(base + "/" + id(2) + "/confirm", { code: "generated", state: "ephemeral" });
  await linked.api.link(base + "/" + id(3) + "/disconnect", { version: 1 });
  for (const c of linked.calls.slice(1)) {
    assert.equal(c.method, "POST");
    assert.equal(c.headers.has("X-Collaboration-Schema"), false);
    assert.equal(c.headers.has("Idempotency-Key"), false);
  }
  for (const path of [base + "/../other", base + "/confirm", base + "?redirect=/x", "/api/v1/auth/login"]) {
    await assert.rejects(linked.api.link(path, {}));
  }
  assert.equal(linked.calls.length, 4);
});

test("S2B only exact authorized UUID materials can exceed the normal 8 MiB JSON bound", async () => {
  const large = "x".repeat(8 * 1024 * 1024 + 64);
  const { api } = await open(c => json({ data_base64: c.path.endsWith(id(5)) ? large + large : large }));
  const path = "/sessions/" + id(1) + "/materials/";
  assert.equal((await api.read(path + id(2))).data_base64.length, large.length);
  await assert.rejects(api.read(path + id(5)));
  await assert.rejects(api.read("/sessions/short/materials/" + id(2)));
  await assert.rejects(api.read("/devices"));
});

test("GOV unavailable session storage, malformed bytes and double clicks never create a second intent", async () => {
  const wait = Promise.withResolvers();
  const { api, calls } = await open(() => wait.promise);
  const rule = expected.find(c => c.kind === "proposal.chunk");
  const { command } = sample(rule);
  for (const descriptor of [
    { ...command.input.descriptor, size: 3 }, { ...command.input.descriptor, digest: "0".repeat(64) },
    { ...command.input.descriptor, offset: -1 }, { ...command.input.descriptor, raw: true },
  ]) await assert.rejects(api.submit({ ...command, input: { descriptor } }));
  const original = window.Storage.prototype.setItem;
  try {
    window.Storage.prototype.setItem = () => { throw Error("quota"); };
    await assert.rejects(api.submit(deskCommand));
    assert.equal(calls.length, 1);
  } finally {
    window.Storage.prototype.setItem = original;
  }
  const action = api.submit(deskCommand);
  await assert.rejects(api.submit(structuredClone(deskCommand)));
  wait.resolve(json({}, 429));
  await assert.rejects(action);
  assert.equal(calls.length, 2);
  assert.equal(api.pending().length, 1);
});

test("GOV open without matching authority never enables resend, wrong intent/result cannot settle another operation", async () => {
  let ticket;
  let view;
  const { api, controller } = await open(c => {
    if (c.path === prefix + "/operations") {
      ticket = operation(c.body);
      return json({ ...ticket, key: "one-use" }, 201);
    }
    if (c.method === "GET") return json({ ...ticket, ...view });
    return json({}, 503);
  });
  await assert.rejects(api.submit(deskCommand));
  const [ref] = api.pending();
  for (view of [
    { intent_id: "other" }, { op_ref: "wrong" }, { key: "leaked" }, { state: "unexpected" },
    { state: "committed", result: { preference_version: 2, until: at(10), extra: "leaked" } },
    { state: "committed", result: { preference_version: "2", until: "unknown" } },
  ]) {
    await assert.rejects(api.lookup(ref));
    assert.equal(api.canRetry(ref), false);
    assert.equal(api.pending().length, 1);
  }
  view = {};
  await api.lookup(ref);
  assert.equal(api.canRetry(ref), true);
  controller.abort();
  assert.equal(api.canRetry(ref), false);
  await assert.rejects(api.retry(ref));
});

test("GOV recent pages are keyless, exact, immutable and never replay a ticket", async () => {
  const ticket = operation({ kind: "snapshot.issue", intent_id: "window." + id(4) }, "committed", { result: { invitation_id: id(9) } });
  let items = [ticket];
  const { api, calls } = await open(() => json({ items, next: null }));
  assert.deepEqual((await api.recent("earlier")).items, [ticket]);
  assert.equal(calls[1].path, prefix + "/operations?recent=1&limit=20&cursor=earlier");
  for (const content of [
    { ...ticket, key: "private-key" }, { ...ticket, result: { ...ticket.result, invitation_code: "hidden" } },
    { ...ticket, intent_id: "bad format" }, { ...ticket, kind: "other.kind" },
  ]) {
    items = [content];
    await assert.rejects(api.recent());
  }
  assert.ok(calls.every(c => c.method === "GET"));
  assert.deepEqual(api.pending(), []);
});

test("H07 lost registration only permits checking or closing, never resending a locally revoked subscription", async () => {
  let ticket;
  const { api, calls } = await open(c => {
    if (c.path === prefix + "/operations") {
      ticket = operation(c.body);
      return json({ ...ticket, key: "ephemeral" }, 201);
    }
    if (c.method === "GET") return json(ticket);
    if (c.path.endsWith("/settle")) return json({ ...ticket, state: "closed_unused" });
    throw Error("lost");
  });
  const { command } = sample(expected.find(rule => rule.kind === "device.subscribe"));
  await assert.rejects(api.submit(command), { state: "uncertain" });
  const [ref] = api.pending();
  await api.lookup(ref);
  assert.equal(api.canRetry(ref), false);
  await assert.rejects(api.retry(ref));
  await api.settle(ref);
  assert.equal(calls.filter(c => c.path === prefix + "/devices").length, 1);
  assert.equal(api.pending().length, 0);
});

test("GOV committed and closed views preserve server status, unsigned barriers are bound only to the exact intent control", async () => {
  let issued;
  let commit = true;
  let rest = {};
  const { api } = await open(c => {
    if (c.path === prefix + "/operations") {
      issued = operation(c.body);
      if (!commit) throw Error("uncertain issue");
      return json({ ...issued, key: "once" }, 201);
    }
    if (c.path === prefix + "/operations/settle-intent") {
      return json({ ...issued, kind: null, intent_id: null, state: "closed_unused", reason: "settled" });
    }
    if (c.path.includes("recent=1")) return json({ items: [rest], next: null });
    return json({ ...issued, state: "committed", status: 200, result: { preference_version: 2, until: at(3600000) } });
  });
  const sent = await api.submit(deskCommand);
  assert.equal(sent.state, "committed");
  rest = { ...sent, status: 201 };
  await assert.rejects(api.recent());
  rest = { ...issued, state: "closed_unused", reason: "restored" };
  assert.equal((await api.recent()).items[0].reason, "restored");
  rest = { ...issued, kind: null, intent_id: null, state: "closed_unused", reason: "settled" };
  assert.equal((await api.recent()).items[0].state, "closed_unused");
  rest = { ...issued, intent_id: null, state: "committed" };
  await assert.rejects(api.recent());
  commit = false;
  await assert.rejects(api.submit(deskCommand), { state: "uncertain" });
  const [ref] = api.pending();
  assert.equal((await api.settle(ref)).state, "closed_unused");
  assert.equal(api.pending().length, 0);
});
