import { describe, it, expect } from 'vitest';
import { AutomationTracker } from './automation-tracker.js';

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe('AutomationTracker', () => {
  it('settles immediately when nothing is running', async () => {
    const tracker = new AutomationTracker();

    expect(await tracker.settle()).toEqual([]);
  });

  it('does not block the caller of run()', async () => {
    const tracker = new AutomationTracker();
    const done: string[] = [];

    tracker.run(async () => {
      await tick();
      done.push('automation');
    });

    expect(done).toEqual([]);

    await tracker.settle();

    expect(done).toEqual(['automation']);
  });

  it('waits for automations started by other automations', async () => {
    const tracker = new AutomationTracker();
    const done: string[] = [];

    tracker.run(async () => {
      await tick();
      done.push('first');
      // Like an automation dispatching a command, that triggers another automation
      tracker.run(async () => {
        await tick();
        done.push('second');
        tracker.run(async () => {
          await tick();
          done.push('third');
        });
      });
    });

    await tracker.settle();

    expect(done).toEqual(['first', 'second', 'third']);
  });

  it('returns rejected tasks as failures and resets them', async () => {
    const tracker = new AutomationTracker();
    const error = new Error('boom');

    tracker.run(async () => {
      await tick();
      throw error;
    });

    expect(await tracker.settle()).toEqual([error]);
    expect(await tracker.settle()).toEqual([]);
  });

  it('turns synchronous throws into failures', async () => {
    const tracker = new AutomationTracker();
    const error = new Error('sync boom');

    tracker.run(() => {
      throw error;
    });

    expect(await tracker.settle()).toEqual([error]);
  });

  it('returns failures recorded by automations that handle their own errors', async () => {
    const tracker = new AutomationTracker();
    const error = new Error('handled and logged');

    tracker.run(async () => {
      try {
        throw error;
      } catch (e) {
        tracker.recordFailure(e);
      }
    });

    expect(await tracker.settle()).toEqual([error]);
  });

  it('keeps waiting when one task fails and another is still running', async () => {
    const tracker = new AutomationTracker();
    const done: string[] = [];

    tracker.run(async () => {
      throw new Error('fast failure');
    });
    tracker.run(async () => {
      await tick();
      await tick();
      done.push('slow');
    });

    const failures = await tracker.settle();

    expect(done).toEqual(['slow']);
    expect(failures).toHaveLength(1);
  });
});
