import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { loadSources } from "./collaboration-harness.mjs";

loadSources({
  "next-auth/react":"export const useSession=()=>globalThis.localWorkSession;",
  "next/navigation":"export const useRouter=()=>({push:target=>{globalThis.localDestination=target},replace:target=>{globalThis.localDestination=target},refresh:()=>{}});export const usePathname=()=>window.location.pathname;export const useSearchParams=()=>new URLSearchParams(window.location.search);",
  "next/link":'import React from "react";export default ({prefetch,children,...props})=>React.createElement("a",props,children);',
});
const { WorkClient,TicketPage }=await import("@/lib/collaboration/client");
const C=await import("@/lib/collaboration/contract");
const { decisionFor }=await import("@/lib/collaboration/model");
const { z }=await import("zod");
const { discover,requestJSON }=await import("@/lib/collaboration/wire");

const base=new URL(process.env.OL_COLLABORATION_WEB_TEST_ORIGIN);
assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/$/.test(base.href),"Use a dedicated local test Core on 127.0.0.1");
process.env.CORE_API_URL=base.origin;
process.env.NEXT_PUBLIC_API_URL=base.origin;
process.env.CLOUD_API_URL="https://invalid.localtest";
const proxy=await import("@/app/api/v1/[...path]/route");
const discovery=await import("@/app/.well-known/openlinker.json/route");
const prefix="webtest-"+randomUUID().slice(0,12);
let last;
let step="setup";
const directFetch=globalThis.fetch;
let exchanges=0;
let proxied=0;
let checks=0;
const trace=(name)=>{step=name;console.log("checking",name);};
const sender=async(path,options)=>{
  const url=new URL(path,base);
  assert.equal(url.origin,base.origin);
  if(typeof path==="string" && path.startsWith("/") && !path.startsWith("/api/v1/auth/")){
    const request=new Request(new URL(path,"https://web.localtest"),options);
    const handler=path.startsWith("/.well-known/")?discovery:proxy;
    return handler[request.method](request);
  }
  const response=await directFetch(url,options);
  exchanges++;
  if(!url.pathname.startsWith("/api/v1/auth/"))proxied++;
  last={status:response.status,json:await response.clone().json().catch(()=>null)};
  return response;
};
globalThis.fetch=sender;
function validate(ok,description) {
  if(!ok)throw new Error("check:" + description);
  checks++;
}
async function read(client,path,schema){
  try { return await client.read(path,schema); }
  catch(reason){
    if(last?.status===200 && last.json){
      const parsed=schema.safeParse(last.json);
      if(!parsed.success) console.error("invalid fields",parsed.error.issues.map(i=>[i.code,i.path.join("."),i.keys]).slice(0,10));
    }
    throw reason;
  }
}
async function register(label){
  const email=prefix+"-"+label+"@example.test";
  const password=randomUUID()+"-Zz9";
  const account={email,password,display_name:"Test "+label};
  const signup=await sender("/api/v1/auth/register",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(account),redirect:"error"});
  validate(signup.ok,"registration");
  const login=await sender("/api/v1/auth/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password}),redirect:"error"});
  validate(login.ok,"login");
  const {jwt,user_id}=await login.json();
  validate(Boolean(jwt),"session");
  const client=new WorkClient({jwt,window:"",sender});
  const caps=await read(client,"/capabilities",C.Capabilities);
  validate(caps.mode==="on" && caps.features.includes("items"),"work capability");
  return {jwt,user_id,caps,client:new WorkClient({jwt,window:caps.intent_window,sender})};
}
async function send(person,kind,target,condition,input){
  let ref;
  const receipt=await person.client.send({kind,target,condition,input},r=>{ref=r;});
  validate(receipt.kind===kind&&receipt.op_ref===ref.op_ref&&!receipt.replayed,"first receipt");
  return receipt.result;
}
async function sharing(owner,member){
  trace("p1-register-runtime");
  const activated=await sender("/api/v1/me/become-creator",{method:"POST",headers:{Authorization:"Bearer "+owner.jwt},redirect:"error"});
  validate(activated.ok,"test account opted into ownership");
  const agent=await requestJSON(owner.jwt,"/api/v1/creator/agents",z.object({id:C.ID,slug:C.ID}),{
    status:201,method:"POST",body:{slug:prefix,name:"Test Runtime",description:"Local test",connection_mode:"runtime",visibility:"private",tags:["test"]},
  });
  const creator="/api/v1/creator/agents/"+agent.id;
  const path=creator+"/collaborators";
  const settings=creator+"/owner-settings";
  const toggle=z.strictObject({agent_id:C.ID,invitations_enabled:z.boolean(),offline_wait_seconds:C.Natural.optional()});
  trace("p1-explicit-risks");
  validate(!(await requestJSON(owner.jwt,settings,toggle)).invitations_enabled,"sharing starts off");
  const enabled=await requestJSON(owner.jwt,settings,toggle,{method:"PUT",body:{invitations_enabled:true,risks_confirmed:true}});
  validate(enabled.invitations_enabled,"risk consent");
  trace("p1-owner-invites");
  const issued=await requestJSON(owner.jwt,path+"/invitations",z.strictObject({token:C.Text,grant:C.RestrictedGrant}),{
    method:"POST",status:201,body:{role:"manager"},
  });
  const base="/api/v1/collaboration";
  const options={method:"POST",body:{token:issued.token}};
  const preview=await requestJSON(member.jwt,base+"/invitations/preview",C.AgentPreview,options);
  validate(preview.agent_id===agent.id && preview.role==="manager","one-time preview");
  trace("p1-apply-and-confirm");
  const pending=await requestJSON(member.jwt,base+"/invitations/apply",C.RestrictedGrant,options);
  const grants=await requestJSON(owner.jwt,path,z.strictObject({items:z.array(C.RestrictedGrant)}));
  const row=grants.items.find(g=>g.id===pending.id);
  validate(row?.short_code===pending.short_code && row?.applicant?.id && row.status==="pending","compare short code");
  const active=await requestJSON(owner.jwt,path+"/"+row.id+"/confirm",C.RestrictedGrant,{method:"POST",body:{version:row.version}});
  validate(active.status==="active" && active.version>row.version,"grant active");
  trace("p1-private-playground");
  const shared=base+"/shared-agents";
  const data=await requestJSON(member.jwt,shared,z.strictObject({items:z.array(C.SharedAgent)}));
  validate(data.items[0]?.id===agent.id&&data.items[0]?.can_run,"shared list");
  const detail=await requestJSON(member.jwt,shared+"/by-slug/"+agent.slug,C.SharedAgent);
  validate(detail.grant_id===row.id,"shared detail");
  await requestJSON(member.jwt,shared+"/"+agent.id+"/runs",z.strictObject({items:z.array(C.RunSummary)}));
  await requestJSON(member.jwt,shared+"/"+agent.id+"/alerts",z.strictObject({items:z.array(C.AlertSummary)}));
  trace("p1-revoke");
  const revoked=await requestJSON(owner.jwt,path+"/"+row.id+"/revoke",C.RestrictedGrant,{method:"POST",body:{version:active.version}});
  validate(revoked.status==="revoked","grant revoked");
  await assert.rejects(requestJSON(member.jwt,shared+"/by-slug/"+agent.slug,C.SharedAgent),e=>e?.state==="unavailable");
  validate(last.status===404,"revoked is private");
  const disabled=await requestJSON(owner.jwt,settings,toggle,{method:"PUT",body:{invitations_enabled:false}});
  validate(!disabled.invitations_enabled,"disable invitations");
}
async function scenario() {
  trace("local-discovery");
  const features=await discover(undefined,sender);
  validate(features.mode==="on","discovery");
  trace("real-registration-and-sign-in");
  const owner=await register("owner");
  const lead=await register("lead");
  const reviewer=await register("reviewer");
  const second=await register("second");
  validate(new Set([owner,lead,reviewer,second].map(p=>p.caps.account_ref)).size===4,"distinct accounts");
  if(features.sharing==="on")await sharing(owner,lead);
  let id;
  let code;
  let ownerTerm;
  const path=(suffix="")=>"/items/"+encodeURIComponent(id)+suffix;
  const item=person=>read(person.client,path(),C.Item);
  const target=(extra={})=>({item_id:id,...extra});
  const forbidden=async(person,suffix="")=>{
    await assert.rejects(itemOrPath(person,suffix),e=>e?.state==="unavailable");
    validate(last.status===404,"uniform 404");
  };
  function itemOrPath(person,suffix){
    return person.client.read(path(suffix),C.Item);
  }
  const create=async(unanimous)=>{
    trace(unanimous?"create-private-unanimous":"create-private-draft");
    const draft={title:"Warehouse checklist",criteria:[{text:"All warehouses"},{text:"Retested"}],due_at:null,due_zone:null,external_ref:null};
    const created=await send(owner,"item.create",{},null,{create_id:null,draft});
    id=created.item_id;
    let current=await item(owner);
    code=current.item_code;
    validate(current.state==="draft" && current.roles.join()==="O","private draft owner");
    ownerTerm=current.terms[0].term_id;
    await forbidden(lead);
    trace("draft-edit");
    const edited=await send(owner,"item.edit",target(),current.revision,{draft:{...draft,external_ref:"WH"}});
    validate(edited.changed,"draft changed");
    current=await item(owner);
    trace("publish");
    const extensions=unanimous?{review_mode:"unanimous",reviewer_count:2,owner_slot:null}:{};
    await send(owner,"item.publish",target(),current.revision,{owner_term:ownerTerm,brief_ref:current.brief_ref,mode:"request",policy:"independent",initial_reviewer:"pending",extensions});
    current=await item(owner);
    validate(current.state==="open" && current.allowed_actions.includes("offer.issue"),"published actions");
    trace("current-lists");
    for(const view of ["mine","leading","waiting","drafts","closed","archived"]){
      const page=await read(owner.client,"/items?view="+view+"&item_code="+encodeURIComponent(code),C.ItemsPage);
      validate(page.items.every(row=>row.item_code===code),"exact item-code filter");
    }
    await read(owner.client,"/creations?view=mine",C.CreationPage);
    const actions=await read(owner.client,"/actions?view=visible&sort=priority",C.ActionPage);
    const action=actions.items.flatMap(row=>row.actions).find(a=>a.subject_ref.item_id===id);
    validate(action?.action_id,"action generated");
    const later=new Date(Date.now()+3600000).toISOString();
    await send(owner,"preference.set",{subject:action.action_id},"P"+action.preference_version,{type:"snooze",action_ref:action.action_id,value:later});
    const snoozed=await read(owner.client,"/actions?view=snoozed&sort=priority",C.ActionPage);
    const original=snoozed.items.flatMap(row=>row.actions).find(a=>a.action_id===action.action_id);
    validate(Boolean(original?.snoozed_until),"deferred");
    await send(owner,"preference.set",{subject:action.action_id},"P"+original.preference_version,{type:"snooze",action_ref:action.action_id,value:null});
  };
  const assign=async(person,slot)=>{
    trace("invite-"+slot);
    const current=await item(owner);
    const issued=await send(owner,"offer.issue",target(),current.revision,{slot,owner_term:ownerTerm,incumbent:null,reason_code:"initial",replace:null});
    await forbidden(person);
    const ref={offer_id:issued.offer_id};
    trace("apply-"+slot);
    await send(person,"offer.apply",{},null,{token:issued.fragment});
    const offerPath="/offers/"+issued.offer_id;
    const pending=await read(person.client,offerPath,C.Offer);
    validate(pending.stage==="applied" && !("brief" in pending),"blind application");
    await read(person.client,"/offers?view=mine",C.OfferPage);
    const staffing=await read(owner.client,path("/staffing"),C.Staffing);
    const entry=staffing.offers.find(o=>o.offer_id===issued.offer_id);
    validate(entry.check_code===pending.check_code&&entry.applicant_ref===pending.applicant_ref,"owner verification");
    trace("verify-"+slot);
    await send(owner,"offer.verify",ref,"F"+entry.version,{owner_term:ownerTerm,applicant_ref:entry.applicant_ref,slot,check_code:entry.check_code});
    const approved=await read(person.client,offerPath,C.Offer);
    validate(approved.stage==="verified"&&approved.slot===slot,"applicant scope");
    await forbidden(person);
    trace("accept-"+slot);
    await send(person,"offer.accept",ref,"F"+approved.version,{slot,brief_ref:approved.brief_ref,effects_ref:approved.effects_ref});
    validate((await item(person)).roles.includes(slot),"appointed");
  };
  async function prepare(complete,version){
    trace("preview-v"+version);
    const work=await read(lead.client,path("/work"),C.Work);
    validate(work.may_prepare && work.roles_ready && work.allowed_actions.includes("preview"),"ready for preview");
    const draft={summary:"Report",source_ref:null,extensions:{},findings:work.criteria.map((k,i)=>({
      criterion_id:k.id,result:!complete&&i?"unmet":"met",evidence:"Recheck evidence",evidence_ref:null,
    }))};
    const input={lead_term:work.lead_term,draft};
    const preview=await send(lead,"delivery.preview",target(),work.revision,input);
    validate(preview.version===version && preview.confirmation.audience.length>=3,"preview supports roles");
    trace("submit-v"+version);
    return send(lead,"delivery.submit",target(),work.revision,{...input,preview_id:preview.preview_id,confirmation:preview.confirmation});
  }
  async function decide(person,delivery,pass){
    trace(delivery.review_id?"review":"vote");
    const review=delivery.review_id ? await read(person.client,path("/reviews/"+delivery.review_id),C.Review)
      : await read(person.client,path("/rounds/"+delivery.round_id),C.Round);
    const ids=review.brief.criteria.map(c=>c.id);
    const command=decisionFor(review,pass?"accepted":"changes_requested",pass?ids:ids.slice(1),pass?"":"Retest and report");
    return send(person,command.kind,command.target,command.condition,command.input);
  }
  async function exit(person,slot,authority) {
    trace("independent-end-"+slot);
    const first=new WorkClient({jwt:person.jwt,window:"",sender,access:true});
    const page=await read(first,"/terms?item_code="+encodeURIComponent(code),C.AccessPage);
    const term=page.items.find(row=>row.slot===slot&&row.item_code===code);
    validate(term && term.authority===authority,"exact active term");
    const client=new WorkClient({jwt:person.jwt,window:page.intent_window,sender,access:true});
    const result=await send({client},"access.end",{term_ref:term.term_ref},"T"+term.term_version,{authority,reason_code:authority==="self"?"leave":"remove"});
    validate(result.outcome==="ended","term ended");
    await read(client,"/operations?recent=1",TicketPage);
  }
  await create(false);
  await assign(lead,"L");
  await assign(reviewer,"R1");
  trace("private-questions");
  const work=await read(lead.client,path("/work"),C.Work);
  const opened=await send(lead,"blocker.open",target(),work.revision,{lead_term:work.lead_term,mode:"ask_owner",kind:"material",text:"Please clarify."});
  const questionPath="/blockers/"+opened.blocker_id;
  const question=await read(owner.client,path(questionPath),C.Blocker);
  await read(owner.client,path("/blockers"),C.Blockers);
  await forbidden(reviewer,questionPath);
  const answerTarget=target({blocker_id:opened.blocker_id});
  const terms={owner_term:question.owner_term,lead_term:question.lead_term};
  const answered=await send(owner,"blocker.answer",answerTarget,(await item(owner)).revision,{...terms,blocker_version:question.version,text:"Clarified."});
  await send(lead,"blocker.resolve",answerTarget,(await item(lead)).revision,{...terms,blocker_version:answered.version});
  trace("run-proofs");
  if(features.sources)await read(lead.client,"/eligible-runs",C.Sources);
  const initial=await prepare(false,1);
  validate((await decide(reviewer,initial,false)).outcome==="changes_requested","request changes");
  validate((await read(lead.client,path("/work"),C.Work)).last_change?.version===1,"revision reason visible");
  const secondVersion=await prepare(true,2);
  validate((await decide(reviewer,secondVersion,true)).outcome==="accepted","accept revised version");
  trace("receipts-and-history");
  const delivered=await read(reviewer.client,path("/deliveries"),C.Deliveries);
  validate(delivered.items.length===2,"two versions");
  await read(reviewer.client,path("/deliveries/"+secondVersion.delivery_id),C.Review);
  await read(reviewer.client,path("/reviews/"+initial.review_id),C.Review);
  await read(owner.client,path("/activity"),C.Activity);
  await read(owner.client,"/operations?recent=1",TicketPage);
  await read(lead.client,"/operations?recent=1",TicketPage);
  await read(reviewer.client,"/operations?recent=1",TicketPage);
  trace("personal-inbox");
  if(features.notices){
    const notices=await read(owner.client,"/notices?view=all",C.NoticePage);
    const first=notices.items.find(n=>!n.read_at);
    if(first)await send(owner,"notice.read",{notice_id:first.notice_id},"N"+first.notice_version,{});
    await send(owner,"notice.range",{},"N"+notices.snapshot_version,{scope:"page",snapshot_ref:notices.snapshot_ref,page_ref:notices.page_ref});
    const pref=await read(owner.client,"/preferences/subscribe",C.Preference);
    await send(owner,"preference.set",{subject:"subscribe"},"P"+pref.preference_version,{type:"subscribe",value:!pref.value});
  }
  const archive=await read(reviewer.client,"/preferences/"+id,C.Preference);
  await send(reviewer,"preference.set",{subject:id},"P"+archive.preference_version,{type:"archive",item_id:id,value:true});
  validate((await read(reviewer.client,"/preferences/"+id,C.Preference)).value===true,"private archive");
  await exit(reviewer,"R1","self");
  await forbidden(reviewer);
  await exit(owner,"L","owner");
  await forbidden(lead);
  if(features.extensions.includes("consensus")){
    await create(true);
    await assign(lead,"L");
    await assign(reviewer,"R1");
    await assign(second,"R2");
    const delivery=await prepare(true,1);
    validate((await decide(reviewer,delivery,true)).outcome==="recorded","first vote is private");
    validate((await decide(second,delivery,true)).outcome==="accepted","unanimous vote");
    validate((await item(owner)).state==="accepted","final state");
  }
  await exercisePages(owner,lead,reviewer,features);
  validate(proxied===exchanges-8 && proxied>250,"actual Next route handlers");
  console.log("verified",checks,"checks",exchanges,"HTTP exchanges",proxied,"through Next route handlers");
}
async function exercisePages(owner,lead,reviewer,features){
  const {JSDOM}=await import("jsdom");
  const dom=new JSDOM("<!DOCTYPE html><html><body><main></main></body></html>",{url:new URL("/my/collaboration",base).href,pretendToBeVisual:true});
  const browser=dom.window;
  for(const key of ["window","self","document","location","history","navigator","HTMLElement","HTMLInputElement","MouseEvent","Event","FormData","sessionStorage","localStorage"]){
    Object.defineProperty(globalThis,key,{configurable:true,value:browser[key]});
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT=true;
  const {act,createElement:h}=await import("react");
  const {createRoot}=await import("react-dom/client");
  const {WorkApp}=await import("@/components/collaboration/app");
  const host=browser.document.querySelector("main");
  const root=createRoot(host);
  const page="/my/collaboration";
  let n=0;
  let itemId;
  const until=async(predicate,label)=>{
    for(let index=0;index<160;index++){
      if(predicate()){checks++;return;}
      await act(async()=>new Promise(resolve=>setTimeout(resolve,25)));
    }
    throw new Error("check:"+label);
  };
  const getButton=(label,scope=host)=>[...scope.querySelectorAll("button")].find(b=>b.textContent.trim()===label);
  const click=async(node)=>{validate(node&&!node.disabled,"enabled control");await act(async()=>node.click());};
  const command=async(label)=>{
    await until(()=>getButton(label)&&!getButton(label).disabled,"available "+label);
    await click(getButton(label));
  };
  const enter=async(selector,value,index=0)=>{
    const input=host.querySelectorAll(selector)[index];
    validate(input,"visible "+selector);
    await act(async()=>{
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input),"value").set.call(input,value);
      input.dispatchEvent(new Event("input",{bubbles:true}));
      input.dispatchEvent(new Event("change",{bubbles:true}));
    });
  };
  const open=async(person,props,url=page)=>{
    globalThis.localWorkSession={status:"authenticated",data:{jwt:person.jwt,user:{id:person.user_id}}};
    globalThis.localDestination="";
    browser.history.replaceState(null,"",url);
    await act(async()=>root.render(h(WorkApp,{key:++n,locale:"zh",...props})));
  };
  const detail=async(person,selected)=>open(person,{view:"item",itemId,selected},page+"/"+itemId);
  const assign=async(person,slot)=>{
    trace("ui-invite-"+slot);
    await detail(owner);
    await command("生成邀请");
    await until(()=>host.querySelector("input[readonly]"),"one-time fragment");
    const url=host.querySelector("input[readonly]").value;
    validate(new URL(url).pathname==="/collaboration/join","fragment location");
    trace("ui-apply-"+slot);
    await open(person,{view:"join"},url);
    await command("申请加入");
    validate(!location.hash&&!location.search&&!JSON.stringify(sessionStorage).includes(new URL(url).hash.slice(7)),"fragment removed");
    await until(()=>globalThis.localDestination.includes("?offer="),"application route");
    validate(!sessionStorage.length,"receipt removed");
    const offerId=new URL(globalThis.localDestination,base).searchParams.get("offer");
    await open(person,{view:"offer",offerId});
    await until(()=>host.textContent.includes("等待发起人核对")||host.textContent.includes("请与发起人核对账号"),"pending applicant");
    validate(!host.textContent.includes("Review the site"),"private title");
    trace("ui-verify-"+slot);
    await detail(owner);
    await until(()=>getButton("核对申请"),"verify permission");
    const label=[...host.querySelectorAll("label")].find(node=>node.textContent.includes("核对上述四项"));
    await click(label?.querySelector("input"));
    await command("核对申请");
    await until(()=>host.textContent.includes("等待本人接手"),"verified role");
    trace("ui-accept-"+slot);
    await open(person,{view:"offer",offerId});
    await until(()=>getButton("确认接手"),"accept permission");
    await click(host.querySelector("input[type=checkbox]"));
    await command("确认接手");
    await until(()=>globalThis.localDestination===page+"/"+itemId,"back to item");
  };
  try {
    if(features.extensions.includes("interactions")){
      trace("ui-private-requests");
      const {AgentRequests}=await import("@/components/collaboration/requests");
      globalThis.localWorkSession={status:"authenticated",data:{jwt:owner.jwt,user:{id:owner.user_id}}};
      await act(async()=>root.render(h(AgentRequests,{locale:"zh"})));
      await until(()=>host.textContent.includes("暂无待答请求"),"request inbox");
      if(features.sharing==="on"){
        await command("审批策略");
        await command("Test Runtime");
        await until(()=>host.textContent.includes("此 Agent 目前没有可配置的交互能力")||host.querySelector("input[type=checkbox]"),"Agent policy eligibility");
      }
    }
    trace("ui-private-draft");
    await open(owner,{view:"new"});
    await until(()=>getButton("保存私有草稿"),"create permission");
    await enter('[name="title"]',"Review the site");
    await enter('[name="criterion"]',"Ready");
    await command("保存私有草稿");
    await until(()=>globalThis.localDestination.startsWith(page+"/"),"open draft");
    itemId=globalThis.localDestination.split("/").at(-1);
    trace("ui-publish");
    await detail(owner);
    await until(()=>getButton("发布事项"),"publish allowed");
    await click(host.querySelectorAll('[name="policy"]')[2]);
    await click(host.querySelector('aside input[type="checkbox"]'));
    await command("发布事项");
    await until(()=>getButton("生成邀请"),"has roles");
    await assign(lead,"L");
    await assign(reviewer,"R1");
    trace("ui-private-question");
    await detail(lead);
    await until(()=>host.querySelector('[name="question"]'),"private question field");
    await enter('[name="question"]',"Is this confirmed?");
    await command("请发起人回答");
    await until(()=>[...host.querySelectorAll("article p")].some(node=>node.textContent==="Is this confirmed?"),"question recorded");
    await detail(owner);
    await until(()=>host.querySelector('[name="answer"]'),"authorized answer");
    await enter('[name="answer"]',"Confirmed!");
    await command("答复");
    await until(()=>[...host.querySelectorAll("article p")].some(node=>node.textContent==="Confirmed!"),"answer recorded");
    trace("ui-delivery");
    await detail(lead);
    await until(()=>host.querySelector('[name="summary"]'),"prepare");
    await enter('[name="summary"]',"Site verified");
    await enter('[name="finding"]',"met");
    await enter('[name="evidence"]',"Meets requirements");
    await command("预览交付");
    await until(()=>host.querySelector('[data-action="submit-delivery"]'),"preview material");
    const submit=host.querySelector('[data-action="submit-delivery"]');
    validate(submit.disabled,"consent required");
    const checksRegion=browser.document.getElementById(submit.getAttribute("aria-describedby"));
    const fields=checksRegion.querySelectorAll("input[type=checkbox]");
    validate(fields.length===2,"separate closure confirmation");
    for(const box of fields)await click(box);
    await click(submit);
    await until(()=>globalThis.localDestination.includes("?review="),"submitted version");
    const q=new URL(globalThis.localDestination,base).searchParams.get("review");
    trace("ui-review");
    await detail(reviewer,{type:"review",id:q});
    await until(()=>getButton("签收 V1"),"reviewer decision");
    validate(!host.textContent.includes("Is this confirmed?")&&!host.textContent.includes("Confirmed!"),"no private question to reviewer");
    const pane=getButton("签收 V1").closest("aside");
    for(const box of pane.querySelectorAll("fieldset input[type=checkbox]"))await click(box);
    await command("签收 V1");
    await until(()=>host.textContent.includes("已签收"),"final item");
    trace("ui-access-end");
    let item_code;
    await act(async()=>{ ({item_code}=await read(reviewer.client,"/items/"+itemId,C.Item)); });
    await open(reviewer,{view:"access"},"/my/collaboration-access");
    await until(()=>host.querySelector('input[type="search"]'),"term search");
    await enter('input[type="search"]',item_code);
    await command("查找");
    await until(()=>host.querySelectorAll("article").length===1&&host.querySelector("article").textContent.includes(item_code),"isolated target term");
    await command("结束任期");
    await command("确认结束此任期");
    await until(()=>host.textContent.includes("当前没有可结束的任期"),"independent end");
    await detail(reviewer);
    await until(()=>host.textContent.includes("当前内容不可用"),"removed membership");
    validate(!host.textContent.includes("Review the site"),"removed content");
  } finally {
    await act(async()=>root.unmount());
    dom.window.close();
    delete globalThis.localWorkSession;
  }
}
try { await scenario(); }
catch(error){
  const result=last?.json?.result;
  const details=last?.json?.error?.details;
  console.error("failed",step,last?.status,error?.state,error?.reason,
    error?.message?.startsWith("check:")?error.message:undefined,details?.reason,
    "schema",Object.keys(last?.json??{}).sort(),result&&Object.keys(result).sort());
  process.exitCode=1;
}
