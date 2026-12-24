import assert from "node:assert/strict";
import test from "node:test";

import {
  deferred,
  discoveryDocument,
  discoveryReads,
  expireFeatureCache,
  gatedRequests,
  installHarness,
  json,
  nextTurns,
  recordFetch,
  requestedPaths,
} from "./presence-test-harness.mjs";

const { act, mount, render, click } = await installHarness({ url: "https://web.example.test/inbox" });
const { default: InboxPage } = await import("../src/app/inbox/page.tsx");

const agentId = "11111111-1111-4111-8111-111111111111";
const alertsPath = "/api/v1/creator/availability-alerts";
const notificationsPath = "/api/v1/notifications";

function alert(id, overrides = {}) {
  return {
    id,
    agent_id: agentId,
    agent_slug: "runtime-agent",
    agent_name: "Runtime Agent",
    type: "availability_failed",
    severity: "warning",
    availability_status: "unreachable",
    consecutive_failures: 3,
    title: "",
    message: "",
    last_error: "connect: connection refused",
    repair_hints: ["Check the endpoint URL"],
    created_at: "2026-12-23T08:00:00Z",
    updated_at: "2026-12-23T08:05:00Z",
    ...overrides,
  };
}

function notification(id, overrides = {}) {
  return {
    id,
    kind: "agent_run_waiting",
    resource: { type: "agent", id: agentId, slug: "runtime-agent", name: "Runtime Agent" },
    payload: { waiting_reason: "offline" },
    occurrence_count: 1,
    last_occurred_at: "2026-12-23T09:00:00Z",
    created_at: "2026-12-23T09:00:00Z",
    ...overrides,
  };
}

function alertNotification(id, alertId, overrides = {}) {
  return notification(id, {
    kind: "agent_availability_failed",
    payload: {
      alert_type: "availability_failed",
      severity: "warning",
      availability_status: "unreachable",
      consecutive_failures: 3,
    },
    source_alert_id: alertId,
    ...overrides,
  });
}

function inboxFetch(options) {
  const state = {
    presence: false,
    alerts: [],
    pages: {},
    notificationsStatus: 200,
    failCursor: undefined,
    readStatus: {},
    discovery: undefined,
    ...options,
  };
  const calls = recordFetch((call) => {
    if (call.path === "/.well-known/openlinker.json") {
      if (state.discovery) return state.discovery.promise.then(() => json(discoveryDocument(state.presence)));
      return json(discoveryDocument(state.presence));
    }
    if (call.path === alertsPath && call.method === "GET") {
      return json({
        items: state.alerts,
        total: state.alerts.length,
        unread: state.alerts.filter((item) => !item.read_at).length,
      });
    }
    if (call.path.startsWith(`${alertsPath}/`) && call.method === "POST") return json({ ok: true });
    if (call.path === notificationsPath && call.method === "GET") {
      if (state.notificationsStatus !== 200) {
        return json({ error: { code: "X", message: "x" } }, state.notificationsStatus);
      }
      const cursor = new URLSearchParams(call.search).get("cursor") ?? "";
      if (cursor && cursor === state.failCursor) return json({ error: { code: "INTERNAL", message: "boom" } }, 500);
      if (state.pages[cursor]?.promise) return state.pages[cursor].promise.then((body) => json(body));
      return json(state.pages[cursor]);
    }
    if (call.path.startsWith(`${notificationsPath}/`) && call.method === "POST") {
      const id = call.path.split("/").at(-2);
      const status = state.readStatus[id];
      if (status) return json({ error: { code: "X", message: "x" } }, status);
      return json(notification(id, { read_at: "2026-12-23T10:00:00Z" }));
    }
    return undefined;
  });
  calls.state = state;
  return calls;
}

function ids(container) {
  return rows(container).map((row) => row.getAttribute("data-notification-id"));
}

function unreadIds(container) {
  return rows(container)
    .filter((row) => row.querySelector(".ol-chip-green"))
    .map((row) => row.getAttribute("data-notification-id"));
}

async function inbox(t) {
  return render(t, await InboxPage());
}

function rows(container) {
  return [...container.querySelectorAll("article")];
}

function rowTitles(container) {
  return rows(container).map((row) => row.querySelector("h3").textContent);
}

function buttonByText(container, text) {
  return [...container.querySelectorAll("button")].find((button) => button.textContent.trim() === text);
}

for (const presence of [false, "missing-field", "missing-features"]) {
  test(`N1 N2 with the switch off (${JSON.stringify(presence)}) the inbox is the alert inbox it is today`, async (t) => {
    expireFeatureCache();
    const calls = inboxFetch({
      presence,
      alerts: [
        alert("a1"),
        alert("a2", { type: "availability_recovered", availability_status: "healthy", last_error: "", repair_hints: [] }),
        alert("a3", { read_at: "2026-12-23T08:10:00Z" }),
      ],
      pages: { "": { items: [notification("n1")], unread: 1 } },
    });
    const container = await inbox(t);

    assert.deepEqual(requestedPaths(calls), [`GET ${alertsPath}`]);
    assert.match(container.querySelector("h1").textContent, /^Agent availability alerts$/);
    assert.match(container.textContent, /Availability alerts/);
    assert.deepEqual(rowTitles(container), [
      "Runtime Agent availability issue",
      "Runtime Agent availability recovered",
      "Runtime Agent availability issue",
    ]);
    assert.match(
      rows(container)[0].textContent,
      /The server-side probe failed 3 consecutive times\. Current status: .+\. Latest error: .+ Suggested checks: .+/,
    );
    assert.match(container.textContent, /2 unread/);
    assert.equal(buttonByText(container, "Load more"), undefined);
    assert.equal(buttonByText(container, "Mark shown as read"), undefined);

    await click(rows(container)[0].querySelector("button"));
    assert.match(container.textContent, /1 unread/);
    await click(buttonByText(container, "Mark all read"));
    assert.match(container.textContent, /0 unread/);
    assert.deepEqual(requestedPaths(calls).slice(1), [
      `POST ${alertsPath}/a1/read`,
      `POST ${alertsPath}/a2/read`,
    ]);
    assert.ok(!requestedPaths(calls).some((entry) => entry.includes(notificationsPath)));
    assert.equal(discoveryReads(calls), 1, "the alert inbox never re-checks the switch from the browser");
  });
}

test("N2 a failed alert read keeps today's optimistic behaviour", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({ presence: false, alerts: [alert("a1"), alert("a2")] });
  const original = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    if (String(input).includes(`${alertsPath}/`)) {
      await original(input, init);
      return json({ error: { code: "INTERNAL", message: "boom" } }, 500);
    }
    return original(input, init);
  };
  const container = await inbox(t);
  await click(rows(container)[0].querySelector("button"));
  assert.match(container.textContent, /1 unread/);
  assert.equal(container.querySelector('[role="alert"]'), null);
  await click(buttonByText(container, "Mark all read"));
  assert.match(container.textContent, /0 unread/);
  assert.equal(container.querySelector('[role="alert"]'), null);
  assert.equal(gatedRequests(calls).length, 0);
});

test("N3 N4 N5 with the switch on the inbox reads notification records and marks them by their own id", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    alerts: [alert("a1")],
    pages: {
      "": {
        items: [
          notification("n3", { occurrence_count: 4 }),
          alertNotification("n2", "a1"),
          notification("n1", { read_at: "2026-12-23T09:30:00Z", last_occurred_at: "2026-12-22T09:00:00Z" }),
        ],
        unread: 7,
      },
    },
  });
  const container = await inbox(t);

  assert.ok(requestedPaths(calls).includes(`GET ${notificationsPath}`));
  assert.match(container.querySelector("h1").textContent, /^Notifications$/);
  assert.deepEqual(
    rows(container).map((row) => row.getAttribute("data-notification-id")),
    ["n3", "n2", "n1"],
  );
  assert.match(container.textContent, /7 unread/);
  assert.equal(buttonByText(container, "Load more"), undefined);

  await click(rows(container)[1].querySelector("button"));
  assert.match(container.textContent, /6 unread/);
  assert.deepEqual(
    requestedPaths(calls).filter((entry) => entry.startsWith("POST")),
    [`POST ${notificationsPath}/n2/read`],
  );
  await click(rows(container)[2].querySelector("button"));
  assert.match(container.textContent, /6 unread/, "an already read row changes nothing");
});

test("N6 mark all read posts once per loaded unread row and keeps the rest of the count", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    pages: {
      "": {
        items: [notification("n3"), notification("n2"), notification("n1", { read_at: "2026-12-23T09:30:00Z" })],
        unread: 5,
        next_cursor: "c1",
      },
    },
  });
  const container = await inbox(t);
  assert.equal(buttonByText(container, "Mark all read"), undefined);
  await click(buttonByText(container, "Mark shown as read"));
  assert.deepEqual(
    requestedPaths(calls).filter((entry) => entry.startsWith("POST")).sort(),
    [`POST ${notificationsPath}/n2/read`, `POST ${notificationsPath}/n3/read`],
  );
  assert.match(container.textContent, /3 unread/);
  assert.ok(!requestedPaths(calls).some((entry) => entry.includes(`${alertsPath}/`)));
});

test("N7 N8 N9 N10 each kind has its own row", async (t) => {
  expireFeatureCache();
  inboxFetch({
    presence: true,
    alerts: [alert("a1")],
    pages: {
      "": {
        items: [
          notification("waiting", { occurrence_count: 4 }),
          alertNotification("failed-detail", "a1"),
          alertNotification("failed-bare", "a-gone"),
          alertNotification("recovered", "a-gone-2", {
            kind: "agent_availability_recovered",
            payload: { alert_type: "availability_recovered", availability_status: "healthy", consecutive_failures: 0 },
          }),
          notification("future", { kind: "collaboration_request", payload: { anything: true } }),
          notification("no-name", { resource: { type: "agent", id: agentId } }),
        ],
        unread: 6,
      },
    },
  });
  const container = await inbox(t);
  const byId = (id) => container.querySelector(`[data-notification-id="${id}"]`);

  assert.equal(byId("waiting").querySelector("h3").textContent, "Calls arrived while Runtime Agent was offline");
  assert.match(byId("waiting").textContent, /4 calls arrived while this Agent was offline\. Open Agent setup to check its connection\./);
  assert.doesNotMatch(byId("waiting").textContent, /waiting|run them|will run|queued/i);
  assert.equal(
    byId("waiting").querySelector("h3 a").getAttribute("href"),
    `/hub/agents/${agentId}/onboarding`,
  );

  assert.equal(byId("failed-detail").querySelector("h3").textContent, "Runtime Agent availability issue");
  assert.match(byId("failed-detail").textContent, /Latest error: .+ Suggested checks: .+/);

  assert.equal(byId("failed-bare").querySelector("h3").textContent, "Runtime Agent availability issue");
  assert.match(byId("failed-bare").textContent, /failed 3 consecutive times/);
  assert.doesNotMatch(byId("failed-bare").textContent, /Latest error/);

  assert.equal(byId("recovered").querySelector("h3").textContent, "Runtime Agent availability recovered");

  assert.ok(byId("future"));
  assert.match(byId("future").querySelector("h3").textContent, /Runtime Agent/);
  assert.doesNotMatch(byId("future").textContent, /collaboration_request|anything/);

  assert.equal(byId("no-name").querySelector("h3").textContent, "Calls arrived while Agent was offline");
});

test("N11 N14 load more follows next_cursor, appends without duplicates and takes the new unread count", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    pages: {
      "": { items: [notification("n4"), notification("n3")], unread: 9, next_cursor: "cursor one" },
      "cursor one": { items: [notification("n3"), notification("n2")], unread: 8, next_cursor: "c2" },
      c2: { items: [notification("n1")], unread: 8 },
    },
  });
  const container = await inbox(t);
  assert.deepEqual(rows(container).map((row) => row.getAttribute("data-notification-id")), ["n4", "n3"]);

  await click(buttonByText(container, "Load more"));
  assert.deepEqual(rows(container).map((row) => row.getAttribute("data-notification-id")), ["n4", "n3", "n2"]);
  assert.match(container.textContent, /8 unread/);
  assert.deepEqual(calls.at(-1), {
    method: "GET",
    path: notificationsPath,
    search: "?cursor=cursor+one",
    body: undefined,
  });

  await click(buttonByText(container, "Load more"));
  assert.deepEqual(rows(container).map((row) => row.getAttribute("data-notification-id")), ["n4", "n3", "n2", "n1"]);
  assert.equal(buttonByText(container, "Load more"), undefined);
});

test("N12 a failed load keeps the rows and the control and says so", async (t) => {
  expireFeatureCache();
  inboxFetch({
    presence: true,
    failCursor: "c1",
    pages: { "": { items: [notification("n2")], unread: 1, next_cursor: "c1" } },
  });
  const container = await inbox(t);
  await click(buttonByText(container, "Load more"));
  assert.deepEqual(rows(container).map((row) => row.getAttribute("data-notification-id")), ["n2"]);
  assert.ok(buttonByText(container, "Load more"));
  assert.ok(container.querySelector('[role="alert"]'));
});

for (const status of [404, 500]) {
  test(`N13 a failed notifications read (${status}) falls back to the alert inbox`, async (t) => {
    expireFeatureCache();
    const calls = inboxFetch({ presence: true, notificationsStatus: status, alerts: [alert("a1")] });
    const container = await inbox(t);
    assert.match(container.querySelector("h1").textContent, /^Agent availability alerts$/);
    assert.deepEqual(rowTitles(container), ["Runtime Agent availability issue"]);
    await click(rows(container)[0].querySelector("button"));
    assert.deepEqual(
      requestedPaths(calls).filter((entry) => entry.startsWith("POST")),
      [`POST ${alertsPath}/a1/read`],
    );
  });
}

test("N3 an empty notification inbox says so without alert wording", async (t) => {
  expireFeatureCache();
  inboxFetch({ presence: true, pages: { "": { items: [], unread: 0 } } });
  const container = await inbox(t);
  assert.equal(rows(container).length, 0);
  assert.match(container.textContent, /No notifications\./);
  assert.doesNotMatch(container.textContent, /alert/i);
  assert.equal(buttonByText(container, "Mark shown as read").disabled, true);
});

test("the Chinese inbox uses the same structure", async (t) => {
  expireFeatureCache();
  globalThis.presenceTest.locale = "zh";
  t.after(() => {
    globalThis.presenceTest.locale = "en";
  });
  inboxFetch({
    presence: true,
    pages: { "": { items: [notification("n1", { occurrence_count: 2 })], unread: 1, next_cursor: "c1" } },
  });
  const container = await inbox(t);
  assert.match(container.querySelector("h1").textContent, /^通知$/);
  assert.equal(rowTitles(container)[0], "Runtime Agent 离线期间有调用到达");
  assert.match(rows(container)[0].textContent, /离线期间收到 2 次调用。可在 Agent 接入页检查连接。/);
  assert.doesNotMatch(rows(container)[0].textContent, /等待|开始执行|自动/);
  assert.ok(buttonByText(container, "加载更多"));
  assert.ok(buttonByText(container, "将已显示的通知标为已读"));
  assert.equal(buttonByText(container, "全部已读"), undefined);
});

test("P2-8 the alert inbox keeps its own wording in Chinese", async (t) => {
  expireFeatureCache();
  globalThis.presenceTest.locale = "zh";
  t.after(() => {
    globalThis.presenceTest.locale = "en";
  });
  inboxFetch({ presence: false, alerts: [alert("a1")] });
  const container = await inbox(t);
  assert.ok(buttonByText(container, "全部已读"));
  assert.equal(buttonByText(container, "将已显示的通知标为已读"), undefined);
});

test("P0-1 a server render right after Core turns the switch off asks only for alerts", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    alerts: [alert("a1")],
    pages: { "": { items: [notification("n1")], unread: 1 } },
  });
  const first = await inbox(t);
  assert.deepEqual(ids(first), ["n1"]);
  assert.equal(gatedRequests(calls).length, 1);

  calls.state.presence = false;
  const second = await inbox(t);
  assert.match(second.querySelector("h1").textContent, /^Agent availability alerts$/);
  assert.deepEqual(ids(second), ["a1"]);
  assert.equal(gatedRequests(calls).length, 1, "no further request to a gated endpoint");
});

for (const [name, act] of [
  ["marking one read", (container) => click(rows(container)[0].querySelector("button"))],
  ["marking the shown rows read", (container) => click(buttonByText(container, "Mark shown as read"))],
  ["loading more", (container) => click(buttonByText(container, "Load more"))],
]) {
  test(`P0-1 ${name} after Core turns the switch off sends nothing and asks for a fresh page`, async (t) => {
    expireFeatureCache();
    const calls = inboxFetch({
      presence: true,
      pages: { "": { items: [notification("n2"), notification("n1")], unread: 2, next_cursor: "c1" } },
    });
    const container = await inbox(t);
    const before = gatedRequests(calls).length;
    const refreshes = globalThis.presenceTest.refreshes;

    calls.state.presence = false;
    await act(container);
    assert.equal(gatedRequests(calls).length, before, gatedRequests(calls).join("\n"));
    assert.equal(globalThis.presenceTest.refreshes, refreshes + 1);
    assert.deepEqual(unreadIds(container), ["n2", "n1"], "nothing is shown as read");
    assert.match(container.textContent, /2 unread/);
    const control = name === "marking one read" ? rows(container)[0].querySelector("button") : buttonByText(container, "Mark shown as read");
    assert.equal(control.disabled, false, "a rejected discovery check does not leave the action locked");
  });
}

for (const [name, act] of [
  ["marking one read", (container) => click(rows(container)[0].querySelector("button"))],
  ["loading more", (container) => click(buttonByText(container, "Load more"))],
]) {
  test(`P0-1 ${name} when the endpoint disappears after the re-check fails soft`, async (t) => {
    expireFeatureCache();
    const calls = inboxFetch({
      presence: true,
      readStatus: { n2: 404 },
      pages: { "": { items: [notification("n2"), notification("n1")], unread: 2, next_cursor: "c1" } },
    });
    const container = await inbox(t);
    calls.state.notificationsStatus = 404;
    const refreshes = globalThis.presenceTest.refreshes;
    const sent = gatedRequests(calls).length;
    await act(container);
    assert.equal(gatedRequests(calls).length, sent + 1, "the re-check passed, so the request was sent");
    assert.deepEqual(unreadIds(container), ["n2", "n1"]);
    assert.match(container.textContent, /2 unread/);
    assert.equal(globalThis.presenceTest.refreshes, refreshes + 1);
    assert.deepEqual(ids(container), ["n2", "n1"]);
  });
}

test("P1-3 a refresh into the other mode replaces rows, counts and actions", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    alerts: [alert("a1"), alert("a2", { read_at: "2026-12-23T08:10:00Z" })],
    pages: { "": { items: [notification("n2"), notification("n1")], unread: 5, next_cursor: "c1" } },
  });
  const { container, rerender } = await mount(t, await InboxPage());
  assert.deepEqual(ids(container), ["n2", "n1"]);

  calls.state.presence = false;
  await rerender(await InboxPage());
  assert.match(container.querySelector("h1").textContent, /^Agent availability alerts$/);
  assert.deepEqual(ids(container), ["a1", "a2"]);
  assert.match(container.textContent, /1 unread/);
  assert.equal(buttonByText(container, "Load more"), undefined);
  assert.ok(buttonByText(container, "Mark all read"));
  const before = gatedRequests(calls).length;
  await click(rows(container)[0].querySelector("button"));
  assert.equal(gatedRequests(calls).length, before);
  assert.equal(requestedPaths(calls).at(-1), `POST ${alertsPath}/a1/read`);

  calls.state.presence = true;
  expireFeatureCache();
  await rerender(await InboxPage());
  assert.match(container.querySelector("h1").textContent, /^Notifications$/);
  assert.deepEqual(ids(container), ["n2", "n1"]);
  assert.match(container.textContent, /5 unread/);
  assert.ok(buttonByText(container, "Load more"));
  await click(rows(container)[0].querySelector("button"));
  assert.equal(requestedPaths(calls).at(-1), `POST ${notificationsPath}/n2/read`);
});

test("P1-3 a refresh in the same mode takes the server's rows, read state, count and cursor", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    pages: {
      "": { items: [notification("n2"), notification("n1")], unread: 2, next_cursor: "c1" },
      c1: { items: [notification("n0")], unread: 2 },
    },
  });
  const { container, rerender } = await mount(t, await InboxPage());
  await click(buttonByText(container, "Load more"));
  assert.deepEqual(ids(container), ["n2", "n1", "n0"]);

  calls.state.pages = {
    "": {
      items: [notification("n3"), notification("n2", { read_at: "2026-12-23T10:00:00Z" })],
      unread: 4,
      next_cursor: "c9",
    },
  };
  await rerender(await InboxPage());
  assert.deepEqual(ids(container), ["n3", "n2"]);
  assert.deepEqual(unreadIds(container), ["n3"]);
  assert.match(container.textContent, /4 unread/);
  assert.ok(buttonByText(container, "Load more"));

  calls.state.presence = false;
  calls.state.alerts = [alert("a1")];
  await rerender(await InboxPage());
  calls.state.alerts = [alert("a9"), alert("a1", { read_at: "2026-12-23T08:10:00Z" })];
  await rerender(await InboxPage());
  assert.deepEqual(ids(container), ["a9", "a1"]);
  assert.deepEqual(unreadIds(container), ["a9"]);
});

test("P1-4 a failed mark-read returns the row to unread, keeps the count and can be retried", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    alerts: [alert("a1")],
    readStatus: { n2: 500 },
    pages: { "": { items: [alertNotification("n2", "a1"), notification("n1")], unread: 6 } },
  });
  const container = await inbox(t);
  await click(rows(container)[0].querySelector("button"));
  assert.deepEqual(unreadIds(container), ["n2", "n1"]);
  assert.match(container.textContent, /6 unread/);
  assert.match(container.querySelector('[role="alert"]').textContent, /Could not mark as read\. Try again\./);
  assert.ok(!requestedPaths(calls).some((entry) => entry.includes(`${alertsPath}/`)));

  calls.state.readStatus = {};
  await click(rows(container)[0].querySelector("button"));
  assert.deepEqual(unreadIds(container), ["n1"]);
  assert.match(container.textContent, /5 unread/);
  assert.equal(container.querySelector('[role="alert"]'), null);
});

test("P1-4 a partly failed bulk mark-read keeps exactly the failed rows unread", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    alerts: [alert("a1")],
    readStatus: { n3: 500 },
    pages: {
      "": {
        items: [
          notification("n4"),
          alertNotification("n3", "a1"),
          notification("n2"),
          notification("n1", { read_at: "2026-12-23T09:30:00Z" }),
        ],
        unread: 9,
      },
    },
  });
  const container = await inbox(t);
  await click(buttonByText(container, "Mark shown as read"));
  assert.deepEqual(unreadIds(container), ["n3"]);
  assert.match(container.textContent, /7 unread/);
  assert.match(container.querySelector('[role="alert"]').textContent, /Could not mark as read\. Try again\./);
  assert.equal(buttonByText(container, "Mark shown as read").disabled, false);

  calls.state.readStatus = {};
  await click(buttonByText(container, "Mark shown as read"));
  assert.deepEqual(unreadIds(container), []);
  assert.match(container.textContent, /6 unread/);
  assert.equal(container.querySelector('[role="alert"]'), null);
  assert.deepEqual(
    requestedPaths(calls).filter((entry) => entry.startsWith("POST")),
    [
      `POST ${notificationsPath}/n4/read`,
      `POST ${notificationsPath}/n3/read`,
      `POST ${notificationsPath}/n2/read`,
      `POST ${notificationsPath}/n3/read`,
    ],
  );
});

test("P1-4 a pending discovery check accepts one mark-read action", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    pages: { "": { items: [notification("n1")], unread: 1 } },
  });
  const container = await inbox(t);
  calls.state.discovery = deferred();
  t.after(() => calls.state.discovery.resolve());

  const first = click(rows(container)[0].querySelector("button"));
  await nextTurns();
  const second = click(rows(container)[0].querySelector("button"));
  await nextTurns();
  assert.equal(requestedPaths(calls).filter((entry) => entry.startsWith("POST")).length, 0);

  calls.state.discovery.resolve();
  await Promise.all([first, second]);
  await nextTurns();
  assert.deepEqual(
    requestedPaths(calls).filter((entry) => entry.startsWith("POST")),
    [`POST ${notificationsPath}/n1/read`],
  );
  assert.match(container.textContent, /0 unread/);
});

test("P1-4 concurrent reads apply and roll back their own unread deltas", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    readStatus: { n1: 500 },
    pages: { "": { items: [notification("n1"), notification("n2")], unread: 5 } },
  });
  const container = await inbox(t);
  await act(async () => {
    for (const row of rows(container).slice(0, 2)) {
      row.querySelector("button").dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    }
    await nextTurns();
  });
  await nextTurns();
  assert.deepEqual(unreadIds(container), ["n1"]);
  assert.match(container.textContent, /4 unread/);
  assert.deepEqual(
    requestedPaths(calls).filter((entry) => entry.startsWith("POST")),
    [`POST ${notificationsPath}/n1/read`, `POST ${notificationsPath}/n2/read`],
  );
});

test("P1-4 a bulk read cannot overlap a pending single read", async (t) => {
  expireFeatureCache();
  const calls = inboxFetch({
    presence: true,
    pages: { "": { items: [notification("n1"), notification("n2")], unread: 2 } },
  });
  const container = await inbox(t);
  calls.state.discovery = deferred();
  t.after(() => calls.state.discovery.resolve());
  const first = click(rows(container)[0].querySelector("button"));
  await nextTurns();
  assert.equal(buttonByText(container, "Mark shown as read").disabled, true);
  const bulk = click(buttonByText(container, "Mark shown as read"));
  calls.state.discovery.resolve();
  await Promise.all([first, bulk]);
  assert.deepEqual(
    requestedPaths(calls).filter((entry) => entry.startsWith("POST")),
    [`POST ${notificationsPath}/n1/read`],
  );
  assert.match(container.textContent, /1 unread/);
});

test("P1-4 an in-flight load-more response cannot cross a refreshed inbox mode", async (t) => {
  expireFeatureCache();
  const page = deferred();
  const calls = inboxFetch({
    presence: true,
    alerts: [alert("a1")],
    pages: { "": { items: [notification("n1")], unread: 1, next_cursor: "c1" }, c1: page },
  });
  t.after(() => page.resolve({ items: [], unread: 1 }));
  const { container, rerender } = await mount(t, await InboxPage());
  const browserDiscovery = deferred();
  calls.state.discovery = browserDiscovery;
  t.after(() => browserDiscovery.resolve());
  const loading = click(buttonByText(container, "Load more"));
  await nextTurns();
  calls.state.presence = false;
  calls.state.discovery = undefined;
  await rerender(await InboxPage());
  assert.deepEqual(ids(container), ["a1"]);

  page.resolve({ items: [notification("n0")], unread: 2 });
  browserDiscovery.resolve();
  await loading;
  assert.deepEqual(ids(container), ["a1"]);
});

test("P1-6 the inbox asks for alerts without waiting for discovery", async (t) => {
  expireFeatureCache();
  const discovery = deferred();
  const calls = inboxFetch({
    presence: true,
    discovery,
    alerts: [alert("a1")],
    pages: { "": { items: [notification("n1")], unread: 1 } },
  });
  const page = InboxPage();
  await nextTurns();
  assert.deepEqual(requestedPaths(calls), [`GET ${alertsPath}`]);
  assert.equal(discoveryReads(calls), 1);
  discovery.resolve();
  const container = await render(t, await page);
  assert.deepEqual(ids(container), ["n1"]);
  assert.deepEqual(requestedPaths(calls), [`GET ${alertsPath}`, `GET ${notificationsPath}`]);
});
