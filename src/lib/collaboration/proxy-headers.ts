import { isPrivateRoute } from "@/lib/collaboration/private-route";

const blocked = new Set([
  "accept-encoding", "connection", "content-length", "host", "keep-alive", "proxy-authenticate",
  "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade", "cookie", "set-cookie",
]);
const privateHeaders = new Set([
  "accept", "accept-language", "access-control-request-headers", "access-control-request-method", "authorization",
  "content-encoding", "content-type", "content-range", "idempotency-key", "if-match", "if-none-match", "if-range",
  "last-event-id", "origin", "prefer", "range", "referer", "sec-fetch-site",
  "x-collaboration-schema", "x-collaboration-descriptor",
]);
const consumeHeaders = new Set(["accept", "content-type", "content-encoding", "origin", "referer", "sec-fetch-site"]);
const runtimeHeaders = new Set(["openlinker-runtime-attachment", "openlinker-invocation-context", "openlinker-invocation-proof"]);
const eventHeaders = new Set(["x-github-event", "x-github-delivery", "x-hub-signature-256"]);
const revoke = "/api/v1/auth/login-revocations/";
const consume = revoke + "consume";
const prefix = "__Secure-ol-revoke-";
const uuid = "[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}";
const loginBody = new RegExp('^\\s*\\{\\s*"login_ref"\\s*:\\s*"(' + uuid + ')"\\s*\\}\\s*$');
const cookieName = new RegExp("^" + prefix + uuid + "$");
const handle = /^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const oauthPath = /^\/api\/v1\/auth\/(google|github)(\/callback)?$/;

function refererOrigin(raw: string): string {
  try {
    const site = new URL(raw);
    if ((site.protocol === "https:" || site.protocol === "http:") && !site.username && !site.password) {
      return site.origin + "/";
    }
  } catch {
    return "";
  }
  return "";
}

function namedCookie(request: Request, name: string): string {
  const values = request.headers.get("cookie")?.split(";").map(part => part.trim()).filter(part => part.startsWith(name + "="));
  return values?.length === 1 ? values[0] : "";
}

function validRevocationCookie(cookie: string, response: Response, login: string | null): boolean {
  const [pair, ...attributes] = cookie.split(";").map(value => value.trim());
  const [name, value, ...extra] = pair.split("=");
  if (!cookieName.test(name) || value === undefined || extra.length || attributes.length !== 6) return false;
  const fields = new Map<string, string | undefined>();
  for (const attribute of attributes) {
    const [key, field, ...rest] = attribute.split("=");
    if (rest.length) return false;
    fields.set(key.toLowerCase(), field);
  }
  if (fields.size !== 6 || !fields.has("httponly") || fields.get("httponly") !== undefined
    || !fields.has("secure") || fields.get("secure") !== undefined
    || fields.get("samesite")?.toLowerCase() !== "strict" || fields.get("path") !== consume) return false;
  const age = fields.get("max-age") ?? "";
  const expires = fields.get("expires");
  if (login !== null) {
    return name === login && value === "" && age === "0" && expires === "Thu, 01 Jan 1970 00:00:01 GMT"
      && response.headers.get("x-revocation-state") === "confirmed";
  }
  const end = new Date(response.headers.get("x-login-end") ?? "");
  return handle.test(value) && /^[1-9]\d{0,4}$/.test(age) && Number(age) <= 86400
    && Number.isFinite(end.getTime()) && end.toUTCString() === expires;
}

export function privateProxyResponse(path: string, response: Response): Response {
  if (!isPrivateRoute(path)) return response;
  const headers = response.headers;
  headers.set("Cache-Control", "private, no-store");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("X-Content-Type-Options", "nosniff");
  for (const name of ["cdn-cache-control", "vercel-cdn-cache-control", "surrogate-control", "refresh"]) headers.delete(name);
  if (response.status >= 300 && response.status < 400 && !oauthPath.test(path)) headers.delete("location");
  return response;
}

export function proxyHeaders(request: Request, body: Uint8Array | undefined, allowOAuth = false) {
  const path = new URL(request.url).pathname;
  const sensitive = isPrivateRoute(path);
  const exactPost = request.method === "POST" && !request.url.includes("?");
  const consuming = exactPost && path === consume;
  const preparing = exactPost && path === revoke + "prepare";
  const oauth = allowOAuth && request.method === "GET" && oauthPath.test(path);
  const serviceHeaders = path.startsWith("/api/v1/agent-runtime/") ? runtimeHeaders
    : /^\/api\/v1\/connection-links\/[^/]+\/events$/.test(path) ? eventHeaders : null;
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (blocked.has(key)) return;
    if (consuming && !consumeHeaders.has(key)) return;
    if (sensitive && !privateHeaders.has(key) && !serviceHeaders?.has(key)) return;
    if (key === "referer" && (sensitive || path.startsWith("/api/v1/auth/"))) {
      const origin = refererOrigin(value);
      if (origin) headers.set(key, origin);
      return;
    }
    headers.set(key, value);
  });
  let login = "";
  const site = headers.get("sec-fetch-site");
  if (consuming && body && body.length <= 512 && !headers.has("content-encoding")
    && headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json"
    && refererOrigin(headers.get("origin") ?? "") && (!site || site === "same-origin")) {
    const ref = loginBody.exec(new TextDecoder().decode(body))?.[1];
    if (ref && ref !== "00000000-0000-0000-0000-000000000000") {
      login = prefix + ref;
      const cookie = namedCookie(request, login);
      if (handle.test(cookie.slice(login.length + 1))) headers.set("cookie", cookie);
    }
  } else if (oauth && path.endsWith("/callback")) {
    const cookie = namedCookie(request, "_gothic_session");
    if (cookie) headers.set("cookie", cookie);
  }

  function responseHeaders(response: Response) {
    const result = new Headers();
    response.headers.forEach((value, key) => {
      if (!blocked.has(key) && key !== "content-encoding") result.set(key, value);
    });
    if (oauth || (response.status === 204 && (consuming || preparing))) {
      const allowed = response.headers.getSetCookie().filter(cookie => oauth
        ? cookie.startsWith("_gothic_session=")
        : validRevocationCookie(cookie, response, consuming ? login : null));
      if (allowed.length === 1) result.set("set-cookie", allowed[0]);
    }
    if (!result.has("cache-control")) result.set("cache-control", "no-store");
    return result;
  }

  return { headers, responseHeaders };
}
