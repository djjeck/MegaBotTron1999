/**
 * Levels on what the instance keeps and prints (bot-os.md D204, #84): each record of the event log
 * and each line of the process log has a level, `debug`, `info`, `warning` or `error` (the
 * notices' levels, D171), and repeated lines are printed once with a count.
 *
 * - **The event log** keeps every record at `info` and above, whatever the node: the plugins read
 *   it back (a state's catch-up, D72; `ctx.events.read`), and the owner reads it in the events
 *   panel. A `debug` record (a routine step: a sitting planned, a sitting where nothing was sent)
 *   is kept only while its node's level, or the instance's, is `debug`, or when its type is one a
 *   node's events input declares it needs (a state's `consumes`): what a state reduces is never
 *   left out. Every event still reaches its subscribers: the level says what is kept, not what is
 *   told.
 * - **The process log** prints a node's line at or above its level (`info` by default), so a node
 *   lowered to `debug` prints its steps too, and one raised to `warning` only its warnings.
 * - **Repeated lines collapse** (`LineCollapser`): the same shape of line from the same node, its
 *   words with digits masked, is printed once, and then once per window with how many came since
 *   (`… (×3,278 since 16:24 UTC)`), so that one failure in a loop cannot bury everything else.
 */
import { type Clock } from './clock.ts';
import { atLeast, type Level, LEVELS } from './notices.ts';

export { atLeast, type Level, LEVELS };

/**
 * The field of a log line that holds its record's level, when it is not `info` (`"@level":
 * "debug"`): a name no payload uses, so that a game's own `level` (a character's) stays its own.
 * The core takes it out of what the plugins read back.
 */
export const LEVEL_KEY = '@level';

/** The level of a record as the log holds it: its `@level`, else `info`. */
export function levelOfRecord(r: Readonly<Record<string, unknown>>): Level {
  const l = r[LEVEL_KEY];
  return typeof l === 'string' && (LEVELS as readonly string[]).includes(l) ? (l as Level) : 'info';
}

/** A record without its `@level`, as the plugins read it back (the same object when it has none). */
export function withoutLevel<R extends Record<string, unknown>>(r: R): R {
  if (!Object.hasOwn(r, LEVEL_KEY)) return r;
  const { [LEVEL_KEY]: _level, ...rest } = r;
  return rest as R;
}

/** A level from text (`LOG_LEVEL`, a node's `logLevel`); undefined for anything else. */
export function parseLevel(text: string | undefined): Level | undefined {
  const t = text?.trim().toLowerCase();
  return (LEVELS as readonly string[]).includes(t ?? '') ? (t as Level) : undefined;
}

/**
 * Whether the event log keeps a record (D204): at `info` or above always; at `debug` while the
 * level in force for its node is `debug`, or when its type is one a state needs (`needed`).
 */
export function keeps(level: Level, threshold: Level, needed: boolean): boolean {
  return level !== 'debug' || threshold === 'debug' || needed;
}

/**
 * A line's shape: each word with a digit in it masked (`#`), so that the same message about another
 * file, sitting or count is the same shape (`file item-6741.png (1.4 MB) would take the files to
 * 257.4 MB` and `file item-9f2.png (88 KB) would take the files to 258.1 MB` are one).
 */
export const shapeOf = (line: string): string => line.replace(/\S*\d\S*/gu, '#');

/** How long the lines of one shape are counted before their count is printed: 10 minutes. */
export const COLLAPSE_WINDOW_MS = 10 * 60_000;

/** How many shapes are followed at once; past it, a new shape's lines are printed as they come. */
export const COLLAPSE_SHAPES = 1000;

interface Run {
  /** The start of its window. */
  since: number;
  /** Its lines in the window, the one printed included, and how many of them were left out. */
  seen: number;
  left: number;
  /** The last line left out. */
  last: string;
  timer?: ReturnType<Clock['setTimeout']>;
}

/** `16:24 UTC`, the time of a window's start, as a collapsed line says it. */
const hhmm = (t: number): string => `${new Date(t).toISOString().slice(11, 16)} UTC`;

/**
 * The process log's repeated lines, collapsed (D204): a node's line is printed at once the first
 * time its shape is seen; the same shape from the same node within the window is counted, not
 * printed; at the window's end the last of them is printed once, with the count since the first
 * (`… (×3,278 since 16:24 UTC)`), and a new window starts, so that a steady stream prints one line
 * per window. A shape that does not come again in its window is forgotten.
 */
export class LineCollapser {
  private readonly runs = new Map<string, Run>();
  private readonly clock: Clock;
  private readonly print: (line: string) => void;
  private readonly windowMs: number;

  constructor(clock: Clock, print: (line: string) => void, windowMs = COLLAPSE_WINDOW_MS) {
    this.clock = clock;
    this.print = print;
    this.windowMs = windowMs;
  }

  /** A line of `source` (a node's id), printed now or counted; every line with no window. */
  line(source: string, line: string): void {
    if (this.windowMs <= 0) {
      this.print(line);
      return;
    }
    const key = `${source}\u0000${shapeOf(line)}`;
    const run = this.runs.get(key);
    if (run === undefined) {
      if (this.runs.size < COLLAPSE_SHAPES) this.runs.set(key, this.open(key, 1));
      this.print(line);
      return;
    }
    run.seen++;
    run.left++;
    run.last = line;
  }

  /** Prints every count still open, and forgets them: at the instance's stop. */
  flush(): void {
    for (const [key, run] of this.runs) {
      this.clock.clearTimeout(run.timer);
      this.report(run);
      this.runs.delete(key);
    }
  }

  private open(key: string, seen: number): Run {
    const run: Run = { since: this.clock.now(), seen, left: 0, last: '' };
    run.timer = this.clock.setTimeout(() => this.close(key), this.windowMs);
    return run;
  }

  /** A window over: its count printed, and a new window if it had any, else the shape forgotten. */
  private close(key: string): void {
    const run = this.runs.get(key);
    if (run === undefined) return;
    if (run.left === 0) {
      this.runs.delete(key);
      return;
    }
    this.report(run);
    this.runs.set(key, this.open(key, 0));
  }

  private report(run: Run): void {
    if (run.left === 0) return;
    this.print(`${run.last} (×${run.seen.toLocaleString('en-US')} since ${hhmm(run.since)})`);
  }
}
