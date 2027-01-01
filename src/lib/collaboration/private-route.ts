import { privacyPathname } from "./route-path.mjs";

export const proxySearchHeader = "x-openlinker-proxy-search";

export function navigationOrigin(fallback: string): string {
  const site = new URL(process.env.AUTH_URL || process.env.NEXTAUTH_URL || fallback);
  if (!["https:", "http:"].includes(site.protocol) || site.username || site.password) {
    throw new Error("Invalid navigation origin");
  }
  return site.origin;
}

export function privateApiSearch(source: URL, request: Request): string {
  const original = request.headers.get(proxySearchHeader);
  if (!original?.startsWith("?") || original.includes("#") || !isPrivateRoute(source.pathname)) return source.search;
  const incoming = new URLSearchParams(original);
  const routed = new URLSearchParams(source.search);
  incoming.sort();
  routed.sort();
  return incoming.toString() === routed.toString() ? original : source.search;
}

const privateRoots = [
  "/api/v1/collaboration", "/api/v1/interactions", "/my/collaboration", "/my/collaboration-access",
  "/api/v1/connection-links", "/api/v1/auth/login-revocations", "/api/v1/auth/logout", "/api/v1/auth/logout-all",
  "/api/v1/auth/google", "/api/v1/auth/github",
  "/my/agent-requests", "/my/workbench", "/my/delegations", "/invite", "/collaboration/join", "/hub/shared",
  "/login", "/register", "/forgot-password", "/auth", "/api/auth",
];

export function isPrivateRoute(pathname: string) {
  const path = privacyPathname(pathname);
  return privateRoots.some(root => path === root || path.startsWith(root + "/"))
    || /^\/api\/v1\/runtime\/(?:delegation-options|delegation-previews|delegation-authorizations|authorized-runs)(?:\/|$)/.test(path)
    || /^\/api\/v1\/agent-runtime\/runs\/[^/]+\/(?:delegation-batches|session-start|readonly-inputs)(?:\/|$)/.test(path)
    || /^\/api\/v1\/(?:agent-runtime\/)?runs\/[^/]+\/interactions(?:\/|$)/.test(path)
    || /^\/api\/v1\/creator\/agents\/[^/]+\/(?:collaborators|interaction-policy)(?:\/|$)/.test(path)
    || /^\/api\/v1\/attachments\/.+/.test(path)
    || /^\/hub\/agents\/[^/]+\/collaborators(?:\/|$)/.test(path);
}
