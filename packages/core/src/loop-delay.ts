/**
 * The instance's event-loop delay (docs/bot-os.md D228): how late the main thread came back to its
 * timers, from Node's `perf_hooks.monitorEventLoopDelay`, over a recent window. Every node's
 * handlers, the reads served and the web UI's requests share that one thread: a delay here is
 * what each waited, whoever held it. Real time, never a plugin's clock.
 */
import { monitorEventLoopDelay } from 'node:perf_hooks';

/** The delay over a window, in milliseconds, as `GET /status` gives it (`eventLoop`). */
export interface LoopDelayView {
  /** Half the samples were at most this late. */
  p50: number;
  /** 99 in 100 were at most this late. */
  p99: number;
  /** The latest: the longest the thread was held. */
  max: number;
  mean: number;
  /** The window's length: the last whole one, or the first so far. */
  windowMs: number;
}

/** What it reads of Node's histogram (nanoseconds), so that a test can give its own. */
export interface DelayHistogram {
  enable(): void;
  disable(): void;
  reset(): void;
  percentile(p: number): number;
  readonly max: number;
  readonly mean: number;
  readonly count: number;
}

export interface LoopDelayOptions {
  /** The window, 60 s by default. */
  windowMs?: number;
  /** The histogram: Node's, sampling every 20 ms, by default. */
  histogram?: () => DelayHistogram;
  /** The time, ms: `performance.now` by default. */
  now?: () => number;
  /** Calls `fn` every `ms` until the returned stop is called: an unref'd interval by default. */
  every?: (fn: () => void, ms: number) => () => void;
}

const NS = 1e6;

/** Node's histogram, sampling every 20 ms. */
const nodeHistogram = (): DelayHistogram => monitorEventLoopDelay({ resolution: 20 });

/** An interval that does not keep the process alive. */
const interval = (fn: () => void, ms: number): (() => void) => {
  const t = setInterval(fn, ms);
  t.unref();
  return () => clearInterval(t);
};

/**
 * The event loop's delay over the last whole window (a minute by default), or over the first so
 * far; started and stopped by the entry point. Its own cost: Node's sampling timer, every 20 ms.
 */
export class LoopDelay {
  private readonly windowMs: number;
  private readonly histogram: DelayHistogram;
  private readonly now: () => number;
  private readonly every: (fn: () => void, ms: number) => () => void;
  private stopTimer: (() => void) | undefined;
  private since = 0;
  private last: LoopDelayView | undefined;

  constructor(o: LoopDelayOptions = {}) {
    this.windowMs = o.windowMs ?? 60_000;
    this.histogram = (o.histogram ?? nodeHistogram)();
    this.now = o.now ?? (() => performance.now());
    this.every = o.every ?? interval;
  }

  /** Starts sampling; again: nothing. */
  start(): void {
    if (this.stopTimer !== undefined) return;
    this.histogram.enable();
    this.since = this.now();
    this.stopTimer = this.every(() => {
      // A window with no sample (the thread held through it all) keeps the one before.
      if (this.histogram.count > 0) this.last = this.read();
      this.histogram.reset();
      this.since = this.now();
    }, this.windowMs);
  }

  stop(): void {
    this.stopTimer?.();
    this.stopTimer = undefined;
    this.histogram.disable();
  }

  /** The last whole window's delay, else the current one's; none before a sample. */
  view(): LoopDelayView | undefined {
    if (this.last !== undefined) return { ...this.last };
    return this.stopTimer === undefined || this.histogram.count === 0 ? undefined : this.read();
  }

  private read(): LoopDelayView {
    const h = this.histogram;
    return {
      p50: h.percentile(50) / NS,
      p99: h.percentile(99) / NS,
      max: h.max / NS,
      mean: h.mean / NS,
      windowMs: this.now() - this.since,
    };
  }
}
