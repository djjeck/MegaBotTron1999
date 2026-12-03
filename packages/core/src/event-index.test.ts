import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VirtualClock } from './clock.ts';
import { Core } from './core.ts';
import { parse } from './event-index.ts';
import { EventLog, type LogCursor, type LogEntry, type LogTail } from './event-log.ts';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'core-index-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

const DAY = 86_400_000;
const T = Date.UTC(2026, 10, 10);
const fileOf = (day: string): string => path.join(dir, `events-${day}.jsonl`);
const days = (): string[] =>
  fs
    .readdirSync(dir)
    .flatMap((f) => /^events-(.+)\.jsonl$/u.exec(f)?.[1] ?? [])
    .sort();

/** The log as it was read before its index: every line of every day file in range parsed. */
function reference(since: number, until: number, match?: (t: string) => boolean): LogEntry[] {
  const out: LogEntry[] = [];
  // The day files from `since`'s day to `until`'s (those there: the loop over every day is long).
  for (const name of days()) {
    const day = Date.parse(`${name}T00:00:00Z`);
    if (day < since - (since % DAY) || day > until) continue;
    const file = fileOf(name);
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const r = parse(line);
      if (r !== undefined && r.t >= since && r.t <= until && (match?.(r.type) ?? true)) out.push(r);
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** A cursor's tail as it was read before: each day's bytes after it, merged by time. */
function referenceAfter(cursor: LogCursor, match?: (t: string) => boolean): LogTail {
  const next: LogCursor = { ...cursor };
  const lists = days().map((day) => {
    const bytes = fs.readFileSync(fileOf(day));
    const from = Math.min(cursor[day] ?? 0, bytes.length);
    next[day] = from;
    const out: LogTail['entries'] = [];
    let start = from;
    for (let nl = bytes.indexOf(10, start); nl >= 0; nl = bytes.indexOf(10, start)) {
      const r = parse(bytes.subarray(start, nl).toString('utf8'));
      start = nl + 1;
      next[day] = start;
      if (r !== undefined && (match?.(r.type) ?? true))
        out.push({ entry: r, at: { day, end: start } });
    }
    return out;
  });
  const entries: LogTail['entries'] = [];
  const heads = lists.map(() => 0);
  for (;;) {
    let best = -1;
    lists.forEach((l, d) => {
      const n = l[heads[d] as number];
      const b = best < 0 ? undefined : lists[best]?.[heads[best] as number];
      if (n !== undefined && (b === undefined || n.entry.t < b.entry.t)) best = d;
    });
    if (best < 0) return { entries, cursor: next };
    entries.push(lists[best]?.[heads[best] as number] as LogTail['entries'][number]);
    heads[best] = (heads[best] as number) + 1;
  }
}

/** A made-up log: days of records of a few types, some late (an old time), some not records. */
function synthetic(log: EventLog, n: number, seed = 1): void {
  let s = seed;
  const rnd = (): number => (s = (s * 1_103_515_245 + 12_345) % 2_147_483_648) / 2_147_483_648;
  const types = ['game.move', 'game.win', 'irc.line', 'core.power', 'quest.gain'];
  for (let i = 0; i < n; i++) {
    const t = T + Math.floor(rnd() * 4 * DAY) - (rnd() < 0.1 ? DAY : 0);
    log.write({
      type: types[Math.floor(rnd() * types.length)] as string,
      t,
      i,
      text: 'x'.repeat(i % 50),
    });
  }
  // Ties in time, a half line cut by a crash, lines that are no records.
  log.write({ type: 'game.move', t: T + 5, i: -1 });
  log.write({ type: 'game.move', t: T + 5, i: -2 });
  fs.appendFileSync(fileOf('2026-11-10'), '{"type":"game.half"\n{"type":1,"t":2}\n\nnot json\n');
}

const windows: [number, number][] = [
  [0, Number.MAX_SAFE_INTEGER],
  [T, T + DAY],
  [T + DAY / 2, T + 2 * DAY + 3],
  [T - DAY, T - 1],
  [T + 5, T + 5],
  [T + 10 * DAY, T + 11 * DAY],
];
const matches: (((t: string) => boolean) | undefined)[] = [
  undefined,
  (t) => t === 'game.win',
  (t) => t.startsWith('game.'),
  (t) => t === 'nothing.here',
];

describe('the event log’s index (bot-os.md D229)', () => {
  it('reads what the files hold, as they were read before: windows, types, namespaces', () => {
    const writer = new EventLog(dir);
    synthetic(writer, 600);
    const log = new EventLog(dir);
    expect(log.index().built).toBe(false);
    for (const [since, until] of windows)
      for (const match of matches)
        expect(log.recordsSince(since, until, match)).toEqual(reference(since, until, match));
    const view = log.index();
    expect(view).toMatchObject({ built: true, types: 5, days: 5 });
    expect(view.records).toBe(602);
    expect(view.bytes).toBeGreaterThanOrEqual(602 * 22);
    expect(view.scanMs).toBeGreaterThanOrEqual(0);
  });

  it('reads after a cursor as before, of the types asked, the cursor past everything', () => {
    const log = new EventLog(dir);
    synthetic(log, 300);
    for (const match of matches) expect(log.after({}, match)).toEqual(referenceAfter({}, match));
    const mid = log.after({}).cursor;
    synthetic(log, 100, 7);
    for (const match of matches) expect(log.after(mid, match)).toEqual(referenceAfter(mid, match));
    // A cursor past a file's end (a file put back shorter) reads nothing of it.
    const far = Object.fromEntries(days().map((d) => [d, 10 ** 9]));
    expect(log.after(far)).toEqual(referenceAfter(far));
  });

  it('takes the log’s own writes once built, a new day, an old one, a late time', () => {
    const log = new EventLog(dir);
    synthetic(log, 200);
    const match = (t: string): boolean => t === 'quest.gain';
    expect(log.recordsSince(0, Number.MAX_SAFE_INTEGER, match)).toEqual(
      reference(0, Number.MAX_SAFE_INTEGER, match)
    );
    // Read whole, and small: its lines are kept.
    expect(log.index().cached.types).toBe(1);
    const before = log.index().records;
    log.write({ type: 'quest.gain', t: T + 3 * DAY + 1, amount: 2 });
    log.write({ type: 'quest.gain', t: T + 9 * DAY, amount: 3 });
    log.write({ type: 'quest.gain', t: T - 3 * DAY, amount: 4 });
    expect(log.index().records).toBe(before + 3);
    for (const [since, until] of windows)
      expect(log.recordsSince(since, until, match)).toEqual(reference(since, until, match));
    expect(log.after({}, match)).toEqual(referenceAfter({}, match));
    // In order again (sorted at the read), and kept again once read whole.
    expect(log.index().cached.types).toBe(1);
    log.write({ type: 'quest.gain', t: T + 20 * DAY, amount: 5 });
    expect(log.index().cached.bytes).toBeGreaterThan(0);
    expect(log.recordsSince(0, Number.MAX_SAFE_INTEGER, match)).toEqual(
      reference(0, Number.MAX_SAFE_INTEGER, match)
    );
  });

  it('follows the files changed by another hand: appended, put back shorter, rewritten, removed', () => {
    const log = new EventLog(dir);
    synthetic(log, 200);
    const all = (): void => {
      for (const [since, until] of windows)
        for (const match of matches)
          expect(log.recordsSince(since, until, match)).toEqual(reference(since, until, match));
      expect(log.after({})).toEqual(referenceAfter({}));
    };
    all();
    const file = fileOf('2026-11-11');
    // Appended by another process, a line not ended yet at the end: read once it is.
    fs.appendFileSync(
      file,
      `${JSON.stringify({ type: 'game.win', t: T + DAY + 9 })}\n{"type":"game.win","t":`
    );
    all();
    fs.appendFileSync(file, `${T + DAY + 10}}\n`);
    all();
    expect(log.recordsSince(T + DAY + 10, T + DAY + 10)).toHaveLength(1);
    // Put back shorter (a backup).
    const lines = fs.readFileSync(file, 'utf8').split('\n');
    fs.writeFileSync(file, `${lines.slice(0, 5).join('\n')}\n`);
    all();
    // Rewritten longer, the index's last line end no longer one.
    fs.writeFileSync(file, `x${lines.join('\n')}`);
    all();
    // Rewritten the same size.
    const same = fs.readFileSync(file, 'utf8').replace('game.', 'gamE.');
    fs.writeFileSync(file, same);
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5000));
    all();
    // Removed.
    fs.rmSync(file);
    all();
    // The log writes after another hand: the next read finds it.
    fs.appendFileSync(
      fileOf('2026-11-12'),
      `${JSON.stringify({ type: 'irc.line', t: T + 2 * DAY })}\n`
    );
    log.write({ type: 'irc.line', t: T + 2 * DAY + 1 });
    all();
  });

  it('keeps the lines of the types read whole, the oldest used dropped past its bound', () => {
    const writer = new EventLog(dir);
    const types = ['t0.x', 't1.x', 't2.x', 't3.x', 't4.x'];
    for (const type of types)
      for (let i = 0; i < 20; i++) writer.write({ type, t: T + 10 + i, pad: 'x'.repeat(10) });
    writer.write({ type: 'big.x', t: T, pad: 'x'.repeat(1000) });
    // Each small type's lines, a fifth of the file but the big one's line.
    const big = JSON.stringify({ type: 'big.x', t: T, pad: 'x'.repeat(1000) }).length;
    const each = (fs.statSync(fileOf('2026-11-10')).size - big - 1 - 100) / 5;
    const log = new EventLog(dir, { cacheBytes: 4 * each + 10 });
    const of = (type: string) => (t: string) => t === type;
    log.recordsSince(T, T + 15, of('t0.x'));
    // A window: nothing kept.
    expect(log.index().cached.types).toBe(0);
    for (const type of ['t0.x', 't1.x', 't2.x', 't3.x', 'big.x'])
      log.recordsSince(0, T + 100, of(type));
    // The big one is past a quarter of the bound: never kept.
    expect(log.index().cached).toMatchObject({ types: 4, bytes: 4 * each });
    // Used again: t1.x is the oldest used now, dropped for t4.x.
    log.recordsSince(0, T + 100, of('t0.x'));
    log.recordsSince(0, T + 100, of('t4.x'));
    expect(log.index().cached).toMatchObject({ types: 4, bytes: 4 * each });
    log.write({ type: 't1.x', t: T + 50, pad: 'x'.repeat(10) });
    log.write({ type: 't0.x', t: T + 50, pad: 'x'.repeat(10) });
    log.write({ type: 't4.x', t: T + 1, pad: 'x'.repeat(10) });
    expect(log.index().cached.types).toBe(3);
    for (const [since, until] of windows)
      for (const type of [...types, 'big.x'])
        expect(log.recordsSince(since, until, of(type))).toEqual(reference(since, until, of(type)));
    // A file changed under kept lines drops them.
    fs.rmSync(fileOf('2026-11-10'));
    expect(log.recordsSince(0, T + 100)).toEqual([]);
    expect(log.index()).toMatchObject({ records: 0, types: 0, cached: { types: 0, bytes: 0 } });
  });

  it('hands each reader records of its own', () => {
    const log = new EventLog(dir);
    log.write({ type: 'a.one', t: T, list: [1] });
    const first = log.recordsSince(0, T, () => true);
    (first[0]?.['list'] as number[]).push(2);
    expect(log.recordsSince(0, T, () => true)).toEqual([{ type: 'a.one', t: T, list: [1] }]);
  });

  it('is in GET /status, built or not, for a log that has one', () => {
    const log = new EventLog(dir);
    log.write({ type: 'a.one', t: T });
    const core = new Core({ clock: new VirtualClock(0), events: log });
    expect(core.controls.status().eventLog).toMatchObject({ built: false, records: 0 });
    log.recordsSince(0, T);
    expect(core.controls.status().eventLog).toMatchObject({ built: true, records: 1, days: 1 });
    expect(new Core({ clock: new VirtualClock(0) }).controls.status().eventLog).toBeUndefined();
  });
});
