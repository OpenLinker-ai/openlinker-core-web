"use client";

import { useSession } from "next-auth/react";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";

import { useClientLocale } from "@/hooks/use-client-locale";
import { deviceMessages } from "@/messages/collaboration-devices";

import { connectLogin, locallyClosed, subscribeLogin } from "./login-client";
import { resumeSignOut, signOut } from "./sign-out";

export function DeviceLoginGuard() {
  const { data, status } = useSession();
  const jwt = status === "authenticated" ? data?.jwt ?? "" : "";
  const blocked = useSyncExternalStore(subscribeLogin, locallyClosed, () => false);
  const dialog = useRef<HTMLDialogElement>(null);
  const copy = deviceMessages[useClientLocale()];

  useLayoutEffect(() => {
    if (status !== "loading") return connectLogin(jwt, resumeSignOut, Boolean(data?.authError));
  }, [jwt, status, data?.authError]);

  useEffect(() => {
    const panel = dialog.current;
    if (!blocked || !panel) return;
    if (panel.showModal) panel.showModal();
    else panel.open = true;
    return () => panel.close?.();
  }, [blocked]);

  if (!blocked) return null;
  return <dialog ref={dialog} className="cw cw-dialog" aria-labelledby="device-exit-heading"
    onCancel={event => event.preventDefault()}>
    <div className="cw-stack">
      <h2 id="device-exit-heading">{copy.signedOut}</h2>
      <p role="status">{copy.reconnect}</p>
      <button className="cw-primary" type="button" onClick={() => void signOut({ callbackUrl: "/" }, jwt)}>{copy.retryExit}</button>
    </div>
  </dialog>;
}
