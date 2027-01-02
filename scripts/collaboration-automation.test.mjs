import assert from "node:assert/strict";
import test from "node:test";
import { loadSources, json, fixture } from "./collaboration-harness.mjs";
import {
  attachmentReceipt, id, page, session, sessionRow, turn, proposal, invitation, past, approval, question, policy, fixed, flowRow,
  flow, flowReceipt, firstStage, currentStage, gate, answered, plan, period, roster, member, transition, stageInput,
} from "./collaboration-automation-fixtures.mjs";

loadSources();

const { automationCommands } = await import("@/lib/collaboration/extensions/automation/index");
const { Session, Sessions, SessionEvents, Invitations, proposalCommand, Turns } = await import("@/lib/collaboration/extensions/automation/sessions");
const { Flow, FlowPage, Gates, gateAnswer, gateConfirmation, StageInput, canRetry, questionCommand } = await import("@/lib/collaboration/extensions/automation/flows");
const { Plans, PlanInput, Periods, manualCommand, Bindings, SourceEvents } = await import("@/lib/collaboration/extensions/automation/plans");
const { Rosters, Members, Transitions, Statistics, RosterEvent } = await import("@/lib/collaboration/extensions/automation/rosters");
const { Interaction, InteractionHistory, answerBody, policyBody, InteractionPolicy } = await import("@/lib/collaboration/extensions/automation/interactions");
const { privateCore } = await import("@/lib/collaboration/extensions/automation/core");
const { parseInput, permission } = await import("@/lib/collaboration/extensions/automation/shared");
const invalid = (schema, ...values) => {
  for (const value of values) assert.equal(schema.safeParse(value).success, false);
};
const matches = (kind, result, command) => {
  const rule = automationCommands[kind];
  return rule.result.safeParse(result).success && (!rule.validate || rule.validate(result, command));
};

test("flags and explicit actions are independent and unknown modes never enable new work", () => {
  const caps = { mode: "on", features: ["sessions"], allowed_actions: ["session.create", "session.leave"] };
  assert.equal(permission(caps,"sessions","session.create"), true);
  assert.equal(permission(caps,"sessions","session.adopt"), false);
  assert.equal(permission(caps,"flows","session.create"), false);
  assert.equal(permission({ ...caps, mode: "drain" },"sessions","session.create"), false);
  assert.equal(permission({ ...caps, mode: "drain" },"sessions","session.leave"), true);
  assert.equal(permission({ ...caps, mode: "off" },"sessions","session.leave"), false);
  assert.equal(permission({ ...caps, features: [] },"sessions","session.leave"), false);
});

test("controlled inputs reject data that would change when parsed or exceed the collaboration protocol", () => {
  for (const input of ["", "null", "false", "[]", "{", '{"a":1,"\\u0061":2}', '{"a":1.5}', '{"a":9007199254740993}',
    '{"n":"\\ud800"}', '{"nested":[{"x":1,"x":2}]}', '{"__proto__":{"x":2}}']) assert.equal(parseInput(input), null);
  assert.deepEqual(parseInput('{"base":"a \\" [", "mix":[1,true,{},null]}'), { base: 'a " [', mix:[1,true,{},null] });
});

test("session projections keep guests, personal invitations and event cursors separate", () => {
  assert.deepEqual(Session.parse(session), session);
  assert.deepEqual(Invitations.parse(page(invitation)), page(invitation));
  invalid(Invitations, page({ ...invitation, title: "hidden" }), page({ ...invitation, check_code: null }));
  invalid(Sessions, page(session), page({ ...sessionRow, role: "admin" }), { items: [] });
  invalid(Turns, page({ ...turn, arguments: {} }), page({ ...turn, private_note: "hidden" }),
    page({ ...turn, files: [{ ...turn.files[0], url: "https://example.test/" }] }),
    page({ ...turn, activity: [{ kind: "message", text: "x", tool: "hidden" }] }));
  invalid(Session, { ...session, role: "observer" }, { ...session, role: "proposer", member_id: id(99), members: [] },
    { ...session, members: [{ ...invitation, status: "active" }] }, { ...session, member_id: id(9) });
  const guest = { ...session, role: "observer", member_id: id(52), members: [], proposals: [] };
  assert.deepEqual(Session.parse(guest), guest);
  const event = { session_id: id(20), kind: "turn", at: past };
  const events = { items: [event], cursor: "opaque", gap: true };
  assert.deepEqual(SessionEvents.parse(events), events);
  invalid(SessionEvents, { ...events, items: [{ ...event, input: "hidden" }] }, { ...events, gap: 1 });
});

test("adoption binds the original member, version and exact text, edited text becomes a separate owner message", () => {
  assert.deepEqual(proposalCommand(session, proposal, proposal.text), {
    kind: "session.adopt", target: { session_id: id(20), proposal_id: id(53) }, condition: "Q1",
    input: { text: proposal.text, member_id: id(51) },
  });
  assert.deepEqual(proposalCommand(session, proposal, "Revised"), {
    kind: "session.send", target: { session_id: id(20) }, condition: null,
    input: { text: "Revised", reference: { proposal_id: id(53), member_id: id(51), version: "Q1" } },
  });
  for (const stale of [
    { ...session, role: "proposer" }, { ...session, state: "archived" }, { ...session, proposals: [] },
    { ...session, proposals: [{ ...proposal, version: "Q2" }] }, { ...session, members: [] },
    { ...session, proposals: [{ ...proposal, expires_at: past }] },
  ]) assert.throws(() => proposalCommand(stale, proposal, proposal.text));
  assert.throws(() => proposalCommand(session, proposal, "  "));
  const result = { session_id: id(20), member_id: id(51), version: "G1" };
  const invite = automationCommands["session.invite"];
  invalid(invite.result, result);
  assert.ok(invite.replayed.parse(result));
  invalid(invite.replayed, { ...result, fragment: "do-not-store" });
});

test("private questions never approve tools and approval sends exactly the reviewed binding", () => {
  assert.deepEqual(Interaction.parse(approval), approval);
  assert.deepEqual(answerBody(approval, "approve", ""), { decision: "approve", args_binding: approval.args_binding, policy_version: 3 });
  assert.deepEqual(answerBody(question, "answer", "Run it"), { decision: "answer", answer: "Run it", args_binding: question.args_binding, policy_version: 3 });
  assert.deepEqual(answerBody(question, "deny", "discard"), { decision: "deny", args_binding: question.args_binding, policy_version: 3 });
  for (const args of [[approval, "answer", "yes"], [question, "approve", ""], [question, "answer", " "],
    [{ ...approval, deadline: past }, "approve", ""], [{ ...approval, status: "expired" }, "deny", ""]]) {
    assert.throws(() => answerBody(...args));
  }
  for (const patch of [{ arguments: null }, { credential_owner: undefined }, { args_binding: "short" }, { policy_version: 0 }, { request_id: "private" }]) {
    invalid(Interaction, { ...approval, ...patch });
  }
  const history = { id: id(1), kind: "approval", status: "execution_unknown", deadline: past };
  assert.ok(InteractionHistory.parse({ items: [history] }));
  invalid(InteractionHistory, { items: [approval] }, { items: [{ ...history, answer: "hidden" }] }, { items: [{ ...history, status: "completed" }] });
});

test("owner policy is versioned, unsupported capabilities cannot be promoted or silently enabled", () => {
  assert.deepEqual(InteractionPolicy.parse(policy), policy);
  assert.deepEqual(policyBody(policy), { version: 2, enabled: true, owner: policy.owner, invited: fixed, public: fixed });
  for (const change of [
    { supported: [] }, { supported: ["bound_mcp"] }, { invited: { ...fixed, sandbox_tool: "auto" } },
    { owner: { ...fixed, bound_mcp: "auto" } },
  ]) assert.throws(() => policyBody({ ...policy, ...change }));
  assert.equal(policyBody({ ...policy, enabled: false, supported: [] }).owner.bound_mcp, "fixed");
});

test("interaction traffic stays on Core, validates the original ID and never repeats an uncertain answer", async (t) => {
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  const { calls, sender } = fixture((call,n) => n === 1 ? json({items:[approval]}) : n === 2 ? json(approval) : json({id:id(1),status:"answered"}));
  globalThis.fetch = sender;
  const api = privateCore("test-login");
  assert.deepEqual(await api.pending(), { items: [approval] });
  assert.deepEqual(await api.request(id(1)), approval);
  assert.deepEqual(await api.answer(approval,"approve",""), { id:id(1),status:"answered" });
  assert.deepEqual(calls.map(c => c.path), ["/api/v1/interactions", "/api/v1/interactions/"+id(1), "/api/v1/interactions/"+id(1)+"/answer"]);
  for (const call of calls) {
    assert.equal(call.headers.get("authorization"), "Bearer test-login");
    assert.equal(call.redirect, "error");
    assert.equal(call.referrerPolicy, "no-referrer");
    assert.equal(call.cache, "no-store");
  }
  assert.equal(calls[2].method, "POST");
  assert.deepEqual(calls[2].body, answerBody(approval, "approve", ""));
  await assert.rejects(async () => api.request("../caller"));
  assert.equal(calls.length, 3);
  for (const reply of [() => json({ id:id(2), status:"answered" }), () => json({ id:id(1), status:"started" }),
    () => new Response(null, { status:204 }), () => new Response("{}", { headers: { "Content-Type": "text/html" } }),
    () => json({},409), () => json({},403), () => { throw Error("offline"); }]) {
    const bad = fixture(reply);
    globalThis.fetch = bad.sender;
    await assert.rejects(api.answer(approval, "approve", ""));
    assert.equal(bad.calls.length, 1);
  }
  globalThis.fetch = async () => json(question);
  await assert.rejects(api.request(id(1)));
});

test("a workflow gate discloses only mapped choices, never executes the answer or forwards the note", () => {
  assert.deepEqual(Gates.parse(page(gate)), page(gate));
  for (const patch of [{ send_note: true }, { options:[...gate.options,...gate.options] }, { status:"answered" },
    { run_id:id(98) }, { answer_term:null }, { environment:"shared_session" }]) invalid(Gates, page({ ...gate, ...patch }));
  const command = gateAnswer(gate, "select", "Test", "private");
  assert.deepEqual(command, { kind:"gate.answer", condition:"G4", target:{ gate_id:id(10) },
    input:{ answer_term:id(14), outcome:"select", choice:"Test", note:"private" } });
  assert.equal(gateAnswer(gate,"supplement","Test","").input.choice,null);
  assert.deepEqual(gateAnswer(gate,"reject","Test","").input,{answer_term:id(14), outcome:"reject", choice:null, note:null});
  assert.throws(() => gateAnswer(gate, "select", "other", ""));
  assert.throws(() => gateAnswer({ ...gate, answer_by:past }, "select", "Test", ""));
  assert.throws(() => gateAnswer(answered, "select", "Test", ""));
  assert.deepEqual(gateConfirmation(flow,currentStage), {
    kind:"gate.confirm", condition:"G4", target:{gate_id:id(10)}, input:{lead_term:id(19), generation:3, plan_revision:2},
  });
  assert.ok(matches("gate.confirm",flowReceipt,gateConfirmation(flow,currentStage)));
  invalid(automationCommands["gate.confirm"].result, { ...flowReceipt, run_id:id(98) }, { ...flowReceipt, generation:0 });
});

test("version changes are bounded to one stage and never contain raw settings", () => {
  const changes = {current_definition_id:id(70),current_version:6,fields:["name","edges"],
    added:["archive"],removed:["scan"],modified:[{key:"build",fields:["agent","config"]}]};
  const example = (patch={}) => ({...flow,stages:[firstStage,{...currentStage,current_version:6,definition_changes:{...changes,...patch}}]});
  assert.deepEqual(Flow.parse(example()),example());
  invalid(Flow, example({current_version:7}),example({current_definition_id:currentStage.definition_id}),
    example({fields:["api_key"]}),example({added:["scan"]}),example({added:["build"]}),example({modified:[{key:"build",fields:["config"],value:"secret"}]}),
    example({removed:["scan","scan"]}),example({modified:[{key:"build",fields:[]}]}),example({fields:["edges","edges"]}));
});

test("stale, paused, superseded or unverified workflows cannot be confirmed or re-run", () => {
  assert.deepEqual(Flow.parse(flow),flow);
  assert.deepEqual(FlowPage.parse(page(flowRow)),page(flowRow));
  invalid(FlowPage, page(flow), page({ ...flowRow, status:"stopping", blocked:false }));
  invalid(Flow, { ...flow, is_executor:false }, { ...flow, stages:[firstStage, { ...currentStage, gate:{ ...answered, stage_id:id(17) } }] });
  invalid(StageInput, { ...stageInput, max_attempts:11 }, { ...stageInput, expected_current_version:6 }, { ...stageInput, input:"not object" });
  for (const patch of [{ paused:true }, { status:"stopping" }, { status:"reconciling" }, { status:"running" },
    { status:"completed" }, { is_executor:false }, { allowed_actions:[] }]) {
    const changed = { ...flow, ...patch };
    assert.throws(() => gateConfirmation(changed,currentStage));
    assert.equal(canRetry(changed),false);
  }
  for (const stage of [{ ...currentStage, current_version:6 }, { ...currentStage, generation:2 },
    { ...currentStage, gate:{ ...answered,confirm_by:past } }, { ...currentStage, gate:{ ...answered, choice:"not present" } }]) {
    assert.throws(() => gateConfirmation({ ...flow,stages:[firstStage,stage] },stage));
  }
  const next = { ...currentStage, gate:null, status:"planned" };
  const drafting = { ...flow, status:"planning", stages:[firstStage,next], allowed_actions:["flow.question"] };
  const prompt = { answer_term:id(14),question:"Choose",evidence:"Checked",options:gate.options,material_until:null };
  assert.deepEqual(questionCommand(drafting,next,prompt), {
    kind:"flow.question",target:{flow_id:id(12),stage_id:id(11)},condition:"W9",
    input:{ ...prompt,lead_term:id(19),plan_revision:2,generation:3,upstream_generation:2 },
  });
  for (const patch of [{ answer_term:id(19) }, { options:[] }, { options:[...gate.options,...gate.options] }, { material_until:past }]) {
    assert.throws(() => questionCommand(drafting,next,{...prompt,...patch}));
  }
});

test("plan calendar, template and sources are checked as a unit with no inherited permission or invented result", () => {
  const { name, goal, calendar, zone, rule } = plan;
  const input = { name,goal,calendar,zone,rule };
  assert.deepEqual(Plans.parse(page(plan)),page(plan));
  assert.deepEqual(PlanInput.parse(input), input);
  for (const patch of [{zone:"not/a-zone"}, {name:" "}, {goal:"agent"}, {rule:{...rule,local_time:"24:00"}},
    {rule:{...rule,day:2}}, {calendar:"week",rule:{...rule,day:8}}, {calendar:"month",rule:{...rule,day:32}},
    {rule:{...rule,template:{...rule.template,criteria:[]}}}, {rule:{...rule,template:{...rule.template,owner_term:id(9)}}}]) {
    invalid(PlanInput, { ...input, ...patch });
  }
  const agent = { ...input, goal:"agent", rule:{ ...rule, template:{ agent_id:id(21), input:{} } } };
  assert.deepEqual(PlanInput.parse(agent), agent);
  invalid(PlanInput, { ...agent,rule:{...agent.rule,template:{...agent.rule.template,grant_id:id(23)}} });
  const binding = { binding_id:id(42), connection_id:id(44), object_ref:"repo55", label:"Checks" };
  assert.ok(Bindings.parse(page(binding)));
  invalid(Bindings,page({...binding,secret:"do not display"}));
  invalid(SourceEvents,page({event_ref:"E7",status:"executed",received_at:past,period_key:null}));
});

test("replacement metadata separates retired schedules from disabled schedules and rejects inconsistent links", () => {
  const disabled={...plan,enabled:false,next_at:null};
  const replaced={...disabled,replaced:true,successor_id:id(37)};
  const removed={...replaced,successor_id:null};
  const list=page(plan,disabled,replaced,removed);
  assert.deepEqual(Plans.parse(list),list);
  invalid(Plans,page({...plan,replaced:undefined}),page({...plan,successor_id:undefined}),
    page({...plan,replaced:true}),page({...disabled,successor_id:id(37)}),
    page({...replaced,successor_id:plan.plan_id}),page({...replaced,successor_id:"unknown"}),
    page({...disabled,next_at:plan.next_at}),page({...plan,next_at:null}));
});

test("manual attempts bind the selected plan, period, revision and observed count with a fresh identifier", () => {
  assert.ok(Periods.parse(page(period)));
  const now = Date.parse("2026-12-27T04:00:00Z");
  const command = manualCommand(plan,period,"Recheck",id(38),now);
  assert.deepEqual(command, {
    kind:"plan.manual",condition:"K3",target:{ plan_id:id(30),period_key:period.period_key },
    input:{manual_id:id(38),reason:"Recheck",seen_count:1},
  });
  const result = { ...command.target, revision:"K4", manual_id:id(38), manual_count:2 };
  assert.ok(matches("plan.manual",result,command));
  assert.equal(matches("plan.manual",{ ...result,manual_id:id(39) },command),false);
  assert.equal(matches("plan.manual",{ ...result,manual_count:1 },command),false);
  for (const patch of [{plan_id:id(39)}, { manual_remaining:0 }, {starts_at:"2030-04-18T00:00:00Z"}, {ends_at:past}]) {
    assert.throws(() => manualCommand(plan,{...period,...patch},"why",id(38),now));
  }
  assert.throws(() => manualCommand(plan,period," ",id(38),now));
  assert.throws(() => manualCommand(plan,period,"again",id(32),now));
  invalid(Periods,page({ ...period,period_key:"2026-02-30" }),page({ ...period,manual_count:-1 }));
});

test("manual attempt history has its own status, rule version and restricted result links", () => {
  const entry = { ...period.manuals[0],item_id:null };
  const history = patch => page({ ...period,manuals:[{...entry,...patch}] });
  for (const status of ["pending","needs_check","missed","created"]) assert.ok(Periods.parse(history({status})));
  assert.ok(Periods.parse(history({status:"needs_check",run_id:id(41)})));
  invalid(Periods,history({status:"skipped_overlap"}),history({status:undefined}),history({rule_version:0}),
    history({rule_version:undefined}),history({reason:"private"}),history({status:"pending",run_id:id(41)}),
    history({status:"missed",item_id:id(41)}),history({status:"needs_check",item_id:id(41)}));
});

test("roster event receipts require a UUID and only permit the ended event projection", () => {
  const row={event_ref:id(72),kind:"leave",status:"ended",at:past};
  for (const kind of ["leave","remove","close","expired","disabled"]) {
    assert.deepEqual(RosterEvent.parse({...row,kind}),{...row,kind});
  }
  invalid(RosterEvent,{...row,event_ref:"unknown"},{...row,kind:"transfer"},{...row,at:"today"},
    {...row,status:"valid"},{...row,user_id:id(61)},{...row,roster_id:id(42)},{...row,display_name:"hidden"});
  for (const kind of ["roster.leave","roster.remove","roster.close"]) {
    assert.ok(matches(kind,{event_ref:id(72),outcome:"ended"}));
    assert.ok(!matches(kind,{event_ref:"not an event",outcome:"ended"}));
  }
});

test("a directory is never a personnel report or an authority to take over active resources", () => {
  assert.deepEqual(Rosters.parse(page(roster)), page(roster));
  assert.deepEqual(Members.parse(page(member)), page(member));
  assert.deepEqual(Transitions.parse(page(transition)), page(transition));
  const consent = { ...transition, category: "inclusion", reference: id(15)+".v3", responsible: "self" };
  assert.deepEqual(Transitions.parse(page(consent)), page(consent));
  invalid(Transitions, page({ ...consent, disclosure: "private" }), page({ ...consent, item_id: id(6) }));
  invalid(Rosters,page({ ...roster,role:"owner" }),page({ ...roster,plans:[] }));
  invalid(Members,page({ ...member,email:"hidden" }),page({ ...member,role:"operator" }));
  invalid(Transitions,page({...transition,category:"session body"}),page({...transition,responsible:"unverified"}),page({ ...transition,title:"hidden" }),page({ ...transition,user_id:id(5) }),page({ ...transition,status:"transferred" }));
  const stats = { month:"2026-10",status:"insufficient",gap_band:null };
  assert.ok(Statistics.parse(stats));
  assert.ok(Statistics.parse({ ...stats,status:"published",gap_band:"5–9" }));
  invalid(Statistics,{ ...stats,gap_band:"1" }, { ...stats,month:"2026-13" }, { ...stats,counts:[1] }, { ...stats,status:"published" });
  assert.equal(automationCommands["roster.revokeAll"],undefined);
});

test("every collaboration action has a bound route, conditional version and closed typed receipt", () => {
  const groups = [
    ["session",["create","rename","archive","invite","apply","confirm","remove","leave","propose","withdraw","adopt","send","resend"]],
    ["flow",["create","question","pause","resume","cancel","retry"]], ["gate",["confirm","answer"]],
    ["plan",["create","edit","enable","disable","delete","replace","manual","bind","unbind"]],
    ["roster",["create","invite","accept","transfer","leave","remove","close"]],
  ];
  const expected = groups.flatMap(([name,actions]) => actions.map(action=>name+"."+action));
  assert.deepEqual(Object.keys(automationCommands).sort(),expected.sort());
  for (const rule of Object.values(automationCommands)) {
    assert.ok(rule.path.startsWith("/") && !rule.path.includes("..") && !rule.path.includes("//"));
    invalid(rule.result, {}, null, {result:true});
  }
  assert.equal(automationCommands["plan.edit"].method, "PATCH");
  assert.equal(automationCommands["flow.question"].condition, "W");
  assert.equal(automationCommands["session.adopt"].condition, "Q");
  assert.equal(automationCommands["session.invite"].status, 201);
  assert.equal(automationCommands["gate.answer"].condition, "G");
  assert.equal(automationCommands["plan.manual"].condition, "K");
  assert.equal(automationCommands["roster.transfer"].condition, "R");
});

test("private workflow stage output is available only as a successful run object with a current executor",()=>{
  const output={summary:"Review <b>alpha</b>",observations:["ok",true,1,null]};
  const first={...firstStage,output};
  const projected=source=>({...flow,stages:[source,currentStage]});
  assert.deepEqual(Flow.parse(projected(first)),projected(first));
  for (const patch of [{status:"running"},{run_id:null},{output:"secret"},{output:[output]},{output:undefined}]) {
    invalid(Flow,projected({...first,...patch}));
  }
  invalid(FlowPage,page({...flowRow,output}));
  invalid(StageInput,{...stageInput,output});
});

test("a malformed draft zone, offset or invalid local date yields an unavailable schedule rather than a render error",()=>{
  const {name,goal,calendar,zone,rule}=plan;
  const local=(due_at,due_zone)=>({name,goal,calendar,zone,rule:{...rule,template:{...rule.template,due_at,due_zone}}});
  assert.ok(PlanInput.safeParse(local(past,"America/Denver")).success);
  for(const pair of [[past,"Mars/Orion"],["2026-12-30T10:30:00+99:05","Asia/Shanghai"],["2026-99-01T00:00:00Z","UTC"]]) {
    invalid(PlanInput,local(...pair));
  }
});

test("a session owner uploads only raw selected local files and accepts complete fresh Core attachment receipts",async()=>{
  const original=globalThis.fetch;
  const file=new File(["abc"],"中文 1.txt",{type:"text/plain"});
  const api=privateCore("signed-in");
  let response;
  const {sender,calls}=fixture(()=>response);
  globalThis.fetch=sender;
  const signal=new AbortController().signal;
  try {
    const receipt=attachmentReceipt(1);
    response=json(receipt,201);
    assert.equal(await api.upload(file,signal),receipt.url);
    assert.equal(calls.length,1);
    const req=calls[0];
    assert.equal(req.method,"POST");
    assert.equal(req.path,"/api/v1/attachments?filename="+encodeURIComponent(file.name));
    assert.equal(req.headers.get("Authorization"),"Bearer signed-in");
    assert.equal(req.headers.get("Content-Type"),"application/octet-stream");
    assert.ok(req.body===file);
    assert.equal(req.credentials,"omit");
    assert.equal(req.cache,"no-store");
    assert.equal(req.redirect,"error");
    assert.equal(req.referrerPolicy,"no-referrer");
    for(const bad of [{size:2},{size:30000001},{expires_at:past},{url:"https://other.test/run/opaque"},
      {url:receipt.url+"?token=x"},{url:receipt.url+"#fragment"},{url:receipt.url.replace("https://","https://user@")},
      {url:receipt.url.replace("/api","/old/../api")},{url:"data:text/plain,no"},{url:"/api/v1/attachments/"+"a".repeat(64)},
      {url:receipt.url.slice(1)},{sha256:"no"},{owner:"extra"},{kind:"playbook"}]) {
      response=json({...receipt,...bad},201);
      await assert.rejects(api.upload(file,signal));
    }
    for(const code of [200,202,204,206,401,403,409,500]) {
      response=code===204?new Response(null,{status:204}):json(receipt,code);
      await assert.rejects(api.upload(file,signal));
    }
    const count=calls.length;
    await assert.rejects(api.upload(new File([],"empty"),signal));
    await assert.rejects(api.upload(file,AbortSignal.abort()));
    await assert.rejects(privateCore("").upload(file,signal));
    assert.equal(calls.length,count);
  } finally {
    globalThis.fetch=original;
  }
});

test("Core attachment identifiers preserve all sixteen random bytes without requiring UUID version or variant bits",()=>{
  const withId=file_id=>({...turn,files:[{kind:"attachment",name:"record.txt",file_id}]});
  const storageId="24125524-b572-f595-0167-b96fdf16d21c";
  assert.deepEqual(Turns.parse(page(withId(storageId))),page(withId(storageId)));
  for(const value of ["00000000-0000-0000-0000-000000000000",storageId.toUpperCase(),storageId.replaceAll("-",""),
    storageId+"/more","../file",storageId+"?name=1"]) invalid(Turns,page(withId(value)));
  invalid(Session,{...session,turns:[{...turn,turn_id:storageId}]});
});
