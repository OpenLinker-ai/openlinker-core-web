// Wait on the authorized Run API rather than inferring completion from an
// individual attempt event. Terminal events and the rendered Run can arrive at
// different times, and the event connection can be interrupted independently.
export async function watchRunStatus({
  runId,
  status,
  liveState,
  fetchRun,
  onChange,
  signal,
  pause = abortablePause,
}) {
  let previousLiveState = liveState;
  while (!signal.aborted) {
    const startedAt = Date.now();
    try {
      const run = await fetchRun(`/api/v1/runs/${encodeURIComponent(runId)}`, {
        headers: { Prefer: "wait=20" },
        signal,
      });
      if (signal.aborted) return;
      if (run.status !== status) {
        onChange();
        return;
      }
      if (previousLiveState) {
        const changed =
          normalizeLiveValue(run.dispatch_state) !== normalizeLiveValue(previousLiveState.dispatch_state) ||
          normalizeLiveValue(run.cancel_state) !== normalizeLiveValue(previousLiveState.cancel_state) ||
          normalizeLiveValue(run.attempt_count) !== normalizeLiveValue(previousLiveState.attempt_count) ||
          normalizeLiveValue(run.active_attempt_id) !== normalizeLiveValue(previousLiveState.active_attempt_id);
        previousLiveState = {
          dispatch_state: run.dispatch_state,
          cancel_state: run.cancel_state,
          attempt_count: run.attempt_count,
          active_attempt_id: run.active_attempt_id,
        };
        if (changed) onChange();
      }
      // A server without Prefer support must not cause a busy request loop.
      await pause(Math.max(0, 1000 - (Date.now() - startedAt)), signal);
    } catch (error) {
      if (signal.aborted || [401, 403, 404].includes(error?.status)) return;
      try {
        await pause(2000, signal);
      } catch {
        return;
      }
    }
  }
}

function normalizeLiveValue(value) {
  return value === undefined || value === null || value === "" ? null : value;
}

function abortablePause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    function abort() {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      reject(signal.reason);
    }
    signal.addEventListener("abort", abort, { once: true });
  });
}
