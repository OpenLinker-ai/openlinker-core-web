import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { loadSources, review, accepted, ticket, examplePage, fixture, json, time } from "./collaboration-harness.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.workSession; export const signOut=async request=>{globalThis.signOutRequest=request};",
  "@/hooks/use-api": "export const useApi=()=>({fetch:globalThis.cliRequest});",
  "next/link": 'import React from "react"; export default ({prefetch,children,...props})=>React.createElement("a",props,children);',
  "next/navigation": "export const notFound=()=>{throw Error('not-found')};export const useRouter=()=>({push:href=>{globalThis.destination=href},replace:href=>{globalThis.destination=href},refresh:()=>{}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);export const redirect=href=>{throw Error('redirect:'+href)};",
  "@/lib/auth": "export const auth=async()=>globalThis.workSession.data;",
  "@/lib/i18n-server": "export const getLocale=async()=>'en';",
  "@/components/layout/topbar": "export const Topbar=()=>null;",
  "@/components/my/workspace-switcher": "export const MyWorkspaceSwitcher=()=>null;",
});
const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "https://web.example.test/my/collaboration", pretendToBeVisual: true });
for (const key of ["window","self","document","location","history","navigator","HTMLElement","HTMLInputElement","MouseEvent","Event","FormData","sessionStorage","localStorage"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CLIAuthorize } = await import("@/components/auth/cli-authorize");
const { WorkProvider } = await import("@/components/collaboration/context");
const { ReviewPanel } = await import("@/components/collaboration/delivery");
const { WorkApp } = await import("@/components/collaboration/app");
const { AgentInvite } = await import("@/components/collaboration/sharing");
const active = { data: { jwt:"auth", user:{ id:"self" } }, status:"authenticated" };
const anon = { data:null, status:"unauthenticated" };
const manifest = { features:{ work_items:"on", work_notices_v1:true, agent_sharing:"on" } };
const caps = { schema:1, account_ref:"self", deployment:"example", mode:"on", features:["items","notices"], allowed_actions:["item.create","review.decide","offer.apply"], intent_window:"window", window_expires_at:"2099-01-01T00:00:00Z" };
const btn = (host,label) => {
  const found = [...host.querySelectorAll("button")].find(button => button.textContent.trim() === label);
  assert.ok(found, label + " missing in " + host.textContent);
  return found;
};
const click = (node) => act(async()=>node.click());
const submit = (form) => act(async()=>form.dispatchEvent(new Event("submit", { bubbles:true, cancelable:true })));
const useFetch = (fn) => {
  const { sender,calls } = fixture((call,n) => {
    if (call.path.endsWith("/openlinker.json")) return json(manifest);
    if (call.path.endsWith("/capabilities")) return json(caps);
    return fn(call,n);
  });
  globalThis.fetch=sender;
  return calls;
};
async function mount(make,run) {
  const host = document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  const render=()=>act(async()=>root.render(make()));
  try {
    await render();
    await run(host,render);
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    sessionStorage.clear();
    localStorage.clear();
    globalThis.workSession=active;
    history.replaceState(null,"","/my/collaboration");
  }
}
globalThis.workSession=active;

test("expired logins and server-rendered detail redirects keep private references out of authentication URLs",async t=>{
  const {SessionExpiryGuard}=await import("@/components/auth/session-expiry-guard");
  const {workPage}=await import("@/components/collaboration/frame");
  const {safeAuthCallback}=await import("@/components/auth/callback-url");
  t.after(()=>{delete globalThis.signOutRequest; globalThis.workSession=active;});
  for(const [path,expected] of [
    ["/my/collaboration/itemkey?delivery=ref","/my/collaboration"],
    ["/my/collaboration?inclusion=ref","/my/collaboration"],
    ["/my/agent-requests?request=ref","/my/agent-requests"],
    ["/hub/agents/agentkey/collaborators?key=ref","/hub/agents"],
    ["/hub/shared?invite=ref","/hub/shared"],
    ["/my/collaboration-access?term=ref","/my/collaboration-access"],
    ["/hub/agents/agentkey/settings?tab=limits","/hub/agents/agentkey/settings?tab=limits"],
  ]) {
    assert.equal(safeAuthCallback(path),expected);
    for(const page of [path,"/login?callbackUrl="+encodeURIComponent(path)]){
      globalThis.workSession=active;
      delete globalThis.signOutRequest;
      history.replaceState(null,"",page);
      await mount(()=>h(SessionExpiryGuard),async()=>{
        const to=new URL(globalThis.signOutRequest.callbackUrl,location.origin);
        assert.equal(to.searchParams.get("callbackUrl"),expected);
      });
    }
  }
  globalThis.workSession=anon;
  await assert.rejects(()=>workPage({review:"Q2"},"itemkey"), /redirect:\/login\?callbackUrl=%2Fmy%2Fcollaboration$/);
});

test("CLI shows the exact shared grants, returns digest only on approval, and drops an obsolete review",async()=>{
  for (const change of [false,true]) {
    const calls=[];
    globalThis.cliRequest=async(path,options)=>{
      calls.push(options.body);
      if(path.endsWith("/request")) return {
        user_code:"ABCD-EFGH",scopes:["shared-agents:run"],token_lifetime_days:30,redirect_uri:"",instance_url:"https://web.example.test",
        collaboration_grants:[{id:"G",version:3,agent_id:"A",name:"Private tools",role:"caller"}],
        collaboration_digest:"D1",
      };
      if(change)throw Object.assign(new Error("changed"),{code:"COLLABORATION_CHANGED"});
      return {status:"approved",redirect_uri:""};
    };
    await mount(()=>h(CLIAuthorize,{initialCode:"ABCDEFGH",account:"self",locale:"en"}),async host=>{
      await submit(host.querySelector("form"));
      assert.match(host.textContent,/Private tools/);
      assert.doesNotMatch(host.textContent,/shared-agents:run/);
      await click(host.querySelector("input[type=checkbox]"));
      await click(btn(host,"Allow sign-in"));
      assert.deepEqual(calls[1],{user_code:"ABCD-EFGH",approve:true,collaboration_digest:"D1"});
      if(change) {
        assert.ok(host.querySelector('[role="alert"]'));
        assert.ok(host.querySelector("form"));
        assert.doesNotMatch(host.textContent,/Private tools/);
      }
    });
  }
});

test("direct control access ignores closed discovery and rechecks one exact role before ending it",async()=>{
  const row={ item_code:"IT7",term_code:"TC7",slot:"R1",started_at:time,term_ref:"TR",term_version:1,authority:"self" };
  let ended=false;
  const { sender,calls }=fixture((call)=>{
    if(call.path.includes("/access/terms") && call.method==="GET") return json({
      ...examplePage,items:ended?[]:[row],schema:1,account_ref:"self",deployment:"example",intent_window:"window",window_expires_at:caps.window_expires_at,
    });
    if(call.path.endsWith("/access/operations"))return json({ ...ticket,kind:"access.end",intent_id:call.body.intent_id,key:"once" },201);
    if(call.path.endsWith("/access/terms/TR/end")) {
      ended=true;
      return json({...accepted,kind:"access.end",result:{outcome:"ended"}});
    }
    return json({},404);
  });
  globalThis.fetch=sender;
  await mount(()=>h(WorkApp,{locale:"zh",view:"access"}),async host=>{
    assert.match(host.textContent,/IT7/);
    assert.match(host.textContent,/TC7/);
    assert.ok(calls.every(c=>c.path.includes("/collaboration/access/")));
    await click(btn(host,"结束任期"));
    assert.equal(ended,false);
    await click(btn(host,"确认结束此任期"));
    assert.equal(ended,true);
    const command=calls.find(c=>c.path.endsWith("/TR/end"));
    assert.equal(command.headers.get("if-match"),'"T1"');
    assert.deepEqual(command.body,{authority:"self",reason_code:"leave"});
  });
});

test("review by keyboard requires all criteria, submits one bound version and clears checks on a different review",async()=>{
  let current=review;
  const calls=useFetch(call=>{
    if(call.path.endsWith("/operations")) return json({...ticket,intent_id:call.body.intent_id,key:"once"},201);
    if(call.path.endsWith("/decision")) return json(accepted);
    return json({},404);
  });
  await mount(()=>h(WorkProvider,{locale:"zh"},h(ReviewPanel,{review:current})),async(host,render)=>{
    assert.match(host.textContent,/仓 C 完成复测/);
    assert.ok(btn(host,"签收 V2").disabled);
    const checks=[...host.querySelectorAll('input[type="checkbox"]')];
    assert.equal(checks.length,2);
    await click(checks[0]);
    assert.ok(btn(host,"签收 V2").disabled);
    await click(checks[1]);
    await click(btn(host,"签收 V2"));
    const command=calls.find(c=>c.path.endsWith("/reviews/Q2/decision"));
    assert.deepEqual(command.body.decision,{outcome:"accepted",criterion_ids:["K1","K2"],reason:null});
    current={...review,review_id:"Q3",base:{...review.base,version:3,delivery_id:"D3"}};
    await render();
    assert.ok(btn(host,"签收 V3").disabled);
    assert.ok([...host.querySelectorAll('input[type="checkbox"]')].every(c=>!c.checked));
  });
});

test("a change of review outcome retires the old action and only submits the newly confirmed outcome",async()=>{
  const calls=useFetch(call=>{
    if(call.path.endsWith("/operations")) return json({...ticket,intent_id:call.body.intent_id,key:"once"},201);
    if(call.path.endsWith("/decision")) return json(accepted);
    return json({},404);
  });
  await mount(()=>h(WorkProvider,{locale:"zh"},h(ReviewPanel,{review})),async host=>{
    const initial=btn(host,"签收 V2");
    const choose=async mode=>click(host.querySelector('input[type="radio"][value="'+mode+'"]'));
    await choose("changes_requested");
    const revise=btn(host,"退修 V2");
    assert.equal(initial.isConnected,false);
    assert.equal(revise.getAttribute("aria-label"),"退修 V2");
    assert.ok(revise.disabled);
    await click(host.querySelector('input[type="checkbox"]'));
    await change(host.querySelector("textarea"),"请补数量单位");
    assert.equal(revise.disabled,false);
    await click(initial);
    await choose("accepted");
    const sign=btn(host,"签收 V2");
    assert.equal(revise.isConnected,false);
    assert.equal(sign.getAttribute("aria-label"),"签收 V2");
    assert.ok(sign.disabled);
    await click(revise);
    assert.ok(!calls.some(c=>c.method==="POST"));
    await choose("changes_requested");
    assert.equal(host.querySelector("textarea").value,"");
    await click(host.querySelector('input[type="checkbox"]'));
    await change(host.querySelector("textarea"),"请补复算");
    await click(btn(host,"退修 V2"));
    const writes=calls.filter(c=>c.path.endsWith("/reviews/Q2/decision"));
    assert.equal(writes.length,1);
    assert.deepEqual(writes[0].body.decision,{outcome:"changes_requested",criterion_ids:["K1"],reason:"请补复算"});
  });
});

test("unknown or failed reads cannot reveal previous data, action counts or a fake empty result",async()=>{
  const calls=useFetch(()=>json({},503));
  await mount(()=>h(WorkApp,{locale:"zh",view:"list"}),async(host,render)=>{
    assert.match(host.textContent,/暂时无法核对/);
    assert.doesNotMatch(host.textContent,/暂无待办|0 条/);
    assert.ok(calls.some(c=>c.path.includes("/actions")));
    globalThis.workSession=anon;
    await render();
    assert.doesNotMatch(host.textContent,/新建事项/);
  });
});

test("old account response is discarded even if the underlying transport does not abort",async()=>{
  let release;
  useFetch(call=>{
    if(call.path.includes("/offers/")) return new Promise(resolve=>{release=()=>resolve(json({
      offer_id:"O-C",version:2,stage:"applied",slot:"R1",expires_at:"2099-01-03T00:00:00Z",applicant_ref:"USER-C",check_code:"OLDSECRET",allowed_actions:["decline"],
    }));});
    return json({},404);
  });
  await mount(()=>h(WorkApp,{locale:"zh",view:"offer",offerId:"O-C"}),async(host,render)=>{
    assert.equal(typeof release,"function");
    globalThis.workSession=anon;
    await render();
    await act(async()=>release());
    assert.doesNotMatch(host.textContent,/OLDSECRET/);
  });
});

test("personal invite fragments never reach callback URLs or the operation history and never apply automatically",async()=>{
  const token="private-once-".repeat(3);
  history.replaceState(null,"","/collaboration/join?other=remove#token="+token);
  const calls=useFetch(()=>json({},404));
  await mount(()=>h(WorkApp,{locale:"zh",view:"join"}),async host=>{
    assert.equal(location.hash,"");
    assert.equal(location.search,"");
    assert.ok(calls.every(c=>c.method!=="POST" && !c.path.includes(token)));
    assert.equal(localStorage.length+sessionStorage.length,0);
    assert.ok(btn(host,"申请加入"));
    assert.doesNotMatch(host.textContent,new RegExp(token));
  });
});

test("P1 is isolated from work items. A signed-out visitor sees no Agent and can only return to a clean invitation path",async()=>{
  const token="private-once-".repeat(3);
  history.replaceState(null,"","/invite#token="+token);
  globalThis.workSession=anon;
  const calls=useFetch(()=>json({},404));
  await mount(()=>h(AgentInvite,{locale:"en"}),async host=>{
    assert.equal(location.hash,"");
    assert.ok(calls.every(c=>c.path.endsWith("/openlinker.json")));
    assert.ok(host.querySelector('a[href*="login"]'));
    assert.ok(!host.innerHTML.includes(token));
  });
});

test("disabled and unknown modes hide write controls without contacting business endpoints",async()=>{
  const {sender,calls}=fixture(()=>json({features:{work_items:"off"}}));
  globalThis.fetch=sender;
  await mount(()=>h(WorkApp,{locale:"en",view:"list"}),async host=>{
    assert.ok(calls.every(c=>c.path.endsWith("/openlinker.json")));
    assert.doesNotMatch(host.textContent,/New item/);
  });
});


test("creation starts as an explicit private draft and never publishes or infers a role",async()=>{
  const calls=useFetch(c=>{
    if(c.path.endsWith("/operations")) return json({...ticket,intent_id:c.body.intent_id,key:"K",kind:"item.create",create_id:"U"},201);
    if(c.path.endsWith("/items")) return json({...accepted,kind:"item.create",result:{item_id:"NEW",revision:"J1",outcome:"created"}},201);
    return json({},404);
  });
  await mount(()=>h(WorkApp,{view:"new",locale:"zh"}),async host=>{
    assert.equal(calls.filter(c=>c.method==="POST").length,0);
    await change(host.querySelector('[name="title"]'),"三仓巡检");
    await change(host.querySelector('[name="criterion"]'),"完整覆盖");
    await click(btn(host,"添加标准"));
    await change(host.querySelectorAll('[name="criterion"]')[1],"复测");
    await submit(host.querySelector("form"));
    const writes=calls.filter(c=>c.method==="POST");
    assert.equal(writes.length,2);
    assert.deepEqual(writes[1].body,{create_id:"U",draft:{title:"三仓巡检",criteria:[{text:"完整覆盖"},{text:"复测"}],due_at:null,due_zone:null,external_ref:null}});
    assert.equal(globalThis.destination,"/my/collaboration/NEW");
  });
});
async function change(node,value){
  assert.ok(node);
  await act(async()=>{
    const setter=Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),"value").set;
    setter.call(node,value);
    node.dispatchEvent(new Event("input",{bubbles:true}));
    node.dispatchEvent(new Event("change",{bubbles:true}));
  });
}

for(const roster of ["independent","two-roles","same-name"])test("the delivery editor renders the authoritative recipients and separately closes each invitation and question "+roster,async()=>{
  const { DeliveryEditor }=await import("@/components/collaboration/delivery");
  const { brief, preview }=await import("./collaboration-harness.mjs");
  const item={item_id:"I",item_code:"IT7",revision:"J15",title:brief.title,brief,brief_ref:"K",roles:["L"],terms:[],allowed_actions:["delivery.preview","delivery.submit"],state:"working",policy:"independent"};
  const work={item_id:"I",revision:"J15",lead_term:"T-B",brief_ref:"K",criteria:brief.criteria,roles_ready:true,may_prepare:true,missing:[],handover:null,blocker:null,last_change:null,allowed_actions:["preview"],next_version:2};
  const expected={...structuredClone(preview),expires_at:"2099-01-01T00:00:00Z"};
  if(roster==="two-roles"){
    expected.confirmation.audience[2].person_ref="PA";
    expected.disclosure.policy="assignable";
    item.policy="assignable";
    delete expected.disclosure.display.PC;
  }
  if(roster==="same-name")expected.disclosure.display.PC="甲";
  const calls=useFetch(c=>{
    if(c.path.endsWith("/operations")) return json({...ticket,kind:c.body.kind,key:"K",intent_id:c.body.intent_id},201);
    if(c.path.endsWith("/previews")) return json({...accepted,kind:"delivery.preview",result:expected},201);
    if(c.path.endsWith("/deliveries")) return json({...accepted,kind:"delivery.submit",result:{item_id:"I",revision:"J16",delivery_id:"D2",version:2,review_id:"Q2"}},201);
    return json({},404);
  });
  await mount(()=>h(WorkProvider,{locale:"zh"},h(DeliveryEditor,{item,work})),async host=>{
    await change(host.querySelector('[name="summary"]'),preview.disclosure.summary);
    for(const [index,f] of preview.disclosure.findings.entries()){
      await change(host.querySelectorAll('[name="finding"]')[index],f.result);
      await change(host.querySelectorAll('[name="evidence"]')[index],f.evidence);
      if(f.evidence_ref) await change(host.querySelectorAll('[name="evidence_ref"]')[index],f.evidence_ref);
    }
    await click(btn(host,"预览交付"));
    for(const label of [...Object.values(expected.disclosure.display),"CO-7","W1"])assert.ok(host.textContent.includes(label),host.textContent);
    const confirm=host.querySelector('[data-action="submit-delivery"]');
    const names=roster==="independent"?"甲, 乙, 丙":roster==="two-roles"?"甲, 乙":"甲, 乙, 甲";
    assert.equal(confirm.textContent.trim(),"提交 V2 · "+names);
    assert.deepEqual([...host.querySelectorAll(".cw-inset > strong")].map(el=>el.textContent).filter(name=>["甲","乙","丙"].includes(name)),roster==="independent"?["甲","乙","丙"]:["甲","乙","甲"]);
    assert.ok(confirm.disabled);
    for(const node of host.querySelectorAll('input[type="checkbox"]'))await click(node);
    assert.equal(confirm.disabled,false);
    await click(confirm);
    const final=calls.find(c=>c.path.endsWith("/deliveries"));
    assert.deepEqual(final.body.confirmation,expected.confirmation);
    assert.equal(final.body.disclosure,undefined);
    assert.deepEqual(final.body.draft.findings,preview.disclosure.findings);
  });
});


test("owner invitation uses exact revision, replacement ID and current term, exposing no token outside the new fragment",async()=>{
  const { Members }=await import("@/components/collaboration/members");
  const owner={slot:"O",term_id:"T-A",term_version:1,term_code:"TC-A",mine:true,person_ref:"A",display_name:"甲",started_at:time};
  const member={...owner,slot:"L",term_id:"T-B",term_code:"TC-B",mine:false,person_ref:"B",display_name:"乙"};
  const current={offer_id:"O1",version:2,slot:"L",stage:"applied",expires_at:"2099-01-03T00:00:00Z",closure_ref:"C1",applicant_ref:"USER-C",check_code:"123456"};
  const item={item_id:"I",state:"working",revision:"J2",item_code:"IT7",roles:["O"],terms:[owner,member],allowed_actions:["offer.issue","offer.verify","offer.revoke","term.end"]};
  const calls=useFetch(call=>{
    if(call.path.endsWith("/staffing"))return json({item_id:"I",revision:"J2",owner_term:"T-A",terms:item.terms,slots:["L"],offers:[current]});
    if(call.path.endsWith("/operations"))return json({...ticket,kind:call.body.kind,intent_id:call.body.intent_id,key:"once"},201);
    if(call.path.endsWith("/offers"))return json({...accepted,kind:"offer.issue",result:{item_id:"I",revision:"J3",offer_id:"O2",version:1,expires_at:"2099-01-03T00:00:00Z",fragment:"one-time-token"}},201);
    return json({},404);
  });
  await mount(()=>h(WorkProvider,{locale:"zh"},h(Members,{item})),async host=>{
    assert.match(host.textContent,/USER-C/);
    assert.match(host.textContent,/123456/);
    assert.ok(btn(host,"核对申请").disabled);
    await click(btn(host,"撤旧重发"));
    await click(btn(host,"确认撤旧重发"));
    const submit=calls.find(c=>c.path.endsWith("/offers")&&c.method==="POST");
    assert.deepEqual(submit.body.replace,{offer_id:"O1",version:2});
    assert.deepEqual(submit.body.incumbent,{term_id:"T-B",term_version:1});
    assert.equal(submit.headers.get("if-match"),'"J2"');
    assert.equal(host.querySelector("input[readonly]").value,"https://web.example.test/collaboration/join#token=one-time-token");
    assert.equal(localStorage.length+sessionStorage.length,0);
  });
});

test("invited Agent application previews with POST and requires consent, disposes of the fragment after an explicit apply",async()=>{
  const token="private-once-".repeat(3);
  history.replaceState(null,"","/invite#token="+token);
  const calls=useFetch(c=>{
    if(c.path.endsWith("/preview"))return json({agent_id:"A",name:"Demo shared Agent",slug:"demo",role:"caller",expires_at:"2099-01-02T00:00:00Z"});
    if(c.path.endsWith("/apply"))return json({id:"G",agent_id:"A",role:"caller",status:"pending",version:2,short_code:"123456",created_at:time,expires_at:"2099-01-02T00:00:00Z"});
    return json({},404);
  });
  await mount(()=>h(AgentInvite,{locale:"zh"}),async host=>{
    assert.equal(location.hash,"");
    assert.match(host.textContent,/Demo shared Agent/);
    assert.ok(btn(host,"提交申请").disabled);
    await click(host.querySelector("input[type=checkbox]"));
    await click(btn(host,"提交申请"));
    assert.match(host.textContent,/123456/);
    for(const call of calls.filter(c=>!c.path.endsWith("/openlinker.json"))){
      assert.equal(call.method,"POST");
      assert.equal(call.body.token,token);
      assert.ok(!call.path.includes(token));
    }
    assert.equal(sessionStorage.length,0);
  });
});


test("answer from the private link stays on the original question and sends the exact two roles and version",async()=>{
  const { brief }=await import("./collaboration-harness.mjs");
  const owner={slot:"O",term_id:"T-A",term_version:1,term_code:"TC-A",mine:true,person_ref:"A",display_name:"甲"};
  const lead={...owner,slot:"L",term_id:"T-B",term_code:"TC-B",mine:false,person_ref:"B",display_name:"乙"};
  const item={item_id:"I",item_code:"IT7",revision:"J15",title:brief.title,due_at:brief.due_at,due_zone:brief.due_zone,brief,brief_ref:"K",roles:["O"],terms:[owner,lead],allowed_actions:["blocker.answer"],state:"working",policy:"independent",mode:"request",review_id:null,frozen:false};
  const blocker={blocker_id:"W",version:2,owner_term:"T-A",lead_term:"T-B",kind:"material",mode:"ask_owner",state:"open",text:"补齐复核材料",answer:null};
  const calls=useFetch(call=>{
    if(call.path.endsWith("/items/I"))return json(item);
    if(call.path.endsWith("/blockers/W"))return json(blocker);
    if(call.path.endsWith("/staffing"))return json({item_id:"I",revision:"J15",owner_term:"T-A",slots:["L","R1"],terms:item.terms,offers:[]});
    if(call.path.endsWith("/operations"))return json({...ticket,intent_id:call.body.intent_id,key:"K",kind:"blocker.answer"},201);
    if(call.path.endsWith("/answer"))return json({...accepted,kind:"blocker.answer",result:{item_id:"I",revision:"J16",blocker_id:"W",version:3,state:"answered"}});
    return json(examplePage);
  });
  await mount(()=>h(WorkApp,{view:"item",itemId:"I",selected:{type:"blocker",id:"W"},locale:"zh"}),async host=>{
    assert.ok(host.textContent.includes("补齐复核材料"));
    await change(host.querySelector('[name="answer"]'),"已备齐");
    await click(btn(host,"答复"));
    const answer=calls.find(c=>c.path.endsWith("/blockers/W/answer"));
    assert.deepEqual(answer.body,{owner_term:"T-A",lead_term:"T-B",blocker_version:2,text:"已备齐"});
    assert.equal(answer.headers.get("if-match"),'"J15"');
    assert.equal(calls.filter(c=>c.path.endsWith("/blockers")).length,0);
  });
});

test("checking a pending operation is read only until the user confirms the exact unused ticket",async()=>{
  const calls=useFetch(c=>{
    if(c.path.includes("/operations?recent=1"))return json({...examplePage,items:[ticket]});
    if(c.path.endsWith("/settle"))return json({...ticket,state:"closed_unused"});
    if(c.path.endsWith("/"+ticket.op_ref))return json(ticket);
    return json({},404);
  });
  await mount(()=>h(WorkApp,{view:"operations",locale:"zh"}),async host=>{
    await click(btn(host,"核对原操作"));
    assert.ok(calls.every(c=>c.method==="GET"));
    await click(btn(host,"核对并结束等待"));
    assert.ok(calls.every(c=>c.method==="GET"));
    await click(host.querySelector('dialog button.cw-danger'));
    assert.equal(calls.filter(c=>c.path.endsWith("/"+ticket.op_ref+"/settle")).length,1);
    assert.ok(host.textContent.includes("已关闭，未执行"));
  });
});

test("server route rejects ambiguous or unsafe work links instead of silently switching the target",async()=>{
  const { workLink }=await import("@/lib/collaboration/routes");
  assert.deepEqual(workLink({offer:"O2"}),{view:"offer",offerId:"O2"});
  assert.deepEqual(workLink({inclusion:"IC"}),{view:"list",inclusionId:"IC"});
  assert.deepEqual(workLink({review:"Q1"},"I"),{view:"item",itemId:"I",selected:{type:"review",id:"Q1"}});
  for(const [params,item] of [[{review:"Q",delivery:"D"},"I"],[{offer:"O",view:"new"}],[{review:["Q","R"]},"I"],[{},"../I"],[{view:"bad"}],[{delivery:"D"}],[{token:"not-allowed"}]]){
    assert.equal(workLink(params,item),null);
  }
});

test("private invitations need both host risk checks and can be switched off without repeating consent",async()=>{
  const { InvitationSetting }=await import("@/components/collaboration/sharing");
  let enabled=false;
  const calls=useFetch(call=>{
    assert.equal(call.path,"/api/v1/creator/agents/A/owner-settings");
    if(call.method==="PUT") enabled=call.body.invitations_enabled;
    return json({agent_id:"A",invitations_enabled:enabled,offline_wait_seconds:10});
  });
  await mount(()=>h(InvitationSetting,{locale:"zh",agentId:"A"}),async host=>{
    const checks=host.querySelectorAll('input[type="checkbox"]');
    assert.equal(checks.length,2);
    await click(checks[0]);
    assert.ok(btn(host,"开启邀请").disabled);
    await click(checks[1]);
    await click(btn(host,"开启邀请"));
    assert.deepEqual(calls.find(c=>c.method==="PUT").body,{invitations_enabled:true,risks_confirmed:true});
    await click(btn(host,"关闭邀请"));
    await click(btn(host,"确认关闭邀请"));
    assert.deepEqual(calls.filter(c=>c.method==="PUT").at(-1).body,{invitations_enabled:false});
    assert.equal(host.querySelectorAll('input:checked').length,0);
  });
});

test("owner compares an unverified email and code, accepts a single current candidate and sees revocation separately",async()=>{
  const { Collaborators }=await import("@/components/collaboration/sharing");
  let grant={id:"G1",agent_id:"A",version:2,status:"pending",role:"manager",applicant:{id:"U1",name:"Team",email:"unverified@example.test"},short_code:"561222",created_at:time,expires_at:"2099-01-02T00:00:00Z"};
  const calls=useFetch(c=>{
    if(c.path.endsWith("/owner-settings"))return json({agent_id:"A",invitations_enabled:true});
    if(c.path.endsWith("/collaborators"))return json({items:[grant]});
    if(c.path.endsWith("/G1/confirm")){grant={...grant,version:3,status:"active"};return json(grant);}
    if(c.path.endsWith("/G1/revoke")){grant={...grant,version:4,status:"revoked",stop_status:"unknown"};return json(grant);}
    return json({},404);
  });
  await mount(()=>h(Collaborators,{locale:"zh",agentId:"A"}),async host=>{
    assert.match(host.textContent,/unverified@example.test/);
    assert.match(host.textContent,/561222/);
    assert.ok(btn(host,"同意申请").disabled);
    await click(host.querySelector("input[data-verify]"));
    await click(btn(host,"同意申请"));
    assert.deepEqual(calls.find(c=>c.path.endsWith("/G1/confirm")).body,{version:2});
    await click(btn(host,"撤销授权"));
    await click(btn(host,"确认撤销授权"));
    assert.deepEqual(calls.find(c=>c.path.endsWith("/G1/revoke")).body,{version:3});
    assert.match(host.textContent,/执行待核实/);
  });
});

test("read-only shared Agent summaries are manager-only and a non-callable Agent offers no run entry",async()=>{
  const { SharedAgents }=await import("@/components/collaboration/sharing");
  const item={id:"A",name:"A private Agent",description:"description",slug:"private",role:"caller",connection_mode:"runtime",grant_id:"G",grant_version:2,can_run:false};
  const calls=useFetch(c=>{
    if(c.path.endsWith("/shared-agents"))return json({items:[item,{...item,id:"B",slug:"manager",role:"manager",grant_id:"F",can_run:true}]});
    if(c.path.endsWith("/B/runs"))return json({items:[{caller_id:"user-2",started_at:time,status:"success",duration_ms:25}]});
    return json({items:[]});
  });
  await mount(()=>h(SharedAgents,{locale:"zh"}),async host=>{
    assert.ok(host.querySelector('a[href="/playground/manager"]'));
    assert.ok(!host.querySelector('a[href="/playground/private"]'));
    await click(btn(host,"运行摘要"));
    assert.match(host.textContent,/user-2/);
    assert.ok(!calls.some(c=>c.path.includes("/A/runs")));
  });
});

test("only signed-in server entries preserve the exact target and the independent control entry works without discovery",async()=>{
  const { default:list }=await import("@/app/my/collaboration/page");
  const { default:detail }=await import("@/app/my/collaboration/[item]/page");
  const { default:control }=await import("@/app/my/collaboration-access/page");
  const { default:join, metadata }=await import("@/app/collaboration/join/page");
  assert.equal(metadata.referrer,"no-referrer");
  globalThis.workSession=anon;
  try {
    const home=e=>decodeURIComponent(e.message)==="redirect:/login?callbackUrl=/my/collaboration";
    await assert.rejects(detail({params:Promise.resolve({item:"I"}),searchParams:Promise.resolve({review:"Q2"})}),home);
    await assert.rejects(list({searchParams:Promise.resolve({offer:"A"})}),home);
    await assert.rejects(control(),e=>decodeURIComponent(e.message).includes("/my/collaboration-access"));
    assert.ok(await join());
  } finally { globalThis.workSession=active; }
  const item=await detail({params:Promise.resolve({item:"I"}),searchParams:Promise.resolve({review:"Q2"})});
  assert.equal(item.props.children.props.itemId,"I");
  assert.deepEqual(item.props.children.props.selected,{type:"review",id:"Q2"});
  const requested=await list({searchParams:Promise.resolve({offer:"A"})});
  assert.equal(requested.props.children.props.offerId,"A");
  assert.ok(await control());
});

test("P1 and the work switches are independent of P0 and unknown modes do not enable either",async()=>{
  const { platformFeaturesFromDiscovery:parse,createPlatformFeaturesReader }=await import("@/lib/platform-features.mjs");
  assert.deepEqual(parse({features:{agent_sharing:true,work_items:"bad"}}),{agentPresence:false});
  for(const mode of ["on","drain"]){
    const result=parse({features:{agent_sharing:mode,work_items:mode}});
    assert.equal(result.agentPresence,false);
    assert.equal(result.agentSharing,mode);
    assert.equal(result.workItems,mode);
  }
  let read=0;
  const reader=createPlatformFeaturesReader({load:()=>({features:{agent_sharing:++read===1?"on":"drain"}})});
  assert.equal((await reader()).agentSharing,"on");
  assert.equal((await reader()).agentSharing,"drain");
});

test("only an uncertain receipt is retained for a reload and it cannot cross account or deployment boundaries",async()=>{
  let intent;
  let user="self";
  let deployment="d";
  const {sender,calls}=fixture(call=>{
    if(call.path.endsWith("/openlinker.json"))return json(manifest);
    if(call.path.endsWith("/capabilities"))return json({...caps,account_ref:user,deployment,login_version:3});
    if(call.path.endsWith("/operations")){
      intent=call.body.intent_id;
      return json({...ticket,kind:"item.create",intent_id:intent,key:"never-store",create_id:"CREATE"},201);
    }
    if(call.path.endsWith("/items"))return new Response(null,{status:204});
    if(call.path.endsWith("/operations/OP4"))return json({...ticket,kind:"item.create",intent_id:intent,create_id:"CREATE",state:"committed",result:{item_id:"I",revision:"J1",outcome:"created"},status:201});
    return json({},404);
  });
  globalThis.fetch=sender;
  let turn=0;
  await mount(()=>h(WorkApp,{key:turn,locale:"zh",view:"new"}),async(host,render)=>{
    await change(host.querySelector('[name="title"]'),"secret-title");
    await change(host.querySelector('[name="criterion"]'),"secret-text");
    await submit(host.querySelector("form"));
    assert.match(host.textContent,/结果尚未确定/);
    const stored=JSON.stringify(sessionStorage);
    assert.match(stored,/OP4/);
    for(const secret of ["never-store","secret-title","secret-text","Bearer","auth"])assert.ok(!stored.includes(secret));
    assert.equal(localStorage.length,0);
    user="other";turn++;
    await render();
    assert.doesNotMatch(host.textContent,/OP4/);
    user="self";deployment="other";turn++;
    await render();
    assert.doesNotMatch(host.textContent,/OP4/);
    deployment="d";turn++;
    await render();
    assert.match(host.textContent,/OP4/);
    globalThis.destination=null;
    await click(btn(host,"核对原操作"));
    assert.match(host.textContent,/已完成/);
    assert.ok(host.querySelector('a[href="/my/collaboration/I"]'));
    assert.equal(globalThis.destination,null);
    assert.equal(host.querySelector('[name="title"]').value,"");
    assert.equal(host.querySelector('[type="submit"]').disabled,false);
    assert.equal(sessionStorage.length,0);
    assert.equal(calls.filter(c=>c.method==="POST").length,2);
  });
});

for(const scenario of ["confirmed","settle","closed","other","edited"]){
  test("checking a lost creation preserves its original form binding · "+scenario,async()=>{
    let intent;
    const calls=useFetch(call=>{
      if(call.path.endsWith("/operations")){
        intent=call.body.intent_id;
        return json({...ticket,kind:"item.create",intent_id:intent,key:"private-key",create_id:"ORIGINAL"},201);
      }
      if(call.path.endsWith("/items"))return new Response(null,{status:204});
      const current={...ticket,kind:"item.create",intent_id:intent,create_id:"ORIGINAL"};
      if(scenario==="closed")return json({...current,state:"closed_unused"});
      return json({...current,create_id:scenario==="other"?"WRONG":"ORIGINAL",state:"committed",
        result:{item_id:"SAVED",revision:"J1",outcome:"created"},status:201});
    });
    globalThis.destination=null;
    await mount(()=>h(WorkApp,{locale:"zh",view:"new"}),async host=>{
      await change(host.querySelector('[name="title"]'),"原草稿");
      await change(host.querySelector('[name="criterion"]'),"系统复测");
      const form=host.querySelector("form");
      await submit(form);
      if(scenario==="edited"){
        await click(btn(host,"保留待核实，继续其他操作"));
        await change(host.querySelector('[name="title"]'),"另一份草稿");
      }
      await click(btn(host,scenario==="settle"?"核对并结束等待":"核对原操作"));
      const saved=["confirmed","settle"].includes(scenario);
      const link=host.querySelector('a[href="/my/collaboration/SAVED"]');
      assert.equal(Boolean(link),saved||scenario==="edited",scenario);
      assert.equal(host.querySelector('[type="submit"]').disabled,saved||scenario==="other",scenario);
      assert.equal(globalThis.destination,saved?"/my/collaboration/SAVED":null,scenario);
      if(saved)await submit(form);
      if(scenario==="edited")assert.equal(host.querySelector('[name="title"]').value,"另一份草稿");
      assert.equal(calls.filter(c=>c.method==="POST"&&c.path.endsWith("/operations")).length,1);
      assert.equal(calls.filter(c=>c.method==="POST"&&c.path.endsWith("/items")).length,1);
    });
  });
}

test("focus rechecks the exact active role behind a shield and preserves local typing only while still authorised",async()=>{
  const { brief }=await import("./collaboration-harness.mjs");
  const mine={slot:"L",term_id:"T-B",term_version:1,term_code:"TC-B",mine:true,person_ref:"B",display_name:"乙"};
  const item={item_id:"I",item_code:"IT7",revision:"J1",title:brief.title,due_at:brief.due_at,due_zone:brief.due_zone,brief,brief_ref:"K",roles:["L"],terms:[mine],allowed_actions:["work"],state:"working",policy:"independent",mode:"request",review_id:null,frozen:false};
  const work={item_id:"I",revision:"J1",lead_term:"T-B",brief_ref:"K",criteria:brief.criteria,roles_ready:false,may_prepare:true,missing:["R1"],handover:null,blocker:null,last_change:null,allowed_actions:[]};
  let hold=false;
  let revoked=false;
  let release;
  useFetch(c=>{
    if(c.path.endsWith("/next/capabilities?schema=2"))return json({},404);
    if(c.path.endsWith("/items/I"))return revoked?json({},404):json(item);
    if(c.path.endsWith("/work"))return hold?new Promise(resolve=>{release=()=>resolve(json(work));}):json(work);
    return json(examplePage);
  });
  await mount(()=>h(WorkApp,{locale:"en",view:"item",itemId:"I"}),async host=>{
    const text=()=>host.querySelector('[name="summary"]');
    await change(text(),"in progress");
    hold=true;
    await act(async()=>window.dispatchEvent(new Event("focus")));
    assert.equal(typeof release,"function");
    assert.ok(host.querySelector("[hidden]"));
    await act(async()=>release());
    assert.equal(text().value,"in progress");
    assert.ok(!text().closest("[hidden]"));
    hold=false;
    revoked=true;
    await act(async()=>window.dispatchEvent(new Event("focus")));
    assert.equal(text(),null);
    assert.doesNotMatch(host.textContent,/in progress/);
  });
});

test("V2 restores only reauthorised personal typing in this tab and never restores a submission",async t=>{
  const {brief,preview}=await import("./collaboration-harness.mjs");
  const {capability}=await import("./collaboration-next-fixtures.mjs");
  const mine={slot:"L",term_id:"T-B",term_version:1,term_code:"TC-B",mine:true,person_ref:"B",display_name:"乙"};
  const item={item_id:"I",item_code:"IT7",revision:"J15",title:brief.title,due_at:brief.due_at,due_zone:brief.due_zone,
    brief,brief_ref:"K",roles:["L"],terms:[mine],allowed_actions:["work","delivery.preview","delivery.submit"],
    state:"working",policy:"independent",mode:"request",review_id:null,frozen:false,next_version:2};
  const work={item_id:"I",revision:"J15",lead_term:"T-B",brief_ref:"K",criteria:brief.criteria,
    roles_ready:true,may_prepare:true,missing:[],handover:null,blocker:null,allowed_actions:["preview"],next_version:2,
    last_change:{delivery_id:"D1",review_id:"Q1",version:1,criterion_ids:["K2"],reason:"需要复测"}};
  const checks={item_id:"I",J:"J15",item_revision:"J15",required:false,protected:false,items:[],review:null,draft_id:null,attestations:[]};
  const live=["timer","timer-reversed","focus","discover-404","legacy-focus","visibility","visibility-long","visibility-legacy",
    "pageshow","delayed-preview","next-enabled","next-held","checks-held","work-held","caps-held"];
  const disconnected=["typing","source","verify-then-preview","legacy","legacy-en","missing-generation","wrong-site","expired",
    "token-expired","submitted","ttl","two-restores"];
  const restore=["typing","offline","renewal","new-window","source",
    "caps-timeout","item-timeout","work-timeout","next-timeout","next-503","verify-then-preview"];
  const reset=["legacy","legacy-offline","legacy-en","missing-generation","wrong-site","expired","different-site",
    "different-user","different-login","login-generation","login-version","account-generation","new-term","term-version",
    "different-brief","different-target","different-change","different-revision","new-item","cancelled","may-not-prepare",
    "item-404","work-404","work-403","caps-401","logout","late-after-denial","ttl","token-expired","submitted",
    "login-changed-offline","revision-then-timeout","term-then-timeout","two-restores","protected"];
  for(const scenario of [...live,...restore,...reset]){
    await t.test(scenario,async clock=>{
      const now=Date.now();
      let elapsed=0,step="initial",itemId="I",release;
      clock.mock.method(Date,"now",()=>now+elapsed);
      const locale=scenario==="legacy-en"?"en":"zh";
      const originalOnly=["typing","source"].includes(scenario);
      const newer=["next-enabled","checks-held","protected"].includes(scenario);
      const claims={login_ref:"4fa18463-2dee-4432-9f17-42f15ad7ebe3",login_generation:1,login_site:location.origin,
        login_end:Math.floor(now/1000)+7200,exp:Math.floor(now/1000)+(scenario==="token-expired"?55:3600)};
      const session=(values={},user="self")=>{
        const payload=(scenario.startsWith("legacy")||scenario==="visibility-legacy")?{exp:claims.exp}:{...claims,...values};
        const jwt="header."+btoa(JSON.stringify({...payload,sub:user})).replaceAll("=","")+".signature";
        globalThis.workSession={status:"authenticated",data:{jwt,user:{id:user}}};
      };
      session(scenario==="wrong-site"?{login_site:"https://elsewhere.test"}:scenario==="expired"?{exp:1}:{});
      const pause=response=>new Promise(resolve=>{release=()=>resolve(response);});
      const timers=new Map();
      const set=globalThis.setTimeout,clear=globalThis.clearTimeout;
      clock.mock.method(globalThis,"setTimeout",(fn,ms,...args)=>{
        if(!Number.isFinite(ms)||ms<30000||ms>=33000)return set(fn,ms,...args);
        const key={};
        timers.set(key,()=>fn(...args));
        return key;
      });
      clock.mock.method(globalThis,"clearTimeout",id=>{if(!timers.delete(id))clear(id);});
      const {sender,calls}=fixture(c=>{
        if(c.path.endsWith("/openlinker.json")&&scenario==="source")return json({features:{...manifest.features,work_sources_v1:true}});
        if(c.path.includes("/eligible-runs"))return json({...examplePage,items:[{source_ref:"private-source",status:"success",finished_at:time}]});
        if(c.path.endsWith("/openlinker.json"))return json(manifest);
        const unavailable=()=>{throw new DOMException("deadline","TimeoutError");};
        if(c.path.endsWith("/next/capabilities?schema=2")){
          if(step==="next-503")return json({},503);
          if(step==="next-timeout")return unavailable();
          if(step==="next-held")return pause(json({},404));
          return newer?json(capability()):json({},404);
        }
        if(c.path.endsWith("/capabilities")){
          if(step==="caps-401")return json({},401);
          if(step==="caps-timeout")return unavailable();
          const response=json({...caps,login_version:scenario==="missing-generation"?undefined:step==="login-version"?2:1,
            features:scenario==="source"?[...caps.features,"sources"]:caps.features,
            allowed_actions:[...caps.allowed_actions,"delivery.preview","delivery.submit"],
            account_ref:step==="account-generation"?"other-epoch":globalThis.workSession.data.user.id,
            deployment:step==="different-site"?"elsewhere":caps.deployment,intent_window:"window"+calls.length,
            window_expires_at:new Date(Date.now()+(scenario==="new-window"&&step==="initial"?110000:86400000)).toISOString()});
          return step==="caps-held"?pause(response):response;
        }
        if(c.path.endsWith("/items/I/checks")){
          if(step==="checks-held")return pause(json(checks));
          return json(step==="protected"?{...checks,required:true,protected:true}:checks);
        }
        const target={
          item_id:itemId,brief_ref:step==="different-brief"?"K2":"K",revision:["different-revision","revision-then-timeout"].includes(step)?"J16":"J15",
          next_version:step==="different-target"?3:2,
        };
        const lead={...mine,term_id:["new-term","term-then-timeout"].includes(step)?"T-C":"T-B",term_version:step==="term-version"?2:1};
        if(c.path.endsWith("/items/"+itemId)){
          if(step==="item-timeout")return unavailable();
          if(step==="item-404")return json({},404);
          return json({...item,...target,terms:[lead],state:step==="cancelled"?"canceled":"working"});
        }
        if(c.path.endsWith("/work")){
          if(["work-timeout","revision-then-timeout","term-then-timeout"].includes(step))return unavailable();
          if(step==="work-404")return json({},404);
          if(step==="work-403")return json({},403);
          const response=json({...work,...target,lead_term:lead.term_id,may_prepare:step!=="may-not-prepare",
            last_change:step==="different-change"?{...work.last_change,review_id:"Q2"}:work.last_change});
          return ["focus","work-held","late-after-denial"].includes(step)?pause(response):response;
        }
        if(c.path.endsWith("/operations"))return json({...ticket,kind:c.body.kind,key:"K",intent_id:c.body.intent_id},201);
        if(c.path.endsWith("/previews")){
          const response=json({...accepted,kind:"delivery.preview",result:{...preview,expires_at:new Date(Date.now()+600000).toISOString()}},201);
          return scenario==="delayed-preview"?pause(response):response;
        }
        if(c.path.endsWith("/deliveries")&&c.method==="POST")return json({...accepted,kind:"delivery.submit",result:{item_id:"I",revision:"J16",delivery_id:"D2",version:2,review_id:"Q2"}},201);
        return json(examplePage);
      });
      globalThis.fetch=sender;
      const event=(target,name)=>act(async()=>{target.dispatchEvent(new Event(name));});
      const visibility=async value=>{
        Object.defineProperty(document,"hidden",{configurable:true,value});
        await event(document,"visibilitychange");
      };
      const connection=async online=>{
        if(online)delete window.navigator.onLine;
        else Object.defineProperty(window.navigator,"onLine",{configurable:true,value:false});
        await event(window,online?"online":"offline");
      };
      const away=()=>disconnected.includes(scenario)?connection(false):visibility(true);
      const back=()=>disconnected.includes(scenario)?connection(true):visibility(false);
      try{
        await mount(()=>h(WorkApp,{locale,view:"item",itemId}),async(host,render)=>{
          const fields=name=>[...host.querySelectorAll('[name="'+name+'"]')];
          const text=()=>fields("summary")[0];
          const submitDelivery=()=>host.querySelector('[data-action="submit-delivery"]');
          const visible=node=>Boolean(node&&!node.closest("[hidden]"));
          const checkHidden=()=>assert.ok(!visible(text())&&!visible(submitDelivery()),"sensitive content still visible");
          const checkEmpty=()=>{
            assert.ok(!text()?.value);
            assert.ok(!submitDelivery());
            assert.ok(!host.textContent.includes(preview.disclosure.summary));
            assert.ok(fields("evidence").every(node=>!node.value));
          };
          const checkInput=()=>{
            assert.equal(text()?.value,preview.disclosure.summary,"typed summary lost");
            for(const [index,row] of preview.disclosure.findings.entries()){
              assert.equal(fields("finding")[index].value,row.result);
              assert.equal(fields("evidence")[index].value,row.evidence);
              assert.equal(fields("evidence_ref")[index].value,row.evidence_ref??"");
            }
          };
          const settle=async()=>{
            for(let n=0;n<40&&!text()&&newer&&!release;n++)await act(async()=>new Promise(resolve=>set(resolve,2)));
          };
          await settle();
          await change(text(),preview.disclosure.summary);
          for(const [index,row] of preview.disclosure.findings.entries()){
            await change(fields("finding")[index],row.result);
            await change(fields("evidence")[index],row.evidence);
            if(row.evidence_ref)await change(fields("evidence_ref")[index],row.evidence_ref);
          }
          const previewLabel=locale==="zh"?"预览交付":"Preview delivery";
          const source=()=>host.querySelector('option[value="private-source"]')?.closest("select");
          if(scenario==="source")await change(source(),"private-source");
          if(!originalOnly){
            await click(btn(host,previewLabel));
            if(scenario!=="delayed-preview"){
              assert.ok(visible(submitDelivery()));
              for(const node of host.querySelectorAll('input[type="checkbox"]'))await click(node);
              assert.ok(!submitDelivery().disabled);
            }
          }
          checkInput();
          if(scenario==="submitted")await click(submitDelivery());
          const previous=calls.length;
          step=scenario;
          if(["timer","timer-reversed","new-window"].includes(step)){
            elapsed=33000;
            const pending=[...timers];
            assert.equal(pending.length,2);
            if(step==="timer-reversed")pending.reverse();
            for(const [key,fn] of pending){
              if(timers.delete(key))await act(async()=>{fn();});
            }
          }else if(["offline","legacy-offline","login-changed-offline"].includes(step)){
            Object.defineProperty(window.navigator,"onLine",{configurable:true,value:false});
            await event(window,"offline");
            checkHidden();
            if(step==="login-changed-offline"){
              session({login_ref:"ca4947d0-d481-4bf2-a9b3-e18cddaa2d90"});
              await render();
              session();
              await render();
            }
            delete window.navigator.onLine;
            await event(window,"online");
          }else if(step==="logout"){
            await event(window,"openlinker:logout");
          }else if(step==="pageshow"){
            await event(window,"pagehide");
            checkHidden();
            await event(window,"pageshow");
          }else if(step==="discover-404"){
            await event(window,"openlinker:workbench-refresh");
          }else if(["renewal","different-login","login-generation","different-user"].includes(step)){
            session(step==="renewal"?{exp:claims.exp+60}:step==="different-login"?{login_ref:"ca4947d0-d481-4bf2-a9b3-e18cddaa2d90"}:
              step==="login-generation"?{login_generation:2}:{},step==="different-user"?"another":"self");
            await render();
          }else if(step==="new-item"){
            itemId="I2";
            await render();
          }else if(step==="two-restores"){
            elapsed=550000;
            await away();
            await back();
            checkInput();
            await away();
            elapsed=600000;
            await back();
          }else if(step==="ttl"){
            elapsed=550000;
            await event(window,"focus");
            await render();
            await away();
            elapsed=600000;
            await back();
          }else if(["focus","legacy-focus","late-after-denial","different-revision"].includes(step)||step.endsWith("-timeout")||step==="next-503"){
            await event(window,"focus");
          }else{
            await away();
            checkHidden();
            if(step==="token-expired")elapsed=60000;
            if(step==="visibility-long")elapsed=1200000;
            await back();
          }
          if(scenario==="checks-held")await settle();
          if(["focus","late-after-denial","work-held","caps-held","delayed-preview","next-held","checks-held"].includes(scenario)){
            assert.equal(typeof release,"function");
            if(scenario==="checks-held"){
              checkInput();
              assert.ok(visible(submitDelivery())&&submitDelivery().disabled);
            }else if(scenario!=="delayed-preview")checkHidden();
            if(scenario==="late-after-denial"){
              step="item-404";
              await event(window,"focus");
            }
            await act(async()=>{release();});
            release=undefined;
          }
          if(step.endsWith("-timeout")||step==="next-503"){
            checkHidden();
            step="back";
            await event(window,"focus");
          }
          await settle();
          assert.equal(calls.slice(previous).filter(c=>c.method==="POST").length,0,"automatic write");
          assert.equal(calls.filter(c=>c.path.endsWith("/previews")).length,Number(!originalOnly));
          assert.equal(calls.filter(c=>c.method==="POST"&&c.path.endsWith("/deliveries")).length,Number(scenario==="submitted"));
          const saved=JSON.stringify([sessionStorage,localStorage,location.href]);
          for(const value of [preview.disclosure.summary,preview.disclosure.findings[0].evidence,"PV1","TEST-2"])assert.ok(!saved.includes(value));
          if(live.includes(scenario)){
            checkInput();
            assert.ok(visible(submitDelivery()));
          }else if(restore.includes(scenario)){
            checkInput();
            if(scenario==="source")assert.equal(source().value,"");
            assert.ok(visible(text()));
            assert.ok(!submitDelivery()&&!host.querySelector(".cw-receipt"));
            assert.match(host.textContent,/已恢复.*重新预览/);
            if(scenario==="verify-then-preview"){
              await click(btn(host,previewLabel));
              assert.ok(submitDelivery().disabled);
              assert.ok([...host.querySelectorAll('input[type="checkbox"]')].every(node=>!node.checked));
              assert.equal(calls.filter(c=>c.path.endsWith("/previews")).length,2);
            }
          }else{
            checkEmpty();
            if(["legacy","legacy-en","legacy-offline","missing-generation","expired","wrong-site","ttl","token-expired"].includes(scenario)){
              assert.ok(!host.querySelector(".cw-receipt"));
              assert.match(host.textContent,locale==="zh"?/请重新填写/:/enter .* again/i);
            }
            if(scenario==="new-item"){itemId="I";await render();}
            step="back";
            await event(window,"focus");
            if(scenario==="protected")await settle();
            checkEmpty();
          }
        });
      }finally{
        delete document.hidden;
        delete window.navigator.onLine;
      }
    });
  }
});

test("accepted handovers stay in the owner's history and never act as replaceable invitations",async()=>{
  const { Members }=await import("@/components/collaboration/members");
  const owner={slot:"O",term_id:"T-A",term_version:1,term_code:"TC-A",mine:true,person_ref:"A",display_name:"甲"};
  const member={...owner,slot:"L",term_id:"T-B",term_code:"TC-B",mine:false,person_ref:"B",display_name:"乙"};
  const historical={offer_id:"old",version:4,slot:"L",stage:"accepted",expires_at:time,closure_ref:"C1",handover:"本人写给新承办人的交接",allowed_actions:[]};
  const item={item_id:"I",state:"working",revision:"J2",item_code:"IT7",roles:["O"],terms:[owner,member],allowed_actions:["offer.issue","offer.verify","offer.revoke","term.end"]};
  const calls=useFetch(call=>{
    if(call.path.endsWith("/staffing"))return json({item_id:"I",revision:"J2",owner_term:"T-A",terms:item.terms,slots:["L"],offers:[historical]});
    if(call.path.endsWith("/operations"))return json({...ticket,kind:call.body.kind,intent_id:call.body.intent_id,key:"once"},201);
    return json({...accepted,kind:"offer.issue",result:{item_id:"I",revision:"J3",offer_id:"O2",version:1,expires_at:"2099-01-03T00:00:00Z",fragment:"one-time-token"}},201);
  });
  await mount(()=>h(WorkProvider,{locale:"zh"},h(Members,{item})),async host=>{
    assert.doesNotMatch(host.textContent,/撤旧重发|撤销邀请/);
    assert.ok(host.querySelector("details")?.textContent.includes(historical.handover));
    await click(btn(host,"交接"));
    await click(btn(host,"生成邀请"));
    const issue=calls.find(c=>c.path.endsWith("/offers")&&c.method==="POST");
    assert.equal(issue.body.replace,null);
    assert.equal(issue.body.incumbent.term_id,"T-B");
  });
});

test("re-entering the same authenticated session after loading obtains a live request signal",async()=>{
  const calls=useFetch(call=>{
    if(call.path.endsWith("/operations"))return json({...ticket,kind:call.body.kind,create_id:"CT",intent_id:call.body.intent_id,key:"once"},201);
    return json({...accepted,kind:"item.create",result:{outcome:"created",item_id:"I",revision:"J1"}},201);
  });
  await mount(()=>h(WorkApp,{locale:"en",view:"new"}),async(host,render)=>{
    globalThis.workSession={...active,status:"loading"};
    await render();
    assert.equal(host.querySelector("form"),null);
    globalThis.workSession=active;
    await render();
    await change(host.querySelector('[name="title"]'),"Ready");
    await change(host.querySelector('[name="criterion"]'),"Recheck");
    await submit(host.querySelector("form"));
    const writes=calls.filter(call=>call.method==="POST");
    assert.equal(writes.length,2);
    assert.ok(writes.every(call=>!call.signal.aborted));
  });
});

test("the expanded switcher has just one current page on shared Agents and collaboration detail",async()=>{
  const {MyWorkspaceSwitcher}=await import("../src/components/my/workspace-switcher.tsx");
  useFetch(()=>json({},404));
  for(const [path,current] of [["/hub/shared","/hub/shared"],["/my/collaboration/test","/my/collaboration"]]){
    history.replaceState(null,"",path);
    await mount(()=>h(MyWorkspaceSwitcher,{locale:"en"}),async host=>{
      const details=host.querySelector("details");
      await act(async()=>{details.open=true;details.dispatchEvent(new Event("toggle"));});
      assert.deepEqual([...host.querySelectorAll('[aria-current="page"]')].map(node=>node.getAttribute("href")),[current]);
    });
  }
});

test("personal schedules retain just history, disable and delete when the pilot is no longer accessible",async()=>{
  const {workLink}=await import("@/lib/collaboration/routes");
  assert.deepEqual(workLink({view:"personal-plans"}),{view:"personal-plans"});
  const {plan,period,id}=await import("./collaboration-automation-fixtures.mjs");
  let row={plan_id:plan.plan_id,name:plan.name,revision:plan.revision,zone:plan.zone,enabled:true,next_at:plan.next_at,replaced:false};
  let kind;
  let malformed=false;
  const {calls,sender}=fixture(call=>{
    if(call.path.endsWith("/openlinker.json"))return json({features:{work_items:"on",work_extensions_v1:{plans:"on"}}});
    if(call.path.endsWith("/personal-plans/capabilities"))return json({...caps,features:["plans"],allowed_actions:malformed?["item.create"]:["plan.disable","plan.delete"]});
    if(call.path.endsWith("/personal-plans"))return json({...examplePage,items:row?[row]:[]});
    if(call.path.endsWith("/periods"))return json({...examplePage,items:[{...period,source:"timer",sources:["timer"],run_id:id(71),item_id:null,manual_remaining:0,manual_count:0,manuals:[]}]});
    if(call.path.endsWith("/operations")){
      kind=call.body.kind;
      assert.deepEqual(call.body.target,{plan_id:plan.plan_id});
      assert.equal(call.body.condition,row.revision);
      return json({...ticket,kind,intent_id:call.body.intent_id,key:"use-once"},201);
    }
    if(call.path.endsWith("/disable")){
      row={...row,enabled:false,next_at:null,revision:"A8"};
      return json({...accepted,kind,result:{plan_id:row.plan_id,enabled:false,revision:row.revision}});
    }
    if(call.path.endsWith("/delete")){
      row=null;
      return json({...accepted,kind,result:{plan_id:plan.plan_id,outcome:"deleted"}});
    }
    return json({},404);
  });
  globalThis.fetch=sender;
  await mount(()=>h(WorkApp,{locale:"zh",view:"list"}),async host=>{
    assert.ok(host.querySelector('a[href="/my/collaboration?view=personal-plans"]'));
  });
  calls.length=0;
  await mount(()=>h(WorkApp,{locale:"zh",view:"personal-plans"}),async host=>{
    assert.match(host.textContent,/Daily review/);
    assert.doesNotMatch(host.textContent,/新建事项|修改规则|新建排期|补跑|来源绑定/);
    await click(btn(host,"期次"));
    assert.ok(host.querySelector('a[href="/run/'+id(71)+'"]'));
    assert.equal([...host.querySelectorAll("button")].some(node=>/补跑|再执行一次|发起审批/.test(node.textContent)),false);
    assert.doesNotMatch(host.textContent,/再执行一次|补跑|发起审批/);
    await click(btn(host,"停用排期"));
    await click(btn(host,"确认停用"));
    assert.match(host.textContent,/已停用/);
    await click(btn(host,"删除排期"));
    await click(btn(host,"确认删除排期"));
    assert.match(host.textContent,/暂无排期/);
    assert.deepEqual(calls.filter(c=>c.path.endsWith("/operations")).map(c=>c.body.kind),["plan.disable","plan.delete"]);
    assert.ok(!calls.some(c=>c.path.endsWith("/collaboration/capabilities")||c.path.includes("/access/")||c.path.includes("/items")));
  });
  malformed=true;
  calls.length=0;
  await mount(()=>h(WorkApp,{locale:"zh",view:"personal-plans"}),async host=>{
    assert.doesNotMatch(host.textContent,/Daily review|新建事项|暂无排期/);
    assert.equal(calls.some(c=>c.path.endsWith("/personal-plans")),false);
  });
});

test("standalone Agent requests accept a private answer and expose only eligible policy controls without item or sharing access",async()=>{
  const { id,policy,question }=await import("./collaboration-automation-fixtures.mjs");
  const {default:RequestsPage}=await import("@/app/my/agent-requests/page");
  for(const mode of ["on","finishing","disabled",null]){
    const open=mode==="on"||mode==="finishing";
    const {calls,sender}=fixture(call=>{
      if(call.path.endsWith("/openlinker.json"))return json({features:{work_items:"off",agent_sharing:"off",work_extensions_v1:{sessions:"on",interactions:mode}}});
      if(call.path.endsWith("/interactions/pending-page?limit=20"))return json({items:[{id:question.id,kind:question.kind,status:"pending",deadline:question.deadline}],next:null});
      if(call.path.endsWith("/interactions"))return json({items:[question]});
      if(call.path.endsWith("/interactions/"+question.id))return json(question);
      if(call.path.endsWith("/answer"))return json({id:question.id,status:"answered"});
      if(call.path.includes("/creator/agents?"))return json({items:[{id:id(3),name:"Worker"}],total:1});
      if(call.path.endsWith("/interaction-policy"))return json(call.method==="PUT"?{...policy,...call.body,version:3}:policy);
      return json({},403);
    });
    globalThis.fetch=sender;
    const page=await RequestsPage();
    await mount(()=>page,async host=>{
      if(!open){
        assert.equal(calls.length,1);
        assert.doesNotMatch(host.textContent,/Review question|Approval policies/);
        return;
      }
      await click(btn(host,"Review question"));
      await change(host.querySelector("textarea"),"private response");
      await act(async()=>window.dispatchEvent(new Event("focus")));
      assert.equal(host.querySelector("textarea").value,"private response");
      await click(btn(host,"Send answer"));
      assert.deepEqual(calls.find(c=>c.method==="POST").body,{decision:"answer",answer:"private response",args_binding:question.args_binding,policy_version:question.policy_version});
      await click(btn(host,"Approval policies"));
      await click(btn(host,"Worker"));
      if(mode==="on")assert.match(host.textContent,/Enable interaction policy/);
      else {
        assert.doesNotMatch(host.textContent,/Save policy|Enable interaction policy|Allow questions/);
        await click(btn(host,"Disable interaction policy"));
        await click(btn(host,"Confirm disabling"));
        assert.equal(calls.find(c=>c.method==="PUT").body.enabled,false);
      }
      assert.ok(!calls.some(c=>c.path.includes("/collaboration/")));
      assert.equal(localStorage.length+sessionStorage.length,0);
    });
  }
  globalThis.workSession=anon;
  await assert.rejects(RequestsPage(),/redirect:.*agent-requests/);
  globalThis.workSession=active;
});

test("Agent requests shield a private question through foreground validation and remove it on revocation",async()=>{
  const { question }=await import("./collaboration-automation-fixtures.mjs");
  const {default:RequestsPage}=await import("@/app/my/agent-requests/page");
  let resolve;
  let hold=false;
  const {sender}=fixture(call=>{
    if(call.path.endsWith("/openlinker.json"))return json({features:{work_extensions_v1:{interactions:"on"}}});
    if(call.path.endsWith("/interactions/pending-page?limit=20"))return json({items:[{id:question.id,kind:question.kind,status:"pending",deadline:question.deadline}],next:null});
    if(call.path.endsWith("/interactions"))return json({items:[question]});
    return hold?new Promise(done=>{resolve=done;}):json(question);
  });
  globalThis.fetch=sender;
  const page=await RequestsPage();
  await mount(()=>page,async host=>{
    await click(btn(host,"Review question"));
    await change(host.querySelector("textarea"),"private response");
    hold=true;
    await act(async()=>window.dispatchEvent(new Event("focus")));
    assert.ok(host.querySelector("textarea").closest("[hidden]"));
    await act(async()=>resolve(json({},404)));
    assert.equal(host.querySelector("textarea"),null);
    assert.ok(!host.textContent.includes(question.prompt));
    assert.doesNotMatch(host.textContent,/private response/);
  });
});

test("publication consent always belongs to the exact file rules, mandatory assignments, seats and owner term",async()=>{
  const {Publish}=await import("@/components/collaboration/draft");
  const {item}=await import("./collaboration-extensions-fixtures.mjs");
  const {calls,sender}=fixture(call=>{
    if(call.path.endsWith("/openlinker.json"))return json({features:{work_items:"on",work_extensions_v1:{files:"on",parts:"on",consensus:"on"}}});
    if(call.path.endsWith("/capabilities"))return json({...caps,features:["items","files","parts","consensus"],allowed_actions:["item.publish"]});
    return json({},409);
  });
  globalThis.fetch=sender;
  let subject={...item,state:"draft",allowed_actions:["item.publish"],terms:item.terms.map(term=>({...term,mine:term.slot==="O"})),roles:["O"]};
  await mount(()=>h(WorkProvider,{locale:"en"},h(Publish,{item:subject})),async(host,render)=>{
    const consent=()=>host.querySelector("aside input[type=checkbox]");
    const disabled=()=>btn(host,"Publish item").disabled;
    const approve=async()=>{
      assert.ok(!consent().checked&&disabled());
      await click(consent());
      assert.ok(consent().checked&&!disabled());
    };
    await approve();
    await click(btn(host,"Require a file"));
    await approve();
    await click(btn(host,"Remove file requirement"));
    await approve();
    await click(btn(host,"Add required assignment"));
    assert.ok(!consent().checked&&disabled());
    await change(host.querySelector("textarea"),"Inspect deliveries");
    const criterion=host.querySelector("section input[type=checkbox]");
    if(!criterion.checked)await click(criterion);
    await approve();
    await click(btn(host,"Remove assignment"));
    await approve();
    await change(host.querySelector("aside select"),"2");
    await approve();
    subject={...subject,terms:subject.terms.map(t=>({...t,term_id:t.term_id+"2"}))};
    await render();
    await approve();
    assert.equal(calls.filter(c=>c.method==="POST").length,0);
  });
});

test("a changed immutable review manifest cannot inherit a prior signature even if its route is unchanged",async()=>{
  let current=review;
  useFetch(()=>json({},404));
  await mount(()=>h(WorkProvider,{locale:"zh"},h(ReviewPanel,{review:current})),async(host,render)=>{
    const checks=()=>[...host.querySelectorAll('input[type="checkbox"]')];
    for(const node of checks())await click(node);
    assert.ok(!btn(host,"签收 V2").disabled);
    current={...current,base:{...current.base,manifest_ref:"a-different-manifest"}};
    await render();
    assert.ok(btn(host,"签收 V2").disabled);
    assert.ok(checks().every(check=>!check.checked));
  });
});

test("opening an operation receipt targets the historical review rather than the current one",async()=>{
  const {Operations}=await import("@/components/collaboration/operations");
  const row={...ticket,state:"committed",status:200,condition:"J16",result:accepted.result};
  useFetch(()=>json({...examplePage,items:[row]}));
  await mount(()=>h(WorkProvider,{locale:"en"},h(Operations)),async host=>{
    const link=host.querySelector("article a");
    assert.equal(link?.getAttribute("href"),"/my/collaboration/I?review=Q2");
  });
});

test("expired applications never expose stale comparison codes or verification controls to applicant or owner",async()=>{
  const {Members}=await import("@/components/collaboration/members");
  const {Collaborators}=await import("@/components/collaboration/sharing");
  const expires_at="2020-01-01T00:00:00Z";
  const owner={slot:"O",term_id:"T-A",term_version:1,term_code:"TC-A",mine:true,person_ref:"A",display_name:"甲"};
  const offer={offer_id:"O1",version:2,slot:"L",stage:"applied",expires_at,applicant_ref:"PRIVATE-REF",check_code:"614204",allowed_actions:["offer.verify","offer.decline"]};
  const item={item_id:"I",state:"working",revision:"J2",item_code:"IT7",roles:["O"],terms:[owner],allowed_actions:["offer.issue","offer.verify"]};
  const grant={id:"G",agent_id:"A",version:2,status:"pending",role:"manager",applicant:{id:"PRIVATE-REF",name:"Team",email:"unverified@example.test"},short_code:"614204",created_at:"2019-12-31T00:00:00Z",expires_at};
  const calls=useFetch(call=>{
    if(call.path.endsWith("/staffing"))return json({item_id:"I",revision:"J2",owner_term:"T-A",terms:item.terms,slots:["L"],offers:[offer]});
    if(call.path.endsWith("/offers/O1"))return json(offer);
    if(call.path.endsWith("/owner-settings"))return json({agent_id:"A",invitations_enabled:true});
    if(call.path.endsWith("/collaborators"))return json({items:[grant]});
    return json({},404);
  });
  for(const render of [
    ()=>h(WorkProvider,{locale:"en"},h(Members,{item})),
    ()=>h(WorkApp,{locale:"en",view:"offer",offerId:"O1"}),
    ()=>h(Collaborators,{locale:"en",agentId:"A"}),
  ]) await mount(render,async host=>{
    assert.doesNotMatch(host.textContent,/PRIVATE-REF|614204|unverified@example.test/);
    assert.match(host.textContent,/expired/i);
    assert.ok(!host.querySelector("input[type=checkbox]"));
  });
  assert.ok(calls.every(c=>c.method==="GET"));
});

for(const [locale,summary,submitLabel,hint] of [
  ["zh","使用原创建号","打开原事项或保存私有草稿","只查结果请到“创建记录”"],
  ["en","Use original creation ID","Open existing item or save private draft","To check without saving, see Creation history"],
]){
  test("reusing a creation ID discloses both possible outcomes before sending · "+locale,async()=>{
    const calls=useFetch(c=>{
      if(c.path.endsWith("/operations"))return json({...ticket,kind:"item.create",intent_id:c.body.intent_id,key:"K",create_id:"ORIGINAL"},201);
      if(c.path.endsWith("/items")){
        const located=locale==="zh";
        return json({...accepted,kind:"item.create",result:{item_id:"SAVED",revision:"J1",outcome:located?"located":"created"}},located?200:201);
      }
      return json({},404);
    });
    globalThis.destination=null;
    await mount(()=>h(WorkApp,{locale,view:"new"}),async host=>{
      const form=host.querySelector("form");
      const section=form.querySelector("details");
      assert.equal(section.querySelector("summary").textContent,summary);
      await click(section.querySelector("summary"));
      assert.ok(section.textContent.includes(hint));
      const original=form.querySelector("button[type=submit]").textContent;
      assert.notEqual(original,submitLabel);
      await change(form.querySelector('[name="title"]'),"Review");
      await change(form.querySelector('[name="criterion"]'),"Complete");
      await change(section.querySelector("input"),"ORIGINAL");
      assert.equal(btn(host,submitLabel).type,"submit");
      await change(section.querySelector("input"),"");
      assert.equal(form.querySelector("button[type=submit]").textContent,original);
      await change(section.querySelector("input"),"ORIGINAL");
      await click(section.querySelector("summary"));
      assert.equal(calls.filter(c=>c.method==="POST").length,0);
      await click(btn(host,submitLabel));
      const writes=calls.filter(c=>c.method==="POST");
      assert.equal(writes.length,2);
      assert.equal(writes[0].body.input.create_id,"ORIGINAL");
      assert.equal(writes[1].body.create_id,"ORIGINAL");
      assert.equal(globalThis.destination,"/my/collaboration/SAVED");
    });
  });
}
