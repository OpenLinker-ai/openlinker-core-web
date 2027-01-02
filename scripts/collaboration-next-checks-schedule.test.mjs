import assert from "node:assert/strict";
import test from "node:test";
import { loadSources } from "./collaboration-harness.mjs";

loadSources();
const schedule = () => import("@/components/collaboration/next/checks/schedule");
const day = "2027-03-01T";
const now = day + "05:50:00Z";
const completion = [day + "06:20:00Z", day + "06:40:00Z"];
const windows = [{ start: day + "06:30:00Z", end: day + "14:00:00Z" }, { start: day + "07:00:00Z", end: day + "15:00:00Z" }];
const plan = { authors: 2, completion, windows, now, hardUntil: day + "08:00:00.000001Z" };

test("G10 signed planning references have their own limit, including ten optional UUIDs", async () => {
  const { coordination } = await schedule();
  assert.equal(coordination("execute", "A".repeat(1068), 0, [], true).planning_ref.length, 1068);
  assert.equal(coordination("execute", "A".repeat(1069), 0, [], true), null);
});

test("G16 V10 strict one-hour margin is checked at microsecond precision even when the limiting fact is a material", async () => {
  const { commonWindow, micros } = await schedule();
  assert.equal(micros(day + "08:00:00.000001Z") - micros(day + "07:59:59.999999Z"), 2);
  assert.deepEqual(commonWindow(plan), {
    opens: micros(day + "07:00:00Z"), closes: micros(plan.hardUntil), latestRequest: micros(day + "07:00:00.000001Z"), feasible: true,
  });
  for (const hardUntil of [day + "08:00:00Z", day + "07:59:59.999999Z"]) {
    assert.equal(commonWindow({ ...plan, hardUntil }).feasible, false);
  }
  assert.equal(commonWindow({ ...plan, now: day + "07:00:00.000001Z" }).feasible, false);
  assert.equal(commonWindow({ ...plan, hardUntil: null }).closes, micros(windows[0].end));
});

test("G16 V10 zero authors still use verified bounds, a late estimate consumes the 24-hour window", async () => {
  const { commonWindow, micros } = await schedule();
  const empty = { ...plan, windows: [], authors: 0, hardUntil: null };
  assert.deepEqual(commonWindow(empty), {
    opens: micros(completion[1]), closes: micros("2027-03-02T06:20:00Z"),
    latestRequest: micros("2027-03-02T05:20:00Z"), feasible: true,
  });
  assert.equal(commonWindow({ ...empty, completion: [completion[0], "2027-03-02T05:20:00Z"] }).feasible, false);
  for (const change of [
    { authors: 1 }, { authors: -1 }, { authors: 0.1 }, { authors: 11, windows: Array(11).fill(windows[0]) },
    { completion: [] }, { completion: [completion[0]] }, { completion: [...completion].reverse() }, { completion: [...completion, now] },
    { hardUntil: "" }, { now: "2027-02-30T11:00:00Z" }, { now: "2027-03-01T00:00:00+01:00" },
    { authors: 1, windows: [{ start: completion[1], end: completion[1] }] }, { authors: 1, windows: [{ ...windows[0], end: "invalid" }] },
  ]) assert.equal(commonWindow({ ...empty, ...change }), null);
});

test("V09 V10 caller must explicitly confirm the exact author count and the purpose-specific planning reference", async () => {
  const { coordination } = await schedule();
  const expected = { source_count: 2, windows, margin_seconds: 3600, acknowledged: true };
  assert.deepEqual(coordination("publish", null, 2, windows, true), { planning_ref: null, ...expected });
  assert.deepEqual(coordination("execute", "plan9", 2, windows, true), { planning_ref: "plan9", ...expected });
  assert.deepEqual(coordination("execute", "plan9", 0, [], true), { planning_ref: "plan9", ...expected, source_count: 0, windows: [] });
  for (const args of [
    ["publish", "plan9", 2, windows, true], ["publish", null, 2, windows, false], ["execute", null, 0, [], true],
    ["execute", "", 0, [], true], ["execute", "plan9", 1, windows, true], ["execute", "plan9", 2, windows, false],
    ["execute", "plan9", 1, [{ ...windows[0], name: "SECRET" }], true],
  ]) assert.equal(coordination(...args), null);
});

test("W14 ambiguous local time needs an explicit matching offset, skipped time is refused", async () => {
  const { utcChoice } = await schedule();
  const zone = "America/New_York";
  assert.equal(utcChoice("2027-03-14T02:15", zone, ""), null);
  assert.equal(utcChoice("2027-11-07T01:30", zone, ""), null);
  assert.equal(utcChoice("2027-11-07T01:30", zone, "2027-11-07T01:30:00-05:00"), "2027-11-07T06:30:00Z");
  assert.equal(utcChoice("2027-11-07T01:30", zone, "2027-11-07T01:30:00-04:00"), "2027-11-07T05:30:00Z");
  assert.equal(utcChoice("2027-11-07T01:30", zone, "2027-11-07T01:30:00+05:00"), null);
  assert.equal(utcChoice("2027-03-01T06:40", "Asia/Singapore", ""), "2027-02-28T22:40:00Z");
});
