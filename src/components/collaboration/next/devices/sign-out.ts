import { signOut as authSignOut } from "next-auth/react";

import { loginInfo } from "./identity";
import { closeCurrentLogin, holdLogin, quarantine } from "./login-client";

type Options = { callbackUrl: string };

export async function signOut(options: Options, expectedJwt?: string) {
  const stillCurrent = holdLogin(expectedJwt);
  if (!stillCurrent) return false;
  window.dispatchEvent(new window.Event("openlinker:logout"));
  if (navigator.onLine === false) quarantine();
  await closeCurrentLogin();
  if (!stillCurrent()) return false;
  try {
    if (navigator.onLine === false) throw new Error("offline");
    await authSignOut(options);
    return true;
  } catch {
    if (stillCurrent()) quarantine();
    return false;
  }
}

export async function resumeSignOut(ref: string) {
  const response = await fetch("/api/auth/session", {
    cache: "no-store", credentials: "same-origin", mode: "same-origin", referrerPolicy: "no-referrer",
    redirect: "error", signal: AbortSignal.timeout(4500),
  });
  if (!response.ok) return;
  const session = await response.json();
  if (loginInfo(session?.jwt)?.login_ref === ref) await authSignOut({ callbackUrl: "/" });
  else window.location.replace("/");
}
