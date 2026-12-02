/**
 * The `anthropic` connector's flow rules (bot-os.md D211): when a pending job may start. Every rule
 * holds the whole queue, never one job, so the pending jobs start in their order, the highest
 * priority first, then the oldest, and the first that may not start holds the rest behind it.
 *
 * - **The owner's hold:** nothing new starts; the running jobs finish.
 * - **A cost cap,** dollars over a rolling 24 hours (`capUsd`, off unless set), the same for every
 *   caller: a job starts while what the window holds, with an estimate for each job running, is
 *   under the cap. A cost not known (a model of no price, a job interrupted while its request was
 *   out) counts as the estimate: the mean of the known costs in the window, none if there are none.
 *   Reached, the queue waits until enough falls out of the window, a time it says.
 * - **A parallel limit:** at most `parallel` jobs running at once.
 */
import { dollars } from './spend.ts';

/** The window of the cost cap: 24 hours, rolling. */
export const CAP_WINDOW_MS = 24 * 3_600_000;
/** The jobs running at once by default. */
export const PARALLEL = 4;

/**
 * The priorities callers use (D211), higher first: a command a person waits for in the chat, the
 * owner's own job (the panel's, by default), work done on someone's demand, and background work
 * (0, a job's default since D207). Any integer is taken; these are the convention.
 */
export const PRIORITY = { interactive: 300, owner: 200, demand: 100, background: 0 } as const;

/** A cost counted against the cap: when it was spent, and how much (`null`: unknown). */
export interface Spent {
  t: number;
  usd: number | null;
}

/** The rules in force: the configuration's, read at each use (D205), and the owner's hold. */
export interface Rules {
  parallel: number;
  capUsd?: number | undefined;
  held: boolean;
}

/** What the window holds now: its costs, unknown ones at the estimate, and its entries. */
export interface Window {
  /** Spent in the window, each unknown cost counted at `estimate`. */
  usd: number;
  /** The costs it holds that are unknown. */
  unknown: number;
  /** A job's cost when not known: the mean of the known ones in the window, 0 for none. */
  estimate: number;
  /** Its entries, oldest first. */
  entries: Spent[];
}

/** The costs in the window that ends now. */
export function windowOf(spent: readonly Spent[], now: number): Window {
  const entries = spent.filter((e) => e.t > now - CAP_WINDOW_MS).sort((a, b) => a.t - b.t);
  const known = entries.flatMap((e) => (e.usd === null ? [] : [e.usd]));
  const sum = known.reduce((n, usd) => n + usd, 0);
  const estimate = known.length === 0 ? 0 : sum / known.length;
  const unknown = entries.length - known.length;
  return { usd: sum + unknown * estimate, unknown, estimate, entries };
}

/** Why the queue waits: held, the cap, the parallel limit; and when the cap lets it go on. */
export interface Waits {
  rule: 'held' | 'cap' | 'parallel';
  why: string;
  /** For the cap: when enough has left the window; none when the running jobs alone hold it. */
  next?: number;
}

/** A time in words, to the minute, in UTC: `14:05 UTC`. */
const clock = (t: number): string => `${new Date(t).toISOString().slice(11, 16)} UTC`;

/**
 * Why no pending job may start now, or undefined when one may: the hold, then the cap (with
 * `running` jobs' estimate reserved), then the parallel limit.
 */
export function waits(
  rules: Rules,
  spent: readonly Spent[],
  running: number,
  now: number
): Waits | undefined {
  if (rules.held) return { rule: 'held', why: 'held by the owner' };
  const cap = rules.capUsd;
  if (cap !== undefined) {
    const w = windowOf(spent, now);
    const reserved = running * w.estimate;
    if (w.usd + reserved >= cap) {
      const next = nextUnder(w, reserved, cap);
      const at = `${dollars(w.usd)} of ${dollars(cap)} spent in 24 h`;
      return next === undefined
        ? { rule: 'cap', why: `cap reached (${at}): next once a running job ends` }
        : { rule: 'cap', why: `cap reached (${at}): next at ${clock(next)}`, next };
    }
  }
  if (running >= rules.parallel)
    return { rule: 'parallel', why: `parallel limit: ${running} of ${rules.parallel} running` };
  return undefined;
}

/** When the window, its oldest costs gone, falls under the cap; none if it never does alone. */
function nextUnder(w: Window, reserved: number, cap: number): number | undefined {
  let left = w.usd;
  for (const e of w.entries) {
    left -= e.usd ?? w.estimate;
    if (left + reserved < cap) return e.t + CAP_WINDOW_MS;
  }
  return undefined;
}
