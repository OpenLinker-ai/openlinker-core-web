import { collection, database, deviceKey, workerScope } from "@/components/collaboration/next/devices/storage";

const script = String.raw`
"use strict";
const scope = ${JSON.stringify(workerScope)};
const home = new URL(scope, self.location.origin);
const valid = value => value && typeof value === "object" && !Array.isArray(value)
  && Object.keys(value).length === 2 && value.type === "workbench"
  && typeof value.locator === "string" && /^[A-Za-z0-9_-]{43}$/.test(value.locator);

function update(fn) {
  return new Promise((resolve, reject) => {
    const request = self.indexedDB.open(${JSON.stringify(database)}, 1);
    request.onblocked = request.onerror = () => reject();
    request.onupgradeneeded = () => request.result.createObjectStore(${JSON.stringify(collection)});
    request.onsuccess = () => {
      const db = request.result;
      try {
        const tx = db.transaction(${JSON.stringify(collection)}, "readwrite");
        const store = tx.objectStore(${JSON.stringify(collection)});
        const read = store.get(${JSON.stringify(deviceKey)});
        let result;
        tx.onabort = tx.onerror = () => { db.close(); reject(); };
        tx.oncomplete = () => { db.close(); resolve(result); };
        read.onsuccess = () => {
          const state = read.result;
          const permit = state?.permit;
          const now = Date.now();
          if (!fn && permit) {
            delete state.permit;
            store.put(state, ${JSON.stringify(deviceKey)});
            return;
          }
          if (!permit || permit.login_ref !== state.current?.login_ref || state.pending?.length !== 0
            || !Array.isArray(permit.seen) || !(permit.issued <= now && now < permit.until)
            || !(permit.until <= state.current.login_end * 1000) || permit.until - permit.issued > 86400000
            || self.registration.scope !== home.href || Notification.permission !== "granted") return;
          result = fn(permit, now);
          store.put(state, ${JSON.stringify(deviceKey)});
        };
      } catch {
        db.close();
        reject();
      }
    };
  });
}

async function forget() {
  if (self.registration.scope !== home.href) return;
  await Promise.allSettled([
    update(null),
    self.registration.getNotifications().then(items => items.forEach(item => item.close())),
  ]);
}

async function notify(event) {
  if (Notification.permission !== "granted") return forget();
  const payload = event.data?.json();
  if (!valid(payload)) return;
  const { locator } = payload;
  const grant = await update((permit, now) => {
    if (permit.seen.some(entry => entry.locator === locator)) return;
    permit.seen = permit.seen.filter(entry => now < entry.until);
    permit.seen.push({ locator, until: Math.min(now + 300000, permit.until) });
    permit.seen = permit.seen.slice(-64);
    return { device: permit.device_id, locale: permit.locale };
  });
  if (!grant) return;
  await self.registration.showNotification(grant.locale === "zh" ? "工作台有更新" : "Workbench update", {
    tag: "openlinker-workbench", data: { type: "workbench", locator }
  });
  const current = await update(permit => permit.device_id === grant.device).catch(() => false);
  if (!current) {
    const items = await self.registration.getNotifications();
    for (const item of items) if (item.data?.locator === locator) item.close();
  }
}

async function openWorkbench(payload) {
  if (Notification.permission !== "granted") return forget();
  if (!valid(payload)) return;
  const accepted = await update((permit, now) => {
    const item = permit.seen.find(entry => entry.locator === payload.locator);
    if (!item || item.clicked) return false;
    if (now >= item.until) permit.seen = permit.seen.filter(entry => entry !== item);
    else item.clicked = true;
    return true;
  });
  if (!accepted) return;
  const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  const existing = windows.find(client => client.url === home.href || client.url === home.href.slice(0, -1));
  const client = existing ? await existing.focus() : await self.clients.openWindow(home.href);
  if (client && (client.url === home.href || client.url === home.href.slice(0, -1))) {
    client.postMessage({ type: "openlinker:workbench" });
  }
}

self.addEventListener("push", event => event.waitUntil(notify(event).catch(() => {})));
self.addEventListener("pushsubscriptionchange", event => event.waitUntil(forget().catch(() => {})));
self.addEventListener("notificationclick", event => {
  event.notification.close();
  event.waitUntil(openWorkbench(event.notification.data).catch(() => {}));
});
`;

export function GET() {
  return new Response(script, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; frame-ancestors 'none'",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "Service-Worker-Allowed": workerScope,
      "X-Content-Type-Options": "nosniff",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
