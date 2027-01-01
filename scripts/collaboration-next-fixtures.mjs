export const expected = [
  ["desk.snooze","desk","POST","/desk/actions/{action_ref}/snooze","D",200,false,["until"],["preference_version","until"]],
  ["desk.resume","desk","POST","/desk/actions/{action_ref}/resume","D",200,true,[],["preference_version"]],
  ["desk.remind","desk","POST","/desk/actions/{action_ref}/remind","D",200,false,["recipient_ref"],["recorded"]],
  ["desk.read","desk","POST","/desk/notices/{notice_ref}/read","N",200,true,[],["recorded"]],
  ["tracking.preview","tracking","POST","/items/{item_id}/check-previews","J",201,false,["connection_ref","targets","rule_ref"],["preview_ref","expires_at"]],
  ["tracking.create","tracking","POST","/items/{item_id}/check-groups","J",201,false,["preview_ref"],["group_id","revision"]],
  ["tracking.refresh","tracking","POST","/check-groups/{group_id}/refresh","X",200,true,[],["queued"]],
  ["tracking.acknowledge","tracking","POST","/check-groups/{group_id}/acknowledge","X",200,false,["remind_at","target_ref","observation_ref"],["revision"]],
  ["tracking.end","tracking","POST","/check-groups/{group_id}/end","X",200,true,["reason"],["ended"]],
  ["regression.preview","regression","POST","/check-groups/{group_id}/execution-previews","X",201,false,["manifest_ref","coordination","expected_seq"],["preview_ref","expires_at"]],
  ["regression.start","regression","POST","/check-groups/{group_id}/regressions","X",201,false,["manifest_ref","preview_ref","expected_seq"],["run_ref","seq"]],
  ["regression.stop","regression","POST","/check-groups/{group_id}/runs/{run_ref}/stop","E",200,true,[],["run_ref","stop_state"]],
  ["required.policy","required_checks","POST","/items/{item_id}/policy-previews","J",201,false,["connection_ref","targets","rule_ref","provider_ref","disclosure_ref","publication","coordination"],["preview_ref","expires_at"]],
  ["required.publish","required_checks","POST","/items/{item_id}/publish","J",200,false,["preview_ref","publication","coordination"],["item_id","revision","group_id"]],
  ["required.eligibility","required_checks","POST","/offers/{offer_id}/eligibility","F",201,false,["connection_ref"],["eligibility_ref","expires_at"]],
  ["required.take","required_checks","POST","/offers/{offer_id}/accept","F",200,false,["eligibility_ref","acceptance"],["item_id","term_id"]],
  ["required.bind","required_checks","POST","/check-groups/{group_id}/bind","X",200,false,["connection_ref","eligibility_ref"],["revision"]],
  ["required.recheck","required_checks","POST","/check-groups/{group_id}/eligibility","X",201,false,["connection_ref"],["eligibility_ref","expires_at"]],
  ["required.assembly","required_checks","POST","/items/{item_id}/assemblies","J",201,false,["draft","proof_ref"],["draft_id","revision"]],
  ["required.edit","required_checks","PATCH","/assemblies/{draft_id}","A",200,false,["draft","proof_ref"],["revision"]],
  ["required.consent","required_checks","POST","/assemblies/{draft_id}/request-consent","A",200,false,["proof_ref"],["revision"]],
  ["required.preview","required_checks","POST","/items/{item_id}/previews","J",201,true,["draft","proof_ref"],["preview_id","expires_at"]],
  ["required.submit","required_checks","POST","/items/{item_id}/deliveries","J",201,true,["draft","proof_ref","preview_id","confirmation"],["delivery_id","version","receipt_ref"]],
  ["required.decide","required_checks","POST","/items/{item_id}/reviews/{review_id}/decision","J",200,true,["base","proof_ref","decision"],["outcome","decision_ref"]],
  ["required.vote","required_checks","POST","/items/{item_id}/rounds/{round_id}/votes","V",200,true,["base","proof_ref","decision"],["recorded"]],
  ["snapshot.declare","snapshots","POST","/snapshot-sources/{source_ref}/declarations","T",201,false,["source_version","statement_ref"],["declaration_ref","revision","expires_at"]],
  ["snapshot.undeclare","snapshots","POST","/snapshot-declarations/{declaration_ref}/revoke","T",200,true,[],["closed"]],
  ["snapshot.issue","snapshots","POST","/snapshot-invitations",null,201,false,["expires_at"],["invitation_id"]],
  ["snapshot.apply","snapshots","POST","/snapshot-invitations/apply",null,200,false,["invitation_code"],["application_ref"]],
  ["snapshot.withdraw","snapshots","POST","/snapshot-applications/{application_ref}/withdraw","Y",200,true,[],["closed"]],
  ["snapshot.close","snapshots","POST","/snapshot-invitations/{invitation_id}/close","Y",200,true,[],["closed"]],
  ["snapshot.preview","snapshots","POST","/snapshot-previews",null,201,false,["source_ref","source_version","selection","mask","application_ref","expires_at"],["preview_ref","expires_at"]],
  ["snapshot.create","snapshots","POST","/snapshots",null,201,false,["preview_ref"],["snapshot_id","revision"]],
  ["snapshot.revoke","snapshots","POST","/snapshots/{snapshot_id}/revoke","Y",200,true,[],["closed"]],
  ["snapshot.dismiss","snapshots","POST","/snapshots/{snapshot_id}/dismiss","Y",200,true,[],["dismissed"]],
  ["fresh.create","fresh_sessions","POST","/sessions/fresh",null,201,false,["agent_ref","isolation_ref"],["session_id","revision"]],
  ["fresh.seal","fresh_sessions","POST","/sessions/{session_id}/seal-audience","S",200,false,["audience_ref"],["revision"]],
  ["fresh.preview","fresh_sessions","POST","/sessions/{session_id}/send-previews","S",201,false,["message","origin_turn","proposal_ref"],["preview_ref","expires_at"]],
  ["fresh.send","fresh_sessions","POST","/sessions/{session_id}/messages","S",201,false,["message","origin_turn","proposal_ref","preview_ref"],["turn_id","session_id"]],
  ["proposal.reserve","proposal_files","POST","/sessions/{session_id}/proposal-uploads","S",201,false,["descriptor"],["upload_id","expires_at"]],
  ["proposal.chunk","proposal_files","PUT","/proposal-uploads/{upload_id}/chunks/{index}","C",200,false,["descriptor"],["received"]],
  ["proposal.complete","proposal_files","POST","/proposal-uploads/{upload_id}/complete","U",200,false,["digest"],["file_ref"]],
  ["proposal.cancel","proposal_files","POST","/proposal-uploads/{upload_id}/cancel","U",200,true,[],["closed"]],
  ["proposal.create","proposal_files","POST","/sessions/{session_id}/file-proposals","S",201,false,["text","file_refs","audience_ref","purpose"],["proposal_id","revision"]],
  ["proposal.withdraw","proposal_files","POST","/sessions/{session_id}/file-proposals/{proposal_id}/withdraw","Q",200,true,[],["closed"]],
  ["proposal.decline","proposal_files","POST","/sessions/{session_id}/file-proposals/{proposal_id}/decline","Q",200,true,[],["closed"]],
  ["proposal.preview","proposal_files","POST","/sessions/{session_id}/file-proposals/{proposal_id}/previews","Q",201,false,[],["preview_ref","expires_at"]],
  ["proposal.adopt","proposal_files","POST","/sessions/{session_id}/file-proposals/{proposal_id}/adopt","Q",201,false,["preview_ref"],["turn_id","session_id"]],
  ["annotation.anchor","annotations","POST","/items/{item_id}/deliveries/{delivery_id}/comments/{comment_id}/anchor","C",201,false,["selection","acting_ref"],["anchor_id"]],
  ["annotation.place","annotations","POST","/items/{item_id}/deliveries/{delivery_id}/annotations/{anchor_id}","C",200,false,["mapping_revision","selection","disposition","acting_ref"],["mapping_revision"]],
  ["device.subscribe","push","POST","/devices",null,201,false,["subscription","consent_ref"],["device_id","revision"]],
  ["device.disable","push","POST","/devices/{device_id}/disable","Z",200,true,[],["disabled"]],
].map(([kind, feature, method, path, condition, first, finish, input, result]) =>
  ({ kind, feature, method, path, condition, first, finish, input, result }));

export const prefix = "/api/v1/collaboration/next";
export const at = offset => new Date(Date.now() + offset).toISOString();
export function capability(changes = {}) {
  const features = Object.fromEntries([...new Set([...expected.map(c => c.feature), "handover"])].map(name =>
    [name, { mode: "on", generation: 1, can_read: true, allowed_kinds: expected.filter(c => c.feature === name).map(c => c.kind), limits: {} }]));
  return {
    schema: 2, deployment_ref: "deployment", actor_epoch: "actor-7", policy_epoch: "policy-8", server_time: at(0),
    intent_window: { ref: "window", starts_at: at(-60000), ends_at: at(3600000) }, features,
    routes: Object.fromEntries(expected.map(({ kind, method, path }) => [kind, { method, path }])),
    limits: { page_size: 20, max_page_size: 100 }, ...changes,
  };
}
export function operation(body, state = "open", extra = {}) {
  return {
    kind: body.kind, intent_id: body.intent_id, op_ref: "op-1", state,
    issued_at: at(-500), admit_until: at(86399500), retain_until: at(2591999500), ...extra,
  };
}
export const deskCommand = {
  kind: "desk.snooze", target: { action_ref: "private-action" }, condition: "D12", input: { until: at(7200000) },
};
export const makeAction = (label, change = {}) => ({
  action_ref: "A" + label, revision: "D2", source: "work", kind: "prepare", role: "L", lane: "mine",
  route_kind: "item", object_ref: "I" + label, target: { item_id: "I" + label }, allowed_actions: ["desk.snooze"],
  label: "Report " + label, since: at(-3600000), due_at: at(90000000), hard_until: null, can_snooze: true,
  requested_until: null, effective_until: null, preference_version: 1, recipient_ref: null, reason: null,
  responsible_label: null, next_check_at: null, verify: null, ...change,
});
export const group = (id, ...actions) => ({ group_ref: id, actions, more: null });
export function deskPage(groups = [], change = {}) {
  const shown = { groups: groups.length, actions: groups.reduce((n, g) => n + g.actions.length, 0) };
  const counts = { groups: 0, actions: 0 };
  return {
    schema: 2, lane: "mine", as_of: at(0), complete: true, counts: shown, shown, groups,
    coverage: [{ source: "work", state: "ready" }], next: null, updates: false,
    lane_counts: { mine: shown, waiting: counts, later: counts, verify: counts }, ...change,
  };
}
