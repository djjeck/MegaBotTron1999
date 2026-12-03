/**
 * The event log's index (docs/bot-os.md D229): where each record of each type sits in the day
 * files, so that a read of some types reads and parses only theirs.
 *
 * - **Built lazily**, by one scan of every day file at the first read that needs it, never at boot;
 *   then kept up to date by each read, which looks at every day file's size, time and inode (a
 *   `stat` each) and reads only what was appended since (a file put back shorter or rewritten is
 *   read again from its start), and by the log's own writes, which add their record without
 *   reading anything.
 * - **Per type, a column** sorted by time (then day, then place in the file): each record's time,
 *   day, offset and length, in typed arrays, 22 bytes a record: a window is two binary searches.
 * - **The lines of the types read lately** kept, by an LRU bounded in bytes, so that a small type
 *   read often is not read from the files again; a type is kept only once it is read, and only if
 *   its lines fit a quarter of the bound. Lines, not records: each read parses its own, so that no
 *   reader gets an object another one holds.
 *
 * A record's order, the lines read and those skipped are the log's as before: whole lines only (a
 * line not ended yet is indexed once it is), one cut by a crash or not a record passed.
 */
import fs from 'node:fs';
import path from 'node:path';

/** A record as the log holds it. */
export interface LogEntry {
  type: string;
  t: number;
  [field: string]: unknown;
}

/** A day file's name, and its day. */
export const DAY_FILE = /^events-(\d{4}-\d{2}-\d{2})\.jsonl$/u;
export const DAY_MS = 86_400_000;

/** Which types a read wants: all of them without one. */
export type TypeMatch = (type: string) => boolean;

/** The index as `GET /status` gives it (`eventLog`, D229), to watch it grow with the log. */
export interface EventIndexView {
  /** Whether its first scan has run: at the first read that needs it. */
  built: boolean;
  /** How long that scan took, in ms, once it has. */
  scanMs?: number;
  records: number;
  types: number;
  days: number;
  /** Its columns' arrays, in bytes, their room to grow included. */
  bytes: number;
  /** The lines kept of the types read lately: how many types, their bytes, and the bound. */
  cached: { types: number; bytes: number; limit: number };
}

/** A line of the log as a record; undefined for an empty line, or one cut short by a crash. */
export function parse(line: string): LogEntry | undefined {
  if (line === '') return undefined;
  let r: { type?: unknown; t?: unknown } & Record<string, unknown>;
  try {
    r = JSON.parse(line) as typeof r;
  } catch {
    // A line cut short by a crash: the rest of the log still counts.
    return undefined;
  }
  return typeof r.type === 'string' && typeof r.t === 'number'
    ? { ...r, type: r.type, t: r.t }
    : undefined;
}

/** Bytes a record takes in a column: its time and offset (8 each), length (4) and day (2). */
const SLOT = 22;
/** How far apart two lines of a day may be and still be read in one go. */
const GAP = 64 * 1024;
/** The most read in one go, scanning a file or reading lines. */
const CHUNK = 4 * 1024 * 1024;

/** One type's records, sorted by time, then day, then offset (once `sort` has run). */
class Column {
  n = 0;
  /** Whether its records are in order: a late record, or a scan, may leave them out of it. */
  sorted = true;
  /** The bytes of its lines. */
  bytes = 0;
  t = new Float64Array(4);
  day = new Uint16Array(4);
  off = new Float64Array(4);
  len = new Uint32Array(4);

  /** Adds a record at the end; whether the column is still in order. */
  push(t: number, day: number, off: number, len: number, names: readonly string[]): boolean {
    if (this.n === this.t.length) this.resize(this.n + Math.max(4, this.n >> 1));
    const i = this.n++;
    this.t[i] = t;
    this.day[i] = day;
    this.off[i] = off;
    this.len[i] = len;
    this.bytes += len;
    if (i > 0 && this.compare(i - 1, i, names) > 0) this.sorted = false;
    return this.sorted;
  }

  compare(a: number, b: number, names: readonly string[]): number {
    const ta = this.t[a] as number;
    const tb = this.t[b] as number;
    if (ta !== tb) return ta - tb;
    const da = names[this.day[a] as number] as string;
    const db = names[this.day[b] as number] as string;
    if (da !== db) return da < db ? -1 : 1;
    return (this.off[a] as number) - (this.off[b] as number);
  }

  sort(names: readonly string[]): void {
    if (this.sorted) return;
    const order = new Uint32Array(this.n).map((_, i) => i);
    order.sort((a, b) => this.compare(a, b, names));
    this.gather(order);
    this.sorted = true;
  }

  /** Drops the records of a day; whether there were any. */
  dropDay(day: number): boolean {
    const keep: number[] = [];
    for (let i = 0; i < this.n; i++) if (this.day[i] !== day) keep.push(i);
    if (keep.length === this.n) return false;
    this.gather(Uint32Array.from(keep));
    return true;
  }

  /** The first record at or after `t` (sorted). */
  lower(t: number): number {
    let lo = 0;
    let hi = this.n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((this.t[mid] as number) < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  /** Gives back the room to grow: after the first scan, whose columns stay as they are. */
  trim(): void {
    if (this.t.length > this.n) this.resize(Math.max(4, this.n));
  }

  get capacity(): number {
    return this.t.length;
  }

  private gather(order: Uint32Array): void {
    const n = order.length;
    const t = new Float64Array(Math.max(4, n));
    const day = new Uint16Array(t.length);
    const off = new Float64Array(t.length);
    const len = new Uint32Array(t.length);
    let bytes = 0;
    order.forEach((from, to) => {
      t[to] = this.t[from] as number;
      day[to] = this.day[from] as number;
      off[to] = this.off[from] as number;
      len[to] = this.len[from] as number;
      bytes += this.len[from] as number;
    });
    Object.assign(this, { t, day, off, len, n, bytes });
  }

  private resize(capacity: number): void {
    const grow = <A extends Float64Array | Uint16Array | Uint32Array>(a: A, b: A): A => {
      b.set(a.subarray(0, this.n));
      return b;
    };
    this.t = grow(this.t, new Float64Array(capacity));
    this.day = grow(this.day, new Uint16Array(capacity));
    this.off = grow(this.off, new Float64Array(capacity));
    this.len = grow(this.len, new Uint32Array(capacity));
  }
}

/** What the index knows of a day file. */
interface DayState {
  id: number;
  /** The end of its last whole line indexed: where the next scan of it starts. */
  end: number;
  /** Its size, time and inode as last seen: any change, and it is looked at again. */
  size: number;
  mtimeMs: number;
  ino: number;
}

/** A type's lines kept, aligned with its column, and their bytes. */
interface Kept {
  lines: string[];
  bytes: number;
}

/** A record to read: its type, its column and place in it, and where it sits. */
interface Pick {
  type: string;
  col: Column;
  i: number;
  t: number;
  day: number;
  off: number;
  len: number;
}

const pickOf = (type: string, col: Column, i: number): Pick => ({
  type,
  col,
  i,
  t: col.t[i] as number,
  day: col.day[i] as number,
  off: col.off[i] as number,
  len: col.len[i] as number,
});

/** What the index finds after a cursor: each day's records, in order, and the cursor past them. */
export interface IndexTail {
  days: { day: string; entries: { entry: LogEntry; end: number }[] }[];
  cursor: Record<string, number>;
}

export interface EventIndexOptions {
  /** The bound of the lines kept, in bytes: 16 MiB by default. */
  cacheBytes?: number;
}

export class EventIndex {
  private readonly dir: string;
  private readonly limit: number;
  private built = false;
  private scanMs: number | undefined;
  /** Each day's id, and each id's day: ids are never reused, so a column's stay true. */
  private readonly ids = new Map<string, number>();
  private readonly names: string[] = [];
  private readonly starts: number[] = [];
  private readonly days = new Map<string, DayState>();
  private readonly columns = new Map<string, Column>();
  /** The lines of the types read lately, each aligned with its column: the oldest used first. */
  private readonly cache = new Map<string, Kept>();
  private cacheBytes = 0;

  constructor(dir: string, options: EventIndexOptions = {}) {
    this.dir = dir;
    this.limit = options.cacheBytes ?? 16 * 1024 * 1024;
  }

  /** Every record of the types matched from `since` to `until`, in time order. */
  records(since: number, until: number, match?: TypeMatch): LogEntry[] {
    this.sync();
    // The days read are those from `since`'s to `until`'s, as the files were read before.
    const first = since - (since % DAY_MS);
    const picks: Pick[] = [];
    for (const [type, col] of this.matched(match))
      for (let i = col.lower(since); i < col.n && (col.t[i] as number) <= until; i++) {
        const start = this.starts[col.day[i] as number] as number;
        if (start >= first && start <= until) picks.push(pickOf(type, col, i));
      }
    picks.sort((a, b) => {
      if (a.t !== b.t) return a.t - b.t;
      if (a.day !== b.day)
        return (this.names[a.day] as string) < (this.names[b.day] as string) ? -1 : 1;
      return a.off - b.off;
    });
    return this.load(picks).filter((r) => r !== undefined);
  }

  /**
   * The records of the types matched written after a cursor (bot-os.md D72): each day's from the
   * cursor's place in it (its length if the file is shorter), in the order written, with where
   * each ends; and each day's place after its last whole line.
   */
  after(cursor: Readonly<Record<string, number>>, match?: TypeMatch): IndexTail {
    this.sync();
    const next = { ...cursor };
    const from = new Map<number, number>();
    for (const [day, state] of this.days) {
      const f = Math.min(cursor[day] ?? 0, state.size);
      from.set(state.id, f);
      next[day] = Math.max(f, state.end);
    }
    const picks: Pick[] = [];
    for (const [type, col] of this.matched(match))
      for (let i = 0; i < col.n; i++)
        if ((col.off[i] as number) >= (from.get(col.day[i] as number) as number))
          picks.push(pickOf(type, col, i));
    // Each day's in the order written, the days in order.
    picks.sort((a, b) =>
      a.day === b.day
        ? a.off - b.off
        : (this.names[a.day] as string) < (this.names[b.day] as string)
          ? -1
          : 1
    );
    const records = this.load(picks);
    const days: IndexTail['days'] = [];
    picks.forEach((p, k) => {
      const entry = records[k];
      if (entry === undefined) return;
      const day = this.names[p.day] as string;
      let last = days.at(-1);
      if (last?.day !== day) days.push((last = { day, entries: [] }));
      last.entries.push({ entry, end: p.off + p.len + 1 });
    });
    return { days, cursor: next };
  }

  /**
   * A record the log has just appended, its line at `start` of its day's file, which is now as
   * `stat` says: added at once if the index holds the file up to `start`; otherwise the next read
   * finds it. Nothing before the first scan.
   */
  wrote(day: string, start: number, json: string, stat: fs.Stats): void {
    if (!this.built) return;
    const known = this.days.get(day);
    const ok =
      known === undefined
        ? start === 0
        : known.ino === stat.ino && known.size === start && known.end === start;
    const r = parse(json);
    if (!ok || r === undefined) return;
    const state = known ?? this.dayState(day);
    this.add(r, state.id, start, Buffer.byteLength(json), json);
    Object.assign(state, {
      end: stat.size,
      size: stat.size,
      mtimeMs: stat.mtimeMs,
      ino: stat.ino,
    });
  }

  view(): EventIndexView {
    let records = 0;
    let bytes = 0;
    for (const col of this.columns.values()) {
      records += col.n;
      bytes += col.capacity * SLOT;
    }
    return {
      built: this.built,
      ...(this.scanMs === undefined ? {} : { scanMs: this.scanMs }),
      records,
      types: this.columns.size,
      days: this.days.size,
      bytes,
      cached: { types: this.cache.size, bytes: this.cacheBytes, limit: this.limit },
    };
  }

  /** The columns of the types matched, each sorted. */
  private matched(match: TypeMatch | undefined): [string, Column][] {
    const out = [...this.columns].filter(([type]) => match === undefined || match(type));
    for (const [type, col] of out) {
      if (col.sorted) continue;
      // Its kept lines follow its old order: dropped.
      this.evict(type);
      col.sort(this.names);
    }
    return out;
  }

  /** Brings the index up to the files: the first scan, then what changed since. */
  private sync(): void {
    const begin = performance.now();
    const seen = new Set<string>();
    for (const f of fs.readdirSync(this.dir)) {
      const day = DAY_FILE.exec(f)?.[1];
      if (day === undefined) continue;
      seen.add(day);
      this.syncDay(day, fs.statSync(path.join(this.dir, f)));
    }
    for (const day of [...this.days.keys()]) if (!seen.has(day)) this.dropDay(day);
    if (!this.built) {
      for (const col of this.columns.values()) col.trim();
      this.built = true;
      this.scanMs = performance.now() - begin;
    }
  }

  private syncDay(day: string, st: fs.Stats): void {
    const known = this.days.get(day);
    if (
      known !== undefined &&
      known.ino === st.ino &&
      known.size === st.size &&
      known.mtimeMs === st.mtimeMs
    )
      return;
    const file = path.join(this.dir, `events-${day}.jsonl`);
    // Grown (or a line not ended yet cut back), the same file, and still a line's end where the
    // index left it: read from there. Otherwise (put back, rewritten): read it again whole.
    const grown =
      known !== undefined &&
      known.ino === st.ino &&
      st.size >= known.end &&
      st.size !== known.size &&
      (known.end === 0 || byteAt(file, known.end - 1) === 10);
    if (!grown && known !== undefined) this.dropDay(day);
    const state = grown && known !== undefined ? known : this.dayState(day);
    state.end = this.scan(file, state.id, state.end, st.size);
    Object.assign(state, { size: st.size, mtimeMs: st.mtimeMs, ino: st.ino });
  }

  private dayState(day: string): DayState {
    let id = this.ids.get(day);
    if (id === undefined) {
      id = this.names.length;
      this.ids.set(day, id);
      this.names.push(day);
      this.starts.push(Date.parse(`${day}T00:00:00Z`));
    }
    const state: DayState = { id, end: 0, size: 0, mtimeMs: 0, ino: 0 };
    this.days.set(day, state);
    return state;
  }

  /** Indexes a file's whole lines from `from` to `size`; the end of the last one. */
  private scan(file: string, day: number, from: number, size: number): number {
    let end = from;
    const fd = fs.openSync(file, 'r');
    try {
      let carry = Buffer.alloc(0);
      for (let pos = from; pos < size;) {
        const chunk = Buffer.alloc(Math.min(CHUNK, size - pos));
        const got = fs.readSync(fd, chunk, 0, chunk.length, pos);
        if (got === 0) break;
        const base = pos - carry.length;
        pos += got;
        const data =
          carry.length === 0
            ? chunk.subarray(0, got)
            : Buffer.concat([carry, chunk.subarray(0, got)]);
        let start = 0;
        for (let nl = data.indexOf(10); nl >= 0; nl = data.indexOf(10, start)) {
          const line = data.toString('utf8', start, nl);
          const r = parse(line);
          if (r !== undefined) this.add(r, day, base + start, nl - start, line);
          start = nl + 1;
          end = base + start;
        }
        carry = Buffer.from(data.subarray(start));
      }
    } finally {
      fs.closeSync(fd);
    }
    return end;
  }

  private add(r: LogEntry, day: number, off: number, len: number, line: string): void {
    let col = this.columns.get(r.type);
    if (col === undefined) this.columns.set(r.type, (col = new Column()));
    const inOrder = col.push(r.t, day, off, len, this.names);
    const kept = this.cache.get(r.type);
    if (kept === undefined) return;
    if (!inOrder) this.evict(r.type);
    else {
      kept.lines.push(line);
      kept.bytes += len;
      this.cacheBytes += len;
    }
  }

  private dropDay(day: string): void {
    const state = this.days.get(day) as DayState;
    this.days.delete(day);
    for (const [type, col] of [...this.columns]) {
      if (!col.dropDay(state.id)) continue;
      this.evict(type);
      if (col.n === 0) this.columns.delete(type);
    }
  }

  private evict(type: string): void {
    const kept = this.cache.get(type);
    if (kept === undefined) return;
    this.cache.delete(type);
    this.cacheBytes -= kept.bytes;
  }

  /**
   * The records picked, in their order (undefined for a line that no longer parses: its file
   * changed since): from the kept lines of a type kept, the type kept now if it fits; the others
   * read from the files, the lines close together in one read.
   */
  private load(picks: readonly Pick[]): (LogEntry | undefined)[] {
    const lines: (string | undefined)[] = Array.from({ length: picks.length });
    const counts = new Map<string, number>();
    for (const p of picks) counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
    for (const type of counts.keys()) {
      const kept = this.cache.get(type);
      if (kept === undefined) continue;
      // The most recently used goes last.
      this.cache.delete(type);
      this.cache.set(type, kept);
    }
    const toRead: number[] = [];
    picks.forEach((pick, k) => {
      const kept = this.cache.get(pick.type);
      if (kept === undefined) toRead.push(k);
      else lines[k] = kept.lines[pick.i];
    });
    const read = this.readLines(toRead.map((k) => picks[k] as Pick));
    toRead.forEach((k, j) => {
      lines[k] = read[j];
    });
    // A type read whole, and small enough, is kept from what was just read.
    for (const [type, count] of counts) {
      const col = this.columns.get(type) as Column;
      if (this.cache.has(type) || count !== col.n || col.bytes > this.limit / 4) continue;
      const all: string[] = Array.from({ length: col.n });
      picks.forEach((p, k) => {
        if (p.type === type) all[p.i] = lines[k] as string;
      });
      if (all.every((l) => l !== undefined)) this.keep(type, { lines: all, bytes: col.bytes });
    }
    return lines.map((l) => (l === undefined ? undefined : parse(l)));
  }

  /** Keeps a type's lines, the oldest used dropped until they fit. */
  private keep(type: string, kept: Kept): void {
    for (const [old] of this.cache) {
      if (this.cacheBytes + kept.bytes <= this.limit) break;
      this.evict(old);
    }
    this.cache.set(type, kept);
    this.cacheBytes += kept.bytes;
  }

  /** The lines of the picks, read from their files: undefined for one that is gone. */
  private readLines(picks: readonly Pick[]): (string | undefined)[] {
    const out: (string | undefined)[] = Array.from({ length: picks.length });
    const byDay = new Map<number, number[]>();
    picks.forEach((p, k) => {
      const list = byDay.get(p.day) ?? [];
      byDay.set(p.day, list);
      list.push(k);
    });
    const at = (k: number): Pick => picks[k] as Pick;
    for (const [day, ks] of byDay) {
      const file = path.join(this.dir, `events-${this.names[day] as string}.jsonl`);
      ks.sort((a, b) => at(a).off - at(b).off);
      const fd = fs.openSync(file, 'r');
      try {
        // Lines close together read in one go, up to a chunk.
        for (let s = 0; s < ks.length;) {
          const begin = at(ks[s] as number).off;
          let e = s;
          let stop = begin + at(ks[s] as number).len;
          while (e + 1 < ks.length) {
            const next = at(ks[e + 1] as number);
            if (next.off - stop > GAP || next.off + next.len - begin > CHUNK) break;
            e++;
            stop = Math.max(stop, next.off + next.len);
          }
          const buf = Buffer.alloc(stop - begin);
          const got = fs.readSync(fd, buf, 0, buf.length, begin);
          for (let j = s; j <= e; j++) {
            const { off, len } = at(ks[j] as number);
            if (off - begin + len <= got)
              out[ks[j] as number] = buf.toString('utf8', off - begin, off - begin + len);
          }
          s = e + 1;
        }
      } finally {
        fs.closeSync(fd);
      }
    }
    return out;
  }
}

/** A file's byte at `pos`, or undefined past its end. */
function byteAt(file: string, pos: number): number | undefined {
  const b = Buffer.alloc(1);
  const fd = fs.openSync(file, 'r');
  try {
    return fs.readSync(fd, b, 0, 1, pos) === 1 ? b[0] : undefined;
  } finally {
    fs.closeSync(fd);
  }
}
