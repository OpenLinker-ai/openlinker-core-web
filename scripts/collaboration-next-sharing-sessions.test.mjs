import assert from "node:assert/strict";
import test from "node:test";
import {
  button, change, check, click, control, expires, guest, id, original, page, participant, proposal, proposer,
  recipient, scope, sealed, sendDisplay, session, sessionPages, sessionPath, sessionTarget, text, turn, withPanel,
} from "./collaboration-next-sharing-fixtures.mjs";

const sent = { ...sessionTarget, turn_id: id(93) };
const noSend = /Preview send|Preview resend|Preview suggestion|Confirm and run once|Adopt and run|Send message|Attach files/;
const viewing = (responses, run) => ({ target: sessionTarget, responses, run });

test("S05 only real isolation choices produce a blank session, never a legacy create command", async () => {
  const pick = "/api/v1/creator/agents?limit=50&offset=0&sort_by=name";
  const path = "/agents/" + session.agent_id + "/isolation";
  const option = { isolation_ref: "iso-2", policy_version: 7, environment: "native_readonly_v1", proposal_files: true, cost_cents: 125 };
  const legacy = { ...option, environment: "readonly_isolated", isolation_ref: "old" };
  for (const items of [[], [legacy], [{ ...option, environment: "native_readonly_v1 " }],
    [{ ...option, environment: "Native execution · read-only isolation" }], [option], [legacy, option]]) {
    const responses = {
      ...sessionPages(), [pick]: { items: [{ name: "Example Agent", id: session.agent_id }], total: 1 },
      [path]: { agent_ref: session.agent_id, display_name: "Example Agent", items },
    };
    await withPanel({ responses, features: ["fresh_sessions"], run: () => ({ ...sessionTarget, revision: "S1" }) },
      async ({ host, commands, old }) => {
        await click(host, "New blank session");
        await click(host, "Example Agent");
        if (!items.includes(option)) {
          assert.doesNotMatch(text(host), /Start blank session/);
          assert.equal(commands.length, 0);
        } else {
          assert.equal([...host.querySelectorAll("button")].filter(b => text(b) === "Start blank session").length, 1);
          assert.match(text(host), /Native execution · read-only isolation/);
          assert.match(text(host), /approved Agent instructions/);
          assert.doesNotMatch(text(host), /readonly_isolated|native_readonly_v1/);
          await click(host, "Start blank session");
          assert.deepEqual(commands, [{
            kind: "fresh.create", target: {}, condition: null, input: { agent_ref: session.agent_id, isolation_ref: option.isolation_ref },
          }]);
        }
        assert.equal(old.length, 0);
      });
  }
});

test("S2 old and unknown isolation allow membership cleanup without new work", async () => {
  for (const environment of ["readonly_isolated", "native_readonly_v1 ", "unknown", "Native execution · read-only isolation"]) {
    await withPanel(viewing(sessionPages({ ...scope, environment })), ({ host, commands, old }) => {
      assert.doesNotMatch(text(host), noSend);
      assert.doesNotMatch(text(host), /approved Agent instructions|readonly_isolated|native_readonly_v1/);
      assert.match(text(host), /No verified isolated environment/);
      assert.match(text(host), /Remove member/);
      assert.deepEqual([commands, old], [[], []]);
    });
  }
  await withPanel(viewing(sessionPages({ ...proposer, environment: "readonly_isolated" }, guest)), async ({ host, commands }) => {
    assert.doesNotMatch(text(host), /Submit suggestion|Upload for review|Preview send|Send message/);
    await click(host, "Leave session");
    assert.equal(commands.length, 0);
  });
  await withPanel(viewing(sessionPages({ ...scope, state: "gathering", environment: "future", resendable_turns: [],
    allowed: ["fresh.seal","session.invite","session.confirm","session.remove"] },
  { ...sealed, proposals: [], turns: [] })), ({ host }) => {
    assert.doesNotMatch(text(host), /Seal member list|Invite member|Confirm member/);
    assert.match(text(host), /Remove member/);
  });
});

test("S06 no pending application or empty audience can be sealed, a clean list is sealed with its own S", async () => {
  for (const [members, pending_count, ready] of [[[], 0, false], [[participant], 1, false], [[participant], 0, true]]) {
    const data = sessionPages({ ...scope, state: "gathering", members, pending_count, resendable_turns: [],
      allowed: ["fresh.seal","session.invite","session.confirm","session.remove"] },
    { ...sealed, members: pending_count ? session.members : members.length ? sealed.members : [], proposals: [], turns: [] });
    await withPanel(viewing(data, () => ({ revision: "S6" })), async ({ host, commands }) => {
      assert.doesNotMatch(text(host), noSend);
      if (!ready) {
        assert.equal([...host.querySelectorAll("button")].some(b => text(b) === "Seal member list" && !b.disabled), false);
      } else {
        assert.ok(text(host).includes(recipient.account_ref));
        await click(host, "Seal member list");
        assert.equal(commands.length, 0);
        await click(host, "Confirm");
        assert.deepEqual(commands, [{ kind: "fresh.seal", target: sessionTarget, condition: scope.revision, input: { audience_ref: scope.audience_ref } }]);
      }
    });
  }
});

test("S07/X13 sealed owner sends direct, original resend and exact proposal as mutually exclusive previews", async () => {
  for (const [label, message, origin_turn, proposal_ref] of [
    ["Preview send","Check  this\nexactly ",null,null], ["Preview resend",turn.input,turn.turn_id,null],
    ["Preview suggestion",proposal.text,null,proposal.proposal_id],
  ]) {
    await withPanel(viewing(sessionPages(), cmd => cmd.kind === "fresh.preview" ? sendDisplay(message) : sent),
      async ({ host, commands, old }) => {
        assert.doesNotMatch(text(host), /Invite member|Adopt and run|Send message|Attach files/);
        if (label === "Preview send") await change(host, "New message", message);
        await click(host, label);
        const input = { message, origin_turn, proposal_ref };
        assert.deepEqual(commands, [{ kind: "fresh.preview", target: sessionTarget, condition: scope.revision, input }]);
        assert.ok(text(host).includes(message));
        assert.match(text(host), /Native execution · read-only isolation/);
        assert.match(text(host), /approved Agent instructions/);
        assert.doesNotMatch(text(host), /native_readonly_v1/);
        assert.ok(text(host).includes(recipient.account_ref));
        assert.match(text(host), /1\.25/);
        assert.equal(host.querySelector("textarea,em"), null);
        await click(host, "Confirm and run once", true);
        assert.deepEqual(commands.slice(1), [{
          kind: "fresh.send", target: sessionTarget, condition: scope.revision, input: { ...input, preview_ref: "preview-2" },
        }]);
        assert.deepEqual(old, []);
      });
  }
});

test("X13 edited suggestion becomes a separate message without attribution, attachment or origin", async () => {
  await withPanel(viewing(sessionPages(), cmd => sendDisplay(cmd.input.message)), async ({ host, commands }) => {
    await click(host, "Write a separate message");
    assert.equal(control(host, "New message").value, proposal.text);
    await change(host, "New message", proposal.text + "!");
    await click(host, "Preview send");
    assert.deepEqual(commands[0].input, { message: proposal.text + "!", origin_turn: null, proposal_ref: null });
  });
});

test("S06/X11/X35 changed scope, altered first display and unknown origin cannot be confirmed", async () => {
  const ok = sendDisplay(turn.input);
  for (const change of [
    { members: [] }, { audience_ref: "changed" }, { payer: recipient }, { executor: recipient },
    { cost_cents: 0 }, { agent_ref: id(98) }, { message: "other input" }, { environment: "old private environment" },
    { files: [{ file_ref: "not-mine" }] }, { purpose: "session_input" },
  ]) {
    await withPanel(viewing(sessionPages(), () => ({ ...ok, display: { ...ok.display, ...change } })),
      async ({ host, commands }) => {
        await click(host, "Preview resend");
        assert.doesNotMatch(text(host), /Confirm and run once|other input|old private environment/);
        assert.equal(commands.length, 1);
      });
  }
  await withPanel(viewing(sessionPages(), () => ok), async ({ host, commands, responses, reload }) => {
    await click(host, "Preview resend");
    responses[sessionPath + "/scope"] = { ...scope, revision: "S6", members: [], audience_ref: "aud-5", resendable_turns: [] };
    responses[original(sessionPath)] = { ...sealed, revision: "S6", proposals: [], members: [] };
    await reload();
    assert.doesNotMatch(text(host), /Confirm and run once|Preview resend|Invite member|U-ALEX-8/);
    assert.equal(commands.length, 1);
  });
  for (const current of [new Error("not authorized"), { ...scope, session_id: id(99) }, { ...scope, revision: "S9" }]) {
    await withPanel(viewing(sessionPages(current)), ({ host }) => {
      assert.doesNotMatch(text(host), noSend);
      assert.doesNotMatch(text(host), /Inspect  build|Hello/);
    });
  }
});

test("S07/X18 observers can leave but not send, proposers can submit while a prior turn runs", async () => {
  const observer = { ...proposer, role: "observer", members: [{ ...participant, role: "observer" }], allowed: ["session.leave"] };
  await withPanel(viewing(sessionPages(observer, { ...guest, role: "observer" })), async ({ host, commands, old }) => {
    assert.doesNotMatch(text(host), noSend);
    assert.doesNotMatch(text(host), /Submit suggestion|Upload for review|Invite member|Review files/);
    await click(host, "Leave session");
    await click(host, "Confirm leaving");
    assert.deepEqual(old, [{ kind: "session.leave", target: { member_id: guest.member_id }, condition: "G3", input: {} }]);
    assert.equal(commands.length, 0);
    assert.doesNotMatch(text(host), /Hello|Isolated workspace/);
  });
  await withPanel(viewing(sessionPages(proposer, { ...guest, turns: [{ ...turn, status: "running", finished_at: null }] })),
    async ({ host, commands, old }) => {
      assert.doesNotMatch(text(host), noSend);
      await change(host, "Suggestion text", "Next turn only");
      await click(host, "Submit suggestion");
      assert.deepEqual(old, [{
        kind: "session.propose", target: sessionTarget, condition: null, input: { text: "Next turn only", member_id: guest.member_id },
      }]);
      assert.equal(commands.length, 0);
    });
});

test("S2 old page detects protected and unresolved roots before offering old writes", async () => {
  for (const value of [scope, new Error("unknown"), { session_id: session.session_id, protected: false }]) {
    const responses = sessionPages(value);
    await withPanel({
      component: "@/components/collaboration/extensions/automation/sessions", name: "SessionPanel", responses,
    }, async ({ host, commands, old }) => {
      await click(host, session.title);
      if (value.protected === false) {
        assert.ok(button(host, "Send message"));
      } else {
        assert.doesNotMatch(text(host), /Send message|Invite member|Review proposal|Attach files/);
      }
      assert.equal(old.length + commands.length, 0);
    });
  }
});

test("ART previews are authorized plain text and refresh independently, diagnostics are owner-only", async () => {
  const root = sessionPath + "/turns/" + turn.turn_id;
  const preview = original(root + "/files/" + turn.files[0].file_id + "/preview");
  const status = original(root + "/artifact-status");
  const messages = {
    ...sessionPages({ session_id: session.session_id, protected: false }),
    [preview]: { ...turn.files[0], text: "  final\r\n<img src=private>  " },
    [status]: { items: [{ item_ref: id(80), name: "unavailable.txt", state: "conflict", reason: "source_changed",
      private_path: "/api/v1/runs/" + id(50) + "/artifacts" }] },
  };
  await withPanel({
    component: "@/components/collaboration/extensions/automation/sessions", name: "SessionPanel", responses: messages,
  }, async ({ host, reads }) => {
    await click(host, session.title);
    await click(host, "Preview shared text");
    assert.ok(host.textContent.includes(messages[preview].text));
    assert.equal(host.querySelector("img"), null);
    await click(host, "Close preview");
    messages[preview] = { ...messages[preview], file_id: id(79), text: "wrong artifact" };
    await click(host, "Preview shared text");
    assert.doesNotMatch(text(host), /wrong artifact|final/);
    assert.equal(reads.filter(p => p === preview).length, 2);
    await click(host, "Artifact status");
    assert.match(text(host), /unavailable\.txt/);
    assert.equal(host.querySelector('a[href^="/api/v1/"]'), null);
    assert.ok(host.querySelector('a[href="/run/' + id(50) + '"]'));
  });
  await withPanel(viewing(sessionPages({ ...proposer, proposal_files: false }, guest)), ({ host, reads }) => {
    assert.doesNotMatch(text(host), /Artifact status/);
    assert.ok(!reads.includes(status));
  });
});

test("missing first preview, expiry and lost receipt do not cause automatic next writes", async () => {
  for (const reply of [{ preview_ref: "p", expires_at: expires() }, { ...sendDisplay(turn.input), expires_at: expires(-100) }, null]) {
    await withPanel(viewing(sessionPages(), () => reply), async ({ host, commands, reload }) => {
      await click(host, "Preview resend");
      await reload();
      assert.doesNotMatch(text(host), /Confirm and run once/);
      assert.equal(commands.length, 1);
    });
  }
});

test("a pending member must be verified with the original G and cannot join after sealing", async () => {
  await withPanel(viewing(sessionPages({ ...scope, state: "gathering", pending_count: 1,
    allowed: ["session.confirm","session.remove"], resendable_turns: [] }, { ...session, proposals: [], turns: [] })),
  async ({ host, old }) => {
    assert.equal(button(host, "Confirm applicant").disabled, true);
    await check(host, "I verified the account and code");
    await click(host, "Confirm applicant");
    assert.deepEqual(old[0], {
      kind: "session.confirm", target: { ...sessionTarget, member_id: id(52) }, condition: "G2",
      input: { applicant_ref: session.members[1].applicant_ref, check_code: "243726", share_history: true },
    });
    assert.doesNotMatch(text(host), /Send message|Preview send/);
  });
});

test("loss of original session access hides the current post and prevents stale material requests", async () => {
  const data = sessionPages();
  data[original(sessionPath)] = new Error("unavailable");
  data[original(sessionPath + "/turns")] = page(turn);
  await withPanel(viewing(data), ({ host, reads }) => {
    assert.doesNotMatch(text(host), /Hello|Done|Review files|Preview send|U-ALEX-8/);
    assert.ok(reads.every(path => !path.includes("/materials/")));
  });
});

for (const [role, label, action, open] of [
  ["owner", "New message", "Preview send", [scope, sealed]],
  ["proposer", "Suggestion text", "Submit suggestion", [proposer, guest]],
]) test("S07 a " + role + " keeps typing while the session is checked again, only sending waits", async () => {
  await withPanel(viewing(sessionPages(...open)), async ({ host, responses, reload, commands, old }) => {
    const named = name => [...host.querySelectorAll("button")].find(node => node.textContent.trim() === name);
    await change(host, label, "Half a sentence");
    const field = control(host, label);
    field.focus();
    assert.equal(document.activeElement, field);
    assert.equal(named(action).disabled, false);
    const held = Promise.withResolvers();
    responses[sessionPath + "/scope"] = () => held.promise;
    await reload();
    assert.equal(control(host, label), field);
    assert.equal(document.activeElement, field);
    assert.ok(!field.matches(":disabled") && !field.closest("[hidden],[inert]"));
    assert.equal(named(action).disabled, true);
    held.resolve(open[0]);
    await reload();
    assert.equal(control(host, label).value, "Half a sentence");
    assert.equal(named(action).disabled, false);
    assert.equal(commands.length + old.length, 0);
  });
});
