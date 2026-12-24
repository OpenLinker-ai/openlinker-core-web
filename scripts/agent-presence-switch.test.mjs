import assert from "node:assert/strict";
import test from "node:test";

import {
  DISCOVERY_PATH,
  deferred,
  discoveryDocument,
  discoveryReads,
  expireFeatureCache,
  installHarness,
  json,
  recordFetch,
} from "./presence-test-harness.mjs";

await installHarness();
const { createPlatformFeaturesReader, platformFeaturesFromDiscovery } = await import(
  "../src/lib/platform-features.mjs"
);
const { getPlatformFeatures } = await import("../src/lib/platform-features-server.ts");
const { readPlatformFeaturesInBrowser } = await import("../src/lib/platform-features-client.ts");

test("S1 S2 the discovery field alone turns the switch on", () => {
  assert.deepEqual(platformFeaturesFromDiscovery(discoveryDocument(true)), { agentPresence: true });
  assert.deepEqual(platformFeaturesFromDiscovery(discoveryDocument(false)), { agentPresence: false });
});

test("S3 a missing or malformed field means off", () => {
  for (const document of [
    discoveryDocument("missing-features"),
    discoveryDocument("missing-field"),
    discoveryDocument("true"),
    discoveryDocument(1),
    discoveryDocument(null),
    { features: [true] },
    { features: "agent_presence" },
    null,
    undefined,
    "on",
    [],
  ]) {
    assert.deepEqual(platformFeaturesFromDiscovery(document), { agentPresence: false }, JSON.stringify(document));
  }
});

test("S4 S8 a failed discovery read is off and is not remembered as on", async () => {
  let clock = 0;
  const outcomes = [
    () => Promise.reject(new Error("network")),
    () => {
      throw new Error("sync failure");
    },
    () => Promise.resolve(discoveryDocument(true)),
  ];
  let reads = 0;
  const read = createPlatformFeaturesReader({
    load: () => outcomes[reads++](),
    now: () => clock,
    negativeTtlMs: 10,
  });
  assert.deepEqual(await read(), { agentPresence: false });
  clock += 11;
  assert.deepEqual(await read(), { agentPresence: false });
  clock += 11;
  assert.deepEqual(await read(), { agentPresence: true });
  assert.equal(reads, 3);
});

test("P0-1 a positive result is never reused by a later read", async () => {
  const clock = 0;
  let reads = 0;
  let presence = true;
  const read = createPlatformFeaturesReader({
    load: async () => {
      reads += 1;
      return discoveryDocument(presence);
    },
    now: () => clock,
    negativeTtlMs: 10,
  });
  assert.deepEqual(await read(), { agentPresence: true });
  assert.deepEqual(await read(), { agentPresence: true });
  assert.equal(reads, 2, "each read after a positive result asks again");
  presence = false;
  assert.deepEqual(await read(), { agentPresence: false }, "the clock did not move");
  assert.equal(reads, 3);
});

test("S6 concurrent reads share one request and a later read asks again", async () => {
  let reads = 0;
  const gate = deferred();
  const read = createPlatformFeaturesReader({
    load: async () => {
      reads += 1;
      await gate.promise;
      return discoveryDocument(true);
    },
    now: () => 0,
    negativeTtlMs: 10,
  });
  const pending = [read(), read(), read()];
  gate.resolve();
  assert.deepEqual(await Promise.all(pending), [
    { agentPresence: true },
    { agentPresence: true },
    { agentPresence: true },
  ]);
  assert.equal(reads, 1);
  await read();
  assert.equal(reads, 2);
});

test("S5 S7 only a negative result is kept, and only for the short window", async () => {
  let clock = 0;
  let reads = 0;
  let presence = false;
  const read = createPlatformFeaturesReader({
    load: async () => {
      reads += 1;
      return discoveryDocument(presence);
    },
    now: () => clock,
    negativeTtlMs: 10,
  });
  assert.deepEqual(await read(), { agentPresence: false });
  presence = true;
  clock += 9;
  assert.deepEqual(await read(), { agentPresence: false });
  assert.equal(reads, 1);
  clock += 2;
  assert.deepEqual(await read(), { agentPresence: true });
  assert.equal(reads, 2);
});

test("S1 S2 S3 S4 the server reader asks Core's discovery document and nothing else", async () => {
  const cases = [
    [() => json(discoveryDocument(true)), true, 2],
    [() => json(discoveryDocument(false)), false, 1],
    [() => json(discoveryDocument("missing-field")), false, 1],
    [() => json(discoveryDocument("missing-features")), false, 1],
    [() => json({ error: "unavailable" }, 503), false, 1],
    [() => new Response("<html>", { status: 200 }), false, 1],
    [() => Promise.reject(new TypeError("fetch failed")), false, 1],
  ];
  for (const [respond, expected, reads] of cases) {
    expireFeatureCache();
    const calls = recordFetch(respond);
    assert.deepEqual(await getPlatformFeatures(), { agentPresence: expected });
    assert.deepEqual(await getPlatformFeatures(), { agentPresence: expected });
    assert.equal(discoveryReads(calls), reads);
    assert.equal(calls.length, reads);
    assert.ok(calls.every((call) => call.method === "GET" && call.init.cache === "no-store"));
  }
});

test("P0-1 the server reader sees Core turn the switch off without waiting for a cache", async () => {
  expireFeatureCache();
  let presence = true;
  recordFetch(() => json(discoveryDocument(presence)));
  assert.deepEqual(await getPlatformFeatures(), { agentPresence: true });
  presence = false;
  assert.deepEqual(await getPlatformFeatures(), { agentPresence: false });
});

test("P0-1 the browser re-check reads the same-origin discovery route fresh and without credentials", async () => {
  for (const [respond, expected] of [
    [() => json(discoveryDocument(true)), true],
    [() => json(discoveryDocument(false)), false],
    [() => json(discoveryDocument("missing-field")), false],
    [() => json({ error: "unavailable" }, 503), false],
    [() => new Response("<html>", { status: 200 }), false],
    [() => Promise.reject(new TypeError("fetch failed")), false],
  ]) {
    const calls = recordFetch(respond);
    assert.deepEqual(await readPlatformFeaturesInBrowser(), { agentPresence: expected });
    assert.deepEqual(await readPlatformFeaturesInBrowser(), { agentPresence: expected });
    assert.equal(calls.length, 2, "the browser re-check keeps nothing between calls");
    for (const call of calls) {
      assert.equal(`${call.method} ${call.path}`, `GET ${DISCOVERY_PATH}`);
      assert.equal(call.relative, true);
      assert.equal(call.init.cache, "no-store");
      assert.equal(call.init.credentials, "omit");
    }
  }
});
