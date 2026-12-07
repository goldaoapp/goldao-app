/**
 * Runs `task` every `everyMs` while the page is visible. Nothing runs while the tab is hidden; when
 * it comes back into view the task runs at once if its last run is older than `everyMs`.
 * `lastRunAt` is when the data was last fetched (0 when never), so a page that opens with fresh
 * data waits for the rest of the period. Returns a function that stops the polling.
 */
export function pollWhileVisible(
  task: () => unknown,
  everyMs: number,
  lastRunAt = 0,
): () => void {
  let last = lastRunAt;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let stopped = false;

  const schedule = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    if (stopped || document.hidden) return;
    const wait = Math.max(0, last + everyMs - Date.now());
    timer = setTimeout(() => {
      last = Date.now();
      void Promise.resolve()
        .then(task)
        .catch(() => {});
      schedule();
    }, wait);
  };

  document.addEventListener("visibilitychange", schedule);
  schedule();

  return () => {
    stopped = true;
    if (timer !== null) clearTimeout(timer);
    document.removeEventListener("visibilitychange", schedule);
  };
}
