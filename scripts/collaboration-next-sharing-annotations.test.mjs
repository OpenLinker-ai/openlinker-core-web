import assert from "node:assert/strict";
import test from "node:test";
import {
  annotationPages, author, basePath, button, change, click, comment, comparisonPath, comparisonTarget,
  control, lead, mapping, original, page, selectText, sourceVersion, targetVersion, text, withPanel,
} from "./collaboration-next-sharing-fixtures.mjs";

const compare = (responses, run) => ({ target: comparisonTarget, responses, features: ["annotations"], run });
const target = { item_id: "I", delivery_id: "D3", anchor_id: mapping.anchor_id };

test("S3 authorized detail links encode explicit earlier and later deliveries and do not post", async () => {
  const options = {
    component: "@/components/collaboration/next/sharing/entry", name: "AnnotationEntry",
    props: { itemId: "I", deliveryId: "D3", sourceDeliveryId: "D1" },
  };
  await withPanel({ ...options, features: [] }, ({ host }) => assert.equal(host.querySelector("a"), null));
  await withPanel(options, ({ host, commands }) => {
    const link = new URL(host.querySelector("a").href);
    assert.equal(link.pathname, "/my/workbench");
    assert.deepEqual(Object.fromEntries(link.searchParams), { panel: "sharing", ...comparisonTarget });
    assert.equal(commands.length, 0);
  });
});

test("S10 immutable anchor uses exact normalized evidence, original comment C and author identity", async () => {
  await withPanel({ ...compare(annotationPages(), () => ({ anchor_id: mapping.anchor_id })), target: { item_id: "I", delivery_id: "D1" } },
    async ({ host, commands, old }) => {
      assert.ok(text(host).includes(comment.text));
      assert.ok(text(host).includes("Comment author"));
      assert.equal(control(host, "Source evidence").value, "甲\né👩‍💻乙");
      await selectText(host, "Source evidence", 3, 5);
      await click(host, "Use selection");
      assert.ok(host.querySelector('[role="alert"]'));
      assert.ok(button(host, "Anchor comment").disabled);
      await selectText(host, "Source evidence", 3, 8);
      await click(host, "Use selection");
      await click(host, "Anchor comment");
      assert.deepEqual(commands, [{
        kind: "annotation.anchor", condition: "C5",
        target: { item_id: "I", delivery_id: "D1", comment_id: comment.comment_id },
        input: { selection: mapping.source_selection, acting_ref: author.acting_ref },
      }]);
      assert.equal(old.length, 0);
    });
});

test("V14 1 to 3 direct mapping needs explicit role and current independent revision, never resolves the comment", async () => {
  await withPanel(compare(annotationPages(), () => ({ mapping_revision: 1 })),
    async ({ host, commands, old, reads }) => {
      assert.ok(reads.includes(comparisonPath));
      assert.match(text(host), /Needs review/);
      assert.equal(control(host, "Acting as").value, "");
      await selectText(host, "Target evidence", 6, 8);
      await click(host, "Use selection");
      assert.ok(button(host, "Save location").disabled);
      await change(host, "Acting as", lead.acting_ref);
      await click(host, "Save location", true);
      assert.deepEqual(commands, [{
        kind: "annotation.place", target, condition: mapping.C,
        input: { disposition: "placed", acting_ref: lead.acting_ref, mapping_revision: 0,
          selection: { field: "evidence", criterion_id: "K1", start: 6, end: 7 } },
      }]);
      assert.equal(old.length, 0);
      assert.ok(!reads.some(path => path.includes("D2")));
    });
});

test("S11/S12 deletion and tombstone both carry null, repeated edits preserve positive mapping_revision", async () => {
  for (const [label, disposition] of [["Mark as removed","removed"], ["Clear location","unresolved"]]) {
    const responses = annotationPages();
    responses[comparisonPath] = page({ ...mapping, mapping_revision: 9, acting: { anchor: [], place: [lead] },
      selection: { field: "evidence", criterion_id: "K1", start: 0, end: 5 }, disposition: "placed" });
    await withPanel(compare(responses, () => ({ mapping_revision: 10 })), async ({ host, commands }) => {
      assert.ok([...host.querySelectorAll("mark")].some(node => text(node) === "Three"));
      await click(host, label);
      await click(host, "Confirm");
      assert.deepEqual(commands, [{
        kind: "annotation.place", target, condition: mapping.C,
        input: { selection: null, disposition, acting_ref: lead.acting_ref, mapping_revision: 9 },
      }]);
    });
  }
});

test("S11/V14 changed C or acting roles reset the pending selection, conflict rereads and never auto-saves", async () => {
  const responses = annotationPages();
  await withPanel(compare(responses, () => {
    responses[comparisonPath] = page({ ...mapping, C: "C6", mapping_revision: 4, acting: { anchor: [], place: [] } });
    responses[original(basePath + "/D1/comments")] = page({ ...comment, version: 6 });
    return null;
  }), async ({ host, commands, reads }) => {
    await change(host, "Acting as", author.acting_ref);
    await selectText(host, "Target evidence", 0, 5);
    await click(host, "Use selection");
    await click(host, "Save location");
    assert.equal(commands.length, 1);
    assert.ok(reads.filter(path => path === comparisonPath).length >= 2);
    assert.doesNotMatch(text(host), /Save location|Mark as removed|Clear location/);
    assert.match(text(host), /Needs review/);
  });
});

test("S13 one-sided loss, unrelated criteria, changed source revision and stale identities erase comparison", async () => {
  for (const patch of [
    { criterion_id: "K2" }, { source_revision: 2 }, { target_revision: 1 }, { C: "C7" },
    { source_delivery_id: "D2" }, { delivery_id: "D4" }, { mapping_revision: -1 },
    { source_selection: { ...mapping.source_selection, end: 4 } },
    { disposition: "moved", selection: null }, { disposition: "removed", selection: mapping.source_selection },
    { acting: { anchor: [], place: [lead, lead] } },
  ]) {
    const responses = annotationPages();
    responses[comparisonPath] = page({ ...mapping, ...patch });
    await withPanel(compare(responses), ({ host, commands }) => {
      assert.doesNotMatch(text(host), /Check this exact phrase|Three 🌾 lines|Save location|Needs review/);
      assert.equal(commands.length, 0);
    });
  }
  await withPanel(compare(annotationPages()), async ({ host, responses, reload }) => {
    assert.ok(text(host).includes(comment.text));
    responses[original(basePath + "/D1")] = new Error("body_removed");
    responses[original(basePath + "/D3?compare_to=D1")] = new Error("body_removed");
    await reload();
    assert.doesNotMatch(text(host), /Check this exact phrase|Three 🌾 lines|Needs review|👩‍💻/);
    assert.equal(host.querySelector("mark,textarea"), null);
    assert.ok(host.querySelector('[role="alert"]'));
  });
});

test("S11 ambiguous repeats stay unresolved and read-only, older sources do not inherit manual decisions", async () => {
  const responses = annotationPages();
  const repeated = { ...targetVersion, findings: [{ ...targetVersion.findings[0], evidence: "👩‍💻\n\n👩‍💻" }, targetVersion.findings[1]] };
  responses[original(basePath + "/D3")] = repeated;
  responses[original(basePath + "/D3?compare_to=D1")] = { ...repeated, compare_to: sourceVersion };
  responses[comparisonPath] = page({ ...mapping, acting: { anchor: [], place: [] } });
  await withPanel(compare(responses), ({ host, commands }) => {
    assert.match(text(host), /Needs review/);
    assert.doesNotMatch(text(host), /Save location|Mark as removed|Clear location|Resolved/);
    assert.equal(commands.length, 0);
  });
});
