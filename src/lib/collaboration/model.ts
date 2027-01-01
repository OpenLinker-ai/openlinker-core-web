import { Target, type Review, type Round } from "@/lib/collaboration/contract";
import type { Command } from "@/lib/collaboration/client";

export function normalizeText(value: string, limit: number) {
  const normalized = value.replace(/\r\n?/g, "\n").normalize("NFC");
  if (!normalized.trim() || Array.from(normalized).length > limit
    || /[\ud800-\udfff]/u.test(normalized)
    || Array.from(normalized).some(ch => {
      const code = ch.codePointAt(0)!;
      return (code < 32 && code !== 10 && code !== 9) || code === 127;
    })) throw new Error("invalid_text");
  return normalized;
}

export function chooseOffset(local: string, zone: string) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(local)) return [];
  const full = local.length === 16 ? local + ":00" : local;
  const approximate = Date.parse(full + "Z");
  if (!Number.isFinite(approximate)) return [];
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
    function civil(time: number) {
      const fields = Object.fromEntries(formatter.formatToParts(time).map(({ type, value }) => [type, value]));
      return fields.year + "-" + fields.month + "-" + fields.day + "T" + fields.hour + ":" + fields.minute + ":" + fields.second;
    }
    const offsets = new Set<number>();
    for (const hours of [-36, -12, 0, 12, 36]) {
      const at = approximate + hours * 3600000;
      offsets.add((Date.parse(civil(at) + "Z") - at) / 60000);
    }
    return [...offsets].filter(offset => civil(approximate - offset * 60000) === full)
      .sort((a,b) => b - a)
      .map(offset => full + (offset < 0 ? "-" : "+") + String(Math.floor(Math.abs(offset) / 60)).padStart(2,"0")
        + ":" + String(Math.abs(offset) % 60).padStart(2,"0"));
  } catch {
    return [];
  }
}

export function localTime(stamp: string, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(stamp));
  const fields = Object.fromEntries(parts.map(({type,value}) => [type,value]));
  return fields.year + "-" + fields.month + "-" + fields.day + "T" + fields.hour + ":" + fields.minute + ":" + fields.second;
}

export function selectExcerpt(source: string, start: number, end: number) {
  const text = normalizeText(source, 4000);
  const boundaries = new Set([0]);
  let points = 0;
  for (const {segment} of new Intl.Segmenter("en", { granularity: "grapheme" }).segment(text)) {
    points += Array.from(segment).length;
    boundaries.add(points);
  }
  if (!boundaries.has(start) || !boundaries.has(end) || end <= start) throw new Error("invalid_range");
  return { start, end, text: Array.from(text).slice(start, end).join("") };
}

export function nextSnooze(until: number, now: number, limit: string | null) {
  if (!Number.isFinite(until) || until <= now || until > now + 7 * 86400000 || (limit && until > Date.parse(limit))) {
    throw new Error("invalid_snooze");
  }
  return new Date(until).toISOString();
}

export function allowedPolicy(mode: string, policy: string, reviewer: string) {
  return (mode === "request" && policy === "assignable" && ["owner", "pending"].includes(reviewer))
    || (["request", "self"].includes(mode) && policy === "independent" && reviewer === "pending");
}

export function decisionFor(q: Review | Round, outcome: "accepted" | "changes_requested", checked: string[], reason: string): Command {
  const accept = outcome === "accepted";
  const chosen = q.brief.criteria.map(c => c.id).filter(id => checked.includes(id));
  const seat = "round_id" in q ? q.base.seat_term : q.base.reviewer_term;
  if (q.status !== "pending" || !q.my_term || q.my_term !== seat
    || !q.allowed_actions.includes(accept ? "accept" : "request_changes")
    || !chosen.length || chosen.length !== checked.length
    || (accept && (chosen.length !== q.brief.criteria.length || Boolean(reason)))
    || q.findings.some(f => f.result !== "met" && (accept || !chosen.includes(f.criterion_id)))) {
    throw new Error("invalid_decision");
  }
  const decision = { outcome, criterion_ids: chosen, reason: accept ? null : normalizeText(reason,1000) };
  const input = { base: q.base, decision };
  if ("round_id" in q) {
    if (!q.seat_version || q.voted) throw new Error("review_closed");
    return { kind: "round.vote", condition: "V" + q.seat_version, target: { item_id: q.item_id, round_id: q.round_id }, input };
  }
  return { kind: "review.decide", condition: q.revision, target: { item_id: q.item_id, review_id: q.review_id }, input };
}

export const homePath = "/my/collaboration";
export const itemPath = (id: string) => homePath + "/" + encodeURIComponent(id);
export function localTarget(raw: unknown) {
  const target = Target.parse(raw);
  if (target.type === "offer") return homePath + "?offer=" + encodeURIComponent(target.offer_id);
  const path = itemPath(target.item_id);
  switch (target.type) {
    case "item": return path;
    case "blocker": return path + "?blocker=" + encodeURIComponent(target.blocker_id);
    case "review": return path + "?review=" + encodeURIComponent(target.review_id);
    case "round": return path + "?round=" + encodeURIComponent(target.round_id);
    case "delivery": return path + "?delivery=" + encodeURIComponent(target.delivery_id);
  }
}
