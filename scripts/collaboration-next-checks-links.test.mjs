import assert from "node:assert/strict";
import test from "node:test";
import { StrictMode } from "react";
import { expires } from "./collaboration-extensions-fixtures.mjs";
import { scenario, mount, h, act, click, button, findButton, storageText, field, type } from "./collaboration-next-checks-harness.mjs";
import { setup } from "./collaboration-next-checks-fixtures.mjs";

const endpoint = "/api/v1/connection-links";
const path = "/my/workbench/connection-callback";
const fragment = "#link_ref=REF&code=SECRET-raw_123&state=SECRET-opaque_678";
const callback = async () => (await import("@/components/collaboration/next/checks/callback")).default;
const links = async () => (await import("@/components/collaboration/next/checks/connections")).Connections;
const context = result => {
  const s = scenario();
  setup(s.next);
  const posts = [];
  s.client.link = async (path, input) => {
    posts.push([path, input]);
    if (result instanceof Error) throw result;
    return result;
  };
  return { ...s, posts };
};

test("G01 explicit confirmation clears callback fragments before action, even in Strict Mode, and never stores credentials", async () => {
  const { posts, writes } = context({ connection_ref: "C1", version: 4 });
  const Callback = await callback();
  history.replaceState({ retained: "metadata" }, "", path + fragment);
  await mount(() => h(StrictMode, null, h(Callback, { locale: "zh" })), async host => {
    assert.equal(location.pathname, path);
    assert.equal(location.hash + location.search, "");
    assert.deepEqual(posts, []);
    assert.doesNotMatch(host.innerHTML + storageText(), /SECRET/);
    const confirm = button(host, "确认关联本人账号");
    await act(async () => { confirm.click(); confirm.click(); });
    assert.deepEqual(posts, [[endpoint + "/REF/confirm", { code: "SECRET-raw_123", state: "SECRET-opaque_678" }]]);
    assert.match(host.textContent, /关联成功/);
    assert.doesNotMatch(host.innerHTML + storageText(), /SECRET/);
    assert.deepEqual(writes, []);
  });
});

test("G01 rejects duplicate, malformed, mixed, query and changed-session callbacks, with no leaked failure message", async () => {
  for (const suffix of [fragment + "&code=SECRET", fragment + "&other=x", "#link_ref=REF&state=x", "?code=SECRET" + fragment,
    "?" + fragment.slice(1), "#link_ref=..&code=SECRET&state=A", fragment]) {
    const { posts, abort } = context(new Error("SECRET"));
    const Callback = await callback();
    history.replaceState(null, "", path + suffix);
    await mount(() => h(Callback, { locale: "en" }), async (host, render) => {
      if (suffix === fragment) {
        await act(async () => abort.abort());
        globalThis.checksPanel = scenario({ locale: "en" }).panel;
        await render();
      }
      assert.equal(location.search + location.hash, "");
      assert.ok(!findButton(host, /Confirm/));
      assert.doesNotMatch(host.innerHTML + storageText(), /SECRET/);
      assert.deepEqual(posts, []);
    });
  }
});

test("G01 link management uses only registered installations, never signs a work command and requires ordered disconnect", async () => {
  const { panel, posts, writes, client } = context({ link_ref: "L4", authorization_url: "https://auth.example.test/authorize", expires_at: expires });
  const Connections = await links();
  await mount(() => h(Connections, { panel }), async host => {
    await type(field(host, /身份服务/), "AP");
    await click(button(host, "关联本人账号"));
    assert.equal(posts[0][0], endpoint);
    assert.equal(posts[0][1].provider_ref, "AP");
    assert.match(posts[0][1].intent_id, /^[a-f0-9]{8}-[a-f0-9-]{27}$/);
    assert.deepEqual(Object.keys(posts[0][1]).sort(), ["intent_id", "provider_ref"]);
    const link = host.querySelector('a[href="https://auth.example.test/authorize"]');
    assert.match(link?.rel ?? "", /noreferrer/);
    client.link = async (...args) => { posts.push(args); return { disconnected: true }; };
    await click(button(host, "断开连接"));
    assert.equal(posts.length, 1);
    await click(button(host, "确认断开"));
    assert.deepEqual(posts[1], [endpoint + "/C1/disconnect", { version: 3 }]);
    assert.deepEqual(writes, []);
  });
});

test("G01 clears fragments even when the provider starts hidden and forgets them on session loss", async () => {
  for (const event of ["openlinker:session-ended", "pagehide", "offline", "openlinker:logout"]) {
    const { posts } = context({ connection_ref: "C1", version: 4 });
    const Callback = await callback();
    globalThis.checksSuspended = true;
    history.replaceState(null, "", path + fragment);
    await mount(() => h(Callback, { locale: "zh" }), async (host, render) => {
      assert.equal(location.hash.length, 0);
      await act(async () => window.dispatchEvent(new Event(event)));
      globalThis.checksSuspended = false;
      await render();
      assert.ok(!findButton(host, "确认关联本人账号"));
      assert.deepEqual(posts, []);
      assert.doesNotMatch(host.innerHTML + storageText(), /SECRET/);
    });
  }
});

test("G01 finishing permits disconnect only, with no new account link or callback", async () => {
  const { panel, posts } = context({ disconnected: true });
  panel.client.features.tracking.mode = "finishing";
  const Connections = await links();
  const Callback = await callback();
  history.replaceState(null, "", path + fragment);
  await mount(() => h("div", null, h(Connections, { panel }), h(Callback, { locale: "zh" })), async host => {
    assert.equal(location.hash.length, 0);
    assert.ok(!findButton(host, /关联本人账号/));
    await click(button(host, "断开连接"));
    await click(button(host, "确认断开"));
    assert.deepEqual(posts, [[endpoint + "/C1/disconnect", { version: 3 }]]);
  });
});

test("G01 malformed links, expired grants and rejected requests cannot become navigable destinations", async () => {
  for (const result of ["javascript:foo", "http://insecure.example.test/", "https://a:b@example.test/", "https://example.test/#fragment", new Error("SECRET")]) {
    const { panel } = context(result instanceof Error ? result : { link_ref: "L4", authorization_url: result, expires_at: expires });
    const Connections = await links();
    await mount(() => h(Connections, { panel }), async host => {
      await type(field(host, /身份服务/), "AP");
      await click(button(host, "关联本人账号"));
      assert.ok(!host.querySelector("a[href^=http],a[href^=javascript]"));
      assert.doesNotMatch(host.innerHTML + storageText(), /SECRET/);
    });
  }
});
