import assert from "node:assert/strict";
import test from "node:test";
import { json } from "./collaboration-harness.mjs";
import { id } from "./collaboration-automation-fixtures.mjs";
import { act, button, click, choose, event, session, waitFor } from "./collaboration-next-dom.mjs";
import { capability, deskPage, group, makeAction, prefix } from "./collaboration-next-fixtures.mjs";
import { actions, detailsOf, firstPage, links, listOf, locationFor, workspace } from "./collaboration-next-workbench-fixtures.mjs";

const mine = (rows, change = {}) => deskPage(rows.map((a, i) => group("group" + i, a)), change);
const filter = (host, label) => host.querySelector('select[aria-label="' + label + '"]');

test("W01 W03 W04 W08 action-first workbench preserves independent steps, exact lookup, deadlines, keyboard focus and the source language", async () => {
  const a = makeAction("A", { label: "Release <a> & 你好", target: { item_id: "first", action_ref: "p1" } });
  const b = makeAction("B", { kind: "confirm_stage", source: "flows", role: "executor", route_kind: "flow",
    label: a.label, target: { item_id: "first", flow_id: id(10) }, can_snooze: false, allowed_actions: [] });
  const c = makeAction("C", { kind: "approve", source: "interactions", role: "approver", route_kind: "interaction",
    label: a.label, target: { request_ref: id(11) }, can_snooze: false, allowed_actions: [] });
  const page = deskPage([group("item-1", a, b), group("independent", c)]);
  await workspace({}, call => {
    if (call.path === firstPage) return json(page);
    const row = [a,b,c].find(row => actions + row.action_ref === call.path);
    if (row) return json(row);
  }, async ({ host, calls }) => {
    assert.match(host.textContent, /3 actions · 2 groups/);
    assert.equal(listOf(host).querySelectorAll("article").length, 2);
    assert.match(listOf(host).textContent, /Release <a> & 你好/);
    assert.equal(listOf(host).querySelectorAll("a").length, 0);
    assert.deepEqual(calls.filter(c => c.path.startsWith(actions)), []);
    const first = button(listOf(host), /Prepare delivery/);
    first.focus();
    await click(first);
    assert.ok(calls.some(c => c.path === actions + a.action_ref));
    const details = detailsOf(host);
    assert.ok(details.contains(document.activeElement));
    assert.equal(document.activeElement.tagName, "H2");
    assert.ok(links(details).includes("/my/collaboration/first"));
    assert.ok(details.querySelector("time[datetime]"));
    assert.match(details.textContent, /(?:UTC|GMT|Asia|America|Europe|Australia|Pacific|Africa)/);
    assert.match(details.textContent, /left|remaining/);
    await click(button(details, "Back to list"));
    assert.ok(document.activeElement === first);
    await click(button(listOf(host), /Confirm stage/));
    assert.ok(links(detailsOf(host)).includes("/my/collaboration/first?flow=" + id(10)));
    await click(button(detailsOf(host), "Back to list"));
    await click(button(listOf(host), /Review request/));
    assert.ok(links(detailsOf(host)).includes("/my/agent-requests?request_ref=" + id(11)));
    assert.ok(calls.every(c => c.method === "GET"));
  });
});

test("W05 W07 a slow source stays unknown and does not silently splice newly found earlier work into a frozen page", async () => {
  const one = makeAction("first");
  const later = makeAction("late");
  const anonymous = { source: "private_hidden_source", state: "unknown", retry: "reload_source" };
  const partial = mine([one], { counts: null, lane_counts: null, complete: false, coverage: [{ source: "work", state: "ready" }, anonymous] });
  let n = 0;
  await workspace({}, c => {
    if (c.path === firstPage) return json(n++ === 0 ? partial : mine([later, one]));
  }, async ({ host }) => {
    assert.match(host.textContent, /1 action shown/);
    assert.match(host.textContent, /sources.*verification/i);
    assert.doesNotMatch(host.textContent, /private_hidden_source|Nothing needs|No results/);
    await click(button(host, "Check sources"));
    assert.match(host.textContent, /New results/);
    assert.match(host.textContent, /1 action shown/);
    assert.doesNotMatch(listOf(host).textContent, /Report late/);
    await click(button(host, "Show updates"));
    assert.match(listOf(host).textContent, /Report late/);
    assert.match(host.textContent, /2 actions · 2 groups/);
  });
});

test("W07 20+1 groups and 5+2 actions use separate frozen cursors, healthy details survive a later-page count gap", async () => {
  const first = Array.from({ length: 7 }, (_, i) => makeAction("extra" + i));
  const groups = Array.from({ length: 20 }, (_, i) => group("g" + i, makeAction("plain" + i)));
  groups[0] = { ...group("g0", ...first.slice(0, 5)), more: "inside-1" };
  const counts = { groups: 21, actions: 27 };
  const page = deskPage(groups, { counts, next: "next-20" });
  page.lane_counts.mine = counts;
  const tail = mine([makeAction("last")], { complete: false, counts: null, lane_counts: null, updates: true });
  await workspace({}, call => {
    if (call.path === firstPage) return json(page);
    if (call.path === firstPage + "&cursor=next-20") return json(tail);
    if (call.path === prefix + "/desk/groups/g0?cursor=inside-1") return json(group("g0", ...first.slice(5)));
    if (call.path === actions + first[6].action_ref) return json(first[6]);
  }, async ({ host, calls }) => {
    assert.equal(listOf(host).querySelectorAll("article").length, 20);
    assert.match(host.textContent, /27 actions · 21 groups/);
    assert.doesNotMatch(host.textContent, /Report extra6/);
    await click(button(listOf(host), "More actions"));
    assert.equal(listOf(host).querySelector("article").querySelectorAll("button").length, 7);
    await click(button(listOf(host), /Report extra6/));
    assert.ok(links(detailsOf(host)).includes("/my/collaboration/Iextra6"));
    await click(button(detailsOf(host), "Back to list"));
    await click(button(host, "Next groups"));
    assert.equal(listOf(host).querySelectorAll("article").length, 1);
    assert.match(listOf(host).textContent, /Report last/);
    assert.match(host.textContent, /1 action shown/);
    assert.doesNotMatch(host.textContent, /27 actions/);
    assert.ok(calls.every(c => c.method === "GET"));
  });
});

test("W13 W14 English and Chinese empty variants, safe remembered filters, no carry-over after switching accounts", async () => {
  await workspace({}, () => json(deskPage()), async ({ host, calls, render }) => {
    assert.match(host.textContent, /当前没有轮到你的事项/);
    await choose(filter(host, "类型"), "flows");
    await choose(filter(host, "角色"), "executor");
    await choose(filter(host, "期限"), "today");
    assert.match(host.textContent, /这个筛选下没有结果/);
    const latest = new URL(calls.findLast(c => c.path.startsWith(prefix + "/desk?")).path, location.href);
    assert.deepEqual(Object.fromEntries(latest.searchParams), { lane: "mine", limit: "20", source: "flows", role: "executor", due: "today",
      zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
    assert.match(JSON.stringify(sessionStorage), /executor/);
    assert.doesNotMatch(JSON.stringify(sessionStorage), /test-me|private|Report/);
    globalThis.nextSession = session("other");
    await render();
    await waitFor(() => filter(host, "类型"));
    assert.equal(filter(host, "类型").value, "");
    globalThis.nextLocale = "en";
    await render();
    assert.match(host.textContent, /Nothing needs your attention/);
  }, { locale: "zh" });
});

test("W05 W06 unknown action codes and incomplete authority never expose internal names, vote counts, reminders or signed links", async () => {
  const row = makeAction("open", { source: "work", kind: "untranslated_kind", role: "other", label: null,
    lane: "waiting", route_kind: "external", reason: "not_disclosed", target: { url: "external" },
    recipient_ref: "another", allowed_actions: ["desk.snooze", "desk.remind"], can_snooze: true });
  const page = mine([row], { lane: "waiting" });
  page.lane_counts.waiting = page.shown;
  page.lane_counts.mine = { actions: 0, groups: 0 };
  await workspace({ lane: "waiting" }, c => c.path === actions + row.action_ref ? json(row) : json(page), async ({ host }) => {
    await click(listOf(host).querySelector("article button"));
    assert.doesNotMatch(host.textContent, /untranslated_kind|not_disclosed|another|Snooze|Send reminder|external/);
    assert.deepEqual(links(detailsOf(host)), []);
  });
});

test("W13 background refresh does not move focus, return uses a surviving successor and revoked details disappear immediately", async () => {
  const rows = ["first","next","last"].map(x => makeAction(x));
  let active = true;
  await workspace({}, c => {
    if (c.path === firstPage) return json(mine(active ? rows : rows.slice(1)));
    if (c.path === actions + rows[0].action_ref) return active ? json(rows[0]) : json({}, 404);
  }, async ({ host }) => {
    await click(button(listOf(host), /Report first/));
    const back = button(detailsOf(host), "Back to list");
    back.focus();
    active = false;
    await event("openlinker:workbench-refresh");
    assert.doesNotMatch(host.textContent, /Report first/);
    assert.ok(document.activeElement === back);
    assert.equal(links(detailsOf(host)).length, 0);
    await click(back);
    assert.ok(document.activeElement === button(listOf(host), /Report next/));
  });
});

test("W13 stale selected details, replaced parents, invalid links and signed-out redirects cannot reveal or route to other objects", async () => {
  const requests = ["Afirst","Asecond"].map(action_ref => makeAction(action_ref.slice(1)));
  const slow = Promise.withResolvers();
  await workspace({}, c => {
    if (c.path === firstPage) return json(mine(requests));
    if (c.path === actions + "Afirst") return slow.promise;
    if (c.path === actions + "Asecond") return json({ ...requests[1], label: "unauthorized", target: { item_id: "elsewhere" } });
  }, async ({ host }) => {
    await click(button(listOf(host), /Report first/));
    await click(button(detailsOf(host), "Back to list"));
    await click(button(listOf(host), /Report second/));
    await act(async () => slow.resolve(json({ ...requests[0], label: "too late" })));
    assert.doesNotMatch(host.textContent, /unauthorized|too late|elsewhere/);
    assert.deepEqual(links(detailsOf(host)), []);
  });
  for (const bad of [{ next: "https://elsewhere.test" }, { action_ref: ["a", "a"] }, { panel: "sharing", proposal_id: "Q" }]) {
    await assert.rejects(locationFor(bad), /not-found/);
  }
  globalThis.nextSession = { data: null, status: "unauthenticated" };
  try {
    await assert.rejects(locationFor({ action_ref: "private" }), /redirect:\/login\?callbackUrl=(?:%2Fmy%2Fworkbench|\/my\/workbench)$/);
  } finally { globalThis.nextSession = session(); }
});

test("W13 known deep links are rechecked against current rights even when absent from page one and never auto-submit", async () => {
  const row = makeAction("deep", { kind: "check_answer", target: { item_id: "I", blocker_id: "B" } });
  await workspace({ action_ref: row.action_ref }, c => c.path === actions + row.action_ref ? json(row) : undefined, async ({ host, calls }) => {
    assert.match(detailsOf(host).textContent, /Report deep/);
    assert.ok(links(detailsOf(host)).includes("/my/collaboration/I?blocker=B"));
    assert.ok(calls.every(c => c.method === "GET"));
  });
});

test("V15 closed and missing installations retain the original, approval, access, operation and explicit closeout paths", async () => {
  await workspace({}, () => undefined, async ({ host }) => {
    for (const path of ["/my/collaboration", "/my/agent-requests", "/my/collaboration-access", "/my/collaboration?view=operations"]) {
      assert.ok(links(host).includes(path));
    }
  }, { discoveryStatus: 404 });
  const caps = capability();
  caps.features.desk = { ...caps.features.desk, mode: "disabled", can_read: false, allowed_kinds: [] };
  await workspace({}, () => json({}, 404), async ({ host, calls }) => {
    assert.ok(links(host).includes("/my/workbench?panel=closeout"));
    assert.ok(links(host).includes("/my/workbench?panel=operations"));
    assert.equal(calls.some(c => c.path === firstPage), false);
  }, { caps });
});
