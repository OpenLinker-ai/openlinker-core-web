"use client";

import { useSession } from "next-auth/react";
import { useCallback, useEffect, useRef, useState } from "react";
import { asFailure, WorkError } from "@/lib/collaboration/wire";
import { connectNext, type NextConnection } from "./client";

type Binding = {
  jwt: string;
  account: string;
  client?: NextConnection;
  error?: WorkError;
  offline?: boolean;
  hidden?: boolean;
  epoch: number;
};

export function useWorkbenchSession() {
  const { data, status } = useSession();
  const jwt = status === "authenticated" && !data?.authError ? data?.jwt ?? "" : "";
  const account = data?.user?.id ?? "";
  const [value, setValue] = useState<Binding>();
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<() => void>(() => {});
  const refresh = useCallback(() => trigger.current(), []);
  const [epoch, setEpoch] = useState(0);
  const changed = useCallback(() => setEpoch(current => current + 1), []);

  useEffect(() => {
    if (!jwt || !account) return;
    let version = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: NextConnection | undefined;
    let controller = new AbortController();
    let loading: AbortController | undefined;
    let offline = window.navigator.onLine === false;
    let hidden = document.hidden;
    let ended = false;
    const binding = { account, jwt };
    const stop = () => {
      version++;
      clearTimeout(timer);
      loading?.abort();
      controller.abort();
      current = undefined;
    };
    const hide = () => {
      if (container.current) container.current.hidden = true;
      stop();
    };
    const logout = () => {
      if (ended) return;
      ended = true;
      hide();
      setValue({ ...binding, epoch: version, error: new WorkError("signed_out") });
    };
    const invalidate = () => {
      if (ended) return;
      window.dispatchEvent(new window.Event("openlinker:logout"));
    };
    const leave = () => {
      hidden = true;
      version++;
      clearTimeout(timer);
      loading?.abort();
      if (!current) controller.abort();
      if (container.current) container.current.hidden = true;
      const epoch = version;
      setValue(previous => previous?.jwt === jwt && previous.account === account
        ? { ...previous, hidden: true } : { ...binding, epoch, hidden: true });
    };
    const disconnect = () => {
      offline = true;
      hide();
      setValue({ ...binding, epoch: version, offline: true });
    };
    const load = async () => {
      if (ended || offline || hidden || document.hidden) return;
      const serial = ++version;
      clearTimeout(timer);
      loading?.abort();
      loading = new AbortController();
      if (!current) {
        controller.abort();
        controller = new AbortController();
      }
      try {
        if (current) await current.refresh(loading.signal);
        else {
          const connected = await connectNext({ jwt, account, signal: controller.signal, onSignOut: invalidate });
          if (serial !== version || ended || controller.signal.aborted) return;
          current = connected;
        }
        if (serial !== version || ended || current.signal.aborted) return;
        setValue({ ...binding, epoch: serial, client: current });
      } catch (error) {
        if (serial !== version || ended) return;
        controller.abort();
        current = undefined;
        setValue({ ...binding, epoch: serial, error: asFailure(error) });
      } finally {
        if (serial === version && !ended) {
          if (container.current) container.current.hidden = false;
          timer = setTimeout(() => void load(), 30000 + Math.random() * 3000);
        }
      }
    };
    const reload = () => { void load(); };
    const resume = () => {
      hidden = document.hidden;
      if (!hidden) reload();
    };
    const reconnect = () => {
      offline = false;
      resume();
    };
    const visibility = () => document.hidden ? leave() : resume();
    trigger.current = reload;
    if (offline) queueMicrotask(() => { if (!ended && offline) disconnect(); });
    else reload();
    window.addEventListener("online", reconnect);
    window.addEventListener("offline", disconnect);
    window.addEventListener("focus", resume);
    window.addEventListener("pagehide", leave);
    window.addEventListener("pageshow", resume);
    window.addEventListener("openlinker:logout", logout);
    window.addEventListener("openlinker:session-ended", logout);
    window.addEventListener("openlinker:workbench-refresh", reload);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      ended = true;
      trigger.current = () => {};
      stop();
      window.removeEventListener("online", reconnect);
      window.removeEventListener("offline", disconnect);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pagehide", leave);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("openlinker:logout", logout);
      window.removeEventListener("openlinker:session-ended", logout);
      window.removeEventListener("openlinker:workbench-refresh", reload);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [account, jwt]);

  const session = value?.jwt === jwt && value.account === account ? value : null;
  const signedOut = (status !== "loading" && (!jwt || !account)) || session?.error?.state === "signed_out";
  return {
    container, signedOut, error: session?.error, hidden: session?.hidden, offline: session?.offline,
    client: session?.client?.signal.aborted ? undefined : session?.client,
    epoch: (session?.epoch ?? 0) + epoch, refresh, changed,
  };
}
