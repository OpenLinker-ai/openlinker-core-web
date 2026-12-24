export function watchRunStatus(options: {
  runId: string;
  status: string;
  liveState?: {
    dispatch_state?: string | null;
    cancel_state?: string | null;
    attempt_count?: number | null;
    active_attempt_id?: string | null;
  };
  fetchRun: (
    path: string,
    options: { headers: Record<string, string>; signal: AbortSignal },
  ) => Promise<{
    status: string;
    dispatch_state?: string | null;
    cancel_state?: string | null;
    attempt_count?: number | null;
    active_attempt_id?: string | null;
  }>;
  onChange: () => void;
  signal: AbortSignal;
  pause?: (ms: number, signal: AbortSignal) => Promise<void>;
}): Promise<void>;
