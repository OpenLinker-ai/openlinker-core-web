"use client";

import Link from "next/link";
import { useSession } from "next-auth/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { deviceMessages } from "@/messages/collaboration-devices";

import type { NextPanelProps } from "../client";
import { currentLogin, utcTime } from "./identity";
import { canEnroll, subscribeLogin } from "./login-client";
import {
  checkConsent, type Consent, type Device, type DevicePage, disable, enroll, readDevices, validQuiet,
} from "./push";
import { verifyLocalDevice } from "./storage";

type Snapshot = Pick<NextPanelProps, "client" | "epoch"> & {
  update: number;
  eligible: boolean;
  local?: boolean;
  page?: DevicePage;
  consent?: Consent;
};
type Status = "failed" | "denied" | "unverified" | "enabled" | "disabled";

function browserZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export default function Devices(props: NextPanelProps) {
  const { locale, client, epoch, target, busy } = props;
  const copy = deviceMessages[locale];
  const { data, status } = useSession();
  const jwt = status === "authenticated" && !data?.authError ? data?.jwt ?? "" : "";
  const eligible = useSyncExternalStore(subscribeLogin, () => canEnroll(jwt), () => false);
  const [update, setUpdate] = useState(0);
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [result, setResult] = useState<Status>();
  const [chosen, setChosen] = useState<Device>();
  const [quiet, setQuiet] = useState(true);
  const [start, setStart] = useState("22:00");
  const [end, setEnd] = useState("07:00");
  const [timezone, setZone] = useState(browserZone);
  const [confirmed, setConfirmed] = useState<number>();
  const [working, setWorking] = useState(false);
  const lifetime = useRef<AbortController | null>(null);
  const active = useRef(false);
  const available = Boolean(jwt && client.available("push") && !client.signal.aborted);
  const view = available && snapshot?.client === client && snapshot.epoch === epoch
    && snapshot.eligible === eligible && snapshot.update === update ? snapshot : undefined;
  const consent = view?.consent;
  const page = view?.page;
  const blocked = busy || working;
  const valid = !quiet || validQuiet({ start, end, timezone });
  const registered = page?.items.some(item => item.current && item.state === "active");
  const reload = () => setUpdate(value => value + 1);

  useEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, [client, jwt]);

  useEffect(() => {
    const login = currentLogin(jwt);
    if (!available) {
      if (login && client.features.push?.mode === "disabled") void verifyLocalDevice(login, () => false);
      return;
    }
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, client.signal]);
    const base = { client, eligible, epoch, update };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const list = await readDevices(client, signal);
        const hasActive = list.items.some(item => item.current && item.state === "active");
        const local = login && await verifyLocalDevice(login, id => {
          const found = list.items.find(item => item.device_id === id);
          if (signal.aborted || (!found && list.next)) return;
          if (!found) return false;
          return found.current && found.state === "active" && utcTime(found.expires_at) > Date.now();
        });
        if (signal.aborted) return;
        const next = eligible && !hasActive && !local ? await checkConsent(client, jwt, signal).catch(() => undefined) : undefined;
        if (signal.aborted) return;
        setSnapshot({ ...base, page: list, consent: next, local: Boolean(local) });
        if (next) timer = setTimeout(() => {
          setConfirmed(undefined);
          setSnapshot(previous => previous?.consent === next ? { ...previous, consent: undefined } : previous);
        }, Math.max(0, next.expires - performance.now()));
      } catch {
        if (!signal.aborted) setSnapshot(base);
      }
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [available, client, eligible, epoch, jwt, update]);

  async function more() {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || !page?.next || active.current || !view) return;
    active.current = true;
    setWorking(true);
    try {
      const next = await readDevices(client, signal, page);
      setSnapshot(previous => previous === view ? { ...view, page: next } : previous);
    } catch {
      if (!signal.aborted) setSnapshot(previous => previous === view ? { ...view, page: undefined, consent: undefined } : previous);
    } finally {
      active.current = false;
      setWorking(false);
    }
  }

  async function change(item?: Device) {
    const signal = lifetime.current?.signal;
    if (!signal || signal.aborted || blocked || active.current || !view) return;
    if (!item && (!consent || confirmed !== consent.generation || !valid)) return;
    active.current = true;
    setWorking(true);
    setResult(undefined);
    setChosen(undefined);
    setConfirmed(undefined);
    try {
      const outcome = item ? await disable(props, jwt, item)
        : consent ? await enroll(props, jwt, consent, quiet ? { start, end, timezone } : null, signal) : "failed";
      if (!signal.aborted) setResult(outcome);
    } catch {
      if (!signal.aborted) setResult("unverified");
    } finally {
      active.current = false;
      setWorking(false);
      reload();
    }
  }

  return <section className="cw-panel cw-stack" aria-labelledby="devices-title" aria-busy={working}>
    <header className="cw-row cw-between">
      <h2 id="devices-title">{copy.title}</h2>
      <div className="cw-row">
        <Link className="cw-link" href="/my/workbench" prefetch={false}>{copy.inbox}</Link>
        <Link className="cw-link" href="/my/delegations" prefetch={false}>{copy.delegations}</Link>
      </div>
    </header>
    {result && (result !== "enabled" || view?.local) && (result === "enabled" || result === "disabled"
      ? <p className="cw-receipt" role="status">{copy[result]}</p>
      : <p className="cw-alert" role="alert">{copy[result]}</p>)}
    {available && !view && <p className="cw-muted" role="status">{copy.loading}</p>}
    {view && !page && <p className="cw-alert" role="alert">{copy.unavailable}</p>}
    {page && (page.items.length === 0
      ? <p className="cw-muted">{copy.empty}</p>
      : <ul>
        {page.items.map(item => {
          const confirm = item.device_id === chosen?.device_id && chosen.revision === item.revision;
          return <li key={item.device_id} className="cw-strip cw-stack" aria-current={target.device_id === item.device_id || undefined}>
            <div className="cw-row cw-between">
              <div className="cw-stack">
                <div className="cw-row">
                  <strong className="cw-code">{item.short_id}</strong>
                  <span className="cw-badge">{copy.states[item.state]}</span>
                  {item.current && <span>{copy.current}</span>}
                  {target.device_id === item.device_id && <strong>{copy.selected}</strong>}
                </div>
                <p className="cw-muted">{copy.expires} <time dateTime={item.expires_at}>
                  {new Date(item.expires_at).toLocaleString(locale)}
                </time></p>
              </div>
              {["active", "rotated"].includes(item.state) && client.can("device.disable") && <div className="cw-row">
                <button type="button" className={confirm ? "cw-danger" : "cw-button"} disabled={blocked}
                  aria-describedby={confirm ? "device-disable-question" : undefined}
                  onClick={() => confirm ? void change(item) : setChosen(item)}>
                  {confirm ? copy.confirmDisable : copy.disable}
                </button>
                {confirm && <button type="button" className="cw-button" onClick={() => setChosen(undefined)}>{copy.cancel}</button>}
              </div>}
            </div>
            {confirm && <p id="device-disable-question" className="cw-alert" role="status">{copy.disableQuestion}</p>}
          </li>;
        })}
      </ul>)}
    {page?.next && <div><button type="button" className="cw-button" disabled={blocked} onClick={() => void more()}>
      {copy.more}
    </button></div>}
    {consent && <form className="cw-inset cw-stack" autoComplete="off" onSubmit={event => {
      event.preventDefault();
      void change();
    }}>
      <fieldset disabled={blocked}>
        <label className="cw-check">
          <input name="quiet" type="checkbox" checked={quiet} onChange={event => setQuiet(event.target.checked)} />{copy.quiet}
        </label>
        {quiet && <>
          <div className="cw-grid">
            <label className="cw-field">{copy.start}
              <input name="quietStart" type="time" required value={start} onChange={event => setStart(event.target.value)} />
            </label>
            <label className="cw-field">{copy.end}
              <input name="quietEnd" type="time" required value={end} onChange={event => setEnd(event.target.value)} />
            </label>
          </div>
          <label className="cw-field">{copy.zone}
            <input name="timezone" required maxLength={64} value={timezone} onChange={event => setZone(event.target.value)} />
          </label>
          {!valid && <p role="status" className="cw-alert">{copy.invalidHours}</p>}
        </>}
        <label className="cw-check">
          <input name="consent" type="checkbox" required checked={confirmed === consent.generation}
            onChange={event => setConfirmed(event.target.checked ? consent.generation : undefined)} />{copy.consent}
        </label>
        <div><button className="cw-primary" type="submit" disabled={blocked || confirmed !== consent.generation || !valid}>
          {copy.enable}
        </button></div>
      </fieldset>
    </form>}
    {registered && !view?.local && !working && <p className="cw-alert" role="status">{copy.localOff}</p>}
    {(!available || (page && !consent && !registered))
      && !result && <p className="cw-muted">{copy.fallback}</p>}
    {available && view && !consent && <div>
      <button className="cw-button" type="button" disabled={blocked} onClick={reload}>{copy.retry}</button>
    </div>}
  </section>;
}
