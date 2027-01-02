import assert from "node:assert/strict";
import test from "node:test";
import {
  loadSources, accept, accepted, audience, base, brief, draft, examplePage, fixture,
  intent, json, preview, review, ticket, time,
} from "./collaboration-harness.mjs";

loadSources();
const { WorkClient, checkReceipt, readJSON, workFeatures, routeOf } = await import("@/lib/collaboration/client");
const {
  Review, Offer, Proof, Preview, Work, AccessPage, ItemsPage, RestrictedGrant, RunSummary,
  AccessTerm, ActionPage, NoticePage, Round, Inclusion, SourceFact,
} = await import("@/lib/collaboration/contract");
const { decisionFor, normalizeText, chooseOffset, selectExcerpt, nextSnooze, allowedPolicy, localTarget } = await import("@/lib/collaboration/model");
const { authReturnPath, safeAuthCallback } = await import("@/components/auth/callback-url");

const client = (sender, access = false) => new WorkClient({ jwt: "browser-login", window: "window", sender, access });
const invalid = (schema, value) => assert.equal(schema.safeParse(value).success, false);
const raw = (text, status = 200, type = "application/json") => new Response(text, { status, headers: { "Content-Type": type } });

test("features default closed and separate personal sharing, actions, sources, joint proofs and notices", () => {
  for (const document of [{}, null, { features: [] }, { features: { work_items: "enabled", work_notices_v1: true } }]) {
    assert.equal(workFeatures(document).mode, "off");
    assert.equal(workFeatures(document).notices, false);
  }
  const partial = workFeatures({ features: { work_items: "on", work_p1_sources_v1: true, work_sources_v1: true } });
  assert.equal(partial.mode, "on");
  assert.equal(partial.notices, false);
  assert.equal(partial.sources, true);
  assert.equal(partial.jointSources, false);
  assert.equal(workFeatures({ features: { work_items: "drain", work_sources_v1: true } }).sources, false);
});

test("both invitation families clear secrets from callbacks, including nested login return paths", () => {
  for (const path of ["/invite", "/collaboration/join"]) {
    assert.equal(authReturnPath(path, "?token=secret", "#token=private"), path);
    assert.equal(safeAuthCallback(path + "?token=secret#private"), path);
    assert.equal(authReturnPath("/login", new URLSearchParams({ callbackUrl: path + "#private" })), path);
  }
  assert.equal(authReturnPath("/my", "?view=a", "#local"), "/my?view=a#local");
});

test("reject malformed, oversized, ambiguous or empty successes and distinguish unavailable, sign-in and backoff", async () => {
  for (const response of [
    raw("<html/>", 200, "text/html"), raw("null"), raw("[]"), raw("{"), raw(""),
    raw('{"n":1,"\\u006e":2}'), raw('{"x":[{"n":1,"n":2}]}'), raw('{"n":9007199254740993}'),
    raw('{"x":"\\ud800"}'), raw('{"x":1.5}'), new Response(null, { status: 204 }),
    raw('{"x":1}', 200, "application/jsonp"), raw('{"x":1}', 302),
    new Response(new Uint8Array([123,34,120,34,58,34,0xff,34,125]), { headers: { "Content-Type": "application/json" } }),
  ]) await assert.rejects(readJSON(response), { state: "retryable" });
  assert.deepEqual(await readJSON(raw('{"a":"} [\\\"x\\\": 5]","b":["é",true,null,{"x":1}]}')), { a: '} ["x": 5]', b: ["é",true,null,{ x: 1 }] });
  for (const [status, state] of [[401, "signed_out"], [403, "unavailable"], [404, "unavailable"], [503, "retryable"]]) {
    await assert.rejects(readJSON(raw("unavailable", status, "text/plain")), { state });
  }
  await assert.rejects(readJSON(json({ error: { code: "rate_limited", details: { reason: "quota", retry_after_seconds: 17 } } }, 429)),
    { state: "retryable", retryAfter: 17 });
});

test("read clients send the active user to the same-origin proxy, never follow a redirect, and never synthesize empty pages", async () => {
  const { calls, sender } = fixture((_, count) => json(count === 1 ? examplePage : count === 2 ? {} : { ...examplePage, items: [{}] }));
  const reader = client(sender);
  assert.deepEqual(await reader.read("/items?view=mine", ItemsPage), examplePage);
  for (let i = 0; i < 2; i++) await assert.rejects(reader.read("/items?view=mine", ItemsPage), { state: "retryable" });
  for (const call of calls) {
    assert.equal(call.path, "/api/v1/collaboration/items?view=mine");
    assert.equal(call.cache, "no-store");
    assert.equal(call.referrerPolicy, "no-referrer");
    assert.equal(call.redirect, "error");
    assert.equal(call.headers.get("authorization"), "Bearer browser-login");
  }
  await assert.rejects(reader.read("//another.test", ItemsPage));
  await assert.rejects(reader.read("/../access/terms", ItemsPage));
  assert.equal(calls.length, 3);
});

test("command dispatch binds all route IDs and condition, only the operation API issues keys", async () => {
  const { calls, sender } = fixture((request, n) => n === 1
    ? json({ ...ticket, intent_id: request.body.intent_id, key: "single-use" }, 201) : json(accepted));
  let saved;
  const result = await client(sender).send(accept, (ref) => { saved = ref; });
  assert.deepEqual(result, accepted);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].path, "/api/v1/collaboration/operations");
  assert.equal(calls[0].method, "POST");
  assert.deepEqual(calls[0].body, { ...accept, intent_id: calls[0].body.intent_id, schema: 1 });
  assert.notEqual(calls[0].body.intent_id, intent);
  assert.deepEqual(calls[1].body, accept.input);
  assert.equal(calls[1].path, "/api/v1/collaboration/items/I/reviews/Q2/decision");
  assert.equal(calls[1].headers.get("if-match"), '"J16"');
  assert.equal(calls[1].headers.get("idempotency-key"), "single-use");
  assert.equal(calls[1].headers.get("x-collaboration-schema"), "1");
  assert.equal(saved.op_ref, ticket.op_ref);
  for (const field of Object.keys(saved)) assert.ok(["intent_id", "op_ref", "kind", "admit_until", "retain_until", "create_id"].includes(field));
  for (const malformed of [
    { ...accept, target: { ...accept.target, blocker_id: "OTHER" } },
    { ...accept, target: { item_id: "..", review_id: "Q2" } },
    { ...accept, target: { item_id: "I", review_id: "Q/2" } },
    { ...accept, target: { item_id: "I" } }, { ...accept, condition: "*" },
    { ...accept, condition: 'W/"J16"' }, { ...accept, condition: null },
  ]) assert.throws(() => routeOf(malformed));
});

test("lost issue, mismatched ticket, truncated writes and wrong Q keep the exact operation pending, never auto-repeat", async () => {
  for (const miss of [() => raw(""), () => raw("{}"), () => new Response(null, { status: 204 }),
    () => json({ ...accepted, op_ref: "other" }), () => json({ ...accepted, result: { ...accepted.result, review_id: "Q1" } }),
    () => { throw new Error("connection lost"); }]) {
    for (const failAt of [1, 2]) {
      const { calls, sender } = fixture((request, n) => n === failAt ? miss() : json({ ...ticket, intent_id: request.body.intent_id, key: "once" }, 201));
      await assert.rejects(client(sender).send(accept), (e) => {
        assert.equal(e.state, "uncertain");
        assert.equal(e.ticket.intent_id, calls[0].body.intent_id);
        assert.equal(e.ticket.op_ref, failAt === 1 ? undefined : "OP4");
        assert.ok(!JSON.stringify(e).includes("once"));
        return true;
      });
      assert.equal(calls.length, failAt);
    }
  }
  const { calls, sender } = fixture(() => json({ ...ticket, key: "other-intent" }, 201));
  await assert.rejects(client(sender).send(accept), { state: "uncertain" });
  assert.equal(calls.length, 1);
});

test("receipt validation binds exact versioned intent and checks every required field", () => {
  assert.deepEqual(checkReceipt(200, accepted, accept, "OP4"), accepted);
  for (const patch of [
    { schema: true }, { schema: 2 }, { kind: "review.withdraw" }, { state: "open" }, { replayed: 0 },
    { extra: true }, { op_ref: "OP5" }, { result: { ...accepted.result, delivery_id: "D1" } },
    { result: { ...accepted.result, item_id: "J" } }, { result: { ...accepted.result, outcome: "changes_requested" } },
    { result: { ...accepted.result, decision_id: null } }, { result: { ...accepted.result, revision: 7 } },
    { result: { ...accepted.result, run_id: "secret" } },
  ]) assert.throws(() => checkReceipt(200, { ...accepted, ...patch }, accept, "OP4"));
  assert.throws(() => checkReceipt(201, accepted, accept, "OP4"));
});

test("create ID is assigned only by the matching ticket, settings use PUT, editing uses PATCH", async () => {
  const create = { kind: "item.create", target: {}, condition: null, input: { create_id: null, draft } };
  const response = { ...accepted, kind: "item.create", result: { item_id: "I", revision: "J1", outcome: "created" } };
  const { calls, sender } = fixture((req,n) => n === 1 ? json({ ...ticket, kind: "item.create", intent_id: req.body.intent_id, create_id: "U", key: "K" },201) : json(response,201));
  await client(sender).send(create);
  assert.equal(calls[0].body.input.create_id, null);
  assert.equal(calls[1].body.create_id, "U");
  assert.equal(calls[1].headers.has("if-match"), false);
  assert.equal(create.input.create_id, null);
  assert.equal(routeOf({ kind: "preference.set", target: { subject: "ACT" }, condition: "P0", input: {} }).method, "PUT");
  assert.equal(routeOf({ kind: "item.edit", target: { item_id: "I" }, condition: "J1", input: {} }).method, "PATCH");
  assert.throws(() => checkReceipt(200, response, create, "OP4"));
});

test("control is an independent domain that exposes only exact anonymous terms and one-ticket settlement", async () => {
  const row = { item_code: "IT7", term_code: "TC7", slot: "R1", started_at: time, term_ref: "TR", term_version: 1, authority: "self" };
  assert.deepEqual(AccessTerm.parse(row), row);
  for (const patch of [{ title: "secret" }, { slot: "O" }, { term_version: true }, { authority: "admin" }]) invalid(AccessTerm, { ...row, ...patch });
  const end = { kind: "access.end", target: { term_ref: "TR" }, condition: "T1", input: { authority: "self", reason_code: "leave" } };
  const { calls, sender } = fixture((req,n) => {
    const accessTicket = { ...ticket, kind: "access.end", intent_id: n === 1 ? req.body.intent_id : calls[0].body.intent_id };
    if (n === 1) return json({ ...accessTicket, key: "control-only" }, 201);
    if (n === 2) return json({ ...accepted, kind: "access.end", result: { outcome: "ended" } });
    return json({ ...accessTicket, state: "committed", result: { outcome: "ended" } });
  });
  const control = client(sender, true);
  let identity;
  await control.send(end, (ref) => { identity = ref; });
  assert.equal((await control.check(identity, true)).state, "committed");
  assert.deepEqual(calls.map((c) => c.path), [
    "/api/v1/collaboration/access/operations", "/api/v1/collaboration/access/terms/TR/end",
    "/api/v1/collaboration/access/operations/OP4/settle",
  ]);
  await assert.rejects(control.send(accept));
  await assert.rejects(client(sender).send(end));
  assert.equal(calls.length, 3);
  invalid(AccessPage, examplePage);
});

test("readback by intent rejects a different ticket and never settles until the user selects one", async () => {
  const { calls, sender } = fixture(() => json({ ...examplePage, items: [ticket] }));
  const api = client(sender);
  assert.equal((await api.check({ intent_id: intent, kind: ticket.kind })).op_ref, "OP4");
  await assert.rejects(api.check({ intent_id: "different", kind: ticket.kind }));
  await assert.rejects(api.check({ intent_id: intent, kind: ticket.kind }, true));
  assert.ok(calls.every(c => c.method === "GET" && !c.path.includes("settle")));
});

test("preview disclosure, audience, original request and evidence are checked as one object", () => {
  assert.deepEqual(Preview.parse(preview), preview);
  assert.deepEqual(Review.parse(review), review);
  for (const bad of [
    { base: { ...base, version: true } }, { base: { ...base, reviewer_term: "other" } },
    { findings: review.findings.slice(1) }, { findings: [...review.findings].reverse() },
    { findings: review.findings.map((f) => ({ ...f, run_id: "secret" })) },
    { audience: [audience[0], audience[2], audience[1]] },
    { audience: [...audience, audience[2]] }, { display: { ...review.display, other: "secret" } },
    { source_fact: { status: "success", finished_at: time, run_id: "secret" } },
    { round_id: "R1" }, { base: { ...base, round_ref: "ROUND" } },
  ]) invalid(Review, { ...review, ...bad });
  for (const patch of [
    { version: 1 }, { close_offers: null }, { close_blocker: {} }, { dependencies_ref: "" },
    { close_offers: [...preview.confirmation.close_offers, ...preview.confirmation.close_offers] },
  ]) invalid(Preview, { ...preview, confirmation: { ...preview.confirmation, ...patch } });
  invalid(Round, review);
  invalid(SourceFact, { status: "success", finished_at: time, agent_id: "X" });
});

test("candidate can read no brief before verification, no short code after, and no handover until taking the role", () => {
  const applied = { offer_id: "O-C", version: 2, stage: "applied", slot: "R1", expires_at: time, applicant_ref: "USER-C", check_code: "CODE", allowed_actions: ["decline"] };
  const verified = {
    offer_id: "O-C", version: 3, stage: "verified", slot: "R1", expires_at: time, brief_ref: "K", policy: "independent", brief,
    effects: { slot: "R1", replacing: false, has_lead_after: true, reviewers_ready_after: true, can_submit_after: false, prior_read_after: false, closes_mine: [] },
    effects_ref: "EC", allowed_actions: ["accept_offer", "decline"],
  };
  assert.deepEqual(Offer.parse(applied), applied);
  assert.deepEqual(Offer.parse(verified), verified);
  invalid(Offer, { ...applied, brief });
  invalid(Offer, { ...verified, check_code: "CODE" });
  invalid(Offer, { ...verified, handover: "secret" });
  invalid(Offer, { ...verified, effects: { ...verified.effects, slot: "L" } });
  invalid(Inclusion, { author: "other", parent_text: "private" });
});

test("work only receives the current lead's change, anonymous receipts never fabricate a V0 or a signed void", () => {
  const work = {
    item_id: "I", revision: "J15", lead_term: "T-B", brief_ref: "K", criteria: brief.criteria, roles_ready: true,
    may_prepare: true, missing: [], handover: null, blocker: null,
    last_change: { review_id: "Q1", delivery_id: "D1", version: 1, criterion_ids: ["K2"], reason: "复测" },
    allowed_actions: ["preview","record_blocker","leave"],
  };
  assert.deepEqual(Work.parse(work), work);
  invalid(Work, { ...work, last_change: { ...work.last_change, criterion_ids: ["other"] } });
  const proof = { item_code: "IT7", state: "accepted", closed_at: time, closure: "accepted", versions: [
    { version: 2, receipt_ref: "RC2", outcome: "accepted", decision_ref: "R-F2", decided_at: time, void_reason: null, closed_at: time },
  ], next_cursor: null };
  assert.deepEqual(Proof.parse(proof), proof);
  for (const patch of [{ version: 0 }, { outcome: "void" }, { decision_ref: null }, { summary: "no" }]) {
    invalid(Proof, { ...proof, versions: [{ ...proof.versions[0], ...patch }] });
  }
  invalid(ActionPage, examplePage);
  invalid(NoticePage, examplePage);
});

test("review command is derived only from original Q with all met or complete changes", () => {
  assert.deepEqual(decisionFor(review, "accepted", ["K2", "K1"], ""), accept);
  const partial = { ...review, findings: review.findings.map((f,i) => i ? { ...f, result: "unchecked" } : f) };
  for (const args of [
    [review,"accepted",["K1"],""], [review,"accepted",["K1","K1"],""], [review,"accepted",["K1","K2","other"],""],
    [partial,"accepted",["K1","K2"],""], [partial,"changes_requested",["K1"],"why"],
    [partial,"changes_requested",["K2"]," "], [{ ...review, status:"void" },"accepted",["K1","K2"],""],
  ]) assert.throws(() => decisionFor(...args));
  assert.deepEqual(decisionFor(partial,"changes_requested",["K2"],"why").input.decision,
    { outcome: "changes_requested", criterion_ids: ["K2"], reason: "why" });
});

test("normalization, DST gaps, repeated clocks, Unicode excerpt coordinates and snooze limits", () => {
  assert.equal(normalizeText("e\u0301\r\n😀 ",4), "é\n😀 ");
  for (const value of ["   ","\x02","\ud800","12345"]) assert.throws(() => normalizeText(value,4));
  assert.deepEqual(chooseOffset("2026-03-08T02:30","America/New_York"), []);
  assert.deepEqual(chooseOffset("2026-11-01T01:30","America/New_York"), ["2026-11-01T01:30:00-04:00","2026-11-01T01:30:00-05:00"]);
  assert.deepEqual(chooseOffset("2026-12-26T17:00","Asia/Singapore"), ["2026-12-26T17:00:00+08:00"]);
  assert.deepEqual(selectExcerpt("e\u0301😀中文", 1, 3), { start: 1, end: 3, text: "😀中" });
  assert.throws(() => selectExcerpt("👩‍🚀", 0, 1));
  assert.throws(() => selectExcerpt("abc", 1, 4));
  const start = Date.parse("2026-12-26T00:00:00Z");
  assert.equal(nextSnooze(start + 3600000, start, null), "2026-12-26T01:00:00.000Z");
  assert.throws(() => nextSnooze(start, start, null));
  assert.throws(() => nextSnooze(start + 8 * 86400000, start, null));
  assert.throws(() => nextSnooze(start + 3600000, start, "2026-12-26T00:20:00Z"));
  assert.equal(allowedPolicy("self","assignable","owner"), false);
  assert.equal(allowedPolicy("request","independent","owner"), false);
  assert.equal(allowedPolicy("request","assignable","pending"), true);
});

test("authorized target links stay local and manager projections exclude private data", () => {
  assert.equal(localTarget({ type: "review", item_id: "I", review_id: "Q2" }), "/my/collaboration/I?review=Q2");
  for (const target of [{ kind: "other" }, { type:"item", item_id:"../other" }, { type:"item", item_id:"//host" }, { type:"offer", url: "https://other.test" }]) {
    assert.throws(() => localTarget(target));
  }
  const summary = { status: "success", started_at: time, caller_id: "C", duration_ms: 123 };
  assert.deepEqual(RunSummary.parse(summary), summary);
  invalid(RunSummary, { ...summary, output: "never render" });
  invalid(RestrictedGrant, { id: "grant", role: "manager", private_url: "private" });
});

test("unanimous review is bound to this seat, can record partial progress and never presents a vote as a result", () => {
  const { review_id, base: original, ...common } = review;
  const seat = { ...original, set_ref:"SET", seat_term:"T-C", round_ref:"ROUND" };
  delete seat.reviewer_term;
  const round = { ...common, round_id:"R", seat_version:1, base:seat,
    display:{...common.display,PD:"丁"}, audience:[...audience,{slot:"R2",term_id:"T-D",person_ref:"PD"}] };
  assert.deepEqual(Round.parse(round),round);
  invalid(Round,{ ...round,review_id });
  invalid(Round,{ ...round,seat_version:0 });
  invalid(Round,{ ...round,base:{ ...seat,reviewer_term:"T-C" } });
  invalid(Round,{ ...round,base:{ ...seat,seat_term:"T-unknown" } });
  const vote=decisionFor(round,"accepted",["K1","K2"],"");
  assert.equal(vote.kind,"round.vote");
  assert.equal(vote.condition,"V1");
  assert.deepEqual(vote.target,{item_id:"I",round_id:"R"});
  assert.deepEqual(vote.input.base,seat);
  const ack={ ...accepted,kind:"round.vote",result:{round_id:"R",vote_id:"V",outcome:"recorded"} };
  assert.deepEqual(checkReceipt(200,ack,vote,"OP4"),ack);
  assert.throws(()=>checkReceipt(200,{...ack,result:{...ack.result,outcome:"accepted"}},vote,"OP4"));
  assert.throws(()=>checkReceipt(200,{...ack,result:{...ack.result,round_id:"R2"}},vote,"OP4"));
  assert.throws(()=>checkReceipt(200,{...ack,result:{...ack.result,result_id:"X"}},vote,"OP4"));
});

test("Agent sharing uses independent rollout, always strictly validates grant state, and blocks ambiguous proofs", () => {
  const p1 = workFeatures({ features: { agent_sharing:"on", work_items:"off" } });
  assert.equal(p1.sharing,"on");
  assert.equal(p1.mode,"off");
  assert.equal(workFeatures({ features:{ agent_sharing:true } }).sharing,"off");
  const grant = { id:"G",agent_id:"A",role:"manager",status:"pending",short_code:"ACDE",version:2,
    created_at:time,expires_at:time,applicant:{id:"U",name:"User",email:"unverified@example.test"} };
  assert.deepEqual(RestrictedGrant.parse(grant),grant);
  invalid(RestrictedGrant,{...grant,role:"admin"});
  invalid(RestrictedGrant,{...grant,applicant:null});
  invalid(RestrictedGrant,{...grant,status:"active",stop_status:"ended"});
  invalid(SourceFact,{status:"success",finished_at:"not-a-date"});
});

test("role changes invalidate stale reads, oversized requests never send, declared decline is distinct from uncertain transport", async () => {
  const { sender, calls }=fixture((req,n)=>n===1?json({...ticket,intent_id:req.body.intent_id,key:"key"},201)
    :json({error:{code:"conflict",message:"stale",details:{reason:"stale_revision",ticket_state:"rejected"}}},409));
  const reader=client(sender);
  await assert.rejects(reader.send({...accept,input:{text:"收".repeat(90000)}}));
  assert.equal(calls.length,0);
  await assert.rejects(reader.send(accept),{state:"rejected",reason:"stale_revision"});
  assert.equal(calls.length,2);
  const aborted=new AbortController();
  aborted.abort();
  await assert.rejects(reader.read("/items?view=mine",ItemsPage,aborted.signal));
  assert.equal(calls.length,2);
});


test("independent counts and paging time cannot be inferred from redacted item lists or older Agent alerts", () => {
  const action={action_id:"A",kind:"fill_seat",slot:"R1",subject_ref:{type:"item",item_id:"I"},available_since:time,hard_until:null,due_at:null,allowed_actions:["offer.issue"],snoozed_until:null,preference_version:0};
  const group={group_ref:"I",item_id:"I",item_code:"IT7",offer_id:null,actions:[action]};
  const page={...examplePage,items:[group],unresolved_groups:1,visible_groups:1,visible_actions:1,snoozed_groups:0,snoozed_actions:0,checked_at:time,refresh_available:false};
  assert.deepEqual(ActionPage.parse(page),page);
  invalid(ActionPage,{...page,visible_actions:false});
  invalid(ActionPage,{...page,items:[{...group,actions:[{...action,subject_ref:{type:"item",item_id:"wrong"}}]}]});
  const notice={notice_id:"N",notice_version:1,kind:"ordinary",created_at:time,read_at:null};
  const nPage={...examplePage,items:[notice],notice_unread:1,snapshot_ref:"NS",snapshot_version:41,page_ref:"P",checked_at:time,refresh_available:false};
  assert.deepEqual(NoticePage.parse(nPage),nPage);
  for(const changes of [{item_id:"private"},{kind:"unknown"},{title:"private"},{notice_version:0}]) invalid(NoticePage,{...nPage,items:[{...notice,...changes}]});
  assert.equal(routeOf({kind:"notice.range",target:{},condition:"N41",input:{scope:"page",snapshot_ref:"NS",page_ref:"P"}}).path,"/notices/read-through");
});


test("uncertain readback validates the original decision object instead of trusting a matching operation reference alone",async()=>{
  let reference;
  let result={...accepted.result,review_id:"Q-old"};
  const {sender,calls}=fixture((call,n)=>{
    if(n===1)return json({...ticket,intent_id:call.body.intent_id,key:"K"},201);
    if(n===2)return raw("",200);
    return json({...ticket,intent_id:reference.intent_id,state:"committed",result,status:200});
  });
  const current=client(sender);
  await assert.rejects(current.send(accept,r=>{reference=r;}),{state:"uncertain"});
  await assert.rejects(current.check(reference),{state:"uncertain"});
  result=accepted.result;
  assert.equal((await current.check(reference)).state,"committed");
  assert.equal(calls.filter(c=>c.method==="POST").length,2);
});

test("an explicitly repeated lost issuance uses the identical envelope and never dispatches the business write",async()=>{
  let identity;
  const {sender,calls}=fixture((call,n)=>{
    if(n===1)throw new Error("lost issuance");
    return json({...ticket,intent_id:call.body.intent_id,key:"secret"},201);
  });
  const current=client(sender);
  await assert.rejects(current.send(accept,r=>{identity=r;}),{state:"uncertain"});
  assert.equal(current.canReissue(identity),true);
  const ref=await current.reissue(identity);
  assert.equal(ref.op_ref,ticket.op_ref);
  assert.equal("key" in ref,false);
  assert.deepEqual(calls[0].body,calls[1].body);
  assert.ok(calls.every(c=>c.path.endsWith("/operations")));
  assert.equal(current.canReissue(identity),false);
  await assert.rejects(current.reissue(identity));
});

test("malformed ticket state, stale review base and bad delivery content are rejected before showing success",async()=>{
  const { Ticket }=await import("@/lib/collaboration/client");
  for(const row of [
    {...ticket,state:"committed",result:accepted.result,status:422},
    {...ticket,state:"committed",result:accepted.result,reason:"stale_revision"},
    {...ticket,state:"open",status:201},
    {...ticket,state:"closed_unused",result:accepted.result},
    {...ticket,state:"rejected",status:200},
    {...ticket,state:"open",admit_until:"2026-12-26T00:00:00Z"},
  ]) invalid(Ticket,row);
  invalid(Review,{...review,decision:{outcome:"accepted",reason:null,criterion_ids:["K1"]}});
  invalid(Review,{...review,status:"accepted",decision:null});
  invalid(Review,{...review,status:"accepted",decision:{outcome:"accepted",criterion_ids:["K1","UNRELATED"],reason:null}});
  invalid(Review,{...review,status:"changes_requested",decision:{outcome:"changes_requested",criterion_ids:["K1"],reason:null}});
});

test("bounded downloads distinguish a session file from an item chunk, reject redirects, invalid lengths and confused paths",async()=>{
  const session="/sessions/S/turns/T/files/F";
  const chunk="/items/I/deliveries/D/files/F/chunks/0";
  const bytes=new Uint8Array(1048577);
  const { sender,calls }=fixture(()=>new Response(bytes,{headers:{"Content-Type":"application/octet-stream","Content-Length":String(bytes.byteLength)}}));
  const api=client(sender);
  assert.equal((await api.binary(session)).length,bytes.byteLength);
  await assert.rejects(api.binary(chunk));
  for(const path of ["/sessions/S/files/F",session+"?url=F",session+"/chunks/0","/sessions/S/turns/T/files/.."])await assert.rejects(api.binary(path));
  assert.equal(calls.length,2);
  for(const [type,length] of [["application/octet-stream",5],["application/octet-stream",30000001],["application/octet-stream+xml",4]]){
    const invalid=client(async()=>new Response(new Uint8Array(4),{headers:{"Content-Type":type,"Content-Length":String(length)}}));
    await assert.rejects(invalid.binary(session));
  }
  const abort=new AbortController();
  abort.abort();
  await assert.rejects(api.binary(session,abort.signal));
  assert.equal(calls.length,2);
});

test("resending a session message must yield a distinct turn in the original session on both fresh and restored receipts",()=>{
  const session_id="11111111-1111-4111-8111-111111111111";
  const turn_id="22222222-2222-4222-8222-222222222222";
  const next="33333333-3333-4333-8333-333333333333";
  const command={kind:"session.resend",condition:null,target:{session_id,turn_id},input:{}};
  for(const replayed of [true,false]){
    const receipt=result=>checkReceipt(replayed ? 200 : 201,{...accepted,kind:command.kind,result,replayed},command,"OP4");
    assert.throws(()=>receipt({session_id,turn_id}));
    assert.throws(()=>receipt({session_id:next,turn_id:next}));
    assert.equal(receipt({session_id,turn_id:next}).result.turn_id,next);
  }
});

test("a damaged 201 after creation resolves only through the exact original operation", async () => {
  const command = { kind: "item.create", target: {}, condition: null, input: { create_id: null, draft } };
  const result = { item_id: "I", revision: "J1", outcome: "created" };
  const receipt = { ...accepted, kind: command.kind, result };
  for (const missing of [
    () => raw('{"schema":1,', 201), () => raw("{}", 201), () => raw("created", 201, "text/plain"),
    () => json({ ...receipt, op_ref: "other" }, 201), () => new Response(null, { status: 204 }),
  ]) {
    let reference;
    const { calls, sender } = fixture((request, n) => {
      const row = { ...ticket, kind: command.kind, create_id: "U", intent_id: n === 1 ? request.body.intent_id : reference.intent_id };
      if (n === 1) return json({ ...row, key: "once" }, 201);
      if (n === 2) return missing();
      return json({ ...row, state: "committed", status: 201, result, create_id: n === 3 ? "other" : "U" });
    });
    const current = client(sender);
    await assert.rejects(current.send(command, r => { reference = r; }), { state: "uncertain" });
    assert.equal(reference.create_id, "U");
    assert.equal(calls.length, 2);
    await assert.rejects(current.check(reference), { state: "uncertain" });
    assert.deepEqual((await current.check(reference)).result, result);
    assert.deepEqual(calls.map(call => call.method || "GET"), ["POST", "POST", "GET", "GET"]);
    assert.ok(calls.slice(2).every(call => call.path.endsWith("/operations/OP4")));
  }
});

test("a conflict without a sealed rejection remains uncertain and backoff needs no exposed header", async () => {
  for (const [status, details, state, wait] of [
    [409, { reason: "stale_revision", ticket_state: "rejected" }, "rejected", 0],
    [409, { reason: "stale_revision" }, "uncertain", 0],
    [409, { reason: "key_conflict", ticket_state: "rejected" }, "uncertain", 0],
    [429, { reason: "quota", retry_after_seconds: 31 }, "uncertain", 31],
    [503, { reason: "busy" }, "uncertain", 0],
  ]) {
    const { calls, sender } = fixture((request, n) => n === 1
      ? json({ ...ticket, intent_id: request.body.intent_id, key: "once" }, 201)
      : json({ error: { code: "example", details } }, status));
    const current = client(sender);
    await assert.rejects(current.send(accept), error => {
      assert.equal(error.state, state);
      assert.equal(error.retryAfter, wait);
      if (state === "uncertain") assert.equal(error.ticket.op_ref, ticket.op_ref);
      return true;
    });
    assert.equal(calls.length, 2);
  }
});
