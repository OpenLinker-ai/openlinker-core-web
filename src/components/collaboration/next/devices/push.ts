import { z } from "zod";

import type { NextClient, NextPanelProps } from "../client";
import { currentLogin, idPattern, utcTime } from "./identity";
import { canEnroll } from "./login-client";
import { disableLocalDevice, discardEnrollment, grantLocalDevice, ownsWorker, pushWorkers, workerPath, workerScope } from "./storage";

const id = z.string().regex(idPattern);
const timestamp = z.string().refine(value => Number.isFinite(utcTime(value)));
const revision = z.string().regex(/^Z[1-9]\d{0,18}$/);
const receipt = z.strictObject({ device_id: id, revision });
const row = receipt.extend({
  current: z.boolean(), short_id: z.string().regex(/^[a-f0-9]{8}$/),
  state: z.enum(["active", "disabled", "expired", "rotated"]), expires_at: timestamp,
}).refine(item => item.short_id === item.device_id.slice(0, 8));
const page = z.strictObject({
  items: z.array(row).max(20), next: z.string().min(1).max(4096).regex(/^[^\s#\\]+$/).nullable(),
});
const proof = z.strictObject({
  login_ref: id, site: z.string(), login_end: timestamp, server_time: timestamp, expires_at: timestamp,
  consent_ref: z.string().max(128).refine(value => {
    const parts = value.split(".");
    const [issued, ref, signature] = parts;
    return parts.length === 3 && /^\d{16}$/.test(issued) && idPattern.test(ref)
      && /^[a-zA-Z0-9_-]{43}$/.test(signature);
  }),
  credential_generation: z.int().positive(), vapid_public_key: z.string(),
});
const subscription = z.strictObject({
  endpoint: z.string().max(4096).refine(value => {
    if (!URL.canParse(value) || /[#\s\\]/.test(value)) return false;
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password && url.pathname !== "/";
  }),
  expirationTime: z.int().positive().nullable(),
  keys: z.strictObject({ p256dh: z.string(), auth: z.string() }),
});

export type Device = z.infer<typeof row>;
export type DevicePage = z.infer<typeof page>;
export type Quiet = { start: string; end: string; timezone: string };
export type Consent = NonNullable<Awaited<ReturnType<typeof checkConsent>>>;

function bytes(value: string, length: number) {
  if (!/^[A-Za-z0-9_-]+$/.test(value) || value.length !== Math.ceil(length * 4 / 3)) throw Error("invalid_key");
  const decoded = atob(value.replace(/-/g, "+").replace(/_/g, "/"));
  if (decoded.length !== length || (length === 65 && decoded.charCodeAt(0) !== 4)
    || btoa(decoded).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "") !== value) throw Error("invalid_key");
  return Uint8Array.from(decoded, character => character.charCodeAt(0));
}

export function validQuiet({ start, end, timezone }: Quiet) {
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  if (!time.test(start) || !time.test(end) || start === end || !/^[a-zA-Z][a-zA-Z_0-9+/-]{0,63}$/.test(timezone)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function supportsNotifications() {
  return typeof window !== "undefined" && window.isSecureContext && navigator.onLine !== false
    && typeof pushWorkers()?.register === "function" && typeof window.PushManager !== "undefined"
    && typeof window.Notification?.requestPermission === "function" && window.Notification.permission !== "denied";
}

export async function readDevices(client: NextClient, signal: AbortSignal, previous?: DevicePage) {
  const query = previous?.next ? "&cursor=" + encodeURIComponent(previous.next) : "";
  const current = page.parse(await client.read("/devices?limit=20" + query, signal));
  signal.throwIfAborted();
  const items = [...(previous?.items ?? []), ...current.items];
  if (new Set(items.map(item => item.device_id)).size !== items.length || (current.next && current.next === previous?.next)) {
    throw Error("invalid_devices");
  }
  return { items, next: current.next };
}

export async function checkConsent(client: NextClient, jwt: string, signal: AbortSignal) {
  const login = currentLogin(jwt);
  if (!login || !canEnroll(jwt) || !supportsNotifications() || !client.can("device.subscribe")
    || client.features.push?.mode !== "on") return;
  const started = performance.now();
  const [response, data] = await Promise.all([
    fetch(workerPath, {
      method: "HEAD", mode: "same-origin", credentials: "omit", redirect: "error", cache: "no-store",
      referrerPolicy: "no-referrer", signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    }),
    client.read("/devices/consent", signal),
  ]);
  if (signal.aborted || response.status !== 200 || response.redirected
    || response.headers.get("service-worker-allowed") !== workerScope
    || !/^application\/javascript(?:;|$)/i.test(response.headers.get("content-type") ?? "")
    || !/\bno-store\b/i.test(response.headers.get("cache-control") ?? "")) return;
  const value = proof.parse(data);
  const deadline = utcTime(value.expires_at);
  const duration = deadline - utcTime(value.server_time);
  if (value.site !== login.login_site || value.login_ref !== login.login_ref || duration <= 0 || duration > 300000
    || Math.floor(utcTime(value.login_end) / 1000) !== login.login_end || deadline > utcTime(value.login_end)
    || started + duration <= performance.now() || deadline <= Date.now()) return;
  return {
    key: bytes(value.vapid_public_key, 65), ref: value.consent_ref, generation: value.credential_generation,
    deadline, expires: started + duration,
  };
}

async function activated(registration: ServiceWorkerRegistration, signal: AbortSignal) {
  if (!ownsWorker(registration)) throw Error("invalid_scope");
  if (registration.active?.state === "activated" && !registration.installing && !registration.waiting) return;
  const worker = registration.installing ?? registration.waiting ?? registration.active;
  if (!worker) throw Error("worker_unavailable");
  const stop = AbortSignal.any([signal, AbortSignal.timeout(12000)]);
  await new Promise<void>((resolve, reject) => {
    const check = () => {
      if (!stop.aborted && worker.state !== "redundant" && worker.state !== "activated") return;
      stop.removeEventListener("abort", check);
      worker.removeEventListener("statechange", check);
      if (!stop.aborted && worker.state === "activated" && registration.active === worker && ownsWorker(registration)) resolve();
      else reject(Error("worker_unavailable"));
    };
    worker.addEventListener("statechange", check);
    stop.addEventListener("abort", check);
    check();
  });
}

export async function enroll(
  { client, run, locale }: NextPanelProps, jwt: string, consent: Consent, quiet: Quiet | null, signal: AbortSignal,
) {
  let submitted = false;
  let registered = false;
  const verify = () => {
    const login = currentLogin(jwt);
    if (!login || !canEnroll(jwt) || signal.aborted || client.signal.aborted || !client.can("device.subscribe")
      || !supportsNotifications() || performance.now() >= consent.expires || Date.now() >= consent.deadline) {
      throw Error("inactive_consent");
    }
    return login;
  };
  const login = currentLogin(jwt);
  if (!login) return "failed";
  try {
    verify();
    if (quiet && !validQuiet(quiet)) return "failed";
    if (Notification.permission !== "granted" && await Notification.requestPermission() !== "granted") return "denied";
    verify();
    const prior = await navigator.serviceWorker.getRegistration(workerScope);
    if (prior?.scope === location.origin + workerScope && !ownsWorker(prior)) return "failed";
    verify();
    const registration = await navigator.serviceWorker.register(workerPath, { scope: workerScope, updateViaCache: "none" });
    registered = ownsWorker(registration);
    await activated(registration, signal);
    verify();
    const existing = await registration.pushManager.getSubscription();
    if (existing && !await existing.unsubscribe()) throw Error("stale_subscription");
    verify();
    const sub = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: consent.key });
    verify();
    const value = subscription.parse(sub.toJSON());
    if (value.endpoint !== sub.endpoint || (value.expirationTime !== null && value.expirationTime <= Date.now())
      || Notification.permission !== "granted") throw Error("invalid_subscription");
    bytes(value.keys.p256dh, 65);
    bytes(value.keys.auth, 16);
    submitted = true;
    const saved = receipt.parse(await run({
      kind: "device.subscribe", target: {}, condition: null,
      input: { consent_ref: consent.ref, subscription: { ...value, permission: "granted", quiet } },
    }));
    const list = await readDevices(client, signal);
    const item = list.items.find(entry => entry.device_id === saved.device_id && entry.revision === saved.revision);
    if (!item?.current || item.state !== "active" || !canEnroll(jwt) || client.signal.aborted || !currentLogin(jwt)
      || Notification.permission !== "granted" || !ownsWorker(registration)) throw Error("unverified_device");
    const until = Math.min(login.login_end * 1000, utcTime(item.expires_at), Date.now() + 86400000);
    if (!await grantLocalDevice({ login_ref: login.login_ref, device_id: item.device_id, locale, until })) {
      throw Error("unverified_device");
    }
    return "enabled";
  } catch {
    if (registered) await discardEnrollment(login);
    return submitted ? "unverified" : "failed";
  }
}

export async function disable({ client, run }: NextPanelProps, jwt: string, item: Device) {
  const login = currentLogin(jwt);
  if (!client.can("device.disable") || !["active", "rotated"].includes(item.state)) return "unverified";
  if (login && item.current) await disableLocalDevice(login, item.device_id);
  if (client.signal.aborted || !client.can("device.disable")) return "unverified";
  const result = await run({
    kind: "device.disable", condition: item.revision, target: { device_id: item.device_id }, input: {},
  });
  return z.strictObject({ disabled: z.literal(true) }).safeParse(result).success ? "disabled" : "unverified";
}
