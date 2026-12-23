export const AGENT_CONNECTION_STATES = Object.freeze(["available", "full", "draining", "offline"]);
export const RUN_WAITING_REASONS = Object.freeze(["offline", "full", "draining"]);
export const HOST_LOCK_WAIT_STATUS = "provider_waiting_host_lock";

const PRE_DISPATCH_EVENT_TYPES = new Set([
  "run.created",
  "run.dispatch.pending",
  "run.dispatch.waiting_runtime",
  "run.requirements.snapshotted",
]);
const ACTIVE_RUN_STATUSES = new Set(["pending", "running"]);

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function agentConnectionState(enabled, value) {
  return enabled === true && AGENT_CONNECTION_STATES.includes(value) ? value : null;
}

export function isHostLockWaitEvent(event) {
  if (!isRecord(event) || event.event_type !== "run.status.changed" || !isRecord(event.payload)) return false;
  return event.payload.status === HOST_LOCK_WAIT_STATUS || event.payload.phase === HOST_LOCK_WAIT_STATUS;
}

export function runEventWaitPhase(events, runId) {
  let latest = null;
  let dispatched = false;
  for (const event of Array.isArray(events) ? events : []) {
    if (!isRecord(event) || event.run_id !== runId) continue;
    if (!PRE_DISPATCH_EVENT_TYPES.has(event.event_type)) dispatched = true;
    if (latest === null || Number(event.sequence) > Number(latest.sequence)) latest = event;
  }
  if (latest !== null && isHostLockWaitEvent(latest)) return "host_lock";
  return dispatched ? "dispatched" : "queued";
}

export function runWaitNotice({ enabled, waitingReason, dispatchState, status, cancelState, eventPhase }) {
  if (!ACTIVE_RUN_STATUSES.has(status) || cancelState) return null;
  if (eventPhase === "host_lock") return "host_lock";
  if (eventPhase === "dispatched") return null;
  if (enabled !== true || dispatchState !== "pending") return null;
  return RUN_WAITING_REASONS.includes(waitingReason) ? waitingReason : null;
}
