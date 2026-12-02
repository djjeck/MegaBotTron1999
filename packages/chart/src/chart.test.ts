/**
 * A chart's points and Plot options (bot-os.md D174): a made-up shop's donations per day, counted
 * and not, with their value in ₭.
 */
import * as Plot from '@observablehq/plot';
import { describe, expect, it } from 'vitest';
import {
  chartData,
  chartPlot,
  type ChartShape,
  chartTheme,
  intervalStart,
  MAX_INTERVALS,
  measureText,
  rangesOf,
  rangeStart,
  wallLabel,
  wallTime,
} from './chart.ts';

const at = (d: number, h: number): number => Date.UTC(2026, 10, d, h);
const DONATIONS = [
  { at: at(20, 9), counted: true, amount: 120 },
  { at: at(20, 15), counted: false, amount: 40 },
  // 23:00 UTC is midnight in Rome: the 21st there.
  { at: at(20, 23), counted: true, amount: 60 },
  { at: new Date(at(21, 10)).toISOString(), counted: true, amount: 210 },
  { at: at(23, 11), counted: false, amount: 90 },
  { at: 'not a time', counted: true, amount: 5 },
];
const PER_DAY: ChartShape = {
  show: 'timeseries',
  label: 'Donations per day',
  x: 'at',
  interval: 'day',
  timeZone: 'Europe/Rome',
  stack: true,
  series: 'counted',
  seriesLabels: { true: 'Counted', false: 'Not counted' },
  y: { label: 'Donations' },
  value: { path: 'amount', label: 'Value', unit: '₭' },
};

describe('a chart’s points (D174)', () => {
  it('gathers a time series by day in its zone, by series, counting and summing', () => {
    const d = chartData(PER_DAY, DONATIONS);
    expect(d.series).toEqual(['Counted', 'Not counted']);
    expect(d.points.map((p) => [p.xLabel, p.series, p.y, p.value])).toEqual([
      ['20 Nov', 'Counted', 1, 120],
      ['20 Nov', 'Not counted', 1, 40],
      ['21 Nov', 'Counted', 2, 270],
      ['23 Nov', 'Not counted', 1, 90],
    ]);
    // A day with no donation still shows, as a gap.
    expect(d.xs).toEqual(['20 Nov', '21 Nov', '22 Nov', '23 Nov']);
    expect(d.time).toBe(true);
    expect(d.value).toMatchObject({ reduce: 'sum', unit: '₭' });
  });

  it('makes a series of each measure, and reduces each its own way', () => {
    const d = chartData(
      {
        show: 'chart',
        x: 'player',
        y: [
          'amount',
          { path: 'amount', reduce: 'mean', label: 'Mean' },
          { path: 'amount', reduce: 'min', label: 'Least' },
          { path: 'amount', reduce: 'max', label: 'Most', format: 'percent' },
        ],
      },
      {
        a: { player: 'bob', amount: 10 },
        b: { player: 'alice', amount: 5 },
        c: { player: 'bob', amount: '30' },
        d: { player: 'bob', amount: 'many' },
        e: { amount: 1 },
      }
    );
    expect(d.series).toEqual(['amount', 'Mean', 'Least', 'Most']);
    // Categories as they came.
    expect(d.xs).toEqual(['bob', 'alice']);
    expect(d.points.filter((p) => p.x === 'bob').map((p) => p.y)).toEqual([40, 20, 10, 30]);
    expect(chartData({ show: 'chart', x: 'n' }, 'nothing').points).toEqual([]);
  });

  it('orders numbers, takes one series of rows counted, and a time series of no interval', () => {
    const n = chartData({ show: 'chart', x: 'level' }, [{ level: 3 }, { level: 1 }, { level: 3 }]);
    expect(n.points.map((p) => [p.x, p.y])).toEqual([
      [1, 1],
      [3, 2],
    ]);
    expect(n.series).toEqual(['Rows']);
    const t = chartData({ show: 'timeseries', x: 't', y: 'v' }, [
      { t: at(2, 1), v: 2 },
      { t: at(1, 1), v: 1 },
    ]);
    expect(t.points.map((p) => p.xLabel)).toEqual(['1 Nov 01:00', '2 Nov 01:00']);
  });

  it('keeps wall times and intervals in a zone', () => {
    const t = Date.UTC(2026, 10, 25, 23, 30); // a Wednesday, 00:30 the 26th in Rome
    expect(wallTime(t, 'Europe/Rome')).toBe(Date.UTC(2026, 10, 26, 0, 30));
    expect(intervalStart(t, 'minute', 'UTC')).toBe(Date.UTC(2026, 10, 25, 23, 30));
    expect(intervalStart(t, 'hour', 'UTC')).toBe(Date.UTC(2026, 10, 25, 23));
    expect(intervalStart(t, 'week', 'Europe/Rome')).toBe(Date.UTC(2026, 10, 23));
    expect(intervalStart(t, 'month', 'UTC')).toBe(Date.UTC(2026, 10, 1));
    expect(wallLabel(Date.UTC(2026, 10, 1), 'month')).toBe('Nov 2026');
    expect(wallLabel(Date.UTC(2026, 10, 1, 14), 'hour')).toBe('1 Nov 14:00');
    for (const interval of ['minute', 'hour', 'week', 'month'] as const)
      expect(
        chartData({ show: 'timeseries', x: 't', interval }, [
          { t: at(1, 0) },
          { t: Date.UTC(2027, 1, 1) },
        ]).xs.length
      ).toBeGreaterThan(1);
    const long = chartData({ show: 'timeseries', x: 't', interval: 'minute' }, [
      { t: 0 },
      { t: 10 * 365 * 86_400_000 },
    ]);
    expect(long.xs).toHaveLength(MAX_INTERVALS);
  });

  it('words a measure with its unit', () => {
    expect(measureText(1250, { reduce: 'sum', label: 'v', format: 'number', unit: '₭' })).toBe(
      '1,250 ₭'
    );
    expect(measureText(0.4, { reduce: 'sum', label: 'v', format: 'percent' })).toBe('40%');
  });
});

describe('a chart’s Plot options (D174)', () => {
  const draw = { width: 600, theme: chartTheme(), interactive: true };
  it('stacks bars of a band by day, with a tooltip and whole ticks for counts', () => {
    const o = chartPlot(Plot, PER_DAY, chartData(PER_DAY, DONATIONS), draw);
    expect(o.x).toMatchObject({ type: 'band', domain: ['20 Nov', '21 Nov', '22 Nov', '23 Nov'] });
    expect(o.color).toMatchObject({ domain: ['Counted', 'Not counted'], legend: true });
    const y = o.y as { ticks: number; tickFormat: (n: number) => string };
    expect(y.ticks).toBe(2);
    expect([y.tickFormat(1), y.tickFormat(1.5)]).toEqual(['1', '']);
    expect(o.height).toBe(260);
  });

  it('puts several series of bars side by side, unless stacked', () => {
    const c: ChartShape = { show: 'chart', x: 'p', series: 's' };
    const rows = [
      { p: 'a', s: 'x' },
      { p: 'a', s: 'y' },
    ];
    expect(chartPlot(Plot, c, chartData(c, rows), draw)).toHaveProperty('fx');
  });

  it('draws lines, areas and dots on a time or a number, and renders each', () => {
    const rows = DONATIONS.slice(0, 5);
    for (const mark of ['line', 'area', 'dot'] as const)
      for (const stack of mark === 'area' ? [true, undefined] : [undefined]) {
        const c = {
          ...PER_DAY,
          mark,
          ...(stack === undefined ? { stack: undefined } : {}),
        } as ChartShape;
        const o = chartPlot(Plot, c, chartData(c, rows), { ...draw, interactive: false });
        expect(o.x).toMatchObject({ type: 'utc', ticks: 'day' });
        expect(
          (o.x as { tickFormat: (d: Date) => string }).tickFormat(new Date(Date.UTC(2026, 10, 2)))
        ).toBe('2 Nov');
      }
    const n: ChartShape = {
      show: 'chart',
      x: 'level',
      mark: 'line',
      y: { path: 'v', format: 'percent' },
    };
    const o = chartPlot(Plot, n, chartData(n, [{ level: 1, v: 0.5 }]), draw);
    expect(o.x).toEqual({ label: 'level' });
    expect(o.y).toMatchObject({ percent: true });
  });
});

describe('a time chart’s controls (D219)', () => {
  const NOW = Date.UTC(2026, 10, 30, 12);
  const day = 86_400_000;
  const MARKET = {
    acme: {
      name: 'Acme',
      points: [0, 1, 2, 3, 20, 21].map((d) => ({
        t: NOW - (30 - d) * day,
        value: 100 + d,
        change: d,
        via: 'quote',
      })),
    },
    bolt: { name: 'Bolt', points: [{ t: NOW - 2 * day, value: 7, change: -1, via: 'news' }] },
  };
  const LINES: ChartShape = {
    show: 'timeseries',
    x: 't',
    y: 'value',
    ranges: true,
    each: { points: 'points', label: 'name' },
  };

  it('offers its spans, shows all by default, and leaves out what is before the span chosen', () => {
    expect(rangesOf(LINES)).toEqual(['1d', '1w', '1m', 'all']);
    expect(rangesOf({ ...LINES, ranges: ['1y', '3m'] })).toEqual(['1y', '3m']);
    expect(rangesOf({ show: 'chart', x: 'a' })).toEqual([]);
    const all = chartData(LINES, MARKET, { now: NOW });
    expect(all.series).toEqual(['Acme', 'Bolt']);
    expect(all.domain).toBeUndefined();
    const week = chartData(LINES, MARKET, { now: NOW, range: '1w' });
    expect(week.points.filter((p) => p.gap !== true).map((p) => [p.series, p.y])).toEqual([
      ['Bolt', 7],
    ]);
    expect(week.domain?.map((d) => +d)).toEqual([NOW - 7 * day, NOW]);
    // A span it does not offer: its default, the last offered (all), or the one it names.
    expect(chartData(LINES, MARKET, { now: NOW, range: '1y' }).domain).toBeUndefined();
    expect(chartData({ ...LINES, range: '1d' }, MARKET, { now: NOW }).points).toHaveLength(0);
    expect(rangeStart('1m', NOW)).toBe(Date.UTC(2026, 9, 30, 12));
    expect(rangeStart('3m', NOW)).toBe(Date.UTC(2026, 7, 30, 12));
    expect(rangeStart('1y', NOW)).toBe(Date.UTC(2025, 10, 30, 12));
    expect(rangeStart('all', NOW)).toBeUndefined();
  });

  it('names a record’s series by their keys, renamed, or a list’s by their places', () => {
    const plain: ChartShape = {
      show: 'timeseries',
      x: 't',
      y: 'value',
      each: {},
      seriesLabels: { a: 'Alpha' },
    };
    const d = chartData(plain, { a: [{ t: 1, value: 1 }], b: [{ t: 2, value: 2 }] });
    expect(d.series).toEqual(['Alpha', 'b']);
    expect(chartData(plain, [[{ t: 1, value: 1 }]]).series).toEqual(['0']);
    expect(chartData(plain, 'none').points).toEqual([]);
  });

  it('shows each point’s own fields in its tooltip, and breaks a line where its points stop', () => {
    const d = chartData(LINES, MARKET, { now: NOW });
    const acme = d.points.filter((p) => p.series === 'Acme');
    expect(acme[0]?.more).toEqual(['change: 0', 'via: quote']);
    // Steps of a day, then 17 days: a break.
    expect(acme.filter((p) => p.gap === true)).toHaveLength(1);
    // Its gap in hours: none at 24 hours apart, one at 17 days.
    const g = chartData({ ...LINES, gap: 24 * 20 }, MARKET, { now: NOW });
    expect(g.points.some((p) => p.gap === true)).toBe(false);
    const tip = chartData({ ...LINES, tip: ['via', 'nowhere'] }, MARKET, { now: NOW });
    expect(tip.points[0]?.more).toEqual(['via: quote']);
    // A bar has no line to break.
    expect(
      chartData({ ...LINES, mark: 'bar' }, MARKET, { now: NOW }).points.some((p) => p.gap)
    ).toBe(false);
  });

  it('fills an interval with no row with 0 for a count, breaks it for a mean', () => {
    const rows = [
      { t: Date.UTC(2026, 10, 1, 9), v: 2 },
      { t: Date.UTC(2026, 10, 4, 9), v: 4 },
    ];
    const counted = chartData({ show: 'timeseries', x: 't', interval: 'day', mark: 'line' }, rows);
    expect(counted.points.map((p) => [p.xLabel, p.y])).toEqual([
      ['1 Nov', 1],
      ['2 Nov', 0],
      ['3 Nov', 0],
      ['4 Nov', 1],
    ]);
    const mean = chartData(
      {
        show: 'timeseries',
        x: 't',
        interval: 'day',
        mark: 'area',
        y: { path: 'v', reduce: 'mean' },
      },
      rows
    );
    expect(mean.points.map((p) => p.gap === true)).toEqual([false, true, false]);
    const next = chartData({ show: 'timeseries', x: 't', interval: 'day', mark: 'line' }, [
      { t: Date.UTC(2026, 10, 1, 9) },
      { t: Date.UTC(2026, 10, 2, 9) },
    ]);
    expect(next.points).toHaveLength(2);
  });

  it('plots one measure of several, the others in its tooltip', () => {
    const donations: ChartShape = {
      show: 'timeseries',
      x: 'at',
      interval: 'day',
      timeZone: 'Europe/Rome',
      series: 'counted',
      seriesLabels: { true: 'Counted', false: 'Not counted' },
      stack: true,
      y: [{ path: 'amount', label: 'Amount', unit: '₭' }, { label: 'Items' }],
      pick: true,
    };
    const amount = chartData(donations, DONATIONS);
    expect(amount.y.map((m) => m.label)).toEqual(['Amount']);
    expect(amount.measures.map((m) => m.label)).toEqual(['Amount', 'Items']);
    expect(amount.points.map((p) => [p.xLabel, p.series, p.y, p.more])).toEqual([
      ['20 Nov', 'Counted', 120, ['Items: 1']],
      ['20 Nov', 'Not counted', 40, ['Items: 1']],
      ['21 Nov', 'Counted', 270, ['Items: 2']],
      ['23 Nov', 'Not counted', 90, ['Items: 1']],
    ]);
    const items = chartData(donations, DONATIONS, { measure: 1 });
    expect(items.points.map((p) => p.y)).toEqual([1, 1, 2, 1]);
    expect(items.points[2]?.more).toEqual(['Amount: 270 ₭']);
    // Out of its measures: the nearest.
    expect(chartData(donations, DONATIONS, { measure: 9 }).y[0]?.label).toBe('Items');
  });

  it('hides a series but keeps its colour, draws no legend of its own, and fits a line to its points', () => {
    const d = chartData(LINES, MARKET, { now: NOW });
    const o = chartPlot(Plot, LINES, d, {
      width: 400,
      theme: chartTheme(true),
      interactive: true,
      legend: false,
      hidden: ['Bolt'],
    });
    expect(o.color).toEqual({ domain: ['Acme', 'Bolt'], range: [...chartTheme(true).colors] });
    // No rule at 0: the axis fits the values.
    // A line, its dots and its tip.
    expect(o.marks).toHaveLength(3);
    const week = chartData(LINES, MARKET, { now: NOW, range: '1w' });
    expect(
      chartPlot(Plot, LINES, week, { width: 400, theme: chartTheme(), interactive: true }).x
    ).toMatchObject({
      type: 'utc',
      domain: week.domain,
    });
  });
});
