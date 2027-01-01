import assert from "node:assert/strict";
import test from "node:test";
import {
  addFiles, button, buttons, change, check, click, digest, expires, file, fileDetail, fileRow, filesPath, future,
  guest, id, material, materialResponse, page, proposalPages, proposalTarget, proposer, scope, second, sendDisplay,
  sessionPages, sessionPath, sessionTarget, statusPath, text, turn, until, withPanel,
} from "./collaboration-next-sharing-fixtures.mjs";

const oneMiB = 1048576;
const textFile = (data, filename = "private-name.txt") => new File([data], filename, { type: "text/plain" });
const hasButton = (host, label) => buttons(host).some(b => text(b) === label && !b.matches(":disabled"));
const uploadId = id(85);
const uploadTarget = { upload_id: uploadId };
const uploadPath = "/proposal-uploads/" + uploadId;
const testBytes = Buffer.concat([Buffer.alloc(oneMiB, "x"), Buffer.from("\r\né")]);
const rawDigest = digest(testBytes);
function progress(received = 0, ready = false) {
  return {
    ...sessionTarget, ...uploadTarget, state: ready ? "ready" : "uploading", revision: "U" + (3 + received + Number(ready)),
    expires_at: future, media_type: "text/plain", size: testBytes.length, digest: rawDigest, file_ref: ready ? file.file_ref : null,
    chunks: [0,1].map(index => ({
      index, revision: "C" + (5 + index), offset: index * oneMiB,
      size: index ? testBytes.length - oneMiB : oneMiB, received: index < received,
    })),
    allowed: ["proposal.cancel", ...(received < 2 ? ["proposal.chunk"] : ready ? ["proposal.create"] : ["proposal.complete"])],
  };
}

test("S08 real bytes, latest C/U, short tail, confirmed order and normalized preview precede the proposal", async () => {
  const normalized = testBytes.toString().replace("\r\n", "\n");
  const responses = {
    ...sessionPages(proposer, guest), [uploadPath]: progress(),
    [sessionPath + "/materials/" + file.file_ref]: materialResponse(material(normalized), normalized),
  };
  const run = cmd => {
    if (cmd.kind === "proposal.reserve") return { ...uploadTarget, expires_at: future };
    if (cmd.kind === "proposal.chunk") {
      responses[uploadPath] = progress(Number(cmd.target.index) + 1);
      return { received: true };
    }
    if (cmd.kind === "proposal.complete") {
      responses[uploadPath] = progress(2, true);
      return { file_ref: file.file_ref };
    }
    if (cmd.kind === "proposal.create") return { proposal_id: fileRow.proposal_id, revision: "Q1" };
    return null;
  };
  await withPanel({ target: sessionTarget, responses, run }, async ({ host, commands, reads, old }) => {
    await change(host, "Proposal text", "Read the normalized file");
    await addFiles(host, "Proposal files", [textFile(testBytes)]);
    assert.equal(commands.length, 0);
    await click(host, "Upload for review");
    await until(() => commands.length >= 4 && host.textContent.includes(normalized));
    assert.deepEqual(commands[0], {
      kind: "proposal.reserve", target: sessionTarget, condition: scope.revision,
      input: { descriptor: {
        media_type: "text/plain", size: testBytes.length, digest: rawDigest,
        audience_ref: scope.audience_ref, purpose: "session_input",
      } },
    });
    for (const index of [0,1]) {
      const { bytes, ...posted } = commands[1 + index];
      const expected = testBytes.subarray(index * oneMiB, (index + 1) * oneMiB);
      assert.deepEqual(Buffer.from(bytes), expected);
      assert.deepEqual(posted, {
        kind: "proposal.chunk", target: { ...uploadTarget, index: String(index) }, condition: "C" + (index + 5),
        input: { descriptor: { offset: index * oneMiB, size: expected.length, digest: digest(expected) } },
      });
    }
    assert.ok(reads.filter(path => path === uploadPath).length >= 3);
    assert.deepEqual(commands[3], { kind: "proposal.complete", target: uploadTarget, condition: "U5", input: { digest: rawDigest } });
    assert.ok(button(host, "Submit proposal").disabled);
    assert.ok(text(host).includes("U-ALEX-8"));
    await check(host, "I checked the files");
    await click(host, "Submit proposal");
    assert.deepEqual(commands[4], {
      kind: "proposal.create", target: sessionTarget, condition: scope.revision,
      input: { text: "Read the normalized file", file_refs: [file.file_ref], audience_ref: scope.audience_ref, purpose: "session_input" },
    });
    assert.equal(old.length, 0);
    assert.ok(!reads.join(" ").includes("private-name"));
  });
});

test("S08 duplicate, empty, wrongly typed, invalid UTF-8, oversized and excessive files never reserve", async () => {
  const first = textFile("abc");
  for (const selected of [
    [textFile("")], [first, first], [new File(["<svg/>"],"x.png",{ type:"image/png" })],
    [new File(["abc"], "x.html", { type:"text/html" })], [textFile(new Uint8Array([0xc3]))],
    [textFile(Buffer.alloc(10 * oneMiB + 1))], [first, textFile("2"), textFile("3"), textFile("4")],
  ]) {
    await withPanel({ target: sessionTarget, responses: sessionPages(proposer, guest) }, async ({ host, commands }) => {
      await addFiles(host, "Proposal files", selected);
      if (hasButton(host, "Upload for review")) await click(host, "Upload for review");
      await until(() => host.querySelector('[role="alert"]'));
      assert.equal(commands.length, 0);
      assert.equal(hasButton(host, "Submit proposal"), false);
    });
  }
});

test("S08 interrupted uploads do not auto-retry or complete, cancellation rechecks the original U", async () => {
  const responses = { ...sessionPages(proposer, guest), [uploadPath]: progress() };
  await withPanel({ target: sessionTarget, responses, run: cmd => cmd.kind === "proposal.reserve"
    ? { ...uploadTarget, expires_at: future } : cmd.kind === "proposal.cancel" ? { closed: true } : null },
  async ({ host, commands, reload }) => {
    await addFiles(host, "Proposal files", [textFile(testBytes)]);
    await click(host, "Upload for review");
    await until(() => commands.length === 2 && host.querySelector('[role="alert"]'));
    responses[uploadPath] = progress(1);
    await reload();
    assert.deepEqual(commands.map(c => c.kind), ["proposal.reserve", "proposal.chunk"]);
    await click(host, "Cancel upload");
    await click(host, "Confirm");
    assert.deepEqual(commands.at(-1), { kind: "proposal.cancel", target: uploadTarget, condition: "U4", input: {} });
  });
});

test("S08 malformed and cross-root progress cannot grant a binary transfer", async () => {
  for (const patch of [
    { session_id: id(97) }, { digest: digest("other") }, { chunks: [] }, { revision: "U0" },
    { chunks: progress().chunks.map(c => ({ ...c, offset: 1 })) }, { expires_at: expires(-10) },
  ]) {
    const responses = { ...sessionPages(proposer, guest), [uploadPath]: { ...progress(), ...patch } };
    await withPanel({ target: sessionTarget, responses, run: () => ({ ...uploadTarget, expires_at: future }) },
      async ({ host, commands }) => {
        await addFiles(host, "Proposal files", [textFile(testBytes)]);
        await click(host, "Upload for review");
        await until(() => host.querySelector('[role="alert"]'));
        assert.deepEqual(commands.map(c => c.kind), ["proposal.reserve"]);
      });
  }
});

test("S09 adoption previews all verified bytes and uses Q plus preview_ref, never a generic message", async () => {
  await withPanel({
    target: proposalTarget, responses: proposalPages(), run: cmd => cmd.kind === "proposal.preview"
      ? sendDisplay(fileDetail.text, fileDetail.files) : { ...sessionTarget, turn_id: id(95) },
  }, async ({ host, commands, old }) => {
    await until(() => hasButton(host, "Preview adoption"));
    assert.ok(text(host).includes("Actual text\n"));
    assert.ok(text(host).indexOf("Actual text") < text(host).indexOf("Second file"));
    await click(host, "Preview adoption");
    assert.deepEqual(commands[0], { kind: "proposal.preview", target: proposalTarget, condition: "Q1", input: {} });
    assert.ok(!hasButton(host, "Preview send"));
    assert.ok(text(host).includes("U-ALEX-8"));
    assert.ok(text(host).includes("Actual text"));
    assert.match(text(host), /this run/i);
    await click(host, "Adopt and run once", true);
    assert.deepEqual(commands.slice(1), [
      { kind: "proposal.adopt", target: proposalTarget, condition: "Q1", input: { preview_ref: "preview-2" } },
    ]);
    assert.equal(old.length, 0);
  });
});

test("X35 a new audience, attachment order, material digest or missing bytes invalidates adoption", async () => {
  for (const patch of [
    { files: [second, file] }, { files: [file] }, { files: [file, file] }, { audience_ref: "changed" },
    { files: [file, { ...second, digest: digest("other") }] }, { purpose: null }, { message: fileDetail.text + " " },
  ]) {
    const preview = sendDisplay(fileDetail.text, fileDetail.files);
    await withPanel({ target: proposalTarget, responses: proposalPages(), run: () => ({ ...preview, display: { ...preview.display, ...patch } }) },
      async ({ host, commands }) => {
        await until(() => hasButton(host, "Preview adoption"));
        await click(host, "Preview adoption");
        assert.equal(hasButton(host, "Adopt and run once"), false);
        assert.equal(commands.length, 1);
      });
  }
  for (const bad of [
    { ...fileDetail, session_id: id(92) }, { ...fileDetail, revision: "Q2" }, { ...fileDetail, member_id: id(98) },
    { ...fileDetail, files: [file, file] }, { ...fileDetail, files: [{ ...file, size: 0 }] },
    { ...fileDetail, expires_at: expires(-100) }, { ...fileDetail, audience_ref: "other" },
  ]) {
    const data = proposalPages();
    data[filesPath + "/" + fileRow.proposal_id] = bad;
    await withPanel({ target: proposalTarget, responses: data }, ({ host, commands }) => {
      assert.equal(hasButton(host, "Preview adoption"), false);
      assert.equal(commands.length, 0);
    });
  }
  const data = proposalPages();
  data[sessionPath + "/materials/" + second.file_ref] = materialResponse(second, "Changed XX!");
  await withPanel({ target: proposalTarget, responses: data }, async ({ host, commands }) => {
    await until(() => host.querySelector('[role="alert"]'));
    assert.equal(hasButton(host, "Preview adoption"), false);
    assert.doesNotMatch(text(host), /Changed XX!/);
    assert.equal(commands.length, 0);
  });
});

test("S09 only the author withdraws, only the owner declines, both use the same Q", async () => {
  for (const [kind, label, other] of [
    ["proposal.withdraw","Withdraw file proposal","Decline file proposal"],
    ["proposal.decline","Decline file proposal","Withdraw file proposal"],
  ]) {
    const data = proposalPages({ ...fileDetail, allowed: [kind] });
    if (kind === "proposal.withdraw") {
      Object.assign(data, sessionPages(proposer, guest));
      data[filesPath] = page({ ...fileRow, allowed: [kind] });
    }
    await withPanel({ target: proposalTarget, responses: data, run: () => ({ closed: true }) }, async ({ host, commands }) => {
      await until(() => hasButton(host, label));
      assert.ok(!text(host).includes(other));
      await click(host, label);
      await click(host, "Confirm");
      assert.deepEqual(commands, [{ kind, target: proposalTarget, condition: "Q1", input: {} }]);
    });
  }
});

test("V13 receipt, authorized upper bound and partial delivery are distinct from the conversation copy", async () => {
  const data = proposalPages();
  const receipt = {
    ...sessionTarget, turn_id: turn.turn_id, run_id: id(97), state: "unknown",
    items: [
      { index: 0, media_type: "text/plain", size: 5, state: "received", confirmed_bytes: 5, authorized_bytes: 5, file_ref: null },
      { index: 1, media_type: "text/plain", size: file.size, state: "unknown", confirmed_bytes: 1, authorized_bytes: 6, file_ref: file.file_ref },
      { index: 2, media_type: "text/plain", size: second.size, state: "withheld", confirmed_bytes: 0, authorized_bytes: 0, file_ref: null },
    ],
  };
  data[statusPath] = receipt;
  await withPanel({ target: { ...sessionTarget, turn_id: turn.turn_id }, responses: data }, async ({ host, reload, commands }) => {
    assert.match(text(host), /Pending verification/);
    assert.match(text(host), /Withheld/);
    assert.match(text(host), /1 byte confirmed/);
    assert.match(text(host), /6 bytes authorized/);
    assert.doesNotMatch(text(host), /model has read|Actual text/i);
    assert.ok(host.querySelector('a[href="/run/' + id(97) + '"]'));
    await click(host, "View session copy");
    await until(() => text(host).includes("Actual text"));
    data[statusPath] = new Error("unavailable");
    await reload();
    assert.doesNotMatch(text(host), /Actual text|1 byte confirmed|6 bytes authorized/);
    assert.equal(commands.length, 0);
  });
});

test("V13 byte counters, monotonic ordinals and role bounds are checked before disclosure", async () => {
  const data = sessionPages(proposer, guest);
  data[statusPath] = {
    ...sessionTarget, turn_id: turn.turn_id, run_id: id(97), state: "received",
    items: [{ index: 1, media_type: "text/plain", size: 1, state: "received", confirmed_bytes: 3, authorized_bytes: 2, file_ref: file.file_ref }],
  };
  await withPanel({ target: { ...sessionTarget, turn_id: turn.turn_id }, responses: data }, ({ host }) => {
    assert.equal(host.querySelector('a[href^="/run/"]'), null);
    assert.ok(!hasButton(host, "View session copy"));
    assert.doesNotMatch(text(host), /3 bytes confirmed/);
  });
});
