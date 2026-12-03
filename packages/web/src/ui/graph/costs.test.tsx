// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PluginControl } from '#src/ui/api.ts';
import type { Ranked } from './Costs.tsx';
import {
  bootText,
  bytes,
  calledDetail,
  calledText,
  CostLine,
  costRows,
  CostTable,
  ioDetail,
  ioText,
  logIndexText,
  loopText,
  ranking,
  readsText,
  scansText,
  startedAt,
  startText,
  timersText,
} from './Costs.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const node = (id: string, cost?: PluginControl['cost'], state = 'running'): PluginControl => ({
  id,
  plugin: id === 'examine' ? 'script' : id,
  description: id,
  kinds: ['stats'],
  state,
  settings: {},
  reads: [],
  actions: [],
  ...(cost === undefined ? {} : { cost }),
});

const PLUGINS = [
  node('quest', { dispatch: { calls: 100, ms: 12, maxMs: 0.5 } }),
  node('tg', { dispatch: { calls: 40, ms: 0.4, maxMs: 0.05 } }),
  node('examine', {
    dispatch: { calls: 10, ms: 0.1, maxMs: 0.02 },
    own: {
      runs: 'worker',
      calls: 10,
      errors: 0,
      ms: 50,
      maxMs: 9,
      cpuMs: 1500,
      heapBytes: 8 * 2 ** 20,
    },
  }),
  node('quiet', undefined, 'disabled'),
  node('slow', { dispatch: { calls: 1, ms: 2500, maxMs: 2500 } }),
];

describe('the reads served of a node (D172)', () => {
  it('adds their time to its cost, and shows them in a column and its line', () => {
    const plugins = [
      node('shop', {
        dispatch: { calls: 2, ms: 1, maxMs: 1 },
        reads: { calls: 120, ms: 3000, maxMs: 90, bytes: 1_250_000 },
      }),
      node('quest', { dispatch: { calls: 100, ms: 12, maxMs: 0.5 } }),
    ];
    const rows = costRows(plugins);
    expect(rows[0]).toMatchObject({ costMs: 3001, reads: 120, readMs: 3000, readBytes: 1_250_000 });
    expect(readsText({ reads: 1, readMs: 0.5, readBytes: 512 })).toBe('1 read, 0.50 ms, 512 B');
    render(<CostTable plugins={plugins} select={() => {}} />);
    const table = screen.getByRole('table', { name: 'nodes by cost' });
    expect(table.textContent).toContain('120 reads, 3.00 s, 1.3 MB');
    fireEvent.click(within(table).getByRole('button', { name: 'Reads' }));
    expect(within(table).getAllByRole('row')[1]?.querySelector('code')?.textContent).toBe('shop');
    cleanup();
    render(<CostLine cost={ranking(plugins).get('shop') as Ranked} />);
    expect(document.body.textContent).toContain('120 reads, 3.00 s, 1.3 MB');
    expect(bytes(3400)).toBe('3.4 kB');
  });
});

describe('the reads of the whole event log (D225)', () => {
  it('shows them in a column and the line, apart from the reads over a window, adding no time', () => {
    const plugins = [
      node('tally', {
        dispatch: { calls: 3, ms: 900, maxMs: 400 },
        logScans: { calls: 2, ms: 800, maxMs: 410, records: 90_000 },
        logReads: { calls: 1, ms: 5, maxMs: 5, records: 30 },
      }),
      node('digest', {
        dispatch: { calls: 1, ms: 6, maxMs: 6 },
        logReads: { calls: 1, ms: 5, maxMs: 5, records: 1 },
      }),
      node('quest', { dispatch: { calls: 100, ms: 12, maxMs: 0.5 } }),
    ];
    const rows = costRows(plugins);
    expect(rows[0]).toMatchObject({
      costMs: 900,
      scans: 2,
      scanMs: 800,
      scanMaxMs: 410,
      scanRecords: 90_000,
      windows: 1,
      windowMs: 5,
    });
    const text =
      '2 log scans, 800.0 ms, at most 410.0 ms, 90000 records (and 1 windowed read, 5.0 ms)';
    expect(scansText(rows[0]!)).toBe(text);
    expect(scansText({ ...rows[0]!, scans: 1, scanRecords: 1, windows: 0 })).toBe(
      '1 log scan, 800.0 ms, at most 410.0 ms, 1 record'
    );
    expect(scansText(rows[1]!)).toBe('1 windowed read, 5.0 ms');
    expect(scansText(rows[2]!)).toBe('');
    render(<CostTable plugins={plugins} select={() => {}} />);
    const table = screen.getByRole('table', { name: 'nodes by cost' });
    expect(table.textContent).toContain(text);
    fireEvent.click(within(table).getByRole('button', { name: 'Log scans' }));
    expect(within(table).getAllByRole('row')[1]?.querySelector('code')?.textContent).toBe('tally');
    cleanup();
    render(<CostLine cost={ranking(plugins).get('tally') as Ranked} />);
    expect(document.body.textContent).toContain(text);
    cleanup();
    render(<CostLine cost={ranking(plugins).get('quest') as Ranked} />);
    expect(document.body.textContent).not.toContain('log scan');
  });
});

describe('the nodes by cost (D77)', () => {
  it('ranks a worker by its CPU, any other by its handlers’ time', () => {
    const rows = costRows(PLUGINS);
    expect(rows.find((r) => r.id === 'examine')).toEqual({
      id: 'examine',
      plugin: 'script',
      state: 'running',
      runs: 'worker',
      costMs: 1500,
      calls: 10,
      avgMs: 5,
      maxMs: 9,
      heapMb: 8,
      reads: 0,
      readMs: 0,
      readBytes: 0,
      scans: 0,
      scanMs: 0,
      scanMaxMs: 0,
      scanRecords: 0,
      windows: 0,
      windowMs: 0,
      startMs: 0,
      ioCalls: 0,
      ioMs: 0,
      ioMaxMs: 0,
      calledCalls: 0,
      calledMs: 0,
      calledMaxMs: 0,
    });
    expect(rows.find((r) => r.id === 'quiet')).toMatchObject({ costMs: 0, calls: 0, avgMs: 0 });
  });

  it('lists them most costly first, the top three marked, sorted by any column', () => {
    const select = vi.fn();
    render(<CostTable plugins={PLUGINS} select={select} />);
    const table = screen.getByRole('table', { name: 'nodes by cost' });
    const ids = () =>
      within(table)
        .getAllByRole('row')
        .slice(1)
        .map((r) => r.querySelector('code')?.textContent);
    expect(ids()).toEqual(['slow', 'examine', 'quest', 'tg', 'quiet']);
    expect(within(table).getAllByText('top')).toHaveLength(3);
    expect(table.textContent).toContain('2.50 s');
    expect(table.textContent).toContain('8.0 MB');
    fireEvent.click(within(table).getByRole('button', { name: 'Calls' }));
    expect(ids()).toEqual(['quest', 'tg', 'examine', 'slow', 'quiet']);
    fireEvent.click(within(table).getByRole('button', { name: /Calls/u }));
    expect(ids()[0]).toBe('quiet');
    fireEvent.click(within(table).getByRole('button', { name: 'Node' }));
    expect(ids()).toEqual(['examine', 'quest', 'quiet', 'slow', 'tg']);
    fireEvent.click(within(table).getByRole('button', { name: 'Heap' }));
    expect(ids()[0]).toBe('examine');
    // A node's name selects it, on the map.
    fireEvent.click(within(table).getByRole('button', { name: 'quest' }));
    expect(select).toHaveBeenCalledWith('quest');
  });

  it('says a node’s cost in a line: its share, its rank and its calls', () => {
    const ranked = ranking(PLUGINS);
    render(<CostLine cost={ranked.get('examine')!} />);
    expect(screen.getByText('top')).toBeDefined();
    expect(document.body.textContent).toContain('1.50 s of its worker’s CPU');
    expect(document.body.textContent).toContain('(37% of all)');
    expect(document.body.textContent).toContain('10 calls, 5.0 ms on average, at most 9.0 ms');
    expect(document.body.textContent).toContain('8.0 MB heap');
    cleanup();
    render(<CostLine cost={ranked.get('quiet')!} />);
    expect(screen.queryByText('top')).toBeNull();
    expect(document.body.textContent).toContain('0 in its handlers');
    expect(document.body.textContent).not.toContain('% of all');
    cleanup();
    render(<CostLine cost={ranked.get('slow')!} />);
    expect(document.body.textContent).toContain('1 call,');
  });

  it('says so when no node runs, and marks none when none costs', () => {
    render(<CostTable plugins={[]} select={vi.fn()} />);
    expect(screen.getByText('No node runs.')).toBeDefined();
    cleanup();
    render(
      <CostTable
        plugins={[node('a', { dispatch: { calls: 0, ms: 0, maxMs: 0 } })]}
        select={vi.fn()}
      />
    );
    const table = screen.getByRole('table', { name: 'nodes by cost' });
    expect(within(table).queryByText('top')).toBeNull();
  });
});

describe('a node’s start and its store calls (D226)', () => {
  const start = {
    ms: 5200.5,
    migrate: { at: 3100, ms: 0.5, syncMs: 0.5 },
    create: { at: 3100.5, ms: 1200, syncMs: 400 },
    start: { at: 4300.5, ms: 4000, syncMs: 3999.5 },
  };
  const storeIo = {
    read: { calls: 40, ms: 20, maxMs: 2 },
    'files.list': { calls: 12, ms: 600, maxMs: 90, items: 18_000 },
    'files.write': { calls: 1, ms: 30, maxMs: 30, bytes: 2_000_000 },
  };
  const plugins = [
    node('art', { dispatch: { calls: 1, ms: 1, maxMs: 1 }, start, storeIo }),
    node('quest', { dispatch: { calls: 100, ms: 12, maxMs: 0.5 }, start: { ms: 0.2 } }),
  ];

  it('says each in words', () => {
    expect(startText(start)).toBe('5.20 s: create 1.20 s (400.0 ms sync), start 4.00 s');
    expect(startText({ ms: 0.2 })).toBe('0.20 ms');
    expect(startedAt(start)).toBe('began 3.10 s after the process');
    expect(startedAt({ ms: 0, create: { at: 2, ms: 0, syncMs: 0 } })).toBe(
      'began 2.0 ms after the process'
    );
    expect(startedAt({ ms: 0 })).toBe('');
    const [row] = costRows(plugins);
    expect(row).toMatchObject({ startMs: 5200.5, ioCalls: 53, ioMs: 650, ioMaxMs: 90 });
    expect(ioText(row!)).toBe('53 calls, 650.0 ms, at most 90.0 ms');
    expect(ioText({ ioCalls: 1, ioMs: 1, ioMaxMs: 1 })).toBe('1 call, 1.0 ms, at most 1.0 ms');
    expect(ioDetail(storeIo).split('\n')).toEqual([
      'files.list: 12 calls, 600.0 ms, at most 90.0 ms, 18000 files',
      'files.write: 1 call, 30.0 ms, at most 30.0 ms, 2.0 MB',
      'read: 40 calls, 20.0 ms, at most 2.0 ms',
    ]);
    expect(ioDetail({ 'files.list': { calls: 1, ms: 1, maxMs: 1, items: 1 } })).toContain('1 file');
    expect(costRows([node('none')])[0]).toMatchObject({ startMs: 0, ioCalls: 0, ioMaxMs: 0 });
  });

  it('shows them in columns of their own and in the line, and how the instance started', () => {
    const times = { at: 600, packages: 400, graph: 100, nodes: 19_800, ready: 300, ms: 21_600 };
    expect(bootText(times)).toBe(
      'Started in 21.60 s, 600.0 ms after the process began: packages 400.0 ms, graph 100.0 ms, nodes 19.80 s, ready 300.0 ms.'
    );
    expect(bootText({ at: 600 })).toBe('');
    expect(bootText(undefined)).toBe('');
    render(<CostTable plugins={plugins} select={() => {}} boot={times} />);
    expect(document.body.textContent).toContain('Started in 21.60 s');
    const table = screen.getByRole('table', { name: 'nodes by cost' });
    expect(table.textContent).toContain('5.20 s: create 1.20 s (400.0 ms sync), start 4.00 s');
    expect(table.textContent).toContain('53 calls, 650.0 ms, at most 90.0 ms');
    expect(within(table).getByTitle(/^files\.list: 12 calls/u)).toBeDefined();
    expect(within(table).getByTitle('began 3.10 s after the process')).toBeDefined();
    fireEvent.click(within(table).getByRole('button', { name: 'Start' }));
    expect(within(table).getAllByRole('row')[1]?.querySelector('code')?.textContent).toBe('art');
    fireEvent.click(within(table).getByRole('button', { name: 'Store I/O' }));
    expect(within(table).getAllByRole('row')[1]?.querySelector('code')?.textContent).toBe('art');
    cleanup();
    render(<CostTable plugins={plugins} select={() => {}} />);
    expect(document.body.textContent).not.toContain('Started in');
    cleanup();
    render(<CostLine cost={ranking(plugins).get('art') as Ranked} />);
    expect(document.body.textContent).toContain('started in 5.20 s: create');
    expect(document.body.textContent).toContain('its store: 53 calls');
    cleanup();
    render(<CostLine cost={ranking([node('bare')]).get('bare') as Ranked} />);
    expect(document.body.textContent).not.toContain('started in');
    expect(document.body.textContent).not.toContain('its store');
  });
});

describe('the calls of a node by others, its timers and the event loop (D228)', () => {
  const called = {
    calls: 3400,
    ms: 820,
    maxMs: 9,
    by: {
      shop: { calls: 900, ms: 400, maxMs: 6 },
      market: { calls: 2500, ms: 420, maxMs: 9 },
    },
  };
  const timers = { calls: 60, ms: 12, maxMs: 1 };
  const plugins = [
    node('state', { dispatch: { calls: 10, ms: 1, maxMs: 1 }, called }),
    node('shop', { dispatch: { calls: 70, ms: 15, maxMs: 1 }, timers }),
  ];
  const loop = { p50: 0.2, p99: 12, max: 1700, mean: 1, windowMs: 60_000 };

  it('says each in words', () => {
    const [row] = costRows(plugins);
    expect(row).toMatchObject({ calledCalls: 3400, calledMs: 820, calledMaxMs: 9 });
    expect(calledText(row!)).toBe('3400 calls, 820.0 ms, at most 9.0 ms');
    expect(calledText({ calledCalls: 1, calledMs: 1, calledMaxMs: 1 })).toBe(
      '1 call, 1.0 ms, at most 1.0 ms'
    );
    expect(calledDetail(called).split('\n')).toEqual([
      'market: 2500 calls, 420.0 ms, at most 9.0 ms',
      'shop: 900 calls, 400.0 ms, at most 6.0 ms',
    ]);
    expect(calledDetail({ ...called, by: { a: { calls: 1, ms: 1, maxMs: 1 } } })).toBe(
      'a: 1 call, 1.0 ms, at most 1.0 ms'
    );
    expect(timersText(timers)).toBe('its timers: 60 calls, 12.0 ms, at most 1.0 ms');
    expect(timersText({ calls: 1, ms: 1, maxMs: 1 })).toBe(
      'its timers: 1 call, 1.0 ms, at most 1.0 ms'
    );
    expect(loopText(loop)).toBe(
      'Event loop, the last minute: half the time 0.20 ms late or less, 99% 12.0 ms, the longest 1.70 s.'
    );
    expect(loopText({ ...loop, windowMs: 20_000 })).toContain('the last 20.00 s');
    expect(loopText(undefined)).toBe('');
    expect(costRows([node('none')])[0]).toMatchObject({ calledCalls: 0, calledMs: 0 });
  });

  it('says the event log’s index above the table (D229)', () => {
    const index = {
      built: true,
      scanMs: 200,
      records: 170_940,
      types: 34,
      days: 42,
      bytes: 3_800_000,
      cached: { types: 1, bytes: 20_000, limit: 16_777_216 },
    };
    expect(logIndexText(index)).toBe(
      'Event log index: 170940 records of 34 types over 42 days, 3.8 MB, its first scan 200.0 ms; the lines of 1 type kept, 20 KB of 16.8 MB.'
    );
    const { scanMs: _, ...unscanned } = index;
    expect(logIndexText({ ...unscanned, cached: { ...index.cached, types: 2 } })).toContain(
      'over 42 days, 3.8 MB; the lines of 2 types kept'
    );
    expect(logIndexText({ ...index, built: false })).toContain('not built yet');
    expect(logIndexText(undefined)).toBe('');
    render(<CostTable plugins={plugins} select={() => {}} eventLog={index} />);
    expect(document.body.textContent).toContain('Event log index: 170940 records');
  });

  it('shows the calls in a column, the timers on hover and the event loop above the table', () => {
    render(<CostTable plugins={plugins} select={() => {}} eventLoop={loop} />);
    expect(document.body.textContent).toContain('Event loop, the last minute');
    const table = screen.getByRole('table', { name: 'nodes by cost' });
    expect(table.textContent).toContain('3400 calls, 820.0 ms, at most 9.0 ms');
    expect(within(table).getByTitle(/^market: 2500 calls/u)).toBeDefined();
    expect(within(table).getByTitle(timersText(timers))).toBeDefined();
    fireEvent.click(within(table).getByRole('button', { name: 'Called' }));
    expect(within(table).getAllByRole('row')[1]?.querySelector('code')?.textContent).toBe('state');
    cleanup();
    render(<CostTable plugins={plugins} select={() => {}} />);
    expect(document.body.textContent).not.toContain('Event loop');
    cleanup();
    render(<CostLine cost={ranking(plugins).get('state') as Ranked} />);
    expect(document.body.textContent).toContain('called by others: 3400 calls');
    cleanup();
    render(<CostLine cost={ranking(plugins).get('shop') as Ranked} />);
    expect(document.body.textContent).toContain('its timers: 60 calls');
    expect(document.body.textContent).not.toContain('called by others');
  });
});
