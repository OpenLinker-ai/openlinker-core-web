import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";

import { fixture, json, loadSources } from "./collaboration-harness.mjs";

loadSources({
  "next-auth/react": "export const useSession=()=>globalThis.applicantSession;",
  "next/link": 'import React from "react"; export default ({prefetch,children,...props})=>React.createElement("a",props,children);',
});
const dom = new JSDOM("<!doctype html><body></body>", { url:"https://web.example.test/invite", pretendToBeVisual:true });
for (const key of ["window","self","document","location","history","navigator","HTMLElement","Event","sessionStorage","localStorage"]) {
  Object.defineProperty(globalThis, key, { configurable:true, value:dom.window[key] });
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const { act, createElement:h } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AgentInvite, SharedAgents } = await import("@/components/collaboration/sharing");
const api = await import("@/app/api/v1/[...path]/route");
const pending = "/api/v1/collaboration/invitations/pending";
const account = "11111111-1111-4111-8111-111111111111";
const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const row = { id, role:"manager", applicant_id:account, short_code:"000012", expires_at:"2099-01-02T00:00:00Z" };
const current = { data:{ jwt:"local-login", user:{id:account} }, status:"authenticated" };
const anonymous = { data:null, status:"unauthenticated" };
const token = "t".repeat(43);
const click = element => act(async () => element.click());
const focus = () => act(async () => window.dispatchEvent(new Event("focus")));
const request = path => new Request(location.origin+path, {headers:{authorization:"Bearer local-login", cookie:"session=ignored"}});

async function mount(Component, reply, run, {session=current,mode="on",link="",locale="en"}={}) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const saved = globalThis.fetch;
  const { calls,sender } = fixture(call => {
    if (call.path.endsWith("/openlinker.json")) return json({features:{agent_sharing:mode,work_items:"off"}});
    if (call.path.endsWith("/shared-agents")) return json({items:[]});
    return reply(call);
  });
  const render = async next => {
    globalThis.applicantSession = next;
    await act(async () => root.render(h(Component,{locale})));
  };
  history.replaceState(null,"",Component===AgentInvite ? "/invite"+link : "/hub/shared");
  globalThis.fetch = sender;
  try {
    await render(session);
    await run(host,calls,render);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    globalThis.fetch = saved;
    localStorage.clear();
    sessionStorage.clear();
    delete document.hidden;
  }
}

test("the BFF sends private application reads to Core without cookies and forwards the protected response", async t => {
  const saved = globalThis.fetch;
  const clientWindow = Object.getOwnPropertyDescriptor(globalThis,"window");
  delete globalThis.window;
  t.after(() => {
    globalThis.fetch = saved;
    Object.defineProperty(globalThis,"window",clientWindow);
  });
  process.env.CORE_API_URL = "https://core.example.test";
  process.env.CLOUD_API_URL = "https://cloud.example.test";
  const calls = [];
  globalThis.fetch = async (url,options) => {
    calls.push({url,...options});
    if (options.method==="OPTIONS") return new Response(null,{status:204});
    const response = json({items:[row]});
    response.headers.set("referrer-policy","no-referrer");
    return response;
  };
  const res = await api.GET(request(pending));
  assert.equal(res.status,200);
  assert.equal(res.headers.get("cache-control"),"private, no-store");
  assert.equal(res.headers.get("referrer-policy"),"no-referrer");
  assert.ok((await res.json()).items[0].short_code===row.short_code);
  const preflight = await api.OPTIONS(new Request(location.origin+pending,{method:"OPTIONS",headers:{"Access-Control-Request-Method":"GET"}}));
  assert.equal(preflight.status,204);
  assert.equal(await preflight.text(),"");
  assert.equal(calls.length,2);
  for (const call of calls) {
    assert.equal(call.url,process.env.CORE_API_URL+pending);
    assert.equal(call.headers.get("cookie"),null);
    assert.equal(call.cache,"no-store");
    assert.equal(call.redirect,"manual");
    assert.equal(call.headers.get("authorization"),call.method==="GET"?"Bearer local-login":null);
  }
});

test("fresh tabs recover pending applications in both views without invitation data or execution links", async () => {
  const another = {...row,id:"bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",role:"caller",short_code:"067890"};
  for (const Component of [SharedAgents, AgentInvite]) {
    for (const mode of ["on","drain"]) {
      await mount(Component, () => json({items:[row,another]}), async (host,calls) => {
        const reads = calls.filter(c=>c.path===pending);
        assert.equal(reads.length,1);
        assert.equal(reads[0].method,"GET");
        assert.equal(reads[0].body,undefined);
        assert.equal(reads[0].headers.get("authorization"),"Bearer local-login");
        assert.equal(reads[0].credentials,"omit");
        assert.equal(reads[0].cache,"no-store");
        assert.equal(reads[0].referrerPolicy,"no-referrer");
        for (const text of [id,account,row.short_code,another.short_code,"Caller","Manager","Application ID"]) {
          assert.ok(host.textContent.includes(text));
        }
        assert.ok(!host.querySelector('a[href*="playground"], input, textarea'));
        assert.ok([...host.querySelectorAll("a")].every(a=>a.getAttribute("href")==="/hub/shared"));
        assert.equal(localStorage.length+sessionStorage.length,0);
      }, {mode});
    }
  }
});

test("a lost apply response, a consumed invitation and a clean reload recover by read only", async () => {
  for (const outcome of ["lost","consumed","success"]) {
    let resolved = false;
    const reply = call => {
      if (call.path.endsWith("/preview")) {
        if (outcome==="consumed") return json({},404);
        return json({agent_id:"A",name:"Synthetic agent",slug:"synthetic",role:row.role,expires_at:row.expires_at});
      }
      if (call.path.endsWith("/apply")) {
        if (outcome==="lost") throw new Error("response_lost");
        return json({id,agent_id:"A",role:row.role,status:"pending",version:2,short_code:row.short_code,
          created_at:"2026-01-01T00:00:00Z",expires_at:row.expires_at});
      }
      if (call.path===pending) return json({items:resolved?[]:[row]});
      return json({},404);
    };
    await mount(AgentInvite,reply,async (host,calls)=>{
      if (outcome!=="consumed") {
        await click(host.querySelector("input[type=checkbox]"));
        await click(host.querySelector("button.cw-primary"));
      }
      assert.ok(host.textContent.includes(row.short_code));
      assert.ok(!host.innerHTML.includes(token));
      assert.equal(location.hash+location.search,"");
      assert.equal(sessionStorage.length+localStorage.length,0);
      assert.ok(calls.every(c=>!c.path.includes(token)));
      assert.equal(calls.filter(c=>c.path.endsWith("/apply")).length,outcome==="consumed"?0:1);
      resolved = true;
      await focus();
      assert.ok(!host.textContent.includes(row.short_code));
      assert.equal(calls.filter(c=>c.path.endsWith("/preview")).length,1);
    },{link:"#token="+token,locale:"zh"});
  }
});

test("failed or untrusted reads never show codes and can retry safely",async()=>{
  for (const invalid of [
    () => json({},503), () => json({},401), () => json({},404),
    () => json({items:[row,row]}), () => json({items:[{...row,applicant_id:id}]}),
    () => json({items:[{...row,token}]}), () => json({items:[{...row,role:"administrator"}]}),
    () => json({items:[{...row,expires_at:"invalid"}]}), () => json({items:[{...row,short_code:"A00012"}]}),
  ]) {
    let rejected = true;
    await mount(AgentInvite,()=>rejected?invalid():json({items:[row]}),async host=>{
      assert.ok(!host.textContent.includes(row.short_code));
      assert.ok(!host.innerHTML.includes(token));
      assert.ok(host.querySelector('[role="alert"]'));
      rejected = false;
      await click(host.querySelector('button'));
      assert.ok(host.textContent.includes(row.short_code));
    });
  }
});

test("signed out, off and expired views never disclose a code",async()=>{
  for (const options of [{session:anonymous},{mode:"off"},{session:{status:"authenticated",data:{jwt:"local-login"}}}]) {
    await mount(AgentInvite,()=>json({items:[row]}),async(host,calls)=>{
      assert.ok(calls.every(c=>c.path.endsWith("/openlinker.json")));
      assert.ok(!host.textContent.includes(row.short_code));
    },options);
  }
  const expired = {...row,expires_at:"2020-01-01T00:00:00Z"};
  await mount(SharedAgents,()=>json({items:[expired]}),async host=>{
    assert.ok(!host.textContent.includes(row.short_code));
    assert.ok(!host.textContent.includes(account));
  });
});

test("account changes, stale responses and hidden tabs cannot restore a cleared code",async()=>{
  let currentItems = [row];
  let release;
  let delay = false;
  await mount(SharedAgents,call=>{
    if (call.path!==pending) return json({},404);
    if (delay) return new Promise(resolve=>{release=()=>resolve(json({items:[row]}));});
    return json({items:currentItems});
  }, async (host,calls,render)=>{
    const visible = () => host.textContent.includes(row.short_code);
    assert.ok(visible());
    delay = true;
    await focus();
    assert.ok(release);
    delay = false;
    currentItems = [];
    await focus();
    assert.ok(!visible());
    await act(async()=>release());
    assert.ok(!visible());
    currentItems = [row];
    await focus();
    assert.ok(visible());
    Object.defineProperty(document,"hidden",{configurable:true,value:true});
    await act(async()=>document.dispatchEvent(new Event("visibilitychange")));
    assert.ok(!visible());
    delete document.hidden;
    await act(async()=>document.dispatchEvent(new Event("visibilitychange")));
    assert.ok(visible());
    await render({status:"authenticated",data:{jwt:"other-login",user:{id}}});
    assert.ok(!visible());
    await render(anonymous);
    assert.ok(!visible());
    assert.ok(calls.every(c=>c.method==="GET"));
  });
});

test("manual refresh checks both pending and active views and never retains old codes on failure", async()=>{
  let state = "pending";
  await mount(SharedAgents, () => state==="error"?json({},503):json({items:state==="pending"?[row]:[]}), async(host,calls)=>{
    const refresh = () => click([...host.querySelectorAll("button")].find(button=>button.textContent==="Recheck"));
    assert.ok(host.textContent.includes(row.short_code));
    state = "error";
    await refresh();
    assert.ok(!host.textContent.includes(row.short_code));
    assert.ok(host.querySelector('[role="alert"]'));
    state = "closed";
    await refresh();
    assert.ok(!host.textContent.includes(row.short_code));
    assert.ok(!host.querySelector('[role="alert"]'));
    assert.equal(calls.filter(c=>c.path===pending).length,3);
    assert.equal(calls.filter(c=>c.path.endsWith("/shared-agents")).length,3);
  });
});
