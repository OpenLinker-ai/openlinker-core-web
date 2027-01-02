"use client";

import Link from "next/link";

import { WorkProvider } from "@/components/collaboration/context";
import { Policy } from "@/components/collaboration/extensions/automation/interaction-policy";
import { History, InteractionPanel } from "@/components/collaboration/extensions/automation/interactions";
import type { Locale } from "@/lib/i18n";
import { automationMessages } from "@/messages/collaboration-automation";

export function AgentRequests({ locale, requestRef }: { locale: Locale; requestRef?: string }) {
  return <section className="cw cw-stack">
    <h1>{automationMessages[locale].interactions}</h1>
    <WorkProvider locale={locale} interactions receipts>
      <div className="cw-panel cw-stack">
        <InteractionPanel key={requestRef} standalone requestRef={requestRef}/>
      </div>
    </WorkProvider>
  </section>;
}

export function AgentPolicy({ locale, id, name }: { locale:Locale; id:string; name:string }) {
  const copy = automationMessages[locale];
  return <WorkProvider locale={locale} interactions quiet>
    <section className="cw cw-panel cw-stack mt-6">
      <h2>{copy.policies}</h2>
      <Policy key={id} agent={{id,name}}/>
    </section>
  </WorkProvider>;
}

export function RunRequests({ locale, runId }: { locale:Locale; runId:string }) {
  const copy = automationMessages[locale];
  return <WorkProvider locale={locale} interactions quiet>
    <section className="cw cw-panel cw-stack mt-6">
      <div className="cw-row cw-between">
        <h2>{copy.runHistory}</h2>
        <Link prefetch={false} className="cw-link" href="/my/agent-requests">{copy.interactions}</Link>
      </div>
      <History key={runId} runId={runId}/>
    </section>
  </WorkProvider>;
}
