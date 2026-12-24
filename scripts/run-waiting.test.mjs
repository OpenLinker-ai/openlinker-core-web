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

const { act, createElement, mount, render, settle } = await installHarness();
const { runEventWaitPhase, runWaitNotice } = await import("../src/lib/agent-presence.mjs");
const { watchRunStatus } = await import("../src/lib/watch-run-status.mjs");
const { RunDetail } = await import("../src/components/run/run-detail.tsx");
const { default: RunPage } = await import("../src/app/run/[id]/page.tsx");

const runId = "22222222-2222-4222-8222-222222222222";
const hostLockPayload = {
  provider: "codex",
  status: "provider_waiting_host_lock",
  phase: "provider_waiting_host_lock",
};

function event(sequence, eventType, payload = {}, eventRunId = runId) {
  return {
    event_id: `event-${sequence}`,
    run_id: eventRunId,
    sequence,
    event_type: eventType,
    payload,
    created_at: "2026-12-23T08:00:00Z",
  };
}

function run(overrides = {}) {
  return {
    run_id: runId,
    agent_id: "11111111-1111-4111-8111-111111111111",
    agent_slug: "runtime-agent",
    agent_name: "Runtime Agent",
    agent_connection_mode: "runtime",
    status: "running",
    dispatch_state: "pending",
    waiting_reason: "offline",
    attempt_count: 0,
    max_attempts: 3,
    input: { text: "hello" },
    output: {},
    cost_cents: 0,
    duration_ms: 0,
    started_at: "2026-12-23T08:00:00Z",
    ...overrides,
  };
}

function notices(container) {
  return [...container.querySelectorAll("[data-run-waiting]")].map((node) => node.getAttribute("data-run-waiting"));
}

function waiting(overrides = {}) {
  return runWaitNotice({
    enabled: true,
    waitingReason: "offline",
    dispatchState: "pending",
    status: "running",
    cancelState: undefined,
    eventPhase: "queued",
    ...overrides,
  });
}

test("W1 each ordinary reason is shown while the Run still waits to be dispatched", () => {
  for (const reason of ["offline", "full", "draining"]) {
    assert.equal(waiting({ waitingReason: reason }), reason);
    assert.equal(waiting({ waitingReason: reason, status: "pending" }), reason);
  }
});

test("W2 W3 a claimed, retried, finished or canceled Run no longer shows the creation-time reason", () => {
  for (const dispatchState of ["offered", "executing", "retry_wait", "terminal", "dead_letter", "", undefined]) {
    assert.equal(waiting({ dispatchState }), null, String(dispatchState));
  }
  for (const status of ["success", "failed", "timeout", "canceled", "", undefined]) {
    assert.equal(waiting({ status }), null, String(status));
  }
  assert.equal(waiting({ cancelState: "requested" }), null);
});

test("W4 W5 no ordinary hint without the switch or without a known reason", () => {
  for (const enabled of [false, undefined, null, "true"]) {
    assert.equal(waiting({ enabled }), null, String(enabled));
  }
  for (const waitingReason of [undefined, "", "missing_feature", "busy", null]) {
    assert.equal(waiting({ waitingReason }), null, String(waitingReason));
  }
});

test("W6 an event stream that shows the claim clears a stale pending state", () => {
  assert.equal(runEventWaitPhase([], runId), "queued");
  assert.equal(
    runEventWaitPhase(
      [event(1, "run.created"), event(2, "run.dispatch.waiting_runtime", { waiting_reason: "offline" })],
      runId,
    ),
    "queued",
  );
  assert.equal(runEventWaitPhase([event(1, "run.created"), event(2, "run.dispatch.pending")], runId), "queued");
  const claimed = [event(1, "run.created"), event(2, "run.dispatch.pending"), event(3, "run.dispatch.claimed")];
  assert.equal(runEventWaitPhase(claimed, runId), "dispatched");
  assert.equal(waiting({ eventPhase: "dispatched" }), null);
  assert.equal(runEventWaitPhase([event(7, "run.message.delta", { text: "hi" })], runId), "dispatched");
});

test("W7 W8 W9 the host-lock event counts only while it is the latest event of this Run", () => {
  const base = [event(1, "run.created"), event(2, "run.dispatch.claimed")];
  assert.equal(runEventWaitPhase([...base, event(3, "run.status.changed", hostLockPayload)], runId), "host_lock");
  assert.equal(
    runEventWaitPhase([...base, event(3, "run.status.changed", { status: "provider_waiting_host_lock" })], runId),
    "host_lock",
  );
  assert.equal(
    runEventWaitPhase([...base, event(3, "run.status.changed", { phase: "provider_waiting_host_lock" })], runId),
    "host_lock",
  );
  assert.equal(
    runEventWaitPhase([event(3, "run.status.changed", hostLockPayload), ...base], runId),
    "host_lock",
    "order of arrival does not matter, sequence does",
  );
  assert.equal(
    runEventWaitPhase(
      [...base, event(3, "run.status.changed", hostLockPayload), event(4, "run.message.delta", { text: "started" })],
      runId,
    ),
    "dispatched",
  );
  assert.equal(
    runEventWaitPhase([...base, event(3, "run.status.changed", hostLockPayload, "child-run")], runId),
    "dispatched",
  );
  assert.equal(
    runEventWaitPhase([...base, event(3, "run.message.delta", { status: "provider_waiting_host_lock" })], runId),
    "dispatched",
    "only a status event carries the phase",
  );
});

test("W10 W11 the host-lock hint ignores the Core switch but not a finished Run", () => {
  assert.equal(waiting({ enabled: false, eventPhase: "host_lock", dispatchState: "executing" }), "host_lock");
  assert.equal(waiting({ enabled: true, eventPhase: "host_lock" }), "host_lock");
  assert.equal(waiting({ eventPhase: "host_lock", status: "success" }), null);
  assert.equal(waiting({ eventPhase: "host_lock", cancelState: "requested" }), null);
});

test("P1-5 a replayed host-lock event is not a current wait in retry, terminal or dead-letter dispatch", () => {
  for (const dispatchState of ["retry_wait", "terminal", "dead_letter"]) {
    for (const enabled of [true, false]) {
      assert.equal(waiting({ enabled, eventPhase: "host_lock", dispatchState }), null, `${dispatchState} ${enabled}`);
    }
  }
  for (const dispatchState of ["pending", "offered", "executing", "", undefined]) {
    assert.equal(waiting({ enabled: false, eventPhase: "host_lock", dispatchState }), "host_lock", String(dispatchState));
  }
  assert.equal(waiting({ eventPhase: "host_lock", dispatchState: "offered", attemptCount: 1 }), null);
  assert.equal(waiting({ eventPhase: "host_lock", dispatchState: "pending", attemptCount: 1 }), null);
});

test("P1-5 only events that show execution clear the ordinary hint", () => {
  for (const type of [
    "run.dispatch.claimed",
    "run.started",
    "run.message.delta",
    "run.status.changed",
    "run.artifact.delta",
  ]) {
    assert.equal(runEventWaitPhase([event(1, "run.created"), event(2, type)], runId), "dispatched", type);
  }
  for (const type of [
    "run.created",
    "run.dispatch.pending",
    "run.dispatch.waiting_runtime",
    "run.requirements.snapshotted",
    "run.child.created",
    "run.child.completed",
    "run.task_callback",
    "run.something.new",
    "",
    undefined,
  ]) {
    assert.equal(runEventWaitPhase([event(1, "run.created"), event(2, type)], runId), "queued", String(type));
  }
  for (const type of ["run.completed", "run.failed", "run.canceled"]) {
    assert.equal(runEventWaitPhase([event(1, "run.created"), event(2, type)], runId), "finished", type);
    assert.equal(waiting({ eventPhase: "finished" }), null);
    assert.equal(
      runEventWaitPhase(
        [event(1, "run.dispatch.claimed"), event(2, "run.status.changed", hostLockPayload), event(3, type)],
        runId,
      ),
      "finished",
    );
  }
});

function watcherHarness(responses) {
  const controller = new AbortController();
  const changes = [];
  const requests = [];
  let index = 0;
  return {
    controller,
    changes,
    requests,
    options: {
      runId,
      signal: controller.signal,
      fetchRun: async (path, options) => {
        requests.push({ path, prefer: options.headers.Prefer });
        const response = responses[Math.min(index, responses.length - 1)];
        index += 1;
        if (index >= responses.length) controller.abort();
        return response;
      },
      onChange: () => changes.push(index),
      pause: async () => {},
    },
  };
}

test("P1-5 the Run watcher reports dispatch, cancellation and attempt changes and keeps watching", async () => {
  const live = { dispatch_state: "executing", cancel_state: undefined, attempt_count: 1, active_attempt_id: "a1" };
  const base = { status: "running", ...live };
  const harness = watcherHarness([
    base,
    { ...base, dispatch_state: "retry_wait", active_attempt_id: null },
    { ...base, dispatch_state: "retry_wait", active_attempt_id: null },
    { ...base, dispatch_state: "executing", attempt_count: 2, active_attempt_id: "a2" },
    { ...base, dispatch_state: "executing", attempt_count: 2, active_attempt_id: "a2", cancel_state: "requested" },
    { ...base, dispatch_state: "executing", attempt_count: 2, active_attempt_id: "a2", cancel_state: "requested" },
  ]);
  await watchRunStatus({ ...harness.options, status: "running", liveState: live });
  assert.deepEqual(harness.changes, [2, 4, 5]);
  assert.equal(harness.requests.length, 6);
  assert.ok(harness.requests.every((request) => request.prefer === "wait=20"));
});

test("P1-5 the Run watcher still stops at a status change and treats missing values as equal", async () => {
  const live = { dispatch_state: "pending", cancel_state: null, attempt_count: 0, active_attempt_id: "" };
  const stopping = watcherHarness([
    { status: "running", dispatch_state: "pending", attempt_count: 0 },
    { status: "success", dispatch_state: "terminal", attempt_count: 1 },
    { status: "success", dispatch_state: "terminal", attempt_count: 1 },
  ]);
  await watchRunStatus({ ...stopping.options, status: "running", liveState: live });
  assert.deepEqual(stopping.changes, [2]);
  assert.equal(stopping.requests.length, 2, "a status change ends the watch");
});

test("P0-2 P1-5 without live state the Run watcher is the one on main", async () => {
  const harness = watcherHarness([
    { status: "running", dispatch_state: "pending" },
    { status: "running", dispatch_state: "retry_wait", cancel_state: "requested", attempt_count: 3 },
    { status: "running", dispatch_state: "executing", active_attempt_id: "a9" },
  ]);
  await watchRunStatus({ ...harness.options, status: "running" });
  assert.deepEqual(harness.changes, []);
  assert.equal(harness.requests.length, 3);
});

function streamFetch(runData, presence = true) {
  let push;
  let close;
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      push = (item) => controller.enqueue(encoder.encode(`id: ${item.sequence}\ndata: ${JSON.stringify(item)}\n\n`));
      close = () => controller.close();
    },
  });
  const calls = recordFetch((call) => {
    if (call.path === "/.well-known/openlinker.json") return json(discoveryDocument(presence));
    if (call.path === `/api/v1/runs/${runId}/stream`) {
      return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    if (call.path === `/api/v1/runs/${runId}`) return json(runData);
    return json({ items: [] });
  });
  return {
    calls,
    async push(item) {
      await act(async () => {
        push(item);
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      await settle();
    },
    close: () => close(),
  };
}

test("W1 W4 the run page body shows the ordinary reason only with the switch on", async (t) => {
  streamFetch(run());
  for (const reason of ["offline", "full", "draining"]) {
    const on = await render(
      t,
      createElement(RunDetail, { locale: "zh", run: run({ waiting_reason: reason }), presenceEnabled: true }),
    );
    assert.deepEqual(notices(on), [reason]);
  }
  const off = await render(t, createElement(RunDetail, { locale: "zh", run: run(), presenceEnabled: false }));
  assert.deepEqual(notices(off), []);
  const unset = await render(t, createElement(RunDetail, { locale: "zh", run: run() }));
  assert.deepEqual(notices(unset), []);
  const claimed = await render(
    t,
    createElement(RunDetail, { locale: "zh", run: run({ dispatch_state: "executing" }), presenceEnabled: true }),
  );
  assert.deepEqual(notices(claimed), []);
  const finished = await render(
    t,
    createElement(RunDetail, {
      locale: "zh",
      run: run({ status: "success", dispatch_state: "terminal" }),
      presenceEnabled: true,
    }),
  );
  assert.deepEqual(notices(finished), []);
});

test("W6 W7 W8 W12 the live event stream drives the hint on the run page body", async (t) => {
  globalThis.presenceTest.streamToken = "stream-token";
  t.after(() => {
    globalThis.presenceTest.streamToken = undefined;
  });
  const stream = streamFetch(run());
  t.after(() => stream.close());
  const container = await render(t, createElement(RunDetail, { locale: "en", run: run(), presenceEnabled: true }));
  await settle();
  assert.deepEqual(notices(container), ["offline"]);

  await stream.push(event(1, "run.created"));
  await stream.push(event(2, "run.dispatch.waiting_runtime", { waiting_reason: "offline" }));
  assert.deepEqual(notices(container), ["offline"]);

  await stream.push(event(3, "run.dispatch.claimed"));
  assert.deepEqual(notices(container), []);

  await stream.push(event(4, "run.status.changed", hostLockPayload));
  assert.deepEqual(notices(container), ["host_lock"]);
  assert.match(
    container.querySelector("[data-run-waiting]").textContent,
    /Waiting for another task on this machine to finish/,
  );
  const rowTitles = [...container.querySelectorAll("button[aria-expanded] b")].map((node) => node.textContent);
  assert.ok(rowTitles.includes("Waiting for another task on this machine"), rowTitles.join(" | "));
  assert.ok(!rowTitles.some((title) => /provider_waiting_host_lock/.test(title)));

  await stream.push(event(5, "run.message.delta", { text: "started" }));
  assert.deepEqual(notices(container), []);
});

test("W11 the host-lock hint appears with the Core switch off", async (t) => {
  globalThis.presenceTest.streamToken = "stream-token";
  t.after(() => {
    globalThis.presenceTest.streamToken = undefined;
  });
  const stream = streamFetch(run({ dispatch_state: "executing", waiting_reason: undefined }));
  t.after(() => stream.close());
  const container = await render(
    t,
    createElement(RunDetail, {
      locale: "zh",
      run: run({ dispatch_state: "executing", waiting_reason: undefined }),
      presenceEnabled: false,
    }),
  );
  await settle();
  await stream.push(event(1, "run.dispatch.claimed"));
  await stream.push(event(2, "run.status.changed", hostLockPayload));
  assert.deepEqual(notices(container), ["host_lock"]);
  assert.match(container.querySelector("[data-run-waiting]").textContent, /正在等待本机上的另一个任务结束/);
});

test("P1-5 a retry whose last replayed event is the host-lock event shows no wait", async (t) => {
  globalThis.presenceTest.streamToken = "stream-token";
  t.after(() => {
    globalThis.presenceTest.streamToken = undefined;
  });
  for (const presenceEnabled of [true, false]) {
    const retrying = run({ dispatch_state: "retry_wait", waiting_reason: "offline", attempt_count: 1 });
    const stream = streamFetch(retrying);
    const container = await render(t, createElement(RunDetail, { locale: "en", run: retrying, presenceEnabled }));
    await settle();
    await stream.push(event(1, "run.created"));
    await stream.push(event(2, "run.dispatch.claimed"));
    await stream.push(event(3, "run.status.changed", hostLockPayload));
    assert.deepEqual(notices(container), [], `presence ${presenceEnabled}`);
    const rowTitles = [...container.querySelectorAll("button[aria-expanded] b")].map((node) => node.textContent);
    assert.ok(rowTitles.includes("Waiting for another task on this machine"), "the event stays in the history");
    stream.close();
  }
});

test("P1-5 an open run page follows a silent move into retry", async (t) => {
  globalThis.presenceTest.streamToken = "stream-token";
  t.after(() => {
    globalThis.presenceTest.streamToken = undefined;
  });
  const executing = run({ dispatch_state: "executing", waiting_reason: undefined, attempt_count: 1 });
  const polled = { ...executing };
  const stream = streamFetch(polled);
  t.after(() => stream.close());
  const { container, rerender } = await mount(
    t,
    createElement(RunDetail, { locale: "en", run: executing, presenceEnabled: false }),
  );
  await settle();
  await stream.push(event(1, "run.dispatch.claimed"));
  await stream.push(event(2, "run.status.changed", hostLockPayload));
  assert.deepEqual(notices(container), ["host_lock"]);

  const refreshes = globalThis.presenceTest.refreshes;
  polled.dispatch_state = "retry_wait";
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1100));
  });
  assert.ok(globalThis.presenceTest.refreshes > refreshes, "the watcher asked for the authoritative state");

  await rerender(
    createElement(RunDetail, {
      locale: "en",
      run: run({ dispatch_state: "retry_wait", waiting_reason: undefined, attempt_count: 1 }),
      presenceEnabled: false,
    }),
  );
  assert.deepEqual(notices(container), []);
});

test("P1-5 a pending run with presence off follows host-lock into silent retry", async (t) => {
  globalThis.presenceTest.streamToken = "stream-token";
  t.after(() => {
    globalThis.presenceTest.streamToken = undefined;
  });
  const pending = run({ dispatch_state: "pending", waiting_reason: undefined, attempt_count: 0 });
  const polled = { ...pending };
  const stream = streamFetch(polled);
  t.after(() => stream.close());
  const { container, rerender } = await mount(
    t,
    createElement(RunDetail, { locale: "en", run: pending, presenceEnabled: false }),
  );
  await settle();
  await stream.push(event(1, "run.dispatch.claimed"));
  await stream.push(event(2, "run.status.changed", hostLockPayload));
  assert.deepEqual(notices(container), ["host_lock"]);

  const refreshes = globalThis.presenceTest.refreshes;
  polled.dispatch_state = "retry_wait";
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 1100));
  });
  assert.ok(globalThis.presenceTest.refreshes > refreshes, "the watcher follows a host-lock run without the switch");

  await rerender(
    createElement(RunDetail, {
      locale: "en",
      run: run({ dispatch_state: "retry_wait", waiting_reason: undefined, attempt_count: 1 }),
      presenceEnabled: false,
    }),
  );
  assert.deepEqual(notices(container), []);
});

test("P1-5 with the switch on an open run page follows the dispatch state", async (t) => {
  const pending = run();
  const stream = streamFetch({ ...pending, dispatch_state: "executing", attempt_count: 1 });
  t.after(() => stream.close());
  const refreshes = globalThis.presenceTest.refreshes;
  const container = await render(t, createElement(RunDetail, { locale: "en", run: pending, presenceEnabled: true }));
  await settle();
  await nextTurns();
  assert.ok(globalThis.presenceTest.refreshes > refreshes);
  assert.deepEqual(notices(container), ["offline"], "props are still the stale ones until the refresh lands");
});

test("P0-2 with the switch off and no host-lock event the run page behaves as on main", async (t) => {
  globalThis.presenceTest.streamToken = "stream-token";
  t.after(() => {
    globalThis.presenceTest.streamToken = undefined;
  });
  const pending = run();
  const stream = streamFetch({ ...pending, dispatch_state: "retry_wait", cancel_state: "requested", attempt_count: 2 });
  t.after(() => stream.close());
  const refreshes = globalThis.presenceTest.refreshes;
  const container = await render(t, createElement(RunDetail, { locale: "en", run: pending, presenceEnabled: false }));
  await settle();
  await stream.push(event(1, "run.created"));
  await stream.push(event(2, "run.dispatch.waiting_runtime", { waiting_reason: "offline" }));
  await stream.push(event(3, "run.dispatch.claimed"));
  await stream.push(event(4, "run.status.changed", { status: "endpoint_response_received" }));
  await nextTurns();
  assert.deepEqual(notices(container), []);
  assert.equal(container.querySelector("[data-run-waiting]"), null);
  assert.equal(globalThis.presenceTest.refreshes, refreshes, "only a status change refreshes the page");
  const rowTitles = [...container.querySelectorAll("button[aria-expanded] b")].map((node) => node.textContent);
  assert.deepEqual(rowTitles, ["Run created", "Runtime Worker disconnected", "Runtime Worker received run", "Endpoint responded"]);
});

test("P2-9 the host-lock row names the shared local login, not the whole machine", async (t) => {
  globalThis.presenceTest.streamToken = "stream-token";
  t.after(() => {
    globalThis.presenceTest.streamToken = undefined;
  });
  for (const [locale, expected, forbidden] of [
    ["en", /share one local client login/, /This machine runs one task at a time/],
    ["zh", /共用同一个本地客户端登录/, /这台机器一次只运行一个任务/],
  ]) {
    const executing = run({ dispatch_state: "executing", waiting_reason: undefined });
    const stream = streamFetch(executing);
    const container = await render(t, createElement(RunDetail, { locale, run: executing, presenceEnabled: false }));
    await settle();
    await stream.push(event(1, "run.dispatch.claimed"));
    await stream.push(event(2, "run.status.changed", hostLockPayload));
    const details = [...container.querySelectorAll("button[aria-expanded] p")].map((node) => node.textContent).join("\n");
    assert.match(details, expected);
    assert.doesNotMatch(details, forbidden);
    stream.close();
  }
});

test("P1-6 the run page reads the Run without waiting for discovery", async (t) => {
  expireFeatureCache();
  const discovery = deferred();
  const data = run({ waiting_reason: "full" });
  const calls = recordFetch((call) => {
    if (call.path === "/.well-known/openlinker.json") return discovery.promise.then(() => json(discoveryDocument(true)));
    if (call.path === `/api/v1/runs/${runId}`) return json(data);
    return json({ items: [] });
  });
  const page = RunPage({ params: Promise.resolve({ id: runId }) });
  await nextTurns();
  assert.ok(requestedPaths(calls).includes(`GET /api/v1/runs/${runId}`));
  discovery.resolve();
  assert.deepEqual(notices(await render(t, await page)), ["full"]);
});

for (const [presence, expected] of [
  [true, ["full"]],
  [false, []],
  ["missing-field", []],
  ["missing-features", []],
]) {
  test(`W13 the run page follows the discovery switch (${JSON.stringify(presence)})`, async (t) => {
    expireFeatureCache();
    const stream = streamFetch(run({ waiting_reason: "full" }), presence);
    const container = await render(t, await RunPage({ params: Promise.resolve({ id: runId }) }));
    assert.deepEqual(notices(container), expected);
    assert.ok(
      !requestedPaths(stream.calls).some((entry) => /\/api\/v1\/notifications|\/owner-settings/.test(entry)),
      requestedPaths(stream.calls).join("\n"),
    );
  });
}
