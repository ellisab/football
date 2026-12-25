export const REFRESH_INTERVAL_MS = 45_000;
type Refresh = () => void | Promise<void>;

// Absolute deadlines keep the interval independent of network latency.
export function scheduleVisibleRefresh(
  refresh: Refresh,
  start: Refresh = refresh,
  nextAt?: () => number | null,
) {
  let timer: number | undefined;
  let disposed = false;
  let running = false;
  let initial = true;
  let lastRun = -Infinity;

  // Recheck local deadlines during long idle periods so a manual update
  // can switch back to live timing without waiting ten minutes.
  const wake = (delay: number) =>
    window.setTimeout(run, Math.min(REFRESH_INTERVAL_MS, delay));
  const run = async () => {
    window.clearTimeout(timer);
    if (disposed || running || document.visibilityState !== "visible") return;
    const now = Date.now();
    const due = nextAt ? nextAt() : now;
    if (due === null) return;
    if (!initial && Math.max(due, lastRun + 2000) > now) {
      timer = wake(Math.max(due, lastRun + 2000) - now);
      return;
    }
    running = true;
    lastRun = now;
    try {
      const task = initial ? start : refresh;
      initial = false;
      await task();
    } finally {
      running = false;
      const next = nextAt ? nextAt() : lastRun + REFRESH_INTERVAL_MS;
      if (
        !disposed &&
        next !== null &&
        document.visibilityState === "visible"
      ) {
        timer = wake(Math.max(1000, next - Date.now()));
      }
    }
  };
  document.addEventListener("visibilitychange", run);
  void run();
  return () => {
    disposed = true;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", run);
  };
}
