import assert from "node:assert/strict";
import test from "node:test";
import { json } from "./collaboration-harness.mjs";
import { h, mounted, waitFor } from "./collaboration-next-dom.mjs";
import { at, capability, deskPage, group, makeAction, prefix } from "./collaboration-next-fixtures.mjs";

test("W01 the actual workspace navigation counts mine, not all groups, unresolved checks or notices", async () => {
  const { CollaborationLinks } = await import("@/components/collaboration/navigation");
  const current = deskPage([group("primary", makeAction("one"), makeAction("two"))], { counts: { actions: 4, groups: 3 } });
  const prior = { as_of: at(-1000), checked_at: at(0), refresh_available: false, next_cursor: null, items: [] };
  for (const fail of [false,true]) {
    await mounted(() => h(CollaborationLinks, { locale: "en" }), c => {
      const path = c.path.split("?")[0];
      if (path.endsWith("openlinker.json")) return json({ features: { work_items: "on", work_notices_v1: true } });
      if (path === prefix + "/capabilities") return json(capability());
      if (path === prefix + "/desk") return json(current);
      if (path === prefix + "/desk/notices") return json({ items: [], complete: !fail, unread: fail ? null : 4, next: null });
      if (path.endsWith("/capabilities")) return json({ schema: 1, account_ref: "owner", deployment: "d", mode: "on",
        features: ["items","notices"], allowed_actions: [], intent_window: "window", window_expires_at: at(120000) });
      if (path.endsWith("/notices")) return json({ ...prior, notice_unread: 3, snapshot_ref: "S", snapshot_version: 3, page_ref: "P" });
      return json({},404);
    }, async ({ host }) => {
      const entry = () => host.querySelector('a[href="/my/workbench"]');
      await waitFor(() => entry()?.textContent.includes("Needs my attention · 2"));
      assert.ok(entry().textContent.includes("Unread · " + (fail ? "Unknown" : 7)), entry().textContent);
      assert.ok(host.querySelector('a[href="/my/collaboration"]'));
    });
  }
});
