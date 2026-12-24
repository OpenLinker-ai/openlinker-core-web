import assert from "node:assert/strict";
import test from "node:test";

import {
  deferred,
  discoveryDocument,
  expireFeatureCache,
  installHarness,
  json,
  nextTurns,
  recordFetch,
  requestedPaths,
} from "./presence-test-harness.mjs";

const { createElement, render } = await installHarness();
const { AgentConnectionBadge } = await import("../src/components/agent/agent-connection-badge.tsx");
const { AgentCard } = await import("../src/components/market/agent-card.tsx");
const { AgentHero } = await import("../src/components/agent/agent-hero.tsx");
const { AgentsList } = await import("../src/components/creator/agents-list.tsx");
const { PlaygroundRunner } = await import("../src/components/playground/runner.tsx");
const { default: AgentDetailPage } = await import("../src/app/(public)/agents/[slug]/page.tsx");
const { default: LibraryPage } = await import("../src/app/registry/page.tsx");
const { default: PlaygroundPage } = await import("../src/app/(user)/playground/[slug]/page.tsx");
const { default: CreatorAgentsPage } = await import("../src/app/(creator)/hub/agents/page.tsx");

const labels = {
  zh: { available: "可接单", full: "已满", draining: "暂停接单", offline: "离线" },
  en: { available: "Available", full: "Full", draining: "Paused", offline: "Offline" },
};

function badges(container) {
  return [...container.querySelectorAll("[data-connection-state]")];
}

function agent(overrides = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "runtime-agent",
    name: "Runtime Agent",
    description: "Answers from a connected machine.",
    endpoint_url: "",
    price_per_call_cents: 0,
    tags: ["runtime"],
    total_calls: 3,
    calls_this_month: 1,
    lifecycle_status: "active",
    visibility: "public",
    certification_status: "unreviewed",
    connection_mode: "runtime",
    creator: { display_name: "Owner" },
    created_at: "2026-12-01T00:00:00Z",
    availability: { status: "healthy", label: "", hint: "", consecutive_failures: 0 },
    readiness: { listed: true, discoverable: true, callable: true, verified: false, certified: false },
    connection_state: "offline",
    ...overrides,
  };
}

const listControls = {
  query: "",
  status: "all",
  visibility: "all",
  certification: "all",
  sortBy: "created_desc",
  pageSize: 25,
  page: 1,
};

function listPage(item) {
  return {
    items: [item],
    total: 1,
    limit: 25,
    offset: 0,
    counts: { total: 1, online: 1, public: 1, unlisted: 0, private: 0, pending: 0 },
  };
}

test("B1 each state has one label in both languages and draining never says draining", async (t) => {
  for (const locale of ["zh", "en"]) {
    for (const state of ["available", "full", "draining", "offline"]) {
      const container = await render(t, createElement(AgentConnectionBadge, { enabled: true, state, locale }));
      const [badge] = badges(container);
      assert.ok(badge, `${locale} ${state}`);
      assert.equal(badge.getAttribute("data-connection-state"), state);
      assert.ok(badge.textContent.endsWith(labels[locale][state]), badge.textContent);
      assert.doesNotMatch(container.textContent, /排空|Draining/i);
    }
  }
});

test("B2 B3 nothing is rendered without the switch or without a known state", async (t) => {
  for (const props of [
    { enabled: false, state: "offline" },
    { enabled: undefined, state: "available" },
    { enabled: true, state: undefined },
    { enabled: true, state: "" },
    { enabled: true, state: "busy" },
    { enabled: true, state: null },
  ]) {
    const container = await render(t, createElement(AgentConnectionBadge, { ...props, locale: "en" }));
    assert.equal(container.innerHTML, "", JSON.stringify(props));
  }
});

test("B4 the library card shows the state only with the switch on", async (t) => {
  const on = await render(t, createElement(AgentCard, { agent: agent(), locale: "en", presenceEnabled: true }));
  assert.deepEqual(badges(on).map((node) => node.getAttribute("data-connection-state")), ["offline"]);
  const off = await render(t, createElement(AgentCard, { agent: agent(), locale: "en", presenceEnabled: false }));
  assert.equal(badges(off).length, 0);
  const unset = await render(t, createElement(AgentCard, { agent: agent(), locale: "en" }));
  assert.equal(badges(unset).length, 0);
  const missing = await render(
    t,
    createElement(AgentCard, { agent: agent({ connection_state: undefined }), locale: "en", presenceEnabled: true }),
  );
  assert.equal(badges(missing).length, 0);
});

test("B5 the Agent page hero shows the state only with the switch on", async (t) => {
  const base = {
    slug: "runtime-agent",
    name: "Runtime Agent",
    description: "Answers from a connected machine.",
    totalCalls: 3,
    creator: { display_name: "Owner" },
    tags: [],
    createdAt: "2026-12-01T00:00:00Z",
    availabilityLabel: "Healthy",
    locale: "zh",
    readiness: { listed: true, callable: true },
  };
  const on = await render(t, createElement(AgentHero, { ...base, presenceEnabled: true, connectionState: "draining" }));
  assert.equal(badges(on).length, 1);
  assert.match(on.textContent, /暂停接单/);
  const off = await render(t, createElement(AgentHero, { ...base, presenceEnabled: false, connectionState: "draining" }));
  assert.equal(badges(off).length, 0);
  assert.doesNotMatch(off.textContent, /暂停接单/);
});

test("B6 the creator list row shows the state only with the switch on", async (t) => {
  const props = { locale: "en", agentPage: listPage(agent({ connection_state: "full" })), controls: listControls };
  const on = await render(t, createElement(AgentsList, { ...props, presenceEnabled: true }));
  assert.deepEqual(badges(on).map((node) => node.getAttribute("data-connection-state")), ["full"]);
  const off = await render(t, createElement(AgentsList, { ...props, presenceEnabled: false }));
  assert.equal(badges(off).length, 0);
  const unset = await render(t, createElement(AgentsList, props));
  assert.equal(badges(unset).length, 0);
});

test("B7 the playground header shows the state only with the switch on", async (t) => {
  recordFetch(() => json({ items: [] }));
  const props = { agent: agent({ connection_state: "available" }), userId: "owner", locale: "en" };
  const on = await render(t, createElement(PlaygroundRunner, { ...props, presenceEnabled: true }));
  assert.deepEqual(badges(on).map((node) => node.getAttribute("data-connection-state")), ["available"]);
  const off = await render(t, createElement(PlaygroundRunner, { ...props, presenceEnabled: false }));
  assert.equal(badges(off).length, 0);
});

function pageFetch(presence, discovery) {
  return recordFetch((call) => {
    if (call.path === "/.well-known/openlinker.json") {
      if (discovery) return discovery.promise.then(() => json(discoveryDocument(presence)));
      return json(discoveryDocument(presence));
    }
    if (call.path === "/api/v1/agents/runtime-agent") return json(agent({ connection_state: "offline" }));
    if (call.path === "/api/v1/agents/runtime-agent/skill-scores") return json({ items: [] });
    if (call.path === "/api/v1/agents") return json({ items: [agent({ connection_state: "full" })], total: 1, page: 1, size: 20 });
    if (call.path === "/api/v1/creator/agents") return json(listPage(agent({ connection_state: "draining" })));
    if (call.path === "/api/v1/dashboard") return json(null);
    return json({ items: [] });
  });
}

for (const [presence, expected] of [
  [true, { detail: ["offline"], library: ["full"], playground: ["offline"], creator: ["draining"] }],
  [false, { detail: [], library: [], playground: [], creator: [] }],
  ["missing-field", { detail: [], library: [], playground: [], creator: [] }],
  ["missing-features", { detail: [], library: [], playground: [], creator: [] }],
]) {
  test(`B8 pages follow the discovery switch (${JSON.stringify(presence)})`, async (t) => {
    expireFeatureCache();
    const calls = pageFetch(presence);
    const states = (container) => badges(container).map((node) => node.getAttribute("data-connection-state"));

    const detail = await render(t, await AgentDetailPage({ params: Promise.resolve({ slug: "runtime-agent" }) }));
    assert.deepEqual(states(detail), expected.detail);

    const library = await render(t, await LibraryPage({ searchParams: Promise.resolve({}) }));
    assert.deepEqual(states(library), expected.library);

    const playground = await render(
      t,
      await PlaygroundPage({ params: Promise.resolve({ slug: "runtime-agent" }), searchParams: Promise.resolve({}) }),
    );
    assert.deepEqual(states(playground), expected.playground);

    const creator = await render(t, await CreatorAgentsPage({ searchParams: Promise.resolve({}) }));
    assert.deepEqual(states(creator), expected.creator);

    assert.ok(
      !requestedPaths(calls).some((entry) => /\/api\/v1\/notifications|\/owner-settings/.test(entry)),
      requestedPaths(calls).join("\n"),
    );
  });
}

test("P1-6 pages that read the switch start their own requests without waiting for discovery", async (t) => {
  expireFeatureCache();
  const discovery = deferred();
  const calls = pageFetch(true, discovery);
  const pages = [
    [AgentDetailPage({ params: Promise.resolve({ slug: "runtime-agent" }) }), "GET /api/v1/agents/runtime-agent"],
    [LibraryPage({ searchParams: Promise.resolve({}) }), "GET /api/v1/agents"],
    [
      PlaygroundPage({ params: Promise.resolve({ slug: "runtime-agent" }), searchParams: Promise.resolve({}) }),
      "GET /api/v1/agents/runtime-agent",
    ],
    [CreatorAgentsPage({ searchParams: Promise.resolve({}) }), "GET /api/v1/creator/agents"],
  ];
  await nextTurns();
  for (const [, firstRequest] of pages) {
    assert.ok(requestedPaths(calls).includes(firstRequest), `${firstRequest}\n${requestedPaths(calls).join("\n")}`);
  }
  discovery.resolve();
  for (const [page] of pages) {
    assert.equal(badges(await render(t, await page)).length, 1);
  }
});
