import assert from "node:assert/strict";
import test from "node:test";

import {
  discoveryDocument,
  expireFeatureCache,
  installHarness,
  json,
  recordFetch,
  requestedPaths,
} from "./presence-test-harness.mjs";

const { render, click } = await installHarness({ url: "https://web.example.test/inbox" });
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

function inboxFetch({ presence, alerts = [], pages = {}, notificationsStatus = 200, failCursor }) {
  return recordFetch((call) => {
    if (call.path === "/.well-known/openlinker.json") return json(discoveryDocument(presence));
    if (call.path === alertsPath && call.method === "GET") {
      return json({ items: alerts, total: alerts.length, unread: alerts.filter((item) => !item.read_at).length });
    }
    if (call.path.startsWith(`${alertsPath}/`) && call.method === "POST") return json({ ok: true });
    if (call.path === notificationsPath && call.method === "GET") {
      if (notificationsStatus !== 200) return json({ error: { code: "X", message: "x" } }, notificationsStatus);
      const cursor = new URLSearchParams(call.search).get("cursor") ?? "";
      if (cursor && cursor === failCursor) return json({ error: { code: "INTERNAL", message: "boom" } }, 500);
      return json(pages[cursor]);
    }
    if (call.path.startsWith(`${notificationsPath}/`) && call.method === "POST") {
      return json(notification(call.path.split("/").at(-2), { read_at: "2026-12-23T10:00:00Z" }));
    }
    return undefined;
  });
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

    await click(rows(container)[0].querySelector("button"));
    assert.match(container.textContent, /1 unread/);
    await click(buttonByText(container, "Mark all read"));
    assert.match(container.textContent, /0 unread/);
    assert.deepEqual(requestedPaths(calls).slice(1), [
      `POST ${alertsPath}/a1/read`,
      `POST ${alertsPath}/a2/read`,
    ]);
    assert.ok(!requestedPaths(calls).some((entry) => entry.includes(notificationsPath)));
  });
}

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
  await click(buttonByText(container, "Mark all read"));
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

  assert.equal(byId("waiting").querySelector("h3").textContent, "Runtime Agent has callers waiting");
  assert.match(byId("waiting").textContent, /4 calls arrived while this Agent was offline/);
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

  assert.equal(byId("no-name").querySelector("h3").textContent, "Agent has callers waiting");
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
  assert.equal(buttonByText(container, "Mark all read").disabled, true);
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
  assert.equal(rowTitles(container)[0], "有人在等待 Runtime Agent");
  assert.match(rows(container)[0].textContent, /离线期间收到 2 次调用/);
  assert.ok(buttonByText(container, "加载更多"));
});
