import { expires } from "./collaboration-extensions-fixtures.mjs";
import { click, field, type, originalView } from "./collaboration-next-checks-harness.mjs";

export const openItem = () => originalView("item", { itemId: "I" });
export const openOffer = () => originalView("offer", { offerId: "F4" });
export const targets = Array.from({ length: 9 }, (_, i) => ({ target_ref: "T" + (i + 1), alias: "Review-" + (i + 1), branch: "main" }));
export const connection = {
  connection_ref: "C1", version: 3, label: "My installation", expires_at: expires,
  purposes: ["read", "configure", "execute"], targets, rule_refs: ["R1"], provider_refs: ["P1"], disclosure_refs: ["S1"],
};
export const connections = { items: [connection], providers: [{ provider_ref: "AP", label: "Installation A" }] };
export const rule = { rule_ref: "R1", label: "Stable checks", checks: [{ app: "Build", name: "test-all" }], reviews: 2 };
export const completion = ["2098-11-09T03:00:00Z", "2098-11-09T04:00:00Z"];
export const provider = { provider_ref: "P1", label: "Managed", environment: "linux-2026", suites: ["Combined suite"],
  max_cost: 1255, currency: "USD", payer: "Cost centre B", completion_range: completion };
export const disclosure = { disclosure_ref: "S1", label: "Report", fields: ["actual-commit", "suite-names"] };
export const coordination = { planning_ref: null, source_count: 0, windows: [], margin_seconds: 3600, acknowledged: true };
export const trackDisplay = { targets: [{ alias: "Review-1", branch: "main" }], rule, required: false };
export const policy = { ...trackDisplay, required: true, provider, disclosure, allow_extra_commits: true, attempt_limit: 3, proof_seconds: 86400,
  common_start: completion[1], common_end: "2098-11-10T03:00:00Z" };
export const policyPreview = { preview_ref: "PP", expires_at: expires, display: { ...policy, coordination } };
export const publication = { owner_term: "T-A", brief_ref: "B", mode: "request", policy: "assignable", initial_reviewer: "owner", extensions: {} };
export const eligibility = { eligibility_ref: "EL1", expires_at: expires };
export const requirements = { required: true, F: "F3", requirements: {
  target_count: 1, checks: [{ app: 77, name: "test-all" }], reviews: rule.reviews, suites: provider.suites,
  environment: provider.environment, attempt_limit: 3, proof_seconds: 86400,
} };
export const privateGroup = { group_id: "G1", X: "X6", required: false, ended: false, bound: true };
export const requiredGroup = { group_id: "G3", X: "X8", required: true, ended: false, bound: true };
export const plain = { item_id: "I", J: "J7", item_revision: "J7", required: false, protected: false, items: [], draft_id: null,
  review: null, attestations: [] };
export const protectedItem = { ...plain, required: true, protected: true, group_id: "G3", X: "X8", items: [requiredGroup] };
export const projection = { schema: "proof_projection_v1", policy_ref: "PL1", policy_version: 2, execution_ref: "XE1", manifest_ref: "EXM",
  checkouts: [{ alias: "Review-1", branch: "main", commit: "ab86980" }], environment: "linux-2026", suites: ["Combined suite"], result: "passed",
  disclosure_ref: "S1", gaps: ["Network was excluded"] };
export const budget = { used: 1, reserved: 0, limit: 3, remaining: 2 };
export const group = { ...requiredGroup, ...budget, item_id: "I", prior_cleared: true, expected_seq: 7, reason: "deliver",
  policy, targets: [], available_actions: ["required.preview","tracking.refresh"], proof_ref: "P3", run_ref: "E7" };
export const proof = { proof_ref: "P3", expires_at: expires, applicable: true, projection };
export const run = { ...budget, run_ref: "E7", seq: 6, E: "E5", status: "verified", reason: "deliver", applicable: true, can_stop: false,
  accepted_at: "2026-01-01T01:00:00Z", ended_at: "2026-01-01T02:00:00Z", proof_ref: "P3", expires_at: expires };
export function setup(next) {
  for (const purpose of ["read", "configure", "execute"]) next.set("/connections?purpose=" + purpose, connections);
  next.set("/rules", { items: [rule, { ...rule, rule_ref: "other", label: "SECRET not allowed" }] });
  next.set("/providers", { items: [provider] });
  next.set("/disclosures", { items: [disclosure] });
  next.set("/offers/F4/requirements", requirements);
  next.set("/items/I/checks", protectedItem);
  next.set("/check-groups/G3", group);
  next.set("/check-groups/G3/targets", { group_id: "G3", X: "X8", items: [] });
  next.set("/check-groups/G3/runs", { ...budget, items: [run] });
  next.set("/check-groups/G3/runs/E7", run);
  next.set("/check-groups/G3/proofs/P3", proof);
}
export async function configure(host, required = true) {
  await type(field(host, /本人连接/), "C1");
  await click(field(host, /Review-1 /));
  await type(field(host, /检查规则/), "R1");
  if (required) {
    await type(field(host, /回归服务/), "P1");
    await type(field(host, /披露范围/), "S1");
    await click(field(host, /确认已协调/));
  }
}
