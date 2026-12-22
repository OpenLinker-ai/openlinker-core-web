import assert from "node:assert/strict";
import test from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, createElement, dom, render } from "./tsx-dom-harness.mjs";

const agentID = "22222222-2222-4222-8222-222222222222";
const workbench = { session_isolation: "reported", diagnostics: [] };
globalThis.fetch = async (input) => {
  const { pathname } = new URL(String(input?.url ?? input), "https://openlinker.test");
  const found = pathname === `/api/v1/creator/agents/${agentID}/runtime-workbench`;
  return new Response(JSON.stringify(found ? {
    agent: { connection_mode: "runtime", readiness_callable: true },
    runtime: { active_node_count: 1, active_session_count: 1, ready_session_count: 1, session_isolation: workbench.session_isolation },
    recent_runs: [],
    diagnostics: workbench.diagnostics,
  } : { error: { code: "NOT_FOUND", message: "missing" } }), {
    status: found ? 200 : 404, headers: { "content-type": "application/json" },
  });
};

const { AgentHero } = await import("../src/components/agent/agent-hero.tsx");
const { AgentOnboardingPanel } = await import("../src/components/creator/agent-onboarding-panel.tsx");

test.after(() => dom.window.close());

const session = { data: { jwt: "token", user: { id: "seller" }, expires: "2099-01-01T00:00:00Z" }, status: "authenticated" };

test("a buyer sees whether the seller reports order isolation", async (t) => {
  const chips = async (sessionIsolation, locale) => {
    const { container } = await render(t, createElement(AgentHero, {
      slug: "agent", name: "Agent", description: "Description", totalCalls: 0, creator: { display_name: "Seller" },
      tags: [], createdAt: "2026-12-01T00:00:00Z", locale, sessionIsolation,
    }));
    return [...container.querySelectorAll(".ol-chip")].filter((chip) => /订单隔离|Order isolation/.test(chip.textContent));
  };
  for (const [status, locale, text, className] of [
    ["reported", "zh", "订单隔离：已开启（卖家上报）", "ol-chip-blue"],
    ["reported", "en", "Order isolation: On (seller-reported)", "ol-chip-blue"],
    ["not_reported", "zh", "订单隔离：未上报", "ol-chip-mint"],
    ["not_applicable", "en", "Order isolation: Not reported", "ol-chip-mint"],
  ]) {
    const found = await chips(status, locale);
    assert.deepEqual(found.map((chip) => chip.textContent), [text]);
    assert.ok(found[0].classList.contains(className), found[0].className);
  }
  for (const status of ["unknown", undefined]) assert.equal((await chips(status, "zh")).length, 0);
});

async function sellerPanel(t, locale) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  t.after(() => client.clear());
  const { container } = await render(t, createElement(QueryClientProvider, { client }, createElement(AgentOnboardingPanel, {
    locale,
    agent: {
      id: agentID, slug: "agent", name: "Agent", status: "approved", lifecycle_status: "active", visibility: "public",
      certification_status: "unreviewed", endpoint_url: "", connection_mode: "runtime",
    },
    initialOnboarding: {
      status: { agent_id: agentID, endpoint_set: true, capabilities_set: false, examples_set: false, dry_run_passed: false, dry_run_last_result: "pending", updated_at: "2026-12-01T00:00:00Z" },
      examples: [],
    },
    initialSkills: [],
  })), session);
  for (let attempt = 0; attempt < 50 && !/在线 Runtime Node|Online Runtime Nodes/.test(container.textContent); attempt += 1) {
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 10)); });
  }
  return container;
}

test("a seller sees what the Node reports and why nothing is reported", async (t) => {
  const code = "runtime_isolation_not_reported";
  for (const [status, locale, value] of [
    ["reported", "zh", "Node 已上报"],
    ["not_reported", "zh", "未上报"],
    ["not_reported", "en", "Not reported"],
    ["reported", "en", "Reported by Node"],
    ["unknown", "zh", "—"],
  ]) {
    workbench.session_isolation = status;
    workbench.diagnostics = status === "not_reported"
      ? [{ code, severity: "info", summary: "Core 的原文", technical_detail: "detail", next_action: "enable_session_isolation" }]
      : [];
    const container = await sellerPanel(t, locale);
    const label = [...container.querySelectorAll("div")].find((node) => node.children.length === 0 && /^(订单隔离|Order isolation)$/.test(node.textContent));
    assert.ok(label, `${status} ${locale} must show the isolation of the Node`);
    assert.equal(label.nextElementSibling.textContent, value);
    const explained = /至少有一个没有上报.*SESSION_ISOLATION|At least one online Node does not report.*SESSION_ISOLATION/.test(container.textContent);
    assert.equal(explained, status === "not_reported");
    assert.ok(!container.textContent.includes("Core 的原文"), "the page explains the code in its own words");
  }
});

test("an Agent that is not reached through a Node has no isolation metric", async (t) => {
  for (const status of ["not_applicable", undefined]) {
    workbench.session_isolation = status;
    workbench.diagnostics = [];
    const container = await sellerPanel(t, "zh");
    assert.ok(container.textContent.includes("在线 Runtime Node"));
    assert.ok(!container.textContent.includes("订单隔离"));
  }
});
