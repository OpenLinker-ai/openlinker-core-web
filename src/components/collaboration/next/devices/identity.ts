export const idPattern = /^(?!00000000-0000-0000-0000-000000000000$)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export type LoginStamp = { login_ref: string; login_end: number };
export type Login = LoginStamp & { login_site: string; login_generation: number; exp: number };

export function loginInfo(jwt?: string): Login | null | undefined {
  if (!jwt) return;
  try {
    const parts = jwt.split(".");
    if (parts.length !== 3 || !parts[1] || parts[1].length > 8192) return;
    const claims = JSON.parse(atob(parts[1].replace(/-/g, "+").replace(/_/g, "/")));
    const { login_ref, login_end, login_generation, login_site, exp } = claims;
    if (!Number.isSafeInteger(exp) || exp <= 0) return;
    if ([login_ref, login_end, login_generation, login_site].every(value => value === undefined)) return null;
    if (typeof login_ref !== "string" || !idPattern.test(login_ref) || !Number.isSafeInteger(login_end) || login_end <= 0
      || !Number.isSafeInteger(login_generation) || login_generation < 1 || typeof login_site !== "string"
      || new URL(login_site).origin !== login_site || !/^https?:\/\//.test(login_site)) return;
    return { login_ref, login_end, login_generation, login_site, exp };
  } catch {
    return;
  }
}

export function sameLogin(before: string, after: string) {
  const a = loginInfo(before);
  const b = loginInfo(after);
  if (!a || !b) return a === null && b === null;
  return a.login_ref === b.login_ref && a.login_generation === b.login_generation
    && a.login_site === b.login_site && a.login_end === b.login_end;
}

export function currentLogin(jwt?: string) {
  const login = loginInfo(jwt);
  return login && login.login_site === window.location.origin && Math.min(login.login_end, login.exp) * 1000 > Date.now()
    ? login : null;
}

export function utcTime(value: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/.test(value)) return Number.NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 19) === value.slice(0, 19)
    ? ms : Number.NaN;
}
