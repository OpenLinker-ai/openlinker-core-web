"use client";

import Link from "next/link";
import type { Locale } from "@/lib/i18n";
import { collaborationMessages } from "@/messages/collaboration";
import { workbenchMessages } from "@/messages/collaboration-next";
import Checks from "./checks/index";
import { Desk } from "./desk";
import { useSelected } from "./detail";
import Devices from "./devices/index";
import { Notices } from "./notices";
import { Operations } from "./operations";
import { NextProvider, OriginalLinks, useNextWorkspace } from "./provider";
import { Reading, type Workspace } from "./read";
import { Responsibilities } from "./responsibilities";
import { panels, panelTarget, workbenchHref, type Panel, type WorkbenchLocation } from "./routes";
import Sharing from "./sharing/index";

function enabled(panel: Workspace, name: Panel) {
  const { client } = panel;
  switch (name) {
    case "checks": return client.available("tracking") || client.available("required_checks");
    case "sharing": return client.available("snapshots") || client.available("fresh_sessions") || client.available("annotations");
    case "devices": return client.available("push");
    case "notices":
    case "desk": return client.available("desk");
    case "handover": return client.available("handover");
    default: return true;
  }
}

function Active({ panel, location }: { panel: Workspace; location: WorkbenchLocation }) {
  const { panel: name, target } = location;
  const ref = target.action_ref ?? target.responsibility_ref;
  const check = useSelected(panel, ref && ["checks","sharing","devices"].includes(name) ? { ref } : null, Boolean(target.responsibility_ref));
  const t = workbenchMessages[panel.locale];
  if (!enabled(panel, name)) return <p role="status" className="cw-muted">{t.handoffUnavailable}</p>;
  if (name === "desk") return <Desk panel={panel} target={target}/>;
  if (name === "notices") return <Notices panel={panel}/>;
  if (name === "operations") return <Operations panel={panel} op={target.op_ref}/>;
  if (name === "handover" || name === "closeout") return <Responsibilities panel={panel} name={name} target={target}/>;
  if (ref && (!check.data || check.pending)) return <Reading query={check} locale={panel.locale} personal/>;
  const action = check.data;
  const values = action ? action.route_kind === name && panelTarget(name, action.target) : target;
  if (!values) return <p className="cw-alert" role="alert">{t.handoffUnavailable}</p>;
  const View = name === "checks" ? Checks : name === "sharing" ? Sharing : Devices;
  return <View {...panel} target={values} action={action ?? null}/>;
}

function Body({ location }: { location: WorkbenchLocation }) {
  const panel = useNextWorkspace();
  if (!panel) return null;
  const { locale } = panel;
  const t = workbenchMessages[locale];
  return <>
    <nav className="cw-tabs cw-desk-nav" aria-label={t.sections}>
      {panels.filter(name => enabled(panel,name)).map(name =>
        <Link key={name} href={workbenchHref({ panel: name, target: {} })} prefetch={false}
          aria-current={location.panel === name ? "page" : undefined}>{t[name]}</Link>)}
    </nav>
    <Active key={panel.client.scope + "/" + JSON.stringify(location)} panel={panel} location={location}/>
    <details className="cw-panel">
      <summary>{t.record}</summary>
      <OriginalLinks locale={locale}/>
    </details>
  </>;
}

export function Workbench({ locale, location }: { locale: Locale; location: WorkbenchLocation }) {
  const t = workbenchMessages[locale];
  return <div className="cw cw-stack cw-workbench">
    <div className="cw-row cw-between">
      <h1>{t.title}</h1>
      <Link href="/my/collaboration" className="cw-link" prefetch={false}>{collaborationMessages[locale].title}</Link>
    </div>
    <NextProvider locale={locale}><Body location={location}/></NextProvider>
  </div>;
}
