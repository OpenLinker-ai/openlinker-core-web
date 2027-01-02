import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { loadSources, json, ticket, fixture } from "./collaboration-harness.mjs";
import {
  attachmentReceipt, id, page, item, session, sessionRow, turn, flow, flowRow, flowReceipt, gate, plan, period, roster, member, future, question,
} from "./collaboration-automation-fixtures.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.automationLogin;",
  "next/link": 'import React from "react"; export default ({prefetch,children,...props})=>React.createElement("a",props,children);',
  "next/navigation": 'export const useRouter=()=>({push(){},replace(){},refresh(){}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);',
});
const dom = new JSDOM("<!doctype html><html><body></body></html>",{url:"https://example.test/my/collaboration",pretendToBeVisual:true});
for (const key of ["window","self","document","location","history","navigator","HTMLElement","HTMLInputElement","HTMLTextAreaElement","Event","MouseEvent","FormData","sessionStorage","localStorage"]) {
  Object.defineProperty(globalThis,key,{configurable:true,value:dom.window[key]});
}
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const { act, createElement:h }=await import("react");
const { createRoot }=await import("react-dom/client");
const { WorkProvider, useWork }=await import("@/components/collaboration/context");
const { WorkApp }=await import("@/components/collaboration/app");
const { ExtensionItem, ExtensionHome }=await import("@/components/collaboration/extensions/index");
const { automationCommands }=await import("@/lib/collaboration/extensions/automation/index");
const { WorkClient, checkReceipt, routeOf }=await import("@/lib/collaboration/client");
const prefix="/api/v1/collaboration";
const account={data:{jwt:"test-user",user:{id:id(60)}},status:"authenticated"};
const button=(host,label)=> {
  const target=[...host.querySelectorAll("button")].find(row=>row.textContent.trim()===label);
  assert.ok(target,label+" missing in "+host.textContent);
  return target;
};
const click=(host,label)=>act(async()=>button(host,label).click());
const control=(host,label)=> {
  const field=[...host.querySelectorAll("input,select,textarea")].find(row=>row.labels?.[0]?.textContent.trim().startsWith(label));
  assert.ok(field,label+" missing in "+host.textContent);
  return field;
};
const enter=(host,label,value)=>act(async()=>{
  const field=control(host,label);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value").set.call(field,value);
  field.dispatchEvent(new Event("input",{bubbles:true}));
});
function Reload() {
  const { refresh }=useWork();
  return h("button",{onClick:refresh,type:"button"},"Refresh workspace");
}
async function exercise({features,api,steps,make,actions=Object.keys(automationCommands)}) {
  const original=globalThis.fetch;
  const discovery=prefix+"/next/capabilities?schema=2";
  const {calls,sender}=fixture(call=>{
    if(call.path===discovery) return json({code:"not_found"},404);
    if(call.path==="/.well-known/openlinker.json") return json({features:{work_items:"on",work_extensions_v1:features}});
    const path=call.path.startsWith(prefix)?call.path.slice(prefix.length):call.path;
    if(path==="/capabilities") return json({
      schema:1,account_ref:id(60),deployment:"sandbox",mode:"on",features:["items",...Object.keys(features)],
      allowed_actions:actions,intent_window:"current-window",window_expires_at:future,
    });
    if(path.startsWith("/actions?")) return json({...page(),unresolved_groups:0,visible_groups:0,visible_actions:0,
      snoozed_groups:0,snoozed_actions:0,checked_at:future,refresh_available:false});
    if(path==="/operations" && call.method==="POST") return json({
      ...ticket,intent_id:call.body.intent_id,kind:call.body.kind,key:"first-write",
    },201);
    return api(path,call);
  });
  globalThis.fetch=sender;
  globalThis.automationLogin=account;
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const render=()=>act(async()=>root.render(make?.()??h(WorkApp,{locale:"en",view:"list"})));
  try {
    await render();
    await steps({host,calls,render});
    assert.equal(localStorage.length+sessionStorage.length,0);
    assert.equal(host.querySelectorAll("form form").length,0);
    for(const call of calls.filter(c=>!c.path.startsWith("/.well-known"))) {
      assert.equal(call.headers.get("Authorization"),"Bearer test-user");
      assert.equal(call.cache,"no-store");
      assert.equal(call.redirect,"error");
      if(call.path===discovery) {
        assert.equal(call.method,"GET");
        assert.equal(call.body,undefined);
        assert.equal(call.headers.get("X-Collaboration-Schema"),"2");
        assert.equal(call.headers.has("Idempotency-Key"),false);
        assert.equal(call.referrerPolicy,"strict-origin");
      } else {
        assert.equal(call.headers.get("X-Collaboration-Schema"),call.headers.has("Idempotency-Key")?"1":null,call.path);
        assert.equal(call.referrerPolicy,"no-referrer",call.path);
      }
      assert.equal(call.credentials,"omit");
    }
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    globalThis.fetch=original;
  }
}
const receipt=(kind,result,status=200)=>json({
  schema:1,kind,op_ref:ticket.op_ref,replayed:false,state:"committed",result,
},status);
function verify(calls,kind,method,path,condition,target,input) {
  const writes=calls.filter(c=>c.method!=="GET");
  assert.equal(writes.length,2);
  const [issue,command]=writes;
  assert.equal(issue.path,prefix+"/operations");
  assert.equal(issue.method,"POST");
  assert.match(issue.body.intent_id,/^current-window\.[\da-f-]{36}$/);
  assert.deepEqual(issue.body,{schema:1,kind,condition,target,input,intent_id:issue.body.intent_id});
  assert.equal(command.path,prefix+path);
  assert.equal(command.method,method);
  assert.equal(command.headers.get("if-match"),condition?'"'+condition+'"':null);
  assert.equal(command.headers.get("idempotency-key"),"first-write");
  assert.equal(command.headers.get("x-collaboration-schema"),"1");
  assert.deepEqual(command.body,input);
}

test("WorkApp accepts exactly one distinct session resend without a recovery read or a replay",async()=>{
  let committed=false;
  const sessionPath="/sessions/"+session.session_id;
  const resend=sessionPath+"/turns/"+turn.turn_id+"/resend";
  const result={session_id:session.session_id,turn_id:id(95)};
  await exercise({features:{sessions:"on"},api:path=>{
    if(path==="/sessions") return json(page(sessionRow));
    if(path==="/session-invitations") return json(page());
    if(path===sessionPath) return json(committed?{...session,turns:[turn,{ ...turn,turn_id:id(95),output:"New response" }]}:session);
    if(path===resend) {
      committed=true;
      return receipt("session.resend",result,201);
    }
    return json({},404);
  },steps:async({host,calls})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    await click(host,"Resend");
    await click(host,"Confirm new turn");
    assert.ok(!calls.some(c=>c.path===prefix+"/operations/"+ticket.op_ref));
    assert.doesNotMatch(host.textContent,/Check the original operation/);
    assert.match(host.textContent,/New response/);
    assert.ok(!host.querySelector('[role="alert"]'),host.textContent);
    verify(calls,"session.resend","POST",resend,null,{session_id:session.session_id,turn_id:turn.turn_id},{});
  }});
});

test("the current executor confirms the selected gated input through ExtensionItem and sees a running stage",async()=>{
  const path="/items/"+item.item_id+"/flows";
  let active=false;
  await exercise({features:{sessions:"on",flows:"on"},
    make:()=>h(WorkProvider,{locale:"en"},h(ExtensionItem,{item})),api:p=>{
      const row=active?{...flowRow,version:10,status:"running"}:flowRow;
      if(p===path) return json(page(row));
      if(p===path+"/"+flow.flow_id) return json(active?{...flow,...row,allowed_actions:["flow.pause","flow.cancel"],
        stages:[flow.stages[0],{...flow.stages[1],status:"running",run_id:id(95),gate:{...flow.stages[1].gate,status:"consumed",version:5}}]}:flow);
      if(p==="/gates/"+gate.gate_id+"/confirm") {
        active=true;
        return receipt("gate.confirm",flowReceipt);
      }
      return json({},404);
    },steps:async({host,calls})=>{
      await click(host,"View stages");
      await act(async()=>control(host,"I verified the input and current version").click());
      await click(host,"Confirm and start");
      assert.match(host.textContent,/Running/);
      assert.doesNotMatch(host.textContent,/Confirm and start/);
      verify(calls,"gate.confirm","POST","/gates/"+gate.gate_id+"/confirm","G4",{gate_id:gate.gate_id},
        {lead_term:id(19),generation:3,plan_revision:2});
    }});
});

test("period and template revisions survive the real client and a new manual run increments the verified count",async()=>{
  const path="/plans/"+plan.plan_id;
  const day=new Date().toISOString().slice(0,10);
  const row={ ...period,period_key:day,starts_at:day+"T00:00:00Z",ends_at:new Date(Date.now()+86400000).toISOString() };
  await exercise({features:{plans:"on"},api:(p,c)=>{
    if(p==="/plans?view=mine") return json(page(plan));
    if(p===path) return json(plan);
    if(p===path+"/periods") return json(page(row));
    if(p===path+"/periods/"+day+"/manual") {
      row.revision="K4";
      row.manual_count=2;
      row.manual_remaining=1;
      return receipt("plan.manual",{plan_id:plan.plan_id,period_key:day,manual_id:c.body.manual_id,revision:"K4",manual_count:2},201);
    }
    return json({},404);
  },steps:async({host,calls})=>{
    await click(host,"Schedules");
    await click(host,"Daily review");
    await click(host,"Periods");
    await click(host,"Run again");
    await enter(host,"Reason","Recompute");
    await click(host,"Confirm another run");
    assert.match(host.textContent,/Manual runs 2/);
    assert.match(host.textContent,/Remaining 1/);
    const manualId=calls.find(c=>c.path.endsWith("/manual")).body.manual_id;
    assert.match(manualId,/^[0-9a-f-]{36}$/);
    verify(calls,"plan.manual","POST",path+"/periods/"+day+"/manual","K3",{plan_id:plan.plan_id,period_key:day},
      {manual_id:manualId,seen_count:1,reason:"Recompute"});
    assert.ok(host.querySelector('a[href="/my/collaboration/'+period.item_id+'"]'));
  }});
});

test("a finishing roster permits departure but cannot be transferred or expanded through the normal work entry",async()=>{
  let ended=false;
  const path="/rosters/"+roster.roster_id;
  const leave=path+"/members/"+roster.membership_id+"/leave";
  await exercise({features:{rosters:"finishing"},api:p=>{
    if(p==="/rosters?view=mine") return json(ended?page():page({...roster,role:"member"}));
    if(p===path+"/members") return json(page(member));
    if(ended && p==="/roster-events/"+id(97)) return json({event_ref:id(97),kind:"leave",status:"ended",at:"2026-12-27T03:00:00Z"});
    if(p===leave) {
      ended=true;
      return receipt("roster.leave",{outcome:"ended",event_ref:id(97)});
    }
    return json({},404);
  },steps:async({host,calls})=>{
    await click(host,"Rosters");
    await click(host,"Design");
    assert.doesNotMatch(host.textContent,/Invite person|New roster|Transfer maintenance|Close roster/);
    await click(host,"Leave roster");
    await click(host,"Confirm leaving");
    assert.ok(host.textContent.includes(id(97)));
    await click(host,id(97));
    assert.match(host.textContent,/Left roster or declined invitation/);
    assert.equal(calls.filter(c=>c.path===prefix+"/roster-events/"+id(97) && c.method==="GET").length,1);
    assert.ok(!calls.some(c=>c.path.endsWith("/stats")));
    verify(calls,"roster.leave","POST",leave,"R7",{roster_id:roster.roster_id,membership_id:roster.membership_id},{});
  }});
});

test("an unchanged private prompt preserves in-progress typing across routine refresh and disappears on revocation",async()=>{
  let unavailable=false;
  await exercise({features:{interactions:"on"},make:()=>h(WorkProvider,{locale:"en"},h(Reload),h(ExtensionHome)),
    api:p=>p==="/api/v1/interactions"?json({items:[question]}):unavailable?json({},404):json(question),
    steps:async({host,calls})=>{
      await click(host,"Agent requests");
      await click(host,"Review question");
      await enter(host,"Your answer","In progress");
      await click(host,"Refresh workspace");
      assert.equal(control(host,"Your answer").value,"In progress");
      unavailable=true;
      await click(host,"Refresh workspace");
      assert.doesNotMatch(host.textContent,/Which tests|In progress|Send answer/);
      assert.ok(!host.querySelector("textarea"));
      assert.ok(calls.every(call=>call.method==="GET"));
    }});
});

test("all automation routes are active in WorkClient and reject a missing scope, mismatched object and replayed invitation secret",async()=>{
  for(const [kind,rule] of Object.entries(automationCommands)) {
    const target=Object.fromEntries([...rule.path.matchAll(/\{([a-z_]+)\}/g)].map(([,key],i)=>[key,key==="period_key"?"2026-12-27":id(70+i)]));
    const command={kind,target,condition:rule.condition?rule.condition+"3":null,input:{}};
    const route=routeOf(command);
    assert.equal(route.method,kind==="plan.edit"?"PATCH":"POST");
    assert.ok(!route.path.includes("{"));
    assert.throws(()=>routeOf({...command,target:{...target,unknown:"x"}}));
    assert.throws(()=>routeOf({...command,condition:command.condition===null?"J2":null}));
  }
  const command={kind:"session.invite",target:{session_id:session.session_id},condition:"S5",input:{role:"observer",share_history:true}};
  const result={session_id:session.session_id,member_id:id(79),version:"G1"};
  const old={schema:1,op_ref:"SESSION",kind:command.kind,state:"committed",replayed:true,result};
  assert.ok(checkReceipt(200,old,command,old.op_ref));
  assert.throws(()=>checkReceipt(200,{...old,result:{...result,fragment:"x".repeat(43)}},command,old.op_ref));
  assert.throws(()=>checkReceipt(200,{...old,result:{...result,session_id:id(62)}},command,old.op_ref));
  const client=new WorkClient({jwt:"test-user",window:"current-window",sender:async()=>json({ ...flowReceipt,generation:9 })});
  await assert.rejects(client.send({kind:"gate.confirm",target:{gate_id:id(10)},condition:"G4",input:{}}));
});

test("WorkApp downloads only a complete authenticated file, rejecting a partial status, mismatched length or malformed type",async t=>{
  const hrefs=[], saved=[];
  t.mock.method(URL,"createObjectURL",blob=>{hrefs.push(blob);return "blob:session-local";});
  t.mock.method(dom.window.HTMLAnchorElement.prototype,"click",function(){saved.push([this.href,this.download]);});
  const path="/sessions/"+session.session_id;
  const binary=path+"/turns/"+turn.turn_id+"/files/"+turn.files[0].file_id;
  const valid="application/octet-stream";
  const responses=[[206,valid,"3"],[200,valid,"2"],[200,valid+"-extra","3"],[200,valid,"3"]];
  await exercise({features:{sessions:"on"},api:(p,call)=>{
    if(p==="/sessions") return json(page(sessionRow));
    if(p==="/session-invitations") return json(page());
    if(p===path) return json(session);
    if(p===binary) {
      assert.equal(call.headers.get("Accept"),valid);
      const [status,type,length]=responses.shift();
      return new Response(Uint8Array.from([255,0,17]),{status,headers:{"Content-Type":type,"Content-Length":length}});
    }
    return json({},404);
  },steps:async({host,calls})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    for(let i=0;i<3;i++) {
      await click(host,"Download · test.txt");
      assert.match(host.textContent,/Download unavailable/);
      assert.equal(saved.length,0);
      assert.equal(hrefs.length,0);
    }
    await click(host,"Download · test.txt");
    assert.doesNotMatch(host.textContent,/Download unavailable/);
    assert.deepEqual(saved,[["blob:session-local","test.txt"]]);
    assert.equal(hrefs[0].type,valid);
    assert.deepEqual([...new Uint8Array(await hrefs[0].arrayBuffer())],[255,0,17]);
    assert.equal(calls.filter(c=>c.path===prefix+binary).length,4);
  }});
});

test("WorkApp sends an owner message with fresh attachments only after reviewing the exact file list and text",async()=>{
  const path="/sessions/"+session.session_id;
  const messages=path+"/messages";
  const files=[new File(["abc"],"sample-1.txt"),new File(["def"],"sample-2.txt")];
  const uploads=files.map((_,i)=>attachmentReceipt(i+1));
  let sent=false;
  await exercise({features:{sessions:"on"},api:(p,call)=>{
    if(p==="/sessions") return json(page(sessionRow));
    if(p==="/session-invitations") return json(page());
    if(p===path) return json(sent?{...session,turns:[turn,{...turn,turn_id:id(97),input:"Review both",output:"Received",files:[]}]}:session);
    if(p.startsWith("/api/v1/attachments?filename=")) {
      const index=files.findIndex(file=>file===call.body);
      assert.ok(index>=0);
      return json(uploads[index],201);
    }
    if(p===messages) {
      sent=true;
      return receipt("session.send",{session_id:session.session_id,turn_id:id(97)},201);
    }
    return json({},404);
  },steps:async({host,calls})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    const field=control(host,"Attach files");
    assert.ok(field.multiple);
    Object.defineProperty(field,"files",{configurable:true,value:files});
    await act(async()=>field.dispatchEvent(new Event("change",{bubbles:true})));
    await enter(host,"New message","Review both");
    await click(host,"Send message");
    assert.match(host.textContent,/sample-1.txt/);
    assert.match(host.textContent,/sample-2.txt/);
    assert.match(host.textContent,/Review both/);
    assert.match(host.textContent,/members/i);
    assert.ok(calls.every(c=>c.method==="GET"));
    await click(host,"Send and run");
    assert.match(host.textContent,/Received/);
    assert.doesNotMatch(host.innerHTML,/api\/v1\/attachments|sample-1.txt|sample-2.txt|a{50}|b{50}/);
    assert.equal(calls.filter(c=>c.path.startsWith("/api/v1/attachments?")).length,2);
    verify(calls.filter(c=>!c.path.startsWith("/api/v1/attachments?")),"session.send","POST",messages,null,
      {session_id:session.session_id},{text:"Review both",reference:null,file_urls:uploads.map(upload=>upload.url)});
  }});
});
