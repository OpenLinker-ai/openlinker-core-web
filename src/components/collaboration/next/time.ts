import { chooseOffset, localTime } from "@/lib/collaboration/model";
import type { DeskAction } from "./desk-schema";

export const hour = 3600000;

export function wallOptions(local: string, zone: string) {
  return chooseOffset(local, zone).map(value => Date.parse(value));
}

export function nextDay(now: number, zone: string) {
  const civil = localTime(new Date(now).toISOString(), zone);
  return new Date(Date.parse(civil + "Z") + 24 * hour).toISOString().slice(0, 19);
}

export function wakeAt(row: DeskAction, now: number, until: number) {
  if (!row.can_snooze || !Number.isFinite(until) || until <= now || until > now + 168 * hour) return null;
  const candidates = [until];
  if (row.due_at) candidates.push(Date.parse(row.due_at));
  if (row.hard_until) candidates.push(Date.parse(row.hard_until) - hour / 2);
  const limit = row.hard_until ?? row.due_at;
  if (limit && row.source === "work" && row.target.action_ref) candidates.push(Date.parse(limit) - 24 * hour);
  const wake = Math.min(...candidates);
  return wake > now ? wake : null;
}

export function zoneName() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}
