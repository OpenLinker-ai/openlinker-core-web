"use client";

import Link from "next/link";
import { useState } from "react";

import { WorkProvider, useWork } from "@/components/collaboration/context";
import { FlowLocation } from "@/components/collaboration/extensions/automation/flows";
import { NextProvider } from "@/components/collaboration/next/provider";
import { workbenchMessages } from "@/messages/collaboration-next";
import { DraftForm } from "@/components/collaboration/draft";
import { PersonalPlanPanel } from "@/components/collaboration/extensions/automation/personal-plans";
import { ExtensionHome } from "@/components/collaboration/extensions/index";
import { ActionsPanel, NoticesPanel } from "@/components/collaboration/inbox";
import { ItemPage, Items } from "@/components/collaboration/item";
import { Application, Apply, Offers } from "@/components/collaboration/members";
import { Access, Creations, FindCode, Operations, ProofPage } from "@/components/collaboration/operations";
import { useInvitation } from "@/components/collaboration/ui";
import { homePath } from "@/lib/collaboration/model";
import { workspaceViews, type WorkLink } from "@/lib/collaboration/routes";
import type { Locale } from "@/lib/i18n";
import { collaborationMessages } from "@/messages/collaboration";

type Props = WorkLink & { locale:Locale };

function Join({ locale }: { locale:Locale }) {
  const { token, clear } = useInvitation("/collaboration/join");
  const copy = collaborationMessages[locale];
  return <>
    <h1>{copy.join}</h1>
    <p className="cw-muted">{copy.loginInvite}</p>
    <WorkProvider locale={locale}>
      {token !== null && <Apply token={token} clear={clear}/>}
    </WorkProvider>
  </>;
}

function Workspace(props:Props) {
  const { copy, caps, available } = useWork();
  const [code,setCode] = useState("");
  if (props.view === "access") return <>
    <Access/>
    <div><Link prefetch={false} className="cw-link" href={homePath + "?view=personal-plans"}>{copy.personalPlans}</Link></div>
  </>;
  if (props.view === "inbox") return <>
    <div className="cw-row cw-between"><Link prefetch={false} className="cw-link" href={homePath}>{copy.title}</Link></div>
    <ActionsPanel compact/>
    {available("notices",true) && <NoticesPanel/>}
  </>;
  const standalone = ["offer","proof","item","new"].includes(props.view);
  return <>
    {standalone ? <div className="cw-row cw-between">
      <Link className="cw-link" prefetch={false} href={homePath}>← {copy.back}</Link>
      <Link className="cw-link" prefetch={false} href={homePath + "?view=operations"}>{copy.operations}</Link>
    </div> : <>
      <div className="cw-row cw-between">
        <h1>{copy.title}</h1>
        <div className="cw-row">
          <Link className="cw-link" href="/my/workbench" prefetch={false}>{workbenchMessages[props.locale].title}</Link>
          <Link className="cw-link" href="/inbox" prefetch={false}>{copy.inbox}</Link>
          {caps.mode === "on" && caps.allowed_actions.includes("item.create") && <Link className="cw-primary" prefetch={false} href={homePath + "?view=new"}>+ {copy.newItem}</Link>}
        </div>
      </div>
      <nav className="cw-tabs" aria-label={copy.title}>
        {workspaceViews.map(name => <Link key={name} href={name === "list" ? homePath : homePath + "?view=" + name}
          prefetch={false} aria-current={props.view === name ? "page" : undefined}>
          {name === "list" ? copy.myTasks : name === "mine" ? copy.all : copy[name]}
        </Link>)}
      </nav>
    </>}
    {props.view === "new" && <DraftForm/>}
    {props.view === "offer" && <Application offerId={props.offerId} key={props.offerId}/>}
    {props.view === "proof" && <ProofPage id={props.proofId} key={props.proofId}/>}
    {props.view === "item" && <FlowLocation.Provider value={props.flowId}>
      <ItemPage itemId={props.itemId} selected={props.selected} key={props.itemId}/>
    </FlowLocation.Provider>}
    {props.view === "list" && <>
      <FindCode change={setCode}/>
      <ActionsPanel code={code} key={code}/>
      <ExtensionHome inclusionId={props.inclusionId} initial={props.automation}/>
    </>}
    {props.view === "offers" && <Offers/>}
    {props.view === "creations" && <Creations/>}
    {props.view === "operations" && <Operations key={props.operationId} initialId={props.operationId}/>}
    {(props.view === "mine" || props.view === "waiting" || props.view === "leading" || props.view === "closed"
      || props.view === "drafts" || props.view === "archived") && <Items view={props.view} key={props.view}/>}
    <div className="cw-row cw-between cw-muted">
      <span>{caps.deployment_name || caps.deployment} · {caps.account_ref}</span>
      <Link className="cw-link" prefetch={false} href="/my/collaboration-access">{copy.access}</Link>
    </div>
  </>;
}

function ConnectedWorkspace(props: Props) {
  const { refresh } = useWork();
  if (props.view === "access") return <Workspace {...props}/>;
  return <NextProvider locale={props.locale} optional onCommit={refresh}>
    <Workspace {...props}/>
  </NextProvider>;
}

export function WorkApp(props:Props) {
  return <div className="cw cw-stack">
    {props.view === "join" ? <Join locale={props.locale}/> :
      props.view === "personal-plans" ? <WorkProvider key="personal" locale={props.locale} personal>
        <h1>{collaborationMessages[props.locale].personalPlans}</h1>
        <PersonalPlanPanel/>
      </WorkProvider> :
      <WorkProvider locale={props.locale} access={props.view === "access"} quiet={props.view === "inbox"}
        deliveryItem={props.view === "item" ? props.itemId : undefined}>
        <ConnectedWorkspace {...props}/>
      </WorkProvider>}
  </div>;
}
