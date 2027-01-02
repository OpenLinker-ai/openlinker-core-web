import assert from "node:assert/strict";
import test from "node:test";
import { json } from "./collaboration-harness.mjs";
import { id } from "./collaboration-automation-fixtures.mjs";
import { act, button, choose, click, event, waitFor } from "./collaboration-next-dom.mjs";
import { at, deskPage, group, makeAction, operation, prefix } from "./collaboration-next-fixtures.mjs";
import { actions, detailsOf, firstPage, links, notices, workspace } from "./collaboration-next-workbench-fixtures.mjs";

const commit = (result, inspect) => {
  let ticket;
  return call => {
    if (call.method !== "POST") return;
    if (call.path === prefix + "/operations") {
      inspect(call.body);
      ticket = operation(call.body);
      return json({ ...ticket, key: "ephemeral-key" }, 201);
    }
    return json({ ...ticket, state: "committed", result });
  };
};

test("W11 one D controls requested and effective time, resume and edit use a fresh detail", async () => {
  const row = makeAction("draft", { target: { item_id: "Idraft", action_ref: "legacy" } });
  const after = { ...row, lane: "later", revision: "D3", effective_until: at(3600000), requested_until: at(7200000),
    preference_version: 2, allowed_actions: ["desk.resume","desk.snooze"] };
  let saved = false;
  const write = commit({ preference_version: 2, until: after.effective_until }, body => {
    assert.equal(body.kind, "desk.snooze");
    assert.deepEqual(body.target, { action_ref: row.action_ref });
    assert.equal(body.condition, "D2");
    assert.ok(Math.abs(Date.parse(body.input.until) - Date.now() - 7200000) < 30000);
    saved = true;
  });
  await workspace({ action_ref: row.action_ref }, call => {
    if (call.path === actions + row.action_ref) return json(saved ? after : row);
    return write(call);
  }, async ({ host, calls }) => {
    await click(button(detailsOf(host), "Snooze action"));
    await click(button(detailsOf(host), "In two hours"));
    assert.match(detailsOf(host).textContent, /Requested until/);
    assert.match(detailsOf(host).textContent, /Resumes/);
    assert.ok(calls.every(call => call.method === "GET"));
    await click(button(detailsOf(host), "Confirm snooze"));
    await waitFor(() => detailsOf(host)?.textContent.includes("Resume action"));
    assert.match(detailsOf(host).textContent, /Change time/);
    assert.equal(calls.filter(c => c.path === prefix + "/operations").length, 1);
    assert.ok(calls.some(c => c.path === actions + row.action_ref + "/snooze"));
  });
});

test("W11 unchanged rechecks preserve a keyboard draft and pause submission until the response arrives", async () => {
  const row = makeAction("keep", { due_at: at(108000000) });
  let pending;
  let reads = 0;
  await workspace({ action_ref: row.action_ref }, call => {
    if (call.path === actions + row.action_ref) {
      if (++reads === 1) return json(row);
      return new Promise(resolve => { pending = resolve; });
    }
  }, async ({ host, calls }) => {
    const detail = () => detailsOf(host);
    await click(button(detail(), "Snooze action"));
    await click(button(detail(), "Choose a time"));
    const field = detail().querySelector('input[type="datetime-local"]');
    const later = new Date(Date.now() + 7200000);
    const local = new Date(later.getTime() - later.getTimezoneOffset() * 60000).toISOString().slice(0,16);
    await choose(field, local);
    field.focus();
    const submit = button(detail(), "Confirm snooze");
    assert.equal(submit.disabled, false);
    await event("openlinker:workbench-refresh");
    await waitFor(() => typeof pending === "function");
    assert.equal(field.isConnected, true);
    assert.equal(document.activeElement, field);
    assert.equal(submit.disabled, true);
    assert.equal(links(detail()).length, 0);
    await click(submit);
    assert.ok(calls.every(call => call.method === "GET"));
    await act(async () => pending(json(row)));
    await waitFor(() => !submit.disabled);
    assert.equal(field.value, local);
    assert.equal(document.activeElement, field);
    assert.equal(button(detail(), "Confirm snooze"), submit);
    await event("openlinker:workbench-refresh");
    await waitFor(() => reads === 3);
    await act(async () => pending(json({ ...row, revision: "D3" })));
    assert.equal(field.isConnected, false);
    assert.equal(submit.isConnected, false);
    assert.equal(button(detail(), "Snooze action").getAttribute("aria-expanded"), "false");
    await click(submit);
    assert.ok(calls.every(call => call.method === "GET"));
  });
});

test("W11 a failed or withdrawn action cannot restore a snooze editor on later refresh", async () => {
  for (const answer of [row => json({ ...row, allowed_actions: [] }), () => json({}, 403), () => json({}, 503)]) {
    const row = makeAction("withdrawn");
    let read = 0;
    await workspace({ action_ref: row.action_ref }, call => {
      if (call.path === actions + row.action_ref) return ++read === 2 ? answer(row) : json(row);
    }, async ({ host, calls }) => {
      await click(button(detailsOf(host), "Snooze action"));
      const first = button(detailsOf(host), "Confirm snooze");
      await event("openlinker:workbench-refresh");
      await waitFor(() => !first.isConnected);
      await event("openlinker:workbench-refresh");
      await waitFor(() => read === 3);
      assert.equal(button(detailsOf(host), "Snooze action").getAttribute("aria-expanded"), "false");
      assert.ok(!detailsOf(host).textContent.includes("Confirm snooze"));
      assert.ok(calls.every(call => call.method === "GET"));
    });
  }
});

test("W11 visible countdown keeps the minute remainder at hour and day boundaries", async () => {
  const { intervalLabel } = await import("@/messages/collaboration-next");
  assert.equal(intervalLabel("zh", 7200001, false), "剩余 2 小时");
  assert.equal(intervalLabel("en", 7259999, false), "2 hours left");
  assert.equal(intervalLabel("en", 7260000, false), "2 hours 1 minute left");
  assert.equal(intervalLabel("zh", -90000000, false), "已逾期 1 天 1 小时");
  assert.equal(intervalLabel("en", -3660000, true), "1 hour 1 minute elapsed");
  assert.equal(intervalLabel("zh", 45000, false), "剩余不到 1 分钟");
  assert.equal(intervalLabel("en", 0, false), "0 minutes left");
});

test("W11 exact cutoffs, hard and soft order, daylight overlaps and gaps are explicit", async () => {
  const { wallOptions, wakeAt } = await import("@/components/collaboration/next/time");
  assert.deepEqual(wallOptions("2026-11-01T01:30", "America/New_York").map(x => new Date(x).toISOString()),
    ["2026-11-01T05:30:00.000Z", "2026-11-01T06:30:00.000Z"]);
  assert.deepEqual(wallOptions("2026-03-08T02:15", "America/New_York"), []);
  assert.deepEqual(wallOptions("2026-11-31T09:00", "Asia/Singapore"), []);
  const now = Date.UTC(2026, 4, 5), hour = 3600000;
  const stamp = h => new Date(now + h * hour).toISOString();
  const old = makeAction("one", { due_at: stamp(25), target: { action_ref: "p1" } });
  assert.equal(wakeAt(old, now, now + hour * 2), now + hour);
  assert.equal(wakeAt({ ...old, due_at: stamp(24) }, now, now + hour), null);
  assert.equal(wakeAt({ ...old, hard_until: stamp(48), due_at: stamp(1) }, now, now + hour * 2), now + hour);
  assert.equal(wakeAt({ ...old, source: "flows", target: {}, hard_until: stamp(1) }, now, now + hour * 2), now + hour / 2);
  assert.equal(wakeAt(old, now, now + 168 * hour + 1), null);
});

test("W12 a single eligible answer reminder needs separate confirmation and does not imply delivery", async () => {
  const row = makeAction("waiting", { kind: "wait_answer", lane: "waiting", reason: "answer_pending",
    target: { item_id: "item", blocker_id: "b" }, can_snooze: false, recipient_ref: "recipient", allowed_actions: ["desk.remind"] });
  const write = commit({ recorded: true }, body => {
    assert.equal(body.kind, "desk.remind");
    assert.deepEqual(body.input, { recipient_ref: "recipient" });
  });
  await workspace({ action_ref: row.action_ref }, call => call.path === actions + row.action_ref ? json(row) : write(call),
    async ({ host, calls }) => {
      await click(button(detailsOf(host), "Send reminder"));
      assert.ok(calls.every(c => c.method === "GET"));
      await click(button(host, "Confirm reminder"));
      assert.match(host.textContent, /Reminder request recorded/);
      assert.doesNotMatch(host.textContent, /delivered|recipient|email/);
    });
});

test("W12 notices and actions retain separate counts and single-read semantics", async () => {
  const row = { notice_ref: "N20", action_ref: "A20", revision: "N1", kind: "ordinary", created_at: at(-100), read_at: null, legacy_id: null };
  let read = false;
  const write = commit({ recorded: true }, body => {
    assert.deepEqual(body.target, { notice_ref: row.notice_ref });
    assert.equal(body.condition, "N1");
    assert.equal(body.kind, "desk.read");
    read = true;
  });
  await workspace({ panel: "notices" }, c => {
    if (c.path === notices + "?limit=20") return json({ items: [{ ...row, read_at: read ? at(0) : null }], complete: true, unread: read ? 0 : 1, next: null });
    return write(c);
  }, async ({ host, calls }) => {
    assert.ok(links(host).includes("/my/workbench?action_ref=A20"));
    await click(button(host, "Mark as read"));
    assert.equal(calls.filter(c => c.method === "POST").length, 2);
    assert.ok(calls.some(c => c.path === notices + "/N20/read"));
    assert.doesNotMatch(host.textContent, /Mark as read/);
  });
});

test("H01 H04 unresolved and unknown stay separate, only a complete same-cut read can clear", async () => {
  const row = makeAction("audit", { kind: "file_proposal", source: "proposals", role: "owner", route_kind: "sharing",
    target: { session_id: id(90), proposal_id: id(91) } });
  const check = at(-100);
  const duty = { ...row, responsibility_ref: "R1", state: "unresolved", disposition: "original", checked_at: check, recheck_at: null };
  let response = { items: [duty], complete: false, cleared: false, checked_at: check, updates: false, next: null, coverage: [
    { source: "secret_records", state: "unknown" }, { source: "proposals", state: "unresolved" },
  ] };
  await workspace({ panel: "handover" }, c => c.path === prefix + "/handover?limit=20" ? json(response) : undefined,
    async ({ host }) => {
      assert.match(host.textContent, /Review file proposal/);
      assert.match(host.textContent, /not verified|still need verification/i);
      assert.doesNotMatch(host.textContent, /secret_records|All checked/);
      assert.ok(links(host).includes("/my/workbench?panel=sharing&session_id=" + id(90) + "&proposal_id=" + id(91)));
      response = { ...response, items: [], coverage: [], cleared: true, complete: true };
      await event("openlinker:workbench-refresh");
      assert.doesNotMatch(host.textContent, /All checked/);
      response = { ...response, coverage: [{ source: "proposals", state: "clear" }], checked_at: at(0) };
      await event("openlinker:workbench-refresh");
      assert.match(host.textContent, /All checked as of/);
      response = { ...response, complete: false, cleared: false, updates: true };
      await event("openlinker:workbench-refresh");
      assert.doesNotMatch(host.textContent, /All checked/);
    });
});

test("W3 execution checks stay with operators after the user's work is complete", async () => {
  for (const [reason, en, zh] of [
    ["execution_unknown", /Approval received.*operator.*no further action/i, /已收到批准.*专责.*无需再次审批/],
    ["verify_execution", /Stop unconfirmed.*operator.*no further action/i, /未证实停止.*专责.*无需操作/],
    ["wait_stop", /Stop requested.*awaiting confirmation/i, /已请求停止.*等待确认/],
    ["wait_execution", /Execution in progress.*no further action/i, /仍在执行.*无需操作/],
    ["stop_requested", /Access revoked.*stop unconfirmed/i, /已撤权.*尚未证实停止/],
  ]) {
    for (const locale of ["en", "zh"]) {
      const approval = reason === "execution_unknown";
      const check = at(-100);
      const source = approval ? "interactions" : reason === "stop_requested" ? "grants" : "sessions";
      const row = makeAction("residual", { source, kind: approval ? "verify_execution" : reason, reason,
        lane: reason.startsWith("wait_") ? "waiting" : "verify", role: approval ? "approver" : "owner",
        target: approval ? { request_ref: id(52) } : {}, route_kind: approval ? "interaction" : "session",
        responsibility_ref: "R7", state: "unresolved", disposition: "specialist", checked_at: check,
        recheck_at: null, allowed_actions: approval ? ["lookup"] : [], can_snooze: false });
      const report = { items: [row], complete: true, cleared: false, checked_at: check, next: null,
        coverage: [{ source, state: "unresolved" }] };
      for (const panel of ["handover", "closeout"]) {
        await workspace({ panel }, c => c.path === prefix + "/" + panel + "?limit=20" ? json(report) : undefined,
          async ({ host, calls }) => {
            assert.match(host.textContent, locale === "en" ? en : zh);
            assert.doesNotMatch(host.textContent, locale === "zh" ? en : zh);
            assert.doesNotMatch(host.textContent, /All checked|已核清/);
            assert.ok(calls.every(c => c.method === "GET"));
          }, { locale });
      }
      await workspace({ panel: "closeout", responsibility_ref: "R7" },
        c => c.path === prefix + "/closeout/R7" ? json(row) : undefined, async ({ host, calls }) => {
          assert.match(host.textContent, locale === "en" ? en : zh);
          assert.ok(calls.every(c => c.method === "GET"));
        }, { locale });
    }
  }
});

test("V07 minimal personal closeout rechecks the exact reference before displaying a route", async () => {
  const row = makeAction("close", { responsibility_ref: "R2", checked_at: at(0) });
  for (const match of [true,false]) {
    await workspace({ panel: "closeout", responsibility_ref: "R2" }, c =>
      c.path === prefix + "/closeout/R2" ? json({ ...row, responsibility_ref: match ? "R2" : "R3" }) : undefined,
    async ({ host, calls }) => {
      assert.equal(links(host).includes("/my/collaboration/Iclose"), match);
      assert.ok(calls.every(c => c.method === "GET"));
    });
  }
});

test("W10 recent receipts never echo private input and a stale op_ref cannot open other results", async () => {
  const ticket = operation({ kind: "desk.read", intent_id: "window." + id(7) }, "committed", { result: { recorded: true } });
  await workspace({ panel: "operations" }, c => c.path === prefix + "/operations?recent=1&limit=20"
    ? json({ items: [ticket], next: null }) : undefined, async ({ host }) => {
    assert.match(host.textContent, /Mark as read/);
    assert.match(host.textContent, /Recorded/);
    assert.doesNotMatch(host.textContent, /intent_id|recorded":/);
  });
  await workspace({ panel: "operations", op_ref: "mine" }, c => c.path === prefix + "/operations/mine" ? json(ticket) : undefined,
    async ({ host }) => assert.doesNotMatch(host.textContent, /Mark as read|op-1/));
});

test("W01 partial source continuations use the original cursor, never a new global count", async () => {
  const data = deskPage([], { counts: null, lane_counts: null, complete: false, coverage: [{ source: "work", state: "partial", cursor: "source-cut" }] });
  const row = makeAction("end");
  await workspace({}, c => {
    if (c.path === firstPage) return json(data);
    if (c.path === firstPage + "&cursor=source-cut") return json(deskPage([group("last", row)]));
  }, async ({ host }) => {
    await click(button(host, "Continue checking"));
    assert.match(host.textContent, /Report end/);
  });
});
