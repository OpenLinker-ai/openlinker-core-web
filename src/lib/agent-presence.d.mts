export type AgentConnectionState = "available" | "full" | "draining" | "offline";
export type RunWaitingReason = "offline" | "full" | "draining";
export type RunEventWaitPhase = "queued" | "host_lock" | "dispatched" | "finished";
export type RunWaitNoticeKind = "host_lock" | "missing_feature" | RunWaitingReason;

export const AGENT_CONNECTION_STATES: readonly AgentConnectionState[];
export const RUN_WAITING_REASONS: readonly RunWaitingReason[];
export const HOST_LOCK_WAIT_STATUS: string;

export function agentConnectionState(enabled: unknown, value: unknown): AgentConnectionState | null;

export function isHostLockWaitEvent(event: unknown): boolean;

export function runEventWaitPhase(events: readonly unknown[], runId: string): RunEventWaitPhase;

export function runWaitNotice(input: {
  enabled: unknown;
  sharingEnabled?: boolean;
  waitingReason: unknown;
  dispatchState: unknown;
  status: unknown;
  cancelState: unknown;
  eventPhase: RunEventWaitPhase;
  attemptCount?: unknown;
}): RunWaitNoticeKind | null;
