import type { Capabilities, DeliveryDraft, Item, Work } from "@/lib/collaboration/contract";
import { currentLogin, loginInfo } from "./next/devices/identity";

const lifetime = 10 * 60 * 1000;

type TextInput = Pick<DeliveryDraft, "summary" | "findings">;
type Stored = { item: string; target: string; input: TextInput; until: number; elapsed: number };

export function deliveryLogin(jwt?: string) {
  const login = loginInfo(jwt);
  return login && JSON.stringify([login.login_ref, login.login_generation, login.login_site, login.login_end]);
}

function itemScope(item: Item) {
  return JSON.stringify([
    item.item_id, item.revision, item.brief_ref, item.next_version,
    item.terms.map(term => [term.slot, term.term_id, term.term_version, term.mine]),
  ]);
}

export function deliveryTarget(item: Item, work: Work) {
  const change = work.last_change;
  return JSON.stringify([
    itemScope(item), work.lead_term, work.brief_ref, work.next_version, work.criteria.map(row => row.id),
    change && [change.delivery_id, change.version, change.review_id, change.round_id],
  ]);
}

function recoverable(item: Item, work: Work) {
  return !item.child && !work.child && item.next_version && item.next_version === work.next_version
    && item.revision === work.revision && item.item_id === work.item_id && item.brief_ref === work.brief_ref &&
    item.terms.some(term => term.mine && term.slot === "L" && term.term_id === work.lead_term) && work.may_prepare;
}

export function createDeliveryMemory() {
  let owner: string | undefined;
  let end = 0;
  let edited = false;
  let saved: Stored | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function expire() {
    clearTimeout(timer);
    saved = undefined;
  }

  function clear() {
    expire();
    edited = false;
  }

  function revoke() {
    clear();
    owner = undefined;
    end = 0;
  }

  function authorize(jwt: string, account: string | undefined, caps: Capabilities) {
    const login = currentLogin(jwt);
    const next = account && login && caps.login_version !== undefined ? JSON.stringify([
      account, caps.deployment, caps.account_ref, caps.login_version, caps.mode, caps.features, caps.allowed_actions,
    ]) : undefined;
    if (next !== owner) {
      if (!next) expire();
      else clear();
    }
    owner = next;
    end = login ? Math.min(login.login_end, login.exp) * 1000 : 0;
    if (saved && saved.until > end) {
      saved.until = end;
      clearTimeout(timer);
      timer = setTimeout(expire, Math.max(0, end - Date.now()));
    }
  }

  function retain(item: Item, work?: Work) {
    if (saved && (saved.item !== itemScope(item) || (work && saved.target !== deliveryTarget(item, work)))) clear();
  }

  function remember(item: Item, work: Work, input: TextInput) {
    clear();
    edited = true;
    const now = Date.now();
    const remaining = Math.min(lifetime, end - now);
    if (!owner || !recoverable(item, work) || remaining <= 0 || input.summary.length > 8000 ||
      input.findings.some(row => row.evidence.length > 4000 || (row.evidence_ref?.length ?? 0) > 256)) return;
    const findings = input.findings.map(({ criterion_id, result, evidence, evidence_ref }) =>
      ({ criterion_id, result, evidence, evidence_ref }));
    saved = { item: itemScope(item), target: deliveryTarget(item, work), input: { summary: input.summary, findings },
      until: now + remaining, elapsed: performance.now() + remaining };
    timer = setTimeout(expire, remaining);
  }

  function read(item: Item, work: Work) {
    if (!edited) return;
    if (!owner || !saved || !recoverable(item, work) || saved.target !== deliveryTarget(item, work)
      || Date.now() >= saved.until || performance.now() >= saved.elapsed) return null;
    return saved.input;
  }

  return { authorize, clear, revoke, retain, remember, read };
}

export type DeliveryMemory = ReturnType<typeof createDeliveryMemory>;
