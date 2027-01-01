export const AGENT_CONNECTION_STATES = Object.freeze(["available", "full", "draining", "offline"]);
export const RUN_WAITING_REASONS = Object.freeze(["offline", "full", "draining"]);
export const HOST_LOCK_WAIT_STATUS = "provider_waiting_host_lock";

const EXECUTION_EVENT_TYPES = new Set([
  "run.dispatch.claimed",
  "run.started",
  "run.message.delta",
  "run.status.changed",
  "run.artifact.delta",
]);
const TERMINAL_EVENT_TYPES = new Set(["run.completed", "run.failed", "run.canceled"]);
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
  let executed = false;
  for (const event of Array.isArray(events) ? events : []) {
    if (!isRecord(event) || event.run_id !== runId) continue;
    if (EXECUTION_EVENT_TYPES.has(event.event_type)) executed = true;
    if (latest === null || Number(event.sequence) > Number(latest.sequence)) latest = event;
  }
  if (latest !== null && TERMINAL_EVENT_TYPES.has(latest.event_type)) return "finished";
  if (latest !== null && isHostLockWaitEvent(latest)) return "host_lock";
  return executed ? "dispatched" : "queued";
}

export function runWaitNotice({ enabled, sharingEnabled, waitingReason, dispatchState, status, cancelState, eventPhase, attemptCount }) {
  if (!ACTIVE_RUN_STATUSES.has(status) || cancelState) return null;
  if (eventPhase === "finished" || ["retry_wait", "terminal", "dead_letter"].includes(dispatchState)) return null;
  if (eventPhase === "host_lock" && Number(attemptCount) > 0 && dispatchState !== "executing") return null;
  if (eventPhase === "host_lock") return "host_lock";
  if (eventPhase === "dispatched") return null;
  if (dispatchState !== "pending") return null;
  if (sharingEnabled === true && waitingReason === "missing_feature") return "missing_feature";
  if (enabled !== true) return null;
  return RUN_WAITING_REASONS.includes(waitingReason) ? waitingReason : null;
}
