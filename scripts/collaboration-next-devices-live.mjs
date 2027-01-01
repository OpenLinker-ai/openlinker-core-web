import assert from "node:assert/strict";
import { createECDH, randomBytes, randomUUID } from "node:crypto";
import { JSDOM } from "jsdom";
import { loadSources } from "./collaboration-harness.mjs";

const core = new URL(process.env.OL_COLLABORATION_WEB_TEST_ORIGIN);
const cloud = new URL(process.env.OL_COLLABORATION_WEB_TEST_CLOUD ?? core.origin);
const site = new URL(process.env.OL_COLLABORATION_WEB_TEST_SITE);
assert.match(core.href, /^http:\/\/127\.0\.0\.1:\d+\/$/);
assert.match(cloud.href, /^http:\/\/127\.0\.0\.1:\d+\/$/);
assert.match(site.href, /^https?:\/\/(?:127\.0\.0\.1|localhost|[a-z0-9.-]+\.test)(?::\d+)?\/$/);
assert.equal(process.env.OL_COLLABORATION_WEB_DISPOSABLE, "yes");
process.env.CORE_API_URL = core.origin;
process.env.CLOUD_API_URL = cloud.origin;
process.env.NEXTAUTH_URL = site.origin;
loadSources({
  "next-auth": "export default config=>{globalThis.testConfig=config;return {}};",
  "next-auth/providers/credentials": "export default config=>config;",
});
const proxy = await import("@/app/api/v1/[...path]/route");
await import("@/lib/auth");
const { providers, callbacks, events } = globalThis.testConfig;
const account = { email: "device-" + randomUUID() + "@example.test", password: randomUUID() + "Yq9!", display_name: "Device fixture" };
const profile = providers.length === 2 ? "hosted" : "self";
if (profile === "hosted") assert.notEqual(cloud.origin, core.origin, "Hosted verification requires a separate local Cloud");
const original = globalThis.fetch;
const steps = [];
let phase = "setup";
globalThis.fetch = async (url, init) => {
  const target = new URL(url);
  const auth = target.pathname.startsWith("/api/v1/auth/") || target.pathname === "/api/v1/me";
  assert.equal(target.origin, profile === "hosted" && auth ? cloud.origin : core.origin);
  return original(url, { ...init, redirect: "error" });
};
async function request(path, method = "GET", jwt, input, extra = {}) {
  const headers = {
    "content-type": "application/json", Origin: site.origin, "sec-fetch-site": "same-origin",
    ...(jwt ? { Authorization: "Bearer " + jwt } : {}), ...extra,
  };
  const req = new Request(new URL(path, site), { method, headers, body: input && JSON.stringify(input) });
  return proxy[method](req);
}
async function scenario() {
  phase = "register-synthetic";
  const input = { ...account };
  if (profile === "hosted") {
    const challenge = await request("/api/v1/auth/verification-code", "POST", null, { email: account.email, purpose: "register" });
    assert.equal(challenge.status, 200);
    input.verification_code = (await challenge.json()).debug_code;
    assert.ok(input.verification_code);
    input.password_confirm = account.password;
  }
  const registered = await request("/api/v1/auth/register", "POST", null, input);
  assert.equal(registered.status, 201);
  const registration = await registered.json();
  assert.ok(registration.user_id && registration.email === account.email);
  if (profile === "self") {
    assert.ok(registration.jwt);
    assert.equal((await request("/api/v1/auth/logout", "POST", registration.jwt, {})).status, 204);
  } else assert.ok(!registration.jwt);
  steps.push(phase);
  phase = "two-independent-logins";
  const [a, b] = await Promise.all([providers[0].authorize(account), providers[0].authorize(account)]);
  assert.ok(a?.jwt && b?.jwt && a.id === b.id);
  const parse = value => JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8"));
  const first = parse(a.jwt);
  const second = parse(b.jwt);
  assert.ok(first.login_ref && second.login_ref && first.login_ref !== second.login_ref);
  assert.equal(first.login_site, site.origin);
  steps.push(phase);
  phase = "prepare-revocation";
  const prepared = await request("/api/v1/auth/login-revocations/prepare", "POST", a.jwt, {});
  assert.equal(prepared.status, 204);
  const cookie = prepared.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("__Secure-ol-revoke-" + first.login_ref + "="));
  assert.equal(Math.floor(Date.parse(prepared.headers.get("x-login-end")) / 1000), first.login_end);
  steps.push(phase);
  phase = "refresh-same-login";
  const refresh = await callbacks.jwt({ token: { jwt: a.jwt, userId: a.id, jwtExpiresAt: Date.now() + 5000 } });
  assert.ok(refresh?.jwt && parse(refresh.jwt).login_ref === first.login_ref);
  steps.push(phase);
  phase = "personal-verification";
  const schema = { "X-Collaboration-Schema": "2" };
  const devices = await request("/api/v1/collaboration/next/devices?limit=20", "GET", b.jwt, null, schema);
  assert.equal(devices.status, 200);
  const rows = await devices.json();
  assert.ok(Array.isArray(rows.items) && !JSON.stringify(rows).includes("endpoint"));
  const list = await request("/api/v1/runtime/delegation-authorizations", "GET", b.jwt);
  assert.equal(list.status, 200);
  assert.ok(Array.isArray((await list.json()).items));
  const options = await request("/api/v1/runtime/delegation-options", "GET", b.jwt);
  assert.equal(options.status, 200);
  assert.ok(Array.isArray((await options.json()).parents));
  steps.push(phase);
  if (process.env.OL_COLLABORATION_WEB_TEST_PUSH === "synthetic") {
    phase = "discover-synthetic-device";
    const { connectNext } = await import("@/components/collaboration/next/client");
    const { readDevices, disable } = await import("@/components/collaboration/next/devices/push");
    const { utcTime } = await import("@/components/collaboration/next/devices/identity");
    const dom = new JSDOM("<body></body>", { url: new URL("/my/workbench", site) });
    globalThis.window = dom.window;
    const signal = AbortSignal.timeout(20000);
    const sender = async (url, init) => {
      const headers = new Headers(init.headers);
      headers.set("Sec-Fetch-Site", "same-origin");
      if (init.method === "GET") headers.set("Referer", site.href);
      else headers.set("Origin", site.origin);
      delete globalThis.window;
      try {
        return await proxy[init.method](new Request(new URL(url, site), { ...init, headers }));
      } finally {
        globalThis.window = dom.window;
      }
    };
    const client = await connectNext({ jwt: b.jwt, account: b.id, signal, sender });
    phase = "check-device-policy";
    assert.ok(client.can("device.subscribe"));
    const consent = await client.read("/devices/consent");
    phase = "check-device-authority";
    assert.ok(consent.login_ref === second.login_ref && consent.site === site.origin);
    assert.equal(Math.floor(utcTime(consent.login_end) / 1000), second.login_end);
    phase = "check-device-window";
    assert.ok(utcTime(consent.expires_at) > utcTime(consent.server_time));
    steps.push(phase);
    phase = "enroll-synthetic-device";
    const key = createECDH("prime256v1");
    const subscription = {
      endpoint: "https://push.example.test/send/" + randomUUID(), expirationTime: null,
      keys: { p256dh: key.generateKeys().toString("base64url"), auth: randomBytes(16).toString("base64url") },
      permission: "granted", quiet: { start: "23:00", end: "07:00", timezone: "Asia/Singapore" },
    };
    const run = async command => (await client.submit(command)).result;
    const saved = await run({ kind: "device.subscribe", target: {}, condition: null,
      input: { consent_ref: consent.consent_ref, subscription } });
    assert.ok(saved.device_id && saved.revision === "Z1");
    const active = await readDevices(client, signal);
    const entry = active.items.find(item => item.device_id === saved.device_id);
    assert.ok(entry?.current && entry.state === "active" && entry.revision === "Z1");
    const different = await connectNext({ jwt: refresh.jwt, account: a.id, signal, sender });
    const other = await readDevices(different, signal);
    assert.ok(other.items.some(item => item.device_id === saved.device_id && !item.current));
    steps.push(phase);
    phase = "disable-synthetic-device";
    assert.equal(await disable({ client: different, run: async command => (await different.submit(command)).result },
      refresh.jwt, other.items.find(item => item.device_id === saved.device_id)), "disabled");
    const disabled = await readDevices(client, signal);
    assert.ok(disabled.items.some(item => item.device_id === saved.device_id && item.state === "disabled" && item.revision === "Z2"));
    assert.equal(client.pending().length + different.pending().length, 0);
    assert.ok(!JSON.stringify(dom.window.sessionStorage).includes(subscription.endpoint));
    dom.window.close();
    delete globalThis.window;
    steps.push(phase);
  }
  phase = "consume-only-first";
  for (const value of [false, true, true]) {
    const consumed = await request("/api/v1/auth/login-revocations/consume", "POST", null, { login_ref: first.login_ref }, value ? { cookie } : {});
    assert.equal(consumed.status, 204);
    assert.equal(consumed.headers.get("x-revocation-state"), value ? "confirmed" : "unconfirmed");
  }
  assert.ok(!(await request("/api/v1/auth/refresh", "POST", refresh.jwt)).ok);
  assert.ok((await request("/api/v1/auth/refresh", "POST", b.jwt)).ok);
  steps.push(phase);
  phase = "server-logout";
  await events.signOut({ token: { jwt: b.jwt } });
  assert.ok(!(await request("/api/v1/auth/refresh", "POST", b.jwt)).ok);
  steps.push(phase);
}
try {
  await scenario();
  console.log(JSON.stringify({ profile, result: "passed", steps }));
} catch (error) {
  const line = error.stack?.match(/collaboration-next-devices-live\.mjs:(\d+)/)?.[1];
  const status = Number.isSafeInteger(error.status) ? error.status : undefined;
  console.error(JSON.stringify({ profile, result: "failed", completed: steps, phase, status, line }));
  process.exitCode = 1;
} finally {
  globalThis.fetch = original;
}
