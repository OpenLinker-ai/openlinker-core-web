import assert from "node:assert/strict";
import test from "node:test";

import { expireFeatureCache, installHarness, json, recordFetch } from "./presence-test-harness.mjs";

const { render, createElement } = await installHarness({mocks:{
  "@/components/run/run-detail":"export const RunDetail=()=>null;",
  "@/components/resources/mcp-metadata-editor":"export const McpMetadataEditor=()=>null;",
  "@/components/creator/agent-settings-panel":"export const AgentSettingsPanel=()=>null;",
  "@/components/playground/runner":'import React from "react"; export const PlaygroundRunner=props=>React.createElement("div",{"data-agent":props.agent.id,"data-autorun":String(props.autorun),"data-skill":String(Boolean(props.skillTrial))},props.agent.name);',
}});
const {default:Playground}=await import("../src/app/(user)/playground/[slug]/page.tsx");
const {default:Inbox}=await import("../src/app/inbox/page.tsx");
const {runWaitNotice}=await import("../src/lib/agent-presence.mjs");
const {CORE_PERMISSIONS,CORE_RESOURCE_TYPE,AGENT_SCOPED_PERMISSIONS}=await import("../src/components/settings/user-token-types.ts");

test("a shared Agent is the final fallback after public and owned lookups, never auto-runs and has no public link",async t=>{
  const slug="private-one";
  const lookup="/api/v1/collaboration/shared-agents/by-slug/"+slug;
  for(const mode of ["off","on","drain"]){
    expireFeatureCache();
    const calls=recordFetch(c=>{
      if(c.path.endsWith("openlinker.json"))return json({features:{agent_sharing:mode}});
      if(c.path===lookup)return json({slug,name:"Shared Agent",description:"private",id:"ID",role:"caller",connection_mode:"runtime",grant_id:"G",grant_version:3,can_run:mode==="on"});
    });
    const open=()=>Playground({params:Promise.resolve({slug}),searchParams:Promise.resolve({autorun:"1",prefill:"{}"})});
    if(mode==="off")await assert.rejects(open(),/NOT_FOUND/);
    else {
      const host=await render(t,await open());
      assert.ok(host.querySelector('a[href="/hub/shared"]'));
      assert.ok(!host.querySelector('a[href="/agents/private-one"]'));
      if(mode==="on"){
        assert.equal(host.querySelector("[data-agent]").getAttribute("data-agent"),"ID");
        assert.equal(host.querySelector("[data-agent]").getAttribute("data-autorun"),"false");
      } else assert.ok(!host.querySelector("[data-agent]"));
    }
    assert.deepEqual(calls.filter(c=>c.path.startsWith("/api")).map(c=>c.path),[
      "/api/v1/agents/"+slug,"/api/v1/creator/agents/by-slug/"+slug,...(mode==="off"?[]:[lookup]),
    ]);
  }
});

test("P1 notifications are available without presence, direct applications go only to their owner and shared access to the grantee",async t=>{
  expireFeatureCache();
  const record={resource:{type:"agent",id:"agent-one",slug:"one",name:"One"},occurrence_count:1,created_at:"2026-12-27T00:00:00Z"};
  const calls=recordFetch(c=>{
    if(c.path.endsWith("openlinker.json"))return json({features:{agent_sharing:"on"}});
    if(c.path.endsWith("/notifications"))return json({items:[
      {...record,id:"A",kind:"collaboration_applied"},
      {...record,id:"B",kind:"collaboration_confirmed"},
      {...record,id:"C",kind:"agent_run_waiting",payload:{waiting_reason:"missing_feature",required_feature:"collab_callers.v1"}},
    ],unread:3});
    return json({items:[],total:0,unread:0});
  });
  const host=await render(t,await Inbox());
  assert.ok(calls.some(c=>c.path==="/api/v1/notifications"));
  assert.ok(host.querySelector('a[href="/hub/agents/agent-one/collaborators"]'));
  assert.ok(host.querySelector('a[href="/hub/shared"]'));
  assert.match(host.textContent,/collab_callers\.v1/);
});

test("every token scope is explicitly grantable by Agent, with no preset elevation",async()=>{
  for(const permission of ["shared-agents:run","agent-collaborators:manage"]){
    assert.ok(CORE_PERMISSIONS.includes(permission));
    assert.equal(CORE_RESOURCE_TYPE[permission],"agent");
    assert.ok(AGENT_SCOPED_PERMISSIONS.has(permission));
  }
});

test("a shared run waiting for a compatible Worker uses its own gated reason",()=>{
  const input={enabled:false,sharingEnabled:true,status:"pending",dispatchState:"pending",eventPhase:"queued",waitingReason:"missing_feature"};
  assert.equal(runWaitNotice(input),"missing_feature");
  assert.equal(runWaitNotice({...input,sharingEnabled:false}),null);
  assert.equal(runWaitNotice({...input,waitingReason:"offline"}),null);
  assert.equal(runWaitNotice({...input,eventPhase:"finished"}),null);
});

test("workspace links use real capabilities and never advertise an item if the current user cannot open one",async t=>{
  const { CollaborationLinks }=await import("../src/components/collaboration/navigation.tsx");
  for(const enabled of [true,false]){
    const calls=recordFetch(c=>{
      if(c.path.endsWith("openlinker.json"))return json({features:{work_items:"on",agent_sharing:"on"}});
      if(c.path.endsWith("capabilities"))return enabled ? json({schema:1,account_ref:"owner",deployment:"d",mode:"on",features:["items"],allowed_actions:[],intent_window:"window",window_expires_at:"2099-01-01T00:00:00Z"}) : json({},403);
    });
    const host=await render(t,createElement(CollaborationLinks,{locale:"en"}));
    assert.equal(Boolean(host.querySelector('a[href="/my/collaboration"]')),enabled);
    assert.ok(calls.some(c=>c.path.endsWith("capabilities")));
    assert.ok(host.querySelector('a[href="/hub/shared"]'));
  }
});

test("workspace summaries count currently visible groups, distinguish notice failure and hide disabled counts",async t=>{
  const { CollaborationLinks }=await import("../src/components/collaboration/navigation.tsx");
  const when="2027-01-01T00:00:00Z";
  const page={as_of:when,checked_at:when,refresh_available:false,next_cursor:null,items:[]};
  for(const [enabled,fault] of [[true,"actions"],[true,"notices"],[false,""],[true,""]]){
    const calls=recordFetch(c=>{
      if(c.path.endsWith("openlinker.json"))return json({features:{work_items:"on",work_notices_v1:enabled}});
      if(c.path.endsWith("/capabilities"))return json({schema:1,account_ref:"owner",deployment:"d",mode:"on",features:["items","notices"],allowed_actions:[],intent_window:"window",window_expires_at:"2099-01-01T00:00:00Z"});
      if(c.path.endsWith("/actions"))return fault==="actions"?json({},429):json({...page,visible_groups:4,visible_actions:8,unresolved_groups:5,snoozed_groups:1,snoozed_actions:1});
      if(c.path.endsWith("/notices"))return fault==="notices"?json({},500):json({...page,notice_unread:3,snapshot_ref:"S",snapshot_version:3,page_ref:"P"});
    });
    const host=await render(t,createElement(CollaborationLinks,{locale:"en"}));
    const label=host.querySelector('a[href="/my/collaboration"]').textContent;
    assert.ok(label.includes("Needs my attention · "+(fault==="actions"?"Unknown":"4")),label);
    assert.equal(label.includes("Unread · "),enabled);
    if(enabled)assert.ok(label.includes("Unread · "+(fault==="notices"?"Unknown":"3")),label);
    assert.equal(calls.filter(c=>c.path.endsWith("/notices")).length,Number(enabled));
  }
});

test("the inbox never reports an empty history when every enabled source failed",async t=>{
  expireFeatureCache();
  recordFetch(c=>c.path.endsWith("openlinker.json")?json({features:{agent_sharing:"on"}}):json({},503));
  const host=await render(t,await Inbox());
  assert.ok(host.querySelector('[role="alert"]'));
  assert.doesNotMatch(host.textContent,/No availability alerts/);
});

test("standalone requests have an independent workspace link when items and Agent sharing are unavailable",async t=>{
  const {CollaborationLinks}=await import("../src/components/collaboration/navigation.tsx");
  for(const mode of ["on","finishing","disabled",null]){
    const calls=recordFetch(c=>c.path.endsWith("openlinker.json")?json({features:{work_items:"off",agent_sharing:"off",work_extensions_v1:{interactions:mode}}}):json({},404));
    const host=await render(t,createElement(CollaborationLinks,{locale:"en"}));
    assert.equal(Boolean(host.querySelector('a[href="/my/agent-requests"]')),mode==="on"||mode==="finishing");
    assert.ok(!host.querySelector('a[href="/my/collaboration"],a[href="/hub/shared"]'));
    assert.equal(calls.length,1);
  }
});

test("private interaction history and the selected Agent policy are reachable on the original run and settings pages with no work access",async t=>{
  const {default:Settings}=await import("../src/app/(creator)/hub/agents/[id]/settings/page.tsx");
  const {default:Run}=await import("../src/app/run/[id]/page.tsx");
  const {id,policy}=await import("./collaboration-automation-fixtures.mjs");
  const agent={name:"Runtime Agent",id:id(3),slug:"private-runtime",connection_mode:"runtime",visibility:"private"};
  const run="/api/v1/runs/"+id(2);
  for(const mode of ["on","finishing","disabled"]){
    expireFeatureCache();
    const calls=recordFetch(c=>{
      if(c.path.endsWith("openlinker.json"))return json({features:{work_items:"off",agent_sharing:"off",work_extensions_v1:{interactions:mode}}});
      if(c.path.endsWith("/interaction-policy"))return json(policy);
      if(c.path.includes("/creator/agents/"))return json(agent);
      if(c.path===run)return json({run_id:id(2),status:"succeeded",agent_id:id(3)});
      if(c.path===run+"/interactions")return json({items:[{id:id(4),kind:"question",status:"ineffective",deadline:"2027-01-01T00:00:00Z"}]});
      return json({items:[]});
    });
    const settings=await render(t,await Settings({params:Promise.resolve({id:agent.slug})}));
    const detail=await render(t,await Run({params:Promise.resolve({id:id(2)})}));
    if(mode==="disabled"){
      assert.ok(!calls.some(c=>c.path.endsWith("/interactions")||c.path.endsWith("/interaction-policy")));
      assert.ok(!detail.querySelector('a[href="/my/agent-requests"]'));
      assert.doesNotMatch(settings.textContent,/Approval policies/);
    } else {
      assert.ok(calls.some(c=>c.path==="/api/v1/creator/agents/"+agent.id+"/interaction-policy"));
      assert.ok(calls.some(c=>c.path===run+"/interactions"));
      assert.match(settings.textContent,/Approval policies/);
      assert.equal(settings.textContent.includes("Enable interaction policy"), mode==="on");
      assert.equal(settings.textContent.includes("Disable interaction policy"), mode==="finishing");
      assert.ok(detail.querySelector('a[href="/my/agent-requests"]'));
      assert.ok(detail.textContent.includes(id(4)));
      assert.ok(!calls.some(c=>c.path.endsWith("/capabilities")||c.path==="/api/v1/interactions"));
    }
  }
});

test("settings offers the collaboration exit only while work items are on or draining",async t=>{
  const {default:Settings}=await import("../src/app/settings/page.tsx");
  const {default:UserTokens}=await import("../src/app/settings/user-tokens/page.tsx");
  const pages=[()=>Settings({searchParams:Promise.resolve({})}),()=>UserTokens()];
  for(const open of pages)for(const mode of ["on","drain","off","unavailable"]){
    expireFeatureCache();
    recordFetch(c=>{
      if(c.path.endsWith("openlinker.json"))return mode==="unavailable"?json({},503):json({features:{agent_sharing:"on",work_items:mode}});
      return json({items:[],total:0});
    });
    const host=await render(t,await open());
    const links=[...host.querySelectorAll("aside nav a")].map(a=>a.getAttribute("href"));
    assert.ok(links.includes("/settings?tab=security")&&links.includes("/settings/user-tokens"));
    assert.equal(links.includes("/my/collaboration-access"),mode==="on"||mode==="drain",mode);
  }
});
