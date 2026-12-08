/**
 * A node's live config (bot-os.md D205): the paths its plugin marks live, put in force at a save
 * with no restart, and edited from a view, the shell holding the view and the write to them.
 */
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { VirtualClock } from './clock.ts';
import { controlServer } from './control-server.ts';
import { Core } from './core.ts';
import { type GraphInput, resolveGraph } from './graph.ts';
import { GraphFile, graphFileControls } from './graph-file.ts';
import { describeNodes } from './graph-view.ts';
import {
  configSchemaAt,
  configValueAt,
  coversAll,
  editableKind,
  graftLive,
  isLive,
  liveChanges,
  refParts,
  setAt,
} from './live-config.ts';
import { type Manifest, parseManifest } from './manifest.ts';
import { definePlugin, type Plugin, type PluginContext } from './plugin.ts';
import { configRefIssues, type ViewSection } from './widgets.ts';

const category = z.object({
  state: z.enum(['off', 'manual', 'auto']).default('auto'),
  weight: z.number().min(0).default(1),
  perDay: z.number().int().min(0).default(3),
  notes: z.array(z.string()).default([]),
  caption: z.string().optional(),
});

/** A made-up drops node: its categories in its config, some of it live. */
const dropsManifest = {
  id: 'drops',
  kinds: ['stats'] as 'stats'[],
  description: 'drops things by category',
  config: z.object({
    pauseOnGameHealth: z.boolean().default(false),
    every: z.number().int().min(1).default(60),
    ads: z.record(z.string(), category).default({}),
    token: z.string().optional(),
  }),
  configSensitive: ['token'] as string[],
  configLive: ['pauseOnGameHealth', 'ads.*.state', 'ads.*.weight', 'ads.*.caption'] as string[],
  interface: {
    state: {
      categories: { help: 'its categories', output: z.array(z.object({ id: z.string() })) },
      loose: { help: 'anything', output: z.unknown() },
    },
  },
};

let ctxOf: PluginContext | undefined;
const told: string[][] = [];
const drops = definePlugin({
  manifest: dropsManifest,
  create: (ctx) => {
    ctxOf = ctx;
    return {
      interface: { state: { categories: () => [{ id: 'hats' }], loose: () => null } },
      configChanged: (paths) => {
        told.push(paths);
        if (paths.includes('ads.boots.state')) throw new Error('boots refused');
      },
    };
  },
});

/** A view of it: a table of its categories, each row's weight edited, and a form. */
const page = (sections: ViewSection[]): Plugin =>
  definePlugin({
    manifest: {
      id: 'drops-view',
      kinds: ['view'],
      description: 'the drops',
      inputs: { drops: { type: 'interface', plugin: 'drops', optional: true } },
      view: { title: 'Drops', sections },
    },
    create: () => ({}),
  });

const table = (column: Record<string, unknown>): ViewSection =>
  ({
    show: 'table',
    from: 'drops',
    read: 'categories',
    columns: ['id', column],
  }) as ViewSection;

const graph = (config: Record<string, unknown>, more: object[] = []): GraphInput => ({
  version: 2,
  nodes: [
    { id: 'drops', plugin: 'drops', config },
    { id: 'page', plugin: 'drops-view' },
    ...(more as GraphInput['nodes']),
  ],
  edges: [{ from: 'drops', to: 'page.drops' }],
});

describe('live paths (D205)', () => {
  it('tells live paths, and fields whose every path is live', () => {
    const live = ['pause', 'ads.*.weight'];
    expect(isLive(live, ['pause'])).toBe(true);
    expect(isLive(live, ['ads', 'hats', 'weight'])).toBe(true);
    expect(isLive(live, ['ads', 'hats', 'weight', 'x'])).toBe(true);
    expect(isLive(live, ['ads', 'hats'])).toBe(false);
    expect(isLive(live, ['every'])).toBe(false);
    expect(coversAll(live, ['ads', undefined, 'weight'])).toBe(true);
    expect(coversAll(['ads.hats.weight'], ['ads', undefined, 'weight'])).toBe(false);
    expect(coversAll(live, ['ads', 'hats'])).toBe(false);
    expect(refParts('ads.{$row.id}.weight')).toEqual([
      { key: 'ads' },
      { row: 'id' },
      { key: 'weight' },
    ]);
    expect(refParts('{$row}.{$selector}')).toEqual([{ row: '' }, { selector: true }]);
  });

  it('grafts the live parts of a saved config onto the running one, and nothing else', () => {
    const live = ['pause', 'ads.*.weight'];
    const running = { pause: false, every: 5, ads: { hats: { weight: 1, perDay: 2 } } };
    const saved = { pause: true, every: 9, ads: { hats: { weight: 3, perDay: 4 }, boots: {} } };
    const next = graftLive(running, saved, live);
    expect(next).toEqual({ pause: true, every: 5, ads: { hats: { weight: 3, perDay: 2 } } });
    expect(liveChanges(running, next, live)).toEqual(['pause', 'ads.hats.weight']);
    // Taken out: its default holds.
    expect(graftLive(running, { ads: { hats: {} } }, live)).toEqual({
      every: 5,
      ads: { hats: { perDay: 2 } },
    });
    // A list on the way is left as it runs; nothing saved, nothing made.
    expect(graftLive({ ads: [1] }, { ads: { a: { weight: 1 } } }, live)).toEqual({ ads: [1] });
    expect(graftLive(undefined, {}, live)).toBeUndefined();
    expect(graftLive(undefined, { pause: true }, live)).toEqual({ pause: true });
    expect(liveChanges(undefined, undefined, live)).toEqual([]);
    expect(liveChanges({ ads: 1 }, { ads: 2 }, live)).toEqual(['ads']);
  });

  it('sets a value at a path, its objects made, and reads one', () => {
    const config = { ads: { hats: { weight: 1 } } };
    expect(setAt(config, ['ads', 'boots', 'weight'], 2)).toEqual({
      ads: { hats: { weight: 1 }, boots: { weight: 2 } },
    });
    expect(setAt(config, ['ads', 'hats', 'weight'], undefined)).toEqual({ ads: { hats: {} } });
    expect(setAt(undefined, ['pause'], true)).toEqual({ pause: true });
    expect(config).toEqual({ ads: { hats: { weight: 1 } } });
    expect(configValueAt(config, ['ads', 'hats', 'weight'])).toBe(1);
    expect(configValueAt(config, ['ads', 'none', 'weight'])).toBeUndefined();
  });

  it('finds a path in a config’s schema, and what a view edits there', () => {
    const schema = z.toJSONSchema(dropsManifest.config, { io: 'input' }) as Record<string, unknown>;
    const at = (...p: (string | undefined)[]) => configSchemaAt(schema, p);
    expect(editableKind(at('ads', undefined, 'state') as never)).toBe('choice');
    expect(editableKind(at('ads', 'hats', 'weight') as never)).toBe('number');
    expect(editableKind(at('pauseOnGameHealth') as never)).toBe('boolean');
    expect(editableKind(at('token') as never)).toBe('text');
    expect(editableKind(at('ads', 'hats', 'notes') as never)).toBeUndefined();
    expect(editableKind('open')).toBeUndefined();
    expect(at('nothing')).toBeUndefined();
    expect(at(undefined)).toBe('open');
    expect(configSchemaAt({}, ['x'])).toBe('open');
    expect(
      configSchemaAt({ anyOf: [{ type: 'null' }, { type: 'object', properties: {} }] }, ['x'])
    ).toBeUndefined();
  });
});

describe('a manifest’s live paths (D205)', () => {
  const issues = (m: Record<string, unknown>): string[] => {
    try {
      parseManifest({ id: 'p', kinds: ['stats'], description: 'p', ...m });
      return [];
    } catch (e) {
      return String(e instanceof Error ? e.message : e)
        .split('\n')
        .filter((l) => l.includes('configLive') || l.includes('widget'));
    }
  };

  it('takes paths of its config, none sensitive, and none for a plugin of no config', () => {
    expect(parseManifest(dropsManifest).configLive).toEqual([
      'pauseOnGameHealth',
      'ads.*.state',
      'ads.*.weight',
      'ads.*.caption',
    ]);
    expect(issues({ configLive: ['x'] }).join('\n')).toContain('it declares no config');
    const config = dropsManifest.config;
    expect(issues({ config, configLive: ['nothing'] }).join('\n')).toContain(
      'its config has no nothing'
    );
    expect(issues({ config, configLive: ['bad path'] }).join('\n')).toContain(
      'expected a dotted config path'
    );
    expect(
      issues({ config, configSensitive: ['token'], configLive: ['token'] }).join('\n')
    ).toContain('token covers a sensitive key (configSensitive)');
    expect(issues({ config, configSensitive: ['token'], configLive: ['*'] }).join('\n')).toContain(
      '* covers a sensitive key'
    );
  });

  it('refuses a config field on an editor’s card', () => {
    expect(
      issues({
        config: dropsManifest.config,
        interface: dropsManifest.interface,
        widget: { show: 'table', read: 'categories', columns: [{ config: 'pauseOnGameHealth' }] },
      }).join('\n')
    ).toContain('a config field is edited in a view only (D205)');
  });
});

describe('a view’s config fields (D205)', () => {
  const manifests = (sections: ViewSection[]): Map<string, Manifest> =>
    new Map([
      ['drops', parseManifest(dropsManifest)],
      ['drops-view', parseManifest(page(sections).manifest)],
    ]);
  const problems = (sections: ViewSection[], selector = false): string[] => {
    try {
      const m = manifests(sections);
      if (selector) {
        const v = m.get('drops-view') as Manifest;
        m.set('drops-view', {
          ...v,
          view: {
            ...(v.view as NonNullable<Manifest['view']>),
            selector: { from: 'drops', read: 'categories', value: 'id' },
          },
        });
      }
      resolveGraph(graph({}), m);
      return [];
    } catch (e) {
      return (e as { problems?: string[] }).problems ?? [String(e)];
    }
  };

  it('takes a live path of a row, and refuses one not live, naming it', () => {
    expect(problems([table({ config: 'ads.{$row.id}.weight', label: 'Weight' })])).toEqual([]);
    expect(problems([table({ config: 'ads.{$row.id}.perDay' })])).toEqual([
      'node page: view sections.0.columns.1.config: config ads.{$row.id}.perDay is not live: its plugin marks no live path that covers it (configLive), and a view edits live paths alone (from drops, bound to drops)',
    ]);
    expect(problems([table({ config: 'every' })])[0]).toContain('config every is not live');
    expect(problems([table({ config: 'ads.{$row.name}.weight' })])[0]).toContain(
      'its rows have no name'
    );
    expect(problems([table({ config: 'nothing' })])[0]).toContain('its config has no nothing');
    expect(problems([table({ config: 'ads.{$selector}.weight' })])[0]).toContain(
      'the view has no selector'
    );
    expect(problems([table({ config: 'ads.{$selector}.weight' })], true)).toEqual([]);
  });

  it('holds a field on an open read, a drawer’s, and a form’s to the same', () => {
    expect(
      problems([
        { show: 'table', from: 'drops', read: 'loose', columns: [{ config: 'every' }] },
      ] as ViewSection[])[0]
    ).toContain('config every is not live');
    expect(
      problems([
        {
          show: 'table',
          from: 'drops',
          read: 'categories',
          columns: ['id'],
          detail: { fields: [{ config: 'ads.{$row.id}.perDay' }] },
        },
      ] as ViewSection[])[0]
    ).toContain('view sections.0.detail.fields.0.config: config ads.{$row.id}.perDay is not live');
    expect(
      problems([
        { show: 'keyValue', from: 'drops', read: 'categories', fields: [{ config: 'pause' }] },
      ] as ViewSection[])[0]
    ).toContain('a config field is a table’s column or a drawer’s field');
    expect(
      problems([
        { show: 'form', from: 'drops', config: ['pauseOnGameHealth', 'ads.hats.state'] },
      ] as ViewSection[])
    ).toEqual([]);
    expect(
      problems([{ show: 'form', from: 'drops', config: ['every'] }] as ViewSection[])[0]
    ).toContain('view sections.0.config.0: config every is not live');
    expect(
      problems([
        { show: 'form', from: 'drops', config: ['ads.{$row.id}.weight'] },
      ] as ViewSection[])[0]
    ).toContain('only a table’s or a drawer’s field has a row');
  });

  it('refuses a path that holds no value a view edits, and a node of no config', () => {
    const live = {
      schema: { type: 'object', properties: { list: { type: 'array' } } },
      live: ['list'],
    };
    expect(configRefIssues('list', undefined, { config: live })).toEqual([
      {
        path: [],
        message: 'config list is no value a view edits: a yes or no, a number, a text or a choice',
      },
    ]);
    expect(configRefIssues('x', undefined, { config: { schema: {}, live: [] } })[0]?.message).toBe(
      'config x is not live: its plugin marks no live path that covers it (configLive), and a view edits live paths alone'
    );
    expect(configRefIssues('{$row}', 'open')).toEqual([]);
  });

  it('refuses the column’s other keys, and describes the plugin’s live paths', () => {
    expect(() =>
      parseManifest(page([table({ config: 'pauseOnGameHealth', format: 'number' })]).manifest)
    ).toThrow('a config field shows its own value and input: no format');
    expect(() =>
      parseManifest(
        page([{ show: 'form', from: 'drops', config: ['x'], fields: ['x'] }] as ViewSection[])
          .manifest
      )
    ).toThrow('a config form takes no fields');
    const [view] = describeNodes([{ id: 'drops', manifest: parseManifest(dropsManifest) }], {
      version: 2,
      nodes: [{ id: 'drops', plugin: 'drops' }],
      edges: [],
    });
    expect(view?.configLive).toEqual([
      'pauseOnGameHealth',
      'ads.*.state',
      'ads.*.weight',
      'ads.*.caption',
    ]);
  });
});

let dir: string;
let clock: VirtualClock;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'live-config-'));
  clock = new VirtualClock(Date.UTC(2026, 10, 1));
  told.length = 0;
  ctxOf = undefined;
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

async function instance(config: Record<string, unknown>, sections: ViewSection[]) {
  const file = new GraphFile(dir, () => clock.now());
  fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(graph(config)));
  const lines: string[] = [];
  const core = new Core({ clock, dataDir: dir, graphFile: file, print: (l) => lines.push(l) });
  core.register(drops, page(sections));
  await core.start();
  return { core, file, lines, controls: graphFileControls(file, core) };
}

const SECTIONS = [table({ config: 'ads.{$row.id}.weight' })];
const HATS = { pauseOnGameHealth: false, ads: { hats: { weight: 1, perDay: 2 } } };

describe('a live save (D205)', () => {
  it('puts the live paths in force with no restart, and restarts for any other', async () => {
    const { core, controls, lines } = await instance(HATS, SECTIONS);
    const config = () =>
      ctxOf?.config as { ads: Record<string, { weight: number; perDay: number }> };
    expect(config().ads['hats']?.weight).toBe(1);
    // A live path alone: in force at once, the context reading it, the plugin told.
    expect(
      controls.save(graph({ ...HATS, ads: { hats: { weight: 4, perDay: 2 } } }))
    ).toMatchObject({ saved: true, restart: false, live: { drops: ['config.ads.hats.weight'] } });
    expect(config().ads['hats']?.weight).toBe(4);
    expect(told).toEqual([['ads.hats.weight']]);
    // A path not live: a restart, the running config as it was, nothing in force.
    const notLive = controls.save(graph({ ...HATS, ads: { hats: { weight: 4, perDay: 9 } } }));
    expect(notLive).toMatchObject({ restart: true });
    expect(notLive).not.toHaveProperty('live');
    expect(config().ads['hats']?.perDay).toBe(2);
    // Both: the live one in force already, a restart for the other.
    expect(
      controls.save(graph({ ...HATS, ads: { hats: { weight: 5, perDay: 9 } } }))
    ).toMatchObject({ restart: true });
    expect(config().ads['hats']?.weight).toBe(5);
    // A plugin that throws as it hears is logged, the value in force all the same.
    controls.save(
      graph({ ...HATS, ads: { hats: { weight: 5, perDay: 9 }, boots: { state: 'off' } } })
    );
    expect(lines.some((l) => l.includes('configChanged: boots refused'))).toBe(true);
    await core.stop();
  });

  it('puts in force nothing its schema refuses, nor in a plugin with no live path', async () => {
    const { core } = await instance(HATS, SECTIONS);
    const running = core.graph();
    // A save the check would refuse never reaches it; the core holds to its schema all the same.
    const applied = core.applyLive({
      version: 2,
      nodes: [
        { id: 'drops', plugin: 'drops', config: { ads: { hats: { weight: -1 } } } },
        { id: 'page', plugin: 'drops-view', config: { x: 1 } },
      ],
      edges: [],
    });
    expect(core.graph()).toEqual(running);
    expect(applied).toEqual({});
    // A node's file space and level, in force too, say so (D217).
    expect(
      core.applyLive({
        ...(running as NonNullable<typeof running>),
        nodes: (running?.nodes ?? []).map((n) =>
          n.id === 'drops' ? { ...n, filesMaxMb: 3 } : { ...n, logLevel: 'debug' as const }
        ),
      })
    ).toEqual({ drops: ['filesMaxMb'], page: ['logLevel'] });
    await core.stop();
  });
});

describe('a view’s write (D205)', () => {
  let server: http.Server | undefined;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  async function serve(config: Record<string, unknown>) {
    const { core, file, controls } = await instance(config, SECTIONS);
    server = controlServer({
      controls: core.controls,
      settings: core.settings,
      graphFile: controls,
    });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const call = async (p: string, method = 'GET', payload?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}${p}`, {
        method,
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      });
      return [res.status, await res.json()] as const;
    };
    return { core, file, call };
  }

  it('writes a live path through the graph and its history, in force at once', async () => {
    const { core, file, call } = await serve({ ...HATS, token: 'a-secret' });
    expect(await call('/plugins/drops/config')).toEqual([
      200,
      { config: { ...HATS, token: { $sensitive: 'set' } } },
    ]);
    expect(await call('/plugins/none/config')).toEqual([404, { error: 'no node none' }]);
    const [status, out] = await call('/plugins/drops/config', 'POST', {
      view: 'page',
      set: [
        { path: ['ads', 'boots', 'weight'], value: 2 },
        { path: ['pauseOnGameHealth'], value: true },
      ],
    });
    expect([status, out]).toEqual([
      200,
      {
        saved: true,
        restart: false,
        // What it put in force, said (D217).
        live: { drops: ['config.pauseOnGameHealth', 'config.ads.boots.weight'] },
        warnings: [],
      },
    ]);
    expect((ctxOf?.config as { ads: object }).ads).toEqual({
      hats: { state: 'auto', weight: 1, perDay: 2, notes: [] },
      boots: { state: 'auto', weight: 2, perDay: 3, notes: [] },
    });
    expect(told.at(-1)).toEqual(['pauseOnGameHealth', 'ads.boots.weight']);
    const latest = file.history.latest();
    expect(latest).toMatchObject({ source: 'view', view: 'page' });
    // The sensitive value kept sealed or in clear as it was, never shown.
    expect(JSON.stringify(file.history.list())).not.toContain('a-secret');
    expect(core.graph()?.nodes[0]?.config).toMatchObject({ pauseOnGameHealth: true });
    // Taken out: its default holds.
    await call('/plugins/drops/config', 'POST', {
      view: 'page',
      set: [{ path: ['ads', 'boots', 'weight'] }],
    });
    expect(
      (ctxOf?.config as { ads: Record<string, { weight: number }> }).ads['boots']?.weight
    ).toBe(1);
    await core.stop();
  });

  it('keeps a text’s line breaks, in the graph’s file, its history and in force (D245)', async () => {
    const { core, file, call } = await serve(HATS);
    const caption = 'Your item here!\n\n/newad';
    const [status] = await call('/plugins/drops/config', 'POST', {
      view: 'page',
      set: [{ path: ['ads', 'hats', 'caption'], value: caption }],
    });
    expect(status).toBe(200);
    const caps = (raw: unknown) =>
      (raw as { nodes: { config?: { ads?: Record<string, { caption?: string }> } }[] }).nodes[0]
        ?.config?.ads?.['hats']?.caption;
    expect(caps(JSON.parse(fs.readFileSync(path.join(dir, 'graph.json'), 'utf8')))).toBe(caption);
    expect(caps(file.history.latest()?.graph)).toBe(caption);
    expect(
      (ctxOf?.config as { ads: Record<string, { caption?: string }> }).ads['hats']?.caption
    ).toBe(caption);
    expect(told.at(-1)).toEqual(['ads.hats.caption']);
    expect(await call('/plugins/drops/config')).toMatchObject([
      200,
      { config: { ads: { hats: { caption } } } },
    ]);
    await core.stop();
  });

  it('refuses a path not live, a view that does not show the node, and a bad value', async () => {
    const { core, file, call } = await serve(HATS);
    const versions = file.history.list().length;
    expect(
      await call('/plugins/drops/config', 'POST', {
        view: 'page',
        set: [{ path: ['ads', 'hats', 'perDay'], value: 9 }],
      })
    ).toEqual([
      403,
      {
        error:
          'config ads.hats.perDay of drops is not live: a view edits only the paths its plugin marks live (configLive)',
        problems: [
          { text: 'config ads.hats.perDay is not live', node: 'drops', config: 'ads.hats.perDay' },
        ],
      },
    ]);
    expect(
      await call('/plugins/drops/config', 'POST', {
        view: 'drops',
        set: [{ path: ['pauseOnGameHealth'], value: true }],
      })
    ).toEqual([403, { error: 'drops is no view that shows drops' }]);
    expect(
      await call('/plugins/none/config', 'POST', { view: 'page', set: [{ path: ['x'], value: 1 }] })
    ).toEqual([404, { error: 'there is no node none in the saved graph' }]);
    const [status, out] = await call('/plugins/drops/config', 'POST', {
      view: 'page',
      set: [{ path: ['ads', 'hats', 'weight'], value: -1 }],
    });
    expect(status).toBe(400);
    expect((out as { error: string }).error).toBe('the graph is refused');
    expect((await call('/plugins/drops/config', 'POST', { set: [] }))[0]).toBe(400);
    expect(file.history.list()).toHaveLength(versions);
    expect((ctxOf?.config as { ads: Record<string, { perDay: number }> }).ads['hats']?.perDay).toBe(
      2
    );
    fs.rmSync(path.join(dir, 'graph.json'));
    expect(
      await call('/plugins/drops/config', 'POST', {
        view: 'page',
        set: [{ path: ['x'], value: 1 }],
      })
    ).toEqual([409, { error: 'there is no saved graph' }]);
    await core.stop();
  });
});
