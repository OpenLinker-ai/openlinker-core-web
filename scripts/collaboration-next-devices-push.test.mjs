import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import {
  act, button, change, claims, click, delayed, deviceStore, field, flush, Fragment, h, iso, jwt, login,
  mount, network, now, origin, property, response204, uuid,
} from "./collaboration-next-devices-fixtures.mjs";

const { default: Devices } = await import("@/components/collaboration/next/devices/index");
const { DeviceLoginGuard } = await import("@/components/collaboration/next/devices/login-guard");
const { signOut } = await import("@/components/collaboration/next/devices/sign-out");
const { SettingsSignOutButton } = await import("@/components/settings/sign-out-button");
const { UserMenu } = await import("@/components/layout/user-menu");
const { GET } = await import("@/app/my/workbench/notify-worker.js/route");
const path = "/my/workbench/notify-worker.js";
const scope = "/my/workbench/";
const prepare = "/api/v1/auth/login-revocations/prepare";
const consume = "/api/v1/auth/login-revocations/consume";
const observation = "/api/v1/collaboration/device-observations";
const stamp = seconds => iso(now() + seconds);
const publicKey = Buffer.from([4, ...Array(64).fill(17)]).toString("base64url");
const locator = Buffer.alloc(32, 8).toString("base64url");
const row = (n, current = false) => ({
  device_id: uuid(n), current, state: "active", revision: "Z3", short_id: uuid(n).slice(0, 8), expires_at: stamp(3600),
});
const data = { type: "workbench", locator };

async function fixture(t, options = {}) {
  history.replaceState({}, "", "/my/workbench?panel=devices");
  const log = [];
  const db = deviceStore();
  db.denied = options.denied;
  const identity = claims();
  const config = {
    locale: "en", identity, granted: "default", subscribed: false, rows: [row(50)], next: null, mode: "on",
    consent: {
      login_ref: identity.login_ref, site: origin, server_time: stamp(0), login_end: iso(identity.login_end),
      consent_ref: now() + "000000." + uuid(55) + "." + locator, expires_at: stamp(280),
      credential_generation: 2, vapid_public_key: publicKey,
    },
    answer: "granted", prepared: true, confirmed: "confirmed", serverTime: stamp(0), ...options,
  };
  login(config.identity);
  const notifications = [];
  const opened = [];
  const subscription = {
    endpoint: "https://push.example.test/send/never-persist",
    expirationTime: null,
    keys: { p256dh: publicKey, auth: Buffer.alloc(16, 3).toString("base64url") },
  };
  const browserSub = {
    endpoint: subscription.endpoint, expirationTime: null,
    toJSON: () => config.invalidSubscription ? { ...subscription, endpoint: "http://invalid.test/" } : subscription,
    unsubscribe: async () => { log.push("unsubscribe"); config.subscribed = false; return true; },
  };
  const active = { scriptURL: origin + path, state: "activated", postMessage() {} };
  const registration = {
    active, scope: origin + scope,
    pushManager: {
      getSubscription: async () => config.subscribed ? browserSub : null,
      subscribe: async params => { log.push(["subscribe", params]); config.subscribed = true; return browserSub; },
    },
    showNotification: async (title, init) => {
      if (config.showing) await config.showing.promise;
      const notification = { title, ...init, close() { this.closed = true; } };
      notifications.push(notification);
    },
    getNotifications: async () => notifications.filter(item => !item.closed),
    unregister: async () => { log.push("unregister"); config.registered = false; return true; },
  };
  const manager = new window.EventTarget();
  manager.getRegistration = async () => config.registered ? registration : undefined;
  manager.register = async (url, init) => { log.push(["register", url, init]); config.registered = true; return registration; };
  const permission = {
    get permission() { return config.granted; },
    async requestPermission() {
      log.push("permission");
      if (config.prompt) await config.prompt.promise;
      config.granted = config.answer;
      return config.answer;
    },
  };
  property(window, "isSecureContext", options.secure !== false);
  property(navigator, "onLine", !options.offline);
  property(navigator, "serviceWorker", options.unsupported ? undefined : manager);
  if (options.workerDenied) Object.defineProperty(navigator, "serviceWorker", {
    configurable: true, get() { throw new DOMException("Unavailable", "SecurityError"); },
  });
  for (const env of [window, globalThis]) {
    property(env, "PushManager", class {});
    property(env, "Notification", permission);
  }
  const commands = [];
  const reads = [];
  const session = new AbortController();
  const client = {
    signal: session.signal, can: kind => config.mode === "on" || (kind === "device.disable" && config.mode === "finishing"),
    available: name => name === "push" && config.mode !== "disabled",
    features: { push: { mode: config.mode, can_read: true, generation: 2, allowed_kinds: ["device.subscribe", "device.disable"] } },
    async read(url) {
      reads.push(url);
      if (config.failRead) throw Error("synthetic");
      if (url === "/devices/consent") return structuredClone(config.consent);
      if (url === "/devices?limit=20") return structuredClone({ items: config.rows, next: config.next });
      if (url === "/devices?limit=20&cursor=more") return { items: [row(51)], next: null };
      throw Error("unexpected path");
    },
  };
  const props = {
    busy: false, epoch: 0, target: {}, action: null, client, refresh() { log.push("refresh"); },
    async run(command) {
      commands.push(command);
      if (config.unsure) return null;
      if (command.kind === "device.subscribe") {
        const current = row(52, true);
        if (config.delayedSubscribe) await config.delayedSubscribe.promise;
        config.rows = [current, row(50)];
        return { device_id: current.device_id, revision: current.revision };
      }
      config.rows = config.rows.map(item => item.device_id === command.target.device_id ? { ...item, state: "disabled", revision: "Z4" } : item);
      return { disabled: true };
    },
  };
  const calls = network(t, async request => {
    if (request.path === path) return config.missingScript ? Response.json({}) : GET();
    if (request.path === prepare) return config.prepared ? response204({ "X-Login-End": iso(config.identity.login_end) }) : new Response(null, { status: config.prepareError ?? 503 });
    if (request.path === consume) return response204({ "X-Revocation-State": config.confirmed, "X-Server-Time": config.serverTime });
    if (request.path === "/api/v1/auth/logout" && config.delayedLogout) await config.delayedLogout.promise;
    if (request.path === "/api/v1/auth/logout" || request.path === "/api/v1/auth/logout-all" || request.path === observation) return response204();
    throw Error("unexpected path");
  });
  globalThis.exitDevice = request => { log.push(["auth", request]); if (!navigator.onLine) throw Error("offline"); };
  const onLogout = () => log.push("shield");
  const refresh = () => log.push("wake");
  window.addEventListener("openlinker:logout", onLogout);
  window.addEventListener("openlinker:workbench-refresh", refresh);
  t.after(() => {
    window.removeEventListener("openlinker:logout", onLogout);
    window.removeEventListener("openlinker:workbench-refresh", refresh);
    session.abort();
  });
  const tree = () => h(Fragment, null,
    h(DeviceLoginGuard),
    config.guardOnly ? null : h(Devices, { ...props, locale: config.locale }),
    h(SettingsSignOutButton, { locale: config.locale }),
    h(UserMenu, { locale: config.locale, userName: "Synthetic", userEmail: null, isAdmin: false }),
  );
  const view = await mount(t, tree);
  const refreshView = async () => { props.epoch++; await view.render(); };
  const enable = async () => {
    const root = view.root;
    const name = config.locale === "en" ? "Enable on this device" : "在此设备开启";
    const confirm = field(root, "consent");
    assert.equal(button(root, name).disabled, true);
    await click(confirm);
    await click(button(root, name));
  };
  async function worker() {
    const response = await GET();
    const listeners = {};
    const self = {
      location: new URL(origin + path), registration, indexedDB: db, Notification: permission,
      clients: {
        matchAll: async () => [],
        openWindow: async url => {
          opened.push(url);
          return { url, postMessage: message => {
            const event = new MessageEvent("message", { origin, data: message });
            property(event, "source", active);
            manager.dispatchEvent(event);
          } };
        },
      },
      addEventListener: (type, handler) => { listeners[type] = handler; },
    };
    const source = await response.text();
    vm.runInNewContext(source, { self, registration, clients: self.clients, URL, Date, Notification: permission, indexedDB: db, setTimeout, clearTimeout });
    assert.equal(listeners.fetch, undefined);
    const emit = async (type, event) => {
      const tasks = [];
      listeners[type]({ ...event, waitUntil: op => tasks.push(op) });
      await Promise.all(tasks);
    };
    return {
      push: (payload = data) => emit("push", { data: { json: () => payload, text: () => JSON.stringify(payload) } }),
      open: notification => emit("notificationclick", { notification }),
      change: () => emit("pushsubscriptionchange", { oldSubscription: browserSub, newSubscription: null }),
    };
  }
  return { ...view, log, db, config, calls, commands, reads, props, registration, opened, notifications, subscription, refreshView, enable, worker, session };
}

test("LOGIN prepares only an eligible current login, never emits a bearer to consume, refresh does not subscribe", async t => {
  const { config, calls, log, db, render } = await fixture(t);
  const prepared = calls.find(call => call.path === prepare);
  assert.ok(prepared);
  assert.equal(prepared.credentials, "same-origin");
  assert.equal(prepared.headers.get("authorization"), "Bearer " + jwt(config.identity));
  assert.equal(prepared.redirect, "error");
  assert.equal(prepared.cache, "no-store");
  assert.deepEqual(prepared.body, {});
  login({ ...config.identity, exp: config.identity.exp + 15 });
  await render();
  assert.equal(log.length, 0);
  assert.equal(calls.filter(call => call.path === consume).length, 0);
  assert.doesNotMatch(db.stored(), /header\.|push\.example|never-persist|Bearer/);
});

for (const [name, options] of Object.entries({
  unsupported: { unsupported: true }, withheld: { granted: "denied" }, permissionStore: { denied: true },
  insecure: { secure: false }, offline: { offline: true }, noCookie: { prepared: false }, finishing: { mode: "finishing" },
  workerDenied: { workerDenied: true },
  missingRoute: { missingScript: true }, legacy: { identity: { sub: uuid(101), exp: now() + 3600 } },
  wrongSite: { identity: { ...claims(), login_site: "https://different.example.test" } },
})) test("H05 no automatic registration or new admission for " + name, async t => {
  const { root, log, commands } = await fixture(t, options);
  assert.doesNotMatch(root.textContent, /Enable on this device/);
  assert.ok(root.querySelector('a[href="/my/workbench"]'));
  assert.deepEqual(log.filter(item => item === "permission" || Array.isArray(item)), []);
  assert.equal(commands.length, 0);
  if (options.mode === "finishing") {
    await click(button(root, "Disable"));
    await click(button(root, "Confirm disable"));
    assert.deepEqual(commands, [{ kind: "device.disable", condition: "Z3", target: { device_id: uuid(50) }, input: {} }]);
  }
});

test("H05 incomplete consent, bad keys, wrong site, login and server boundaries never reach the browser", async t => {
  const { config, root, refreshView, log, commands } = await fixture(t);
  const consent = config.consent;
  for (const patch of [
    { login_ref: uuid(88) }, { site: "https://other.example.test" }, { expires_at: consent.server_time },
    { credential_generation: 0 }, { vapid_public_key: "broken" }, { login_end: stamp(-10) }, { consent_ref: "" },
  ]) {
    config.consent = { ...consent, ...patch };
    await refreshView();
    assert.doesNotMatch(root.textContent, /Enable on this device/);
  }
  assert.deepEqual(commands, []);
  assert.deepEqual(log, []);
});

test("H06 approved overnight quiet hours, actual subscription and fresh Z are wired into exactly two commands", async t => {
  const f = await fixture(t, { next: "more" });
  const { config, commands, root, log, db, reads } = f;
  assert.equal(log.length, 0);
  await click(button(root, "More devices"));
  assert.match(root.textContent, /00000051/);
  assert.ok(reads.includes("/devices?limit=20&cursor=more"));
  await change(field(root, "quietStart"), "23:15");
  await change(field(root, "quietEnd"), "06:15");
  await change(field(root, "timezone"), "Asia/Singapore");
  await f.enable();
  assert.equal(log[0], "permission");
  assert.deepEqual(log.find(item => item[0] === "register"), ["register", path, { scope, updateViaCache: "none" }]);
  const sub = log.find(item => item[0] === "subscribe")[1];
  assert.equal(sub.userVisibleOnly, true);
  assert.equal(Buffer.from(sub.applicationServerKey).toString("base64url"), publicKey);
  assert.deepEqual(commands, [{
    kind: "device.subscribe", condition: null, target: {}, input: {
      consent_ref: config.consent.consent_ref,
      subscription: { ...f.subscription, permission: "granted", quiet: { start: "23:15", end: "06:15", timezone: "Asia/Singapore" } },
    },
  }]);
  assert.match(root.textContent, /00000052/);
  assert.doesNotMatch(root.textContent + db.stored() + JSON.stringify(localStorage) + JSON.stringify(sessionStorage), /never-persist|push\.example|Bearer|header\.|p256dh/);
  const current = [...root.querySelectorAll("li")].find(item => item.textContent.includes("00000052"));
  await click(button(current, "Disable"));
  await click(button(root, "Confirm disable"));
  assert.deepEqual(commands[1], { kind: "device.disable", target: { device_id: uuid(52) }, condition: "Z3", input: {} });
  assert.ok(log.includes("unsubscribe"));
  assert.equal(config.rows.find(item => item.device_id === uuid(50)).state, "active");
});

test("H06 invalid quiet times block, explicit opt-out sends null, denied browser permission does not submit", async t => {
  const { root, config, commands, log } = await fixture(t, { answer: "denied" });
  await change(field(root, "quietStart"), "11:15");
  await change(field(root, "quietEnd"), "11:15");
  await click(field(root, "consent"));
  assert.equal(button(root, "Enable on this device").disabled, true);
  await click(field(root, "quiet"));
  await click(button(root, "Enable on this device"));
  assert.equal(config.granted, "denied");
  assert.deepEqual(commands, []);
  assert.deepEqual(log, ["permission"]);
  assert.ok(root.querySelector('[role="alert"]'));
});

test("H06 an invalid subscription or an unverifiable write cannot leave an enabled local endpoint", async t => {
  const f = await fixture(t, { invalidSubscription: true });
  await f.enable();
  assert.equal(f.commands.length, 0);
  assert.equal(f.config.subscribed, false);
  f.config.invalidSubscription = false;
  f.config.unsure = true;
  await f.refreshView();
  if (field(f.root, "quiet").checked) await click(field(f.root, "quiet"));
  if (field(f.root, "consent").checked) await click(field(f.root, "consent"));
  await f.enable();
  assert.equal(f.commands.length, 1);
  assert.equal(f.commands[0].input.subscription.quiet, null);
  assert.equal(f.config.subscribed, false);
  await f.refreshView();
  assert.equal(f.commands.length, 1);
  assert.match(f.root.textContent, /check|verify/i);
});

test("H03 sensitive malformed rows, wrong revisions and unavailable pages cannot retain earlier values", async t => {
  const f = await fixture(t);
  assert.match(f.root.textContent, /00000050/);
  for (const item of [{ ...row(50), endpoint: "private.invalid" }, { ...row(50), revision: "D3" }, { ...row(50), state: "other" }]) {
    f.config.rows = [item];
    await f.refreshView();
    assert.doesNotMatch(f.root.textContent, /private\.invalid|00000050|Disable/);
    assert.ok(f.root.querySelector('[role="alert"]'));
  }
  f.config.failRead = true;
  await f.refreshView();
  assert.doesNotMatch(f.root.textContent, /00000050|Enable on this device/);
});

test("H07 stale permission result after logout cannot register or submit on another identity", async t => {
  const f = await fixture(t, { prompt: delayed() });
  await f.enable();
  assert.deepEqual(f.log, ["permission"]);
  await act(async () => { await signOut({ callbackUrl: "/" }); });
  f.config.prompt.resolve();
  await flush();
  assert.equal(f.config.subscribed, false);
  assert.equal(f.commands.length, 0);
  assert.ok(f.log.includes("shield"));
  assert.equal(f.log.some(item => item[0] === "register"), false);
});

test("LOGIN menu and settings independently fence local activity before a same-login exit", async t => {
  const f = await fixture(t);
  await click(f.root.querySelector(".ol-user-menu-trigger"));
  await click(f.root.querySelector(".ol-user-menu-signout"));
  assert.equal(f.log[0], "shield");
  assert.ok(f.log.some(item => item[0] === "auth" && item[1].callbackUrl === "/"));
  assert.ok(f.calls.some(item => item.path === "/api/v1/auth/logout" && item.headers.get("authorization") === "Bearer " + jwt(f.config.identity)));
  assert.equal(f.calls.some(item => item.path.includes("logout-all")), false);
  f.config.identity = claims(3);
  login(f.config.identity);
  await f.render();
  await click(button(f.root, "Sign out"));
  assert.equal(f.log.filter(item => item === "shield").length, 2);
  assert.equal(f.log.filter(item => item[0] === "auth").length, 2);
});

test("H07 X56 offline exit stops display, reconnect consumes A before B can opt in, missing proof stays fenced", async t => {
  const f = await fixture(t, { confirmed: "unconfirmed" });
  await f.enable();
  const worker = await f.worker();
  await worker.push();
  assert.equal(f.notifications.length, 1);
  property(navigator, "onLine", false);
  await act(async () => { await signOut({ callbackUrl: "/" }); });
  assert.equal(f.notifications[0].closed, true);
  assert.equal(f.config.subscribed, false);
  assert.equal(f.calls.some(item => item.path === consume), false);
  assert.doesNotMatch(f.db.stored(), /header\.|never-persist|Bearer|p256dh/);
  assert.ok(!f.db.stored().includes(locator));
  await worker.push({ ...data, locator: "b".repeat(43) });
  await worker.open(f.notifications[0]);
  assert.equal(f.notifications.length, 1);
  assert.deepEqual(f.opened, []);
  const original = f.config.identity;
  f.config.identity = claims(2);
  f.config.consent = { ...f.config.consent, login_ref: uuid(2), login_end: iso(f.config.identity.login_end) };
  f.config.rows = [row(88)];
  login(f.config.identity);
  property(navigator, "onLine", true);
  await f.refreshView();
  await act(async () => window.dispatchEvent(new Event("online")));
  await flush();
  const check = f.calls.find(item => item.path === consume);
  assert.ok(check);
  assert.deepEqual(check.body, { login_ref: original.login_ref });
  assert.equal(check.headers.has("authorization"), false);
  assert.equal(check.credentials, "same-origin");
  assert.equal(check.redirect, "error");
  assert.doesNotMatch(f.root.textContent, /Enable on this device/);
  assert.match(f.root.textContent, /00000088/);
  f.config.serverTime = iso(original.login_end);
  await act(async () => window.dispatchEvent(new Event("online")));
  await f.refreshView();
  assert.match(f.root.textContent, /Enable on this device/);
  assert.equal(f.commands.length, 1);
  assert.equal(f.calls.some(item => item.path === "/api/v1/auth/logout" && item.headers.get("authorization") === "Bearer " + jwt(f.config.identity)), false);
});

test("H08 worker accepts only neutral payloads inside its limited scope, and records a click without any business command", async t => {
  const response = await GET();
  assert.match(response.headers.get("content-type"), /^application\/javascript/);
  assert.match(response.headers.get("cache-control"), /no-store/);
  assert.equal(response.headers.get("service-worker-allowed"), scope);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal(response.headers.get("referrer-policy"), "no-referrer");
  const f = await fixture(t, { locale: "zh" });
  const worker = await f.worker();
  await worker.push();
  assert.equal(f.notifications.length, 0);
  await f.enable();
  for (const invalid of [null, {}, { ...data, url: "https://elsewhere.invalid" }, { ...data, title: "Private" },
    { ...data, locator: "short" }, { ...data, type: "approve" }]) await worker.push(invalid);
  assert.equal(f.notifications.length, 0);
  await worker.push();
  await worker.push();
  assert.equal(f.notifications.length, 1);
  const item = f.notifications[0];
  assert.equal(item.title, "工作台有更新");
  assert.ok(!item.actions && !item.body);
  assert.doesNotMatch(JSON.stringify(item), /https:|0000005|[a-f0-9]{8}-[a-f0-9]{4}|Synthetic/);
  assert.equal(f.calls.filter(call => call.path === observation).length, 0);
  history.replaceState({}, "", "/my/workbench");
  await act(async () => { await worker.open(item); await f.render(); });
  await flush();
  assert.deepEqual(f.opened, [origin + scope]);
  assert.equal(item.closed, true);
  assert.ok(f.log.includes("wake"));
  const observations = f.calls.filter(call => call.path === observation);
  assert.equal(observations.length, 1);
  assert.deepEqual(observations[0].body, { locator, event: "clicked" });
  assert.equal(observations[0].headers.get("x-collaboration-schema"), "2");
  assert.equal(observations[0].headers.get("authorization"), "Bearer " + jwt(f.config.identity));
  assert.deepEqual(f.commands.map(cmd => cmd.kind), ["device.subscribe"]);
});

test("H08 a late show completing after device disable is immediately closed", async t => {
  const f = await fixture(t, { showing: delayed() });
  await f.enable();
  const worker = await f.worker();
  const pushing = worker.push();
  await flush();
  await act(async () => { await signOut({ callbackUrl: "/" }); });
  f.config.showing.resolve();
  await pushing;
  assert.equal(f.notifications.filter(item => !item.closed).length, 0);
});

test("H07 an unconfirmed consume ignores a local clock jump and malformed or stale service acknowledgements", async t => {
  const f = await fixture(t, { confirmed: "unconfirmed" });
  const original = f.config.identity;
  property(navigator, "onLine", false);
  await act(async () => { await signOut({ callbackUrl: "/" }); });
  property(navigator, "onLine", true);
  f.config.identity = claims(3);
  f.config.consent = { ...f.config.consent, login_ref: uuid(3), login_end: iso(f.config.identity.login_end) };
  login(f.config.identity);
  const local = Date.now();
  const clock = t.mock.method(Date, "now", () => local + 2 * 86400 * 1000);
  for (const value of ["yesterday", iso(original.login_end - 1), "2099"]) {
    f.config.serverTime = value;
    await act(async () => { window.dispatchEvent(new Event("online")); });
    await f.refreshView();
    assert.ok(f.db.stored().includes(original.login_ref));
  }
  clock.mock.restore();
  f.config.serverTime = stamp(0);
  f.config.confirmed = "confirmed";
  await act(async () => { window.dispatchEvent(new Event("online")); });
  await f.refreshView();
  assert.ok(!f.db.stored().includes(original.login_ref));
  assert.equal(f.commands.length, 0);
});

test("H07 global guard cleans the previous login on account change without preserving any old notification data", async t => {
  const f = await fixture(t);
  await f.enable();
  const worker = await f.worker();
  await worker.push();
  const oldRef = f.config.identity.login_ref;
  f.config.identity = claims(2);
  login(f.config.identity);
  await f.render();
  assert.equal(f.notifications[0].closed, true);
  assert.equal(f.config.subscribed, false);
  assert.ok(f.calls.some(call => call.path === consume && call.body.login_ref === oldRef));
  assert.doesNotMatch(f.db.stored(), /never-persist|header\./);
  assert.ok(!f.db.stored().includes(locator));
  assert.equal(f.commands.length, 1);
});

test("H06 an unrelated registration must not be disabled and a mismatched new scope cannot receive a grant", async t => {
  const f = await fixture(t);
  f.registration.scope = origin + "/";
  await f.enable();
  assert.equal(f.commands.length, 0);
  await act(async () => { await signOut({ callbackUrl: "/" }); });
  assert.ok(!f.log.includes("unregister") && !f.log.includes("unsubscribe"));
});

test("H08 an unrelated worker message cannot generate a click or a business action", async t => {
  const f = await fixture(t);
  await f.enable();
  for (const source of ["https://external.example.test", origin]) {
    const event = new MessageEvent("message", { origin: source, data: { type: "openlinker:workbench", locator } });
    property(event, "source", { scriptURL: source + "/other-worker.js" });
    await act(async () => navigator.serviceWorker.dispatchEvent(event));
  }
  assert.equal(f.calls.filter(req => req.path === observation).length, 0);
  assert.equal(f.commands.length, 1);
  assert.ok(!f.log.includes("wake"));
});

test("H08 an expired locator still opens the inbox without recording a click or any new command", async t => {
  const f = await fixture(t);
  await f.enable();
  const worker = await f.worker();
  await worker.push();
  const local = Date.now();
  t.mock.method(Date, "now", () => local + 301000);
  await worker.open(f.notifications[0]);
  await flush();
  assert.deepEqual(f.opened, [origin + scope]);
  assert.equal(f.calls.some(call => call.path === observation), false);
  assert.equal(f.commands.length, 1);
  assert.ok(!f.db.stored().includes(locator));
});

test("H08 only an original notification may wake the current inbox once at its exact locator deadline", async t => {
  const f = await fixture(t);
  await f.enable();
  const worker = await f.worker();
  const local = Date.now();
  let time = local;
  t.mock.method(Date, "now", () => time);
  await worker.push();
  history.replaceState({}, "", "/my/workbench");
  time += 300000;
  await worker.open({ data: { ...data, locator: "c".repeat(43) }, close() {} });
  await worker.open({ data: { ...data, url: origin + "/admin" }, close() {} });
  await flush();
  assert.equal(f.opened.length, 0);
  await worker.open(f.notifications[0]);
  await worker.open(f.notifications[0]);
  await flush();
  assert.deepEqual(f.opened, [origin + scope]);
  assert.equal(f.log.filter(item => item === "wake").length, 1);
  assert.equal(f.calls.some(call => call.path === observation), false);
  assert.equal(f.commands.length, 1);
  assert.ok(!f.db.stored().includes(locator));
});

test("H07 loss of permission while only the worker is awake removes the local grant permanently", async t => {
  const f = await fixture(t);
  await f.enable();
  const worker = await f.worker();
  await worker.push();
  f.config.granted = "denied";
  await worker.push({ ...data, locator: "b".repeat(43) });
  assert.equal(f.notifications[0].closed, true);
  assert.ok(!f.db.stored().includes(locator));
  f.config.granted = "granted";
  await worker.push({ ...data, locator: "c".repeat(43) });
  assert.equal(f.notifications.length, 1);
  assert.equal(f.commands.length, 1);
  assert.equal(f.log.filter(item => item === "permission").length, 1);
});

for (const reason of ["permission", "worker", "browser", "server"]) {
  test("H07 loss of local authority from " + reason + " stops delivery until another explicit enrollment", async t => {
    const f = await fixture(t);
    await f.enable();
    const worker = await f.worker();
    await worker.push();
    assert.equal(f.notifications.length, 1);
    if (reason === "permission") {
      f.config.guardOnly = true;
      await f.render();
      f.config.granted = "denied";
      await act(async () => window.dispatchEvent(new Event("focus")));
      await flush();
      f.config.granted = "granted";
    } else if (reason === "worker") {
      await worker.change();
    } else {
      if (reason === "browser") f.config.subscribed = false;
      else f.config.rows = [row(50)];
      await f.refreshView();
    }
    assert.equal(f.notifications[0].closed, true);
    await worker.push({ ...data, locator: "d".repeat(43) });
    assert.equal(f.notifications.length, 1);
    assert.ok(!f.db.stored().includes(locator));
    assert.equal(f.commands.length, 1);
  });
}

test("LOGIN offline registration loss cannot sign the replacement login out when A finishes late", async t => {
  const f = await fixture(t, { delayedLogout: delayed() });
  const first = f.config.identity;
  let exiting;
  await act(async () => { exiting = signOut({ callbackUrl: "/" }, jwt(first)); });
  await flush();
  f.config.identity = claims(2);
  login(f.config.identity);
  await f.render();
  f.config.delayedLogout.resolve();
  await act(async () => { await exiting; });
  assert.equal(f.log.some(item => item[0] === "auth"), false);
  assert.equal(f.calls.filter(call => call.path === "/api/v1/auth/logout").length, 1);
  assert.equal(f.calls.find(call => call.path === "/api/v1/auth/logout").headers.get("authorization"), "Bearer " + jwt(first));
});

test("H07 late A enrollment cannot unsubscribe the replacement login's new subscription", async t => {
  const delayedSubscribe = delayed();
  const f = await fixture(t, { delayedSubscribe });
  await f.enable();
  assert.equal(f.commands.length, 1);
  f.config.identity = claims(2);
  f.config.consent = { ...f.config.consent, login_ref: uuid(2), login_end: iso(f.config.identity.login_end) };
  f.config.guardOnly = true;
  login(f.config.identity);
  await f.render();
  f.config.delayedSubscribe = undefined;
  f.config.guardOnly = false;
  await f.refreshView();
  await f.enable();
  assert.equal(f.config.subscribed, true);
  assert.equal(f.commands.length, 2);
  const unregistered = f.log.filter(item => item === "unregister").length;
  await act(async () => { delayedSubscribe.resolve(); });
  await flush();
  assert.equal(f.config.subscribed, true);
  assert.equal(f.log.filter(item => item === "unregister").length, unregistered);
});

test("H07 server refusal of a revoked login clears the local grant and blocks another enrollment", async t => {
  const f = await fixture(t);
  await f.enable();
  const worker = await f.worker();
  await worker.push();
  f.config.prepared = false;
  f.config.prepareError = 401;
  await act(async () => window.dispatchEvent(new Event("online")));
  await flush();
  assert.ok(f.root.querySelector("dialog[open]"));
  assert.ok(!f.db.stored().includes(locator));
  assert.equal(f.notifications[0].closed, true);
  assert.equal(f.config.subscribed, false);
  assert.doesNotMatch(f.root.textContent, /Enable on this device/);
});
