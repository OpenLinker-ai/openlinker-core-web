import { unicode17 } from "./unicode17";

export type Range = { start: number; end: number };
const invalid = /[\ud800-\udfff]/u;
const control = 1, cr = 2, lf = 3, extend = 4, l = 5, lv = 6, lvt = 7, t = 8, v = 9;
const spacing = 10, prepend = 11, regional = 12, zwj = 13, consonant = 16, indicExtend = 32, linker = 48, pictograph = 64;

function properties(code: number) {
  if (code >= 0x20 && code < 0x7f) return 0;
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 ? lvt : lv;
  let lo = 0, hi = unicode17.length / 3;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (code > unicode17[mid * 3 + 1]) lo = mid + 1;
    else if (code < unicode17[mid * 3]) hi = mid;
    else return unicode17[mid * 3 + 2];
  }
  return 0;
}

export function graphemeStarts(value: string) {
  if (invalid.test(value)) throw Error("invalid_unicode");
  const starts = [0];
  let point = 0, previous = 0, indic = 0, flags = 0;
  let emoji = false, joined = false;
  const isControl = (group: number) => group >= control && group <= lf;
  for (const char of value) {
    const bits = properties(char.codePointAt(0)!);
    const group = bits & 15;
    const conjunct = bits & 48;
    const pictorial = Boolean(bits & pictograph);
    const sameCluster = (previous === cr && group === lf)
      || (!isControl(previous) && !isControl(group) && (
        (previous === l && (group === l || group === v || group === lv || group === lvt))
        || ((previous === lv || previous === v) && (group === v || group === t))
        || ((previous === lvt || previous === t) && group === t)
        || group === extend || group === zwj || group === spacing || previous === prepend
        || (indic === linker && conjunct === consonant)
        || (joined && pictorial) || (group === regional && flags % 2 === 1)
      ));
    if (point && !sameCluster) starts.push(point);
    flags = group === regional ? flags + 1 : 0;
    joined = emoji && group === zwj;
    emoji = pictorial || (emoji && group === extend);
    if (conjunct === consonant) indic = consonant;
    else if (conjunct === linker && indic) indic = linker;
    else if (conjunct !== indicExtend) indic = 0;
    previous = group;
    point++;
  }
  if (point) starts.push(point);
  return starts;
}

export function normalizedText(value: string) {
  if (invalid.test(value)) throw Error("invalid_unicode");
  return value.replace(/\r\n?/g, "\n").normalize("NFC");
}

function checkRange(boundaries: Set<number>, { start, end }: Range) {
  if (start >= end || !boundaries.has(start) || !boundaries.has(end)) throw Error("invalid_range");
}

export function fromSelection(text: string, start: number, end: number): Range {
  if (text !== normalizedText(text) || !Number.isInteger(start) || !Number.isInteger(end)
    || start < 0 || end > text.length || start >= end) throw Error("invalid_selection");
  const prefix = text.slice(0, start), selected = text.slice(start, end);
  if (invalid.test(prefix) || invalid.test(selected)) throw Error("invalid_selection");
  const offset = Array.from(prefix).length;
  const span = { start: offset, end: offset + Array.from(selected).length };
  checkRange(new Set(graphemeStarts(text)), span);
  return span;
}

export function segmentParts(text: string, span: Range) {
  checkRange(new Set(graphemeStarts(text)), span);
  const points = Array.from(text);
  return [points.slice(0, span.start), points.slice(span.start, span.end), points.slice(span.end)].map(s => s.join(""));
}

export function redact(source: string, selection: Range, masks: Range[]) {
  const text = normalizedText(source);
  const boundaries = new Set(graphemeStarts(text));
  checkRange(boundaries, selection);
  const points = Array.from(text);
  const mask: Range[] = [];
  for (const span of masks) {
    checkRange(boundaries, span);
    const last = mask.at(-1);
    if (span.start < (last?.end ?? selection.start) || span.end > selection.end) throw Error("invalid_mask");
    if (last?.end === span.start) last.end = span.end;
    else mask.push({ start: span.start, end: span.end });
  }
  let cursor = selection.start;
  const kept: string[] = [];
  for (const span of mask) {
    kept.push(points.slice(cursor, span.start).join(""));
    cursor = span.end;
  }
  kept.push(points.slice(cursor, selection.end).join(""));
  const result = kept.join("█");
  if (!kept.some(chunk => chunk.trim()) || new TextEncoder().encode(result).length > 16384) throw Error("invalid_excerpt");
  return { text: result, mask };
}
