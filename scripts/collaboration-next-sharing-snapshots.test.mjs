import assert from "node:assert/strict";
import test from "node:test";
import {
  button, buttons, candidate, change, check, choice, click, control, declaration, escape, expires, future, mine,
  page, pending, received, recipient, selectText, sent, snapshotDisplay, snapshotPages, source, text, withPanel,
} from "./collaboration-next-sharing-fixtures.mjs";

test("S1 no feature performs no reads, unknown or expired content has no fallback", async () => {
  await withPanel({ features: [] }, ({ host, reads, commands }) => {
    assert.equal(reads.length + commands.length, 0);
    assert.equal(host.querySelector("button,input,textarea"), null);
  });
  for (const response of [
    { ...received, snapshot_id: sent.snapshot_id, text: "wrong parent" },
    { ...received, text: "old body", expires_at: expires(-500) },
    { ...received, text: "not an excerpt", source_ref: "hidden" },
    { ...received, text: "unknown actions", allowed: ["snapshot.run"] },
    { ...received, text: "bad revision", Y: "Y0" },
  ]) {
    await withPanel({ target: { snapshot_id: received.snapshot_id }, responses: { "/snapshots/excerpt-1": response } },
      ({ host, commands }) => {
        assert.doesNotMatch(text(host), /wrong parent|old body|not an excerpt|unknown actions|bad revision/);
        assert.equal(commands.length, 0);
        assert.ok(host.querySelector('[role="alert"]'));
      });
  }
});

test("V12 candidate consent is per source, revocation uses the declaration's independent T", async () => {
  const data = snapshotPages();
  data["/snapshot-candidates"] = page(candidate, { ...candidate, source_ref: "other", statement_ref: "v2" });
  await withPanel({ responses: data, run: cmd => cmd.kind === "snapshot.declare"
    ? { declaration_ref: declaration.declaration_ref, revision: 18, expires_at: future } : { closed: true } },
  async ({ host, commands }) => {
    await click(host, "Sources");
    assert.ok(button(host, "Declare source").disabled);
    await check(host, "I wrote this text independently");
    assert.equal(buttons(host).filter(b => text(b) === "Declare source" && !b.disabled).length, 1);
    await click(host, "Declare source", true);
    assert.deepEqual(commands[0], {
      kind: "snapshot.declare", target: { source_ref: source.source_ref }, condition: "T4",
      input: { source_version: 3, statement_ref: "statement-1" },
    });
    await click(host, "Revoke declaration");
    assert.equal(commands.length, 1);
    await click(host, "Confirm");
    assert.deepEqual(commands[1], {
      kind: "snapshot.undeclare", target: { declaration_ref: declaration.declaration_ref }, condition: "T18", input: {},
    });
  });
});

test("V12 neutral issue and manual claim do not disclose text, withdrawal and closure take distinct Y", async () => {
  const code = "x".repeat(43);
  const answers = {
    "snapshot.issue": { invitation_id: "inv-2", invitation_code: code }, "snapshot.apply": { application_ref: mine.application_ref },
    "snapshot.close": { closed: true }, "snapshot.withdraw": { closed: true },
  };
  await withPanel({ responses: snapshotPages(), target: { application_ref: mine.application_ref }, run: cmd => answers[cmd.kind] },
    async ({ host, commands, reads }) => {
      assert.ok(text(host).includes(mine.applicant.account_ref));
      assert.ok(!reads.includes("/snapshot-sources"));
      const start = Date.now();
      await click(host, "Issue invitation");
      assert.equal(control(host, "Invitation code to share").value, code);
      const issued = commands[0];
      assert.equal(issued.kind, "snapshot.issue");
      assert.equal(issued.condition, null);
      assert.deepEqual(issued.target, {});
      assert.deepEqual(Object.keys(issued.input), ["expires_at"]);
      assert.ok(issued.input.expires_at === null || Date.parse(issued.input.expires_at) > start && Date.parse(issued.input.expires_at) <= Date.now() + 86400000);
      await click(host, "Hide code");
      assert.ok(!host.innerHTML.includes(code));
      await change(host, "Invitation code", code);
      assert.equal(commands.length, 1);
      await click(host, "Apply");
      assert.deepEqual(commands[1], { kind: "snapshot.apply", target: {}, condition: null, input: { invitation_code: code } });
      assert.equal(control(host, "Invitation code").value, "");
      await click(host, "Withdraw request");
      await click(host, "Confirm");
      await click(host, "Close invitation");
      await click(host, "Confirm");
      assert.deepEqual(commands.slice(2), [
        { kind: "snapshot.withdraw", target: { application_ref: mine.application_ref }, condition: mine.Y, input: {} },
        { kind: "snapshot.close", target: { invitation_id: pending.invitation_id }, condition: pending.Y, input: {} },
      ]);
      assert.equal(reads.some(path => path.includes(code)), false);
      assert.doesNotMatch(text(host), /甲|👩‍💻/);
    });
});

for (const [locale, sourceLabel, full, recipientLabel, verify, previewLabel, submit, notice, stop, cancel, confirm, empty] of [
  ["en", "Source message", "Use full text", "Recipient", "I verified this account", "Preview excerpt",
    "Share with this recipient", "Excerpt shared.", "Stop access", "Cancel", "Confirm", "No sent excerpts."],
  ["zh", "来源消息", "使用全文", "收件人", "我已通过已有联系方式与对方核对账号标识", "预览摘录",
    "确认发给这位收件人", "摘录已发出。", "停止访问", "取消", "确认", "暂无发出的摘录。"],
]) {
  test("S1 " + locale + " sent list clears the send notice only after confirmed revocation", async () => {
    for (const keep of [false, true]) {
      const remaining = keep ? [{ ...sent, snapshot_id: "earlier-copy" }] : [];
      const path = "/snapshots?direction=sent";
      const responses = { ...snapshotPages(), [path]: page(...remaining) };
      let rejected = true;
      await withPanel({ locale, responses, run: command => {
        if (command.kind === "snapshot.preview") return snapshotDisplay(choice);
        if (command.kind === "snapshot.create") {
          responses[path] = page(sent, ...remaining);
          return { snapshot_id: sent.snapshot_id, revision: 8 };
        }
        assert.equal(command.kind, "snapshot.revoke");
        if (rejected) return null;
        responses[path] = page(...remaining);
        return { closed: true };
      } }, async ({ host, commands, reads }) => {
        const announced = () => [...host.querySelectorAll('[role="status"]')].some(el => text(el) === notice);
        await change(host, sourceLabel, source.source_ref);
        await click(host, full);
        await change(host, recipientLabel, pending.application_ref);
        await check(host, verify);
        await click(host, previewLabel);
        assert.ok(text(host).includes(choice));
        assert.equal(announced(), false);
        await click(host, submit);
        assert.equal(announced(), true);
        assert.ok(text(host).includes(sent.snapshot_id));
        await click(host, stop);
        await click(host, cancel);
        assert.equal(announced(), true);
        assert.deepEqual(commands.map(cmd => cmd.kind), ["snapshot.preview", "snapshot.create"]);
        await click(host, stop);
        await click(host, confirm);
        assert.equal(announced(), true);
        assert.ok(text(host).includes(sent.snapshot_id));
        rejected = false;
        await click(host, confirm);
        assert.deepEqual(commands.slice(2), Array(2).fill({
          kind: "snapshot.revoke", condition: sent.Y, target: { snapshot_id: sent.snapshot_id }, input: {},
        }));
        assert.equal(reads.filter(p => p === path).length, 2);
        assert.equal(text(host).includes(sent.snapshot_id), false);
        assert.equal(text(host).includes(empty), !keep);
        assert.equal(text(host).includes("earlier-copy"), keep);
        assert.equal(text(host).includes(notice), false, "A past send notice survived confirmed revocation");
      });
    }
  });
}

async function preview(host) {
  await change(host, "Source message", source.source_ref);
  assert.equal(control(host, "Source text").value, choice);
  await click(host, "Use full text");
  await selectText(host, "Source text", 2, 3);
  await click(host, "Redact selection");
  await change(host, "Recipient", pending.application_ref);
  assert.ok(button(host, "Preview excerpt").disabled);
  await check(host, "I verified this account");
  await click(host, "Preview excerpt");
}

test("S01/S02 source and applicant yield one masked, short-lived, explicitly confirmed copy", async () => {
  await withPanel({ responses: snapshotPages(), run: cmd => cmd.kind === "snapshot.preview"
    ? snapshotDisplay() : { snapshot_id: sent.snapshot_id, revision: 8 } }, async ({ host, commands }) => {
    await preview(host);
    assert.deepEqual(commands, [{
      kind: "snapshot.preview", condition: null, target: {}, input: {
        source_ref: source.source_ref, source_version: 3, selection: { field: "message", start: 0, end: 7 },
        mask: [{ start: 2, end: 3 }], application_ref: pending.application_ref, expires_at: null,
      },
    }]);
    assert.ok(text(host).includes("甲\n█👩‍💻乙"));
    assert.ok(text(host).includes(recipient.account_ref));
    assert.equal(host.querySelector("textarea,em"), null);
    assert.ok(!host.innerHTML.includes("é"));
    assert.ok(host.querySelectorAll("time").length >= 2);
    assert.equal(document.activeElement.tagName, "H3");
    await escape();
    assert.equal(document.activeElement, button(host, "Preview excerpt"));
    assert.equal(commands.length, 1);
    await click(host, "Preview excerpt");
    await click(host, "Share with this recipient", true);
    assert.deepEqual(commands.slice(2), [{ kind: "snapshot.create", condition: null, target: {}, input: { preview_ref: "preview-1" } }]);
  });
});

test("S02 missing first display, mismatched recipient, altered text or expired preview cannot be used", async () => {
  const correct = snapshotDisplay();
  for (const response of [
    { preview_ref: "preview-1", expires_at: expires() },
    { ...correct, display: { ...correct.display, recipient: { ...recipient, account_ref: "another" } } },
    { ...correct, display: { ...correct.display, text: "private text" } },
    { ...correct, expires_at: expires(-10) }, null,
  ]) {
    await withPanel({ responses: snapshotPages(), run: () => response }, async ({ host, commands }) => {
      await preview(host);
      assert.doesNotMatch(text(host), /Share with this recipient|private text/);
      assert.equal(commands.length, 1);
      assert.ok(host.querySelector('[role="alert"]'));
    });
  }
});

test("V12 reopening after withdrawal or revocation invalidates pending preview without resending", async () => {
  await withPanel({ responses: snapshotPages(), run: () => snapshotDisplay() }, async ({ host, commands, reload, responses }) => {
    await preview(host);
    assert.ok(button(host, "Share with this recipient"));
    responses["/snapshot-invitations"] = page();
    await reload();
    assert.doesNotMatch(text(host), /Share with this recipient/);
    assert.equal(commands.length, 1);
  });
});

test("S03/S04 no markup, no source endpoints or forwarding, no stale body after authority loss", async () => {
  await withPanel({ target: { snapshot_id: received.snapshot_id }, responses: snapshotPages() },
    async ({ host, reads, responses, reload }) => {
      assert.ok(text(host).includes("<img src="));
      assert.equal(host.querySelector("img,a,iframe,textarea,script"), null);
      assert.deepEqual(reads, ["/snapshots/excerpt-1"]);
      responses["/snapshots/excerpt-1"] = new Error("unavailable");
      await reload();
      assert.doesNotMatch(text(host), /tracker|Close my copy|█/);
      assert.ok(host.querySelector('[role="alert"]'));
    });
  for (const [tab, action, kind, row] of [
    ["Received", "Close my copy", "snapshot.dismiss", received], ["Sent", "Stop access", "snapshot.revoke", sent],
  ]) {
    await withPanel({ responses: snapshotPages(), run: () => kind === "snapshot.dismiss" ? { dismissed: true } : { closed: true } },
      async ({ host, commands }) => {
        await click(host, tab);
        await click(host, "Open excerpt");
        await click(host, action);
        await click(host, "Confirm");
        assert.deepEqual(commands, [{ kind, condition: row.Y, target: { snapshot_id: row.snapshot_id }, input: {} }]);
        assert.doesNotMatch(text(host), /tracker|Only this version/);
      });
  }
});

test("finishing mode preserves personal closeout, foreign cursor is opaque, zh and en remain separate", async () => {
  const responses = snapshotPages();
  responses["/snapshots?direction=received"] = { ...page(), next_cursor: "opaque/one =?" };
  responses["/snapshots?direction=received&cursor=opaque%2Fone%20%3D%3F"] = page(received);
  responses["/snapshots?direction=received&cursor=opaque%2Fone+%3D%3F"] = page(received);
  await withPanel({ locale: "zh", responses, features: ["snapshots"],
    denied: ["snapshot.preview","snapshot.create","snapshot.declare","snapshot.issue","snapshot.apply"] },
  async ({ host, reads }) => {
    assert.doesNotMatch(text(host), /签发邀请|预览摘录|声明来源|Start blank session|Source message/);
    const tab = buttons(host).find(b => text(b) === "我收到的");
    if (tab && !tab.getAttribute("aria-current")) await click(host, "我收到的");
    await click(host, "下一页");
    assert.ok(reads.some(path => new URL(path, "https://example.test").searchParams.get("cursor") === "opaque/one =?"));
    await click(host, "查看摘录");
    assert.ok(button(host, "关闭我的副本"));
  });
});
