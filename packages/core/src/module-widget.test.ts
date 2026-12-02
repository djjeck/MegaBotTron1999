/**
 * A module's widgets (bot-os.md D200): declared in its `module.json`, checked as it loads (a widget
 * refused leaves its module loaded), listed by the graph's view and served from the instance; and a
 * view's placements of them, checked against the bound node and adding its members to the input.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import type http from 'node:http';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { entrySource, manifestOf, tempDir, writeModule } from '#test/modules.ts';
import { VirtualClock } from './clock.ts';
import { controlServer } from './control-server.ts';
import { Core } from './core.ts';
import { parseManifest } from './manifest.ts';
import { loadModules } from './module-loader.ts';
import { moduleWidgets, WIDGET_API } from './module-widget.ts';
import { moduleManifestSchema, readModuleManifest } from './modules.ts';
import {
  placementsOf,
  type ReadLeaf,
  viewSectionSchema,
  widgetIssues,
  widgetSchema,
} from './widgets.ts';

const WIDGETS = {
  card: { bundle: 'widgets/card.js', api: '1' },
  // Widget API 2 (D206) adds `people`, 3 the shell's chart and files (D219, D220): all are drawn.
  next: { bundle: 'widgets/card.js', api: '2' },
  third: { bundle: 'widgets/card.js', api: '3' },
  old: { bundle: 'widgets/old.js', api: '0' },
  gone: { bundle: 'widgets/gone.js', api: '1' },
};

describe('a module’s widgets in its module.json (D200)', () => {
  it('takes each by name, its bundle a .js file inside the module, and its widget API', () => {
    const ok = moduleManifestSchema.safeParse(manifestOf('shop', { widgets: WIDGETS }));
    expect(ok.success).toBe(true);
    const wrong = (widgets: unknown): string => {
      const r = moduleManifestSchema.safeParse(manifestOf('shop', { widgets }));
      return r.success ? '' : r.error.issues.map((i) => i.message).join('; ');
    };
    expect(wrong({ Card: { bundle: 'w.js', api: '1' } })).toContain('Invalid key');
    expect(wrong({ card: { bundle: '../w.js', api: '1' } })).toContain('a .js file inside');
    expect(wrong({ card: { bundle: 'w.tsx', api: '1' } })).toContain('a .js file inside');
    expect(wrong({ card: { bundle: 'w.js' } })).not.toBe('');
    expect(wrong({ card: { bundle: 'w.js', api: '1', extra: 1 } })).not.toBe('');
  });

  it('checks each as its module loads: another widget API, or a bundle not there, refuses it alone', async () => {
    const root = tempDir();
    const dir = writeModule(
      root,
      'shop',
      manifestOf('shop', { plugins: ['src/p.ts'], widgets: WIDGETS }),
      {
        'src/p.ts': entrySource('shop-stats'),
        'widgets/card.js': 'export default () => null;\n',
        'widgets/old.js': 'export default () => null;\n',
      }
    );
    expect(readModuleManifest(dir).widgets?.['card']?.bundle).toBe('widgets/card.js');
    const r = await loadModules({ dir: root, host: 'file:///app/src/main.ts', register: () => {} });
    expect(r.failures).toEqual([]);
    const w = r.modules[0]?.widgets ?? {};
    expect(w['card']).toEqual({ file: fs.realpathSync(path.join(dir, 'widgets/card.js')) });
    expect(w['next']).toEqual(w['card']);
    expect(w['third']).toEqual(w['card']);
    expect(WIDGET_API).toBe('3');
    expect(w['old']).toEqual({
      error: `it targets widget API 0, and this shell offers 1, 2 and 3: rebuild it against this shell's WidgetProps`,
    });
    expect(w['gone']).toEqual({ error: 'its bundle widgets/gone.js is not in the module' });
    expect(moduleWidgets(dir, undefined)).toEqual({});
  });

  it('takes no bundle outside the module, through a link', (t) => {
    const root = tempDir();
    const outside = path.join(root, 'outside.js');
    fs.writeFileSync(outside, 'export default 1;\n');
    const dir = writeModule(root, 'shop', manifestOf('shop'));
    fs.mkdirSync(path.join(dir, 'widgets'));
    try {
      fs.symlinkSync(outside, path.join(dir, 'widgets', 'card.js'));
    } catch {
      // Windows without the right to make links.
      t.skip();
    }
    expect(moduleWidgets(dir, { card: { bundle: 'widgets/card.js', api: '1' } })).toEqual({
      card: { error: 'its bundle widgets/card.js is not in the module' },
    });
  });
});

let server: http.Server | undefined;
afterEach(() => {
  server?.close();
  server = undefined;
});

/** A bundle's cache key: the start of its SHA-256. */
const sha = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 16);
const BUNDLE = 'export default () => null;\n';

describe('a module’s widgets served (D200)', () => {
  it('lists them in the graph’s view, and serves each bundle, kept by its content’s hash', async () => {
    const root = tempDir();
    fs.writeFileSync(path.join(root, 'card.js'), BUNDLE);
    const core = new Core({
      clock: new VirtualClock(),
      graph: { version: 2, nodes: [{ id: 'stats', plugin: 'shop-stats' }], edges: [] },
    });
    core.registerModule(
      'shop',
      [
        {
          manifest: { id: 'shop-stats', kinds: ['stats'], description: 'Stats' },
          create: () => ({}),
        },
      ],
      '1.2.3',
      {},
      {
        card: { file: path.join(root, 'card.js') },
        old: { error: 'it targets widget API 0' },
        lost: { file: path.join(root, 'lost.js') },
      }
    );
    core.registerModule(
      'bare',
      [{ manifest: { id: 'bare-stats', kinds: ['stats'], description: 'B' }, create: () => ({}) }],
      undefined,
      {},
      { tile: { error: 'no' } }
    );
    await core.start();
    let graphNow: unknown = {
      version: 2,
      nodes: [{ id: 'stats', plugin: 'shop-stats' }],
      edges: [],
    };
    server = controlServer({
      controls: core.controls,
      settings: core.settings,
      graph: () => graphNow as never,
    });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const get = (p: string) => fetch(`http://127.0.0.1:${port}${p}`);
    const view = (await (await get('/graph/view')).json()) as { widgets: unknown };
    expect(view.widgets).toEqual({
      api: '3',
      widgets: {
        'shop/card': { version: '1.2.3', hash: sha(BUNDLE) },
        'shop/old': { version: '1.2.3', error: 'it targets widget API 0' },
        'shop/lost': { version: '1.2.3' },
        'bare/tile': { version: '0.0.0', error: 'no' },
      },
    });
    const kept = await get(`/widgets/shop/card.js?v=${sha(BUNDLE)}`);
    expect(kept.status).toBe(200);
    expect(kept.headers.get('content-type')).toBe('text/javascript; charset=utf-8');
    expect(kept.headers.get('cache-control')).toBe('private, max-age=31536000, immutable');
    expect(await kept.text()).toBe(BUNDLE);
    expect((await get('/widgets/shop/card.js')).headers.get('cache-control')).toBe('no-store');
    // Its module's version is no key: a bundle changed under the same version must load anew.
    expect((await get('/widgets/shop/card.js?v=1.2.3')).headers.get('cache-control')).toBe(
      'no-store'
    );
    // Changed, the same version: a new hash, read again (a new size), and the old one kept no more.
    const changed = 'export default () => "new";\n';
    fs.writeFileSync(path.join(root, 'card.js'), changed);
    const now = (await (await get('/graph/view')).json()) as {
      widgets: { widgets: Record<string, { hash?: string }> };
    };
    expect(now.widgets.widgets['shop/card']?.hash).toBe(sha(changed));
    const stale = await get(`/widgets/shop/card.js?v=${sha(BUNDLE)}`);
    expect(stale.headers.get('cache-control')).toBe('no-store');
    expect(await stale.text()).toBe(changed);
    // Read once per change: the same file again gives the hash kept.
    expect(core.controls.widgetCatalog().widgets['shop/card']?.hash).toBe(sha(changed));
    expect((await get('/widgets/shop/none.js')).status).toBe(404);
    const refused = await get('/widgets/shop/old.js');
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'widget shop/old: it targets widget API 0' });
    const lost = await get('/widgets/shop/lost.js');
    expect(lost.status).toBe(409);
    expect(((await lost.json()) as { error: string }).error).toContain('cannot be read');
    graphNow = undefined;
  });

  it('offers none without a core that keeps them', () => {
    const core = new Core({ clock: new VirtualClock() });
    expect(core.controls.widgetCatalog()).toEqual({ api: '3', widgets: {} });
    expect(core.controls.widgetBundle('shop/card')).toBeUndefined();
  });
});

/** A made-up shop: its reads and actions, as a view's placements are checked against. */
const reads = {
  summary: { output: z.object({ ads: z.number() }) },
  ads: { output: z.array(z.object({ id: z.string(), item: z.string() })) },
};
const actions = { advertise: { input: z.object({ item: z.string() }) } };

const leaf = (section: unknown): ReadLeaf => viewSectionSchema.parse(section) as ReadLeaf;
const refusal = (section: unknown): string => {
  const r = viewSectionSchema.safeParse(section);
  return r.success ? '' : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
};

describe('a view’s module widgets (D200)', () => {
  const section = {
    show: 'widget',
    from: 'shop',
    read: 'summary',
    widget: 'shop/card',
    reads: ['summary'],
    actions: ['advertise'],
    options: { size: 'large' },
  };
  const table = {
    show: 'table',
    from: 'shop',
    read: 'ads',
    columns: ['item', { widget: 'shop/card', label: 'Ad' }, { path: 'item', widget: 'shop/card' }],
    detail: { fields: [{ widget: 'shop/card', actions: ['advertise'] }] },
  };
  const gallery = {
    show: 'gallery',
    from: 'shop',
    read: 'ads',
    card: { widget: 'shop/card', path: 'item', reads: ['ads'] },
    badges: [{ widget: 'shop/badge' }],
  };

  it('places one as a section, a column (a drawer’s field too) and a gallery’s card', () => {
    expect(placementsOf(leaf(section)).map((p) => p.path)).toEqual([[]]);
    expect(placementsOf(leaf(table)).map((p) => p.path)).toEqual([
      ['columns', 1],
      ['columns', 2],
      ['detail', 'fields', 0],
    ]);
    expect(placementsOf(leaf(gallery)).map((p) => p.path)).toEqual([['card'], ['badges', 0]]);
    expect(
      placementsOf(leaf({ show: 'keyValue', from: 'shop', read: 'summary', fields: ['ads'] }))
    ).toEqual([]);
    expect(
      placementsOf(
        leaf({
          show: 'keyValue',
          from: 'shop',
          read: 'summary',
          fields: [{ path: 'ads', widget: 'shop/card' }],
        })
      ).map((p) => p.path)
    ).toEqual([['fields', 0]]);
  });

  it('refuses a widget not named <module>/<name>, a format beside one, and a column without', () => {
    expect(refusal({ ...section, widget: 'card' })).toContain('expected a module’s widget');
    expect(refusal({ ...table, columns: [{ widget: 'shop/card', format: 'number' }] })).toContain(
      'a widget draws it: no format'
    );
    expect(refusal({ ...table, columns: [{ label: 'x' }] })).toContain('a column names its path');
    expect(refusal({ ...table, columns: [{ path: 'item', reads: ['summary'] }] })).toContain(
      'only a widget takes reads'
    );
    expect(refusal({ ...gallery, card: undefined })).toContain(
      'a gallery’s card shows a picture (image) or a widget (card)'
    );
    expect(refusal({ ...gallery, image: { path: 'item' } })).toContain('name one');
  });

  it('checks its reads and actions against the bound node, and its path within the rows', () => {
    expect(widgetIssues(leaf(section), reads, actions)).toEqual([]);
    expect(
      widgetIssues(leaf({ ...section, reads: ['gone'], actions: ['shout'] }), reads, actions)
    ).toEqual([
      { path: ['reads', 0], message: 'gone is not among its reads (interface.state)' },
      { path: ['actions', 0], message: 'shout is not among its actions (interface.actions)' },
    ]);
    expect(widgetIssues(leaf(table), reads, actions)).toEqual([]);
    expect(
      widgetIssues(
        leaf({ ...table, columns: [{ path: 'price', widget: 'shop/card' }] }),
        reads,
        actions
      )
    ).toEqual([{ path: ['columns', 0], message: 'the read ads has no price' }]);
    expect(widgetIssues(leaf(gallery), reads, actions)).toEqual([]);
    expect(
      widgetIssues(leaf({ ...gallery, card: { widget: 'shop/card', path: 'price' } }), reads)
    ).toEqual([{ path: ['card', 'path'], message: 'the read ads has no price' }]);
  });

  it('adds its reads and actions to the input it names, as a row action’s', () => {
    const m = parseManifest({
      id: 'shop-view',
      kinds: ['view'],
      description: 'The shop',
      inputs: { shop: { type: 'interface', plugin: 'shop', optional: true } },
      view: { title: 'Shop', sections: [section, gallery] },
    });
    const input = m.inputs['shop'];
    expect(input?.type === 'interface' ? [...input.members].sort() : []).toEqual([
      'actions.advertise',
      'state.ads',
      'state.summary',
    ]);
  });

  it('is drawn in a view only, not on a node’s card', () => {
    const card = widgetSchema.parse({
      show: 'table',
      read: 'ads',
      columns: [{ widget: 'shop/card' }],
    });
    expect(placementsOf(card)).toHaveLength(1);
    expect(() =>
      parseManifest({
        id: 'shop',
        kinds: ['stats'],
        description: 'The shop',
        interface: {
          state: { ads: { help: 'Its ads', output: reads.ads.output } },
        },
        widget: { show: 'table', read: 'ads', columns: [{ widget: 'shop/card' }] },
      })
    ).toThrow('a module’s widget is drawn in a view only (D200)');
  });
});
