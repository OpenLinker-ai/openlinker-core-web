import assert from "node:assert/strict";
import test from "node:test";

import {
  DISCOVERY_PATH,
  discoveryDocument,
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
    ttlMs: 10,
  });
  assert.deepEqual(await read(), { agentPresence: false });
  clock += 11;
  assert.deepEqual(await read(), { agentPresence: false });
  clock += 11;
  assert.deepEqual(await read(), { agentPresence: true });
  assert.equal(reads, 3);
});

test("S5 S6 S7 reads share one request per cache window", async () => {
  let clock = 0;
  let reads = 0;
  let presence = true;
  const read = createPlatformFeaturesReader({
    load: async () => {
      reads += 1;
      return discoveryDocument(presence);
    },
    now: () => clock,
    ttlMs: 10,
  });
  const [first, second] = await Promise.all([read(), read()]);
  assert.deepEqual([first, second], [{ agentPresence: true }, { agentPresence: true }]);
  assert.equal(reads, 1);
  clock += 9;
  await read();
  assert.equal(reads, 1);
  presence = false;
  clock += 2;
  assert.deepEqual(await read(), { agentPresence: false });
  assert.equal(reads, 2);
  presence = true;
  clock += 11;
  assert.deepEqual(await read(), { agentPresence: true });
  assert.equal(reads, 3);
});

test("S1 S2 S3 S4 the server reader asks Core's discovery document and nothing else", async () => {
  const cases = [
    [() => json(discoveryDocument(true)), true],
    [() => json(discoveryDocument(false)), false],
    [() => json(discoveryDocument("missing-field")), false],
    [() => json(discoveryDocument("missing-features")), false],
    [() => json({ error: "unavailable" }, 503), false],
    [() => new Response("<html>", { status: 200 }), false],
    [() => Promise.reject(new TypeError("fetch failed")), false],
  ];
  for (const [respond, expected] of cases) {
    expireFeatureCache();
    const calls = recordFetch(respond);
    assert.deepEqual(await getPlatformFeatures(), { agentPresence: expected });
    assert.deepEqual(await getPlatformFeatures(), { agentPresence: expected });
    assert.deepEqual(calls.map((call) => `${call.method} ${call.path}`), [`GET ${DISCOVERY_PATH}`]);
  }
});
