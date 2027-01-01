import assert from "node:assert/strict";
import test from "node:test";
import { expires, part, parts, page, item } from "./collaboration-extensions-fixtures.mjs";
import { scenario, h, act, mount, click, button, field, type, findButton, offer } from "./collaboration-next-checks-harness.mjs";
import { setup, group, run, budget, eligibility, completion, policy, trackDisplay, coordination } from "./collaboration-next-checks-fixtures.mjs";

const fresh = () => new Date().toISOString();
const first = { alias: "North", target_ref: "T1", branch: "main", observation_ref: "O1", freshness: "current", state: "open",
  checks: "passed", head: "head-123", checked_commit: "attempt-123", contacted: false, can_acknowledge: true };
const merged = { ...first, state: "merged", merge_commit: "landing-point", merged_at: "2026-12-23T01:00:00Z", can_acknowledge: false };
const privateTracking = { ...group, group_id: "G1", required: false, reason: "coordinate", policy: trackDisplay,
  available_actions: ["tracking.refresh", "tracking.end", "tracking.acknowledge"], run_ref: undefined, proof_ref: undefined };
const manifest = { checkouts: [{ alias: "North", branch: "main", commit: "actual-checkout", extra_commits: true }],
  environment: "linux-2026", suites: ["Combined suite"], max_cost: 1255, currency: "USD", payer: "Cost centre B",
  provider: "Managed", disclosure: "Report", configuration: "cfg-version-7" };
const plan = { ...group, reason: "ready", available_actions: ["regression.preview", "regression.start","tracking.refresh"],
  manifest_ref: "M1", manifest, planning_ref: "PLAN", authors: 0, completion_range: completion, expires_at: expires,
  run_ref: undefined, proof_ref: undefined };
const arrangement = { ...coordination, planning_ref: "PLAN" };
const display = { manifest, expected_seq: 7, used: 1, reserved: 0, remaining: 2, coordination: arrangement,
  completion_range: completion, common_start: policy.common_start, common_end: policy.common_end, latest_submit_at: policy.common_end };
const preview = { preview_ref: "PP", expires_at: expires, display };
const start = async (state = plan, rows = [merged], options = {}) => {
  const s = scenario({ target: { group_id: state.group_id }, ...options });
  setup(s.next);
  const path = "/check-groups/" + state.group_id;
  s.next.set(path, state);
  s.next.set(path + "/targets", { group_id: state.group_id, X: state.X, items: rows.map(row => ({ observed_at: fresh(), ...row })) });
  s.next.set(path + "/runs", { ...budget, items: [] });
  s.results.set("regression.preview", preview);
  s.results.set("regression.start", { run_ref: "NEW", seq: 7 });
  const { default: Checks } = await import("@/components/collaboration/next/checks/index");
  return { ...s, path, renderPanel: () => h(Checks, { ...s.panel }) };
};
const enabled = (host, name) => findButton(host, name)?.disabled === false;

test("G01 workbench starts from personal items and invitations, with no manual target fields or assumed access", async () => {
  const { renderPanel, original } = await start(plan, [], { target: {}, locale: "en" });
  original.set("/items?view=mine", page(item));
  original.set("/offers?view=mine", page(offer));
  await mount(renderPanel, async host => {
    assert.match(host.textContent, /My connections/);
    assert.ok(host.textContent.includes(item.title));
    assert.ok(host.textContent.includes(offer.offer_id));
    assert.ok(!host.querySelector('input[type=text],textarea'));
  });
});

test("G03 G06 G08 current A can be acknowledged while B is pending or hidden, with the exact X and observation", async () => {
  const { renderPanel, writes, results } = await start(privateTracking, [first,
    { ...first, alias: "West", target_ref: "T2", checks: "pending", observation_ref: "O2", can_acknowledge: false },
    { ...first, alias: "SECRET", target_ref: "T3", freshness: "unauthorized", observation_ref: "O3", can_acknowledge: false }]);
  results.set("tracking.acknowledge", { revision: 9 });
  await mount(renderPanel, async host => {
    assert.match(host.textContent, /North/);
    assert.match(host.textContent, /West/);
    assert.match(host.textContent, /有权人在仓库核对合入/);
    assert.match(host.textContent, /attempt-123/);
    assert.doesNotMatch(host.textContent, /SECRET/);
    assert.equal([...host.querySelectorAll("button")].filter(b => b.textContent === "登记已联系").length, 1);
    await click(button(host, "登记已联系"));
    assert.deepEqual(writes, [{ kind: "tracking.acknowledge", target: { group_id: "G1" }, condition: "X8",
      input: { target_ref: "T1", observation_ref: "O1", remind_at: null } }]);
    assert.ok(!findButton(host, "预览回归"));
  });
});

test("G06 G08 reminders must be future, within thirty days and attached to the same observation", async () => {
  const { renderPanel, next, path, panel, writes } = await start(privateTracking, [first]);
  await mount(renderPanel, async (host, render) => {
    const fieldName = /下次提醒/;
    await type(field(host, fieldName), "2020-09-01T01:00");
    assert.equal(enabled(host, "登记已联系"), false);
    await type(field(host, fieldName), "2099-09-01T01:00");
    assert.equal(enabled(host, "登记已联系"), false);
    next.set(path + "/targets", { group_id: "G1", X: "X9", items: [{ ...first, alias: "SECRET" }] });
    panel.epoch++;
    await render();
    assert.equal(enabled(host, "登记已联系"), false);
    assert.doesNotMatch(host.textContent, /North|SECRET/);
    assert.deepEqual(writes, []);
  });
});

test("G02 G08 failed rerun preserves merge facts, refresh is explicit and ending is limited to private groups", async () => {
  const { renderPanel, writes } = await start({ ...privateTracking, reason: "failed" }, [{ ...merged, checks: "failed" }]);
  await mount(renderPanel, async host => {
    assert.match(host.textContent, /landing-point/);
    assert.match(host.textContent, /失败/);
    assert.ok(!findButton(host, "登记已联系"));
    await click(button(host, "刷新检查"));
    await click(button(host, "结束个人跟踪"));
    assert.equal(writes.length, 1);
    await click(button(host, "确认结束跟踪"));
    assert.deepEqual(writes, ["tracking.refresh", "tracking.end"].map((kind, i) => ({
      kind, condition: "X8", target: { group_id: "G1" }, input: i ? { reason: "manual" } : {},
    })));
  });
});

test("G07 an active lead rechecks with X, then binds with a new connection eligibility while old work remains uncleared", async () => {
  const { renderPanel, writes, results } = await start({ ...group, reason: "unbound", bound: false, prior_cleared: false,
    available_actions: ["required.recheck", "required.bind"] });
  results.set("required.recheck", eligibility);
  results.set("required.bind", { revision: 9 });
  await mount(renderPanel, async host => {
    assert.ok(!findButton(host, "预览回归"));
    assert.ok(!findButton(host, "结束个人跟踪"));
    await type(field(host, /本人连接/), "C1");
    await click(button(host, "核验现任资格"));
    await click(button(host, "绑定此连接"));
    assert.deepEqual(writes, [
      { kind: "required.recheck", target: { group_id: "G3" }, condition: "X8", input: { connection_ref: "C1" } },
      { kind: "required.bind", target: { group_id: "G3" }, condition: "X8", input: { connection_ref: "C1", eligibility_ref: "EL1" } },
    ]);
  });
});

test("G09 G10 G15 V09 one explicit preflight and reservation use the server sequence, manifest, plan and exact X", async () => {
  const { renderPanel, writes, results, next, path } = await start();
  const command = { target: { group_id: "G3" }, condition: "X8" };
  results.set("regression.start", { run_ref: "NEW", seq: 7 });
  next.set(path + "/runs/NEW", { ...run, run_ref: "NEW", seq: 7, status: "reserved", applicable: false, proof_ref: undefined });
  await mount(renderPanel, async host => {
    assert.ok(!enabled(host, "预览回归"));
    await click(field(host, /确认已协调/));
    await click(button(host, "预览回归"));
    assert.deepEqual(writes, [{ kind: "regression.preview", ...command, input: { manifest_ref: "M1", expected_seq: 7, coordination: arrangement } }]);
    for (const text of ["actual-checkout","额外提交","cfg-version-7","Combined suite","Cost centre B","USD","linux-2026","7","预留","2098"]) {
      assert.ok(host.textContent.includes(text), text);
    }
    const confirm = button(host, "确认开始回归");
    assert.equal(confirm.disabled, true);
    await click(field(host, /核对了实际检出/));
    await act(async () => { confirm.click(); confirm.click(); });
    assert.deepEqual(writes[1], { kind: "regression.start", ...command, input: { manifest_ref: "M1", preview_ref: "PP", expected_seq: 7 } });
    assert.equal(writes.length, 2);
    assert.match(host.textContent, /已在本地预留/);
    assert.ok(!enabled(host, "确认开始回归"));
  });
});

test("G10 G13 G15 missing, exhausted, ended, stale or uncleared facts never offer execution, even with an inconsistent action list", async () => {
  for (const change of [
    { planning_ref: undefined }, { authors: undefined }, { completion_range: undefined }, { expected_seq: undefined },
    { manifest_ref: undefined }, { manifest: undefined }, { bound: false }, { required: false }, { ended: true },
    { prior_cleared: false }, { reason: "code_failed" }, { reason: "quarantined" }, { reason: "unknown" },
    { used: 3, remaining: 0 }, { reserved: 1, remaining: 1 }, { reason: "exhausted" }, { available_actions: [] },
  ]) {
    const { renderPanel, writes } = await start({ ...plan, ...change });
    await mount(renderPanel, async host => {
      assert.ok(!findButton(host, "预览回归"), JSON.stringify(change));
      assert.deepEqual(writes, []);
    });
  }
  for (const mismatch of [{ freshness: "stale" }, { state: "closed_unmerged" }, { checks: "failed" }]) {
    const { renderPanel } = await start(plan, [{ ...merged, ...mismatch }]);
    await mount(renderPanel, async host => assert.ok(!findButton(host, "预览回归")));
  }
});

test("G09 G10 changed sequence, lost initial display, lookup-only receipt or changed planning basis invalidate execution", async () => {
  for (const invalid of [null, { preview_ref: "PP", expires_at: expires },
    { ...preview, display: { ...display, expected_seq: 8 } }, { ...preview, display: { ...display, manifest: { ...manifest, suites: [] } } },
    { ...preview, expires_at: "2020-01-01T01:00:00Z" }, preview]) {
    const { renderPanel, panel, results, path, next } = await start();
    results.set("regression.preview", invalid);
    await mount(renderPanel, async (host, render) => {
      await click(field(host, /确认已协调/));
      await click(button(host, "预览回归"));
      if (invalid === preview) {
        assert.ok(button(host, "确认开始回归"));
        panel.epoch++;
        await render();
        assert.ok(button(host, "确认开始回归"));
        next.set(path, { ...plan, planning_ref: "PLAN2" });
        panel.epoch++;
        await render();
      }
      assert.ok(!findButton(host, "确认开始回归"));
    });
  }
});

test("G10 G17 real optional child selection refreshes the planning basis, with one time window per distinct author", async () => {
  const { renderPanel, path, next, original, reads } = await start({ ...plan, authors: 1 });
  original.set("/items/I/parts", { ...parts, items: [part, { ...part, required: false, child_id: "I3", part_id: "P2",
    candidate: { ...part.candidate, delivery_id: "D31" }, requirement: "Optional child" }] });
  next.set(path + "?include_parts=P2", { ...plan, authors: 2, planning_ref: "PLAN2" });
  await mount(renderPanel, async host => {
    assert.ok(!enabled(host, "预览回归"));
    await click(field(host, /Optional child/));
    assert.ok(reads.includes(path + "?include_parts=P2"));
    assert.equal(host.querySelectorAll('input[type="datetime-local"]').length, 4);
    assert.equal(enabled(host, "预览回归"), false);
  });
});

test("G09 G10 rotating signed plans do not lose a preview before expiry; the stable scope and true hard deadline still bind it", async () => {
  const actual = { ...manifest, disclosure: { disclosure_ref: "S1", label: "Report", fields: ["actual-commit","suite-names"] } };
  const issued = new Date(Date.now() + 480_000).toISOString();
  const active = { ...plan, manifest: actual, planning_scope_ref: "SC1", planning_ref: "P".repeat(570),
    available_actions: ["regression.preview"], expires_at: issued, hard_until: expires };
  const { renderPanel, panel, writes, results, next, path } = await start(active);
  results.set("regression.preview", { ...preview, expires_at: issued, display: { ...display, manifest: actual,
    coordination: { ...arrangement, planning_ref: active.planning_ref } } });
  await mount(renderPanel, async (host, render) => {
    await click(field(host, /确认已协调/));
    await click(button(host, "预览回归"));
    assert.equal(writes[0].input.coordination.planning_ref, active.planning_ref);
    assert.ok(button(host, "确认开始回归"));
    assert.match(host.textContent, /actual-commit/);
    next.set(path, { ...active, planning_ref: "ROTATED" });
    panel.epoch++;
    await render();
    assert.ok(button(host, "确认开始回归"));
    next.set(path, { ...active, planning_ref: "ROTATED2", planning_scope_ref: "SC2" });
    panel.epoch++;
    await render();
    assert.ok(!findButton(host, "确认开始回归"));
  });
});

test("G10 a hard material deadline is separate from the eligibility to confirm a preview", async () => {
  const { renderPanel } = await start({ ...plan, hard_until: "2098-11-09T05:00:00Z" });
  await mount(renderPanel, async host => {
    assert.equal(field(host, /确认已协调/).disabled, true);
    assert.equal(enabled(host, "预览回归"), false);
  });
});

test("G10 refreshing an unchanged source still confirms the initial receipt and respects its own planning deadline", async () => {
  const pending = { ...plan, planning_scope_ref: "SC1", planning_ref: "A".repeat(1068), hard_until: expires,
    expires_at: new Date(Date.now() + 480_000).toISOString() };
  for (const expired of [false, true]) {
    const { renderPanel, panel, writes, results, next, path } = await start(pending);
    results.set("regression.preview", { ...preview, expires_at: pending.expires_at, display: { ...display,
      coordination: { ...arrangement, planning_ref: pending.planning_ref } } });
    await mount(renderPanel, async (host, render) => {
      await click(field(host, /确认已协调/));
      await click(button(host, "预览回归"));
      next.set(path, { ...pending, planning_ref: "fresh", expires_at: expired ? "2020-03-01T04:00:00Z" : expires });
      panel.epoch++;
      await render();
      if (expired) assert.ok(!findButton(host, "确认开始回归"));
      else {
        await click(field(host, /核对了实际检出/));
        await click(button(host, "确认开始回归"));
        assert.deepEqual(writes[1], { kind: "regression.start", target: { group_id: "G3" }, condition: "X8",
          input: { manifest_ref: "M1", preview_ref: "PP", expected_seq: 7 } });
      }
    });
  }
});

test("H01 G11 G12 an exact custody receipt remains usable without former-lead budget or disclosure access", async () => {
  for (const canStop of [true, false]) {
    const { renderPanel, path, next, writes, results, reads } = await start(group, [], { target: { group_id: "G3", run_ref: "E7" } });
    next.set(path, new Error("Forbidden"));
    next.set(path + "/runs/E7", { run_ref: "E7", E: "E5", seq: 1, status: canStop ? "unknown" : "stop_requested",
      reason: "custody", applicable: false, can_stop: canStop, next_check_at: expires });
    results.set("regression.stop", { run_ref: "E7", stop_state: "stop_requested" });
    await mount(renderPanel, async host => {
      assert.match(host.textContent, /仅限核对或按权查停/);
      assert.doesNotMatch(host.textContent, /剩余次数|累计上限|执行额度|打开检查详情/);
      assert.deepEqual(reads, [path + "/runs/E7"]);
      if (canStop) {
        await click(button(host, "请求停止"));
        await click(button(host, "确认请求停止"));
        assert.deepEqual(writes, [{ kind: "regression.stop", target: { group_id: "G3", run_ref: "E7" }, condition: "E5", input: {} }]);
      }
      assert.match(host.textContent, /等待核实停止/);
      assert.ok(!findButton(host, "请求停止"));
    });
  }
});

test("G14 unavailable regression budget is not presented as three unused attempts", async () => {
  const { renderPanel, client } = await start({ ...group, used: 0, reserved: 0, remaining: 3 });
  client.features.regression.can_read = false;
  await mount(renderPanel, async host => {
    assert.doesNotMatch(host.textContent, /剩余次数|累计上限/);
    assert.ok(!findButton(host, "预览回归"));
  });
});

test("G11 G12 G14 narrow custody can stop by E while group is inaccessible, pending or unknown never implies stopped", async () => {
  for (const status of ["unknown","running","stop_requested"]) {
    const { renderPanel, path, next, writes, results } = await start(group, [], { target: { group_id: "G3", run_ref: "E7" } });
    next.set(path, new Error("Forbidden"));
    next.set(path + "/runs/E7", { ...run, status, reason: status, applicable: false, can_stop: status !== "stop_requested",
      ended_at: undefined, proof_ref: undefined, expires_at: undefined });
    results.set("regression.stop", { run_ref: "E7", stop_state: "stop_requested" });
    await mount(renderPanel, async host => {
      if (status !== "stop_requested") {
        await click(button(host, "请求停止"));
        await click(button(host, "确认请求停止"));
        assert.deepEqual(writes, [{ kind: "regression.stop", target: { group_id: "G3", run_ref: "E7" }, condition: "E5", input: {} }]);
      }
      assert.match(host.textContent, /已请求停止|等待核实停止/);
      assert.doesNotMatch(host.textContent, /已停止/);
      assert.ok(!enabled(host, "确认请求停止"));
      assert.ok(!findButton(host, "预览回归"));
    });
  }
});
