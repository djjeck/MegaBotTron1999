// @vitest-environment happy-dom
// A node's widget on its card (D112): its screen's readout (D181), drawn from its plugin's
// declaration and its read's output alone. Its page is gone (D178).
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MemberView, NodeView, PluginControl, Status, Widget } from '#src/ui/api.ts';
import { resolve } from '#src/ui/App.tsx';
import { fakeCore } from '#test/fake-core.ts';
import { AVAILABLE, status, VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { GraphPage } from './GraphPage.tsx';
import { nodeHeight } from './PluginNode.tsx';
import { countdown, widgetReadout } from './readout.ts';
import { WidgetSection } from './Widget.tsx';
import { countOf, relative, timeOf, words } from './widget-text.ts';

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  restore();
});

const loggedOut = vi.fn();
const slow = { timeout: 5000 };

/** A made-up ledger's read: its schema's descriptions are the labels. */
const READS: MemberView[] = [
  {
    name: 'status',
    help: 'how it is',
    output: {
      type: 'object',
      properties: {
        gold: { type: 'number', description: 'Gold' },
        cap: { type: 'number' },
        who: { type: 'string' },
        next: { type: 'number', description: 'Next turn' },
        silver: { anyOf: [{ type: 'number', description: 'Silver' }, { type: 'null' }] },
        bank: { anyOf: [{ type: 'number' }, { type: 'null' }], description: 'In the bank' },
        bag: {
          type: 'array',
          items: {
            type: 'object',
            properties: { item: { type: 'string', description: 'Item' }, n: { type: 'number' } },
          },
        },
      },
    },
  },
];

const NOW = Date.UTC(2026, 10, 16, 12, 0);
const OUT = {
  gold: 40,
  cap: 100,
  who: 'alice',
  next: NOW + 12 * 60_000 + 5_000,
  bag: [
    { item: 'rope', n: 1 },
    { item: 'lamp', n: 2 },
    { item: 'map', n: 1 },
    { item: 'key', n: 3 },
  ],
};

const readout = (w: Widget, out: unknown = OUT) => widgetReadout(w, READS, out, NOW);

describe('a widget’s readout on its card’s screen (D181)', () => {
  it('shows each kind as a caption, a value and a line, labelled by the section or its schema', () => {
    expect(readout({ show: 'keyValue', read: 'status', fields: ['gold', 'who'] })).toEqual({
      caption: 'Gold',
      value: '40',
      as: 'number',
      line: 'who alice',
    });
    expect(
      readout({
        show: 'keyValue',
        read: 'status',
        label: 'Ledger',
        fields: [{ path: 'who', label: 'Who' }],
      })
    ).toEqual({ caption: 'Who', value: 'alice', as: 'number' });
    expect(readout({ show: 'keyValue', read: 'status', path: 'gold' })).toEqual({
      caption: 'Gold',
      value: '40',
      as: 'number',
    });
    expect(readout({ show: 'keyValue', read: 'status' }, { a: 'a long sentence' })).toEqual({
      caption: 'a',
      value: 'a long sentence',
      as: 'text',
    });
    expect(readout({ show: 'keyValue', read: 'status', fields: [] })).toMatchObject({
      as: 'text',
    });
    expect(readout({ show: 'counter', read: 'status', path: 'bag', label: 'Items' })).toEqual({
      caption: 'Items',
      value: '4',
      as: 'number',
    });
    expect(readout({ show: 'counter', read: 'status' }, 1902)).toEqual({
      value: '1,902',
      as: 'number',
    });
    expect(readout({ show: 'list', read: 'status', path: 'bag', item: 'item' })).toEqual({
      caption: 'bag',
      value: '4',
      as: 'number',
      line: 'rope, lamp, map',
    });
    expect(readout({ show: 'list', read: 'status', path: 'bag' }, { bag: [] })).toEqual({
      caption: 'bag',
      value: '0',
      as: 'number',
    });
    expect(readout({ show: 'table', read: 'status', path: 'bag', columns: ['item'] })).toEqual({
      caption: 'bag',
      value: '4',
      as: 'number',
    });
    expect(readout({ show: 'table', read: 'status', columns: ['x'] }, [{ x: 1 }])).toEqual({
      caption: 'Rows',
      value: '1',
      as: 'number',
    });
    expect(readout({ show: 'progress', read: 'status', path: 'gold', of: 'cap' })).toEqual({
      caption: 'Gold',
      value: '40 / 100',
      as: 'number',
      bar: 0.4,
    });
    expect(
      readout({ show: 'progress', read: 'status', path: 'who', of: 'cap' })
    ).not.toHaveProperty('bar');
    // A countdown, as a clock counts; past, how long ago; a word in its place, as it is (D138).
    expect(readout({ show: 'until', read: 'status', path: 'next' })).toEqual({
      caption: 'Next turn',
      value: '12:05',
      as: 'countdown',
      line: '12:12 UTC',
    });
    expect(
      readout(
        { show: 'until', read: 'status', path: 'next' },
        { next: new Date(NOW - 3_600_000).toISOString() }
      )
    ).toEqual({ caption: 'Next turn', value: '1h 0m ago', as: 'text', line: '11:00 UTC' });
    expect(
      readout({ show: 'until', read: 'status', path: 'next' }, { next: 'follows your play' })
    ).toEqual({ caption: 'Next turn', value: 'follows your play', as: 'text' });
    // Nothing at its path: the section's own word for it.
    expect(readout({ show: 'until', read: 'status', path: 'next' }, {})).toEqual({
      caption: 'Next turn',
      value: 'Nothing yet',
      as: 'text',
    });
    expect(readout({ show: 'counter', read: 'status', path: 'gold', empty: 'None' }, {})).toEqual({
      caption: 'Gold',
      value: 'None',
      as: 'text',
    });
    expect(countdown(NOW + 3_723_000, NOW)).toBe('1:02:03');
    expect(countdown(NOW - 5_000, NOW)).toBe('0:00');
    expect(relative(NOW, NOW)).toBe('in 0s');
    expect(countOf('many')).toBeUndefined();
    expect(timeOf({})).toBeUndefined();
    expect(timeOf('not a date')).toBeUndefined();
    expect(words(null)).toBe('—');
  });

  it('leaves its node’s card as tall as without one: every card has a screen', () => {
    const view = VIEW.nodes.find((n) => n.id === 'actor-a') as NodeView;
    const counted: NodeView = { ...view, widget: { show: 'counter', read: 'status' } };
    expect(nodeHeight(counted)).toBe(nodeHeight(view));
    // Its head, a row per port on its fuller side (one at least), and its tray.
    expect(nodeHeight({ inputs: {}, outputs: {} })).toBe(104 + 22 + 44);
  });
});

describe('a section of a node’s page', () => {
  const section = (w: Widget, value: unknown = OUT, error?: string) =>
    render(<WidgetSection widget={w} reads={READS} value={value} error={error} />);

  it('draws each kind in full', () => {
    section({ show: 'keyValue', read: 'status', label: 'Ledger', fields: ['gold', 'who'] });
    const kv = screen.getByRole('region', { name: 'Ledger' });
    expect([...kv.querySelectorAll('dt')].map((d) => d.textContent)).toEqual(['Gold', 'who']);
    expect([...kv.querySelectorAll('dd')].map((d) => d.textContent)).toEqual(['40', 'alice']);
    cleanup();
    section({ show: 'keyValue', read: 'status', path: 'who' });
    expect(screen.getByRole('region', { name: 'who' }).textContent).toBe('whoalice');
    cleanup();
    section({ show: 'counter', read: 'status', path: 'bag', label: 'Items' });
    expect(screen.getByRole('region', { name: 'Items' }).textContent).toBe('Items4');
    cleanup();
    section({ show: 'list', read: 'status', path: 'bag', item: 'item', max: 2 });
    const list = screen.getByRole('region', { name: 'bag' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((i) => i.textContent)
    ).toEqual(['rope', 'lamp']);
    expect(within(list).getByText('and 2 more')).toBeDefined();
    cleanup();
    section({ show: 'list', read: 'status', path: 'bag' }, { bag: [] });
    expect(screen.getByText('Nothing yet')).toBeDefined();
    cleanup();
    section({
      show: 'table',
      read: 'status',
      path: 'bag',
      columns: ['item', { path: 'n', label: 'How many' }],
    });
    const table = screen.getByRole('table', { name: 'bag' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    ).toEqual(['Item', 'How many']);
    expect(within(table).getAllByRole('row')).toHaveLength(5);
    cleanup();
    section({ show: 'table', read: 'status', path: 'bag', columns: ['item'] }, { bag: {} });
    expect(screen.getByText('Nothing yet')).toBeDefined();
    cleanup();
    section({ show: 'progress', read: 'status', path: 'gold', of: 50 });
    expect(screen.getByRole('progressbar', { name: 'Gold' })).toBeDefined();
    expect(screen.getByRole('region', { name: 'Gold' }).textContent).toContain('40 / 50');
    cleanup();
    vi.useFakeTimers({ now: NOW });
    section({ show: 'until', read: 'status', path: 'next' });
    expect(screen.getByRole('region', { name: 'Next turn' }).textContent).toBe(
      'Next turnin 12m 5s (2026-11-16 12:12 UTC)'
    );
    cleanup();
    section({ show: 'until', read: 'status', path: 'who' });
    expect(screen.getByRole('region', { name: 'who' }).textContent).toBe('whoalice');
  });

  it('says a value missing with a dash, and why its read did not answer', () => {
    section({ show: 'counter', read: 'status', path: 'gold' }, {});
    expect(screen.getByRole('region', { name: 'Gold' }).textContent).toBe('GoldNothing yet');
    cleanup();
    section({ show: 'counter', read: 'status', path: 'gold' }, undefined, 'ledger is not running');
    expect(screen.getByText('ledger is not running').className).toBe('error');
  });
});

/** The actor's view, declaring a widget, and the live status giving the widget's value. */
const WIDGET: Widget = { show: 'counter', read: 'status', path: 'count', label: 'Counted' };
const declares = <T extends { plugin: string }>(v: T): T =>
  v.plugin === 'actor' ? { ...v, widget: WIDGET } : v;
const VIEWED = { ...VIEW, nodes: VIEW.nodes.map(declares) };
const live = (actor: Partial<PluginControl> = {}): Status => ({
  ...status(),
  plugins: status().plugins.map((p) =>
    p.id === 'actor-a'
      ? { ...p, reads: ['status', 'day'], status: { count: 3 }, widget: { count: 3 }, ...actor }
      : p
  ),
});

describe('a node’s widget in the editor', () => {
  it('is drawn on its card while it runs, and its panel offers no page (D178)', async () => {
    fakeCore({
      available: AVAILABLE.map(declares),
      routes: { 'GET /graph/view': [200, VIEWED], 'GET /status': [200, live()] },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node actor-a', {}, slow);
    await waitFor(() =>
      expect(within(card).getByRole('group', { name: 'its screen' }).textContent).toBe('Counted3')
    );
    fireEvent.click(card);
    const details = await screen.findByLabelText('details of actor-a');
    expect(within(details).queryByRole('link', { name: /Open its page/u })).toBeNull();
    expect(within(details).queryByRole('button', { name: /Move its page/u })).toBeNull();
  });

  it('is not drawn while its node does not run', async () => {
    fakeCore({
      available: AVAILABLE.map(declares),
      routes: {
        'GET /graph/view': [200, VIEWED],
        'GET /status': [200, live({ state: 'inactive' })],
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node actor-a', {}, slow);
    await waitFor(() => expect(within(card).getByText('Inactive')).toBeDefined());
    expect(within(card).getByRole('group', { name: 'its screen' }).textContent).not.toContain(
      'Counted'
    );
    fireEvent.click(card);
    expect(await screen.findByLabelText('details of actor-a')).toBeDefined();
  });
});

describe('a node page’s old link (D178)', () => {
  it('opens the node in the editor', () => {
    expect(resolve('node/turn-a')).toMatchObject({
      page: { route: 'graph' },
      section: 'node/turn-a',
    });
    expect(resolve('node/a%2Fb').section).toBe('node/a/b');
    // `node` alone names no node: the home page.
    expect(resolve('node')).toEqual({ page: expect.objectContaining({ route: 'graph' }) });
  });
});
