import test from "node:test";
import assert from "node:assert/strict";
import { loadSources } from "./collaboration-harness.mjs";
import { id } from "./collaboration-automation-fixtures.mjs";
import { group, makeAction, deskPage } from "./collaboration-next-fixtures.mjs";

loadSources();
const routes = () => import("@/components/collaboration/next/routes");
const schemas = () => import("@/components/collaboration/next/desk-schema");
const core = "/my/collaboration";
const desk = "/my/workbench";

test("W13 C03 public deep-link parser only accepts supported panels and parent-bound typed locations", async () => {
  const { parseLocation, workbenchHref } = await routes();
  assert.deepEqual(parseLocation({}), { panel: "desk", target: {} });
  for (const [panel, target] of [
    ["desk", { action_ref: "A1" }], ["desk", { lane: "verify" }], ["handover", {}],
    ["notices", {}], ["closeout", { responsibility_ref: "R1" }], ["operations", { op_ref: "O" }],
    ["checks", { group_id: "G", run_ref: "RUN" }], ["checks", { offer_id: "F" }],
    ["checks", { item_id: "I", delivery_id: "D", review_id: "R" }], ["checks", { draft_id: "A" }],
    ["sharing", { item_id: "I", delivery_id: "D", source_delivery_id: "E" }],
    ["sharing", { session_id: "S", source_ref: "T" }], ["sharing", { session_id: "S", proposal_id: "Q" }],
    ["sharing", { session_id: "S", turn_id: "T" }], ["sharing", { snapshot_id: "Y" }],
    ["sharing", { upload_id: "U" }], ["sharing", { declaration_ref: "T" }], ["devices", { device_id: "Z" }],
  ]) {
    const actual = parseLocation({ panel, ...target });
    assert.deepEqual(actual, { panel, target });
    const href = workbenchHref(actual);
    const url = new URL(href, "https://web.test");
    assert.equal(url.pathname, desk);
    assert.deepEqual(parseLocation(Object.fromEntries(url.searchParams)), actual);
  }
  for (const bad of [
    { panel: ["desk", "checks"] }, { panel: "old" }, { tab: "mine" }, { lane: "any" },
    { action_ref: ["a", "a"] }, { action_ref: "x/other" }, { action_ref: "%2e%2e" },
    { panel: "checks", run_ref: "R" }, { panel: "checks", group_id: "G", url: "https://test" },
    { panel: "sharing", proposal_id: "P" }, { panel: "sharing", delivery_id: "D" },
    { panel: "sharing", snapshot_id: "S", invitation_code: "secret" }, { panel: "sharing", state: "raw" },
    { panel: "devices", endpoint: "secret" }, { panel: "notices", notice_ref: "N" },
    { panel: "operations", key: "do-not-send" }, { panel: "desk", item_id: "I" },
    { panel: "desk", action_ref: "a", responsibility_ref: "r" }, { panel: "checks", code: "secret" },
    { panel: "handover", target: "https://elsewhere.test" }, { panel: "devices", action_ref: "a", device_id: "D" },
  ]) assert.equal(parseLocation(bad), null, JSON.stringify(bad));
});

test("C03 W02 W03 W04 W08 real object locations, delegation launch intents and legacy views are exact and never supplied URLs", async () => {
  const { destination } = await routes();
  const { workLink } = await import("@/lib/collaboration/routes");
  for (const [kind, target, expected] of [
    ["item", { item_id: "I", action_ref: "p" }, core + "/I"],
    ["item", { item_id: "I", blocker_id: "W" }, core + "/I?blocker=W"],
    ["item", { item_id: "I", review_id: "Q", delivery_id: "D" }, core + "/I?review=Q"],
    ["item", { item_id: "I", round_id: "R", delivery_id: "D" }, core + "/I?round=R"],
    ["offer", { offer_id: "F" }, core + "?offer=F"], ["inclusion", { inclusion_id: "Y" }, core + "?inclusion=Y"],
    ["interaction", { request_ref: id(3) }, "/my/agent-requests?request_ref=" + id(3)],
    ["delegation", { intent_id: id(4) }, "/my/delegations?intent_id=" + id(4)],
    ["operation", { op_ref: "op", realm: "next" }, desk + "?panel=operations&op_ref=op"],
    ["operation", { op_ref: "op", realm: "work" }, core + "?operation=op"],
    ["access", {}, "/my/collaboration-access"], ["flow", { item_id: "I", flow_id: id(2) }, core + "/I?flow=" + id(2)],
    ["gate", { gate_id: id(3) }, core + "?gate=" + id(3)],
    ["roster", { roster_id: id(4) }, core + "?roster=" + id(4)],
    ["session", { session_id: id(5) }, core + "?session=" + id(5)],
    ["plan", { plan_id: id(6) }, core + "?plan=" + id(6)],
    ["sharing", { session_id: "S", proposal_id: "P" }, desk + "?panel=sharing&session_id=S&proposal_id=P"],
    ["checks", { group_id: "G", run_ref: "R" }, desk + "?panel=checks&group_id=G&run_ref=R"],
  ]) {
    assert.equal(destination(kind, target), expected);
    if (expected === core || expected.startsWith(core + "/") || expected.startsWith(core + "?")) {
      const url = new URL(expected, "https://web.test");
      const item = url.pathname.startsWith(core + "/") ? url.pathname.slice(core.length + 1) : undefined;
      assert.ok(workLink(Object.fromEntries(url.searchParams), item), expected);
    }
  }
  for (const [kind, target] of [
    ["external", { href: "https://other.test" }], ["item", { item_id: "I", next: "other" }],
    ["item", { blocker_id: "W" }], ["item", { item_id: "../other" }], ["offer", { offer_id: "F", href: "X" }],
    ["operation", { op_ref: "op", realm: "unknown" }], ["gate", { gate_id: "bad" }],
    ["interaction", { request_ref: "../bad" }], ["delegation", { intent_id: id(1).slice(0, 20) }],
    ["sharing", { proposal_id: "Q" }], ["checks", { run_ref: "R" }],
  ]) assert.equal(destination(kind, target), null);
  assert.equal(workLink({ gate: "not-uuid" }), null);
  assert.equal(workLink({ roster: id(1), plan: id(2) }), null);
});

test("W05 W06 W07 totals cannot contradict source coverage, source errors do not turn into empty results and two groups never merge", async () => {
  const { deskResponse } = await schemas();
  const first = makeAction("one");
  const second = makeAction("two", { label: first.label });
  const rows = [group("one", first), group("two", second)];
  const good = deskPage(rows);
  assert.deepEqual(deskResponse.parse(good).groups, rows);
  const partial = deskPage(rows, { complete: false, counts: null, lane_counts: null,
    coverage: [{ source: "work", state: "ready" }, { source: "other", state: "unknown", retry: "reload_source" }] });
  assert.equal(deskResponse.parse(partial).counts, null);
  for (const bad of [
    { ...good, schema: 1 }, { ...good, complete: false }, { ...good, counts: null },
    { ...good, lane_counts: null }, { ...good, shown: { groups: 1, actions: 1 } },
    { ...good, coverage: [{ source: "work", state: "unknown" }] },
    { ...partial, counts: good.counts }, { ...partial, lane_counts: good.lane_counts },
    deskPage([group("one", first), group("two", first)]), deskPage([group("one", first), group("one", second)]),
    deskPage([group("one", { ...first, revision: "P1" })]),
    deskPage([group("one", { ...first, lane: "waiting" })]),
    deskPage([group("one", { ...first, verify: { votes_needed: 1 } })]),
    deskPage([group("one", ...Array.from({ length: 6 }, (_, i) => makeAction("long" + i)))]),
  ]) assert.equal(deskResponse.safeParse(bad).success, false);
});

test("W01 W06 real Core targets preserve the current vote, scoped waiting and legacy locators without leaking other seats", async () => {
  const { actionDetail } = await schemas();
  const { destination, panelTarget } = await routes();
  const target = { type: "round", item_id: id(1), slot: "R1", round_id: id(2), action_ref: id(3) };
  const view = actionDetail.parse(makeAction("review", { target, route_kind: "checks", kind: "review",
    required: true, V: "V3", voted: false, other_votes: 1 }));
  assert.equal(view.voted, false);
  assert.equal(Object.hasOwn(view, "other_votes"), false);
  assert.deepEqual(panelTarget("checks", target), { item_id: id(1), round_id: id(2) });
  assert.equal(destination("item", target), core + "/" + id(1) + "?round=" + id(2));
  assert.equal(destination("item", { type: "item", item_id: id(1), slot: "O", offer_id: id(2), action_ref: id(3) }), core + "/" + id(1));
  assert.equal(destination("item", { ...target, type: "blocker" }), null);
  assert.equal(destination("session", { session_id: id(1), member_id: id(2) }), core + "?session=" + id(1));
  assert.equal(destination("roster", { roster_id: id(1), membership_id: id(2) }), core + "?roster=" + id(1));
  assert.equal(destination("access", { grant_id: id(1), agent_id: id(2) }, "access_application"),
    "/hub/agents/" + id(2) + "/collaborators");
  assert.equal(destination("access", { grant_id: id(1), agent_id: id(2) }, "access_membership"), "/hub/shared");
  assert.ok(actionDetail.safeParse(makeAction("verify", { verify: { realm: "interaction", allowed: ["lookup"], last_checked_at: null } })).success);
  const flow = actionDetail.parse(makeAction("flow", {
    route_kind: "gate", kind: "confirm", source: "flows",
    target: { item_id: id(1), flow_id: id(2), stage_id: id(3), gate_id: id(4), generation: 7, plan_revision: 3 },
  }));
  assert.equal(destination("gate", flow.target, "answer"), core + "?gate=" + id(4));
  assert.equal(destination("gate", flow.target, "confirm"), core + "/" + id(1) + "?flow=" + id(2));
  assert.equal(destination("flow", { ...flow.target, redirect: "other" }), null);
});
