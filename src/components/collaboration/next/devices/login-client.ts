import { currentLogin, loginInfo, utcTime, type Login, type LoginStamp } from "./identity";
import {
  changeLogin, confirmRetired, deviceState, pushWorkers, retireLogin, takeClicks, verifyLocalDevice, workerPath,
} from "./storage";

const authBase = "/api/v1/auth/";
class RevokedLogin extends Error {}
const listeners = new Set<() => void>();
type LoginContext = {
  jwt: string;
  login: Login | null;
  controller: AbortController;
  ready: boolean;
  ending?: Promise<void>;
  blocked: boolean;
  observed: boolean;
};

let current: LoginContext | null = null;

export function subscribeLogin(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function announce() {
  for (const listener of listeners) listener();
}

export function canEnroll(jwt?: string) {
  return Boolean(current && current.jwt === jwt && current.ready && !current.ending && !current.blocked);
}

export function locallyClosed() {
  return Boolean(current?.blocked);
}

export function holdLogin(jwt?: string) {
  const captured = current;
  if (jwt && captured && captured.jwt !== jwt) return;
  return () => captured === current || (!captured && current?.jwt === jwt);
}

async function post(path: string, body: Record<string, string>, jwt?: string, signal?: AbortSignal) {
  const response = await fetch(path, {
    method: "POST", cache: "no-store", credentials: path.startsWith(authBase + "login-revocations/") ? "same-origin" : "omit",
    redirect: "error", referrerPolicy: "strict-origin", mode: "same-origin",
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(4500)]) : AbortSignal.timeout(4500),
    headers: {
      "Content-Type": "application/json",
      ...(jwt ? { Authorization: "Bearer " + jwt } : {}),
      ...(!path.startsWith(authBase) ? { "X-Collaboration-Schema": "2" } : {}),
    },
    body: JSON.stringify(body),
  });
  if (response.status === 401 && path === authBase + "login-revocations/prepare") throw new RevokedLogin();
  if (response.status !== 204 || response.redirected) throw new Error("login_unconfirmed");
  return response.headers;
}

async function settlePending(items: LoginStamp[], signal?: AbortSignal) {
  for (const item of items) {
    if (signal?.aborted || navigator.onLine === false) return;
    try {
      const headers = await post(authBase + "login-revocations/consume", { login_ref: item.login_ref }, undefined, signal);
      const state = headers.get("X-Revocation-State");
      const serverTime = utcTime(headers.get("X-Server-Time"));
      if (state === "confirmed" || (state === "unconfirmed" && serverTime >= item.login_end * 1000)) {
        await confirmRetired(item);
      }
    } catch {}
  }
}

async function wake(session: LoginContext, opened = false) {
  const { login, jwt, controller } = session;
  if (!login || session !== current || !session.ready || controller.signal.aborted || !currentLogin(jwt)
    || !/^\/my\/workbench\/?$/.test(window.location.pathname)) return;
  const clicks = await takeClicks(login).catch(() => []);
  if (controller.signal.aborted || session !== current || !session.ready || (!clicks.length && !opened)) return;
  window.dispatchEvent(new Event("openlinker:workbench-refresh"));
  for (const locator of clicks) {
    if (controller.signal.aborted || session !== current) return;
    await post("/api/v1/collaboration/device-observations", { locator, event: "clicked" }, jwt, controller.signal).catch(() => {});
  }
}

function block(session: LoginContext) {
  session.ready = false;
  session.blocked = true;
  announce();
}

async function refresh(session: LoginContext) {
  const { login, jwt, controller } = session;
  const { signal } = controller;
  if (signal.aborted || current !== session) return;
  try {
    const local = session.observed
      ? await deviceState(state => ({
        pending: state.pending,
        blocked: Boolean(login && (state.current?.login_ref !== login.login_ref
          || state.pending.some(item => item.login_ref === login.login_ref))),
      }))
      : await changeLogin(login);
    if (signal.aborted) return;
    session.observed = true;
    if (local.blocked) block(session);
    await settlePending(local.pending, signal);
    if (signal.aborted || !login || local.blocked || navigator.onLine === false || !window.isSecureContext
      || navigator.cookieEnabled === false || !currentLogin(jwt)) return;
    const prepared = await post(authBase + "login-revocations/prepare", {}, jwt, signal);
    if (signal.aborted) return;
    if (utcTime(prepared.get("X-Login-End")) !== login.login_end * 1000) throw Error("invalid_end");
    const ready = await deviceState(state => !state.pending.length && state.current?.login_ref === login.login_ref);
    if (signal.aborted || current !== session) return;
    session.ready = ready;
    announce();
    await wake(session);
  } catch (error) {
    if (!signal.aborted) {
      if (login && error instanceof RevokedLogin) {
        block(session);
        await retireLogin(login);
        return;
      }
      session.ready = false;
      announce();
    }
  }
}

async function retire(session: LoginContext) {
  session.controller.abort();
  session.ready = false;
  announce();
  const info = loginInfo(session.jwt);
  if (!info || info.login_site !== window.location.origin) return;
  await retireLogin(info);
  if (navigator.onLine === false) return;
  try {
    await post(authBase + "logout", {}, session.jwt);
    await confirmRetired(info);
  } catch {
    await settlePending([info]);
  }
}

export function closeCurrentLogin() {
  const session = current;
  if (!session) return;
  session.ending ??= retire(session);
  return session.ending;
}

export function quarantine() {
  if (current) block(current);
}

export function connectLogin(jwt: string, resume: (ref: string) => Promise<void>, invalid = false) {
  const session: LoginContext = {
    login: invalid ? null : currentLogin(jwt), controller: new AbortController(), jwt,
    ready: false, blocked: false, observed: false,
  };
  current = session;
  announce();
  let refreshing: Promise<void> | undefined;
  const sync = () => {
    if (current !== session || refreshing) return;
    const work = async () => {
      if (session.ending) {
        await session.ending;
        const pending = await deviceState(state => state.pending).catch(() => []);
        await settlePending(pending);
      } else {
        await refresh(session);
      }
      if (session.blocked && current === session && navigator.onLine !== false && session.login) {
        await resume(session.login.login_ref);
      }
    };
    refreshing = work().catch(() => {}).finally(() => { refreshing = undefined; });
  };
  const message = (event: MessageEvent) => {
    const source = event.source as ServiceWorker | null;
    if (event.origin === window.location.origin && source?.scriptURL === window.location.origin + workerPath
      && event.data?.type === "openlinker:workbench" && Object.keys(event.data).length === 1) void wake(session, true);
  };
  const offline = () => {
    session.ready = false;
    announce();
  };
  const exit = () => { void closeCurrentLogin(); };
  const checkPermission = () => {
    if (session === current && session.login && !session.controller.signal.aborted && !document.hidden) {
      void verifyLocalDevice(session.login, () => true);
    }
  };
  const remoteExit = () => {
    if (current !== session || !session.login) return;
    session.observed = true;
    session.ready = false;
    announce();
    const ref = session.login.login_ref;
    void deviceState(state => state.pending.some(item => item.login_ref === ref)).then(pending => {
      if (pending && current === session) block(session);
    }).catch(() => {});
  };
  window.addEventListener("online", sync);
  window.addEventListener("offline", offline);
  window.addEventListener("openlinker:logout", exit);
  window.addEventListener("openlinker:session-ended", remoteExit);
  window.addEventListener("focus", checkPermission);
  document.addEventListener("visibilitychange", checkPermission);
  const workers = pushWorkers();
  workers?.addEventListener("message", message);
  let permission: PermissionStatus | undefined;
  if (session.login && workers) {
    try {
      navigator.permissions?.query({ name: "notifications" }).then(status => {
        if (session !== current || session.controller.signal.aborted) return;
        permission = status;
        permission.addEventListener("change", checkPermission);
      }).catch(() => {});
    } catch {}
  }
  sync();
  return () => {
    window.removeEventListener("online", sync);
    window.removeEventListener("offline", offline);
    window.removeEventListener("openlinker:logout", exit);
    window.removeEventListener("openlinker:session-ended", remoteExit);
    window.removeEventListener("focus", checkPermission);
    document.removeEventListener("visibilitychange", checkPermission);
    workers?.removeEventListener("message", message);
    permission?.removeEventListener("change", checkPermission);
    session.controller.abort();
    if (current === session) current = null;
  };
}
