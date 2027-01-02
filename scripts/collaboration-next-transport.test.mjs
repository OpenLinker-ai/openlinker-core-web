import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";
import { after, before, beforeEach, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { loadSources } from "./collaboration-harness.mjs";

globalThis.AsyncLocalStorage = AsyncLocalStorage;
loadSources({
  "@/lib/auth": "export const auth = async () => { globalThis.authCalls++; return globalThis.userSession; };",
  "next/server": 'export { NextResponse } from "next/server.js";',
});
const api = await import("@/app/api/v1/[...path]/route");
const { proxy } = await import("@/proxy");
const { NextRequest } = await import("next/server.js");
const { safeAuthCallback, authReturnPath, authHref } = await import("@/components/auth/callback-url");
const { isPrivateRoute } = await import("@/lib/collaboration/private-route");

const hosted = JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).name === "openlinker-web";
const built = process.env.OPENLINKER_TEST_PRODUCTION_WEB;
const work = "/api/v1/collaboration/next";
const auth = "/api/v1/auth";
const revoke = auth + "/login-revocations";
const consume = revoke + "/consume";
const prepare = revoke + "/prepare";
const callback = "/my/workbench/connection-callback";
const worker = "/my/workbench/notify-worker.js";
const id = "11111111-1111-4111-8111-111111111111";
const other = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
const material = work + "/sessions/" + id + "/materials/" + other;
const upload = work + "/proposal-uploads/" + id + "/chunks/0";
const label = "__Secure-ol-revoke-" + id;
const secret = Buffer.alloc(32, 11).toString("base64url");
const cookie = label + "=" + secret;
const otherCookie = cookie.replace(id, other);
const jar = ["authjs.session-token=sentinel_session", "_gothic_session=synthetic", otherCookie, cookie].join("; ");
const loginEnd = "2027-01-01T00:00:00Z";
const attrs = "; Path=" + consume + "; HttpOnly; Secure; SameSite=Strict";
const issued = cookie + attrs + "; Max-Age=86400; Expires=" + new Date(loginEnd).toUTCString();
const cleared = label + "=" + attrs + "; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:01 GMT";
const revokeBody = JSON.stringify({ login_ref: id });
const mib = 1024 * 1024;
const calls = [];
const servers = [];
let answer = (_, res) => res.writeHead(503).end();
let origin;
let publicOrigin;
let app;
let output = "";

async function listen(handler) {
  const server = createServer(handler);
  servers.push(server);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return "http://127.0.0.1:" + server.address().port;
}

function recorder(owner) {
  return async (req, res) => {
    const call = { owner, method: req.method, url: req.url, headers: req.headers, body: await buffer(req) };
    calls.push(call);
    await answer(call, res);
  };
}

async function serveRoute(req, res) {
  try {
    const request = new Request(origin + req.url, {
      method: req.method, headers: req.headers,
      body: ["GET", "HEAD"].includes(req.method) ? undefined : Readable.toWeb(req),
      duplex: "half",
    });
    const response = await api[req.method](request);
    res.statusCode = response.status;
    for (const [name, value] of response.headers) if (name !== "set-cookie") res.setHeader(name, value);
    const cookies = response.headers.getSetCookie();
    if (cookies.length) res.setHeader("Set-Cookie", cookies);
    res.end(Buffer.from(await response.arrayBuffer()));
  } catch {
    res.writeHead(500).end();
  }
}

before(async () => {
  process.env.CORE_API_URL = await listen(recorder("core"));
  process.env.CLOUD_API_URL = await listen(recorder("cloud"));
  origin = await listen(serveRoute);
  if (!built) return;
  const local = servers.pop();
  await new Promise(resolve => local.close(resolve));
  const port = new URL(origin).port;
  publicOrigin = await listen((_req, res) => res.writeHead(503).end());
  const args = hosted ? [join(built, "server.mjs")] :
    [join(built, "node_modules/next/dist/bin/next"), "start", "--hostname", "127.0.0.1", "--port", port];
  const child = spawn(process.execPath, args, {
    cwd: built,
    env: { ...process.env, HOSTNAME: "127.0.0.1", PORT: port,
      NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", NEXTAUTH_URL: publicOrigin,
      AUTH_TRUST_HOST: "true", NEXTAUTH_SECRET: "synthetic-production-transport-fixture-0000" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  app = child;
  for (const pipe of [child.stdout, child.stderr]) pipe.on("data", bytes => { output += bytes.toString(); });
  for (let attempt = 0; attempt < 150 && child.exitCode === null; attempt++) {
    try {
      const res = await fetch(origin + "/my/workbench", { redirect: "manual" });
      await res.arrayBuffer();
      if (res.status === 307) return;
    } catch {}
    await delay(100);
  }
  assert.fail("The production Next.js server did not start");
});

beforeEach(() => {
  globalThis.authCalls = 0;
  globalThis.userSession = null;
  calls.length = 0;
  answer = (_, res) => res.end("{}");
});

after(async () => {
  if (app && app.exitCode === null) {
    const closed = once(app, "close");
    app.kill();
    await closed;
  }
  for (const server of servers) {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
  assert.ok(!output.includes("sentinel_") && !output.includes(secret), "sensitive data appeared in production logs");
});

function checkPrivate(response) {
  const policy = response.headers.get("cache-control") ?? "";
  assert.match(policy, /\bprivate\b/);
  assert.match(policy, /\bno-store\b/);
  assert.doesNotMatch(policy, /\bpublic\b/);
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  assert.match(response.headers.get("x-robots-tag") ?? "", /noindex/);
  for (const header of ["cdn-cache-control", "vercel-cdn-cache-control", "surrogate-control"]) {
    assert.equal(response.headers.get(header), null);
  }
}

function exchange(path, method = "GET", body, headers = {}) {
  return fetch(origin + path, { method, body, redirect: "manual", headers });
}

test("private entry points discard deep-link state on sign-out and return to their own section", async () => {
  for (const root of ["/my/workbench", "/my/delegations", "/my/agent-requests"]) {
    for (const path of [root, root + "/sentinel_ref", root + "/child/sentinel_ref"]) {
      const deep = path + "?code=sentinel_query#sentinel_fragment";
      assert.equal(isPrivateRoute(path), true);
      assert.equal(safeAuthCallback(deep), root);
      assert.equal(authReturnPath(path, "?a=sentinel_query", "#sentinel_fragment"), root);
      assert.equal(authHref("/login", deep), "/login?callbackUrl=" + encodeURIComponent(root));
      assert.equal(safeAuthCallback(deep.replace("/my/", "/my%2f")), root);
      const response = await proxy(new NextRequest(origin + deep));
      checkPrivate(response);
      const location = new URL(response.headers.get("location"));
      assert.equal(location.pathname, "/login");
      assert.deepEqual([...location.searchParams], [["callbackUrl", root]]);
      assert.ok(!location.href.includes("sentinel_"));
    }
    assert.equal(isPrivateRoute(root + "-public"), false);
  }
  for (const path of [consume, work + "/operations/sentinel_ref", "/api/v1/connection-links/sentinel_ref/confirm"]) {
    assert.equal(safeAuthCallback(path + "?code=sentinel_query"), "/");
  }
  assert.equal(safeAuthCallback("/settings?tab=account#help"), "/settings?tab=account#help");
  const redirected = await proxy(new NextRequest(origin + callback));
  const location = new URL(redirected.headers.get("location"));
  assert.equal(location.searchParams.get("callbackUrl"), "/my/workbench");
  assert.ok(location.href.includes("#"), "the browser must not inherit the authorization fragment");
  globalThis.userSession = { jwt: "test" };
  const allowed = await proxy(new NextRequest(origin + callback));
  assert.equal(allowed.headers.get("location"), null);
  checkPrivate(allowed);
});

test("only exact notify-worker GET and HEAD can update after logout", async () => {
  for (const method of ["GET", "HEAD"]) {
    const response = await proxy(new NextRequest(origin + worker, { method }));
    checkPrivate(response);
    assert.equal(response.headers.get("location"), null);
    assert.equal(globalThis.authCalls, 0);
  }
  for (const [method, path] of [["POST", worker], ["OPTIONS", worker], ["GET", worker + "/x"],
    ["GET", worker + ".map"], ["GET", worker + "?state=sentinel_query"], ["GET", worker.replace(".", "-")]]) {
    const response = await proxy(new NextRequest(origin + path, { method }));
    checkPrivate(response);
    assert.equal(new URL(response.headers.get("location")).searchParams.get("callbackUrl"), "/my/workbench");
  }
});

test("private section aliases cannot carry identifiers back through the sign-in flow", async () => {
  for (const [path, root] of [
    ["/my/%77orkbench/sentinel_ref", "/my/workbench"],
    ["/my/agent%2Drequests/sentinel_ref", "/my/agent-requests"],
    ["/my//delegations/sentinel_ref", "/my/delegations"],
    ["/my/%2577orkbench/sentinel_ref", "/my/workbench"],
    ["/%6dy/workbench/connection-callback", "/my/workbench"],
  ]) {
    const deep = path + "?ticket=sentinel_target#sentinel_fragment";
    assert.equal(isPrivateRoute(path), true, path);
    assert.equal(safeAuthCallback(deep), root);
    const res = await proxy(new NextRequest(origin + deep));
    checkPrivate(res);
    const to = new URL(res.headers.get("location"));
    assert.equal(to.searchParams.get("callbackUrl"), root);
    assert.ok(!to.href.includes("sentinel_"));
  }
  for (const path of ["/api/v1/%63ollaboration/next/operations/sentinel_ref", "/api/v1/auth/%6cogout",
    "/api/v1/connection%2dlinks/sentinel_ref/confirm"]) {
    assert.equal(isPrivateRoute(path), true, path);
    assert.equal(safeAuthCallback(path + "?code=sentinel_code"), "/");
  }
});

test("auth returns reject malformed path encodings and preserve valid public translations", () => {
  for (const path of ["/%zz", "/settings/%2", "/public/%E8%AA", "/%C0%AFlogin"]) {
    assert.equal(safeAuthCallback(path + "?code=sentinel_code"), "/", path);
    assert.equal(authHref("/login", path), "/login", path);
  }
  const publicPath = "/docs/%E6%8C%87%E5%8D%97?q=help#overview";
  assert.equal(safeAuthCallback(publicPath), publicPath);
});

test("production Next entry and worker headers survive the full response pipeline", { skip: !built }, async () => {
  for (const path of ["/my/workbench", "/my/delegations", "/my/agent-requests", callback]) {
    const res = await exchange(path + "?code=sentinel_query");
    checkPrivate(res);
    assert.equal(res.status, 307);
    const to = new URL(res.headers.get("location"), publicOrigin);
    assert.equal(to.origin, publicOrigin);
    assert.equal(to.searchParams.get("callbackUrl"), path === callback ? "/my/workbench" : path);
    if (path === callback) assert.ok(to.href.includes("#"));
    await res.arrayBuffer();
  }
  for (const method of ["GET", "HEAD"]) {
    const res = await exchange(worker, method);
    assert.equal(res.status, 200);
    checkPrivate(res);
    assert.equal(res.headers.get("service-worker-allowed"), "/my/workbench/");
    assert.match(res.headers.get("content-type"), /javascript/);
    assert.equal((await res.text()).length > 0, method === "GET");
  }
});

test("production proxy routes operations, old work, approvals, runtime and connections without translation", async () => {
  const binary = Buffer.alloc(mib, 0xff);
  binary.set([0, 13, 10, 1, 0xe0]);
  const headers = {
    Authorization: "Bearer synthetic", Cookie: jar, Origin: origin, "Sec-Fetch-Site": "same-origin",
    Referer: origin + "/my/workbench?ref=sentinel_ref", "If-Match": '"J13"',
    "Idempotency-Key": "ordered-key", "X-Collaboration-Schema": "2", "X-Login-Ref": "sentinel_auth",
    "X-Request-Id": "sentinel_id", "X-Forwarded-Host": "sentinel_host", "Content-Type": "application/json",
  };
  for (const [method, path] of [
    ["GET", work + "/capabilities?schema=2"], ["GET", work + "/devices/consent"],
    ["GET", work + "/operations?intent_id=a%2Fb&intent_id=%E4%BD%A0+%2B%20"],
    ["POST", work + "/operations"], ["PATCH", work + "/assemblies/" + id], ["PUT", upload],
    ["POST", "/api/v1/collaboration/operations"], ["POST", "/api/v1/collaboration/access/operations"],
    ["POST", "/api/v1/collaboration/device-observations"],
    ["GET", "/api/v1/interactions/pending-page?cursor=101"], ["GET", "/api/v1/interactions/receipts"],
    ["GET", "/api/v1/interactions/" + id + "/receipt"],
    ["POST", "/api/v1/connection-links"], ["POST", "/api/v1/connection-links/" + id + "/confirm"],
    ["POST", "/api/v1/connection-links/" + id + "/disconnect"],
    ["GET", "/api/v1/runtime/delegation-options"], ["POST", "/api/v1/runtime/delegation-previews"],
    ["POST", "/api/v1/runtime/delegation-authorizations"], ["GET", "/api/v1/runtime/delegation-authorizations/" + id],
    ["POST", "/api/v1/runtime/delegation-authorizations/" + id + "/revoke"], ["POST", "/api/v1/runtime/authorized-runs"],
    ...["delegation-batches", "session-start", "readonly-inputs"].map(action => ["POST", "/api/v1/agent-runtime/runs/" + id + "/" + action]),
  ]) {
    const payload = method === "GET" ? undefined : method === "PUT" ? binary : Buffer.from('{"value":"中文","value":"[]"}');
    const request = { ...headers };
    if (method === "PUT") {
      request["Content-Type"] = "application/octet-stream";
      request["X-Collaboration-Descriptor"] = "eyJzZWdtZW50IjoxfQ";
    }
    if (!path.startsWith(work + "/")) request["X-Collaboration-Schema"] = "1";
    if (path.endsWith("/consent")) delete request.Origin;
    const count = calls.length;
    const response = await exchange(path, method, payload, request);
    assert.equal(response.status, 200);
    checkPrivate(response);
    assert.equal(await response.text(), "{}");
    assert.equal(calls.length, count + 1);
    const sent = calls.at(-1);
    assert.deepEqual([sent.owner, sent.method, sent.url], ["core", method, path]);
    assert.ok(sent.body.equals(payload ?? Buffer.alloc(0)), "the payload was rewritten");
    for (const name of ["Authorization", "If-Match", "Idempotency-Key", "Content-Type", "Origin",
      "Sec-Fetch-Site", "X-Collaboration-Schema", "X-Collaboration-Descriptor"]) {
      assert.equal(sent.headers[name.toLowerCase()], request[name], name);
    }
    assert.equal(sent.headers.referer, origin + "/");
    assert.equal(sent.headers.cookie, undefined);
    assert.ok(!JSON.stringify(sent.headers).includes("sentinel_"));
  }
});

test("private query preserves encoding and pair order while dropping a supplied internal header", async () => {
  const base = work + "/operations";
  const name = "x-openlinker-proxy-search";
  for (const query of ["", "?intent_id=a%2fb&x&intent_id=a%20b&%78=+%2B", "?empty=&key&a=%7e"]) {
    const res = await exchange(base + query, "GET", undefined, { [name]: "?intent_id=sentinel_forced" });
    assert.equal(res.status, 200);
    await res.arrayBuffer();
    const sent = calls.at(-1);
    assert.equal(sent.url, base + query);
    assert.equal(sent.headers[name], undefined);
    assert.equal(res.headers.get(name), null);
  }
});

test("signed webhook bodies and machine invocation headers arrive intact without session or proxy identity", async () => {
  const webhook = "/api/v1/connection-links/" + id + "/events";
  const machine = "/api/v1/agent-runtime/runs/" + id + "/delegation-batches";
  const raw = Buffer.from([123, 13, 10, 125]);
  for (const [path, required] of [
    [webhook, { "X-GitHub-Event": "pull_request", "X-GitHub-Delivery": other, "X-Hub-Signature-256": "sha256=synthetic" }],
    [machine, { "OpenLinker-Runtime-Attachment": "current", "OpenLinker-Invocation-Context": "context", "OpenLinker-Invocation-Proof": "proof" }],
  ]) {
    const res = await exchange(path, "POST", raw, {
      ...required, Cookie: jar, "X-Forwarded-Client-Cert": "sentinel_cert", "X-OpenLinker-MTLS-Listener": "true",
    });
    await res.arrayBuffer();
    checkPrivate(res);
    const sent = calls.at(-1);
    assert.equal(sent.url, path);
    assert.equal(sent.owner, "core");
    assert.ok(sent.body.equals(raw));
    assert.equal(sent.headers.cookie, undefined);
    assert.equal(sent.headers["x-forwarded-client-cert"], undefined);
    assert.equal(sent.headers["x-openlinker-mtls-listener"], undefined);
    for (const [name, value] of Object.entries(required)) assert.equal(sent.headers[name.toLowerCase()], value);
  }
});

test("OPTIONS reaches the API with its original browser preflight and no credentials", async () => {
  answer = (_, res) => res.writeHead(204, {
    "Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "PUT",
    "Access-Control-Allow-Headers": "authorization,x-collaboration-schema,x-collaboration-descriptor",
    Vary: "Origin, Access-Control-Request-Headers, Access-Control-Request-Method",
  }).end();
  const headers = { Origin: origin, "Access-Control-Request-Method": "PUT",
    "Access-Control-Request-Headers": "authorization,x-collaboration-schema,x-collaboration-descriptor", Cookie: jar };
  const res = await exchange(upload, "OPTIONS", undefined, headers);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("access-control-allow-origin"), origin);
  assert.equal(res.headers.get("access-control-allow-headers"), headers["Access-Control-Request-Headers"]);
  assert.equal(res.headers.get("access-control-allow-methods"), "PUT");
  checkPrivate(res);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "OPTIONS");
  assert.equal(calls[0].headers.cookie, undefined);
  assert.equal(calls[0].headers["access-control-request-method"], "PUT");
  assert.equal(calls[0].headers["access-control-request-headers"], headers["Access-Control-Request-Headers"]);
});

test("only the exact original login's revocation handle crosses the POST consume boundary", async () => {
  const headers = { Origin: origin, "Sec-Fetch-Site": "same-origin", Referer: origin + "/my/workbench?state=sentinel_state",
    Authorization: "Bearer sentinel_current", "Content-Type": "application/json", "X-Login-Ref": "sentinel_login" };
  const owner = hosted ? "cloud" : "core";
  for (const [path, method, body, cookies, expected] of [
    [consume, "POST", revokeBody, jar, cookie],
    [consume, "POST", '{ "login_ref" : "' + other + '" }', jar, otherCookie],
    [consume, "POST", revokeBody, cookie + "; " + cookie, undefined],
    [consume, "POST", revokeBody, cookie + "; " + label + "=bad", undefined],
    [consume, "POST", revokeBody, otherCookie, undefined],
    [consume, "POST", revokeBody, cookie + "=", undefined],
    [consume, "POST", revokeBody, cookie.slice(0, -1), undefined],
    [consume, "POST", revokeBody, cookie.replace(id, id + "-other"), undefined],
    [consume, "POST", revokeBody, cookie.replace(secret, "/".repeat(43)), undefined],
    [consume, "POST", "{}", jar, undefined],
    [consume, "POST", '{"login_ref":"' + id + '","login_ref":"' + other + '"}', jar, undefined],
    [consume + "?another=1", "POST", revokeBody, jar, undefined],
    [consume + "/other", "POST", revokeBody, jar, undefined],
    [consume + "-other", "POST", revokeBody, jar, undefined],
    [consume.replace("consume", "%63onsume"), "POST", revokeBody, jar, undefined],
    [consume, "GET", undefined, jar, undefined], [consume, "OPTIONS", undefined, jar, undefined],
    [consume, "PUT", revokeBody, jar, undefined], [prepare, "POST", "{}", jar, undefined],
    [auth + "/logout", "POST", "{}", jar, undefined], [auth + "/logout-all", "POST", "{}", jar, undefined],
    [auth + "/login", "POST", "{}", jar, undefined],
    [auth + "/google/callback", "GET", undefined, jar, hosted ? "_gothic_session=synthetic" : undefined],
    [auth + "/github/callback", "GET", undefined, jar, hosted ? "_gothic_session=synthetic" : undefined],
  ]) {
    const before = calls.length;
    const response = await exchange(path, method, body, { ...headers, Cookie: cookies });
    assert.equal(response.status, 200);
    await response.arrayBuffer();
    assert.equal(calls.length, before + 1);
    const sent = calls.at(-1);
    assert.deepEqual([sent.owner, sent.method, sent.url], [owner, method, path]);
    assert.ok(sent.headers.cookie === expected, "unexpected cookies on " + method + " " + path);
    if (path === consume && method === "POST") {
      assert.ok(!JSON.stringify(sent.headers).includes("sentinel_"));
      assert.equal(sent.headers.authorization, undefined);
      assert.equal(sent.headers.origin, origin);
      assert.equal(sent.headers.referer, origin + "/");
      assert.equal(sent.headers["sec-fetch-site"], "same-origin");
      assert.equal(sent.body.toString(), body);
    }
    if (path === prepare) assert.equal(sent.headers.authorization, headers.Authorization);
    if (path.startsWith(revoke) || path.startsWith(auth + "/logout")) checkPrivate(response);
  }
});

test("an invalid login handle or invalid request shape cannot send a revocation credential", async () => {
  const nil = "00000000-0000-0000-0000-000000000000";
  const headers = { Origin: origin, "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin", Cookie: jar };
  for (const [body, extra] of [
    [revokeBody, { Cookie: cookie.slice(0, -1) + "B" }],
    [revokeBody.replace(id, nil), { Cookie: cookie.replace(id, nil) }],
    [revokeBody + " ".repeat(513), {}],
    [revokeBody, { "Content-Type": "text/plain" }],
    [revokeBody, { "Sec-Fetch-Site": "cross-site" }],
    [revokeBody, { "Sec-Fetch-Site": "same-site" }],
    [revokeBody, { Origin: "null" }],
  ]) {
    const res = await exchange(consume, "POST", body, { ...headers, ...extra });
    await res.arrayBuffer();
    assert.equal(res.status, 200);
    assert.ok(!calls.at(-1).headers.cookie, "invalid request forwarded a login handle");
  }
});

test("OAuth keeps its redirects and never shares credentials with a revocation request", async () => {
  for (const path of [auth + "/github", auth + "/github/callback", auth + "/google", auth + "/google/callback"]) {
    answer = (_, res) => res.writeHead(302, {
      Location: "https://oauth.example.test/",
      "Set-Cookie": ["_gothic_session=synthetic; Path=/; Secure", issued],
      "Cache-Control": "public", "Referrer-Policy": "unsafe-url",
    }).end();
    const res = await exchange(path + "?state=sentinel_code", "GET", undefined, {
      Cookie: jar, Referer: origin + "/my/workbench?code=sentinel_state",
    });
    checkPrivate(res);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get("location"), "https://oauth.example.test/");
    assert.ok(res.headers.getSetCookie().every(value => value.startsWith("_gothic_session=")));
    assert.equal(res.headers.getSetCookie().length, hosted ? 1 : 0);
    const sent = calls.at(-1);
    assert.equal(sent.headers.referer, origin + "/");
    assert.ok(sent.headers.cookie === (hosted && path.endsWith("/callback") ? "_gothic_session=synthetic" : undefined));
  }
});

test("the gateway permits only bounded issue and matching clear cookies after successful revocation calls", async () => {
  const headers = { Origin: origin, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json", Cookie: jar };
  for (const [path, status, values, expected] of [
    [prepare, 204, [issued], issued], [consume, 204, [cleared], cleared],
    [prepare, 204, ["other=blocked; Secure", issued], issued],
    [prepare, 204, [issued.replace("HttpOnly; ", "")]],
    [prepare, 204, [issued.replace("; Secure;", ";")]],
    [prepare, 204, [issued.replace("Strict", "Lax")]],
    [prepare, 204, [issued.replace(consume, "/")]],
    [prepare, 204, [issued.replace("86400", "86401")]],
    [prepare, 204, [issued.replace("86400", "0")]],
    [prepare, 204, [issued.replace("2027", "2028")]],
    [prepare, 204, [issued.replace("; Expires=", "; Other=")]],
    [prepare, 204, [issued.replace(secret, "x")]],
    [prepare, 204, [issued + "; Domain=example.test"]],
    [prepare, 204, [issued + "; Path=/"]],
    [prepare, 204, [cleared]], [consume, 204, [issued]],
    [consume, 204, [cleared.replace(id, other)]],
    [consume, 204, [cleared.replace("Max-Age=0", "Max-Age=1")]],
    [consume, 401, [cleared]], [prepare, 200, [issued]], [prepare, 500, [issued]],
    [consume + "?extra=1", 204, [cleared]], [prepare + "-other", 204, [issued]],
    [auth + "/logout", 204, [issued]], [work + "/operations", 201, [issued, "other=blocked"]],
    [auth + "/login", 200, [issued]],
  ]) {
    answer = (_, res) => res.writeHead(status, {
      "Set-Cookie": values, "X-Login-End": loginEnd, "X-Revocation-State": "confirmed", "X-Server-Time": loginEnd,
    }).end();
    const res = await exchange(path, "POST", path.startsWith(consume) ? revokeBody : "{}", headers);
    assert.equal(res.status, status);
    await res.arrayBuffer();
    const returned = res.headers.getSetCookie();
    assert.ok(expected ? returned.length === 1 && returned[0] === expected : returned.length === 0,
      "unexpected Set-Cookie behavior for " + status + " " + path);
    if (expected) {
      checkPrivate(res);
      assert.equal(res.headers.get("x-login-end"), loginEnd);
      assert.equal(res.headers.get("x-server-time"), loginEnd);
      assert.equal(res.headers.get("x-revocation-state"), "confirmed");
    }
  }
  const oauth = "_gothic_session=synthetic; HttpOnly; Path=/";
  answer = (_, res) => res.writeHead(302, { "Set-Cookie": [oauth, issued], Location: "https://oauth.example.test/" }).end();
  const start = await exchange(auth + "/google");
  assert.equal(start.status, 302);
  assert.equal(start.headers.get("location"), "https://oauth.example.test/");
  assert.ok(JSON.stringify(start.headers.getSetCookie()) === JSON.stringify(hosted ? [oauth] : []));
});

test("sensitive failures, redirects, missing replies and oversized requests remain private and never replay", async () => {
  const path = work + "/operations/sentinel_ref";
  for (const status of [200, 302, 400, 403, 404, 410, 413, 429, 500, 503]) {
    answer = (_, res) => res.writeHead(status, {
      "Cache-Control": "public, s-maxage=600", "Referrer-Policy": "unsafe-url", "CDN-Cache-Control": "public",
      "Vercel-CDN-Cache-Control": "public", "Surrogate-Control": "public", "Set-Cookie": "blocked=1",
      "X-Collaboration-Schema": "2", "Retry-After": "7",
      ...(status === 302 ? { Location: "/sentinel_location" } : {}),
    }).end("{}");
    const count = calls.length;
    const res = await exchange(path, "POST", "{}");
    await res.arrayBuffer();
    assert.equal(calls.length, count + 1);
    assert.equal(res.status, status);
    checkPrivate(res);
    assert.equal(res.headers.get("set-cookie"), null);
    assert.equal(res.headers.get("x-collaboration-schema"), "2");
    assert.equal(res.headers.get("retry-after"), "7");
    if (status === 302) assert.equal(res.headers.get("location"), null);
  }
  const count = calls.length;
  const rejected = await exchange(path, "POST", Buffer.alloc(8 * mib + 1));
  assert.equal(rejected.status, 413);
  assert.ok(!(await rejected.text()).includes("sentinel_"));
  checkPrivate(rejected);
  assert.equal(calls.length, count);
  for (const partial of [false, true]) {
    answer = async (_, res) => {
      if (partial) {
        res.writeHead(200, { "Content-Length": "1000" });
        res.write("x");
        await delay(10);
      }
      res.destroy();
    };
    const before = calls.length;
    const failed = await exchange(path, "POST", "{}");
    assert.equal(failed.status, 503);
    assert.ok(!(await failed.text()).includes("sentinel_"));
    checkPrivate(failed);
    assert.equal(calls.length, before + 1);
  }
});

test("a broken private upload returns a generic failure without touching either API", async () => {
  const req = new Request(origin + work + "/operations/sentinel_ref", {
    method: "POST", duplex: "half", body: new ReadableStream({
      start(controller) { controller.error(new Error("sentinel_network")); },
    }),
  });
  const res = await api.POST(req);
  checkPrivate(res);
  assert.equal(res.status, 400);
  assert.ok(!(await res.text()).includes("sentinel_"));
  assert.equal(calls.length, 0);
});

test("the material GET alone admits a full 10 MiB base64 file under a checked 14 MiB limit", async () => {
  const bytes = Buffer.from(JSON.stringify({ data: Buffer.alloc(10 * mib, 31).toString("base64") }));
  for (const [method, path, length, expect, limit] of [
    ["GET", material, bytes.length, 200], ["GET", material, 14 * mib, 200],
    ["GET", material, 14 * mib + 1, 502, 14], ["GET", material + "/other", 8 * mib + 1, 502, 8],
    ["GET", material.replace(id, "x"), 8 * mib + 1, 502, 8],
    ["GET", material.replace(other, other.toUpperCase()), 8 * mib + 1, 502, 8],
    ["GET", work + "/operations/sentinel_ref", 8 * mib + 1, 502, 8],
    ["POST", material, 8 * mib + 1, 502, 8],
  ]) {
    for (const declared of [true, false]) {
      const body = length === bytes.length ? bytes : Buffer.alloc(length, 25);
      answer = (_, res) => {
        if (declared) res.setHeader("Content-Length", length);
        else res.writeHead(200);
        res.write(body.subarray(0, 128));
        res.end(body.subarray(128));
      };
      const res = await exchange(path, method);
      assert.equal(res.status, expect, path);
      checkPrivate(res);
      if (expect === 200) {
        assert.ok(Buffer.from(await res.arrayBuffer()).equals(body), "material response was truncated");
      } else {
        const error = await res.json();
        assert.equal(error.error.details.limit_bytes, limit * mib);
        assert.ok(!JSON.stringify(error).includes("sentinel_"));
      }
    }
  }
});

test("100 simultaneous callers keep individual request bytes, authorization and completion status", async () => {
  const size = 100;
  answer = async (req, res) => {
    const index = Number(req.body.toString());
    await delay((size - index) % 17);
    const correct = req.headers.authorization === "Bearer subject-" + index
      && req.headers["idempotency-key"] === "key-" + index && !req.headers.cookie;
    res.writeHead(correct ? (index % 7 ? 201 : 409) : 400).end(String(index));
  };
  const responses = await Promise.all(Array.from({ length: size }, async (_, index) => {
    const res = await exchange(work + "/operations", "POST", String(index), {
      Authorization: "Bearer subject-" + index, "Idempotency-Key": "key-" + index, Cookie: jar,
    });
    checkPrivate(res);
    assert.equal(await res.text(), String(index));
    assert.equal(res.status, index % 7 ? 201 : 409);
    return res.status;
  }));
  assert.equal(calls.length, size);
  assert.equal(new Set(calls.map(call => call.body.toString())).size, size);
  assert.equal(responses.filter(status => status === 201).length, 85);
  assert.equal(responses.filter(status => status === 409).length, 15);
});

test(hosted ? "production Hosted cache and timing snapshots omit work routes and sensitive query values" :
  "production self-hosted sites have no Hosted snapshot routes or upstream requests", { skip: !built }, async () => {
  for (const path of ["/_openlinker/html-cache", "/_openlinker/web-perf"]) {
    const res = await exchange(path);
    const raw = await res.text();
    if (hosted) {
      assert.equal(res.status, 200);
      assert.doesNotThrow(() => JSON.parse(raw));
    } else {
      assert.equal(res.status, 404);
      assert.equal(calls.length, 0);
    }
    assert.ok(!/sentinel_|\/my\/(workbench|delegations|agent-requests)|\/api\/v1\/(collaboration|connection-links|auth)/.test(raw));
    assert.ok(!raw.includes(secret));
  }
});
