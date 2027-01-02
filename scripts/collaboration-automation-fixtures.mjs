import { draft, examplePage } from "./collaboration-harness.mjs";

export const id = n => "50000000-1111-4222-8333-" + String(n).padStart(12, "0");
export const future = "2099-03-04T00:00:00Z";
export const past = "2020-03-04T00:00:00Z";
export const page = (...items) => ({ ...examplePage, items });
export const approval = {
  id: id(1), run_id: id(2), agent_id: id(3), attempt_id: id(4), kind: "approval",
  tool: "deploy", environment: "owner_credentials", credential_owner: id(5), policy_version: 3,
  args_binding: "c".repeat(64), deadline: future, status: "pending",
  arguments: { region: "<em>west</em>", targets: ["build-3"] }, target_agent_id: id(6), node_id: id(7),
};
export const question = {
  id: id(8), run_id: id(2), agent_id: id(3), attempt_id: id(4), kind: "question",
  tool: "ask_user", node_id: id(7), environment: "sandbox", policy_version: 3, args_binding: "f".repeat(64),
  deadline: future, status: "pending", prompt: "Which tests <script>?",
};
export const fixed = { question: false, bound_mcp: "fixed", sandbox_tool: "fixed", sandbox_approver: "owner" };
export const policy = {
  version: 2, enabled: true, supported: ["question", "bound_mcp"],
  owner: { ...fixed, question: true, bound_mcp: "ask" }, invited: fixed, public: fixed,
};
export const gate = {
  gate_id: id(10), stage_id: id(11), flow_id: id(12), item_id: id(13), ordinal: 2, generation: 3,
  round: 2, version: 4, status: "pending", answer_term: id(14), question: "Which cluster?",
  evidence: "Verified the test cluster", options: [{ label: "Test", input: { cluster: "blue" } }],
  choice: null, note: null, answer_by: future, confirm_by: null, workflow_id: id(15),
  definition_id: id(16), expected_current_version: 5, max_attempts: 1, executor_ref: "P-EXEC",
  answerer_ref: "P-ANSWER", plan_revision: 2, workflow_owner_ref: "P-EXEC", agent_owner_ref: "P-EXEC", material_until: null,
  environment: "private_workflow", retention: "workflow_policy", send_note: false,
};
export const stageInput = {
  workflow_id: id(15), definition_id: id(16), version: 5, expected_current_version: 5, input: { cluster: "blue" }, max_attempts: 1,
};
export const firstStage = {
  ...stageInput, stage_id: id(17), ordinal: 1, generation: 2, status: "success", run_id: id(18), gate: null, current_version: 5, output: null,
};
export const answered = { ...gate, status: "answered", answer_by: past, confirm_by: future, choice: "Test", note: "Only for you" };
export const currentStage = {
  ...stageInput, stage_id: id(11), ordinal: 2, generation: 3, status: "ready_for_executor", run_id: null, gate: answered, current_version: 5, output: null,
};
export const flowRow = {
  flow_id: id(12), item_id: id(13), status: "ready_for_executor", paused: false, blocked: true, version: 9,
  plan_revision: 2, is_executor: true,
};
export const flow = {
  ...flowRow, lead_term: id(19), session_id: id(20), stages: [firstStage, currentStage],
  allowed_actions: ["flow.pause", "flow.cancel", "gate.confirm"],
};
export const flowReceipt = {
  item_id: id(13), flow_id: id(12), stage_id: id(11), gate_id: id(10), status: "running", paused: false,
  version: 10, plan_revision: 2, generation: 3,
};
export const plan = {
  plan_id: id(30), name: "Daily review", goal: "draft", calendar: "day", zone: "Asia/Shanghai",
  rule: { local_time: "09:30", day: 1, template: draft }, revision: "A7", enabled: true,
  effective_from: past, rule_version: 2, next_at: future, replaced: false, successor_id: null,
};
export const period = {
  plan_id: plan.plan_id, period_key: "2026-12-27", revision: "K3",
  starts_at: "2026-12-26T16:00:00Z", ends_at: "2026-12-27T16:00:00Z",
  status: "created", source: "external", rule_version: 1, chosen_at: "2026-12-27T01:05:00Z",
  item_id: id(31), run_id: null, sources: ["external", "timer"], manual_count: 1, manual_remaining: 2,
  manuals: [{ manual_id: id(32), created_at: "2026-12-27T02:00:00Z", status: "created", rule_version: 2, item_id: id(33), run_id: null }],
};
export const roster = { roster_id: id(40), name: "Design", revision: "R7", role: "manager", membership_id: id(41) };
export const member = { membership_id: id(42), role: "member", display_name: "Rin", account_ref: "U-RIN" };
export const transition = { category: "plan", reference: "P-92", status: "holder_action", responsible: "plan_owner", at: past };
export const sessionRow = {
  session_id: id(20), agent_id: id(3), title: "Build notes", state: "active", revision: "S5",
  role: "owner", shareable: true, waiting: true, updated_at: past,
};
export const sessionMember = {
  member_id: id(51), role: "proposer", status: "active", version: "G3", applicant_ref: "P-C", check_code: null, expires_at: null,
};
export const invitation = {
  member_id: id(52), role: "observer", status: "applied", version: "G2", applicant_ref: "P-B", check_code: "243726", expires_at: future,
};
export const proposal = {
  proposal_id: id(53), member_id: id(51), version: "Q1", text: "Inspect  build\n<em>A</em> ", expires_at: future,
};
export const turn = {
  turn_id: id(54), status: "success", created_at: past, finished_at: past, input: "Hello", output: "Done",
  activity: [{ kind: "message", text: "Working" }], files: [{ file_id: id(55), kind: "artifact", name: "test.txt" }],
};
export const session = { ...sessionRow, member_id: null, members: [sessionMember, invitation], proposals: [proposal], turns: [turn] };
export const item = {
  item_id: id(13), revision: "J5", state: "working", frozen: false, allowed_actions: ["flow.create", "work"],
  terms: [
    { term_id: id(14), slot: "O", person_ref: "P-ANSWER", display_name: "Rin", mine: false },
    { term_id: id(19), slot: "L", person_ref: "P-EXEC", display_name: "Ali", mine: true },
  ],
};

export const attachmentReceipt=(index,size=3)=>({
  url:"https://core.example.test/api/v1/attachments/"+String(index).padStart(64,"a"),
  kind:"file",media_type:"text/plain",filename:"sample-"+index+".txt",size,sha256:"b".repeat(64),expires_at:future,
});
