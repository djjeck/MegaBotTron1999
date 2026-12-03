/**
 * What each node costs (docs/bot-os.md D77, D111), to find the top offenders, a script or a
 * module's plugin alike: each node's time in its handlers (where the core hands it events,
 * messages and timers), a script's worker's CPU and heap and its handlers' calls, since the start,
 * from `GET /status`, which the editor reads already. Each node's own in its panel (`CostLine`),
 * with its share of the whole and whether it is among the top three; all of them in the editor's
 * **Costs** side sheet (`CostTable`), a table sorted by its cost, most first, by any column with a
 * click, the top three marked, each node's name selecting it. A model connector's money over the
 * last 24 hours is beside its time (`own.spend`, D117): what it spent, and its calls. The reads
 * served of it to a page, a view or a panel (`reads`, D172) are in its cost, the core's main
 * thread's time either way, and in a column of their own: how many, their time, their bytes. Its
 * reads of the whole event log (`logScans`, D225), part of that time already, are in a column of
 * their own too, **Log scans**: how many, their time, the longest; its reads over a window
 * (`logReads`) beside them, muted. Its last start (`start`, D226), each phase the core ran of it,
 * in a **Start** column, and its calls to its store (`storeIo`, D226), documents and files, in a
 * **Store I/O** one, each kind on hover; and above the table, how the instance started (`boot.times`
 * of `GET /status`): its whole and its phases. The calls other nodes made of its interface
 * (`called`, D228), a state's queries and actions, in a **Called** column, each caller on hover;
 * its own timers' callbacks (`timers`), part of its handlers' time, on the Cost cell's hover; and
 * above the table, the event loop's delay over the last minute (`eventLoop`), and the event log's
 * index (`eventLog`, D229): its records and memory, and the lines it keeps.
 */
import { useState } from 'react';
import type {
  BootTimes,
  CalledCost,
  DispatchCost,
  EventIndexView,
  LoopDelayView,
  NodeCost,
  PluginControl,
  Spend,
  StartCost,
  StoreIoCost,
} from '#src/ui/api.ts';
import { Icon } from './Icon.tsx';

/** A node's row: its cost, the CPU of its worker or its handlers' time, and the rest. */
export interface CostRow {
  id: string;
  plugin: string;
  state: string;
  runs: string;
  /** What it is ranked by, in ms: a worker's CPU, or its handlers' time; and its reads' (D172). */
  costMs: number;
  calls: number;
  avgMs: number;
  maxMs: number;
  heapMb?: number;
  /** The reads served of it (D172): how many, their time, their answers' bytes. */
  reads: number;
  readMs: number;
  readBytes: number;
  /** Its reads of the whole event log (D225): how many, their time, the longest, records read. */
  scans: number;
  scanMs: number;
  scanMaxMs: number;
  scanRecords: number;
  /** Its reads of the event log over a window (D225): how many, their time. */
  windows: number;
  windowMs: number;
  /** Its last start (D226): its phases' time together, and each. */
  startMs: number;
  start?: StartCost;
  /** Its calls to its store (D226): how many, their time, the longest; and each kind. */
  ioCalls: number;
  ioMs: number;
  ioMaxMs: number;
  io?: StoreIoCost;
  /** The calls other nodes made of its interface (D228): how many, their time, the longest; by whom. */
  calledCalls: number;
  calledMs: number;
  calledMaxMs: number;
  called?: CalledCost;
  /** Its own timers' callbacks (D228), part of its handlers' time. */
  timers?: DispatchCost;
  /** A model connector's money over the last 24 hours (D117). */
  spend?: Spend;
}

/** Each node's row, from its cost as `GET /status` gives it. */
export function costRows(plugins: readonly PluginControl[]): CostRow[] {
  return plugins.map((p) => {
    const c: NodeCost = p.cost ?? { dispatch: { calls: 0, ms: 0, maxMs: 0 } };
    const own = c.own;
    const worker = own?.runs === 'worker';
    const calls = own?.calls ?? c.dispatch.calls;
    const ms = own?.ms ?? c.dispatch.ms;
    return {
      id: p.id,
      plugin: p.plugin,
      state: p.state,
      runs: worker ? 'worker' : 'in process',
      costMs: (worker ? (own.cpuMs ?? 0) : c.dispatch.ms) + (c.reads?.ms ?? 0),
      calls,
      avgMs: calls === 0 ? 0 : ms / calls,
      maxMs: own?.maxMs ?? c.dispatch.maxMs,
      ...(own?.heapBytes === undefined ? {} : { heapMb: own.heapBytes / 2 ** 20 }),
      reads: c.reads?.calls ?? 0,
      readMs: c.reads?.ms ?? 0,
      readBytes: c.reads?.bytes ?? 0,
      scans: c.logScans?.calls ?? 0,
      scanMs: c.logScans?.ms ?? 0,
      scanMaxMs: c.logScans?.maxMs ?? 0,
      scanRecords: c.logScans?.records ?? 0,
      windows: c.logReads?.calls ?? 0,
      windowMs: c.logReads?.ms ?? 0,
      startMs: c.start?.ms ?? 0,
      ...(c.start === undefined ? {} : { start: c.start }),
      ...ioOf(c.storeIo),
      calledCalls: c.called?.calls ?? 0,
      calledMs: c.called?.ms ?? 0,
      calledMaxMs: c.called?.maxMs ?? 0,
      ...(c.called === undefined ? {} : { called: c.called }),
      ...(c.timers === undefined ? {} : { timers: c.timers }),
      ...(own?.spend === undefined ? {} : { spend: own.spend }),
    };
  });
}

/** A node's store calls, all kinds together (D226), and each kind. */
function ioOf(io: StoreIoCost | undefined): Pick<CostRow, 'ioCalls' | 'ioMs' | 'ioMaxMs' | 'io'> {
  const kinds = Object.values(io ?? {});
  return {
    ioCalls: kinds.reduce((t, k) => t + k.calls, 0),
    ioMs: kinds.reduce((t, k) => t + k.ms, 0),
    ioMaxMs: kinds.reduce((t, k) => Math.max(t, k.maxMs), 0),
    ...(io === undefined ? {} : { io }),
  };
}

/** A node's cost among the others': its row, its share of the whole, and whether it is in the top three. */
export interface Ranked {
  row: CostRow;
  share: number;
  top: boolean;
}

/** Each node's row, its share of the whole and whether it is among the top three, by id. */
export function ranking(plugins: readonly PluginControl[]): Map<string, Ranked> {
  const rows = costRows(plugins);
  const total = rows.reduce((t, r) => t + r.costMs, 0);
  const top = new Set(
    [...rows]
      .filter((r) => r.costMs > 0)
      .sort((a, b) => b.costMs - a.costMs)
      .slice(0, 3)
      .map((r) => r.id)
  );
  return new Map(
    rows.map((row) => [
      row.id,
      { row, share: total === 0 ? 0 : row.costMs / total, top: top.has(row.id) },
    ])
  );
}

/** A node's cost, in a line of its panel: what it is ranked by, its share, and its calls. */
export function CostLine({ cost }: { cost: Ranked }) {
  const { row, share, top } = cost;
  return (
    <>
      {top ? (
        <span className="badge failed" title="among the top three">
          top
        </span>
      ) : null}{' '}
      {ms(row.costMs)} {row.runs === 'worker' ? 'of its worker’s CPU' : 'in its handlers'}
      {share === 0 ? null : <span className="muted"> ({Math.round(share * 100)}% of all)</span>}
      <span className="muted small">
        {' '}
        · {row.calls} call{row.calls === 1 ? '' : 's'}, {ms(row.avgMs)} on average, at most{' '}
        {ms(row.maxMs)}
        {row.heapMb === undefined ? '' : ` · ${row.heapMb.toFixed(1)} MB heap`}
        {row.reads === 0 ? '' : ` · ${readsText(row)}`}
        {scansText(row) === '' ? '' : ` · ${scansText(row)}`}
        {row.start === undefined ? '' : ` · started in ${startText(row.start)}`}
        {row.ioCalls === 0 ? '' : ` · its store: ${ioText(row)}`}
        {row.calledCalls === 0 ? '' : ` · called by others: ${calledText(row)}`}
        {row.timers === undefined ? '' : ` · ${timersText(row.timers)}`}; since the start
      </span>
      {row.spend === undefined ? null : (
        <>
          <br />
          <span className="model-cost">
            <Icon name="model" label="spent" />
          </span>{' '}
          {spent(row.spend)} over the last 24 hours
        </>
      )}
    </>
  );
}

/** A node's reads served, in words: `120 reads, 340 ms, 1.2 MB` (D172). */
export function readsText(r: Pick<CostRow, 'reads' | 'readMs' | 'readBytes'>): string {
  return `${r.reads} read${r.reads === 1 ? '' : 's'}, ${ms(r.readMs)}, ${bytes(r.readBytes)}`;
}

/**
 * A node's reads of the whole event log in words (D225): `3 log scans, 1.20 s, at most 410 ms,
 * 90000 records`; and its reads over a window, if any, after it.
 */
export function scansText(
  r: Pick<CostRow, 'scans' | 'scanMs' | 'scanMaxMs' | 'scanRecords' | 'windows' | 'windowMs'>
): string {
  const scans =
    r.scans === 0
      ? ''
      : `${r.scans} log scan${r.scans === 1 ? '' : 's'}, ${ms(r.scanMs)}, at most ${ms(r.scanMaxMs)}, ` +
        `${r.scanRecords} record${r.scanRecords === 1 ? '' : 's'}`;
  const windows =
    r.windows === 0
      ? ''
      : `${r.windows} windowed read${r.windows === 1 ? '' : 's'}, ${ms(r.windowMs)}`;
  return scans === '' ? windows : windows === '' ? scans : `${scans} (and ${windows})`;
}

/**
 * A node's last start in words (D226): `5.20 s: create 1.20 s (0.40 s sync), start 4.00 s`; the
 * phases under a millisecond left out.
 */
export function startText(s: StartCost): string {
  const phases = (['migrate', 'create', 'start', 'ready'] as const).flatMap((p) => {
    const t = s[p];
    if (t === undefined || t.ms < 1) return [];
    const sync = t.ms - t.syncMs >= 1 ? ` (${ms(t.syncMs)} sync)` : '';
    return [`${p} ${ms(t.ms)}${sync}`];
  });
  return phases.length === 0 ? ms(s.ms) : `${ms(s.ms)}: ${phases.join(', ')}`;
}

/** When a node's start began, in words: `at 3.10 s` since the process started (D226). */
export function startedAt(s: StartCost): string {
  const at = s.migrate?.at ?? s.create?.at;
  return at === undefined ? '' : `began ${ms(at)} after the process`;
}

/** A node's store calls in words (D226): `1240 calls, 830 ms, at most 40 ms`. */
export function ioText(r: Pick<CostRow, 'ioCalls' | 'ioMs' | 'ioMaxMs'>): string {
  return `${r.ioCalls} call${r.ioCalls === 1 ? '' : 's'}, ${ms(r.ioMs)}, at most ${ms(r.ioMaxMs)}`;
}

/**
 * Each kind of a node's store calls, a line each, most time first (D226): `files.list: 12 calls,
 * 600 ms, at most 90 ms, 18000 files`.
 */
export function ioDetail(io: StoreIoCost): string {
  return Object.entries(io)
    .sort(([, a], [, b]) => b.ms - a.ms)
    .map(
      ([op, c]) =>
        `${op}: ${c.calls} call${c.calls === 1 ? '' : 's'}, ${ms(c.ms)}, at most ${ms(c.maxMs)}` +
        (c.bytes === undefined ? '' : `, ${bytes(c.bytes)}`) +
        (c.items === undefined ? '' : `, ${c.items} file${c.items === 1 ? '' : 's'}`)
    )
    .join('\n');
}

/** The calls of a node's interface by others in words (D228): `3400 calls, 820 ms, at most 9.0 ms`. */
export function calledText(r: Pick<CostRow, 'calledCalls' | 'calledMs' | 'calledMaxMs'>): string {
  return `${r.calledCalls} call${r.calledCalls === 1 ? '' : 's'}, ${ms(r.calledMs)}, at most ${ms(r.calledMaxMs)}`;
}

/** Each caller of a node's interface, a line each, most time first (D228): `shop: 900 calls, 400 ms, at most 6.0 ms`. */
export function calledDetail(c: CalledCost): string {
  return Object.entries(c.by)
    .sort(([, a], [, b]) => b.ms - a.ms)
    .map(
      ([caller, x]) =>
        `${caller}: ${x.calls} call${x.calls === 1 ? '' : 's'}, ${ms(x.ms)}, at most ${ms(x.maxMs)}`
    )
    .join('\n');
}

/** A node's own timers in words (D228): `its timers: 60 calls, 12.0 ms, at most 1.0 ms`. */
export function timersText(t: DispatchCost): string {
  return `its timers: ${t.calls} call${t.calls === 1 ? '' : 's'}, ${ms(t.ms)}, at most ${ms(t.maxMs)}`;
}

/**
 * The event loop's delay in words (D228): `Event loop, the last minute: half the time 0.20 ms
 * late or less, 99% 12.0 ms, the longest 1.70 s.`; empty without one.
 */
export function loopText(l: LoopDelayView | undefined): string {
  if (l === undefined) return '';
  const span = l.windowMs >= 59_000 ? 'the last minute' : `the last ${ms(l.windowMs)}`;
  return `Event loop, ${span}: half the time ${ms(l.p50)} late or less, 99% ${ms(l.p99)}, the longest ${ms(l.max)}.`;
}

/** Bytes in words: `3.6 MB`, `12 KB`. */
const size = (b: number): string =>
  b >= 1_000_000 ? `${(b / 1_000_000).toFixed(1)} MB` : `${Math.round(b / 1000)} KB`;

/**
 * The event log's index in words (D229): `Event log index: 170940 records of 34 types over 42
 * days, 3.8 MB, its first scan 0.20 s; the lines of 3 types kept, 1.2 MB of 16.8 MB.`; before its
 * first scan, that it has none yet; empty without one.
 */
export function logIndexText(v: EventIndexView | undefined): string {
  if (v === undefined) return '';
  if (!v.built) return 'Event log index: not built yet (at the first read of the log).';
  const scan = v.scanMs === undefined ? '' : `, its first scan ${ms(v.scanMs)}`;
  const kept = `the lines of ${v.cached.types} type${v.cached.types === 1 ? '' : 's'} kept, ${size(v.cached.bytes)} of ${size(v.cached.limit)}`;
  return `Event log index: ${v.records} records of ${v.types} types over ${v.days} days, ${size(v.bytes)}${scan}; ${kept}.`;
}

/**
 * How the instance started in words (D226): `Started in 21.6 s, 0.60 s after the process began:
 * packages 0.40 s, modules 1.20 s, graph 0.10 s, nodes 19.8 s, ready 0.30 s.`; empty before it has.
 */
export function bootText(t: BootTimes | undefined): string {
  if (t?.ms === undefined) return '';
  const phases = (['packages', 'modules', 'graph', 'nodes', 'ready'] as const).flatMap((p) => {
    const v = t[p];
    return v === undefined ? [] : [`${p} ${ms(v)}`];
  });
  return `Started in ${ms(t.ms)}, ${ms(t.at)} after the process began: ${phases.join(', ')}.`;
}

/** A size in words: `512 B`, `3.4 kB`, `1.2 MB`. */
export const bytes = (v: number): string =>
  v < 1000 ? `${v} B` : v < 1e6 ? `${(v / 1000).toFixed(1)} kB` : `${(v / 1e6).toFixed(1)} MB`;

/** A model's money in words: `$0.42, 14 calls`, and the calls of no price, whose cost is unknown. */
export function spent(s: Spend): string {
  const usd = s.usd === 0 ? '$0' : s.usd < 0.01 ? `$${s.usd.toFixed(4)}` : `$${s.usd.toFixed(2)}`;
  const calls = `${s.calls} call${s.calls === 1 ? '' : 's'}`;
  return `${usd}, ${calls}${s.unpriced === 0 ? '' : ` (${s.unpriced} of no price, cost unknown)`}`;
}

type Key = Exclude<
  keyof CostRow,
  | 'state'
  | 'start'
  | 'io'
  | 'ioCalls'
  | 'ioMaxMs'
  | 'called'
  | 'calledCalls'
  | 'calledMaxMs'
  | 'timers'
>;
const COLUMNS: { key: Key; title: string; help: string }[] = [
  { key: 'id', title: 'Node', help: 'The node, and its plugin' },
  { key: 'runs', title: 'Runs', help: 'In a worker thread of its own (a script), or in process' },
  {
    key: 'costMs',
    title: 'Cost',
    help: 'A script’s CPU time running its own code, in its worker; otherwise the time in its handlers, as the core hands it events, messages and timers; and the time of the reads served of it',
  },
  {
    key: 'readMs',
    title: 'Reads',
    help: 'The reads served of it to a page, a view or a panel: how many, their time, their answers’ size',
  },
  {
    key: 'scanMs',
    title: 'Log scans',
    help: 'Its reads of the whole event log (ctx.events.read from its first day): how many, their time, the longest, the records read; part of its cost already. Fine once, as a backfill at its start; anywhere else, state that should be a fold (D224). Its reads over a window after them',
  },
  {
    key: 'startMs',
    title: 'Start',
    help: 'Its last start: each phase the core ran of it (its store’s migrations, its create, start and ready), their time awaited and, where it differs, the main thread’s part; the next nodes’ starts waited on it. On hover, when it began',
  },
  {
    key: 'ioMs',
    title: 'Store I/O',
    help: 'Its calls to its store, documents and files: how many, their time (the main thread’s), the longest; each kind on hover',
  },
  {
    key: 'calledMs',
    title: 'Called',
    help: 'The calls other nodes made of its interface (a state’s queries, its actions): how many, their time (the main thread’s, on the caller’s turn, part of the caller’s cost already), the longest; each caller on hover. Many calls here: a caller that asks once per item, or recomputes on every tick',
  },
  { key: 'calls', title: 'Calls', help: 'Its handlers’ calls' },
  { key: 'avgMs', title: 'Avg', help: 'A call’s time, on average' },
  { key: 'maxMs', title: 'Max', help: 'The longest call' },
  { key: 'heapMb', title: 'Heap', help: 'A worker’s heap in use' },
  { key: 'spend', title: 'Spent', help: 'A model’s money over the last 24 hours, and its calls' },
];

export const ms = (v: number): string =>
  v === 0
    ? '0'
    : v < 1
      ? `${v.toFixed(2)} ms`
      : v < 1000
        ? `${v.toFixed(1)} ms`
        : `${(v / 1000).toFixed(2)} s`;

/** The nodes by cost, most first, sortable by any column; a node's name selects it. */
export function CostTable(props: {
  plugins: readonly PluginControl[];
  select: (id: string) => void;
  /** How the instance started (D226), from `GET /status`. */
  boot?: BootTimes;
  /** The event loop's delay over a recent window (D228), from `GET /status`. */
  eventLoop?: LoopDelayView;
  /** The event log's index (D229), from `GET /status`. */
  eventLog?: EventIndexView;
}) {
  const [sort, setSort] = useState<{ key: Key; down: boolean }>({ key: 'costMs', down: true });
  const ranked = ranking(props.plugins);
  const rows = [...ranked.values()].map((r) => r.row);
  if (rows.length === 0) return <p className="muted">No node runs.</p>;
  rows.sort((a, b) => {
    const x = sort.key === 'spend' ? a.spend?.usd : a[sort.key];
    const y = sort.key === 'spend' ? b.spend?.usd : b[sort.key];
    const order =
      typeof x === 'string' || typeof y === 'string'
        ? String(x ?? '').localeCompare(String(y ?? ''))
        : (x ?? -1) - (y ?? -1);
    return sort.down ? -order : order;
  });
  return (
    <div className="resources">
      <p className="muted small">
        Since the start. A script’s cost is the CPU its worker spent running its code; any other
        node’s, the time its handlers take as the core hands it events, messages and timers; each
        adds the time of the reads served of it to pages and views. Log scans are its reads of the
        whole event log, part of that time: once at its start is a backfill, more is state that
        should be a fold. The top three are marked.
      </p>
      {bootText(props.boot) === '' ? null : <p className="small">{bootText(props.boot)}</p>}
      {loopText(props.eventLoop) === '' ? null : (
        <p className="small">{loopText(props.eventLoop)}</p>
      )}
      {logIndexText(props.eventLog) === '' ? null : (
        <p className="small">{logIndexText(props.eventLog)}</p>
      )}
      <div className="table-scroll">
        <table aria-label="nodes by cost">
          <thead>
            <tr>
              {COLUMNS.map((c) => {
                const on = sort.key === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    title={c.help}
                    aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'}
                  >
                    <button
                      type="button"
                      className="link"
                      onClick={() =>
                        setSort({
                          key: c.key,
                          down: on ? !sort.down : c.key !== 'id' && c.key !== 'runs',
                        })
                      }
                    >
                      {c.title}
                      {on ? (sort.down ? ' ▾' : ' ▴') : ''}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const { share, top } = ranked.get(r.id) as Ranked;
              return (
                <tr key={r.id} className={top ? 'top-cost' : undefined}>
                  <td>
                    {top ? (
                      <span className="badge failed" title="among the top three">
                        top
                      </span>
                    ) : null}{' '}
                    <button
                      type="button"
                      className="link"
                      title={`Select ${r.id}`}
                      onClick={() => props.select(r.id)}
                    >
                      <code>{r.id}</code>
                    </button>{' '}
                    <span className="muted small">{r.plugin}</span>
                    {r.state === 'running' ? null : (
                      <span className="muted small"> ({r.state})</span>
                    )}
                  </td>
                  <td>{r.runs}</td>
                  <td title={r.timers === undefined ? undefined : timersText(r.timers)}>
                    <span className="cost-bar" aria-hidden="true">
                      <span style={{ width: `${Math.round(share * 100)}%` }} />
                    </span>{' '}
                    {ms(r.costMs)}
                    {share === 0 ? null : (
                      <span className="muted small"> {Math.round(share * 100)}%</span>
                    )}
                  </td>
                  <td>{r.reads === 0 ? '' : readsText(r)}</td>
                  <td>{scansText(r)}</td>
                  <td title={r.start === undefined ? undefined : startedAt(r.start)}>
                    {r.start === undefined ? '' : startText(r.start)}
                  </td>
                  <td title={r.io === undefined ? undefined : ioDetail(r.io)}>
                    {r.ioCalls === 0 ? '' : ioText(r)}
                  </td>
                  <td title={r.called === undefined ? undefined : calledDetail(r.called)}>
                    {r.calledCalls === 0 ? '' : calledText(r)}
                  </td>
                  <td>{r.calls}</td>
                  <td>{ms(r.avgMs)}</td>
                  <td>{ms(r.maxMs)}</td>
                  <td>{r.heapMb === undefined ? '' : `${r.heapMb.toFixed(1)} MB`}</td>
                  <td>{r.spend === undefined ? '' : spent(r.spend)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
