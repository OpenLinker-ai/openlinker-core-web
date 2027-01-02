import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { act, button, click, session, waitFor } from "./collaboration-next-dom.mjs";
import { detailsOf, links, listOf, locationFor } from "./collaboration-next-workbench-fixtures.mjs";

assert.equal(process.env.OL_COLLABORATION_WEB_DISPOSABLE, "yes");
const { core, account, jwt, item, ref, site } = JSON.parse(readFileSync(0, "utf8"));
assert.match(core, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.equal(site, "https://desk.example.test");
process.env.NEXTAUTH_URL = site;
process.env.CORE_API_URL = core;
process.env.NEXT_PUBLIC_API_URL = core;
process.env.CLOUD_API_URL = core;
const api = await import("@/app/api/v1/[...path]/route");
const { createRoot } = await import("react-dom/client");
const direct = globalThis.fetch;
globalThis.nextSession = session(account);
globalThis.nextSession.data.jwt = jwt;
const host = document.createElement("div");
document.body.append(host);
const root = createRoot(host);
const committed = [];
const status = [];
let exchanges = 0, requests = 0, phase = "start";
globalThis.fetch = async (path, options) => {
  const url = new URL(path, site);
  if (url.origin === core) {
    requests++;
    return direct(url, { ...options, redirect: "error" });
  }
  assert.equal(url.origin, site);
  assert.ok(url.pathname.startsWith("/api/v1/collaboration/"));
  const headers = new Headers(options.headers);
  headers.set("host", url.host);
  headers.set("sec-fetch-site", "same-origin");
  if (options.method && options.method !== "GET") headers.set("origin", site);
  const req = new Request(url, { ...options, headers });
  const res = await api[req.method](req);
  exchanges++;
  status.push(res.status);
  if (req.method === "POST" && res.ok) {
    const data = await res.clone().json();
    if (data.state === "committed") committed.push(data.kind);
  }
  return res;
};
const render = async search => act(async () => root.render(await locationFor(search)()));
const present = title => [...host.querySelectorAll("button")].some(b => b.textContent === title);
try {
  phase = "list";
  await render({});
  await waitFor(() => listOf(host)?.querySelector("article button"));
  assert.match(host.textContent, /1 action · 1 group/);
  await click(button(listOf(host), /Prepare delivery/));
  phase = "detail";
  await waitFor(() => present("Snooze action"));
  assert.ok(links(detailsOf(host)).includes("/my/collaboration/" + item));
  assert.ok(listOf(host).querySelector("article button").getAttribute("data-action-ref") === ref);
  await click(button(detailsOf(host), "Snooze action"));
  await click(button(detailsOf(host), "In two hours"));
  phase = "write";
  await click(button(detailsOf(host), "Confirm snooze"));
  await waitFor(() => present("Resume action"));
  assert.match(detailsOf(host).textContent, /Requested until/);
  assert.match(detailsOf(host).textContent, /Resumes/);
  await waitFor(() => requests === exchanges);
  phase = "later";
  await render({ lane: "later" });
  await waitFor(() => listOf(host)?.querySelector("article button"));
  await click(button(listOf(host), /Prepare delivery/));
  await waitFor(() => present("Resume action"));
  phase = "resume";
  await click(button(detailsOf(host), "Resume action"));
  await waitFor(() => present("Snooze action"));
  await waitFor(() => requests === exchanges);
  assert.deepEqual(committed, ["desk.snooze", "desk.resume"]);
  phase = "history";
  await render({ panel: "operations" });
  await waitFor(() => host.textContent.includes("Recorded") && host.textContent.includes("Resume action"));
  phase = "handover";
  await render({ panel: "handover" });
  await waitFor(() => links(host).includes("/my/collaboration/" + item));
  assert.equal(requests, exchanges);
  assert.ok(exchanges >= 10);
  assert.ok(status.every(code => code >= 200 && code < 300));
  process.stdout.write("ok " + exchanges + " proxied " + committed.length + " committed\n");
} catch {
  process.stdout.write("failed " + phase + " responses " + status.join(",") + "\n");
  process.exitCode = 1;
} finally {
  await act(async () => root.unmount());
  globalThis.fetch = direct;
  window.close();
}
