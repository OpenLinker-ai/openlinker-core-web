/**
 * Next.js 16 proxy（原 middleware）。
 *
 * 鉴权拦截：
 *   - 未登录访问 protected 路由组（/my /usage /runs /publish /hub /settings /playground /inbox /run /admin）
 *     → 跳 /login?callbackUrl=<原 path>，登录成功后由登录页 router.replace(callbackUrl || "/")
 *   - 已登录访问 /login → 返回安全的 callbackUrl
 *
 * Next.js 16 强制 proxy 跑在 nodejs runtime，所以 NextAuth `auth()` 可以直接用。
 * 不需要 edge-safe 拆分。
 */

import { safeAuthCallback } from "@/components/auth/callback-url";
import { auth } from "@/lib/auth";
import { isPrivateRoute, navigationOrigin, proxySearchHeader } from "@/lib/collaboration/private-route";
import { privacyPathname } from "@/lib/collaboration/route-path.mjs";
import { mcpPageMethodResponse } from "@/lib/resource-sharing.mjs";
import { shouldNoIndex } from "@/lib/public-discovery.mjs";
import { NextResponse, type NextRequest } from "next/server";

const PROTECTED_PREFIXES = [
  "/my",
  "/usage",
  "/runs",
  "/publish",
  "/hub",
  "/settings",
  "/playground",
  "/inbox",
  "/run",
  "/admin",
];

const AUTH_PAGES = ["/login"];

export async function proxy(req: NextRequest) {
  const response = await routeRequest(req);
  const { pathname } = req.nextUrl;
  if (shouldNoIndex(pathname, PROTECTED_PREFIXES)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  if (isPrivateRoute(pathname)) {
    response.headers.set("Referrer-Policy", "no-referrer");
    response.headers.set("Cache-Control", "private, no-store");
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

async function routeRequest(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (pathname.startsWith("/api/v1/")) {
    const headers = new Headers(req.headers);
    headers.delete(proxySearchHeader);
    const search = new URL(req.url).search;
    if (search && isPrivateRoute(pathname)) headers.set(proxySearchHeader, search);
    return NextResponse.next({ request: { headers } });
  }
  if (pathname === "/my/workbench/notify-worker.js" && !req.nextUrl.search && (req.method === "GET" || req.method === "HEAD")) {
    return NextResponse.next();
  }
  const methodResponse = mcpPageMethodResponse(pathname, req.method);
  if (methodResponse) return methodResponse;
  if (
    pathname.startsWith("/api/auth/") || pathname === "/api/auth" ||
    pathname.startsWith("/_next/") || pathname === "/favicon.ico"
  ) {
    return NextResponse.next();
  }
  if (pathname === "/hub") {
    return NextResponse.redirect(hubCompatibilityUrl(req));
  }

  const accessPath = privacyPathname(pathname);
  const isProtected = PROTECTED_PREFIXES.some((p) => accessPath.startsWith(p));
  const isAuthPage = AUTH_PAGES.includes(pathname);
  if (!isProtected && !isAuthPage) {
    return NextResponse.next();
  }
  const session = await auth();
  const signedIn = Boolean(session?.jwt && !session.authError);

  if (isProtected && !signedIn) {
    const url = new URL("/login", navigationOrigin(req.nextUrl.origin));
    url.searchParams.set("callbackUrl", safeAuthCallback(`${pathname}${req.nextUrl.search}`));
    if (accessPath === "/my/workbench/connection-callback") url.hash = "_";
    return NextResponse.redirect(isPrivateRoute(pathname) && !url.hash ? url.href + "#" : url);
  }

  // A Core 401 may require signing in again even before the session expires.
  if (isAuthPage && signedIn && req.nextUrl.searchParams.get("reauth") !== "1") {
    const callback = safeAuthCallback(req.nextUrl.searchParams.get("callbackUrl") || req.nextUrl.searchParams.get("from"));
    return NextResponse.redirect(new URL(callback, navigationOrigin(req.nextUrl.origin)));
  }

  return NextResponse.next();
}

export const config = {
  // Include assets and NextAuth responses in the runtime indexing policy.
  // The Run attachment upload is excluded: proxy buffers request bodies only
  // up to 10MB, and uploads may be up to Core's 30 MB limit. That path needs
  // no redirect, and attachment downloads (GET, no body) still match.
  matcher: ["/((?!api/v1/attachments$).*)"],
};

function hubCompatibilityUrl(req: NextRequest) {
  const tab = req.nextUrl.searchParams.get("tab");
  const path =
    tab === "access"
      ? "/hub/tokens"
      : tab === "registry"
        ? "/hub/bridge"
        : tab === "skills"
          ? "/hub/skills"
          : "/hub/agents";
  return new URL(path, navigationOrigin(req.nextUrl.origin));
}
