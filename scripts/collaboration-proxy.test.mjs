import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import test from "node:test";
import { loadSources, json } from "./collaboration-harness.mjs";

globalThis.AsyncLocalStorage=AsyncLocalStorage;
loadSources({
  "@/lib/auth":"export const auth = async () => globalThis.signedOut ? null : ({jwt:'local-login'});",
  "next/server":'export { NextResponse } from "next/server.js";',
});
const api = await import("@/app/api/v1/[...path]/route");
const { MAX_PROXY_BODY_BYTES } = await import("@/lib/proxy-body-limit");
const root = "https://frontend.example.test";
const core = "https://core.example.test";
const prefix="/api/v1/collaboration";
const id="11111111-1111-4111-8111-111111111111";
const file=prefix+"/sessions/"+id+"/turns/"+id+"/files/"+id;
function proxy(t,reply){
  const calls=[];
  const original=globalThis.fetch;
  process.env.CORE_API_URL=core;
  process.env.CLOUD_API_URL="https://cloud.example.test";
  globalThis.fetch=async(url,options)=>{
    calls.push({url,...options});
    return reply();
  };
  t.after(()=>{globalThis.fetch=original;});
  return calls;
}
const request=(path,method="GET")=>new Request(root+path,{method,headers:{
  Cookie:"session=private",Authorization:"Bearer credential","If-Match":'"J9"',"X-Collaboration-Schema":"1",
  "Idempotency-Key":"key",
},body:method==="GET"?undefined:JSON.stringify({subject:"private"})});
const binary=(bytes,length,type="application/octet-stream",status=200)=>new Response(bytes,{
  status,headers:{"Content-Type":type,...(length===null?{}:{"Content-Length":String(length)}),
    "Content-Security-Policy":"default-src 'none'; sandbox","Content-Disposition":"attachment","X-Content-Type-Options":"nosniff"},
});

test("ordinary and independent access writes keep all Core conditions and never forward browser cookies",async t=>{
  const calls=proxy(t,()=>json({result:"ok"}));
  for(const path of [prefix+"/items/"+id+"/publish",prefix+"/access/operations","/api/v1/creator/agents/"+id+"/collaborators/invitations"]){
    const posted=request(path,"POST");
    assert.equal((await api.POST(posted)).status,200);
    const call=calls.at(-1);
    assert.equal(call.url,core+path);
    assert.equal(call.method,"POST");
    assert.equal(call.headers.get("cookie"),null);
    for(const name of ["Authorization","If-Match","Idempotency-Key","X-Collaboration-Schema"])assert.equal(call.headers.get(name),posted.headers.get(name));
    assert.equal(call.redirect,"manual");
    assert.equal(call.cache,"no-store");
  }
});

test("authenticated session downloads over 8 MiB preserve the stream, exact size, sandbox and abort signal",async t=>{
  const bytes=new Uint8Array(MAX_PROXY_BODY_BYTES+1);
  bytes[bytes.length-1]=45;
  const calls=proxy(t,()=>binary(bytes,bytes.length));
  const actual=request(file);
  const response=await api.GET(actual);
  assert.equal(calls[0].url,core+file);
  assert.equal(response.status,200);
  assert.equal(calls[0].signal,actual.signal);
  assert.equal(response.headers.get("content-length"),String(bytes.length));
  assert.equal(response.headers.get("content-security-policy"),"default-src 'none'; sandbox");
  assert.equal(response.headers.get("x-content-type-options"),"nosniff");
  assert.equal(response.headers.get("content-disposition"),"attachment");
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  const received=new Uint8Array(await response.arrayBuffer());
  assert.equal(received.length,bytes.length);
  assert.equal(received.at(-1),45);
  for(const path of [file+"/extra",file.replace("sessions","items"),file.replace(id,"x")]){
    assert.equal((await api.GET(request(path))).status,502);
  }
});

test("session downloads reject malformed, partial and oversized responses with or without an asserted length",async t=>{
  let upstream;
  proxy(t,()=>upstream);
  for(const [size,type,status] of [["0foo"],[30000001],[null,"text/html"],[null,"application/octet-stream",206]]){
    upstream=binary(Uint8Array.of(1),size,type,status);
    assert.equal((await api.GET(request(file))).status,502);
  }
  for(const [bytes,declared] of [[1,2],[2,1],[30000001,null]]){
    upstream=binary(new Uint8Array(bytes),declared);
    const response=await api.GET(request(file));
    assert.equal(response.status,200);
    await assert.rejects(response.arrayBuffer());
  }
  upstream=binary(Uint8Array.of(1,2),null);
  assert.equal((await (await api.GET(request(file))).arrayBuffer()).byteLength,2);
  upstream=json({},404);
  assert.equal((await api.GET(request(file))).status,404);
});

test("the attachment upload route accepts files above 8 MiB without relaxing upload limits for other requests",async t=>{
  const calls=proxy(t,()=>json({id:"stored"},201));
  const post=(path,method,size)=>api[method](new Request(root+path,{method,body:new Uint8Array(size),headers:{
    "content-type":"application/octet-stream","authorization":"Bearer credential"}}));
  const path="/api/v1/attachments?filename=file.bin";
  const size=MAX_PROXY_BODY_BYTES+1;
  assert.equal((await post(path,"POST",size)).status,201);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,core+path);
  assert.equal(calls[0].body.byteLength,size);
  for(const [target,method,length] of [[path,"POST",31*1024*1024+1],[path,"PUT",size],["/api/v1/attachments/one","POST",size],[prefix+"/operations","POST",size]]){
    const response=await post(target,method,length);
    assert.equal(response.status,413);
    assert.equal((await response.json()).error.details.limit_bytes,length===size?MAX_PROXY_BODY_BYTES:31*1024*1024);
  }
  assert.equal(calls.length,1);
});

test("the actual Next matcher bypasses its 10 MB body clone for the attachment upload route alone",async()=>{
  const {config}=await import("@/proxy");
  const {default:testServer}=await import("next/experimental/testing/server.js");
  const matches=testServer.unstable_doesProxyMatch??testServer.unstable_doesMiddlewareMatch;
  for(const [url,want] of [["/api/v1/attachments?filename=proof.txt",false],["/api/v1/attachments",false],
    ["/api/v1/attachments/token",true],["/api/v1/attachments-extra",true],["/api/v1/collaboration/operations",true],
    ["/my/collaboration",true],["/my/agent-requests",true],["/invite",true],["/collaboration/join",true]]){
    assert.equal(matches({config,nextConfig:{},url}),want,url);
  }
});

test("every collaboration entry including the two public invitation landing pages suppresses indexing, caching and referrers",async()=>{
  const {proxy}=await import("@/proxy");
  const {NextRequest}=await import("next/server.js");
  for(const path of ["/invite","/collaboration/join","/my/agent-requests","/my/collaboration","/my/collaboration/I?review=Q",
    "/my/collaboration-access","/hub/shared","/hub/agents/abc/collaborators"]){
    const response=await proxy(new NextRequest(root+path));
    assert.equal(response.headers.get("x-robots-tag"),"noindex, nofollow",path);
    assert.equal(response.headers.get("referrer-policy"),"no-referrer",path);
    assert.equal(response.headers.get("cache-control"),"private, no-store",path);
  }
  const ordinary=await proxy(new NextRequest(root+"/agents"));
  assert.equal(ordinary.headers.get("referrer-policy"),null);
});

test("private API responses keep the collaboration policy before Next resolves the upstream",async()=>{
  const {proxy}=await import("@/proxy");
  const {NextRequest}=await import("next/server.js");
  for(const path of [prefix,prefix+"/access/operations",prefix+"/items/I/files/F",file,
    "/api/v1/interactions/Q","/api/v1/runs/R/interactions","/api/v1/agent-runtime/runs/R/interactions/Q",
    "/api/v1/creator/agents/A/collaborators","/api/v1/creator/agents/A/interaction-policy",
    "/api/v1/attachments/F","/api/auth/session","/api/auth/callback/credentials","/login?callbackUrl=/my/collaboration",
    "/register","/forgot-password","/auth/callback","/my/collaboration-access/","/hub/agents/A/collaborators/"]){
    const response=await proxy(new NextRequest(root+path));
    assert.equal(response.headers.get("referrer-policy"),"no-referrer",path);
    assert.equal(response.headers.get("cache-control"),"private, no-store",path);
    assert.equal(response.headers.get("x-robots-tag"),"noindex, nofollow",path);
  }
  for(const path of [prefix+"-public","/api/v1/creator/agents/A/runs","/api/v1/runs/R/interactions-public",
    "/api/v1/attachments","/api/v1/auth/login","/my/collaboration-open","/invite-public","/registry"]){
    const response=await proxy(new NextRequest(root+path));
    assert.equal(response.headers.get("referrer-policy"),null,path);
  }
});

test("signed-out requests return to private section roots without copying item or Agent identifiers into login",async t=>{
  globalThis.signedOut=true;
  t.after(()=>{delete globalThis.signedOut;});
  const {proxy}=await import("@/proxy");
  const {NextRequest}=await import("next/server.js");
  for(const [path,expected] of [
    ["/my/collaboration/"+id+"?review=private","/my/collaboration"],
    ["/my/collaboration?offer=private","/my/collaboration"],
    ["/my/agent-requests?request=private","/my/agent-requests"],
    ["/my/collaboration-access?term=private","/my/collaboration-access"],
    ["/hub/agents/"+id+"/collaborators/?tab=private","/hub/agents"],
    ["/hub/shared?invite=private","/hub/shared"],
    ["/hub/agents/demo/settings?tab=limits","/hub/agents/demo/settings?tab=limits"],
  ]) {
    const response=await proxy(new NextRequest(root+path));
    const to=new URL(response.headers.get("location"));
    assert.ok(to.pathname==="/login"||to.pathname==="/login/");
    assert.equal(to.searchParams.get("callbackUrl"),expected);
    assert.equal(to.hash,"");
  }
});
