import {
  type BusEvent,
  Core,
  CoreEventLog,
  definePlugin,
  type Plugin,
  type PluginContext,
  VirtualClock,
} from '@megabottron1999/core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  ANNOUNCED_DOC,
  type Announcement,
  type Mark,
  STATE_DOC,
  statePlugin,
} from '#src/state-plugin.ts';

const DAY = 86_400_000;
const T0 = Date.parse('2026-11-10T12:00:00Z');

/** A made-up game's events: a full inventory, an item gained, gold lost (an amount, or unknown). */
const questEvents = {
  'quest.inventory': z.object({
    items: z.array(z.object({ name: z.string(), count: z.number() })),
    gold: z.number(),
  }),
  'quest.gain': z.object({ name: z.string() }),
  'quest.loss': z.object({ gold: z.number().optional() }),
  'quest.level': z.object({ level: z.number() }),
};

/** The made-up game's parser: publishes what the test says, at the time it says. */
function questParser(
  onStart?: (publish: (type: string, payload: object, t?: number) => void) => void
): Plugin {
  return definePlugin({
    manifest: {
      id: 'quest',
      kinds: ['parser'],
      description: 'A made-up game',
      games: { registers: ['quest'] },
      events: questEvents,
      interface: {
        actions: {
          emit: {
            help: 'Publishes an event',
            input: z.object({
              type: z.string(),
              payload: z.record(z.string(), z.unknown()),
              t: z.number().optional(),
            }),
          },
        },
      },
    },
    create: (ctx) => ({
      start() {
        onStart?.((type, payload, t) =>
          ctx.bus.publish(type, payload as Record<string, unknown>, t)
        );
      },
      interface: {
        actions: {
          emit: (i: { type: string; payload: Record<string, unknown>; t?: number }) => {
            ctx.bus.publish(i.type, i.payload, i.t);
          },
        },
      },
    }),
  });
}

const Item = z.object({
  name: z.string().describe('Item'),
  count: z.number().int().describe('Count'),
});
const QuestState = z.object({
  inventory: z
    .object({
      items: z.array(Item).describe('Items'),
      gold: z.number().describe('Gold'),
    })
    .describe('Inventory'),
  profile: z.object({ level: z.number().describe('Level') }).describe('Profile'),
});
type QuestState = z.output<typeof QuestState>;

/** What the made-up state tells of an event: an item it gained, and a level reached. */
const questEventsOwn = {
  gained: z.object({ name: z.string(), count: z.number() }),
  levelled: z.object({ level: z.number() }),
};
function questAnnounce(before: QuestState, after: QuestState): Announcement[] {
  const out: Announcement[] = after.inventory.items.flatMap((i) => {
    const had = before.inventory.items.find((b) => b.name === i.name)?.count ?? 0;
    return i.count > had
      ? [{ type: 'gained', payload: { name: i.name, count: i.count - had } }]
      : [];
  });
  if (after.profile.level > before.profile.level)
    out.push({ type: 'levelled', payload: { level: after.profile.level } });
  return out;
}

function questState(
  more: {
    reduce?: (s: QuestState, e: BusEvent) => QuestState;
    announce?: (before: QuestState, after: QuestState, e: BusEvent) => Announcement[];
    version?: number;
    /** The states its `inventory` query was handed, in order. */
    seen?: QuestState[];
  } = {}
): Plugin {
  return statePlugin<QuestState>({
    ...(more.version === undefined ? {} : { reducerVersion: more.version }),
    events: questEventsOwn,
    announce: more.announce ?? questAnnounce,
    id: 'quest-state',
    description: "The player's inventory and profile in the made-up game",
    schema: QuestState,
    initial: { inventory: { items: [], gold: 0 }, profile: { level: 1 } },
    consumes: ['quest.inventory', 'quest.gain', 'quest.loss', 'quest.level'],
    reduce:
      more.reduce ??
      ((s, e) => {
        if (e.type === 'quest.inventory')
          return {
            ...s,
            inventory: {
              items: e['items'] as QuestState['inventory']['items'],
              gold: e['gold'] as number,
            },
          };
        if (e.type === 'quest.gain') {
          const name = e['name'] as string;
          const has = s.inventory.items.some((i) => i.name === name);
          const items = has
            ? s.inventory.items.map((i) => (i.name === name ? { ...i, count: i.count + 1 } : i))
            : [...s.inventory.items, { name, count: 1 }];
          return { ...s, inventory: { ...s.inventory, items } };
        }
        if (e.type === 'quest.loss') {
          const gold = e['gold'] as number | undefined;
          return gold === undefined
            ? s
            : { ...s, inventory: { ...s.inventory, gold: s.inventory.gold - gold } };
        }
        return { ...s, profile: { level: e['level'] as number } };
      }),
    freshness: (e, changed) => {
      const marks: Record<string, Mark> = Object.fromEntries(changed.map((c) => [c, 'delta']));
      if (e.type === 'quest.inventory') marks['inventory'] = 'snapshot';
      if (e.type === 'quest.loss' && e['gold'] === undefined) marks['inventory'] = 'uncertain';
      return marks;
    },
    queries: {
      count: {
        help: 'How many of an item the player has',
        input: z.object({ name: z.string() }),
        output: z.number(),
        run: (s, input: { name: string }) =>
          s.inventory.items.find((i) => i.name === input.name)?.count ?? 0,
      },
      richest: {
        help: 'The item held most',
        output: z.string().optional(),
        run: (s) => [...s.inventory.items].sort((a, b) => b.count - a.count)[0]?.name,
      },
      inventory: {
        help: 'The inventory, whole: a subtree of the state itself',
        output: z.unknown(),
        run: (s) => {
          more.seen?.push(s);
          return s.inventory;
        },
      },
    },
  });
}

/** A made-up acting node that reads the state: it requires it (a required interface input). */
function buyer(): Plugin {
  return definePlugin({
    manifest: {
      id: 'buyer',
      kinds: ['actor'],
      description: 'Buys what the state says is missing',
      requires: ['quest-state'],
    },
    create: () => ({}),
  });
}

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'state-plugin-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

/** An instance on the test's data volume and event log, as the image's entry point makes one. */
async function boot(
  o: {
    at?: number;
    plugins?: Plugin[];
    pin?: string[];
    onRecord?: (r: BusEvent) => void;
  } = {}
) {
  const clock = new VirtualClock(o.at ?? T0);
  const log = new CoreEventLog(path.join(dir, 'events'));
  const changed: BusEvent[] = [];
  /** What it told of what happened: its own events but `changed` (D83). */
  const told: BusEvent[] = [];
  const lines: string[] = [];
  const core = new Core({
    clock,
    dataDir: path.join(dir, 'data'),
    events: log,
    print: (l) => lines.push(l),
    record: (r) => {
      if (r.type === 'quest-state.changed') changed.push(r as BusEvent);
      if (r.type === 'quest-state.gained' || r.type === 'quest-state.levelled')
        told.push(r as BusEvent);
      o.onRecord?.(r as BusEvent);
      return log.write(r);
    },
    config: { 'quest-state': { pin: o.pin ?? [] } },
  });
  core.register(...(o.plugins ?? [questParser(), questState()]));
  await core.start();
  const emit = async (
    type: string,
    payload: Record<string, unknown>,
    t?: number
  ): Promise<void> => {
    const r = await core.controls.act('quest', 'emit', {
      type,
      payload,
      ...(t === undefined ? {} : { t }),
    });
    expect(r).toEqual({ output: undefined });
    await Promise.resolve();
  };
  const read = (name: string, input?: Record<string, unknown>): unknown => {
    const r = core.controls.read('quest-state', name, input);
    if ('error' in r) throw new Error(r.error);
    return r.value;
  };
  const kept = (): Record<string, unknown> =>
    JSON.parse(
      fs.readFileSync(
        path.join(dir, 'data', 'instances', 'quest-state', `${STATE_DOC}.json`),
        'utf8'
      )
    ) as Record<string, unknown>;
  return { core, clock, log, emit, read, kept, changed, told, lines };
}

describe('statePlugin', () => {
  it('applies each event with its reducer, keeps its freshness, announces it, and answers', async () => {
    const run = await boot();
    await run.emit('quest.inventory', { items: [{ name: 'rope', count: 2 }], gold: 40 });
    await run.emit('quest.gain', { name: 'lamp' });
    await run.emit('quest.gain', { name: 'rope' });
    await run.emit('quest.loss', {});
    await run.emit('quest.level', { level: 3 });
    expect(run.read('get')).toEqual({
      inventory: {
        items: [
          { name: 'rope', count: 3 },
          { name: 'lamp', count: 1 },
        ],
        gold: 40,
      },
      profile: { level: 3 },
    });
    expect(run.read('get', { path: 'inventory.items.1.name' })).toBe('lamp');
    expect(run.read('count', { name: 'rope' })).toBe(3);
    expect(run.read('richest')).toBe('rope');
    // A full snapshot at T0, then three changes since, one of them uncertain (the loss untold).
    expect(run.read('freshness', { section: 'inventory' })).toEqual({
      snapshot: { t: T0, event: 'quest.inventory' },
      deltas: 3,
      uncertain: 1,
      updated: { t: T0, event: 'quest.loss' },
    });
    expect(run.read('freshness', { section: 'nothing' })).toEqual({ deltas: 0, uncertain: 0 });
    expect(Object.keys(run.read('freshness') as object)).toEqual(['inventory', 'profile']);
    expect(run.changed.map((c) => [c['sections'], c['refreshed']])).toEqual([
      [['inventory'], ['inventory']],
      [['inventory'], ['inventory']],
      [['inventory'], ['inventory']],
      [[], ['inventory']],
      [['profile'], ['profile']],
    ]);
    expect(run.changed[0]?.['event']).toEqual({ type: 'quest.inventory', t: T0 });
    // What a read gives is a copy: changing it changes nothing kept.
    (run.read('get', { path: 'profile' }) as { level: number }).level = 99;
    expect(run.read('get', { path: 'profile.level' })).toBe(3);
    expect(run.kept()).toMatchObject({ updatedAt: T0, batch: 5 });
    // For the owner's summary (D92): what it applied.
    expect(
      run.core
        .summary({ since: T0, until: T0 + 1 })
        .find((x) => x.node === 'quest-state')
        ?.lines.map((l) => l.text)
    ).toEqual(['5 events applied']);
    await run.core.stop();
  });

  it('runs a query on the live state, never a copy, and copies its answer (D227)', async () => {
    const seen: QuestState[] = [];
    const run = await boot({ plugins: [questParser(), questState({ seen })] });
    await run.emit('quest.inventory', { items: [{ name: 'rope', count: 2 }], gold: 40 });
    const first = run.read('inventory') as QuestState['inventory'];
    run.read('inventory');
    // Two calls, one state: handed the same object, not a copy made for each.
    expect(seen).toHaveLength(2);
    expect(seen[1]).toBe(seen[0]);
    // The answer is a copy: a caller that changes it changes nothing kept.
    expect(first).not.toBe(seen[0]?.inventory);
    first.gold = 0;
    first.items.push({ name: 'stolen', count: 9 });
    expect(run.read('get', { path: 'inventory' })).toEqual({
      items: [{ name: 'rope', count: 2 }],
      gold: 40,
    });
    // Never a stale state: an event applied, the next query sees it at once.
    await run.emit('quest.gain', { name: 'lamp' });
    expect(run.read('inventory')).toEqual({
      items: [
        { name: 'rope', count: 2 },
        { name: 'lamp', count: 1 },
      ],
      gold: 40,
    });
    expect(seen[2]).not.toBe(seen[0]);
    // A plain answer as it is.
    expect(run.read('count', { name: 'lamp' })).toBe(1);
    await run.core.stop();
  });

  it('resumes from its cursor: what was written after it, across day files, applied once', async () => {
    const first = await boot();
    await first.emit('quest.gain', { name: 'rope' });
    await first.emit('quest.gain', { name: 'rope' });
    await first.core.stop();
    const cursor = first.kept()['cursor'] as Record<string, number>;
    expect(Object.keys(cursor)).toEqual(['2026-11-10']);

    // While it is down: the parser's records go on, to today's file, to an old day's (a missed
    // message, published late with its own time) and to a new day's.
    const log = new CoreEventLog(path.join(dir, 'events'));
    log.write({ type: 'quest.gain', t: T0 + 1000, instance: 'quest', name: 'lamp' });
    log.write({ type: 'quest.gain', t: T0 - DAY, instance: 'quest', name: 'map' });
    log.write({ type: 'quest.gain', t: T0 + DAY, instance: 'quest', name: 'rope' });
    // Not its business: another instance's, another type, a record of the core's.
    log.write({ type: 'quest.gain', t: T0 + 2000, instance: 'other', name: 'nothing' });
    log.write({ type: 'core.plugin', t: T0 + 3000, plugin: 'quest' });

    const second = await boot({ at: T0 + DAY + 60_000 });
    // In the log's order: each day's as written, the days merged by time (the old day's first).
    expect(second.read('get', { path: 'inventory.items' })).toEqual([
      { name: 'rope', count: 3 },
      { name: 'map', count: 1 },
      { name: 'lamp', count: 1 },
    ]);
    // The catch-up announced once, its sections summed.
    expect(second.changed.map((c) => [c['sections'], c['event']])).toEqual([
      [['inventory'], undefined],
    ]);
    // Live again, at once.
    await second.emit('quest.gain', { name: 'map' });
    expect(second.read('count', { name: 'map' })).toBe(2);
    await second.core.stop();

    // Nothing new: nothing applied twice.
    const third = await boot({ at: T0 + DAY + 120_000 });
    expect(third.read('get', { path: 'inventory.items' })).toEqual([
      { name: 'rope', count: 3 },
      { name: 'map', count: 2 },
      { name: 'lamp', count: 1 },
    ]);
    expect(third.changed).toEqual([]);
    await third.core.stop();
  });

  it('rebuilds from the whole log a state kept by another reducer version, and only then', async () => {
    const first = await boot();
    await first.emit('quest.inventory', { items: [{ name: 'rope', count: 2 }], gold: 40 });
    await first.emit('quest.gain', { name: 'rope' });
    await first.core.stop();
    const file = path.join(dir, 'data', 'instances', 'quest-state', `${STATE_DOC}.json`);
    const { version, ...old } = first.kept();
    expect(version).toBe(1);
    // Kept before versions, as every state was (a level no event set marks it): its own version,
    // nothing read again, its version stamped.
    const state = old['state'] as QuestState;
    fs.writeFileSync(file, JSON.stringify({ ...old, state: { ...state, profile: { level: 7 } } }));
    const second = await boot();
    expect(second.read('get', { path: 'profile.level' })).toBe(7);
    expect(second.kept()['version']).toBe(1);
    expect(second.changed).toEqual([]);
    await second.core.stop();

    // Its reducer changed meaning: the state rebuilt once from the whole log, its freshness
    // counted again, and announced as one change of every section.
    const third = await boot({ plugins: [questParser(), questState({ version: 2 })] });
    expect(third.read('get')).toEqual({
      inventory: { items: [{ name: 'rope', count: 3 }], gold: 40 },
      profile: { level: 1 },
    });
    expect(third.read('freshness', { section: 'inventory' })).toMatchObject({
      deltas: 1,
      uncertain: 0,
    });
    expect(third.changed.map((c) => c['sections'])).toEqual([['inventory', 'profile']]);
    // Its batches go on counting, so that a crash before announcing is still told apart.
    expect(third.kept()).toMatchObject({ version: 2, batch: 3 });
    await third.core.stop();
    const fourth = await boot({ plugins: [questParser(), questState({ version: 2 })] });
    expect(fourth.changed).toEqual([]);
    expect(fourth.read('get', { path: 'inventory.items' })).toEqual([{ name: 'rope', count: 3 }]);
    await fourth.core.stop();
  });

  it('applies what a node published before it started from the log, and the rest live', async () => {
    // The parser, before the state in the load order, publishes at its start: the log holds it.
    const run = await boot({
      plugins: [questParser((publish) => publish('quest.gain', { name: 'early' })), questState()],
    });
    await run.emit('quest.gain', { name: 'late' });
    expect(run.read('get', { path: 'inventory.items' })).toEqual([
      { name: 'early', count: 1 },
      { name: 'late', count: 1 },
    ]);
    await run.core.stop();
  });

  it('keeps its state once a delivery is over, so an event published inside one is not passed', async () => {
    // Another subscriber, heard first, answers a gain with a bonus: the bonus reaches the state
    // before the gain does, though the log holds the gain first. The state is kept once both are
    // applied, its cursor past both, and a restart applies neither again.
    const echo = definePlugin({
      manifest: {
        id: 'echo',
        kinds: ['stats'],
        description: 'Answers a gain with a bonus',
        games: { registers: ['echo'] },
        events: { 'echo.bonus': z.object({}) },
        inputs: { events: { type: 'events', namespace: 'quest' } },
      },
      create: (ctx) => ({
        start() {
          ctx.bus.subscribe('quest.gain', () => ctx.bus.publish('echo.bonus', {}));
        },
      }),
    });
    const both = (): Plugin =>
      statePlugin<{ items: number; bonus: number }>({
        id: 'quest-state',
        description: 'Gains and bonuses',
        schema: z.object({ items: z.number(), bonus: z.number() }),
        initial: { items: 0, bonus: 0 },
        consumes: ['quest.gain', 'echo.bonus'],
        reduce: (s, e) =>
          e.type === 'echo.bonus' ? { ...s, bonus: s.bonus + 1 } : { ...s, items: s.items + 1 },
      });
    const run = await boot({ plugins: [questParser(), echo, both()] });
    await run.emit('quest.gain', { name: 'rope' });
    expect(run.kept()['state']).toEqual({ items: 1, bonus: 1 });
    expect(run.changed.map((c) => c['sections'])).toEqual([['bonus'], ['items']]);
    await run.core.stop();
    const again = await boot({ plugins: [questParser(), echo, both()] });
    expect(again.read('get')).toEqual({ items: 1, bonus: 1 });
    await again.core.stop();
  });

  it('announces again at its start a change kept and not known announced (a crash between)', async () => {
    const first = await boot();
    await first.emit('quest.level', { level: 4 });
    await first.core.stop();
    // The crash: the state kept with its change, the announcement's note not written.
    fs.writeFileSync(
      path.join(dir, 'data', 'instances', 'quest-state', `${ANNOUNCED_DOC}.json`),
      JSON.stringify({ batch: 0 })
    );
    const second = await boot();
    expect(second.changed.map((c) => c['sections'])).toEqual([['profile']]);
    await second.core.stop();
    const third = await boot();
    expect(third.changed).toEqual([]);
    await third.core.stop();
  });

  it('passes an event its reducer refuses, records why, and never tries it again', async () => {
    const records: BusEvent[] = [];
    const reducer = (s: QuestState, e: BusEvent): QuestState => {
      if (e['name'] === 'bad') throw new Error('no such item');
      if (e['name'] === 'odd') return { ...s, profile: { level: 'x' as unknown as number } };
      return { ...s, profile: { level: s.profile.level + 1 } };
    };
    const run = await boot({
      plugins: [questParser(), questState({ reduce: reducer })],
      onRecord: (r) => {
        if (r.type === 'quest-state.refused') records.push(r);
      },
    });
    await run.emit('quest.gain', { name: 'bad' });
    await run.emit('quest.gain', { name: 'odd' });
    await run.emit('quest.gain', { name: 'fine' });
    expect(run.read('get', { path: 'profile.level' })).toBe(2);
    expect(records.map((r) => r['reason'])).toEqual([
      'no such item',
      expect.stringContaining('a state its schema refuses'),
    ]);
    // Each raised for the owner's attention (D91), about its node.
    expect(
      run.core
        .notices()
        .filter((n) => n.kind === 'refused')
        .map((n) => [n.node, n.text, n.detail?.['event']])
    ).toEqual([
      ['quest-state', 'quest-state refused quest.gain: no such item', 'quest.gain'],
      ['quest-state', expect.stringContaining('a state its schema refuses'), 'quest.gain'],
    ]);
    // Counted for the owner's summary (D92): the events heard live, applied and refused.
    const window = { since: T0, until: T0 + 1 };
    expect(
      run.core
        .summary(window)
        .find((s) => s.node === 'quest-state')
        ?.lines.map((l) => l.text)
    ).toEqual(['1 event applied, 2 refused']);
    expect(run.core.summary({ since: T0 + 1, until: T0 + 2 })).toEqual([]);
    await run.core.stop();
    const again = await boot({ plugins: [questParser(), questState({ reduce: reducer })] });
    expect(again.read('get', { path: 'profile.level' })).toBe(2);
    await again.core.stop();
  });

  it('offers its view, its schema and its pins, and a line of it for its card', async () => {
    const run = await boot({ pin: ['inventory.items', 'inventory.gold', 'profile.level'] });
    await run.emit('quest.inventory', {
      items: [
        { name: 'rope', count: 2 },
        { name: 'lamp', count: 1 },
      ],
      gold: 40,
    });
    const view = run.core.controls.view('quest-state');
    expect(view).toMatchObject({
      value: {
        state: { inventory: { gold: 40 } },
        pin: ['inventory.items', 'inventory.gold', 'profile.level'],
        updatedAt: T0,
        freshness: { inventory: { deltas: 0 } },
      },
    });
    const schema = (
      view as unknown as { value: { schema: { properties: Record<string, unknown> } } }
    ).value.schema;
    expect(schema.properties['inventory']).toMatchObject({ description: 'Inventory' });
    const plugins = run.core.controls.status().plugins;
    expect(plugins.find((p) => p.id === 'quest-state')?.summary).toBe('2 Items · Gold: 40');
    expect(plugins.find((p) => p.id === 'quest')?.summary).toBeUndefined();
    expect(run.core.controls.view('quest')).toBeUndefined();
    expect(run.core.controls.view('nobody')).toBeUndefined();
    await run.core.stop();
  });

  it('requires its parsers: one stopped takes it down at once, and what requires it', async () => {
    // A parser stopped (a protocol changed, the owner's Stop): a state node still running would be
    // frozen in time while the nodes acting on it go on asking; it and they are inactive at once.
    const run = await boot({ plugins: [questParser(), questState(), buyer()] });
    expect(questState().manifest.inputs?.['events']?.optional).toBeUndefined();
    expect(run.core.stopNode('quest', 'its protocol changed', 'owner')).toBe(true);
    expect(run.core.state('quest-state')).toMatchObject({
      state: 'inactive',
      reason: 'needs quest (stopped)',
    });
    expect(run.core.state('buyer')).toMatchObject({
      state: 'inactive',
      reason: 'needs quest-state (inactive)',
    });
    await run.core.stop();
    // At the next start too, until its stop is cleared; and a graph without its parser is refused.
    const again = await boot({ plugins: [questParser(), questState(), buyer()] });
    expect(again.core.state('quest-state')?.state).toBe('inactive');
    await again.core.stop();
    await expect(boot({ plugins: [questState()] })).rejects.toThrow(
      /input port events \(events of quest\) is not bound/u
    );
  });

  it('on its parser’s drift keeps running, and the actors that require it stop', async () => {
    // Drift stops the actors that require the parser, through the state node too (P5, D65); the
    // state node itself, kind stats, goes on, as any node that does not act.
    let drift: PluginContext['drift'] | undefined;
    const parser = definePlugin({
      ...questParser(),
      manifest: { ...questParser().manifest, drift: { unreadAt: 1, windowMin: 5 } },
      create: (ctx) => ((drift = ctx.drift), {}),
    });
    const run = await boot({ plugins: [parser, questState(), buyer()] });
    drift?.unread({ text: 'a new line' });
    drift?.unread({ text: 'another' });
    expect(run.core.state('buyer')).toMatchObject({ state: 'stopped', stop: { source: 'drift' } });
    expect(run.core.state('quest-state')?.state).toBe('running');
    await run.core.stop();
  });

  it('refuses a pin that names no path of its state', async () => {
    await expect(boot({ pin: ['inventory.nothing'] })).rejects.toThrow(
      /no such path in the state/u
    );
  });

  describe('its own events (D83)', () => {
    const said = (run: { told: BusEvent[] }) =>
      run.told.map(({ type, t, instance: _, ...payload }) => [type, t, payload]);

    it('tells what each live event did, after the change, with its time, declared', async () => {
      const run = await boot();
      expect(Object.keys(questState().manifest.events ?? {})).toEqual([
        'quest-state.changed',
        'quest-state.gained',
        'quest-state.levelled',
      ]);
      await run.emit('quest.inventory', { items: [{ name: 'rope', count: 2 }], gold: 0 }, T0 - 5);
      await run.emit('quest.gain', { name: 'rope' }, T0 - 4);
      await run.emit('quest.level', { level: 2 }, T0 - 3);
      await run.emit('quest.loss', {}, T0 - 2);
      expect(said(run)).toEqual([
        ['quest-state.gained', T0 - 5, { name: 'rope', count: 2 }],
        ['quest-state.gained', T0 - 4, { name: 'rope', count: 1 }],
        ['quest-state.levelled', T0 - 3, { level: 2 }],
      ]);
      // Never kept: nothing of them waits in the store.
      expect(run.kept()['unannounced']).toEqual([
        expect.objectContaining({ sections: [], refreshed: ['inventory'] }),
      ]);
      await run.core.stop();
    });

    it('tells nothing of history: an event played back, or read by the catch-up', async () => {
      const first = await boot();
      await first.emit('quest.gain', { name: 'rope', playback: true });
      expect(first.read('count', { name: 'rope' })).toBe(1);
      expect(first.told).toEqual([]);
      await first.core.stop();
      // Published while it was down: applied at the next start, its change announced, no news.
      const log = new CoreEventLog(path.join(dir, 'events'));
      log.write({ type: 'quest.gain', t: T0 + 1000, instance: 'quest', name: 'lamp' });
      log.write({ type: 'quest.level', t: T0 + 2000, instance: 'quest', level: 5 });
      const second = await boot({ at: T0 + 60_000 });
      expect(second.read('get', { path: 'profile.level' })).toBe(5);
      expect(second.changed).toHaveLength(1);
      expect(second.told).toEqual([]);
      await second.emit('quest.gain', { name: 'lamp' });
      expect(said(second)).toEqual([
        ['quest-state.gained', T0 + 60_000, { name: 'lamp', count: 1 }],
      ]);
      await second.core.stop();
    });

    it('is not told again after a crash: best effort', async () => {
      const first = await boot();
      await first.emit('quest.level', { level: 4 });
      expect(first.told).toHaveLength(1);
      await first.core.stop();
      fs.writeFileSync(
        path.join(dir, 'data', 'instances', 'quest-state', `${ANNOUNCED_DOC}.json`),
        JSON.stringify({ batch: 0 })
      );
      const second = await boot();
      expect(second.changed.map((c) => c['sections'])).toEqual([['profile']]);
      expect(second.told).toEqual([]);
      await second.core.stop();
    });

    it('drops, warned, what it cannot tell; the event stays applied', async () => {
      const announce = (_b: QuestState, a: QuestState, e: BusEvent): Announcement[] => {
        if (e['name'] === 'boom') throw new Error('no idea');
        return [
          { type: 'gained', payload: { name: String(e['name']), count: 'many' } },
          { type: 'lost', payload: {} },
          { type: 'levelled', payload: { level: a.profile.level } },
        ];
      };
      const run = await boot({ plugins: [questParser(), questState({ announce })] });
      await run.emit('quest.gain', { name: 'boom' });
      await run.emit('quest.gain', { name: 'rope' });
      expect(run.read('get', { path: 'inventory.items' })).toEqual([
        { name: 'boom', count: 1 },
        { name: 'rope', count: 1 },
      ]);
      expect(said(run)).toEqual([['quest-state.levelled', T0, { level: 1 }]]);
      const warned = run.lines.filter((l) => l.includes('announced'));
      expect(warned).toEqual([
        expect.stringContaining(`quest.gain at ${T0} announced nothing: no idea`),
        expect.stringContaining('gained not announced: '),
        expect.stringContaining('lost not announced: no such event'),
      ]);
      await run.core.stop();
    });
  });

  it('refuses a spec that cannot work, naming why', () => {
    const base = {
      id: 'quest-state',
      description: 'x',
      schema: QuestState,
      initial: { inventory: { items: [], gold: 0 }, profile: { level: 1 } },
      consumes: ['quest.gain'],
      reduce: (s: QuestState) => s,
    };
    expect(() => statePlugin({ ...base, id: 'Bad' })).toThrow(/lower-case/u);
    expect(() => statePlugin({ ...base, consumes: [] })).toThrow(/consumes no event type/u);
    expect(() => statePlugin({ ...base, consumes: ['quest'] })).toThrow(/not an event type/u);
    expect(() => statePlugin({ ...base, consumes: ['quest-state.changed'] })).toThrow(/its own/u);
    expect(() =>
      statePlugin({ ...base, queries: { get: { help: '', output: z.unknown(), run: () => 1 } } })
    ).toThrow(/cannot be named get/u);
    expect(() =>
      statePlugin({
        ...base,
        initial: { inventory: { items: [], gold: 'x' }, profile: { level: 1 } } as never,
      })
    ).toThrow(/initial state does not fit/u);
    expect(() => statePlugin({ ...base, events: { changed: z.object({}) } })).toThrow(
      /cannot be named changed/u
    );
    expect(() => statePlugin({ ...base, events: { 'Item-Gained': z.object({}) } })).toThrow(
      /not an event's name/u
    );
    expect(() => statePlugin({ ...base, announce: () => [] })).toThrow(/declares no event/u);
  });

  it('fails a node whose kept state its schema refuses, and reads its namespaces apart', async () => {
    const run = await boot();
    // Something read, for its state to be kept.
    await run.emit('quest.gain', { name: 'rope' });
    await run.core.stop();
    const file = path.join(dir, 'data', 'instances', 'quest-state', `${STATE_DOC}.json`);
    fs.writeFileSync(file, JSON.stringify({ ...run.kept(), state: { inventory: 1 } }));
    const again = await boot();
    expect(again.core.state('quest-state')).toMatchObject({
      state: 'failed',
      reason: expect.stringContaining('a migration is missing'),
    });
    await again.core.stop();
    // Several namespaces: an events input each.
    const two = statePlugin({
      id: 'both',
      description: 'x',
      schema: z.object({ n: z.number() }),
      initial: { n: 0 },
      consumes: ['quest.gain', 'other.gain'],
      reduce: (s) => s,
      migrations: [],
    });
    expect(Object.keys(two.manifest.inputs ?? {})).toEqual(['quest-events', 'other-events']);
  });
});
