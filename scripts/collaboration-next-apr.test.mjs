import assert from "node:assert/strict";
import test from "node:test";
import { json } from "./collaboration-harness.mjs";
import { approval, future, id, question } from "./collaboration-automation-fixtures.mjs";
import { act, button, choose, click, event, mounted, session } from "./collaboration-next-dom.mjs";

const { default: page } = await import("@/app/my/agent-requests/page");
const open = (search = {}) => () => page({ searchParams: Promise.resolve(search) });
const root = "/api/v1/interactions";
const manifest = { features: { work_items: "off", work_extensions_v1: { interactions: "on" } } };
const read = fn => c => c.path.endsWith("/openlinker.json") ? json(manifest) : fn(c);
const receipt = (row = approval, changes = {}) => ({
  request_ref: row.id, kind: row.kind, decision: row.kind === "approval" ? "approve" : "responded",
  decided_at: "2026-12-29T02:00:00Z", checked_at: "2026-12-29T02:01:00Z",
  ack_state: "pending", execution_state: "unknown", allowed: ["lookup"], ...changes,
});
const pending = (row = approval) => ({ id: row.id, kind: row.kind, deadline: future, status: "pending" });

test("APR W04 X46 independent pending and personal history both reach the 101st record, details come from the current login", async () => {
  const rows = Array.from({ length: 101 }, (_, i) => ({ ...approval, id: id(100 + i) }));
  await mounted(open(), read(c => {
    const url = new URL(c.path, location.href);
    if ([root + "/pending-page", root + "/receipts"].includes(url.pathname)) {
      const offset = Number(url.searchParams.get("cursor")?.split(":")[1] ?? 0);
      const entries = rows.slice(offset, offset + 20);
      return json({
        items: entries.map(row => url.pathname.endsWith("/receipts") ? receipt(row) : pending(row)),
        next: offset + 20 < rows.length ? "page:" + (offset + 20) : null,
      });
    }
    if (c.path === root + "/" + id(200)) return json(rows.at(-1));
    if (c.path === root + "/" + id(200) + "/receipt") return json(receipt(rows.at(-1)));
    return json({}, 404);
  }), async ({ host, calls }) => {
    for (let page = 0; page < 5; page++) await click(button(host, /Next/));
    assert.ok(host.textContent.includes(id(200)));
    assert.doesNotMatch(host.textContent, /build-3|deploy/);
    await click(button(host, /Review approval/));
    assert.match(host.textContent, /build-3/);
    await click(button(host, /My records/));
    for (let page = 0; page < 5; page++) await click(button(host, /Next/));
    assert.ok(host.textContent.includes(id(200)));
    assert.doesNotMatch(host.textContent, /build-3|Approve once/);
    assert.equal(calls.filter(c => c.path.includes("cursor=page%3A100")).length, 2);
    assert.ok(calls.every(c => c.method === "GET" && !c.path.includes("/collaboration/") && c.path !== root));
  });
});

for (const row of [approval, question]) {
  test("APR V03 " + row.kind + " loss after a decision never repeats the answer, distinguishes delivery from execution", async () => {
    let sent = false;
    let delivered = false;
    await mounted(open({ request_ref: row.id }), read(c => {
      if (c.path === root + "/" + row.id) return sent ? json({}, 404) : json(row);
      if (c.path === root + "/" + row.id + "/answer") {
        sent = true;
        throw Error("lost");
      }
      if (c.path === root + "/" + row.id + "/receipt") return json(receipt(row, { ack_state: delivered ? "delivered" : "pending" }));
      return json({}, 404);
    }), async ({ host, calls }) => {
      assert.equal(calls.filter(c => c.path.startsWith(root))[0]?.path, root + "/" + row.id);
      if (row.kind === "approval") {
        assert.match(host.textContent, /build-3/);
        assert.ok(button(host, /Approve once/).disabled);
        await click(host.querySelector("input[type=checkbox]"));
        await click(button(host, /Approve once/));
      } else {
        await choose(host.querySelector("textarea"), "PRIVATE-ANSWER");
        await click(button(host, "Send answer"));
      }
      assert.match(host.textContent, row.kind === "approval" ? /Approved/ : /Answered/);
      assert.match(host.textContent, /Awaiting acknowledgement/);
      assert.match(host.textContent, /Execution unknown/);
      assert.doesNotMatch(host.textContent, /Approve once|Send answer|PRIVATE-ANSWER|build-3|Which tests/);
      delivered = true;
      await event("focus");
      assert.match(host.textContent, /Acknowledged/);
      assert.match(host.textContent, /Execution unknown/);
      assert.equal(calls.filter(c => c.method === "POST").length, 1);
      assert.equal(sessionStorage.length + localStorage.length, 0);
    });
  });
}

test("APR personal receipts distinguish revoked, missing and untrusted data, never expose response secrets", async () => {
  for (const [status, body, message] of [
    [410, {}, /Original decision record is missing/],
    [404, {}, /Original decision is unverified/],
    [503, {}, /Original decision is unverified/],
    [200, receipt(approval, { request_ref: id(999) }), /Original decision is unverified/],
    [200, receipt(approval, { decision: "responded" }), /Original decision is unverified/],
    [200, receipt(approval, { answer: "SECRET" }), /Original decision is unverified/],
    [200, receipt(approval, { decision: "future_value" }), /Original decision is unverified/],
    [200, receipt(approval, { decision: "deny", execution_state: "not_applicable" }), /Denied/],
    [200, receipt(approval, { decision: "expired", execution_state: "not_applicable" }), /Expired/],
    [200, receipt(approval, { decision: "canceled", execution_state: "not_applicable" }), /Canceled/],
  ]) {
    await mounted(open({ request_ref: approval.id }), read(c => c.path.endsWith("/receipt") ? json(body, status) : json({}, 404)),
      async ({ host, calls }) => {
        assert.match(host.textContent, message);
        assert.doesNotMatch(host.textContent, /Approve once|SECRET|build-3|Approved/);
        assert.equal(calls.find(c => c.path.endsWith("/receipt"))?.path, root + "/" + approval.id + "/receipt");
        assert.ok(calls.every(c => c.method === "GET"));
      });
  }
});

test("APR W13 switched account, late receipt and offline state never restore a prior approval", async () => {
  const late = Promise.withResolvers();
  await mounted(open({ request_ref: approval.id }), read(c => {
    if (c.headers.get("Authorization") !== "Bearer test-me") return json({}, 404);
    return c.path.endsWith("/receipt") ? late.promise : json({}, 404);
  }), async ({ host, calls, render }) => {
    assert.ok(calls.some(c => c.path.endsWith("/receipt")));
    globalThis.nextSession = session("second");
    await render();
    await act(async () => late.resolve(json(receipt())));
    assert.doesNotMatch(host.textContent, /Approved|Approve once|build-3/);
    assert.ok(calls.some(c => c.path.endsWith("/receipt") && c.headers.get("Authorization") === "Bearer test-me" && c.signal.aborted));
  });
});

test("APR Z10 private request deep links accept only a single opaque request reference", async () => {
  for (const value of [{ request_ref: [approval.id, approval.id] }, { request_ref: "../any" }, { request_ref: approval.id, redirect: "https://test.invalid" }]) {
    await assert.rejects(open(value), /not-found/);
  }
});

test("APR records remain independently readable when answering is disabled without granting a new decision", async () => {
  await mounted(open({ request_ref: approval.id }), c => {
    if (c.path.endsWith("/openlinker.json")) return json({ features: { work_items: "off", work_extensions_v1: { interactions: "disabled" } } });
    if (c.path.endsWith("/receipt")) return json(receipt(approval, { ack_state: "delivered", execution_state: "started" }));
    return json({}, 404);
  }, async ({ host, calls }) => {
    assert.match(host.textContent, /已批准/);
    assert.match(host.textContent, /已开始执行/);
    assert.doesNotMatch(host.textContent, /已成功执行|仅批准本次|build-3/);
    assert.ok(calls.every(c => c.path.endsWith("/receipt") || c.path.endsWith("/openlinker.json")));
  }, { locale: "zh" });
});

test("APR replacement of exact arguments invalidates an unsubmitted confirmation and offline aborts the detail", async () => {
  let binding = approval;
  await mounted(open({ request_ref: approval.id }), read(c => c.path === root + "/" + approval.id ? json(binding) : json({}, 404)),
    async ({ host, calls }) => {
      await click(host.querySelector("input[type=checkbox]"));
      assert.equal(button(host, /Approve once/).disabled, false);
      binding = { ...approval, arguments: { region: "second" }, args_binding: "f".repeat(64) };
      await event("focus");
      assert.doesNotMatch(host.textContent, /build-3/);
      assert.ok(button(host, /Approve once/).disabled);
      await event("offline");
      assert.doesNotMatch(host.textContent, /second|Approve once/);
      await event("online");
      assert.match(host.textContent, /second/);
      assert.ok(button(host, /Approve once/).disabled);
      assert.ok(calls.every(c => c.method === "GET"));
    });
});

const rawJSON = source => new Response(source, { headers: { "Content-Type": "application/json" } });
const rawApproval = fields => JSON.stringify({ ...approval, arguments: null }).replace('"arguments":null', '"arguments":' + fields);

test("APR actual numbers stay verbatim in the approval, nested JSON and resubmission guard", async () => {
  const first = '{"id":9007199254740993,"money":12.340000000000001,"t":[1e-300,1.000E+45,-0,1e5000],"inner":{"value":-9007199254740995},"escaped":"} \\"42\\" <em>"}';
  let fields = first;
  let saved;
  await mounted(open({ request_ref: approval.id }), read(c => {
    if (c.path === root + "/" + approval.id) return rawJSON(rawApproval(fields));
    if (c.path.endsWith("/answer")) {
      saved = c.body;
      return json({ id: approval.id, status: "answered" });
    }
    return json(receipt());
  }), async ({ host }) => {
    assert.equal(host.querySelector("pre")?.textContent, first);
    assert.equal(host.querySelector("pre em"), null);
    await click(host.querySelector("input[type=checkbox]"));
    fields = first.replace("9007199254740993", "9007199254740992");
    await event("focus");
    assert.equal(host.querySelector("pre")?.textContent, fields);
    assert.ok(button(host, "Approve once").disabled);
    await click(host.querySelector("input[type=checkbox]"));
    await click(button(host, "Approve once"));
    assert.deepEqual(saved, { decision: "approve", args_binding: approval.args_binding, policy_version: approval.policy_version });
    assert.doesNotMatch(host.textContent, /900719925474099/);
    assert.doesNotMatch(JSON.stringify(sessionStorage), /900719925474099|arguments/);
  });
});

test("APR exact number decoding never escapes the arguments object and malformed approvals do not render controls", async () => {
  for (const text of [
    rawApproval('{"n":0.23,"n":1}'), rawApproval('{"a":0.23,"\\u0061":1}'),
    rawApproval('{"n":01}'), rawApproval('{"n":1.}'), rawApproval('{"n":1e+}'), rawApproval('{"n":NaN}'),
    rawApproval('{1.5:9007199254740993}'), rawApproval('{9007199254740993:1}'),
    rawApproval('{"n":1.2}').replace('"policy_version":3', '"policy_version":3.1'),
    rawApproval('{"n":1.2}').replace('"policy_version":3', '"policy_version":9007199254740993'),
    rawApproval('{"n":1.2},"arguments":{"n":1.3}'),
  ]) await mounted(open({ request_ref: approval.id }), read(() => rawJSON(text)), async ({ host, calls }) => {
    assert.equal(host.querySelector("pre")?.textContent, undefined);
    assert.doesNotMatch(host.textContent, /Approve once/);
    assert.ok(calls.every(c => c.method === "GET"));
  });
  const { readJSON } = await import("@/lib/collaboration/wire");
  await assert.rejects(readJSON(rawJSON(rawApproval('{"id":9007199254740993}'))));
});
