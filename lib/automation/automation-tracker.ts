/**
 * Tracks in-process automations (inline event automations and job runs) that are started
 * after a command was committed.
 *
 * In production they stay fire-and-forget: `handle()` does not wait for them.
 * Tests, scripts and the CLI can call `settle()` to wait until all automations (including
 * automations triggered by automations) are finished and to collect their failures.
 */
export class AutomationTracker {
  private inflight = new Set<Promise<void>>();
  private failures: unknown[] = [];

  /**
   * Start a task without waiting for it. Rejections are recorded and returned by settle().
   */
  public run(task: () => Promise<void> | void): void {
    // The async wrapper starts the task synchronously and turns sync throws into rejections
    const promise: Promise<void> = (async () => task())()
      .catch((e) => {
        this.recordFailure(e);
      })
      .finally(() => {
        this.inflight.delete(promise);
      });

    this.inflight.add(promise);
  }

  /**
   * For automations that handle (and log) their own errors, but still want to make them visible to settle()
   */
  public recordFailure(error: unknown): void {
    this.failures.push(error);
  }

  /**
   * Wait until no automation is running anymore and return (and reset) all failures collected so far.
   *
   * Loops, because a running automation can dispatch a command that starts further automations.
   */
  public async settle(): Promise<unknown[]> {
    while (this.inflight.size > 0) {
      await Promise.allSettled([...this.inflight]);
    }

    return this.failures.splice(0);
  }
}
