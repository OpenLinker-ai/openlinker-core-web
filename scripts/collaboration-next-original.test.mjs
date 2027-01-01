import assert from "node:assert/strict";
import test from "node:test";
import { h, mounted, waitFor } from "./collaboration-next-dom.mjs";
import { json, time, examplePage } from "./collaboration-harness.mjs";
import { gate, plan, session, roster, page, id } from "./collaboration-automation-fixtures.mjs";
import { capability, prefix, at } from "./collaboration-next-fixtures.mjs";

const original = "/api/v1/collaboration";
const { workPage } = await import("@/components/collaboration/frame");
const { WorkApp } = await import("@/components/collaboration/app");
const manifest = { features: {
  work_items: "on", work_notices_v1: true,
  work_extensions_v1: { flows: "on", sessions: "on", rosters: "on", plans: "on" },
} };
const caps = {
  schema: 1, account_ref: "self", deployment: "example", mode: "on",
  features: ["items", "notices", "flows", "sessions", "rosters", "plans"],
  allowed_actions: ["gate.answer","session.archive","plan.disable","roster.leave","preference.set"],
  intent_window: "window", window_expires_at: at(86400000),
};
function handle(extra) {
  return call => {
    if (call.path.endsWith("/openlinker.json")) return json(manifest);
    if (call.path === prefix + "/capabilities?schema=2") return json(capability());
    if (call.path === original + "/capabilities") return json(caps);
    if (call.path.startsWith(original + "/actions?")) return json({ ...examplePage, checked_at: time, refresh_available: false,
      unresolved_groups: 0, visible_groups: 0, visible_actions: 0, snoozed_groups: 0, snoozed_actions: 0 });
    return extra(call) ?? json({}, 404);
  };
}

test("W02 W03 W08 original pages recheck exact gate, transition, plan, roster, session and operation, without starting actions", async () => {
  const entries = [
    [{ gate: gate.gate_id }, "/gates/" + gate.gate_id, gate],
    [{ plan: plan.plan_id }, "/plans/" + plan.plan_id, plan],
    [{ roster: roster.roster_id }, "/rosters?view=mine", page(roster)],
    [{ session: session.session_id }, "/sessions/" + session.session_id, session],
    [{ view: "transition" }, "/my/transition", page()],
    [{ operation: "OP" }, "/operations?recent=1&op_ref=OP", page()],
  ];
  for (const [search, url, reply] of entries) {
    await mounted(() => workPage(search), handle(c => c.path === original + url ? json(reply) : null), async ({ host, calls }) => {
      assert.ok(calls.some(c => c.path === original + url), "Missing request for " + url);
      assert.ok(calls.every(c => c.method === "GET"));
      if (search.gate) assert.match(host.textContent, /Which cluster/);
      if (search.roster) assert.ok(calls.some(c => c.path.startsWith(original + "/rosters/" + roster.roster_id + "/members")));
    });
  }
});

test("W03 a mismatched gate never reveals old details or answers on behalf of another participant", async () => {
  await mounted(() => workPage({ gate: id(111) }), handle(c => c.path.endsWith(id(111)) ? json(gate) : null), async ({ host, calls }) => {
    assert.ok(calls.some(c => c.path.endsWith("/gates/" + id(111))));
    assert.doesNotMatch(host.textContent, /Which cluster|P-EXEC|P-ANSWER/);
    assert.equal(host.querySelectorAll('input[type="radio"]').length, 0);
  });
});

test("W13 current collaboration pages share next discovery and link to the workbench, independent controls avoid discovery", async () => {
  await mounted(() => h(WorkApp, { view: "list", locale: "en" }), handle(() => null), async ({ host, calls }) => {
    assert.ok(calls.some(c => c.path === prefix + "/capabilities?schema=2"));
    await waitFor(() => host.querySelector('a[href="/my/workbench"]'));
  });
  for (const view of ["access", "join", "personal-plans"]) {
    await mounted(() => h(WorkApp, { view, locale: "en" }), handle(() => null), async ({ calls }) => {
      assert.ok(calls.every(c => !c.path.startsWith(prefix)));
    });
  }
});
