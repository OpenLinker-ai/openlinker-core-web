import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { accepted, fixture, json, loadSources, preview, review, ticket } from "./collaboration-harness.mjs";
import { child, item, work, page, parts, expires } from "./collaboration-extensions-fixtures.mjs";

loadSources({
  "next-auth/react": 'export const useSession=()=>({data:{jwt:"test-session",user:{id:"self"}},status:"authenticated"});',
  "next/link": 'import {createElement} from "react"; export default ({prefetch,children,...props})=>createElement("a",props,children);',
  "next/navigation": "export const useRouter=()=>({push:href=>globalThis.destination=href});",
});
const dom = new JSDOM("<!doctype html><body></body>", {
  url: "https://example.test/my/collaboration", pretendToBeVisual: true,
});
for (const key of ["window","self","document","location","navigator","HTMLElement","Event","sessionStorage","FormData"]) {
  Object.defineProperty(globalThis, key, { configurable: true, value: dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement: h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { WorkApp } = await import("@/components/collaboration/app");
const { collaborationMessages: copy } = await import("@/messages/collaboration");

const identity = { schema: 1, deployment: "site", account_ref: "self", login_version: 1,
  intent_window: "window", window_expires_at: expires };
const detail = { view: "item", itemId: item.item_id };
const owner = { ...item, roles: ["O"], terms: item.terms.map(t => ({ ...t, mine: t.slot === "O" })),
  allowed_actions: ["offer.issue", "offer.verify", "offer.revoke", "staffing", "remove"] };
const handover = "Received by the original lead only";
const click = node => act(async () => node.click());
const button = (host, label) => [...host.querySelectorAll("button")].find(el => el.textContent.trim() === label);
const change = (node,value) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node),"value").set.call(node,value);
  node.dispatchEvent(new Event("input",{bubbles:true}));
  node.dispatchEvent(new Event("change",{bubbles:true}));
});

async function visit(props, reply, check, mode = "on", extensions = {}) {
  const { calls, sender } = fixture(call => {
    if (call.path.endsWith("/openlinker.json")) return json({ features: { work_items: mode, work_extensions_v1: extensions } });
    if (call.path.endsWith("/capabilities")) return json({ ...identity, mode, features: ["items",...Object.keys(extensions)],
      allowed_actions: mode === "on" ? ["offer.issue","offer.accept","offer.decline","blocker.open"] : ["blocker.resolve"] });
    if (call.path.endsWith("/deliveries") || call.path.endsWith("/blockers")) return json(page());
    if (call.path.endsWith("/preferences/I")) return json({type:"archive", value:false, preference_version:0});
    return reply(call);
  });
  globalThis.fetch = sender;
  globalThis.destination = null;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(h(WorkApp, { locale:"en", ...props })));
    await check(host,calls);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    sessionStorage.clear();
  }
}

for (const state of ["review","accepted","canceled"]) {
  test("the original lead retains a read-only handover in " + state, async () => {
    await visit(detail, call => {
      if (call.path.endsWith("/items/I")) return json({...item,state,review_id:state === "review" ? "Q2" : null,allowed_actions:["leave"]});
      if (call.path.endsWith("/reviews/Q2")) return json({...review,my_term:work.lead_term,allowed_actions:["withdraw"]});
      if (call.path.endsWith("/work")) return json({...work,handover,may_prepare:false,allowed_actions:["leave"]});
      return json({},404);
    }, (host,calls) => {
      assert.ok(host.textContent.includes(handover));
      assert.equal(host.querySelectorAll('[name="question"],[name="summary"]').length,0);
      assert.ok(calls.every(c => c.method === "GET"));
    });
  });
}

test("a new term, changed brief, stale revision, or reviewer cannot inherit a handover", async () => {
  for (const change of [{lead_term:"former"},{brief_ref:"former"},{revision:"J6"},null]) {
    await visit(detail, call => {
      if (call.path.endsWith("/work")) return json({...work,handover,...change});
      if (call.path.endsWith("/items/I")) return json(change ? item : {...item, roles:["R1"],
        terms:item.terms.map(t => ({...t,mine:t.slot === "R1"}))});
      return json({},404);
    }, (host,calls) => {
      assert.equal(host.textContent.includes(handover),false);
      assert.equal(calls.some(c => c.path.endsWith("/work")), Boolean(change));
    });
  }
});

test("drain and unconfirmed child purposes stop new questions while an ordinary lead can ask", async () => {
  for (const [mode,child,enabled] of [["on",null,true],["drain",null,false],["on",{confirmed:false,state:"detached"},false]]) {
    await visit(detail, call => {
      if (call.path.endsWith("/items/I")) return json({...item,child,allowed_actions:["work","blocker.open"]});
      if (call.path.endsWith("/work")) return json({...work,child,allowed_actions:mode === "on" ? ["record_blocker"] : ["leave"]});
      return json({},404);
    }, host => {
      assert.equal(Boolean(host.querySelector('[name="question"]')),enabled,mode + " " + child?.state);
      assert.ok(host.querySelector('[name="summary"]'));
    }, mode);
  }
});

test("a same-revision child purpose change retires the preview, preserves private inputs and requires fresh confirmation", async () => {
  let itemChild = child;
  let workChild = child;
  const expected = {...preview,expires_at:expires,confirmation:{...preview.confirmation,brief_ref:item.brief_ref}};
  await visit(detail, call => {
    if (call.path.endsWith("/items/I")) return json({...item,child:itemChild});
    if (call.path.endsWith("/work")) return json({...work,child:workChild});
    if (call.path.endsWith("/parts")) return json({...parts,items:[],child:workChild});
    if (call.path.endsWith("/operations")) return json({...ticket,kind:call.body.kind,key:"K",intent_id:call.body.intent_id},201);
    if (call.path.endsWith("/previews")) return json({...accepted,kind:"delivery.preview",result:expected},201);
    return json({},404);
  }, async (host,calls) => {
    const submit = () => host.querySelector('[data-action="submit-delivery"]');
    const recheck = () => click(button(host,copy.en.refresh));
    const prepare = () => button(host,copy.en.preview);
    await change(host.querySelector('[name="summary"]'),preview.disclosure.summary);
    for (const [index,finding] of preview.disclosure.findings.entries()) {
      for (const [field,value] of [["finding",finding.result],["evidence",finding.evidence],["evidence_ref",finding.evidence_ref]]) {
        if (value) await change(host.querySelectorAll('[name="'+field+'"]')[index],value);
      }
    }
    await click(prepare());
    assert.ok(submit());
    await recheck();
    assert.ok(submit());
    itemChild = {...child,state:"detached",confirmed:false,link_ref:"L2"};
    await recheck();
    assert.ok(!submit());
    assert.equal(prepare().disabled,true);
    assert.equal(host.querySelector('[name="summary"]').value,preview.disclosure.summary);
    workChild = {...itemChild,state:"standalone"};
    itemChild = {...workChild,confirmed:true,link_ref:"L3"};
    await recheck();
    assert.equal(prepare().disabled,true);
    workChild = {...workChild,confirmed:true};
    await recheck();
    assert.equal(prepare().disabled,true);
    workChild = itemChild;
    await recheck();
    assert.ok(!submit());
    assert.equal(prepare().disabled,false);
    await click(prepare());
    assert.ok(submit());
    assert.equal(calls.filter(c => c.path.endsWith("/previews")).length,2);
    assert.ok(!calls.some(c => c.path.endsWith("/deliveries") && c.method === "POST"));
  },"on",{parts:"on"});
});

const committed = (key,kind,result,target) => ({...ticket, op_ref:key, intent_id:"window." + key,
  kind,state:"committed",status:200,result,target});
const offerTicket = (kind,stage) => committed(stage,kind,{offer_id:"O1",stage,version:3},{offer_id:"O1"});
const verified = {...offerTicket("offer.verify","verified"),item_code:owner.item_code};
const revoked = {...offerTicket("offer.revoke","revoked"),item_code:owner.item_code};
const vote = committed("vote","round.vote",{round_id:"ROUND",vote_id:"V",outcome:"recorded"},{item_id:"I",round_id:"ROUND"});

test("owner verification and revocation receipts open the exact managed item on demand", async () => {
  await visit({view:"operations"}, call => {
    if (call.path.endsWith("/operations?recent=1")) return json(page(verified,revoked));
    if (call.path.endsWith("/items?view=mine&item_code=W101")) return json(page(owner));
    return json({},404);
  }, async (host,calls) => {
    const entries = host.querySelectorAll("article");
    assert.equal(entries.length,2);
    assert.equal(calls.some(c => c.path.includes("/items?")),false);
    for (const entry of entries) {
      globalThis.destination = null;
      assert.equal(entry.querySelector("a")?.getAttribute("href"),undefined);
      await click(button(entry,copy.en.open));
      assert.equal(globalThis.destination,"/my/collaboration/I");
    }
    assert.equal(calls.some(c => c.path.includes("/offers/")),false);
  });
});

test("an owner receipt cannot navigate to an absent, changed, ambiguous or unavailable item", async () => {
  const proof = {item_code:owner.item_code,state:"accepted",body_removed:true,proof_ref:"proof",archived:false};
  for (const result of [page(),page(item),page(proof),page({...owner,item_code:"another"}),page({...owner,frozen:true}),page(owner,owner),null]) {
    await visit({view:"operations"}, call => call.path.includes("/operations?") ? json(page(verified))
      : result ? json(result) : json({},404), async host => {
      const entry = host.querySelector("article");
      assert.ok(button(entry,copy.en.open));
      await click(button(entry,copy.en.open));
      assert.equal(globalThis.destination,null);
      assert.equal(entry.querySelector("a")?.getAttribute("href"),undefined);
      assert.ok(entry.querySelector('[role="alert"]'));
    });
  }
});

test("applicant receipts and recorded or decisive votes preserve the exact invitation or historical round", async () => {
  const final = {...vote,op_ref:"final",result:{...vote.result,outcome:"accepted",result_id:"D"}};
  const wrong = {...vote,op_ref:"wrong",target:{...vote.target,round_id:"OTHER"}};
  const anonymous = {...verified,op_ref:"anonymous",item_code:undefined};
  const rows = [offerTicket("offer.apply","applied"),offerTicket("offer.decline","declined"),vote,final,wrong,anonymous];
  await visit({view:"operations"}, () => json(page(...rows)), host => {
    const entries = [...host.querySelectorAll("article")];
    assert.deepEqual(entries.map(el => el.querySelector("a")?.getAttribute("href")),[
      "/my/collaboration?offer=O1", "/my/collaboration?offer=O1",
      "/my/collaboration/I?round=ROUND", "/my/collaboration/I?round=ROUND", undefined, undefined,
    ]);
    assert.ok(entries.slice(-2).every(el => !button(el,copy.en.open)));
  });
});

test("only retained published cancellations and matching receipt targets can open an item", async () => {
  const canceled = {...committed("cancel","item.cancel",{outcome:"canceled",item_code:owner.item_code},{item_id:"I"}),item_code:owner.item_code};
  const rows = [canceled,{...canceled,op_ref:"old",item_code:undefined},
    committed("draft","item.cancel",{outcome:"canceled"},undefined),
    {...verified,op_ref:"wrong-offer",target:{offer_id:"O2"}},
    {...vote,op_ref:"unavailable",target:undefined},
    committed("wrong-item","item.edit",{item_id:"I",revision:"J9",changed:true},{item_id:"II"})];
  await visit({view:"operations"}, () => json(page(...rows)), host => {
    const entries = [...host.querySelectorAll("article")];
    assert.deepEqual(entries.map(el => el.querySelector("a")?.getAttribute("href")),[
      "/my/collaboration/I",undefined,undefined,undefined,undefined,undefined,
    ]);
    assert.ok(entries.every(el => !button(el,copy.en.open)));
  });
});

test("the independent control ledger never links to ordinary item or invitation details", async () => {
  const receipt = committed("exit","access.end",{outcome:"ended"},{term_ref:"T"});
  await visit({view:"access"}, call => call.path.endsWith("/access/terms") ? json({...page(),...identity})
    : json(page(receipt)), async host => {
    await click(button(host,copy.en.operations));
    assert.ok(host.querySelector("article"));
    assert.equal(host.querySelectorAll("article a").length,0);
  });
});

const replacement = {offer_id:"O1",version:3,slot:"L",stage:"verified",expires_at:expires,allowed_actions:["offer.revoke"]};
test("an occupied lead seat waits for every reviewer before handover and active offers can still be revoked", async () => {
  for (const occupied of [true,false]) {
    const terms = owner.terms.filter(t => t.slot === "O" || (occupied && t.slot === "L"));
    await visit(detail, call => {
      if (call.path.endsWith("/items/I")) return json({...owner,terms,state:occupied ? "working" : "open"});
      if (call.path.endsWith("/staffing")) return json({item_id:"I",revision:item.revision,owner_term:"T-A",terms,
        slots:["L","R1"],offers:occupied ? [replacement] : []});
      return json({},404);
    }, host => {
      assert.equal(Boolean(button(host,copy.en.replace)),false);
      assert.equal(Boolean(button(host,copy.en.revoke)),occupied);
      assert.equal(Boolean(host.querySelector("textarea")),!occupied);
      if (occupied) assert.match(host.textContent,/all review seats/i);
      else {
        assert.equal(host.querySelector("select").value,"vacancy");
        assert.equal(host.querySelectorAll('option[value="initial"]').length,0);
      }
    });
  }
});

test("a vacant seat can be filled with no active reviewer and the first appointment is still selectable", async () => {
  const terms = owner.terms.filter(t => t.slot === "O");
  await visit(detail, call => {
    if (call.path.endsWith("/items/I")) return json({...owner,terms,state:"open",next_version:1});
    if (call.path.endsWith("/staffing")) return json({item_id:"I",revision:item.revision,owner_term:"T-A",terms,slots:["L","R1"],offers:[]});
    if (call.path.endsWith("/operations")) return json({...ticket,kind:"offer.issue",intent_id:call.body.intent_id,key:"once"},201);
    return json({},404);
  }, async (host,calls) => {
    const select = host.querySelector("select");
    assert.ok(select.querySelector('option[value="initial"]'));
    await click(button(host,copy.en.issue));
    const issue = calls.find(c => c.path.endsWith("/offers"));
    assert.equal(issue.body.slot,"L");
    assert.equal(issue.body.reason_code,"vacancy");
    assert.equal(issue.body.incumbent,null);
  });
});

test("a self-published seat or a previous handover rules out initial appointment even before the first delivery", async () => {
  const terms = owner.terms.filter(t => t.slot !== "L");
  for (const mode of ["self","request"]) {
    const offers = mode === "self" ? [] : [{...replacement,stage:"accepted",handover}];
    await visit(detail, call => {
      if (call.path.endsWith("/items/I")) return json({...owner,terms,state:"open",mode,next_version:1});
      if (call.path.endsWith("/staffing")) return json({item_id:"I",revision:item.revision,owner_term:"T-A",terms,slots:["L","R1"],offers});
      return json({},404);
    },host => {
      assert.equal(host.querySelector("select").value,"vacancy");
      assert.equal(host.querySelectorAll('option[value="initial"]').length,0);
    });
  }
});

test("a linked child missing its reviewer offers only owner seat recovery and explains a paused handover", async () => {
  const terms = owner.terms.filter(t => !t.slot.startsWith("R"));
  await visit(detail, call => {
    if (call.path.endsWith("/items/I")) return json({...owner,terms,child:{state:"linked",confirmed:true},allowed_actions:["seat.take","staffing"]});
    if (call.path.endsWith("/staffing")) return json({item_id:"I",revision:item.revision,owner_term:"T-A",terms,slots:["L","R1"],offers:[]});
    return json({},404);
  },host => {
    assert.match(host.textContent,/all review seats/i);
    assert.ok(button(host,copy.en.take));
    assert.equal(host.querySelectorAll("textarea,select").length,0);
  });
});

test("a detached child cannot invite a lead or answer until its purpose is confirmed", async () => {
  const child = {state:"detached",confirmed:false};
  const question = {blocker_id:"B",owner_term:"T-A",lead_term:"T-B",version:1,state:"open",mode:"ask_owner",
    kind:"material",text:"pending",answer:null,allowed_actions:["answer"]};
  await visit({...detail,selected:{type:"blocker",id:"B"}},call => {
    if (call.path.endsWith("/items/I")) return json({...owner,child});
    if (call.path.endsWith("/staffing")) return json({item_id:"I",revision:item.revision,owner_term:"T-A",terms:owner.terms,slots:["L","R1"],
      offers:[{...replacement,stage:"applied",check_code:"ABC123",applicant_ref:"applicant"}]});
    if (call.path.endsWith("/blockers/B")) return json(question);
    return json({},404);
  },host => {
    assert.ok(host.textContent.includes(question.text));
    assert.equal(host.querySelectorAll("textarea").length,0);
    assert.ok(!button(host,copy.en.switch));
    assert.ok(!button(host,copy.en.verify));
    assert.ok(button(host,copy.en.revoke));
  });
});

test("reviewers see seat availability while only the assignee sees delivery preparation requirements", async () => {
  for (const [slot,ready] of [["R1",true],["L",true],["L",false]]) {
    const effects = {slot,replacing:false,has_lead_after:true,reviewers_ready_after:ready,
      can_submit_after:slot === "L" && ready,prior_read_after:false,closes_mine:[]};
    await visit({view:"offer",offerId:"O1"}, call => call.path.endsWith("/offers/O1")
      ? json({...replacement,slot,allowed_actions:["decline","accept_offer"],effects,
        effects_ref:"E",brief:item.brief,brief_ref:item.brief_ref,policy:item.policy}) : json({},404), host => {
      assert.ok(button(host,copy.en.accept));
      assert.ok(host.textContent.includes(copy.en.reviewReady));
      assert.equal(host.textContent.includes(copy.en.canSubmit),slot === "L");
      assert.equal(/preview/i.test(host.textContent),slot === "L");
      assert.ok(!/all review seats/i.test(host.textContent));
    });
  }
});

test("a verified replacement sees the reason to wait and can decline while a review seat is missing", async () => {
  const effects = {slot:"L",replacing:true,has_lead_after:true,reviewers_ready_after:false,
    can_submit_after:false,prior_read_after:false,closes_mine:[]};
  await visit({view:"offer",offerId:"O1"}, () => json({...replacement,allowed_actions:["decline"],effects,
    effects_ref:"E",brief:item.brief,brief_ref:item.brief_ref,policy:item.policy}), host => {
    assert.match(host.textContent,/all review seats/i);
    assert.ok(button(host,copy.en.decline));
    assert.ok(!button(host,copy.en.accept));
  });
});
