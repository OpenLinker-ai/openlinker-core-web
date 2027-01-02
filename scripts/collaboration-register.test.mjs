import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { loadSources } from "./collaboration-harness.mjs";

const site = "https://self.example.invalid";
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: site + "/register" });
const mockLocation = { origin: site, replace: href => globalThis.registration.destinations.push(href) };
const view = new Proxy(dom.window, {
  get: (target, key) => key === "location" ? mockLocation : Reflect.get(target, key),
});
for (const key of ["window", "document", "location", "navigator", "HTMLElement", "HTMLInputElement", "Event", "FormData"]) {
  Object.defineProperty(globalThis, key, { value: key === "window" ? view : dom.window[key], configurable: true });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
process.env.NEXT_PUBLIC_API_URL = site;
loadSources({
  "next/link": 'import React from "react";export default props=>React.createElement("a", props);',
  "next/navigation": "export const useRouter=()=>globalThis.registration.router;export const useSearchParams=()=>new URLSearchParams(location.search);",
  "next-auth/react": "export const signIn=(...params)=>globalThis.registration.signIn(...params);",
  sonner: "export const toast={error:v=>globalThis.registration.errors.push(v),success:v=>globalThis.registration.messages.push(v)};",
});
const { act, createElement } = await import("react");
const { createRoot } = await import("react-dom/client");
const { RegisterForm } = await import("@/components/auth/register-form");

const inputs = { email: "synthetic@example.invalid", display_name: "Tester", password: "synthetic passphrase" };
const account = { email: inputs.email, display_name: inputs.display_name, user_id: "10000000-0000-4000-8000-000000000003" };
const now = Math.floor(Date.now() / 1000);
const legacy = claims => "test." + Buffer.from(JSON.stringify({ sub: account.user_id, exp: now + 600, ...claims })).toString("base64url") + ".synthetic";
const login = { login_ref: "10000000-0000-4000-8000-000000000009", login_generation: 1, login_site: site, login_end: now + 3600 };
const jwt = legacy(login);
const registration = "/api/v1/auth/register";
const logout = "/api/v1/auth/logout";

async function submit(t, options = {}) {
  const paths = [], calls = [], credentials = [], destinations = [], links = [], errors = [], messages = [];
  const record = {
    paths, calls, credentials, destinations, links, errors, messages,
    router: { push: target => links.push(target), refresh: () => {} },
    async signIn(...params) {
      paths.push("credentials");
      credentials.push(params);
      if (options.signInError) throw new Error("unavailable");
      return { error: options.error };
    },
  };
  globalThis.registration = record;
  dom.reconfigure({ url: site + "/register?reauth=1&callbackUrl=" + encodeURIComponent(options.callback ?? "/invite?secret=not-forwarded") });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const path = String(url).slice(site.length);
    paths.push(path);
    calls.push({ url: String(url), ...init });
    if (path === registration) {
      if (options.lost) throw new Error("response lost");
      return Response.json(options.registered ?? account, { status: options.status ?? 201 });
    }
    if (path === logout) {
      if (options.logoutLost) throw new Error("logout lost");
      return new Response(null, { status: options.logoutStatus ?? 204 });
    }
    throw new Error("unexpected route");
  });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(createElement(RegisterForm, { locale: options.locale ?? "en" })));
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    const fields = container.querySelectorAll("input");
    assert.equal(fields.length, 4);
    await act(async () => {
      for (const input of fields) {
        setter.call(input, input.name === "password_confirm" ? inputs.password : inputs[input.name]);
        input.dispatchEvent(new Event("input", { bubbles: true }));
      }
    });
    await act(async () => {
      for (let n = 0; n < (options.attempts ?? 1); n++) {
        container.querySelector("form").dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
      }
    });
    assert.equal(calls[0]?.url, site + registration);
    assert.equal(calls[0].method, "POST");
    return record;
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}

test("self registration creates the account, then signs in exactly once with the entered credentials", async t => {
  const result = await submit(t);
  assert.deepEqual(JSON.parse(result.calls[0].body), { ...inputs, register_only: true });
  assert.equal(result.calls[0].redirect, "error");
  assert.deepEqual(result.paths, [registration, "credentials"]);
  assert.deepEqual(result.credentials, [["credentials", { email: inputs.email, password: inputs.password, redirect: false }]]);
  assert.deepEqual(result.destinations, ["/invite"]);
  assert.deepEqual(result.errors, []);
});

test("two submissions while registration is in flight create one login", async t => {
  const result = await submit(t, { attempts: 2, callback: "//example.invalid" });
  assert.deepEqual(result.paths, [registration, "credentials"]);
  assert.deepEqual(result.destinations, ["/"]);
});

test("older Core session is revoked once before password login, using only the original logout endpoint", async t => {
  const result = await submit(t, { registered: { ...account, jwt } });
  assert.deepEqual(result.paths, [registration, logout, "credentials"]);
  const request = result.calls[1];
  assert.equal(request.url, site + logout);
  assert.equal(request.method, "POST");
  assert.equal(request.redirect, "error");
  assert.equal(request.cache, "no-store");
  assert.equal(request.credentials, "omit");
  assert.equal(new Headers(request.headers).get("authorization"), "Bearer " + jwt);
  assert.deepEqual(JSON.parse(request.body), {});
  assert.deepEqual(result.credentials, [["credentials", { email: inputs.email, password: inputs.password, redirect: false }]]);
  assert.deepEqual(result.destinations, ["/invite"]);
});

test("legacy stateless token is discarded without a logout or token sign-in", async t => {
  const result = await submit(t, { registered: { ...account, jwt: legacy({}) } });
  assert.deepEqual(result.paths, [registration, "credentials"]);
  assert.deepEqual(result.credentials, [["credentials", { email: inputs.email, password: inputs.password, redirect: false }]]);
});

for (const [name, options] of [["denied", { logoutStatus: 403 }], ["unexpected success", { logoutStatus: 200 }], ["lost", { logoutLost: true }]]) {
  test("no additional login when old login withdrawal is " + name, async t => {
    const result = await submit(t, { registered: { ...account, jwt }, ...options });
    assert.deepEqual(result.paths, [registration, logout]);
    assert.deepEqual(result.destinations, []);
    assert.deepEqual(result.links, ["/login?callbackUrl=%2Finvite&reauth=1"]);
  });
}

for (const [name, options] of [
  ["lost response", { lost: true }],
  ["missing identity", { registered: {} }],
  ["different identity", { registered: { ...account, email: "other@example.invalid", jwt } }],
  ["unreadable login", { registered: { ...account, jwt: "not a token" } }],
  ["empty login", { registered: { ...account, jwt: "" } }],
  ["incomplete login", { registered: { ...account, jwt: legacy({ login_ref: login.login_ref }) } }],
  ["foreign login", { registered: { ...account, jwt: legacy({ ...login, login_site: "https://other.example.invalid" }) } }],
]) {
  test("registration prevents sign-in and logout on " + name, async t => {
    const result = await submit(t, options);
    assert.deepEqual(result.paths, [registration]);
    assert.deepEqual(result.destinations, []);
  });
}

for (const [locale, copy] of [["en", "This email is already registered"], ["zh", "该邮箱已注册"]]) {
  test("registration keeps the duplicate email error in " + locale, async t => {
    const result = await submit(t, { status: 409, locale });
    assert.deepEqual(result.errors, [copy]);
    assert.deepEqual(result.paths, [registration]);
    assert.deepEqual(result.links, []);
  });
}

for (const [name, options] of [["error", { error: "CredentialsSignin" }], ["lost", { signInError: true }]]) {
  test("registration keeps invitation and reauth after sign-in " + name, async t => {
    const result = await submit(t, options);
    assert.deepEqual(result.paths, [registration, "credentials"]);
    assert.deepEqual(result.destinations, []);
    assert.deepEqual(result.links, ["/login?callbackUrl=%2Finvite&reauth=1"]);
  });
}
