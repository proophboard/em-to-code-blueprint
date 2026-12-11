import {describe, expect, it} from 'vitest';
import {ControllableClock, parseDuration} from './controllable-clock';

describe('parseDuration', () => {
  it.each([
    ['500ms', 500],
    ['30s', 30_000],
    ['15m', 900_000],
    ['2h', 7_200_000],
    ['3d', 259_200_000],
    ['0.5h', 1_800_000],
    [250, 250],
  ])('%s -> %i ms', (input, ms) => {
    expect(parseDuration(input)).toBe(ms);
  });

  it('rejects unknown formats', () => {
    expect(() => parseDuration('soon')).toThrow('Invalid duration');
    expect(() => parseDuration('5 weeks')).toThrow('Invalid duration');
  });
});

describe('ControllableClock', () => {
  const START = '2026-11-30T10:00:00.000Z';

  it('starts at the given time and stands still', () => {
    const clock = new ControllableClock(START);

    expect(clock.now().toISOString()).toBe(START);
    expect(clock.now().toISOString()).toBe(START);
  });

  it('returns a copy, so callers cannot move the clock', () => {
    const clock = new ControllableClock(START);

    clock.now().setFullYear(1999);

    expect(clock.now().toISOString()).toBe(START);
  });

  it('sets and advances', () => {
    const clock = new ControllableClock(START);

    clock.advance('1h');
    expect(clock.now().toISOString()).toBe('2026-11-30T11:00:00.000Z');

    clock.set('2026-12-24T18:00:00Z');
    expect(clock.now().toISOString()).toBe('2026-12-24T18:00:00.000Z');

    clock.advance(-1000);
    expect(clock.now().toISOString()).toBe('2026-12-24T17:59:59.000Z');
  });

  it('atTime runs at the given time and restores the clock', async () => {
    const clock = new ControllableClock(START);

    const seen = await clock.atTime('2026-12-24T18:00:00Z', async () => clock.now().toISOString());

    expect(seen).toBe('2026-12-24T18:00:00.000Z');
    expect(clock.now().toISOString()).toBe(START);
  });

  it('atTime restores the clock when the callback throws', async () => {
    const clock = new ControllableClock(START);

    await expect(clock.atTime('2030-01-01T00:00:00Z', () => {
      throw new Error('boom');
    })).rejects.toThrow('boom');

    expect(clock.now().toISOString()).toBe(START);
  });

  it('rejects invalid dates', () => {
    expect(() => new ControllableClock('not a date')).toThrow('Invalid date');
  });
});
