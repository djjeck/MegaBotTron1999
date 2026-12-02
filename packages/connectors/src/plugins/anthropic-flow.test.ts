import { describe, expect, it } from 'vitest';
import { CAP_WINDOW_MS, PARALLEL, PRIORITY, waits, windowOf } from './anthropic-flow.ts';

const HOUR = 3_600_000;
const NOON = Date.UTC(2026, 11, 1, 12, 0);

describe('the flow rules (D211)', () => {
  it('counts the last 24 hours, an unknown cost at the mean of the known ones', () => {
    const spent = [
      { t: NOON - CAP_WINDOW_MS, usd: 5 }, // out of the window, just
      { t: NOON - 3 * HOUR, usd: 1 },
      { t: NOON - 2 * HOUR, usd: null },
      { t: NOON - HOUR, usd: 3 },
    ];
    const w = windowOf(spent, NOON);
    expect(w).toMatchObject({ usd: 1 + 2 + 3, unknown: 1, estimate: 2 });
    expect(w.entries.map((e) => e.t)).toEqual([NOON - 3 * HOUR, NOON - 2 * HOUR, NOON - HOUR]);
    // Nothing known: an unknown cost counts nothing.
    expect(windowOf([{ t: NOON, usd: null }], NOON)).toMatchObject({ usd: 0, estimate: 0 });
  });

  it('holds the queue for the owner, then the cap, then the parallel limit', () => {
    const rules = { parallel: 2, held: false };
    expect(waits(rules, [], 0, NOON)).toBeUndefined();
    expect(waits({ ...rules, held: true }, [], 0, NOON)).toEqual({
      rule: 'held',
      why: 'held by the owner',
    });
    expect(waits(rules, [], 2, NOON)).toEqual({
      rule: 'parallel',
      why: 'parallel limit: 2 of 2 running',
    });
    const spent = [
      { t: NOON - 3 * HOUR, usd: 1 },
      { t: NOON - 2 * HOUR, usd: 1 },
    ];
    // Under the cap, with a running job's estimate (the mean, $1) reserved: $3 < $3.5.
    expect(waits({ ...rules, capUsd: 3.5 }, spent, 1, NOON)).toBeUndefined();
    // Reached (with two running), the cap is said first, and when enough has left the window.
    expect(waits({ ...rules, capUsd: 3 }, spent, 2, NOON)).toEqual({
      rule: 'cap',
      why: 'cap reached ($2.00 of $3.00 spent in 24 h): next at 10:00 UTC',
      next: NOON - 2 * HOUR + CAP_WINDOW_MS,
    });
    // The running jobs' estimate alone holds it: the next once one of them ends.
    expect(waits({ ...rules, capUsd: 1.5 }, spent, 2, NOON)).toEqual({
      rule: 'cap',
      why: 'cap reached ($2.00 of $1.50 spent in 24 h): next once a running job ends',
    });
  });

  it('names the priorities callers use, and runs four at once by default', () => {
    expect(PRIORITY.interactive).toBeGreaterThan(PRIORITY.owner);
    expect(PRIORITY.owner).toBeGreaterThan(PRIORITY.demand);
    expect(PRIORITY.demand).toBeGreaterThan(PRIORITY.background);
    expect(PRIORITY.background).toBe(0);
    expect(PARALLEL).toBe(4);
  });
});
