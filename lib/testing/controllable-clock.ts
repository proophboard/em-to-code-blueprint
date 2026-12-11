import {SystemClock} from "@lib/system-clock/system-clock";

const UNIT_MS: Record<string, number> = {ms: 1, s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000};

/**
 * "500ms", "30s", "15m", "2h", "3d" or a number of milliseconds
 */
export const parseDuration = (duration: string | number): number => {
  if (typeof duration === "number") {
    return duration;
  }

  const match = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|m|h|d)\s*$/.exec(duration);

  if (!match) {
    throw new Error(`Invalid duration "${duration}". Use e.g. "30s", "15m", "2h", "3d", "500ms" or a number of milliseconds`);
  }

  return Math.round(parseFloat(match[1]) * UNIT_MS[match[2]]);
}

const toMs = (at: string | Date): number => {
  const ms = at instanceof Date ? at.getTime() : Date.parse(at);

  if (Number.isNaN(ms)) {
    throw new Error(`Invalid date "${String(at)}"`);
  }

  return ms;
}

/**
 * Clock for tests. Pass it to initializeMessageFactory() once, then move time while the test runs:
 * the message factory asks the clock for every new message, so createdAt always reflects the current test time.
 *
 * Useful for time dependent logic: reveal times, deadlines, delayed jobs.
 */
export class ControllableClock implements SystemClock {
  private ms: number;

  constructor(start: string | Date) {
    this.ms = toMs(start);
  }

  now(): Date {
    return new Date(this.ms);
  }

  /** Jump to a point in time */
  set(at: string | Date): void {
    this.ms = toMs(at);
  }

  /** Move time forward (or backward with a negative number of milliseconds) */
  advance(duration: string | number): void {
    this.ms += parseDuration(duration);
  }

  /**
   * Run something at a given time, the clock is set back afterwards, even if `run` throws.
   * Everything created inside gets that time as createdAt, e.g. a query asking "what is visible at time X?".
   */
  async atTime<T>(at: string | Date, run: () => Promise<T> | T): Promise<T> {
    const previous = this.ms;
    this.ms = toMs(at);

    try {
      return await run();
    } finally {
      this.ms = previous;
    }
  }
}
