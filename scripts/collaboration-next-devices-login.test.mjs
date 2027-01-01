import assert from "node:assert/strict";
import test from "node:test";
import { loadSources } from "./collaboration-harness.mjs";

process.env.CORE_API_URL = "https://core.example.test";
process.env.CLOUD_API_URL = "https://cloud.example.test";
process.env.NEXTAUTH_URL = "https://web.example.test/auth";
loadSources({
  "next-auth": "export default config=>{globalThis.authConfig=config;return {}}",
  "next-auth/providers/credentials": "export default options=>options",
});
await import("@/lib/auth");
const { providers, events, callbacks } = globalThis.authConfig;
const hosted = providers.length === 2;
const base = hosted ? process.env.CLOUD_API_URL : process.env.CORE_API_URL;
const site = "https://web.example.test";
const ref = "10000000-0000-4000-8000-000000000001";
const second = "10000000-0000-4000-8000-000000000002";
const user = "10000000-0000-4000-8000-000000000003";
const epoch = Math.floor(Date.now() / 1000);
const login = { login_ref: ref, login_generation: 1, login_site: site, login_end: epoch + 86400 };
const token = (claims, exp = epoch + 60) =>
  "header." + Buffer.from(JSON.stringify({ ...claims, exp })).toString("base64url") + ".synthetic";

test("LOGIN direct credential exchange sets only the configured origin and keeps the backend session", async t => {
  const calls = [];
  const jwt = token(login);
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    return Response.json({ user_id: user, email: "synthetic@example.test", display_name: "Self", jwt });
  });
  const signed = await providers[0].authorize({ email: "synthetic@example.test", password: "synthetic", origin: "https://wrong.example.test" });
  assert.equal(calls[0].url, base + "/api/v1/auth/login");
  assert.equal(new Headers(calls[0].headers).get("origin"), site);
  assert.equal(calls[0].redirect, "error");
  assert.equal(calls[0].cache, "no-store");
  assert.deepEqual(Object.keys(JSON.parse(calls[0].body)).sort(), ["email", "password"]);
  const stored = await callbacks.jwt({ user: signed, token: {} });
  const session = await callbacks.session({ session: { user: {} }, token: stored });
  assert.equal(session.jwt, jwt);
  assert.equal(session.user.id, user);
  if (hosted) {
    const federated = await providers[1].authorize({ token: jwt });
    assert.equal(calls[1].url, base + "/api/v1/me");
    assert.equal(new Headers(calls[1].headers).get("authorization"), "Bearer " + jwt);
    assert.equal(calls[1].redirect, "error");
    assert.equal((await callbacks.jwt({ user: federated, token: {} })).jwt, jwt);
  }
});

test("LOGIN refresh preserves one login and rejects replacement, extension, downgrades and crossing accounts", async t => {
  let next;
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    return Response.json(next);
  });
  const refresh = (claims = login) => callbacks.jwt({ token: { jwt: token(claims), userId: user } });
  next = { user_id: user, jwt: token(login, epoch + 3600) };
  assert.equal((await refresh()).jwt, next.jwt);
  assert.equal(calls[0].url, base + "/api/v1/auth/refresh");
  assert.equal(new Headers(calls[0].headers).get("origin"), site);
  assert.equal(calls[0].redirect, "error");
  for (const changes of [
    { login_ref: second }, { login_end: login.login_end + 1 }, { login_site: "https://other.example.test" },
    { login_generation: 2 }, { login_ref: undefined }, { login_end: null },
  ]) {
    next = { user_id: user, jwt: token({ ...login, ...changes }, epoch + 3600) };
    assert.equal(await refresh(), null);
  }
  next = { user_id: second, jwt: token(login, epoch + 3600) };
  assert.equal(await refresh(), null);
  next = { user_id: user, jwt: token({}, epoch + 3600) };
  assert.equal((await refresh({})).jwt, next.jwt);
  next = { user_id: user, jwt: token(login, epoch + 3600) };
  assert.equal(await refresh({}), null);
});

test("LOGIN NextAuth sign-out revokes the original bearer only and survives a failed backend", async t => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    if (calls.length === 2) throw new Error("offline");
    return new Response(null, { status: 204 });
  });
  assert.equal(typeof events?.signOut, "function");
  for (const value of [null, {}, { jwt: token({}) }, { jwt: "invalid" }]) await events.signOut({ token: value });
  assert.equal(calls.length, 0);
  for (const login_ref of [ref, second]) {
    const jwt = token({ ...login, login_ref });
    await events.signOut({ token: { jwt } });
    const request = calls.at(-1);
    assert.equal(request.url, base + "/api/v1/auth/logout");
    assert.equal(request.method, "POST");
    assert.equal(request.cache, "no-store");
    assert.equal(request.redirect, "error");
    assert.ok(request.signal instanceof AbortSignal);
    assert.deepEqual(JSON.parse(request.body), {});
    assert.equal(new Headers(request.headers).get("authorization"), "Bearer " + jwt);
  }
  assert.equal(calls.length, 2);
});
