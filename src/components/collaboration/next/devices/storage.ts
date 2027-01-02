import { idPattern, type LoginStamp } from "./identity";

export const workerPath = "/my/workbench/notify-worker.js";
export const workerScope = "/my/workbench/";
export const database = "openlinker-workbench-notifications";
export const collection = "device";
export const deviceKey = "current";

type Permission = {
  login_ref: string;
  device_id: string;
  locale: "zh" | "en";
  until: number;
  issued: number;
  seen: { locator: string; until: number; clicked?: boolean; handled?: boolean }[];
};

type LocalState = {
  current?: LoginStamp;
  pending: LoginStamp[];
  permit?: Permission;
};

function stamp(value: LoginStamp) {
  return value && typeof value.login_ref === "string" && idPattern.test(value.login_ref)
    && Number.isSafeInteger(value.login_end) && value.login_end > 0;
}

export function deviceState<T>(change: (state: LocalState) => T): Promise<T> {
  return new Promise((resolve, reject) => {
    let done = false;
    let db: IDBDatabase | undefined;
    const fail = () => {
      done = true;
      db?.close();
      clearTimeout(timer);
      reject(new Error("device_store_unavailable"));
    };
    const timer = setTimeout(fail, 3000);
    try {
      const open = window.indexedDB.open(database, 1);
      open.onblocked = open.onerror = fail;
      open.onupgradeneeded = () => open.result.createObjectStore(collection);
      open.onsuccess = () => {
        db = open.result;
        if (done) return db.close();
        try {
          const tx = db.transaction(collection, "readwrite");
          const store = tx.objectStore(collection);
          const read = store.get(deviceKey);
          let result: T;
          tx.onabort = tx.onerror = fail;
          tx.oncomplete = () => {
            clearTimeout(timer);
            db?.close();
            resolve(result);
          };
          read.onsuccess = () => {
            try {
              const state: LocalState = read.result ?? { pending: [] };
              if (done || !Array.isArray(state.pending) || !state.pending.every(stamp) || (state.current && !stamp(state.current))) {
                tx.abort();
                return;
              }
              result = change(state);
              store.put(state, deviceKey);
            } catch {
              tx.abort();
            }
          };
        } catch {
          fail();
        }
      };
    } catch {
      fail();
    }
  });
}

export function ownsWorker(reg: ServiceWorkerRegistration | undefined): reg is ServiceWorkerRegistration {
  if (reg?.scope !== window.location.origin + workerScope) return false;
  const workers = [reg.active, reg.installing, reg.waiting].filter(Boolean);
  return workers.length > 0 && workers.every(worker => worker?.scriptURL === window.location.origin + workerPath);
}

export function pushWorkers() {
  try {
    return navigator.serviceWorker;
  } catch {
    return undefined;
  }
}

function permitted() {
  try {
    return window.Notification?.permission === "granted";
  } catch {
    return false;
  }
}

export async function closeLocalPush() {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const clean = async () => {
    const registration = await pushWorkers()?.getRegistration(workerScope);
    if (done || !ownsWorker(registration)) return;
    await Promise.allSettled([
      Promise.resolve().then(() => registration.getNotifications()).then(items => items.forEach(item => item.close())),
      Promise.resolve().then(() => registration.pushManager.getSubscription()).then(sub => !done && sub?.unsubscribe()),
    ]);
    if (!done && ownsWorker(registration)) await registration.unregister();
  };
  try {
    await Promise.race([clean(), new Promise<void>(resolve => { timer = setTimeout(resolve, 2000); })]);
  } catch {
  } finally {
    done = true;
    clearTimeout(timer);
  }
}

function remember(state: LocalState, login: LoginStamp) {
  if (!state.pending.some(item => item.login_ref === login.login_ref)) {
    state.pending.push({ login_ref: login.login_ref, login_end: login.login_end });
  }
}

export async function changeLogin(next: LoginStamp | null) {
  const result = await deviceState(state => {
    const blocked = next && state.pending.some(item => item.login_ref === next.login_ref);
    if (blocked) return { blocked: true, stop: false, pending: state.pending };
    const stop = Boolean(state.current && state.current.login_ref !== next?.login_ref);
    if (state.current && stop) remember(state, state.current);
    const permit = state.permit;
    const now = Date.now();
    const expired = Boolean(permit && (permit.login_ref !== next?.login_ref || permit.until <= now
      || permit.issued > now || !permitted()));
    if (stop || expired) delete state.permit;
    else if (permit) permit.seen = permit.seen.filter(entry => entry.until > now);
    if (next) state.current = { login_ref: next.login_ref, login_end: next.login_end };
    else delete state.current;
    return { blocked: false, stop: stop || expired, pending: state.pending };
  });
  if (result.stop) await closeLocalPush();
  return result;
}

export async function retireLogin(login: LoginStamp) {
  const current = await deviceState(state => {
    remember(state, login);
    if (state.current && state.current.login_ref !== login.login_ref) return false;
    delete state.permit;
    delete state.current;
    return true;
  }).catch(() => true);
  if (current) await closeLocalPush();
}

export function confirmRetired(login: LoginStamp) {
  return deviceState(state => {
    state.pending = state.pending.filter(item => item.login_ref !== login.login_ref);
  });
}

export async function disableLocalDevice(login: LoginStamp, device: string) {
  const current = await deviceState(state => {
    if (state.current?.login_ref !== login.login_ref || state.permit?.device_id !== device) return false;
    delete state.permit;
    return true;
  }).catch(() => true);
  if (current) await closeLocalPush();
}

export async function verifyLocalDevice(login: LoginStamp, allowed: (deviceId: string) => boolean | undefined) {
  const verified = await deviceState(state => {
    const { permit } = state;
    if (!permit || permit.login_ref !== login.login_ref || state.current?.login_ref !== login.login_ref) return;
    const active = allowed(permit.device_id);
    if (active === false || permit.until <= Date.now() || permit.issued > Date.now() || state.pending.length
      || !permitted()) {
      delete state.permit;
      return false;
    }
    return permit.device_id;
  }).catch(() => undefined);
  if (verified === false) await closeLocalPush();
  if (!verified) return false;
  try {
    const registration = await pushWorkers()?.getRegistration(workerScope);
    if (ownsWorker(registration) && registration.active?.state === "activated") {
      const subscription = await registration.pushManager.getSubscription();
      if (subscription && (subscription.expirationTime === null || subscription.expirationTime > Date.now())) return true;
    }
  } catch {
    return false;
  }
  await disableLocalDevice(login, verified);
  return false;
}

export async function discardEnrollment(login: LoginStamp) {
  const unused = await deviceState(state => !state.permit && state.current?.login_ref === login.login_ref).catch(() => false);
  if (unused) await closeLocalPush();
}

export function grantLocalDevice(permit: Omit<Permission, "issued" | "seen">) {
  return deviceState(state => {
    const issued = Date.now();
    if (state.current?.login_ref !== permit.login_ref || state.pending.length ||
      permit.until <= issued || permit.until > state.current.login_end * 1000 || permit.until - issued > 86400000) return false;
    state.permit = { ...permit, issued, seen: [] };
    return true;
  });
}

export function takeClicks(login: LoginStamp) {
  return deviceState(state => {
    const { permit, current, pending } = state;
    if (!permit || pending.length || permit.login_ref !== login.login_ref || current?.login_ref !== login.login_ref
      || Date.now() >= permit.until || Date.now() < permit.issued) return [];
    const clicks = permit.seen.filter(item => item.clicked && !item.handled && Date.now() < item.until
      && /^[A-Za-z0-9_-]{43}$/.test(item.locator));
    for (const item of clicks) item.handled = true;
    return clicks.map(item => item.locator);
  });
}
