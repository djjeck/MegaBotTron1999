/**
 * The instance's record (docs/bot-os-api.md §4.4): every event published on the bus and every
 * record the core and the plugins write, one JSON object per line, in a file per UTC day
 * (`events-2026-10-22.jsonl`). Append-only, so that a run can be replayed and read back. Every
 * record's type is namespaced, `<namespace>.<name>`.
 *
 * A record goes to the file of its own time's day, so a record of an old time (a missed message,
 * published late) is appended to an old day's file. A place in the log is therefore a day's: a
 * reader's cursor says how far into each day file it has read (bot-os.md D72), never one count
 * across the log.
 *
 * Read through an index (bot-os.md D229, `event-index.ts`): built at the first read, it gives the
 * lines of the types a read wants, so that only theirs are read and parsed.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  DAY_FILE,
  DAY_MS,
  EventIndex,
  type EventIndexOptions,
  type EventIndexView,
  type LogEntry,
  type TypeMatch,
} from './event-index.ts';

export { type EventIndexView, type LogEntry, type TypeMatch } from './event-index.ts';

/**
 * Where a record sits in the log (bot-os.md D72): its day file (`2026-11-12`, the UTC day of its
 * `t`), and how far into that file it ends: in bytes for the files, in records for the log in
 * memory.
 */
export interface LogPosition {
  day: string;
  end: number;
}

/**
 * How far a reader has read the log (bot-os.md D72): for each day file, the length of it read, in
 * the unit of its positions; a day it does not name is not read at all. A record of a day that
 * ends at or before that length is behind the cursor; one that ends after it, ahead. Files only
 * grow, so a cursor stays true across restarts, whatever was appended to whichever day since.
 */
export type LogCursor = Record<string, number>;

/** What a reader finds after its cursor: the records, in the log's order, and the cursor past them. */
export interface LogTail {
  entries: { entry: LogEntry; at: LogPosition }[];
  cursor: LogCursor;
}

/** The event log, read back: what a plugin's `ctx.events` reads (§4.4). */
export interface EventReader {
  /** Every record from `since` to `until` of the types `match` takes (all without), in time order. */
  recordsSince(since: number, until: number, match?: TypeMatch): LogEntry[];
  /** The start of the first day logged, or undefined for an empty log. */
  firstDay(): number | undefined;
  /**
   * Every record written after `cursor` (bot-os.md D72) of the types `match` takes (all without):
   * each day file's from where the cursor left it (from its start, for a day it does not name), in
   * the order written, the days merged by time; and the cursor past everything, each day at the
   * end of its last whole line, the records of other types passed too.
   */
  after(cursor: LogCursor, match?: TypeMatch): LogTail;
  /** Its index (D229), for `GET /status`; none for a log without one. */
  index?(): EventIndexView;
}

/** The UTC day of a time, as the log's files name it. */
export const dayOf = (t: number): string => new Date(t).toISOString().slice(0, 10);

/** Whether a position is behind a cursor: read already. */
export const behind = (at: LogPosition, cursor: LogCursor): boolean =>
  at.end <= (cursor[at.day] ?? 0);

type Placed = LogTail['entries'][number];

/**
 * The days' records merged into one sequence: each day's in its own order, the next taken from
 * the day whose next record is the earliest (ties to the earlier day).
 */
function merge(days: Placed[][]): Placed[] {
  const out: Placed[] = [];
  const heads = days.map(() => 0);
  for (;;) {
    let best: number | undefined;
    let earliest: Placed | undefined;
    days.forEach((list, d) => {
      const next = list[heads[d] as number];
      if (next !== undefined && (earliest === undefined || next.entry.t < earliest.entry.t)) {
        best = d;
        earliest = next;
      }
    });
    if (best === undefined || earliest === undefined) return out;
    out.push(earliest);
    heads[best] = (heads[best] as number) + 1;
  }
}

/** An event log in memory: the dev kit's, its history given and its records kept. */
export class MemoryEventLog implements EventReader {
  readonly records: LogEntry[] = [];
  /** Each day's records, in the order written: the day files of the log in memory. */
  private readonly days = new Map<string, LogEntry[]>();

  constructor(history: readonly LogEntry[] = []) {
    for (const r of history) this.write(r);
  }

  /** Appends a record; where it sits: its day, and that day's count of records with it. */
  write<R extends { type: string; t: number }>(record: R): LogPosition {
    const entry: LogEntry = { ...record };
    this.records.push(entry);
    const day = dayOf(record.t);
    const list = this.days.get(day) ?? [];
    this.days.set(day, list);
    list.push(entry);
    return { day, end: list.length };
  }

  recordsSince(since: number, until: number, match?: TypeMatch): LogEntry[] {
    return this.records
      .filter((r) => r.t >= since && r.t <= until && (match === undefined || match(r.type)))
      .sort((a, b) => a.t - b.t);
  }

  firstDay(): number | undefined {
    const first = Math.min(...this.records.map((r) => r.t));
    return Number.isFinite(first) ? first - (first % DAY_MS) : undefined;
  }

  after(cursor: LogCursor, match?: TypeMatch): LogTail {
    const next: LogCursor = { ...cursor };
    const days = [...this.days.keys()].sort().map((day) => {
      const list = this.days.get(day) as LogEntry[];
      const from = Math.min(cursor[day] ?? 0, list.length);
      next[day] = list.length;
      return list
        .slice(from)
        .map((entry, i) => ({ entry, at: { day, end: from + i + 1 } }))
        .filter((p) => match === undefined || match(p.entry.type));
    });
    return { entries: merge(days), cursor: next };
  }
}

export class EventLog implements EventReader {
  readonly dir: string;
  /** The files this process has written to, each known to end with a whole line. */
  private readonly whole = new Set<string>();
  private readonly indexed: EventIndex;

  constructor(dir: string, options: EventIndexOptions = {}) {
    this.dir = dir;
    fs.mkdirSync(dir, { recursive: true });
    this.indexed = new EventIndex(dir, options);
  }

  /** The file a record of time `t` goes to. */
  fileFor(t: number): string {
    return this.fileOf(dayOf(t));
  }

  private fileOf(day: string): string {
    return path.join(this.dir, `events-${day}.jsonl`);
  }

  /**
   * Appends a record; where it sits: its day, and its file's length with it. A file a crash left
   * with half a line gets a line break first, so that the half line stays one unreadable line of
   * its own and the record a whole one. The index (D229), once built, takes the record as written.
   */
  write<R extends { type: string; t: number }>(record: R): LogPosition {
    const day = dayOf(record.t);
    const file = this.fileOf(day);
    const json = JSON.stringify(record);
    let line = `${json}\n`;
    if (!this.whole.has(file)) {
      this.whole.add(file);
      if (!endsWhole(file)) line = `\n${line}`;
    }
    fs.appendFileSync(file, line);
    const stat = fs.statSync(file);
    this.indexed.wrote(day, stat.size - Buffer.byteLength(line), json, stat);
    return { day, end: stat.size };
  }

  /** The start of the first day logged, or undefined for an empty log. */
  firstDay(): number | undefined {
    const first = this.days()[0];
    return first === undefined ? undefined : Date.parse(`${first}T00:00:00Z`);
  }

  /**
   * Every record from `since` to `until` of the types `match` takes (all without), in time order:
   * of the day files from `since`'s day to `until`'s, as the index gives them.
   */
  recordsSince(since: number, until: number, match?: TypeMatch): LogEntry[] {
    return this.indexed.records(since, until, match);
  }

  after(cursor: LogCursor, match?: TypeMatch): LogTail {
    const tail = this.indexed.after(cursor, match);
    const days = tail.days.map(({ day, entries }) =>
      entries.map(({ entry, end }): Placed => ({ entry, at: { day, end } }))
    );
    return { entries: merge(days), cursor: tail.cursor };
  }

  index(): EventIndexView {
    return this.indexed.view();
  }

  /** The days logged, in order. */
  private days(): string[] {
    return fs
      .readdirSync(this.dir)
      .map((f) => DAY_FILE.exec(f)?.[1])
      .filter((d) => d !== undefined)
      .sort();
  }
}

/** Whether a file is missing, empty, or ends with a line break. */
function endsWhole(file: string): boolean {
  if (!fs.existsSync(file)) return true;
  const size = fs.statSync(file).size;
  if (size === 0) return true;
  const last = Buffer.alloc(1);
  const fd = fs.openSync(file, 'r');
  try {
    fs.readSync(fd, last, 0, 1, size - 1);
  } finally {
    fs.closeSync(fd);
  }
  return last[0] === 10;
}
