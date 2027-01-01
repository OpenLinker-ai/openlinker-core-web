import { z } from "zod";
import { homePath, itemPath } from "@/lib/collaboration/model";
import type { Search } from "@/lib/collaboration/routes";
import { reference } from "./protocol";

export const base = "/my/workbench";
export const lanes = ["mine", "waiting", "later", "verify"] as const;
export const panels = ["desk", "handover", "closeout", "notices", "operations", "checks", "sharing", "devices"] as const;
export type Panel = typeof panels[number];
export type WorkbenchLocation = { panel: Panel; target: Record<string, string> };
export type Lane = typeof lanes[number];
export const lane = z.enum(lanes);
const view = z.enum(panels);
const uuid = z.uuid().refine(value => value === value.toLowerCase());
const locator = reference.refine(value => !value.includes(":"));

function hasOnly(target: Record<string, string>, fields: string[]) {
  return Object.keys(target).every(key => fields.includes(key));
}

function supported({ panel, target }: WorkbenchLocation) {
  if (Object.keys(target).length === 0) return true;
  if (!Object.values(target).every(value => locator.safeParse(value).success)) return false;
  if (panel === "desk") {
    return hasOnly(target, ["lane", "action_ref"]) && (!target.lane || lane.safeParse(target.lane).success);
  }
  if (panel === "closeout") return hasOnly(target, ["responsibility_ref"]);
  if (panel === "operations") return hasOnly(target, ["op_ref"]);
  if (panel === "notices" || panel === "handover") return false;
  if (target.action_ref || target.responsibility_ref) {
    return hasOnly(target, ["action_ref"]) || hasOnly(target, ["responsibility_ref"]);
  }
  if (panel === "checks") {
    if (target.run_ref && !target.group_id) return false;
    if (target.offer_id) return hasOnly(target, ["offer_id", "item_id"]);
    if (target.review_id && target.round_id) return false;
    return hasOnly(target, ["item_id", "group_id", "run_ref", "draft_id", "review_id", "round_id", "delivery_id", "source_delivery_id", "proof_ref"]);
  }
  if (panel === "sharing") {
    if (target.item_id) return hasOnly(target, ["item_id", "delivery_id", "source_delivery_id"]) &&
      (!target.source_delivery_id || Boolean(target.delivery_id));
    if (target.session_id) return hasOnly(target, ["session_id", "proposal_id", "turn_id", "upload_id", "source_ref", "declaration_ref"]);
    return hasOnly(target, ["snapshot_id"]) || hasOnly(target, ["application_ref", "invitation_id"])
      || hasOnly(target, ["source_ref", "declaration_ref"]) || hasOnly(target, ["upload_id"]);
  }
  return hasOnly(target, ["device_id"]);
}

export function parseLocation(search: Search): WorkbenchLocation | null {
  const { panel, ...params } = search;
  const selected = view.safeParse(panel === undefined ? "desk" : panel);
  if (!selected.success || Object.values(params).some(value => typeof value !== "string")) return null;
  const location = { panel: selected.data, target: params as Record<string, string> };
  return supported(location) ? location : null;
}

export function workbenchHref(location: WorkbenchLocation) {
  if (!supported(location)) return base;
  const query = new URLSearchParams(location.panel === "desk" ? {} : { panel: location.panel });
  for (const [key, value] of Object.entries(location.target)) query.set(key, value);
  return base + (query.size ? "?" + query.toString() : "");
}

function itemTarget(values: Record<string, string>) {
  const { slot, type, action_ref, ...business } = values;
  if (slot && !/^(?:O|L|R[1-5]?)$/.test(slot)) return null;
  if (action_ref && !locator.safeParse(action_ref).success) return null;
  if (type && (!["item", "offer", "round", "review", "delivery", "blocker"].includes(type) || !business[type + "_id"])) return null;
  if (type === "item" && (business.review_id || business.round_id || business.delivery_id || business.blocker_id)) return null;
  return business;
}

export function panelTarget(panel: string, values: Record<string, string>) {
  if (panel !== "checks" && panel !== "sharing" && panel !== "devices") return null;
  const target = panel === "checks" ? itemTarget(values) : values;
  if (!target || !Object.keys(target).length || target.action_ref || target.responsibility_ref) return null;
  return supported({ panel, target }) ? target : null;
}

export function destination(kind: string, target: Record<string, string>, action?: string): string | null {
  if (["access", "plan"].includes(kind) && target.reference && hasOnly(target, ["reference"])) return homePath + "?view=transition";
  if (kind === "plan" && target.period_ref && hasOnly(target, ["plan_id", "period_ref"]) &&
    uuid.safeParse(target.plan_id).success && target.period_ref.startsWith(target.plan_id + "/")) {
    return homePath + "?plan=" + target.plan_id;
  }
  if (!Object.values(target).every(value => locator.safeParse(value).success)) return null;
  if (kind === "checks" || kind === "sharing" || kind === "devices") {
    const selected = panelTarget(kind, target);
    return selected ? workbenchHref({ panel: kind, target: selected }) : null;
  }
  const business = ["offer", "item"].includes(kind) ? itemTarget(target) : target;
  if (!business) return null;
  const standalone = (name: string, field: string, key: string, validate = false) => {
    if (!hasOnly(business, [field]) || !business[field] || (validate && !uuid.safeParse(business[field]).success)) return null;
    return name + "?" + key + "=" + encodeURIComponent(business[field]);
  };
  if (kind === "offer") return standalone(homePath, "offer_id", "offer");
  if (kind === "inclusion") return standalone(homePath, "inclusion_id", "inclusion");
  if (kind === "interaction") return standalone("/my/agent-requests", "request_ref", "request_ref", true);
  if (kind === "delegation") return standalone("/my/delegations", "intent_id", "intent_id", true);
  if (kind === "plan") return standalone(homePath, "plan_id", "plan", true);
  if (kind === "session" && hasOnly(business, ["session_id", "member_id", "proposal_id"]) && uuid.safeParse(business.session_id).success) {
    return homePath + "?session=" + business.session_id;
  }
  if (kind === "roster" && hasOnly(business, ["roster_id", "membership_id"]) && uuid.safeParse(business.roster_id).success) {
    return homePath + "?roster=" + business.roster_id;
  }
  if ((kind === "flow" || kind === "gate") && hasOnly(business, ["item_id", "flow_id", "stage_id", "generation", "plan_revision", "gate_id"])) {
    if (kind === "gate" && action !== "confirm" && uuid.safeParse(business.gate_id).success) {
      return homePath + "?gate=" + business.gate_id;
    }
    if (business.item_id && uuid.safeParse(business.flow_id).success) return itemPath(business.item_id) + "?flow=" + business.flow_id;
    return null;
  }
  if (kind === "operation" && business.op_ref && hasOnly(business, ["op_ref", "realm"])) {
    if (business.realm === "next") return workbenchHref({ panel: "operations", target: { op_ref: business.op_ref } });
    if (business.realm === "work") return homePath + "?operation=" + encodeURIComponent(business.op_ref);
    if (business.realm === "access") return "/my/collaboration-access";
    return null;
  }
  if (kind === "access" && hasOnly(business, ["term_id", "grant_id", "agent_id"])) {
    if (action === "access_membership") return "/hub/shared";
    if (business.agent_id && uuid.safeParse(business.agent_id).success) return "/hub/agents/" + business.agent_id + "/collaborators";
    return "/my/collaboration-access";
  }
  if (!business.item_id) return null;
  const path = itemPath(business.item_id);
  if (kind !== "item" || !hasOnly(business, ["item_id", "blocker_id", "round_id", "review_id", "delivery_id", "term_id", "offer_id"])) return null;
  if ([business.blocker_id, business.round_id, business.review_id].filter(Boolean).length > 1) return null;
  for (const key of ["blocker", "round", "review", "delivery"]) {
    const value = business[key + "_id"];
    if (value) return path + "?" + key + "=" + encodeURIComponent(value);
  }
  return path;
}
