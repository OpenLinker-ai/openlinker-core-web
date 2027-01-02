import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { loadSources, json, fixture, draft, brief, disclosure } from "./collaboration-harness.mjs";
import {
  attachmentReceipt, id, page, session, sessionRow, invitation, proposal, approval, question, policy, flowRow, flow, gate, item,
  plan, period, roster, member, transition, past, future,
} from "./collaboration-automation-fixtures.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.automationLogin;",
  "@/components/collaboration/context": "export const useWork=()=>globalThis.automationWork; export const useRead=(path,schema)=>globalThis.automationRead(path,schema);",
  "next/link": 'import React from "react"; export default ({prefetch,children,...props})=>React.createElement("a",props,children);',
});
const dom = new JSDOM("<!doctype html><body></body>",{ url:"https://example.test/my/collaboration" });
for (const key of ["window","self","document","location","navigator","HTMLElement","HTMLInputElement","HTMLTextAreaElement","Event","FormData","sessionStorage","localStorage"]) {
  Object.defineProperty(globalThis,key,{configurable:true,value:dom.window[key]});
}
globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const { act, createElement:h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AutomationHome, AutomationItem, AutomationDraft, AutomationPublish, AutomationEvidence } = await import("@/components/collaboration/extensions/automation/index");
const { automationCommands } = await import("@/lib/collaboration/extensions/automation/index");
const { WorkClient } = await import("@/lib/collaboration/client");
const allActions = Object.keys(automationCommands);
const login = { data:{jwt:"web-login", user:{id:id(60)}}, status:"authenticated" };
const button = (host,text) => {
  const candidate = [...host.querySelectorAll("button")].find(b => b.textContent.trim()===text);
  assert.ok(candidate, "Missing " + text + " in " + host.textContent);
  assert.equal(candidate.type,"button");
  return candidate;
};
const control = (host,name) => {
  const field = [...host.querySelectorAll("input,select,textarea")].find(e => e.getAttribute("aria-label")===name || e.labels?.[0]?.textContent.trim().startsWith(name));
  assert.ok(field,"Missing input " + name + " in " + host.textContent);
  return field;
};
const click = (host,label) => act(async () => button(host,label).click());
const check = (host,label) => act(async () => control(host,label).click());
async function change(host,label,value) {
  const field = control(host,label);
  await act(async()=>{
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field),"value").set.call(field,value);
    field.dispatchEvent(new Event(field.tagName==="SELECT"?"change":"input",{bubbles:true}));
  });
}
async function mount(features, responses, run, options={}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const commands = [], reads = [];
  const read = (path,schema) => {
    if (path) reads.push(path);
    const value = responses[path];
    if (value instanceof Error) return { state:value.message, data:null, reload:()=>{} };
    if (!value) return { state:"loading", data:null, reload:()=>{} };
    const parsed = schema.safeParse(value);
    return { state:!parsed.success?"retryable":parsed.data.items?.length===0?"loaded_empty":"loaded", data:parsed.data??null, reload:()=>{} };
  };
  const { sender,calls } = fixture(options.core ?? (()=>json({},404)));
  const originalFetch = globalThis.fetch;
  globalThis.fetch=sender;
  globalThis.automationLogin=login;
  globalThis.automationRead=read;
  globalThis.automationWork={
    locale:options.locale??"en", epoch:1, busy:false, refresh:()=>{}, features:options.features,
    available:(feature,existing=false)=>features.includes(feature) && (existing ||
      ((options.mode??"on")==="on" && !options.features?.finishing?.includes(feature))),
    caps:{account_ref:"SELF",deployment:"LOCAL",features,mode:options.mode??"on",allowed_actions:options.actions??allActions},
    run: async command => {
      commands.push(command);
      return options.run ? options.run(command) : {};
    },
    client:Object.assign(new WorkClient({jwt:login.data.jwt,window:"active",sender}),{
      read:async (path,schema)=>{const r=read(path,schema);if(!r.data)throw Error("unavailable");return r.data;},
    }),
  };
  const render = () => act(async()=>root.render(options.make?.() ?? h(AutomationHome)));
  try {
    await render();
    await run({host,render,commands,reads,calls,work:globalThis.automationWork});
    assert.equal(localStorage.length + sessionStorage.length,0);
    assert.equal(host.querySelectorAll("form form").length,0);
    for (const e of host.querySelectorAll("input,select,textarea")) assert.ok(e.labels?.length || e.getAttribute("aria-label"));
  } finally {
    await act(async()=>root.unmount());
    host.remove();
    globalThis.fetch=originalFetch;
  }
}

const paths = {
  session:"/sessions/"+id(20), flow:"/items/"+id(13)+"/flows", gates:"/gates?view=mine",
  plan:"/plans/"+id(30), roster:"/rosters/"+id(40),
};
const sessionData = () => ({"/sessions":page(sessionRow), "/session-invitations":page(), [paths.session]:session});

test("disabled or unknown features do not read anything or inject hidden disclosure fields", async()=>{
  const changes=[];
  await mount(["unknown"],{},({host,commands,reads,calls})=>{
    assert.equal(host.textContent,"");
    assert.deepEqual([calls.length,reads.length,commands.length],[0,0,0]);
    assert.ok(changes.every(([p,valid])=>valid && !Object.keys(p).length));
  },{make:()=>h("form",{},h(AutomationHome), h(AutomationItem,{item}),
    h(AutomationDraft,{item,work:{},draft,onChange:(...args)=>changes.push(args),onLoad:()=>{}}),
    h(AutomationPublish,{brief,onChange:(...args)=>changes.push(args)}),h(AutomationEvidence,{itemId:item.item_id,disclosure}))});
});

test("session owner reviews exact proposal text, confirms once, and sees no raw links or markup",async()=>{
  await mount(["sessions"],sessionData(),async({host,commands})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    assert.match(host.textContent,/Working/);
    assert.equal(host.querySelector("em"),null);
    await click(host,"Review proposal");
    assert.match(host.textContent,/message/);
    assert.match(host.textContent,/Inspect  build/);
    assert.equal(commands.length,0);
    await click(host,"Adopt and run");
    assert.deepEqual(commands,[{kind:"session.adopt",target:{session_id:id(20),proposal_id:id(53)},condition:"Q1",input:{text:proposal.text,member_id:id(51)}}]);
  });
});

test("sharing history requires explicit consent and an exact applicant check, guests cannot adopt or send",async()=>{
  await mount(["sessions"],sessionData(),async({host,commands})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    assert.match(host.textContent,/243726/);
    assert.ok(button(host,"Confirm applicant").disabled);
    await check(host,"I verified the account and code");
    await click(host,"Confirm applicant");
    assert.deepEqual(commands[0],{kind:"session.confirm",target:{session_id:id(20),member_id:id(52)},condition:"G2",
      input:{applicant_ref:invitation.applicant_ref,check_code:invitation.check_code,share_history:true}});
  });
  const guest = { ...sessionRow,role:"observer" };
  await mount(["sessions"],{ ...sessionData(),"/sessions":page(guest),[paths.session]:{ ...session,...guest,member_id:id(52),members:[],proposals:[] } },async({host,commands})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    assert.match(host.textContent,/Hello/);
    assert.doesNotMatch(host.textContent,/Review proposal|Confirm applicant|Send message|Propose message|Resend|Invite member/);
    assert.equal(commands.length,0);
  });
});

test("invitation is not auto-submitted or persisted, send buttons disappear in drain and a failed read is not an empty list",async()=>{
  const data = {"/sessions":new Error("retryable"),"/session-invitations":page(invitation)};
  await mount(["sessions"],data,async({host,commands})=>{
    await click(host,"共享会话");
    assert.ok(host.querySelector('[role="alert"]'));
    assert.doesNotMatch(host.textContent,/暂无会话|新建会话|申请加入/);
    assert.match(host.textContent,/243726/);
    assert.equal(commands.length,0);
  },{mode:"drain",locale:"zh"});
});

test("approval is private, explicitly confirmed, bound to the original request, and distinguished from execution",async()=>{
  await mount(["interactions"],{},async({host,calls})=>{
    await click(host,"Agent requests");
    await click(host,"Review approval");
    assert.match(host.textContent,/deploy/);
    assert.match(host.textContent,/<em>west<\/em>/);
    assert.equal(host.querySelector("em"),null);
    assert.ok(button(host,"Approve once").disabled);
    await check(host,"I checked the target and arguments");
    await click(host,"Approve once");
    assert.deepEqual(calls.filter(c=>c.method==="POST").map(c=>c.body),[{ decision:"approve",args_binding:approval.args_binding,policy_version:3 }]);
    assert.match(host.textContent,/execution.*unconfirmed/i);
  },{core:call=>call.path.endsWith("/answer")?json({id:approval.id,status:"answered"}):call.path.endsWith("/interactions")?json({items:[approval]}):json(approval)});
});

test("old login and denied reads cannot restore an earlier question",async()=>{
  let release;
  await mount(["interactions"],{},async({host,render})=>{
    await click(host,"Agent requests");
    await click(host,"Review question");
    globalThis.automationLogin={data:null,status:"unauthenticated"};
    await render();
    await act(async()=>release());
    assert.doesNotMatch(host.textContent,/Which tests|Send answer/);
  },{core:call=>call.path.endsWith("/interactions")?json({items:[question]}):new Promise(resolve=>{release=()=>resolve(json(question));})});
});

test("owner settings show only supported controls and send no capability claims",async()=>{
  await mount(["interactions"],{},async({host,calls})=>{
    await click(host,"Agent requests");
    await click(host,"Approval policies");
    await click(host,"Test agent");
    assert.match(host.textContent,/Bound MCP/);
    assert.doesNotMatch(host.textContent,/Auto-approve|Sandbox tool/);
    await change(host,"Public · Bound MCP","deny");
    await click(host,"Save policy");
    const command=calls.find(c=>c.method==="PUT");
    assert.equal(command.body.version,2);
    assert.equal(command.body.public.bound_mcp,"deny");
    assert.equal("supported" in command.body,false);
  },{core:call=>call.path.includes("/creator/agents?")?json({items:[{id:id(3),name:"Test agent"}],total:1}):
    call.method==="PUT"?json({...policy,...call.body,version:3}):json(policy)});
});

test("only the designated user chooses an exact workflow mapping and a note stays with the executor",async()=>{
  await mount(["flows","sessions"],{[paths.gates]:page(gate),["/gates/"+gate.gate_id]:gate},async({host,commands})=>{
    await click(host,"Workflow questions");
    await click(host,"Review question");
    assert.match(host.textContent,/Which cluster/);
    assert.match(host.textContent,/blue/);
    assert.match(host.textContent,/Only the executor/);
    assert.ok(button(host,"Send choice").disabled);
    await check(host,"Test");
    await change(host,"Note for the executor","Keep private");
    await click(host,"Send choice");
    assert.deepEqual(commands,[{kind:"gate.answer",target:{gate_id:id(10)},condition:"G4",
      input:{answer_term:id(14),outcome:"select",choice:"Test",note:"Keep private"}}]);
  });
});

test("only an active executor can confirm a reviewed workflow stage and a paused stage still blocks submission",async()=>{
  const responses = {[paths.flow]:page(flowRow),[paths.flow+"/"+flow.flow_id]:flow};
  await mount(["flows","sessions"],responses,async({host,commands})=>{
    await click(host,"View stages");
    assert.match(host.textContent,/Only for you/);
    assert.match(host.textContent,/blue/);
    assert.ok(button(host,"Confirm and start").disabled);
    await check(host,"I verified the input and current version");
    await click(host,"Confirm and start");
    assert.deepEqual(commands,[{kind:"gate.confirm",target:{gate_id:id(10)},condition:"G4",input:{lead_term:id(19),generation:3,plan_revision:2}}]);
  },{make:()=>h(AutomationItem,{item})});
  for (const patch of [{paused:true},{status:"stopping"},{status:"reconciling"}]) {
    const changes=[];
    await mount(["flows","sessions"],{[paths.flow]:page({...flowRow,...patch}),[paths.flow+"/"+flow.flow_id]:{...flow,...patch}},async({host})=>{
      await click(host,"View stages");
      assert.doesNotMatch(host.textContent,/Confirm and start|Bind workflow|Retry from/);
      assert.deepEqual(changes.at(-1),[{},false]);
    },{make:()=>h("div",{},h(AutomationItem,{item}),
      h("form",{},h(AutomationDraft,{item,draft,work:{item_id:item.item_id,lead_term:id(19)},onChange:(...args)=>changes.push(args),onLoad:()=>{}})))});
  }
});

test("an unverified stop is visible after cancellation without leaking private workflow data",async()=>{
  const row={...flowRow,status:"stopping",is_executor:false};
  await mount(["flows"],{[paths.flow]:page(row)},async({host,reads})=>{
    assert.match(host.textContent,/pending verification/i);
    assert.doesNotMatch(host.textContent,/View stages|Bind workflow|Confirm and start|blue|Only for you/);
    assert.ok(reads.every(p=>p===paths.flow));
  },{make:()=>h(AutomationItem,{item:{...item,state:"canceled"}})});
});

test("a plan creates only a private draft from explicit criteria and shows no external execution button",async()=>{
  await mount(["plans"],{"/plans?view=mine":page()},async({host,commands})=>{
    await click(host,"Schedules");
    await click(host,"New schedule");
    await change(host,"Schedule name","Routine");
    await change(host,"Time zone","Asia/Singapore");
    await change(host,"Local time","09:30");
    await change(host,"Draft title","Inspect");
    await change(host,"Criterion 1","Check");
    await click(host,"Create and enable");
    assert.deepEqual(commands,[{kind:"plan.create",target:{},condition:null,input:{
      name:"Routine",goal:"draft",calendar:"day",zone:"Asia/Singapore",rule:{day:1,local_time:"09:30",template:draft},
    }}]);
    assert.doesNotMatch(host.textContent,/Simulate event|Auto-publish/);
  });
});

test("period shows the winning source and old rule version, a double click cannot authorize two extra runs",async()=>{
  const today=new Date().toISOString().slice(0,10);
  const current={ ...period,period_key:today,starts_at:today+"T00:00:00Z",ends_at:new Date(Date.now()+86400000).toISOString() };
  await mount(["plans"],{"/plans?view=mine":page(plan),[paths.plan]:plan,[paths.plan+"/periods"]:page(current)},async({host,commands})=>{
    await click(host,"Schedules");
    await click(host,"Daily review");
    await click(host,"Periods");
    assert.match(host.textContent,/External event/);
    assert.match(host.textContent,/Rule v1/);
    await click(host,"Run again");
    await change(host,"Reason","Confirm");
    const confirm=button(host,"Confirm another run");
    await act(async()=>{confirm.click();confirm.click();});
    assert.equal(commands.length,1);
    const command=commands[0];
    assert.equal(command.kind,"plan.manual");
    assert.equal(command.condition,"K3");
    assert.equal(command.target.period_key,today);
    assert.equal(command.input.seen_count,1);
    assert.equal(command.input.reason,"Confirm");
    assert.match(command.input.manual_id,/^[0-9a-f-]{36}$/);
  },{run:()=>new Promise(()=>{})});
});

test("manual runs retain their own outcome and rule in a retired schedule",async()=>{
  const retired={...plan,goal:"agent",rule:{...plan.rule,template:{agent_id:id(21),input:{}}},
    enabled:false,replaced:true,next_at:null,rule_version:9};
  const attempts=["pending","needs_check","missed"].map((status,i)=>({...period.manuals[0],
    manual_id:id(72+i),status,rule_version:3+i,item_id:null,run_id:i===1?id(79):null}));
  const record={...period,source:"timer",sources:["timer"],item_id:null,run_id:id(80),
    manual_count:3,manual_remaining:0,manuals:attempts};
  await mount(["plans"],{"/plans?view=mine":page(retired),[paths.plan]:retired,[paths.plan+"/periods"]:page(record)},async({host})=>{
    await click(host,"Schedules");
    await click(host,"Daily review");
    await click(host,"Periods");
    const rows=[...host.querySelectorAll("article .cw-strip")];
    assert.equal(rows.length,3);
    for(const [i,label] of ["Pending","Needs verification","Missed"].entries()) {
      assert.ok(rows[i].textContent.includes(label));
      assert.ok(rows[i].textContent.includes("Rule v"+attempts[i].rule_version));
      assert.ok(rows[i].textContent.includes(attempts[i].manual_id));
      assert.equal(rows[i].querySelector("a")?.getAttribute("href"),i===1?"/run/"+id(79):undefined);
    }
    assert.doesNotMatch(host.textContent,/Run again|Confirm another run/);
  });
});

test("only the roster manager can transfer directory maintenance, small samples stay suppressed",async()=>{
  const data = {
    "/rosters?view=mine":page(roster), [paths.roster+"/members"]:page(member),
    [paths.roster+"/stats"]:{month:"2026-10",status:"insufficient",gap_band:null},
  };
  await mount(["rosters"],data,async({host,commands,reads})=>{
    await click(host,"Rosters");
    await click(host,"Design");
    assert.match(host.textContent,/Insufficient sample/);
    assert.doesNotMatch(host.textContent,/Export|Take over|Revoke all/);
    await click(host,"Transfer maintenance");
    assert.equal(commands.length,0);
    await click(host,"Confirm transfer");
    assert.deepEqual(commands,[{kind:"roster.transfer",condition:"R7",target:{roster_id:id(40),membership_id:id(42)},input:{}}]);
    assert.ok(reads.every(p=>!p.includes("/transition")));
  });
  await mount(["rosters"],{ ...data,"/rosters?view=mine":page({...roster,role:"member"}) },async({host,commands,reads})=>{
    await click(host,"Rosters");
    await click(host,"Design");
    assert.doesNotMatch(host.textContent,/Transfer maintenance|Invite person|Close roster/);
    assert.ok(reads.every(p=>!p.includes("stats")));
    await click(host,"Leave roster");
    await click(host,"Confirm leaving");
    assert.deepEqual(commands,[{kind:"roster.leave",condition:"R7",target:{roster_id:id(40),membership_id:id(41)},input:{}}]);
  });
});

test("departure shows only my responsibility groups with no cross-user lookup or bulk action",async()=>{
  const records = ["ended","valid","holder_action","needs_check"].map((status,i)=>({...transition,reference:"REF-"+i,status}));
  await mount(["rosters"],{"/my/transition":page(...records)},async({host,reads,commands})=>{
    await click(host,"离职与交接");
    for (const label of ["已结束","仍有效","待持有人处理","待核实"]) assert.ok(host.textContent.includes(label));
    assert.equal(host.querySelectorAll("input,select").length,0);
    assert.ok(reads.every(p=>p==="/my/transition"));
    assert.equal(commands.length,0);
  },{locale:"zh"});
});


test("the first stage is planned against the live workflow definition, not a guessed version or another session",async()=>{
  const data = {[paths.flow]:page(),"/sessions":page(sessionRow),[paths.session]:session};
  const workflow = { id:id(15), name:"Compile", status:"active" };
  await mount(["sessions","flows"],data,async({host,commands,calls})=>{
    await click(host,"Bind workflow");
    await change(host,"Owned session",sessionRow.session_id);
    await change(host,"Workflow 1",workflow.id);
    assert.match(host.textContent,/v5/);
    await change(host,"Input 1",'{"job":"lint"}');
    await click(host,"Save stages");
    assert.equal(calls.filter(c=>c.method!=="GET").length,0);
    assert.deepEqual(commands,[{kind:"flow.create",target:{item_id:id(13)},condition:"J5",
      input:{lead_term:id(19),session_id:id(20),stages:[
        {workflow_id:id(15),definition_id:id(16),version:5,expected_current_version:5,input:{job:"lint"},max_attempts:1},
      ]}}]);
  },{make:()=>h(AutomationItem,{item}),core:call=>call.path.includes("/workflows?")?
    json({items:[workflow],page:1,size:50,total:1}):json({...workflow,version:5,version_id:id(16)})});
});

test("only a verified personal source can be explicitly bound to a draft schedule, events have no replay action",async()=>{
  const source={connection_id:id(60),object_ref:"project-A",label:"Issue updates"};
  const event={event_ref:"EVENT-7",status:"needs_check",received_at:past,period_key:null};
  const rows={
    "/plans?view=mine":page(plan),[paths.plan]:plan,[paths.plan+"/bindings"]:page(),
    [paths.plan+"/events"]:page(event),["/plan-connections?plan_id="+plan.plan_id]:page(source),
  };
  await mount(["plans"],rows,async({host,commands})=>{
    await click(host,"Schedules");
    await click(host,"Daily review");
    await click(host,"Event sources");
    assert.match(host.textContent,/EVENT-7/);
    assert.doesNotMatch(host.textContent,/Reprocess|Trigger event/);
    await click(host,"Connect source");
    assert.deepEqual(commands,[{kind:"plan.bind",target:{plan_id:plan.plan_id},condition:"A7",
      input:{connection_id:id(60),object_ref:"project-A"}}]);
  });
});

test("in-flight invitations need consent, and the returned fragment is only shown in this view",async()=>{
  await mount(["sessions"],sessionData(),async({host,commands})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    await click(host,"Invite member");
    assert.ok(button(host,"Create invitation").disabled);
    await check(host,"Share past and future turns");
    await click(host,"Create invitation");
    assert.deepEqual(commands,[{kind:"session.invite",target:{session_id:id(20)},condition:"S5",
      input:{role:"observer",share_history:true}}]);
    assert.ok(host.textContent.includes("single-use-value") || [...host.querySelectorAll("input,textarea")].some(e=>e.value.includes("single-use-value")));
    assert.ok(!location.href.includes("single-use-value"));
    await click(host,"Dismiss invitation");
    assert.ok(!host.innerHTML.includes("single-use-value"));
  },{run:()=>({session_id:id(20),member_id:id(56),version:"G1",fragment:"single-use-value"})});
});

test("deployments with no affirmative action grants remain read-only",async()=>{
  await mount(["sessions","plans","rosters"],sessionData(),async({host,commands})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    assert.doesNotMatch(host.textContent,/Create session|Invite member|Archive session|Review proposal|Confirm applicant|Send message/);
    assert.equal(commands.length,0);
  },{actions:[]});
});


test("session files use a fresh authenticated local download and are never turned into remote links",async()=>{
  await mount(["sessions"],sessionData(),async({host,calls,work})=>{
    const reads=[];
    const readBinary=work.client.binary.bind(work.client);
    work.client.binary=(path,signal)=>{ reads.push(path); return readBinary(path,signal); };
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    const file=[...host.querySelectorAll("button")].find(e=>e.textContent.includes("test.txt"));
    assert.ok(file);
    assert.equal(host.querySelector("a[href^=http]"),null);
    await act(async()=>file.click());
    assert.deepEqual(reads,[paths.session+"/turns/"+id(54)+"/files/"+id(55)]);
    const request=calls.find(c=>c.path.endsWith("/files/"+id(55)));
    assert.equal(request.path,"/api/v1/collaboration/sessions/"+id(20)+"/turns/"+id(54)+"/files/"+id(55));
    assert.equal(request.headers.get("authorization"),"Bearer web-login");
    assert.equal(request.cache,"no-store");
    assert.equal(request.redirect,"error");
    assert.ok(host.querySelector('[role="alert"]'));
  },{core:()=>json({},403)});
});

test("resending requires a separate confirmation of the original input and never calls the ordinary run replay endpoint",async()=>{
  await mount(["sessions"],sessionData(),async({host,commands,calls})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    await click(host,"Resend");
    assert.equal(commands.length,0);
    await click(host,"Confirm new turn");
    assert.equal(commands[0].kind,"session.resend");
    assert.equal(commands[0].target.session_id,id(20));
    assert.ok(Object.values(commands[0].target).includes(id(54)));
    assert.deepEqual(commands[0].input,{});
    assert.ok(calls.every(c=>!c.path.includes("/replay")));
  });
});


test("the detail must still match the listed request, executor, original arguments and policy",async()=>{
  for (const change of [{arguments:{changed:true}},{policy_version:4},{attempt_id:id(23)},{args_binding:"a".repeat(64)},{deadline:past}]) {
    await mount(["interactions"],{},async({host,calls})=>{
      await click(host,"Agent requests");
      await click(host,"Review approval");
      assert.doesNotMatch(host.textContent,/Approve once|west|changed/);
      assert.ok(host.querySelector('[role="alert"]'));
      assert.ok(calls.every(c=>c.method==="GET"));
    },{core:call=>call.path.endsWith("/interactions")?json({items:[approval]}):json({...approval,...change})});
  }
});

test("a question binds its response, a lost receipt hides the body and status history contains no approval material",async()=>{
  await mount(["interactions"],{},async({host,calls})=>{
    await click(host,"Agent requests");
    await click(host,"Review question");
    assert.ok(button(host,"Send answer").disabled);
    await change(host,"Your answer","Run selected tests");
    await click(host,"Send answer");
    assert.match(host.textContent,/unconfirmed/i);
    assert.doesNotMatch(host.textContent,/Which tests|Send answer/);
    await click(host,"Run history");
    assert.match(host.textContent,/Answer did not take effect/);
    assert.equal(calls.filter(c=>c.method==="POST").length,1);
    assert.deepEqual(calls.find(c=>c.method==="POST").body,{
      decision:"answer",answer:"Run selected tests",args_binding:question.args_binding,policy_version:question.policy_version,
    });
  },{core:call=>call.method==="POST"?json({},409):call.path.includes("/runs/")?
    json({items:[{id:question.id,kind:"question",status:"ineffective",deadline:future}]}):
    call.path.endsWith("/interactions")?json({items:[question]}):json(question)});
});

test("the dedicated interaction authority can still resolve the exact existing approval while work items drain",async()=>{
  await mount(["interactions"],{},async({host,calls})=>{
    await click(host,"Agent requests");
    await click(host,"Review approval");
    assert.ok(button(host,"Approve once").disabled);
    await check(host,"I checked the target and arguments");
    assert.equal(button(host,"Approve once").disabled,false);
    await check(host,"I checked the target and arguments");
    await click(host,"Deny");
    assert.deepEqual(calls.at(-1).body,{decision:"deny",args_binding:approval.args_binding,policy_version:3});
  },{mode:"drain",features:{finishing:[],extensions:["interactions"]},core:call=>call.method==="POST"?json({id:approval.id,status:"answered"}):
    call.path.endsWith("/interactions")?json({items:[approval]}):json(approval)});
});

test("a question is hand-written for another current term without copying a previous stage result",async()=>{
  const next = { ...flow.stages[1], status:"planned", gate:null };
  const row = {...flowRow,status:"planning"};
  const active = { ...flow, status:"planning", allowed_actions:["flow.question"], stages:[flow.stages[0],next] };
  await mount(["flows","sessions"],{[paths.flow]:page(row),[paths.flow+"/"+flow.flow_id]:active},async({host,commands})=>{
    await click(host,"View stages");
    await click(host,"Prepare question");
    assert.ok(button(host,"Send question").disabled);
    assert.equal(control(host,"Designated person").querySelector('option[value="'+id(19)+'"]'),null);
    await change(host,"Designated person",id(14));
    await change(host,"Question for this stage","Proceed?");
    await change(host,"Evidence to share","Checked");
    await change(host,"Option 1","Test");
    await change(host,"Mapped input 1",'{"zone":"green"}');
    await click(host,"Send question");
    assert.deepEqual(commands,[{kind:"flow.question",target:{flow_id:flow.flow_id,stage_id:next.stage_id},condition:"W9",
      input:{lead_term:id(19),plan_revision:2,generation:3,upstream_generation:2,answer_term:id(14),
        question:"Proceed?",evidence:"Checked",options:[{label:"Test",input:{zone:"green"}}],material_until:null}}]);
  },{make:()=>h(AutomationItem,{item})});
});

test("lapsed and conflicting gates reveal no input, supplementation and rejection cannot submit a selected option",async()=>{
  for (const change of [{version:7},{answer_by:past},{answer_term:id(55)},{options:[{label:"Test",input:{bad:true}}]}]) {
    await mount(["flows","sessions"],{[paths.gates]:page(gate),["/gates/"+gate.gate_id]:{...gate,...change}},async({host,commands})=>{
      await click(host,"Workflow questions");
      await click(host,"Review question");
      assert.doesNotMatch(host.textContent,/Send choice|blue|Which cluster/);
      assert.ok(host.querySelector('[role="alert"]'));
      assert.equal(commands.length,0);
    });
  }
  for (const [label,outcome] of [["Request more evidence","supplement"],["Reject this path","reject"]]) {
    await mount(["flows","sessions"],{[paths.gates]:page(gate),["/gates/"+gate.gate_id]:gate},async({host,commands})=>{
      await click(host,"Workflow questions");
      await click(host,"Review question");
      await check(host,"Test");
      await click(host,label);
      if(outcome==="reject") await click(host,"Confirm rejection");
      assert.deepEqual(commands[0].input,{answer_term:gate.answer_term,outcome,choice:null,note:null});
    });
  }
});

test("controls bind the original flow version and generation, superseded stages cannot silently start",async()=>{
  const patch={...flow,stages:[flow.stages[0],{...flow.stages[1],current_version:6}]};
  await mount(["flows","sessions"],{[paths.flow]:page(flowRow),[paths.flow+"/"+flow.flow_id]:patch},async({host,commands})=>{
    await click(host,"View stages");
    assert.match(host.textContent,/v6/);
    assert.doesNotMatch(host.textContent,/Confirm and start/);
    await click(host,"Pause workflow");
    assert.deepEqual(commands,[{kind:"flow.pause",target:{flow_id:flow.flow_id},condition:"W9",
      input:{lead_term:id(19),generation:3,plan_revision:2}}]);
  },{make:()=>h(AutomationItem,{item})});
});

test("replanning shows the exact affected definition and blocks choosing a newer unseen revision",async()=>{
  for(const version of [6,7]) {
    const row={...flowRow,status:"needs_replan"};
    const changes={current_definition_id:id(65),current_version:6,fields:["edges"],added:["archive"],
      removed:["legacy"],modified:[{key:"compile",fields:["agent","config"]}]};
    const active={...flow,...row,allowed_actions:["flow.retry"],stages:[flow.stages[0],
      {...flow.stages[1],gate:null,status:"needs_replan",current_version:6,definition_changes:changes}]};
    const workflow={id:id(15),name:"Compile",status:"active"};
    await mount(["flows","sessions"],{[paths.flow]:page(row),[paths.flow+"/"+flow.flow_id]:active},async({host,commands})=>{
      await click(host,"View stages");
      for(const text of ["Connections","Added","archive","Removed","legacy","compile","Agent","Configuration",id(65)]) {
        assert.ok(host.textContent.includes(text),text);
      }
      await click(host,"Retry from stage 2");
      assert.match(host.textContent,/archive/);
      assert.ok(button(host,"Confirm new plan").disabled);
      await change(host,"Workflow 2",workflow.id);
      await change(host,"Input 2",'{"job":"check"}');
      if(version===7){
        assert.match(host.textContent,/Refresh the stages/);
        assert.ok(button(host,"Confirm new plan").disabled);
        assert.equal(commands.length,0);
      }else{
        await click(host,"Confirm new plan");
        assert.equal(commands.length,1);
        assert.equal(commands[0].input.stages[0].definition_id,id(65));
        assert.equal(commands[0].input.stages[0].expected_current_version,6);
        assert.ok(!JSON.stringify(commands).includes("archive"));
      }
    },{make:()=>h(AutomationItem,{item}),core:call=>call.path.includes("/workflows?")?
      json({items:[workflow],page:1,size:50,total:1}):json({...workflow,version,version_id:id(version===6?65:66)})});
  }
});

test("a completed workflow needs a full new definition selection and confirmation before replacing its dependent stages",async()=>{
  const row = { ...flowRow,status:"completed",blocked:false };
  const active = { ...flow, ...row, allowed_actions:["flow.retry"],stages:[flow.stages[0],
    {...flow.stages[1],status:"success",run_id:id(64),gate:null,current_version:6,
      definition_changes:{current_definition_id:id(65),current_version:6,fields:["name"],added:[],removed:[],modified:[]}}] };
  const workflow = { id:id(15), name:"Compile", status:"active" };
  await mount(["flows","sessions"],{[paths.flow]:page(row),[paths.flow+"/"+flow.flow_id]:active},async({host,commands})=>{
    await click(host,"View stages");
    await click(host,"Retry from stage 2");
    assert.ok(button(host,"Confirm new plan").disabled);
    await change(host,"Workflow 2",workflow.id);
    await change(host,"Input 2",'{"job":"check"}');
    await click(host,"Confirm new plan");
    assert.deepEqual(commands,[{kind:"flow.retry",target:{flow_id:flow.flow_id},condition:"W9",
      input:{lead_term:id(19),generation:3,plan_revision:2,stage_id:id(11),
        stages:[{workflow_id:id(15),definition_id:id(65),version:6,expected_current_version:6,input:{job:"check"},max_attempts:1}]}}]);
  },{make:()=>h(AutomationItem,{item}),core:call=>call.path.includes("/workflows?")?
    json({items:[workflow],page:1,size:50,total:1}):json({...workflow,version:6,version_id:id(65)})});
});

test("an existing schedule keeps its original goal even when changing frequency or time zone",async()=>{
  const agent={...plan,goal:"agent",rule:{...plan.rule,template:{agent_id:id(22),input:{task:"report"}}}};
  for (const row of [plan,agent]) {
    await mount(["plans"],{"/plans?view=mine":page(row),[paths.plan]:row},async({host,commands})=>{
      await click(host,"Schedules");
      await click(host,row.name);
      await click(host,"Edit schedule");
      assert.ok(control(host,"Goal").disabled);
      assert.equal(control(host,"Goal").value,row.goal);
      await change(host,"Time zone","Europe/Berlin");
      await click(host,"Replace schedule");
      if (row.goal==="draft") assert.match(host.textContent,/reconnect/i);
      await click(host,"Confirm replacement");
      assert.equal(commands.length,1);
      assert.equal(commands[0].input.goal,row.goal);
      assert.equal(commands[0].input.zone,"Europe/Berlin");
      assert.deepEqual(commands[0].input.rule,row.rule);
    });
  }
});

test("replaced schedules retain their periods, point to a live successor and only allow deletion",async()=>{
  const next={...plan,name:"New weekly",calendar:"week",plan_id:id(81)};
  for (const successor_id of [next.plan_id,null]) {
    const old={...plan,enabled:false,next_at:null,replaced:true,successor_id};
    const rows={"/plans?view=mine":page(old),[paths.plan]:old,["/plans/"+next.plan_id]:next,
      [paths.plan+"/periods"]:page({...period,manual_remaining:0})};
    await mount(["plans"],rows,async({host,commands,reads})=>{
      await click(host,"Schedules");
      assert.match(host.textContent,/Replaced/);
      await click(host,old.name);
      assert.match(host.textContent,/Replaced/);
      assert.doesNotMatch(host.textContent,/Enable schedule|Disable schedule|Edit schedule|Event sources/);
      assert.ok(button(host,"Delete schedule"));
      await click(host,"Periods");
      assert.ok(host.querySelector('a[href="/my/collaboration/'+period.item_id+'"]'));
      assert.doesNotMatch(host.textContent,/Run again|Confirm another run/);
      await click(host,"Rule");
      if (successor_id) {
        await click(host,"View replacement");
        assert.match(host.textContent,/New weekly/);
        assert.ok(button(host,"Edit schedule"));
      } else {
        assert.doesNotMatch(host.textContent,/View replacement/);
        await click(host,"Delete schedule");
        await click(host,"Confirm deletion");
      }
      assert.deepEqual(commands,successor_id?[]:[{kind:"plan.delete",target:{plan_id:plan.plan_id},condition:"A7",input:{}}]);
      assert.ok(reads.every(path=>!path.includes("connections") && !path.includes("bindings")));
    });
  }
});

test("replacement on another device closes stale editor, source and enable controls while a paused plan can resume",async()=>{
  for (const tab of ["Edit schedule","Event sources",null]) {
    const paused={...plan,enabled:false,next_at:null};
    const rows={"/plans?view=mine":page(paused),[paths.plan]:paused,[paths.plan+"/bindings"]:page(),
      [paths.plan+"/events"]:page(),["/plan-connections?plan_id="+plan.plan_id]:page()};
    await mount(["plans"],rows,async({host,commands,reads,render})=>{
      await click(host,"Schedules");
      await click(host,plan.name);
      assert.ok(button(host,"Enable schedule"));
      if (tab) await click(host,tab);
      rows[paths.plan]={...paused,replaced:true,revision:"A8",successor_id:id(82)};
      reads.length=0;
      await render();
      assert.match(host.textContent,/Replaced/);
      assert.doesNotMatch(host.textContent,/Enable schedule|Edit schedule|Save rule|Event sources|Connected sources/);
      assert.ok(button(host,"Delete schedule"));
      assert.ok(reads.every(path=>!path.includes("connections") && !path.includes("bindings")));
      assert.equal(commands.length,0);
    });
  }
});

test("editing the clock updates one rule, changing calendars requires a successor at the next boundary",async()=>{
  for (const replacement of [false,true]) {
    await mount(["plans"],{"/plans?view=mine":page(plan),[paths.plan]:plan},async({host,commands})=>{
      await click(host,"Schedules");
      await click(host,"Daily review");
      await click(host,"Edit schedule");
      await change(host,"Local time","10:10");
      if (replacement) {
        await change(host,"Frequency","week");
        await change(host,"Weekday","3");
        assert.match(host.textContent,/next uncovered/i);
        assert.doesNotMatch(host.textContent,/Save rule/);
        await click(host,"Replace schedule");
        assert.equal(commands.length,0);
        await click(host,"Confirm replacement");
      } else await click(host,"Save rule");
      const rule={...plan.rule,local_time:"10:10",day:replacement?3:1};
      assert.deepEqual(commands,[{kind:replacement?"plan.replace":"plan.edit",condition:"A7",target:{plan_id:plan.plan_id},
        input:replacement?{name:plan.name,zone:plan.zone,goal:"draft",calendar:"week",rule}:{name:plan.name,rule}}]);
    });
  }
});

test("a personal Agent schedule refuses duplicate JSON properties, excludes invitations, and never accepts events",async()=>{
  await mount(["plans"],{"/plans?view=mine":page()},async({host,commands,calls})=>{
    await click(host,"Schedules");
    await click(host,"New schedule");
    await change(host,"Schedule name","Single agent");
    await change(host,"Goal","agent");
    await change(host,"Time zone","UTC");
    await change(host,"Local time","14:00");
    assert.doesNotMatch(host.textContent,/Shared agents|Event sources|Draft title|Workflow/);
    await click(host,"Test agent");
    await change(host,"Agent input",'{"a":1,"a":2}');
    assert.ok(button(host,"Create and enable").disabled);
    await change(host,"Agent input",'{"task":"lint"}');
    await click(host,"Create and enable");
    assert.deepEqual(commands[0].input,{name:"Single agent",goal:"agent",calendar:"day",zone:"UTC",
      rule:{day:1,local_time:"14:00",template:{agent_id:id(3),input:{task:"lint"}}}});
    assert.ok(calls.every(c=>!c.path.includes("shared-agents")));
  },{core:()=>json({items:[{id:id(3),name:"Test agent"}],total:1})});
});

test("a wrong period identity, disabled schedule, or unknown response cannot authorize a silent second attempt",async()=>{
  const current={ ...period,starts_at:new Date(Date.now()-86400000).toISOString(),ends_at:new Date(Date.now()+86400000).toISOString() };
  for (const [enabled,pid] of [[false,plan.plan_id],[true,id(77)],[true,plan.plan_id]]) {
    const row={ ...plan,enabled,next_at:enabled?plan.next_at:null };
    await mount(["plans"],{"/plans?view=mine":page(row),[paths.plan]:row,[paths.plan+"/periods"]:page({...current,plan_id:pid})},
      async({host,commands})=>{
        await click(host,"Schedules");
        await click(host,"Daily review");
        await click(host,"Periods");
        if (enabled && pid===plan.plan_id) {
          await click(host,"Run again");
          await change(host,"Reason","A deliberate second run");
          await click(host,"Confirm another run");
          assert.match(host.textContent,/unconfirmed/i);
          assert.doesNotMatch(host.textContent,/Confirm another run|Run again/);
          assert.equal(commands.length,1);
        } else {
          assert.doesNotMatch(host.textContent,/Run again/);
          if (pid!==plan.plan_id) assert.equal(host.querySelectorAll("a").length,0);
          assert.equal(commands.length,0);
        }
      },{run:()=>null});
  }
});

test("when a draft deadline repeats the user explicitly chooses which offset to submit",async()=>{
  await mount(["plans"],{"/plans?view=mine":page()},async({host,commands})=>{
    await click(host,"Schedules");
    await click(host,"New schedule");
    await change(host,"Schedule name","DST");
    await change(host,"Time zone","America/New_York");
    await change(host,"Local time","15:00");
    await change(host,"Draft title","Fall");
    await change(host,"Criterion 1","Check");
    await change(host,"Draft deadline","2027-03-14T02:30");
    assert.ok(button(host,"Create and enable").disabled);
    await change(host,"Draft deadline","2027-11-07T01:30");
    assert.ok(button(host,"Create and enable").disabled);
    const choices = Array.from(control(host,"UTC offset").options).map(o=>o.value).filter(Boolean);
    assert.equal(choices.length,2);
    await change(host,"UTC offset",choices[1]);
    await click(host,"Create and enable");
    assert.equal(commands[0].input.rule.template.due_at,"2027-11-07T01:30:00-05:00");
    assert.equal(commands[0].input.rule.template.due_zone,"America/New_York");
  });
});

test("scheduled sources are disconnected with an explicit confirmation and no delivery replay",async()=>{
  const source={binding_id:id(61),connection_id:id(60),object_ref:"project-A",label:"Issue updates"};
  const rows={
    "/plans?view=mine":page(plan),[paths.plan]:plan,[paths.plan+"/bindings"]:page(source),
    [paths.plan+"/events"]:page(),["/plan-connections?plan_id="+plan.plan_id]:page(),
  };
  await mount(["plans"],rows,async({host,commands})=>{
    await click(host,"Schedules");
    await click(host,"Daily review");
    await click(host,"Event sources");
    assert.doesNotMatch(host.textContent,/Connect source|Trigger event/);
    await click(host,"Disconnect source");
    assert.equal(commands.length,0);
    await click(host,"Confirm disconnection");
    assert.deepEqual(commands,[{kind:"plan.unbind",target:{plan_id:plan.plan_id,binding_id:id(61)},condition:"A7",input:{}}]);
  });
});

test("an invitation reveals no members or statistics until accepted, decline only ends my own membership",async()=>{
  for (const accept of [true,false]) {
    await mount(["rosters"],{"/rosters?view=mine":page({...roster,role:"invited"})},async({host,reads,commands})=>{
      await click(host,"Rosters");
      await click(host,"Design");
      assert.ok(reads.every(p=>p==="/rosters?view=mine"));
      assert.doesNotMatch(host.textContent,/Invite person|Transfer maintenance|Close roster/);
      if(accept) await click(host,"Join roster");
      else {
        await click(host,"Decline invitation");
        await click(host,"Confirm declining");
      }
      assert.deepEqual(commands,[{kind:accept?"roster.accept":"roster.leave",condition:"R7",
        target:{roster_id:roster.roster_id,membership_id:roster.membership_id},input:{}}]);
    });
  }
});

test("only known published ranges are shown, and invitations use account references rather than names",async()=>{
  for (const band of ["5–9","9 individuals"]) {
    const rows={"/rosters?view=mine":page(roster),[paths.roster+"/members"]:page(member),
      [paths.roster+"/stats"]:{month:"2026-10",status:"published",gap_band:band}};
    await mount(["rosters"],rows,async({host,commands})=>{
      await click(host,"Rosters");
      await click(host,"Design");
      if (band==="5–9") assert.ok(host.textContent.includes(band));
      else assert.ok(!host.textContent.includes(band));
      await click(host,"Invite person");
      await change(host,"Account reference","Rin");
      assert.ok(button(host,"Send invitation").disabled);
      await change(host,"Account reference",id(70));
      await click(host,"Send invitation");
      assert.deepEqual(commands,[{kind:"roster.invite",target:{roster_id:roster.roster_id},condition:"R7",input:{account_ref:id(70)}}]);
    });
  }
});

test("the personal transition list remains usable when rosters are disabled and never reveals malformed references",async()=>{
  const rows={"/my/transition":page({...transition,category:"session",title:"Body must be hidden"})};
  await mount(["items","sessions"],rows,async({host,reads})=>{
    await click(host,"Departure and handover");
    assert.ok(reads.every(p=>p==="/my/transition"));
    assert.doesNotMatch(host.textContent,/Body must be hidden|Rosters|P-92/);
    assert.ok(host.querySelector('[role="alert"]'));
  });
});

test("roster event lookup only requests a submitted reference and discards stale or mismatched results",async()=>{
  const first=id(81);
  const second=id(82);
  const route="/roster-events/";
  const record={event_ref:first,kind:"remove",status:"ended",at:past};
  const rows={"/rosters?view=mine":page(),[route+first]:record,[route+second]:new Error("unavailable")};
  await mount(["rosters"],rows,async({host,reads,commands,render})=>{
    await click(host,"Rosters");
    await click(host,"Find roster event");
    for (const value of [" ","invalid",first+"?name=other"]) {
      await change(host,"Roster event reference",value);
      assert.ok(button(host,"Verify event").disabled);
    }
    await change(host,"Roster event reference"," "+first+" ");
    assert.ok(reads.every(p=>p==="/rosters?view=mine"));
    await click(host,"Verify event");
    assert.ok(reads.includes(route+first));
    assert.match(host.textContent,/Removed from roster or invitation withdrawn/);
    assert.ok(host.querySelector('time[datetime="'+past+'"]'));
    await change(host,"Roster event reference",second);
    assert.doesNotMatch(host.textContent,/Removed from roster/);
    assert.ok(!reads.includes(route+second));
    await click(host,"Verify event");
    assert.match(host.textContent,/This information is unavailable/);
    rows[route+second]=record;
    await render();
    assert.match(host.textContent,/Could not verify/);
    assert.doesNotMatch(host.textContent,/Removed from roster/);
    assert.ok(!host.textContent.includes(first));
    rows[route+second]={...record,event_ref:second,kind:"disabled",name:"private roster"};
    await render();
    assert.doesNotMatch(host.textContent,/private roster|Account disabled/);
    rows[route+second]={...record,event_ref:second,kind:"disabled"};
    await render();
    assert.match(host.textContent,/Account disabled/);
    await click(host,"Close");
    assert.doesNotMatch(host.textContent,/Account disabled|Verify event/);
    assert.equal(commands.length,0);
    assert.ok(reads.every(p=>["/rosters?view=mine",route+first,route+second].includes(p)));
  },{actions:[]});
});

test("only ended roster references open a receipt in handover while the feature is available",async()=>{
  const row={...transition,category:"roster",status:"ended",responsible:"roster_manager",reference:id(83)};
  const path="/roster-events/"+row.reference;
  const records=page(row,{...row,status:"valid",reference:id(84)},
    {...row,category:"plan",reference:id(85)},{...row,status:"needs_check",reference:id(86)});
  const rows={"/my/transition":records,[path]:{event_ref:row.reference,kind:"expired",status:"ended",at:past}};
  for(const [locale,title,label] of [["zh","离职与交接","名册邀请已过期"],["en","Departure and handover","Roster invitation expired"]]) {
    await mount(["rosters"],rows,async({host,reads,commands})=>{
      await click(host,title);
      assert.ok(reads.every(p=>p==="/my/transition"));
      assert.ok(![...host.querySelectorAll("button")].some(b=>[id(84),id(85),id(86)].includes(b.textContent)));
      await click(host,row.reference);
      assert.ok(reads.includes(path));
      assert.ok(host.textContent.includes(label));
      assert.equal(host.querySelectorAll("time").length,records.items.length);
      await click(host,row.reference);
      assert.ok(!host.textContent.includes(label));
      assert.equal(commands.length,0);
      assert.ok(reads.every(p=>p==="/my/transition" || p===path));
    },{locale,mode:"drain"});
  }
  await mount(["items"],rows,async({host,reads})=>{
    await click(host,"Departure and handover");
    assert.ok(![...host.querySelectorAll("button")].some(b=>b.textContent===row.reference));
    assert.ok(reads.every(p=>p==="/my/transition"));
  });
});

test("closing a roster requires its own confirmation and reports the directory event reference",async()=>{
  const rows={"/rosters?view=mine":page(roster),[paths.roster+"/members"]:page(member),
    [paths.roster+"/stats"]:{month:"2026-10",status:"insufficient",gap_band:null},
    ["/roster-events/"+id(72)]:{event_ref:id(72),kind:"close",status:"ended",at:past}};
  await mount(["rosters"],rows,async({host,commands,reads})=>{
    await click(host,"Rosters");
    await click(host,"Design");
    assert.doesNotMatch(host.textContent,/Leave roster|Transfer maintenance|Invite person/);
    await click(host,"Close roster");
    assert.equal(commands.length,0);
    await click(host,"Confirm closure");
    assert.deepEqual(commands,[{kind:"roster.close",condition:"R7",target:{roster_id:roster.roster_id},input:{}}]);
    assert.ok(host.textContent.includes(id(72)));
    assert.ok(!reads.some(p=>p.startsWith("/roster-events/")));
    await click(host,id(72));
    assert.match(host.textContent,/Roster closed/);
    assert.ok(reads.includes("/roster-events/"+id(72)));
    assert.equal(commands.length,1);
  },{mode:"drain",run:()=>({outcome:"ended",event_ref:id(72)})});
});

test("current Core gates expose both owner references and material expiry, hidden closed gates cannot restore private options",async()=>{
  const input = { ...gate, material_until: future };
  await mount(["flows","sessions"],{[paths.gates]:page(input),["/gates/"+gate.gate_id]:input},async({host})=>{
    await click(host,"Workflow questions");
    await click(host,"Review question");
    assert.match(host.textContent,/Agent owner/);
    assert.match(host.textContent,/Evidence expires/);
    assert.match(host.textContent,/Plan revision/);
    assert.ok(button(host,"Send choice").disabled);
  });
  const minimal = { gate_id:gate.gate_id, round:2, generation:3, status:"rejected", version:6 };
  const row = {...flowRow,status:"stopped",blocked:false};
  const stopped = { ...flow, ...row, allowed_actions:[], stages:[flow.stages[0],{ ...flow.stages[1],status:"stopped",gate:minimal }] };
  await mount(["flows","sessions"],{[paths.flow]:page(row),[paths.flow+"/"+flow.flow_id]:stopped},async({host})=>{
    await click(host,"View stages");
    assert.match(host.textContent,/Rejected/);
    assert.doesNotMatch(host.textContent,/Which cluster|Only for you|Confirm and start|Send choice/);
  },{make:()=>h(AutomationItem,{item})});
});

test("the first Core gate is exclusively bound to the selected input, the owner, and this plan revision",async()=>{
  const stage = flow.stages[0];
  const first = {...gate,status:"answered",stage_id:stage.stage_id,ordinal:1,round:1,generation:2,version:1,
    question:null,evidence:null,answer_by:null,answer_term:null,answerer_ref:null,confirm_by:future,choice:"confirm",
    options:[{label:"confirm",input:stage.input}]};
  for (const [patch,valid] of [[{},true],[{agent_owner_ref:"elsewhere"},false],[{plan_revision:5},false],
    [{options:[{label:"confirm",input:{other:true}}]},false],[{material_until:past},false]]) {
    const current = { ...flow,stages:[{...stage,status:"ready_for_executor",run_id:null,gate:{...first,...patch}}]};
    await mount(["flows","sessions"],{[paths.flow]:page(flowRow),[paths.flow+"/"+flow.flow_id]:current},async({host,commands})=>{
      await click(host,"View stages");
      if(valid) {
        await check(host,"I verified the input and current version");
        await click(host,"Confirm and start");
        assert.deepEqual(commands[0].input,{lead_term:id(19),plan_revision:2,generation:2});
      } else assert.doesNotMatch(host.textContent,/Confirm and start/);
    },{make:()=>h(AutomationItem,{item})});
  }
});

test("shared session text follows the projection restrictions, a delegated completion is represented without a child body",async()=>{
  const data = sessionData();
  data[paths.session]={...session,turns:[{...session.turns[0],activity:[{kind:"delegation_finished",text:null}]}]};
  await mount(["sessions"],data,async({host,commands})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    assert.match(host.textContent,/Delegation finished/);
    for(const value of ["foo %252Fapi%252Fv1%252Ffiles%252Fref","a".repeat(64),"/attach ments/token","hidden\u202etext","ol\u200batt_mark"]) {
      await change(host,"New message",value);
      assert.ok(button(host,"Send message").disabled);
    }
    await change(host,"New message","A normal message");
    assert.ok(!button(host,"Send message").disabled);
    assert.equal(commands.length,0);
  });
});

test("the only accepted invitation is an explicit original 43-character token without URL or query components",async()=>{
  await mount(["sessions"],sessionData(),async({host,commands})=>{
    await click(host,"Shared sessions");
    const field=host.querySelector('input[type="password"]').labels[0].textContent.trim();
    const code="b".repeat(43);
    for (const value of ["invalid",code+"2","https://example.test/?token="+code]) {
      await change(host,field,value);
      assert.ok(button(host,"Apply to join").disabled);
    }
    await change(host,field,code);
    await click(host,"Apply to join");
    assert.deepEqual(commands,[{kind:"session.apply",target:{},condition:null,input:{token:code}}]);
    assert.ok(!host.innerHTML.includes(code));
  });
});

test("shared files abort through the workspace client when leaving a session and never hand off a late body",async t=>{
  const save=t.mock.method(dom.window.HTMLAnchorElement.prototype,"click",()=>{});
  await mount(["sessions"],sessionData(),async({host,work,calls})=>{
    let active;
    const body=Promise.withResolvers();
    work.client.binary=(path,signal)=>{active=signal; return body.promise;};
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    await click(host,"Download · test.txt");
    assert.equal(active?.aborted,false);
    await click(host,"Back");
    assert.equal(active.aborted,true);
    await act(async()=>body.resolve(new Uint8Array([1,2,3])));
    assert.equal(save.mock.callCount(),0);
    assert.equal(calls.length,0);
  });
});

test("resending is unavailable for legacy sessions and messages with input attachments",async()=>{
  for (const patch of [{shareable:false},{turns:[{...session.turns[0],files:[{file_id:id(99),kind:"attachment",name:"input.txt"}]}]}]) {
    await mount(["sessions"],{...sessionData(),[paths.session]:{...session,...patch}},async({host,commands})=>{
      await click(host,"Shared sessions");
      await click(host,"Build notes");
      assert.match(host.textContent,/Hello/);
      assert.doesNotMatch(host.textContent,/Resend/);
      assert.equal(commands.length,0);
    });
  }
});

test("the session Agent filter combines with archive and waiting status and can be cleared without losing other criteria",async()=>{
  const path="/sessions?agent_id="+sessionRow.agent_id;
  await mount(["sessions"],{...sessionData(),[path]:page(sessionRow),[path+"&state=archived"]:page(),
    [path+"&state=archived&waiting=true"]:page(),"/sessions?state=archived&waiting=true":page()},
    async({host,reads,commands,calls})=>{
      await click(host,"Shared sessions");
      const match=[...host.querySelectorAll("button")].find(element=>element.getAttribute("aria-label")==="Filter by Agent · "+sessionRow.agent_id);
      assert.ok(match);
      await act(async()=>match.click());
      assert.ok(reads.includes(path));
      assert.match(host.textContent,new RegExp(sessionRow.agent_id));
      await change(host,"Filter sessions","archived");
      await check(host,"Only those needing my review");
      assert.ok(reads.includes(path+"&state=archived&waiting=true"));
      assert.match(host.textContent,/No sessions yet/);
      await click(host,"All Agents");
      assert.ok(reads.includes("/sessions?state=archived&waiting=true"));
      assert.equal(commands.length+calls.length,0);
    });
});

test("the session Agent filter can pick a named Agent that has no session on the current page",async()=>{
  const path="/sessions?agent_id="+id(99);
  await mount(["sessions"],{...sessionData(),[path]:page()},async({host,reads,commands})=>{
    await click(host,"Shared sessions");
    await click(host,"Filter by Agent");
    await click(host,"Calendar worker");
    assert.ok(reads.includes(path));
    assert.match(host.textContent,/Calendar worker/);
    assert.match(host.textContent,/No sessions yet/);
    await click(host,"All Agents");
    assert.match(host.textContent,/Build notes/);
    assert.equal(commands.length,0);
  },{core:()=>json({items:[{id:id(99),name:"Calendar worker"}],total:1})});
});


test("only this executor sees successful stage output as text and a fresh downstream question starts empty",async()=>{
  const output={summary:"Local-only <strong>report</strong>",url:"https://example.test/private"};
  const row={...flowRow,status:"planning"};
  const detail={...flow,...row,allowed_actions:["flow.question"],stages:[
    {...flow.stages[0],output},{...flow.stages[1],status:"planning",gate:null},
  ]};
  const responses={[paths.flow]:page(row),[paths.flow+"/"+flow.flow_id]:detail};
  await mount(["flows","sessions"],responses,async({host,commands,render})=>{
    await click(host,"View stages");
    assert.match(host.textContent,/Stage output/);
    assert.match(host.textContent,/Local-only <strong>report<\/strong>/);
    assert.equal(host.querySelectorAll("a,pre strong").length,0);
    await click(host,"Prepare question");
    assert.ok([...host.querySelectorAll("textarea,input")].every(e=>!e.value.includes("Local-only")));
    responses[paths.flow]=page({...row,is_executor:false});
    await render();
    assert.doesNotMatch(host.textContent,/Stage output|Local-only|Review question|Prepare question|Send question/);
    assert.equal(commands.length,0);
  },{make:()=>h(AutomationItem,{item})});
});

test("flow details fail closed when audience references no longer describe the current executor or designated term",async()=>{
  for(const patch of [{executor_ref:"P-OTHER",workflow_owner_ref:"P-OTHER",agent_owner_ref:"P-OTHER"},
    {answerer_ref:"P-OTHER"},{answer_term:id(80)},{answer_term:flow.lead_term},{answerer_ref:null,answer_term:null}]) {
    const current=flow.stages[1];
    const detail={...flow,stages:[flow.stages[0],{...current,gate:{...current.gate,...patch}}]};
    await mount(["flows","sessions"],{[paths.flow]:page(flowRow),[paths.flow+"/"+flow.flow_id]:detail},async({host})=>{
      await click(host,"View stages");
      assert.doesNotMatch(host.textContent,/Which cluster|Only for you|Confirm and start|blue/);
      assert.ok(host.querySelector('[role="alert"]'));
    },{make:()=>h(AutomationItem,{item})});
  }
});

test("an earlier completed flow can still be read but cannot supersede a newer plan on the same item",async()=>{
  const row={...flowRow,status:"completed",blocked:false};
  const current={...flow,...row,allowed_actions:["flow.retry"],stages:[flow.stages[0],{...flow.stages[1],status:"success",run_id:id(80),gate:null}]};
  const newer={...flowRow,flow_id:id(81)};
  await mount(["flows","sessions"],{[paths.flow]:page(newer,row),[paths.flow+"/"+flow.flow_id]:current},async({host})=>{
    const views=[...host.querySelectorAll("button")].filter(b=>b.textContent==="View stages");
    await act(async()=>views[1].click());
    assert.match(host.textContent,/Stage 2/);
    assert.doesNotMatch(host.textContent,/Retry from stage/);
  },{make:()=>h(AutomationItem,{item})});
});

test("an interaction in finishing mode can resolve an existing request and only disable policies already in effect",async()=>{
  for (const request of [question,approval]) {
    await mount(["interactions"],{},async({host,calls})=>{
      await click(host,"Agent requests");
      await click(host,request.kind==="question"?"Review question":"Review approval");
      if(request.kind==="question") await change(host,"Your answer","Use the current data");
      else await check(host,"I checked the target and arguments");
      await click(host,request.kind==="question"?"Send answer":"Approve once");
      assert.deepEqual(calls.find(c=>c.method==="POST").body,{
        decision:request.kind==="question"?"answer":"approve",args_binding:request.args_binding,policy_version:request.policy_version,
        ...(request.kind==="question"?{answer:"Use the current data"}:{}),
      });
    },{features:{finishing:["interactions"]},core:call=>call.method==="POST"?json({id:request.id,status:"answered"}):
      call.path.endsWith("/interactions")?json({items:[request]}):json(request)});
  }
  for(const enabled of [true,false]) {
    await mount(["interactions"],{},async({host,calls})=>{
      await click(host,"Agent requests");
      await click(host,"Approval policies");
      await click(host,"Test agent");
      assert.doesNotMatch(host.textContent,/Save policy|Enable interaction policy|Bound MCP|Allow questions/);
      if(enabled) {
        await click(host,"Disable interaction policy");
        assert.equal(calls.filter(call=>call.method==="PUT").length,0);
        await click(host,"Confirm disabling");
        const {supported,...original}=policy;
        assert.ok(supported.length);
        assert.deepEqual(calls.find(call=>call.method==="PUT").body,{...original,enabled:false});
        assert.match(host.textContent,/Approval policy saved/);
      } else {
        assert.doesNotMatch(host.textContent,/Disable interaction policy/);
        assert.match(host.textContent,/Interaction policy is off/);
        assert.ok(calls.every(call=>call.method==="GET"));
      }
    },{features:{finishing:["interactions"]},core:call=>call.path.includes("/creator/agents?")?
      json({items:[{id:id(3),name:"Test agent"}],total:1}):call.method==="PUT"?
      json({...policy,...call.body,version:3}):json({...policy,enabled})});
  }
});

async function selectAttachments(host,files) {
  const field=control(host,"Attach files");
  Object.defineProperty(field,"files",{configurable:true,value:files});
  await act(async()=>field.dispatchEvent(new Event("change",{bubbles:true})));
}

test("owner attachments invalidate confirmation on removal, reject invalid batches and never accompany proposal edits",async()=>{
  const file=new File(["abc"],"notes.txt");
  const oversized=new File(["a"],"large.txt");
  Object.defineProperty(oversized,"size",{value:30000001});
  await mount(["sessions"],sessionData(),async({host,commands,calls})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    await change(host,"New message","Check");
    for (const files of [[new File([],"empty.txt")],[oversized],Array(21).fill(file)]) {
      await selectAttachments(host,files);
      assert.ok(host.querySelector('[role="alert"]'));
      assert.ok(button(host,"Send message").disabled);
    }
    await selectAttachments(host,[file]);
    await click(host,"Send message");
    await click(host,"Remove · notes.txt");
    assert.doesNotMatch(host.textContent,/Send and run|notes.txt/);
    await selectAttachments(host,[file]);
    await click(host,"Review proposal");
    await change(host,"Message","Revised text");
    await click(host,"Send as my message");
    assert.equal(commands[0].kind,"session.send");
    assert.ok(!Object.hasOwn(commands[0].input,"file_urls"));
    assert.equal(calls.length,0);
  });
  for(const role of ["observer","proposer"]) {
    const guest={...session,role,member_id:id(51),members:[],proposals:[]};
    await mount(["sessions"],{...sessionData(),[paths.session]:guest},async({host})=>{
      await click(host,"Shared sessions");
      await click(host,"Build notes");
      assert.equal(host.querySelectorAll("input[type=file]").length,0);
    });
  }
});

test("a partial upload failure never sends a partial message, exposes a link, or retries without another confirmation",async()=>{
  let count=0;
  await mount(["sessions"],sessionData(),async({host,commands,calls})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    await change(host,"New message","Check");
    await selectAttachments(host,[new File(["abc"],"one.txt"),new File(["123"],"two.txt")]);
    await click(host,"Send message");
    await click(host,"Send and run");
    assert.equal(commands.length,0);
    assert.equal(calls.length,2);
    assert.equal(control(host,"New message").value,"Check");
    assert.ok(host.querySelector('[role="alert"]'));
    assert.doesNotMatch(host.innerHTML,/attachments\/a|a{50}|b{50}|Send and run/);
    await click(host,"Send message");
    assert.equal(calls.length,2);
    await click(host,"Send and run");
    assert.deepEqual(commands[0].input.file_urls,[attachmentReceipt(3).url,attachmentReceipt(4).url]);
  },{core:()=>++count===2?json({},413):json(attachmentReceipt(count),201)});
});

test("switching away aborts the current upload and discards its late receipt before the operation ticket",async()=>{
  const pending=Promise.withResolvers();
  await mount(["sessions"],sessionData(),async({host,commands,calls})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    await change(host,"New message","Check");
    await selectAttachments(host,[new File(["abc"],"report.txt")]);
    await click(host,"Send message");
    await click(host,"Send and run");
    assert.equal(calls[0].signal.aborted,false);
    await click(host,"Back");
    assert.equal(calls[0].signal.aborted,true);
    await act(async()=>pending.resolve(json(attachmentReceipt(1),201)));
    assert.equal(commands.length,0);
    assert.doesNotMatch(host.innerHTML,/report.txt|attachments\/a|a{50}/);
  },{core:()=>pending.promise});
});


test("departure shows authorized source events with a local label, and never displays unrecognized responsibility labels as prose",async()=>{
  const event={...transition,category:"source_event",responsible:"connection_owner",reference:id(91),status:"needs_check"};
  for(const [locale,title,readable] of [["zh","离职与交接","来源事件"],["en","Departure and handover","Source event"]]) {
    const consent={...transition,category:"inclusion",responsible:"self",reference:id(92)+".v3"};
    const rows={"/my/transition":page(event,consent)};
    await mount(["items"],rows,async({host,render,commands})=>{
      await click(host,title);
      assert.ok(host.textContent.includes(readable));
      assert.ok(host.textContent.includes(event.reference));
      assert.ok(host.textContent.includes(locale==="zh"?"汇总许可":"Inclusion permission"));
      assert.ok(host.textContent.includes(consent.reference));
      assert.doesNotMatch(host.textContent,/source_event|connection_owner/);
      rows["/my/transition"]=page({...event,category:"Other private material",responsible:"Unexpected private name"});
      await render();
      assert.doesNotMatch(host.textContent,/Other private material|Unexpected private name/);
      assert.equal(commands.length,0);
    },{locale});
  }
});

test("a consumed, revoked, expired or archived single-use invitation disappears even when the owner returns to an active session",async()=>{
  const invited={...invitation,member_id:id(82),status:"invited",version:"G1",applicant_ref:null,check_code:null};
  const fragment="j".repeat(43);
  const rows=sessionData();
  await mount(["sessions"],rows,async({host,render})=>{
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    await click(host,"Invite member");
    await check(host,"Share past and future turns");
    await click(host,"Create invitation");
    const shown=()=>[...host.querySelectorAll("input")].some(e=>e.value===fragment);
    assert.ok(shown());
    rows[paths.session]={...session,revision:"S6",members:[...session.members,invited]};
    await render();
    assert.ok(shown());
    for(const change of [{members:[...session.members,{...invitation,member_id:id(82)}]},
      {members:[...session.members,{...invited,expires_at:past}]},{state:"archived"},{state:"active"}]) {
      rows[paths.session]={...session,revision:"S7",...change};
      await render();
      assert.ok(!shown());
      assert.ok(!host.innerHTML.includes(fragment));
    }
  },{run:()=>({session_id:id(20),member_id:id(82),version:"G1",fragment})});
});

test("the session and workflow switches must both be on for private gates, even while an item still reports the active execution",async()=>{
  for(const options of [{features:{finishing:["sessions"]}},{features:{finishing:["flows"]}},{mode:"drain"}]) {
    const records={[paths.flow]:page(flowRow),[paths.flow+"/"+flow.flow_id]:flow};
    await mount(["flows","sessions"],records,async({host,reads})=>{
      assert.doesNotMatch(host.textContent,/Workflow questions|Bind workflow|View stages|Confirm and start/);
      assert.match(host.textContent,/workflow/i);
      assert.ok(reads.every(path=>path===paths.flow));
    },{...options,make:()=>h("div",{},h(AutomationHome),h(AutomationItem,{item}))});
  }
});

test("a server-reported unresolved execution blocks the draft even after the workflow feature was turned off",async()=>{
  for (const reason of ["flow_active","flow_blocked"]) {
    const changes=[];
    const work={item_id:item.item_id,lead_term:id(19),missing:[reason]};
    await mount(["items"],{},async({host,reads})=>{
      assert.deepEqual(changes.at(-1),[{},false]);
      assert.ok(host.querySelector('[role="status"]'));
      assert.equal(reads.length,0);
    },{make:()=>h(AutomationDraft,{item,draft,work,onChange:(...args)=>changes.push(args),onLoad:()=>{}})});
  }
});

test("a changed workflow definition cannot silently replace the reviewed version during a routine refresh",async()=>{
  const responses={[paths.flow]:page(),"/sessions":page(sessionRow),[paths.session]:session};
  const workflow={id:id(15),name:"Compile",status:"active"};
  let version=5;
  const later=Promise.withResolvers();
  await mount(["sessions","flows"],responses,async({host,commands,work,render})=>{
    await click(host,"Bind workflow");
    await change(host,"Owned session",sessionRow.session_id);
    await change(host,"Workflow 1",workflow.id);
    await change(host,"Input 1",'{"job":"lint"}');
    assert.equal(button(host,"Save stages").disabled,false);
    work.epoch++;
    version=6;
    await render();
    assert.ok(button(host,"Save stages").disabled);
    await act(async()=>later.resolve(json({...workflow,version,version_id:id(23)})));
    assert.match(host.textContent,/version has changed/);
    assert.match(host.textContent,/v5/);
    assert.match(host.textContent,/v6/);
    assert.ok(host.textContent.includes(id(16)) && host.textContent.includes(id(23)));
    assert.ok(button(host,"Save stages").disabled);
    assert.equal(control(host,"Input 1").value,'{"job":"lint"}');
    await click(host,"Use current definition");
    assert.equal(commands.length,0);
    await click(host,"Save stages");
    assert.equal(commands[0].input.stages[0].expected_current_version,6);
    assert.equal(commands[0].input.stages[0].definition_id,id(23));
    assert.deepEqual(commands[0].input.stages[0].input,{job:"lint"});
  },{make:()=>h(AutomationItem,{item}),core:call=>call.path.includes("/workflows?")?
    json({items:[workflow],page:1,size:50,total:1}):version===5?json({...workflow,version,version_id:id(16)}):later.promise});
});

test("an editor preserves typing on unchanged refresh but refuses to overwrite a different schedule revision",async()=>{
  const rows={"/plans?view=mine":page(plan),[paths.plan]:plan};
  await mount(["plans"],rows,async({host,work,commands,render})=>{
    await click(host,"Schedules");
    await click(host,"Daily review");
    await click(host,"Edit schedule");
    await change(host,"Local time","11:15");
    work.epoch++;
    rows[paths.plan]={...plan};
    await render();
    assert.equal(control(host,"Local time").value,"11:15");
    assert.equal(button(host,"Save rule").disabled,false);
    rows[paths.plan]={...plan,revision:"A8",rule_version:3,rule:{...plan.rule,local_time:"14:30"}};
    await render();
    assert.equal(control(host,"Local time").value,"11:15");
    assert.ok(button(host,"Save rule").disabled);
    assert.match(host.textContent,/schedule changed/i);
    await click(host,"Review current schedule");
    assert.match(host.textContent,/14:30/);
    await click(host,"Edit schedule");
    await change(host,"Local time","11:15");
    await click(host,"Save rule");
    assert.equal(commands.length,1);
    assert.equal(commands[0].condition,"A8");
    assert.equal(commands[0].input.rule.local_time,"11:15");
  });
});

test("a changed schedule invalidates open disable and manual confirmations before any new command",async()=>{
  const active={...period,starts_at:new Date(Date.now()-3600000).toISOString(),ends_at:new Date(Date.now()+3600000).toISOString()};
  const rows={"/plans?view=mine":page(plan),[paths.plan]:plan,[paths.plan+"/periods"]:page(active)};
  await mount(["plans"],rows,async({host,commands,render})=>{
    await click(host,"Schedules");
    await click(host,"Daily review");
    await click(host,"Disable schedule");
    assert.match(host.textContent,/Confirm disabling/);
    rows[paths.plan]={...plan,revision:"A8"};
    await render();
    assert.doesNotMatch(host.textContent,/Confirm disabling/);
    await click(host,"Periods");
    await click(host,"Run again");
    await change(host,"Reason","For the old template only");
    assert.ok(!button(host,"Confirm another run").disabled);
    rows[paths.plan]={...plan,revision:"A9",rule_version:3};
    await render();
    assert.doesNotMatch(host.textContent,/Confirm another run|For the old template only/);
    assert.equal(commands.length,0);
  });
});

test("session event polling carries the opaque cursor, clears typed data on a gap and cancels the obsolete reader",async t=>{
  const original=setTimeout;
  const timers=[];
  t.mock.method(globalThis,"setTimeout",(fn,ms,...args)=>{
    if(![1500,5000,15000].includes(ms)) return original(fn,ms,...args);
    timers.push(fn);
    return 0;
  });
  Object.defineProperty(document,"hidden",{value:false,configurable:true});
  t.after(()=>{delete document.hidden;});
  const rows=sessionData();
  await mount(["sessions"],rows,async({host,work})=>{
    const reads=[];
    work.client.read=async (path,schema,signal)=>{
      reads.push({path,signal});
      return schema.parse({items:[],cursor:"private.cursor+/",gap:reads.length===2});
    };
    await click(host,"Shared sessions");
    await click(host,"Build notes");
    await change(host,"New message","Unconfirmed sensitive draft");
    const runTimer=async()=>act(async()=>timers.pop()());
    await runTimer();
    assert.equal(reads.length,1);
    assert.equal(reads[0].path,paths.session+"/events");
    assert.equal(control(host,"New message").value,"Unconfirmed sensitive draft");
    await runTimer();
    assert.equal(reads[1].path,paths.session+"/events?after=private.cursor%2B%2F");
    assert.ok(reads[1].signal.aborted);
    assert.equal(control(host,"New message").value,"");
    await click(host,"Back");
    await runTimer();
    assert.equal(reads[2].path,"/session-events");
    await click(host,"Shared sessions");
    assert.ok(reads[2].signal.aborted);
  });
});
