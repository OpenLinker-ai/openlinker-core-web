import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { loadSources, draft } from "./collaboration-harness.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.automationLogin;",
  "next/link": 'import React from "react"; export default ({prefetch,children,...props})=>React.createElement("a",props,children);',
  "next/navigation": 'export const useRouter=()=>({push(){},replace(){},refresh(){}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search);',
});
const { WorkClient }=await import("@/lib/collaboration/client");
const { Capabilities, Item }=await import("@/lib/collaboration/contract");
const { privateCore }=await import("@/lib/collaboration/extensions/automation/core");
const { Sessions, Session, Invitations, SessionEvents, Turns }=await import("@/lib/collaboration/extensions/automation/sessions");
const { Plan, Plans, Periods, Bindings, SourceEvents, Connections, manualCommand }=await import("@/lib/collaboration/extensions/automation/plans");
const { Rosters, Members, Statistics, Transitions, RosterEvent }=await import("@/lib/collaboration/extensions/automation/rosters");
const { Gates }=await import("@/lib/collaboration/extensions/automation/flows");

const realFetch=globalThis.fetch;
const active=new Set();
function localTransport(sender=realFetch) {
  const configured=process.env.OL_COLLABORATION_WEB_TEST_ORIGIN ??
    readFileSync(new URL("../../.openlinker-dev/v3/main/web-server",import.meta.url),"utf8").trim();
  const port=/^http:\/\/127\.0\.0\.1:(\d{2,5})$/.exec(configured)?.[1];
  if(!port || Number(port)<1 || Number(port)>65535) throw Error("An isolated loopback Core is required");
  const base=new URL(configured).origin;
  return async (path,options={})=>{
    if(typeof path!=="string" || !path.startsWith("/") || new URL(path,base).origin!==base) throw Error("Offsite request blocked");
    const operation=sender(base+path,{...options,cache:"no-store",credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",
      signal:options.signal??AbortSignal.timeout(10000)});
    const done=operation.then(response=>response.clone().arrayBuffer()).catch(()=>null).finally(()=>active.delete(done));
    active.add(done);
    return operation;
  };
}
async function request(path,{jwt,body,expected=200,method=body?"POST":"GET"}={}) {
  const response=await fetch(path,{method,headers:{Accept:"application/json",
    ...(jwt?{Authorization:"Bearer "+jwt}:{}),...(body?{"Content-Type":"application/json"}:{})},body:body?JSON.stringify(body):undefined});
  assert.equal(response.status,expected,"Local "+path.split("/").slice(0,4).join("/")+" returned HTTP "+response.status);
  return response.json();
}
async function login(name) {
  const email="automation-"+randomUUID()+"@example.test";
  const password=randomUUID()+randomUUID();
  const created=await request("/api/v1/auth/register",{body:{display_name:name,email,password},expected:201});
  const session=await request("/api/v1/auth/login",{body:{email,password}});
  assert.ok(created.user_id===session.user_id && session.jwt);
  const init=new WorkClient({jwt:session.jwt,window:""});
  const caps=await init.read("/capabilities",Capabilities);
  const client=new WorkClient({jwt:session.jwt,window:caps.intent_window});
  async function send(kind,target={},condition=null,input={}) {
    const receipt=await client.send({kind,target,condition,input});
    assert.equal(receipt.kind,kind);
    assert.equal(receipt.state,"committed");
    return receipt.result;
  }
  return {jwt:session.jwt,userId:session.user_id,caps,client,send,core:privateCore(session.jwt)};
}

test("local Core test origin prefers the explicit loopback port and refuses invalid overrides",async()=>{
  const key="OL_COLLABORATION_WEB_TEST_ORIGIN";
  const previous=process.env[key];
  try {
    for(const invalid of ["https://example.test","http://localhost:5000","http://127.0.0.1:4000/api","http://127.0.0.1:4000?x=1",
      "http://user@127.0.0.1:4000","http://127.0.0.1:4000#private","http://127.0.0.1:99999",""]) {
      process.env[key]=invalid;
      assert.throws(()=>localTransport(),/loopback/);
    }
    process.env[key]="http://127.0.0.1:41025";
    const destinations=[];
    const sender=localTransport(async address=>{destinations.push(address);return Response.json({});});
    await sender("/.well-known/openlinker.json");
    await assert.rejects(sender("//not-local.test/path"),/Offsite/);
    assert.deepEqual(destinations,["http://127.0.0.1:41025/.well-known/openlinker.json"]);
  } finally {
    if(previous===undefined) delete process.env[key];
    else process.env[key]=previous;
  }
});

test("minimal local session send",{skip:process.env.OPENLINKER_AUTOMATION_LIVE!=="1"},async t=>{
  globalThis.fetch=localTransport();
  t.after(()=>{globalThis.fetch=realFetch;});
  const owner=await login("Private local owner");
  const jwt=owner.jwt;
  await request("/api/v1/me/become-creator",{jwt,body:{}});
  const agent=await request("/api/v1/creator/agents",{jwt,expected:201,body:{
    name:"Private test",slug:"local-session-"+randomUUID(),description:"Isolated local test",
    connection_mode:"runtime",tags:["testing"],visibility:"private",price_per_call_cents:0,
  }});
  const session=await owner.send("session.create",{},null,{agent_id:agent.id,title:"Offline test"});
  const target={session_id:session.session_id};
  const message=await owner.send("session.send",target,null,{text:"Local fixture",reference:null});
  const latest=await owner.client.read("/sessions/"+session.session_id,Session);
  assert.ok(latest.turns.some(turn=>turn.turn_id===message.turn_id));
  await owner.send("session.archive",target,latest.revision,{archived:true});
});

test("isolated local Core with real Web registration, two logins, authority checks and typed command receipts",
  {skip:process.env.OPENLINKER_AUTOMATION_LIVE!=="1"},async t=>{
    globalThis.fetch=localTransport();
    t.after(()=>{globalThis.fetch=realFetch;});
    const manifest=await request("/.well-known/openlinker.json");
    assert.equal(manifest.features.work_items,"on");
    const owner=await login("Schedule owner");
    const other=await login("Design member");
    assert.ok(owner.caps.account_ref!==other.caps.account_ref);
    for(const key of ["plans","rosters","sessions","flows","interactions"]) {
      assert.equal(manifest.features.work_extensions_v1[key],"on");
      assert.ok(owner.caps.features.includes(key));
    }
    await t.test("fresh users have separate lists, gates, requests, transitions and event streams",async()=>{
      for(const [path,schema] of [["/plans?view=mine",Plans],["/rosters?view=mine",Rosters],["/sessions",Sessions],
        ["/session-invitations",Invitations],["/gates?view=mine",Gates],["/plan-connections",Connections]]) {
        assert.equal((await owner.client.read(path,schema)).items.length,0);
      }
      assert.equal((await owner.core.pending()).items.length,0);
      assert.equal((await owner.client.read("/session-events",SessionEvents)).gap,false);
      assert.ok(await owner.client.read("/my/transition",Transitions));
    });
    await t.test("a real private draft period supports one manual attempt, owner edits, replacement and deletion",async()=>{
      const input={name:"Automation daily",goal:"draft",calendar:"day",zone:"UTC",rule:{day:1,local_time:"11:37",template:draft}};
      const created=await owner.send("plan.create",{},null,input);
      const target={plan_id:created.plan_id};
      const path="/plans/"+created.plan_id;
      const plan=await owner.client.read(path,Plan);
      assert.equal(plan.revision,created.revision);
      assert.equal(plan.replaced,false);
      assert.equal(plan.successor_id,null);
      assert.deepEqual((await owner.client.read("/plan-connections?plan_id="+plan.plan_id,Connections)).items,[]);
      assert.equal((await owner.client.read("/plans?view=mine",Plans)).items.length,1);
      await assert.rejects(other.client.read(path,Plan),error=>error.state==="unavailable");
      assert.equal((await owner.client.read(path+"/bindings",Bindings)).items.length,0);
      assert.equal((await owner.client.read(path+"/events",SourceEvents)).items.length,0);
      const current=(await owner.client.read(path+"/periods",Periods)).items[0];
      assert.equal(current.manual_count,0);
      const manual=manualCommand(plan,current,"Explicit test run",randomUUID());
      const confirmed=await owner.client.send(manual);
      assert.equal(confirmed.result.manual_count,1);
      const updated=(await owner.client.read(path+"/periods",Periods)).items[0];
      assert.equal(updated.manuals.length,1);
      assert.equal(updated.manuals[0].status,"created");
      assert.equal(updated.manuals[0].rule_version,plan.rule_version);
      const itemPath="/items/"+updated.manuals[0].item_id;
      const item=await owner.client.read(itemPath,Item);
      assert.equal(item.state,"draft");
      await assert.rejects(other.client.read(itemPath,Item),error=>error.state==="unavailable");
      const edited=await owner.send("plan.edit",target,plan.revision,{name:"Changed",rule:{...input.rule,local_time:"11:40"}});
      const disabled=await owner.send("plan.disable",target,edited.revision);
      const enabled=await owner.send("plan.enable",target,disabled.revision);
      const successor=await owner.send("plan.replace",target,enabled.revision,{...input,calendar:"week"});
      const next=await owner.client.read("/plans/"+successor.successor_id,Plan);
      const prior=await owner.client.read(path,Plan);
      assert.equal(prior.replaced,true);
      assert.equal(prior.enabled,false);
      assert.equal(prior.successor_id,next.plan_id);
      assert.deepEqual((await owner.client.read("/plans?view=mine",Plans)).items.find(row=>row.plan_id===plan.plan_id),prior);
      assert.deepEqual((await owner.client.read(path+"/periods",Periods)).items[0].manuals,updated.manuals);
      assert.equal(next.calendar,"week");
      assert.ok(Date.parse(next.effective_from)>Date.now());
      assert.equal((await owner.send("plan.delete",{plan_id:next.plan_id},next.revision)).outcome,"deleted");
      assert.deepEqual(await owner.client.read(path,Plan),{...prior,successor_id:null});
      assert.equal((await owner.send("plan.delete",target,successor.revision)).outcome,"deleted");
    });
    await t.test("directory consent, suppressed statistics, maintenance handover, exit and receipt history",async()=>{
      const first=await owner.send("roster.create",{},null,{name:"Automation design"});
      const target={roster_id:first.roster_id};
      const path="/rosters/"+first.roster_id;
      const request=await owner.send("roster.invite",target,first.revision,{account_ref:other.caps.account_ref});
      const invite=(await other.client.read("/rosters?view=mine",Rosters)).items[0];
      assert.equal(invite.role,"invited");
      await assert.rejects(other.client.read(path+"/members",Members),error=>error.state==="unavailable");
      const membership={...target,membership_id:request.membership_id};
      const accepted=await other.send("roster.accept",membership,invite.revision);
      assert.equal((await owner.client.read(path+"/members",Members)).items.length,2);
      assert.equal((await owner.client.read(path+"/stats",Statistics)).status,"insufficient");
      const transferred=await owner.send("roster.transfer",membership,accepted.revision);
      await assert.rejects(owner.client.read(path+"/stats",Statistics),error=>error.state==="unavailable");
      const ended=await owner.send("roster.leave",{...target,membership_id:first.membership_id},transferred.revision);
      const records=await owner.client.read("/my/transition",Transitions);
      const entry=records.items.find(row=>row.category==="roster" && row.status==="ended" && row.reference===ended.event_ref);
      assert.ok(entry);
      const route="/roster-events/"+ended.event_ref;
      const receipt=await owner.client.read(route,RosterEvent);
      assert.deepEqual({...receipt,at:Date.parse(receipt.at)},
        {event_ref:ended.event_ref,kind:"leave",status:"ended",at:Date.parse(entry.at)});
      assert.deepEqual(await other.client.read(route,RosterEvent),receipt);
      await webApp(owner,async({click,text,visible})=>{
        await click("Departure and handover");
        await click(ended.event_ref);
        visible("Left roster or declined invitation");
        await click("Rosters");
        await click("Find roster event");
        await text("Roster event reference",ended.event_ref);
        await click("Verify event");
        visible("Left roster or declined invitation");
      });
      const current=(await other.client.read("/rosters?view=mine",Rosters)).items[0];
      assert.equal(current.role,"manager");
      const closed=await other.send("roster.close",target,current.revision);
      assert.equal(closed.outcome,"ended");
      assert.equal((await other.client.read("/roster-events/"+closed.event_ref,RosterEvent)).kind,"close");
      await assert.rejects(owner.client.read("/roster-events/"+closed.event_ref,RosterEvent),error=>error.state==="unavailable");
      await assert.rejects(other.client.read(route,RosterEvent),error=>error.state==="unavailable");
      assert.deepEqual(await owner.client.read(route,RosterEvent),receipt);
    });
    await t.test("private test agent, supported policy and session consent with the actual current member version",async()=>{
      const jwt=owner.jwt;
      await request("/api/v1/me/become-creator",{jwt,body:{}});
      const agent=await request("/api/v1/creator/agents",{jwt,body:{
        name:"Automation private",slug:"automation-"+randomUUID(),description:"Local integration only",connection_mode:"runtime",
        tags:["testing"],visibility:"private",price_per_call_cents:0,
      },expected:201});
      assert.ok((await owner.core.agents("owned",1)).items.some(row=>row.id===agent.id));
      const policy=await owner.core.policy(agent.id);
      assert.equal(policy.enabled,false);
      assert.ok(!policy.supported.length);
      const saved=await owner.core.savePolicy(agent.id,policy);
      assert.equal(saved.version,policy.version+1);
      const created=await owner.send("session.create",{},null,{agent_id:agent.id,title:"Automation notes"});
      const path="/sessions/"+created.session_id;
      const target={session_id:created.session_id};
      const invite=await owner.send("session.invite",target,created.revision,{role:"proposer",share_history:true});
      const application=await other.send("session.apply",{},null,{token:invite.fragment});
      assert.equal(application.version,"G2");
      const applicant=(await other.client.read("/session-invitations",Invitations)).items[0];
      const pending=await owner.client.read(path,Session);
      const applied=pending.members.find(m=>m.member_id===application.member_id);
      assert.ok(applied && applied.check_code===applicant.check_code);
      const next=await owner.send("session.confirm",{...target,member_id:application.member_id},applied.version,
        {applicant_ref:applied.applicant_ref,check_code:applied.check_code,share_history:true});
      const shared=await other.client.read(path,Session);
      assert.equal(shared.role,"proposer");
      assert.equal(shared.members.length,0);
      const proposed=await other.send("session.propose",target,null,{text:"Test proposal",member_id:shared.member_id});
      const view=await owner.client.read(path,Session);
      assert.equal(view.proposals.length,1);
      await other.send("session.withdraw",{...target,proposal_id:proposed.proposal_id},proposed.version);
      assert.equal((await other.client.read(path+"/turns",Turns)).items.length,0);
      await other.send("session.leave",{member_id:shared.member_id},next.version);
      await assert.rejects(other.client.read(path,Session),error=>error.state==="unavailable");
      const current=await owner.client.read(path,Session);
      const renamed=await owner.send("session.rename",target,current.revision,{title:"Archived notes"});
      await owner.send("session.archive",target,renamed.revision,{archived:true});
      assert.equal((await owner.client.read(path,Session)).state,"archived");
    });
    await t.test("the real WorkApp opens all five areas and changes only the signed-in account via Core",async()=>{
      await webApp(owner);
    });
    await t.test("the private workflow picker obtains the real current definition ID and version",async()=>{
      const entries=(await owner.core.agents("owned",1)).items;
      assert.ok(entries.length);
      const agentPath="/api/v1/creator/agents/"+entries[0].id;
      const jwt=owner.jwt;
      await request(agentPath+"/capabilities",{jwt,method:"PUT",body:{input_schema:{type:"object"},output_schema:{type:"object"}}});
      await request(agentPath+"/examples",{jwt,expected:201,body:{title:"Example",input_json:{task:"local"}}});
      const health=await request(agentPath+"/health-check",{jwt,body:{}});
      assert.ok(health.result==="fail" && health.availability);
      const created=await request("/api/v1/workflows",{jwt:owner.jwt,expected:201,body:{
        name:"Private workflow",nodes:[{key:"only",title:"Local",agent_id:entries[0].id}],
      }});
      assert.ok((await owner.core.workflows(1)).items.some(row=>row.id===created.id));
      const workflow=await owner.core.workflow(created.id);
      assert.ok(workflow.version>0 && workflow.version_id===created.version_id);
    });
    await t.test("the isolated private Agent accepts a text turn and its distinct resend without switching to ordinary replay",async()=>{
      const agent=(await owner.core.agents("owned",1)).items[0];
      const created=await owner.send("session.create",{},null,{agent_id:agent.id,title:"Offline resend check"});
      const target={session_id:created.session_id};
      const original=await owner.send("session.send",target,null,{text:"Private local test",reference:null});
      const resent=await owner.send("session.resend",{...target,turn_id:original.turn_id});
      assert.notEqual(resent.turn_id,original.turn_id);
      const path="/sessions/"+created.session_id;
      const session=await owner.client.read(path,Session);
      assert.equal(session.turns.length,2);
      assert.ok(session.turns.every(turn=>turn.input==="Private local test" && turn.files.length===0));
      await owner.send("session.archive",target,session.revision,{archived:true});
    });
    await t.test("the rendered Web owner reviews, uploads, sends and reads a protected attachment through Core",async()=>{
      const agent=(await owner.core.agents("owned",1)).items[0];
      const created=await owner.send("session.create",{},null,{agent_id:agent.id,title:"Web upload check"});
      const path="/sessions/"+created.session_id;
      await webApp(owner,async({host,click,text,perform,visible})=>{
        await click("Shared sessions");
        await click("Web upload check");
        await text("New message","Review just this file");
        const picker=host.querySelector('input[type="file"]');
        assert.ok(picker);
        Object.defineProperty(picker,"files",{configurable:true,value:[new File(["Web fixture"],"web-fixture.txt")]});
        await perform(()=>picker.dispatchEvent(new Event("change",{bubbles:true})));
        await click("Send message");
        visible("web-fixture.txt");
        assert.equal((await owner.client.read(path,Session)).turns.length,0);
        await click("Send and run");
        visible("Download · web-fixture.txt");
        assert.ok(!host.innerHTML.includes("/api/v1/attachments/"));
        assert.ok(!host.querySelector('[role="alert"]'));
        assert.equal(localStorage.length+sessionStorage.length,0);
      });
      const latest=await owner.client.read(path,Session);
      assert.equal(latest.turns.length,1);
      assert.equal(latest.turns[0].files.length,1);
      await owner.send("session.archive",{session_id:created.session_id},latest.revision,{archived:true});
    });
    await t.test("Core binds an owner upload to one private test turn and revokes the previous member download immediately",async()=>{
      const agent=(await owner.core.agents("owned",1)).items[0];
      const created=await owner.send("session.create",{},null,{agent_id:agent.id,title:"Offline attachment check"});
      const target={session_id:created.session_id};
      const path="/sessions/"+created.session_id;
      const invite=await owner.send("session.invite",target,created.revision,{role:"observer",share_history:true});
      const joined=await other.send("session.apply",{},null,{token:invite.fragment});
      const list=await owner.client.read("/sessions?agent_id="+agent.id+"&state=active&waiting=true",Sessions);
      assert.ok(list.items.some(row=>row.session_id===created.session_id));
      const applied=(await owner.client.read(path,Session)).members.find(row=>row.member_id===joined.member_id);
      const accepted=await owner.send("session.confirm",{...target,member_id:joined.member_id},applied.version,
        {applicant_ref:applied.applicant_ref,check_code:applied.check_code,share_history:true});
      const content="Private fixture for one local test turn";
      const file=new File([content],"fixture.txt",{type:"text/plain"});
      const address=await owner.core.upload(file,new AbortController().signal);
      const message=await owner.send("session.send",target,null,{text:"Inspect attachment",reference:null,file_urls:[address]});
      const details=await other.client.read(path,Session);
      const turn=details.turns.find(row=>row.turn_id===message.turn_id);
      assert.ok(turn && turn.input==="Inspect attachment" && turn.files.length===1);
      assert.equal(turn.files[0].kind,"attachment");
      assert.ok(!JSON.stringify(details).includes(address));
      const download=path+"/turns/"+turn.turn_id+"/files/"+turn.files[0].file_id;
      assert.equal(new TextDecoder().decode(await other.client.binary(download)),content);
      await owner.send("session.remove",{...target,member_id:joined.member_id},accepted.version);
      await assert.rejects(other.client.binary(download),error=>error.state==="unavailable");
      assert.equal(new TextDecoder().decode(await owner.client.binary(download)),content);
      const latest=await owner.client.read(path,Session);
      await owner.send("session.archive",target,latest.revision,{archived:true});
    });
  });

async function webApp(user,exercise) {
  const dom=new JSDOM("<!doctype html><html><body></body></html>",{url:"https://local.test/my/collaboration",pretendToBeVisual:true});
  for(const key of ["window","self","document","location","history","navigator","HTMLElement","HTMLInputElement","HTMLTextAreaElement","Event","MouseEvent","FormData","sessionStorage","localStorage"]) {
    Object.defineProperty(globalThis,key,{configurable:true,value:dom.window[key]});
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  globalThis.automationLogin={data:{jwt:user.jwt,user:{id:user.userId}},status:"authenticated"};
  const {act,createElement:h}=await import("react");
  const {createRoot}=await import("react-dom/client");
  const {WorkApp}=await import("@/components/collaboration/app");
  const host=document.createElement("div");
  document.body.append(host);
  const root=createRoot(host);
  async function perform(action) {
    await act(async()=>action());
    for(let retry=0;retry<30;retry++) {
      await act(async()=>{
        await Promise.all([...active]);
        await new Promise(resolve=>setImmediate(resolve));
      });
      if(!active.size) return;
    }
    throw Error("The workspace did not finish loading");
  }
  const click=label=>perform(()=>{
    const button=[...host.querySelectorAll("button")].find(row=>row.textContent.trim()===label);
    assert.ok(button && !button.disabled,"Expected active button "+label);
    button.click();
  });
  const text=(label,value)=>perform(()=>{
    const field=[...host.querySelectorAll("input,textarea")].find(e=>e.labels?.[0]?.textContent.trim().startsWith(label));
    assert.ok(field,"Expected field "+label);
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value").set.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  });
  const visible=label=>assert.ok(host.textContent.includes(label),"Expected visible state "+label);
  try {
    await perform(()=>root.render(h(WorkApp,{locale:"en",view:"list"})));
    if(exercise) {
      await exercise({host,click,text,perform,visible});
      return;
    }
    await click("Shared sessions");
    await click("Archived notes");
    visible("Archived");
    await click("Agent requests");
    visible("No requests awaiting your response");
    await click("Approval policies");
    await click("Automation private");
    visible("no configurable interaction capabilities");
    await click("Workflow questions");
    visible("No workflow questions for you");
    await click("Schedules");
    await click("New schedule");
    await text("Schedule name","UI schedule");
    await text("Time zone","UTC");
    await text("Local time",new Date(Date.now()+7200000).toISOString().slice(11,16));
    await text("Draft title","Private work");
    await text("Criterion 1","Check handover");
    await click("Create and enable");
    visible("Private work");
    await click("Periods");
    await click("Manual run");
    await text("Reason","Deliberate UI check");
    await click("Confirm another run");
    visible("Manual runs 1");
    assert.ok(host.querySelector('a[href^="/my/collaboration/"]'));
    await click("Rule");
    await click("Delete schedule");
    await click("Confirm deletion");
    await click("Rosters");
    await click("New roster");
    await text("Roster name","UI roster");
    await click("Create roster");
    await click("UI roster");
    visible("Insufficient sample");
    await click("Close roster");
    await click("Confirm closure");
    visible("Roster event reference");
    const closure=[...host.querySelectorAll("button")].find(row=>/^[a-f0-9-]{36}$/.test(row.textContent.trim()));
    assert.ok(closure);
    await click(closure.textContent.trim());
    visible("Roster closed");
    await click("Departure and handover");
    visible("Ended");
    assert.equal(localStorage.length+sessionStorage.length,0);
    assert.ok(!host.querySelector('[role="alert"]'));
    globalThis.automationLogin={data:null,status:"unauthenticated"};
    await perform(()=>root.render(h(WorkApp,{locale:"en",view:"list"})));
    assert.ok(!host.textContent.includes("Departure and handover"));
  } finally {
    await act(async()=>root.unmount());
    dom.window.close();
    delete globalThis.automationLogin;
  }
}
