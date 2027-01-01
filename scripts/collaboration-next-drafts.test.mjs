import test from "node:test";
import assert from "node:assert/strict";

const { act, choose, h, mounted, waitFor } = await import("./collaboration-next-dom.mjs");
const { json } = await import("./collaboration-harness.mjs");
const { capability, prefix } = await import("./collaboration-next-fixtures.mjs");
const { WorkApp } = await import("@/components/collaboration/app");
const { WorkProvider } = await import("@/components/collaboration/context");
const { DraftForm } = await import("@/components/collaboration/draft");

const manifest = { features: { work_items: "on", work_notices_v1: true, agent_sharing: "on" } };
const caps = {
  schema: 1, account_ref: "self", deployment: "example", mode: "on", features: ["items", "notices"],
  allowed_actions: ["item.create", "review.decide", "offer.apply"], intent_window: "window", window_expires_at: "2099-01-01T00:00:00Z",
};
const page = { items: [], next_cursor: null, as_of: "2027-01-03T01:05:00Z" };

async function visibility(hidden) {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  await act(async () => document.dispatchEvent(new Event("visibilitychange")));
}

const pages = {
  "new item page of the app": () => h(WorkApp, { locale: "en", view: "new" }),
  "same form without the new provider": () => h(WorkProvider, { locale: "en" }, h(DraftForm)),
};

for (const [name, element] of Object.entries(pages)) {
  for (const enabled of [false, true]) {
    test(name + ", new features " + (enabled ? "on" : "not offered"), async () => {
      const reply = call => {
        if (call.path.endsWith("/openlinker.json")) return json(manifest);
        if (call.path.startsWith(prefix + "/capabilities")) return enabled ? json(capability()) : json({}, 404);
        if (call.path.endsWith("/capabilities")) return json(caps);
        return json(page);
      };
      await mounted(element, reply, async ({ host }) => {
        const title = () => host.querySelector('input[name="title"]');
        await waitFor(title);
        await choose(title(), "Half an hour of typing");
        assert.equal(title().value, "Half an hour of typing");
        try {
          await visibility(true);
          await visibility(false);
          await waitFor(() => title() && !title().closest("[hidden]"));
          assert.equal(title().value, "Half an hour of typing", "text typed before switching the browser tab is gone");
        } finally {
          delete document.hidden;
        }
      });
    });
  }
}
