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

const { createElement, render, click, choose } = await installHarness();
const { AgentOfflineWaitSetting } = await import("../src/components/creator/agent-offline-wait-setting.tsx");
const { default: SettingsPage } = await import("../src/app/(creator)/hub/agents/[id]/settings/page.tsx");

const agentId = "11111111-1111-4111-8111-111111111111";
const settingsPath = `/api/v1/creator/agents/${agentId}/owner-settings`;

function agent(overrides = {}) {
  return {
    id: agentId,
    slug: "runtime-agent",
    name: "Runtime Agent",
    description: "Answers from a connected machine.",
    endpoint_url: "",
    price_per_call_cents: 0,
    tags: [],
    status: "approved",
    lifecycle_status: "active",
    visibility: "private",
    certification_status: "unreviewed",
    total_calls: 0,
    total_revenue_cents: 0,
    connection_mode: "runtime",
    ...overrides,
  };
}

function pageFetch({ presence, agentData = agent(), settings }) {
  return recordFetch((call) => {
    if (call.path === "/.well-known/openlinker.json") return json(discoveryDocument(presence));
    if (call.path === "/api/v1/creator/agents/by-slug/runtime-agent") return json(agentData);
    if (call.path === `/api/v1/creator/agents/${agentId}`) return json(agentData);
    if (call.path === settingsPath) return settings ? settings(call) : undefined;
    return json({ items: [] });
  });
}

function section(container) {
  return container.querySelector("[data-offline-wait]");
}

async function settingsPage(t) {
  return render(t, await SettingsPage({ params: Promise.resolve({ id: "runtime-agent" }) }));
}

test("O1 with the switch on a Runtime Agent's settings page reads and shows the stored value", async (t) => {
  expireFeatureCache();
  const calls = pageFetch({
    presence: true,
    settings: () => json({ agent_id: agentId, offline_wait_seconds: 1800 }),
  });
  const container = await settingsPage(t);
  assert.ok(section(container));
  assert.equal(section(container).querySelector("select").value, "1800");
  assert.deepEqual(
    calls.filter((call) => call.path === settingsPath).map((call) => call.method),
    ["GET"],
  );
});

for (const presence of [false, "missing-field", "missing-features"]) {
  test(`O2 with the switch off (${JSON.stringify(presence)}) the page never asks for owner settings`, async (t) => {
    expireFeatureCache();
    const calls = pageFetch({
      presence,
      settings: () => json({ agent_id: agentId, offline_wait_seconds: 1800 }),
    });
    const container = await settingsPage(t);
    assert.equal(section(container), null);
    assert.ok(!requestedPaths(calls).some((entry) => entry.includes("owner-settings")), requestedPaths(calls).join("\n"));
  });
}

test("O3 an Agent that is not a Runtime Agent has no offline wait and no request", async (t) => {
  expireFeatureCache();
  const calls = pageFetch({
    presence: true,
    agentData: agent({ connection_mode: "direct_http", endpoint_url: "https://agent.example.test/run" }),
    settings: () => json({ agent_id: agentId, offline_wait_seconds: 600 }),
  });
  const container = await settingsPage(t);
  assert.equal(section(container), null);
  assert.ok(!requestedPaths(calls).some((entry) => entry.includes("owner-settings")));
});

test("O4 O5 a response without the field or a failed read leaves the page without the section", async (t) => {
  for (const settings of [
    () => json({ agent_id: agentId }),
    () => json({ agent_id: agentId, offline_wait_seconds: "600" }),
    () => json({ error: { code: "INTERNAL", message: "boom" } }, 500),
    undefined,
  ]) {
    expireFeatureCache();
    pageFetch({ presence: true, settings });
    const container = await settingsPage(t);
    assert.equal(section(container), null);
    assert.match(container.textContent, /Runtime Agent/);
  }
});

test("O6 a stored value outside the presets stays selected", async (t) => {
  recordFetch(() => undefined);
  const container = await render(
    t,
    createElement(AgentOfflineWaitSetting, { agentId, initialSeconds: 5400, locale: "en" }),
  );
  const select = container.querySelector("select");
  assert.equal(select.value, "5400");
  assert.equal(select.selectedOptions[0].textContent, "90 minutes");
  const values = [...select.options].map((option) => Number(option.value));
  assert.ok(values.includes(60) && values.includes(600) && values.includes(86400));
  assert.ok(values.every((value) => value >= 60 && value <= 86400));
  assert.deepEqual(values, [...values].sort((a, b) => a - b));
});

test("O7 O9 saving sends one PUT with only the duration and keeps the new value", async (t) => {
  const calls = recordFetch((call) => {
    if (call.path === settingsPath && call.method === "PUT") {
      return json({ agent_id: agentId, offline_wait_seconds: call.body.offline_wait_seconds });
    }
    return undefined;
  });
  const container = await render(
    t,
    createElement(AgentOfflineWaitSetting, { agentId, initialSeconds: 600, locale: "en" }),
  );
  const select = container.querySelector("select");
  const save = container.querySelector("button");
  assert.equal(save.disabled, true);
  await click(save);
  assert.equal(calls.length, 0);

  await choose(select, "3600");
  assert.equal(save.disabled, false);
  await click(save);
  assert.deepEqual(calls, [
    { method: "PUT", path: settingsPath, search: "", body: { offline_wait_seconds: 3600 } },
  ]);
  assert.equal(container.querySelector("select").value, "3600");
  assert.equal(container.querySelector("button").disabled, true);
  assert.equal(container.querySelector('[role="alert"]'), null);
});

test("O8 a failed save says so and leaves the choice unsaved for a retry", async (t) => {
  const calls = recordFetch((call) => {
    if (call.path === settingsPath) return json({ error: { code: "FORBIDDEN", message: "not enabled" } }, 403);
    return undefined;
  });
  const container = await render(
    t,
    createElement(AgentOfflineWaitSetting, { agentId, initialSeconds: 600, locale: "en" }),
  );
  await choose(container.querySelector("select"), "60");
  await click(container.querySelector("button"));
  assert.equal(calls.length, 1);
  assert.ok(container.querySelector('[role="alert"]'));
  assert.equal(container.querySelector("select").value, "60");
  assert.equal(container.querySelector("button").disabled, false);
  await click(container.querySelector("button"));
  assert.equal(calls.length, 2);
});
