"use client";

import { useSession } from "next-auth/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { clearReceipts } from "@/lib/collaboration/recovery";
import { loginInfo } from "./devices/identity";
import { clearNextStorage } from "./storage";

const channelName = "ol:work:logout";
function erase() {
  clearReceipts();
  clearNextStorage();
}

export function NextSessionGuard() {
  const { data, status } = useSession();
  const previous = useRef<string | null>(null);
  const identity = status === "authenticated" && data?.jwt && !data.authError
    ? JSON.stringify([data.user?.id, loginInfo(data.jwt)?.login_ref ?? ""]) : "";
  useLayoutEffect(() => {
    if (status === "loading") return;
    if (!identity || (previous.current && previous.current !== identity)) erase();
    previous.current = identity;
  }, [identity, status]);

  useEffect(() => {
    let channel: BroadcastChannel | undefined;
    const other = () => {
      erase();
      window.dispatchEvent(new window.Event("openlinker:session-ended"));
    };
    const receive = (event: MessageEvent) => {
      if (event.data === "logout") other();
    };
    const stored = (event: StorageEvent) => {
      if (event.key === channelName && event.newValue === "logout") other();
    };
    const own = () => {
      erase();
      if (channel) {
        try {
          channel.postMessage("logout");
          return;
        } catch {}
      }
      try {
        window.localStorage.setItem(channelName, "logout");
        window.localStorage.removeItem(channelName);
      } catch {}
    };
    try {
      channel = new window.BroadcastChannel(channelName);
      channel.addEventListener("message", receive);
    } catch {}
    window.addEventListener("storage", stored);
    window.addEventListener("openlinker:logout", own);
    return () => {
      channel?.removeEventListener("message", receive);
      channel?.close();
      window.removeEventListener("storage", stored);
      window.removeEventListener("openlinker:logout", own);
    };
  }, []);
  return null;
}
