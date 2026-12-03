/** The event loop's delay over a recent window (bot-os.md D228), in `GET /status`. */
import { describe, expect, it } from 'vitest';
import { VirtualClock } from './clock.ts';
import { Core } from './core.ts';
import { type DelayHistogram, LoopDelay } from './loop-delay.ts';

/** A histogram the test fills, in nanoseconds. */
function fakeHistogram() {
  const h = {
    on: false,
    samples: [] as number[],
    enable() {
      h.on = true;
    },
    disable() {
      h.on = false;
    },
    reset() {
      h.samples = [];
    },
    percentile(p: number) {
      const s = [...h.samples].sort((a, b) => a - b);
      return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)] ?? 0;
    },
    get max() {
      return Math.max(0, ...h.samples);
    },
    get mean() {
      return h.samples.reduce((t, v) => t + v, 0) / h.samples.length;
    },
    get count() {
      return h.samples.length;
    },
  };
  return h satisfies DelayHistogram;
}

describe('LoopDelay', () => {
  it('tells the current window until a whole one ends, then the last whole one', () => {
    const h = fakeHistogram();
    let now = 1000;
    let tick: (() => void) | undefined;
    let stopped = 0;
    const d = new LoopDelay({
      windowMs: 60_000,
      histogram: () => h,
      now: () => now,
      every: (fn, ms) => {
        expect(ms).toBe(60_000);
        tick = fn;
        return () => (stopped += 1);
      },
    });
    expect(d.view()).toBeUndefined();
    d.start();
    d.start();
    expect(h.on).toBe(true);
    // No sample yet: nothing to tell.
    expect(d.view()).toBeUndefined();
    h.samples.push(1e6, 2e6, 1_700e6);
    now += 30_000;
    expect(d.view()).toEqual({ p50: 2, p99: 1700, max: 1700, mean: 1703 / 3, windowMs: 30_000 });
    now += 30_000;
    tick?.();
    expect(h.samples).toEqual([]);
    h.samples.push(5e6);
    // The last whole window, not the one under way.
    expect(d.view()).toMatchObject({ max: 1700, windowMs: 60_000 });
    // A window with no sample keeps the one before.
    h.samples = [];
    tick?.();
    expect(d.view()).toMatchObject({ max: 1700 });
    d.stop();
    expect(stopped).toBe(1);
    expect(h.on).toBe(false);
  });

  it('samples Node’s own event loop by default', async () => {
    const d = new LoopDelay({ windowMs: 50 });
    d.start();
    await new Promise((r) => setTimeout(r, 120));
    const v = d.view();
    expect(v?.max).toBeGreaterThan(0);
    expect(v?.p99).toBeGreaterThanOrEqual(v?.p50 ?? Infinity);
    d.stop();
  });

  it('is in GET /status when the instance watches it', () => {
    const view = { p50: 0.2, p99: 12, max: 1700, mean: 1, windowMs: 60_000 };
    const watched = new Core({ clock: new VirtualClock(0), loopDelay: () => view });
    expect(watched.controls.status().eventLoop).toEqual(view);
    const bare = new Core({ clock: new VirtualClock(0) });
    expect(bare.controls.status().eventLoop).toBeUndefined();
  });
});
