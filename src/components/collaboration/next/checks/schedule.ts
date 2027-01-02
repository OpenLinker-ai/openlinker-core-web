import { z } from "zod";
import { Natural } from "@/lib/collaboration/contract";
import { chooseOffset } from "@/lib/collaboration/model";

const hour = 3_600_000_000;
export const Utc = z.iso.datetime().regex(/T\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/);

export function micros(value: string) {
  if (!Utc.safeParse(value).success) return Number.NaN;
  const [seconds, fraction = ""] = value.slice(0, -1).split(".");
  const stamp = Date.parse(seconds + "Z") * 1000 + Number(fraction.padEnd(6, "0"));
  return Number.isSafeInteger(stamp) ? stamp : Number.NaN;
}

const Window = z.strictObject({ start: Utc, end: Utc }).refine(w => micros(w.start) < micros(w.end));
export type AuthorWindow = z.infer<typeof Window>;
const Windows = z.array(Window).max(10);
const Count = Natural.max(10);
export const PlanRef = z.string().regex(/^[a-zA-Z0-9_-][a-zA-Z0-9_.:-]{0,1067}$/);

export function coordination(purpose: "publish" | "execute", planningRef: string | null, authors: number,
  windows: AuthorWindow[], acknowledged: boolean) {
  if (!acknowledged || !Count.safeParse(authors).success || !Windows.safeParse(windows).success || windows.length !== authors
    || (purpose === "publish" ? planningRef !== null : !PlanRef.safeParse(planningRef).success)) return null;
  return { planning_ref: planningRef, source_count: authors, windows, margin_seconds: 3600, acknowledged: true };
}

export function commonWindow({ completion, now, hardUntil, windows, authors }: {
  completion: string[]; now: string; hardUntil: string | null; windows: AuthorWindow[]; authors: number;
}) {
  if (!Count.safeParse(authors).success || !Windows.safeParse(windows).success || windows.length !== authors
    || completion.length !== 2) return null;
  const [earliest, latest] = completion.map(micros);
  const opens = Math.max(latest, micros(now), ...windows.map(w => micros(w.start)));
  const closes = Math.min(earliest + 24 * hour, hardUntil === null ? Infinity : micros(hardUntil), ...windows.map(w => micros(w.end)));
  if (earliest > latest || !Number.isSafeInteger(opens) || !Number.isSafeInteger(closes)) return null;
  const latestRequest = closes - hour;
  return { opens, closes, latestRequest, feasible: opens < latestRequest };
}

export function utcChoice(local: string, zone: string, offset: string) {
  const options = chooseOffset(local, zone);
  const selected = options.length === 1 ? options[0] : options.find(candidate => candidate === offset);
  return selected ? new Date(selected).toISOString().replace(".000Z", "Z") : null;
}
