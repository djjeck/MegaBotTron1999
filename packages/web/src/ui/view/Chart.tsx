/**
 * A chart and a time series (docs/bot-os.md D174), drawn by Observable Plot: this module is a chunk
 * of its own (`ViewPage.tsx`, the state viewer and the widgets' `Chart` load it lazily), so that
 * only a page with a chart loads Plot. Its points and Plot's options are `@megabottron1999/chart`'s,
 * the same a picture for the owner's chat is drawn from. Its text and axes take the page's colour
 * (`currentColor`), and its series the view's colours (`--view-chart-1` … `--view-chart-8`, light
 * and dark, D175), drawn again when the scheme changes; its width is its card's, drawn again as
 * that changes; each point's tooltip on hover.
 *
 * Its controls (D219), above it, each only when it has a choice to offer: the span shown (`ranges`:
 * a day, a week, a month, all), the measure plotted (`pick`, of several `y`), and its legend, one
 * button per series that hides or shows it, its colour kept. It is drawn again with each change of
 * its value, as the page reads it again (D173).
 */
import type { ChartShape, Range } from '@megabottron1999/chart/chart.ts';
import {
  CHART_COLORS,
  CHART_COLORS_DARK,
  chartData,
  chartPlot,
  rangesOf,
} from '@megabottron1999/chart/chart.ts';
import * as Plot from '@observablehq/plot';
import { useEffect, useMemo, useRef, useState } from 'react';

/** The page's dark scheme, as the browser says, followed as it changes. */
function useDark(): boolean {
  const query = (): MediaQueryList | undefined =>
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: dark)')
      : undefined;
  const [dark, setDark] = useState(() => query()?.matches === true);
  useEffect(() => {
    const q = query();
    if (q === undefined) return undefined;
    const changed = (): void => setDark(q.matches);
    q.addEventListener('change', changed);
    return () => q.removeEventListener('change', changed);
  }, []);
  return dark;
}

/** The view's series colours: its `--view-chart-<n>` tokens, else the palette. */
function colours(el: HTMLElement, dark: boolean): string[] {
  const style = getComputedStyle(el);
  const fallback = dark ? CHART_COLORS_DARK : CHART_COLORS;
  return fallback.map((c, i) => style.getPropertyValue(`--view-chart-${i + 1}`).trim() || c);
}

/** A span's name on its button. */
const RANGE_WORDS: Readonly<Record<Range, string>> = {
  '1d': '1 day',
  '1w': '1 week',
  '1m': '1 month',
  '3m': '3 months',
  '1y': '1 year',
  all: 'All',
};

/** What a chart is drawn from: its shape, its value (rows, or series with `each`), its empty text. */
export interface ChartProps {
  chart: ChartShape;
  value: unknown;
  empty: string;
}

export default function Chart(props: ChartProps) {
  const { chart, value } = props;
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const dark = useDark();
  const ranges = rangesOf(chart);
  const [range, setRange] = useState<Range | undefined>();
  const [measure, setMeasure] = useState(0);
  const [hidden, setHidden] = useState<readonly string[]>([]);
  const data = useMemo(
    () => chartData(chart, value, { range, measure, now: Date.now() }),
    [chart, value, range, measure]
  );
  const shownRange =
    ranges.length === 0
      ? undefined
      : range !== undefined && ranges.includes(range)
        ? range
        : chart.show === 'timeseries' && chart.range !== undefined
          ? chart.range
          : ranges.at(-1);
  const [palette, setPalette] = useState<string[]>([...CHART_COLORS]);
  useEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    const measureIt = (): void => setWidth(Math.floor(el.getBoundingClientRect().width));
    measureIt();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(measureIt);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const drawn = data.points.some((p) => p.gap !== true && !hidden.includes(p.series));
  useEffect(() => {
    const el = box.current;
    if (el === null) return undefined;
    const colors = colours(el, dark);
    setPalette(colors);
    if (!drawn) {
      el.replaceChildren();
      return undefined;
    }
    const svg = Plot.plot(
      chartPlot(Plot, chart, data, {
        width: Math.max(width, 240),
        theme: { colors, text: 'currentColor', background: 'transparent', font: 'inherit' },
        interactive: true,
        // Its own legend, below, whose buttons hide a series (D219).
        legend: false,
        hidden,
      })
    );
    el.replaceChildren(svg);
    return () => svg.remove();
  }, [chart, data, width, dark, hidden, drawn]);
  const several = data.series.length > 1;
  const picking = chart.pick === true && data.measures.length > 1;
  const name = chart.label ?? 'chart';
  return (
    <div className="chart" role="figure" aria-label={name}>
      {ranges.length === 0 && !picking ? null : (
        <div className="chart-controls">
          {ranges.length === 0 ? null : (
            <div className="segmented" role="group" aria-label="span shown">
              {ranges.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={r === shownRange}
                  className={r === shownRange ? 'on' : undefined}
                  onClick={() => setRange(r)}
                >
                  {RANGE_WORDS[r]}
                </button>
              ))}
            </div>
          )}
          {picking ? (
            <label className="chart-measure">
              <span className="muted small">Plot</span>{' '}
              <select
                aria-label="measure plotted"
                value={String(measure)}
                onChange={(e) => setMeasure(Number(e.target.value))}
              >
                {data.measures.map((m, i) => (
                  <option key={m.label} value={String(i)}>
                    {m.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>
      )}
      {drawn ? null : (
        <p className="muted">
          {data.points.length === 0 && shownRange !== undefined && shownRange !== 'all'
            ? `Nothing within ${RANGE_WORDS[shownRange].toLowerCase()}`
            : props.empty}
        </p>
      )}
      <div ref={box} className="chart-plot" />
      {several ? (
        <div className="chart-legend" role="group" aria-label="series">
          {data.series.map((s, i) => {
            const off = hidden.includes(s);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={!off}
                className={off ? 'off' : undefined}
                title={off ? `Show ${s}` : `Hide ${s}`}
                onClick={() => setHidden((was) => (off ? was.filter((h) => h !== s) : [...was, s]))}
              >
                <span
                  className="chart-swatch"
                  aria-hidden="true"
                  style={{ background: palette[i % palette.length] }}
                />
                {s}
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
