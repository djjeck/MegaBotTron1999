// @vitest-environment happy-dom
/**
 * A module's widgets in a view (docs/bot-os.md D200): the example module's widget (built as a
 * module builds one, `npm run build:widgets`) drawn as a section, in a table's column and as a
 * gallery's card, with its value, its options and the view's tokens; reading and acting on its
 * node, opening the page's dialog, asked again as its node changes; and each way it can fail,
 * shown in its place.
 */
import { describeNodes, parseManifest } from '@megabottron1999/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { GraphViewData, WidgetProps } from '#src/ui/api.ts';
import { ViewPage } from '#src/ui/pages/ViewPage.tsx';
import { fakeApi } from '#test/fake-api.ts';
import { PORT_TYPES } from '#test/graph-view.ts';
import type { WidgetPage } from './ModuleWidget.tsx';
import {
  forgetWidgets,
  ModuleWidget,
  TOKENS,
  WidgetContext,
  widgetLoader,
  widgetUrl,
} from './ModuleWidget.tsx';

/** The example module's widget, as its build wrote it (packages/web/test/widget-module). */
const EXAMPLE = '#test/widget-module/widgets/card.js';

const realImport = widgetLoader.import;
let imported: string[] = [];
beforeEach(() => {
  imported = [];
  widgetLoader.import = async (url: string) => {
    imported.push(url);
    if (url.includes('/example-widgets/card.js')) return import(/* @vite-ignore */ EXAMPLE);
    if (url.includes('/example-widgets/empty.js')) return { default: 42 };
    throw new Error('network down');
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  forgetWidgets();
  widgetLoader.import = realImport;
  window.history.replaceState(null, '', '/');
});

const shop = parseManifest({
  id: 'shop',
  kinds: ['stats'],
  description: 'a made-up shop',
  interface: {
    state: {
      summary: { help: 'Its counts', output: z.object({ ads: z.number() }) },
      ads: { help: 'Its ads', output: z.array(z.object({ id: z.string(), item: z.string() })) },
    },
    actions: {
      advertise: {
        help: 'Writes an ad again',
        input: z.object({ item: z.string(), again: z.boolean().optional() }),
      },
    },
  },
});

const CARD = 'example-widgets/card';
const section = (label: string, widget: string, more: Record<string, unknown> = {}) => ({
  show: 'widget',
  from: 'shop',
  read: 'ads',
  path: '0',
  label,
  widget,
  ...more,
});

const view = parseManifest({
  id: 'shop-view',
  kinds: ['view'],
  description: 'the shop',
  inputs: { shop: { type: 'interface', plugin: 'shop', optional: true } },
  view: {
    title: 'Shop',
    sections: [
      section('First ad', CARD, {
        reads: ['summary'],
        actions: ['advertise'],
        options: { open: 'See' },
      }),
      {
        show: 'table',
        from: 'shop',
        read: 'ads',
        label: 'Ads',
        columns: ['item', { widget: CARD, label: 'Card', reads: ['summary'] }],
      },
      {
        show: 'gallery',
        from: 'shop',
        read: 'ads',
        label: 'Gallery',
        card: { widget: CARD, path: 'item' },
      },
      section('Failing', CARD, { options: { fail: true } }),
      section('Unknown', 'nowhere/card'),
      section('Refused', 'example-widgets/old'),
      section('Empty', 'example-widgets/empty'),
      section('Broken', 'example-widgets/broken'),
    ],
  },
});

const graph: GraphViewData['graph'] = {
  version: 2,
  nodes: [
    { id: 'shop', plugin: 'shop' },
    { id: 'home', plugin: 'shop-view', path: 'shop' },
  ],
  edges: [{ from: 'shop.interface', to: 'home.shop', type: 'interface' }],
};

const VIEW = JSON.parse(
  JSON.stringify({
    graph,
    portTypes: PORT_TYPES,
    nodes: describeNodes(
      [
        { id: 'shop', manifest: shop },
        { id: 'home', manifest: view },
      ],
      graph
    ),
    widgets: {
      api: '1',
      widgets: {
        [CARD]: { version: '0.1.0', hash: 'c0ffee0123456789' },
        'example-widgets/old': { version: '0.1.0', error: 'it targets widget API 0' },
        'example-widgets/empty': { version: '0.1.0' },
        'example-widgets/broken': { version: '0.1.0' },
      },
    },
  })
) as GraphViewData;

const ADS = [
  { id: 'a1', item: 'lamp' },
  { id: 'a2', item: 'desk' },
];

function serve() {
  return fakeApi({
    'GET /graph/view': [200, VIEW],
    'GET /plugins/shop/state/ads': [200, ADS],
    'GET /plugins/shop/state/summary': [200, { ads: 2 }],
    'POST /plugins/shop/actions/advertise': [200, { written: true }],
  });
}

describe('a module’s widget in a view (D200)', () => {
  it('draws it as a section, a column and a gallery’s card, each bundle imported once', async () => {
    serve();
    render(<ViewPage loggedOut={() => {}} section="shop" />);
    const first = await screen.findByRole('region', { name: 'First ad' });
    // Its value (the read's at its path), its options, and the view's tokens.
    await waitFor(() => expect(within(first).getByText('lamp')).toBeDefined());
    expect(within(first).getByRole('button', { name: 'See lamp' })).toBeDefined();
    const card = first.querySelector('.example-card') as HTMLElement;
    expect(card.style.color).toBe('var(--view-accent)');
    // A column's, the row itself; a gallery card's, the row's at its path.
    const table = await screen.findByRole('table', { name: 'Ads' });
    await waitFor(() => expect(within(table).getByRole('button', { name: 'Open desk' })));
    expect(within(table).getAllByText('Card')).toHaveLength(1);
    const gallery = screen.getByRole('list', { name: 'Gallery' });
    await waitFor(() => expect(within(gallery).getByRole('button', { name: 'Open lamp' })));
    // One import for the page, its bundle's hash in the address (its module's version, from an
    // instance before the hash).
    expect(new Set(imported)).toEqual(
      new Set([
        widgetUrl(CARD, 'c0ffee0123456789'),
        widgetUrl('example-widgets/empty', '0.1.0'),
        widgetUrl('example-widgets/broken', '0.1.0'),
      ])
    );
    expect(widgetUrl(CARD, '0.1.0')).toMatch(
      /\/api\/widgets\/example-widgets\/card\.js\?v=0\.1\.0$/u
    );
  });

  it('reads its node, asked again as the node changes, and acts on it from its dialog', async () => {
    const api = serve();
    render(<ViewPage loggedOut={() => {}} section="shop" />);
    const first = await screen.findByRole('region', { name: 'First ad' });
    await waitFor(() => expect(within(first).getByText('of 2')).toBeDefined());
    // The node changed (D173): its revision moves on, and the widget reads again.
    api.routes['GET /plugins/shop/state/summary'] = [200, { ads: 3 }];
    await waitFor(() => expect(api.streams.length).toBeGreaterThan(0));
    act(() => api.streams[0]?.change(['shop']));
    await waitFor(() => expect(within(first).getByText('of 3')).toBeDefined());
    // Its dialog, over the page, in the view's body.
    fireEvent.click(within(first).getByRole('button', { name: 'See lamp' }));
    const dialog = await screen.findByRole('dialog', { name: 'lamp' });
    expect(dialog.closest('[data-view-body="home"]')).not.toBeNull();
    expect(within(dialog).getByText('All about lamp')).toBeDefined();
    api.routes['GET /plugins/shop/state/summary'] = [200, { ads: 4 }];
    fireEvent.click(within(dialog).getByRole('button', { name: 'Write again' }));
    await waitFor(() => expect(within(dialog).getByText('written again')).toBeDefined());
    expect(api.calls).toContain(
      'POST /plugins/shop/actions/advertise {"item":"lamp","again":true}'
    );
    // The node's leaves asked again after it, and the widget's read with them.
    await waitFor(() => expect(within(first).getByText('of 4')).toBeDefined());
    fireEvent.click(within(dialog).getByRole('button', { name: 'close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('refuses an action its placement does not name, and closes its dialog on Escape', async () => {
    const api = serve();
    render(<ViewPage loggedOut={() => {}} section="shop" />);
    const table = await screen.findByRole('table', { name: 'Ads' });
    fireEvent.click(await within(table).findByRole('button', { name: 'Open desk' }));
    const dialog = await screen.findByRole('dialog', { name: 'desk' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Write again' }));
    await waitFor(() =>
      expect(
        within(dialog).getByText(
          'advertise is not among the actions its view names for it (actions)'
        )
      ).toBeDefined()
    );
    expect(api.calls.some((c) => c.startsWith('POST /plugins/shop/actions'))).toBe(false);
    fireEvent(dialog, new Event('cancel', { cancelable: true }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // Done closes it from within, as `close` does.
    fireEvent.click(within(table).getByRole('button', { name: 'Open lamp' }));
    const again = await screen.findByRole('dialog', { name: 'lamp' });
    fireEvent.click(within(again).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows why in its place: unknown, refused, not loaded, no component, or failing', async () => {
    serve();
    render(<ViewPage loggedOut={() => {}} section="shop" />);
    const said = async (label: string, text: string) => {
      const leaf = await screen.findByRole('region', { name: label });
      await waitFor(() => expect(within(leaf).getByRole('alert').textContent).toContain(text));
    };
    await said('Failing', 'Widget example-widgets/card: it failed: told to fail');
    await said('Unknown', 'no module offers it: install module nowhere');
    await said('Refused', 'it targets widget API 0');
    await said('Empty', 'its bundle exports no component (its default export)');
    await said('Broken', 'it did not load: network down');
    // The rest of the page goes on.
    expect(screen.getByRole('table', { name: 'Ads' })).toBeDefined();
  });
});

/** A page's widgets as a test gives them: a catalog of one, and what it records. */
function page(more: Partial<WidgetPage> = {}): WidgetPage & { node: string } {
  return {
    node: 'shop',
    catalog: { api: '1', widgets: { 'test/probe': { version: '1.0.0' } } },
    bound: { shop: 'shop', cast: 'cast-2' },
    revisions: { shop: 7 },
    refresh: () => {},
    loggedOut: () => {},
    openDialog: () => () => {},
    ...more,
  };
}

/** Draws a widget of the test's own, its props kept. */
function probe(
  body: (p: WidgetProps) => React.ReactNode,
  scope = page(),
  more: { files?: string[] } = {}
) {
  const seen: WidgetProps[] = [];
  widgetLoader.import = () =>
    Promise.resolve({
      default: (p: WidgetProps) => {
        seen.push(p);
        return body(p);
      },
    });
  render(
    <WidgetContext.Provider value={scope}>
      <ModuleWidget
        placement={{ widget: 'test/probe', reads: ['summary'], actions: ['advertise'], ...more }}
        value={{ id: 'a1' }}
        row={{ id: 'a1', item: 'lamp' }}
      />
    </WidgetContext.Provider>
  );
  return seen;
}

describe('what a widget is given (D200)', () => {
  it('its value, its row, its node, its revision, its options and the tokens', async () => {
    serve();
    const seen = probe(() => <span>drawn</span>);
    await screen.findByText('drawn');
    expect(seen[0]).toMatchObject({
      api: '3',
      value: { id: 'a1' },
      row: { id: 'a1', item: 'lamp' },
      node: 'shop',
      revision: 7,
      options: {},
      tokens: TOKENS,
    });
    expect(TOKENS['chart-8']).toBe('var(--view-chart-8)');
  });

  it('rejects a read or an action it does not name, a read that fails, and logs out on a 401', async () => {
    const out = vi.fn();
    const api = fakeApi({
      'GET /plugins/shop/state/summary': [500, { error: 'it broke' }],
      'POST /plugins/shop/actions/advertise': [401, { error: 'log in first' }],
    });
    const seen = probe(() => <span>drawn</span>, page({ loggedOut: out }));
    await screen.findByText('drawn');
    const p = seen[0] as WidgetProps;
    await expect(p.read('ads')).rejects.toThrow('ads is not among the reads its view names');
    await expect(p.act('shout')).rejects.toThrow('shout is not among the actions its view names');
    await expect(p.read('summary')).rejects.toThrow('it broke');
    await expect(p.act('advertise', { item: 'lamp' })).rejects.toThrow('log in first');
    expect(out).toHaveBeenCalled();
    api.routes['POST /reads'] = [401, { error: 'log in first' }];
    await expect(p.read('summary')).rejects.toThrow('log in first');
    expect(out).toHaveBeenCalledTimes(2);
    api.routes['POST /reads'] = [200, { answers: [] }];
    await expect(p.read('summary')).rejects.toThrow('no answer');
  });

  it('names the people of its ids (widget API 2, D206), and rejects with no answer', async () => {
    const api = fakeApi({
      'POST /people/resolve': [
        200,
        { people: { '1001': { id: '1001', username: 'alice', name: 'Alice Example', seen: 5 } } },
      ],
    });
    const seen = probe(() => <span>drawn</span>);
    await screen.findByText('drawn');
    const p = seen[0] as WidgetProps;
    expect(await p.people(['1001', 1009])).toEqual([
      { id: '1001', known: true, username: 'alice', name: 'Alice Example', label: '@alice' },
      { id: '1009', known: false, label: '1009' },
    ]);
    api.routes['POST /people/resolve'] = [404, { error: 'not found' }];
    await expect(p.people(['1010'])).rejects.toThrow('the instance did not say who 1010 is');
  });

  it('gives a file’s address, its node’s or a wired input’s its placement names (API 3, D220)', async () => {
    serve();
    const seen = probe(() => <span>drawn</span>, page(), { files: ['cast', 'bank'] });
    await screen.findByText('drawn');
    const p = seen[0] as WidgetProps;
    expect(p.fileUrl('face 1.png')).toBe(
      new URL('api/plugins/shop/files/face%201.png', document.baseURI).href
    );
    expect(p.fileUrl('face.png', 'cast')).toBe(
      new URL('api/plugins/cast-2/files/face.png', document.baseURI).href
    );
    // An input it names, not wired: no address yet.
    expect(p.fileUrl('face.png', 'bank')).toBeUndefined();
    expect(() => p.fileUrl('face.png', 'shop')).toThrow(
      'shop is not among the inputs its view names for its files (files)'
    );
  });

  it('draws the shell’s chart (API 3, D219), its spans and its legend', async () => {
    serve();
    const rows = [
      { at: Date.now() - 3_600_000, amount: 120, items: 2, verdict: 'counted' },
      { at: Date.now() - 7_200_000, amount: 40, items: 1, verdict: 'not counted' },
    ];
    probe((p) => (
      <p.Chart
        chart={{
          show: 'timeseries',
          label: 'Donations',
          x: 'at',
          interval: 'day',
          series: 'verdict',
          y: [
            { path: 'amount', label: 'Amount', unit: '₭' },
            { path: 'items', label: 'Items' },
          ],
          pick: true,
          ranges: true,
        }}
        value={rows}
      />
    ));
    const figure = await screen.findByRole('figure', { name: 'Donations' }, { timeout: 10_000 });
    expect(within(figure).getByRole('button', { name: '1 week' })).toBeDefined();
    expect(within(figure).getByRole('combobox', { name: 'measure plotted' })).toBeDefined();
    expect(within(figure).getByRole('button', { name: 'counted' })).toBeDefined();
  }, 15_000);

  it('is drawn in a view only', () => {
    render(<ModuleWidget placement={{ widget: 'test/probe' }} value={1} />);
    expect(screen.getByRole('alert').textContent).toBe(
      'Widget test/probe: a module’s widget is drawn in a view only'
    );
  });
});

describe('the shell’s dialog (D221)', () => {
  it('scrolls its body under its title bar, which stays', () => {
    const css = fs.readFileSync(path.join(import.meta.dirname, '../styles.css'), 'utf8');
    const rule = (selector: string): string => {
      const start = css.indexOf(`\n${selector} {`);
      return start < 0 ? '' : css.slice(start, css.indexOf('}', start));
    };
    expect(rule('.widget-dialog[open]')).toContain('flex-direction: column;');
    expect(rule('.widget-dialog > header')).toContain('flex: none;');
    expect(rule('.widget-dialog-body')).toContain('min-height: 0;');
    expect(rule('.widget-dialog-body')).toContain('overflow-y: auto;');
  });
});
