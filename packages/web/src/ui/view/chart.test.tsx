// @vitest-environment happy-dom
/** A view's chart (bot-os.md D174), drawn by Plot in the page's colours, as wide as its card. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import Chart from './Chart.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ROWS = [
  { at: Date.UTC(2026, 10, 20, 9), counted: true, amount: 120 },
  { at: Date.UTC(2026, 10, 21, 9), counted: false, amount: 40 },
];

describe('Chart', () => {
  it('draws its points with a legend for several series, in the palette when the view sets none', async () => {
    render(
      <Chart
        chart={{
          show: 'timeseries',
          label: 'Donations per day',
          x: 'at',
          interval: 'day',
          series: 'counted',
          seriesLabels: { true: 'Counted', false: 'Not counted' },
          stack: true,
          value: { path: 'amount', label: 'Value', unit: '₭' },
        }}
        value={ROWS}
        empty="No donation yet"
      />
    );
    const figure = screen.getByRole('figure', { name: 'Donations per day' });
    await waitFor(() => expect(figure.querySelector('svg')).not.toBeNull());
    expect(figure.textContent).toContain('Not counted');
    expect(figure.innerHTML).toContain('#2563eb');
  });

  it('says it is empty with no row, and follows the dark scheme', async () => {
    const listeners: (() => void)[] = [];
    let dark = false;
    vi.stubGlobal('matchMedia', () => ({
      get matches() {
        return dark;
      },
      addEventListener: (_: string, f: () => void) => listeners.push(f),
      removeEventListener: () => {},
    }));
    const { rerender } = render(
      <Chart chart={{ show: 'chart', x: 'a' }} value={[]} empty="None" />
    );
    expect(screen.getByText('None')).toBeDefined();
    rerender(<Chart chart={{ show: 'chart', x: 'a' }} value={[{ a: 'x' }]} empty="None" />);
    const figure = screen.getByRole('figure', { name: 'chart' });
    await waitFor(() => expect(figure.querySelector('svg')).not.toBeNull());
    dark = true;
    listeners.forEach((f) => f());
    await waitFor(() => expect(figure.innerHTML).toContain('#60a5fa'));
  });
});

describe('a time chart’s controls (D219)', () => {
  const now = Date.now();
  const hours = (h: number): number => now - h * 3_600_000;
  // A made-up market: each company's value at each update, one line each.
  const MARKET = {
    acme: {
      name: 'Acme',
      points: [
        { t: new Date(hours(24 * 20)).toISOString(), value: 101, via: 'quote' },
        { t: new Date(hours(3)).toISOString(), value: 104, via: 'quote' },
        { t: new Date(hours(2)).toISOString(), value: 103, via: 'news' },
      ],
    },
    bolt: {
      name: 'Bolt',
      points: [{ t: new Date(hours(24 * 10)).toISOString(), value: 7, via: 'quote' }],
    },
  };

  it('shows a span, picks a measure, and hides a series with its legend', async () => {
    render(
      <Chart
        chart={{
          show: 'timeseries',
          label: 'Market',
          x: 't',
          y: ['value', { path: 'value', reduce: 'max', label: 'Highest' }],
          pick: true,
          ranges: true,
          range: '1w',
          each: { points: 'points', label: 'name' },
        }}
        value={MARKET}
        empty="No update yet"
      />
    );
    const figure = screen.getByRole('figure', { name: 'Market' });
    const spans = within(figure).getByRole('group', { name: 'span shown' });
    expect(within(spans).getByRole('button', { name: '1 week' }).getAttribute('aria-pressed')).toBe(
      'true'
    );
    await waitFor(() => expect(figure.querySelector('svg')).not.toBeNull());
    // A week: Acme's last two updates; Bolt's is older.
    expect(within(figure).queryByRole('button', { name: 'Bolt' })).toBeNull();
    fireEvent.click(within(spans).getByRole('button', { name: 'All' }));
    const bolt = await within(figure).findByRole('button', { name: 'Bolt' });
    expect(bolt.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(bolt);
    expect(bolt.getAttribute('aria-pressed')).toBe('false');
    expect(bolt.title).toBe('Show Bolt');
    fireEvent.click(within(figure).getByRole('button', { name: 'Acme' }));
    // Every series hidden: nothing drawn, its words said.
    await within(figure).findByText('No update yet');
    fireEvent.click(bolt);
    await waitFor(() => expect(figure.querySelector('svg')).not.toBeNull());
    const measure = within(figure).getByRole('combobox', { name: 'measure plotted' });
    fireEvent.change(measure, { target: { value: '1' } });
    expect((measure as HTMLSelectElement).value).toBe('1');
    fireEvent.click(within(figure).getByRole('button', { name: 'Acme' }));
    fireEvent.click(within(spans).getByRole('button', { name: '1 day' }));
    await waitFor(() => expect(figure.querySelector('svg')).not.toBeNull());
  });

  it('says a span is empty', () => {
    render(
      <Chart
        chart={{
          show: 'timeseries',
          label: 'Old',
          x: 't',
          y: 'value',
          ranges: ['1d', 'all'],
          range: '1d',
        }}
        value={[{ t: hours(24 * 40), value: 1 }]}
        empty="None"
      />
    );
    expect(screen.getByText('Nothing within 1 day')).toBeDefined();
  });
});

describe('the chart’s hover tip (D174)', () => {
  it('draws its box in the card’s surface, on Plot’s SVG itself, so that its text shows in the dark', () => {
    // Plot draws the tip's box in --plot-background (white unless told, set by its own sheet on the
    // SVG) and its text in the page's colour: light text on a white box in the dark scheme.
    const css = fs.readFileSync(path.join(import.meta.dirname, '../styles.css'), 'utf8');
    const rule = /\.chart svg \{([^}]*)\}/u.exec(css)?.[1] ?? '';
    expect(rule).toContain('--plot-background: var(--view-surface, var(--bg));');
  });
});
