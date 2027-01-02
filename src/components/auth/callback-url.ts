import { privacyPathname } from "../../lib/collaboration/route-path.mjs";

/**
 * 登录/注册/找回密码共用的站内回跳地址校验。
 *
 * 这个值会交给浏览器导航或 next/navigation。它们会用
 * `new URL(href, location.href)` 解析它，解析出的 origin 必须与当前站点相同，
 * 因此任何能被浏览器解析成跨源地址的字符串都构成登录后开放重定向。
 *
 * 浏览器 URL 解析有两条容易被忽略的归一化规则：
 *   1. 反斜杠等价于斜杠 —— "/\host" 与 "//host" 一样解析为 "https://host"
 *   2. 解析前会先丢弃 TAB/LF/CR —— "/<TAB>/host" 同样解析为 "https://host"
 * 所以只判断 "//" 前缀是不够的，必须先按同样的规则归一化，再要求第二个字符不是分隔符。
 */
export function safeAuthCallback(raw: string | null | undefined): string {
  const value = raw?.trim();
  if (!value) {
    return "/";
  }
  // 与浏览器解析 URL 前的行为对齐：TAB/LF/CR 会被直接丢弃
  const normalized = value.replace(/[\t\n\r]/g, "");
  // 必须是站内绝对路径，且第二个字符不能是 "/" 或 "\"（两者都会被解析成跨源 authority）
  if (!normalized.startsWith("/") || /^\/[\\/]/.test(normalized)) {
    return "/";
  }
  // Do not return to authentication pages or endpoints (including normalized aliases).
  try {
    const url = new URL(normalized, "https://openlinker.invalid");
    const path = privacyPathname(decodeURIComponent(url.pathname)).replace(/\/+$/, "");
    if (url.origin !== "https://openlinker.invalid" || isAuthPath(path)) return "/";
    if (path === "/invite" || path === "/collaboration/join") return path;
    if (path === "/api/v1" || path.startsWith("/api/v1/")) return "/";
    const section = path.match(/^\/my\/(?:workbench|delegations|agent-requests|collaboration|collaboration-access)(?=\/|$)/);
    if (section) return section[0];
    if (path === "/hub/shared") return path;
    if (/^\/hub\/agents\/[^/]+\/collaborators$/.test(path)) return "/hub/agents";
  } catch {
    return "/";
  }
  return normalized;
}

function isAuthPath(pathname: string): boolean {
  return /^\/(?:login|register|forgot-password|auth|api\/auth)(?:\/|$)/.test(pathname);
}

export function authReturnPath(pathname: string, search = "", hash = ""): string {
  const params = new URLSearchParams(search);
  if (isAuthPath(pathname)) {
    return safeAuthCallback(params.get("callbackUrl") || params.get("from"));
  }
  const query = params.toString();
  return safeAuthCallback(`${pathname}${query ? `?${query}` : ""}${hash}`);
}

export function authHref(path: string, callbackUrl: string, { reauth = false }: { reauth?: boolean } = {}): string {
  const safeCallback = safeAuthCallback(callbackUrl);
  const params = new URLSearchParams();
  if (safeCallback !== "/") params.set("callbackUrl", safeCallback);
  // This belongs to the authentication flow, never to the destination URL.
  if (reauth) params.set("reauth", "1");
  return params.size ? `${path}?${params}` : path;
}
