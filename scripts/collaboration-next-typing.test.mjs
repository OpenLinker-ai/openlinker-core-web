import test from "node:test";
import assert from "node:assert/strict";

const { act, choose, h, mounted, waitFor } = await import("./collaboration-next-dom.mjs");
const { examplePage, json, review } = await import("./collaboration-harness.mjs");
const { capability, prefix } = await import("./collaboration-next-fixtures.mjs");
const { expires, item, terms, work } = await import("./collaboration-extensions-fixtures.mjs");
const { WorkApp } = await import("@/components/collaboration/app");

const original = "/api/v1/collaboration";
const plain = revision => ({ item_id: "I", J: revision, item_revision: revision, required: false, protected: false,
  draft_id: null, review: null, attestations: [], items: [] });
const caps = { schema: 1, account_ref: "self", deployment: "test", mode: "on", features: ["items"],
  allowed_actions: ["delivery.preview", "delivery.submit", "review.decide"], intent_window: "here", window_expires_at: expires };

const roles = {
  reviewer: {
    props: { locale: "en", view: "item", itemId: "I", selected: { type: "review", id: "Q2" } },
    revision: "J16",
    item: { ...item, revision: "J16", state: "review", review_id: "Q2", roles: ["R1"],
      terms: terms.map(term => ({ ...term, mine: term.term_id === "T-C" })) },
    async open(host) {
      const change = () => host.querySelector('input[type="radio"][value="changes_requested"]');
      try { await waitFor(change); } finally {}
      await act(async () => change().click());
    },
  },
  lead: {
    props: { locale: "en", view: "item", itemId: "I" },
    revision: "J7",
    item,
    async open() {},
  },
};

for (const [role, view] of Object.entries(roles)) {
  for (const [offered, slow] of [[false, "old reads"], [true, "old reads"], [true, "new check"]]) {
    test(role + " keeps the text field during the regular re-read, new features " + (offered ? "offered" : "not offered") + ", slow " + slow, async () => {
      let gate = null;
      const due = [];
      const real = globalThis.setTimeout;
      globalThis.setTimeout = (fn, ms, ...rest) => ms >= 30000 && ms <= 33000 ? (due.push(fn), 0) : real(fn, ms, ...rest);
      const wait = (kind, value) => gate && slow === kind ? gate.then(() => json(value)) : json(value);
      const reply = call => {
        if (call.path.endsWith("/openlinker.json")) return json({ features: { work_items: "on" } });
        if (call.path.startsWith(prefix + "/capabilities")) return offered ? json(capability()) : json({}, 404);
        if (call.path === original + "/capabilities") return json(caps);
        if (call.path === original + "/items/I") return wait("old reads", view.item);
        if (call.path === original + "/items/I/work") return wait("old reads", { ...work, revision: view.revision });
        if (call.path === original + "/items/I/reviews/Q2") return wait("old reads", review);
        if (call.path === prefix + "/items/I/checks") return wait("new check", plain(view.revision));
        return json(examplePage);
      };
      try {
        await mounted(() => h(WorkApp, view.props), reply, async ({ host }) => {
          await view.open(host);
          const field = () => [...host.querySelectorAll("textarea")].find(node => node.name !== "question" && !node.closest("[hidden]"));
          await waitFor(field);
          const typed = field();
          await choose(typed, "Forty minutes of careful wording");
          await act(async () => typed.focus());
          assert.equal(document.activeElement, typed);
          let release;
          gate = new Promise(resolve => { release = resolve; });
          const ticks = due.splice(0);
          assert.ok(ticks.length >= 1, "the page schedules its regular re-read");
          await act(async () => { for (const tick of ticks) tick(); });
          await act(async () => new Promise(resolve => real(resolve, 40)));
          const during = { connected: typed.isConnected, hidden: Boolean(typed.closest("[hidden]")), inert: Boolean(typed.closest("[inert]")),
            focused: document.activeElement === typed };
          await act(async () => release());
          await act(async () => new Promise(resolve => real(resolve, 40)));
          const after = { connected: typed.isConnected, focused: document.activeElement === typed, text: field()?.value };
          assert.deepEqual(during, { connected: true, hidden: false, inert: false, focused: true });
          assert.equal(after.focused, true);
        });
      } finally {
        globalThis.setTimeout = real;
      }
    });
  }
}
