import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { loadSources } from "./collaboration-harness.mjs";

loadSources();
const coordinate = () => import("@/components/collaboration/next/sharing/coordinates");

test("S10 converts normalized textarea offsets to code points without splitting Unicode 17 graphemes", async () => {
  const { normalizedText, fromSelection, graphemeStarts } = await coordinate();
  assert.equal(normalizedText("甲\r\ne\u0301\r乙"), "甲\né\n乙");
  assert.throws(() => normalizedText("a\ud800z"));
  assert.throws(() => normalizedText("a\udc00z"));
  const segmenter = Intl.Segmenter;
  try {
    Intl.Segmenter = class { constructor() { throw Error("browser segmenter is not the contract"); } };
    for (const cluster of [
      "𠮷", "👍🏿", "🇸🇬", "1️⃣", "👩‍👩‍👦‍👦", "🧑🏽‍💻", "q\u0301", "क्ष", "\u0600م", "\u1100\u1100", "का",
      "क्‍ष", "a\u{1e6e3}", "🏳️‍🌈",
    ]) {
      const text = "A" + cluster + "B";
      const length = Array.from(cluster).length;
      assert.deepEqual(graphemeStarts(text), [0, 1, length + 1, length + 2]);
      assert.deepEqual(fromSelection(text, 1, 1 + cluster.length), { start: 1, end: 1 + length });
      for (let cut = 2; cut <= cluster.length; cut++) {
        assert.throws(() => fromSelection(text, 1, cut));
        assert.throws(() => fromSelection(text, cut, 1 + cluster.length));
      }
    }
    assert.deepEqual(fromSelection("🇸🇬👩‍💻!" , 4, 9), { start: 2, end: 5 });
    for (const pair of [[0,0],[1,0],[-1,1],[1,1.5],[0,3],[0,Number.POSITIVE_INFINITY]]) {
      assert.throws(() => fromSelection("ab", ...pair));
    }
  } finally {
    Intl.Segmenter = segmenter;
  }
});

test("S10 uses Core cluster boundaries for controls, flags, Hangul, Indic and non-emoji joiners", async () => {
  const { graphemeStarts } = await coordinate();
  for (const clusters of [
    ["🇦🇧", "🇨🇩", "🇪"], ["a\u200d", "b"], ["🦦", "🐝"], ["🪴\u200d🌱"],
    ["a", "\r\n", "\u000b", "\n"], ["क्", "a"], ["ㄱ", "ㅎ"], ["\u1100\u1161\u11a8", "\u1100"], [],
  ]) {
    const expected = [0];
    for (const part of clusters) expected.push(expected.at(-1) + Array.from(part).length);
    assert.deepEqual(graphemeStarts(clusters.join("")), expected);
  }
  if (process.env.PARTS_UNICODE_CASES) {
    const rows = (await readFile(process.env.PARTS_UNICODE_CASES, "utf8")).trimEnd().split("\n");
    assert.ok(rows.length >= 1000);
    for (const row of rows) {
      const parts = JSON.parse(row);
      const expected = [0];
      for (const part of parts) expected.push(expected.at(-1) + Array.from(part).length);
      assert.deepEqual(graphemeStarts(parts.join("")), expected);
    }
  }
});

test("S01 redactions use absolute code points, merge touching spans and reject ambiguity or hidden-only results", async () => {
  const { redact } = await coordinate();
  const source = "0甲\né👩‍💻乙Z";
  const segment = { start: 1, end: 8 };
  const r = (start, end) => ({ start, end });
  assert.deepEqual(redact(source, segment, [r(2,3), r(3,4)]), { text: "甲█👩‍💻乙", mask: [r(2,4)] });
  assert.deepEqual(redact(source, segment, [r(4,7)]), { text: "甲\né█乙", mask: [r(4,7)] });
  assert.deepEqual(redact(source, segment, []), { text: "甲\né👩‍💻乙", mask: [] });
  for (const mask of [
    [r(1,8)], [r(1,2),r(3,8)], [r(0,2)], [r(7,9)], [r(1,1)], [r(1,3),r(2,4)],
    [r(3,4),r(2,3)], [r(3,4),r(3,4)], [r(4,5)], [r(6,7)], [r(1,1.5)],
  ]) assert.throws(() => redact(source, segment, mask));
  assert.throws(() => redact(source, r(4,5), []));
  assert.throws(() => redact(source, r(-1,2), []));
  assert.throws(() => redact(source, r(2,Number.MAX_SAFE_INTEGER), []));
  assert.equal(redact("🌿".repeat(4096), r(0,4096), []).text.length, 8192);
  assert.throws(() => redact("🌿".repeat(4096) + "a", r(0,4097), []));
  assert.throws(() => redact("a".repeat(16382) + "bc", r(0,16384), [r(16382,16384)]));
});
