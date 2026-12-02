/**
 * Levels on what the instance keeps and prints, and repeated lines collapsed (bot-os.md D204, #84).
 * Made up: a `quest` game whose parser publishes a routine `quest.tick` and a `quest.gain`, and a
 * `tally` state that reduces `quest.tick`.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { VirtualClock } from './clock.ts';
import { DevKit } from './devkit.ts';
import {
  COLLAPSE_SHAPES,
  COLLAPSE_WINDOW_MS,
  keeps,
  LEVEL_KEY,
  levelOfRecord,
  LineCollapser,
  parseLevel,
  shapeOf,
  withoutLevel,
} from './log-levels.ts';
import { parseManifest } from './manifest.ts';
import { definePlugin, type Plugin, type PluginContext } from './plugin.ts';

const T0 = Date.UTC(2026, 10, 30, 16, 24);
const MIN = 60_000;

describe('the helpers', () => {
  it('read a level from text, and from a record', () => {
    expect(parseLevel(' Debug ')).toBe('debug');
    expect(parseLevel('loud')).toBeUndefined();
    expect(parseLevel(undefined)).toBeUndefined();
    expect(levelOfRecord({ type: 'a.b', t: 0 })).toBe('info');
    expect(levelOfRecord({ type: 'a.b', t: 0, [LEVEL_KEY]: 'warning' })).toBe('warning');
    expect(levelOfRecord({ type: 'a.b', t: 0, [LEVEL_KEY]: 'loud' })).toBe('info');
    const plain = { type: 'a.b', level: 3 };
    expect(withoutLevel(plain)).toBe(plain);
    expect(withoutLevel({ type: 'a.b', level: 3, [LEVEL_KEY]: 'debug' })).toEqual(plain);
  });

  it('keep info and above always, debug only when followed or needed', () => {
    expect(keeps('info', 'error', false)).toBe(true);
    expect(keeps('debug', 'info', false)).toBe(false);
    expect(keeps('debug', 'debug', false)).toBe(true);
    expect(keeps('debug', 'warning', true)).toBe(true);
  });

  it('shape a line by masking its words with digits', () => {
    expect(shapeOf('file item-6741.png (1.4 MB) would take the files to 257.4 MB')).toBe(
      shapeOf('file item-9f2.png (88 KB) would take the files to 258.1 MB').replace('KB', 'MB')
    );
    expect(shapeOf('sitting: #12, 1 player')).toBe('sitting: # # player');
  });
});

describe('LineCollapser', () => {
  const make = (windowMs?: number) => {
    const clock = new VirtualClock(T0);
    const lines: string[] = [];
    const c = new LineCollapser(clock, (l) => lines.push(l), windowMs);
    return { clock, lines, c };
  };

  it('prints a line once, then its repeats once per window with their count', () => {
    const { clock, lines, c } = make();
    for (let i = 0; i < 3278; i++) c.line('pics', `pics: warning: file ${i}.png would go over`);
    c.line('pics', 'pics: a line of another shape');
    c.line('other', 'pics: warning: file 1.png would go over');
    expect(lines).toEqual([
      'pics: warning: file 0.png would go over',
      'pics: a line of another shape',
      'pics: warning: file 1.png would go over',
    ]);
    clock.advanceTo(T0 + COLLAPSE_WINDOW_MS);
    expect(lines.slice(3)).toEqual([
      'pics: warning: file 3277.png would go over (×3,278 since 16:24 UTC)',
    ]);
    // A steady stream: one line a window, counting only that window's.
    clock.advanceTo(T0 + COLLAPSE_WINDOW_MS + MIN);
    c.line('pics', 'pics: warning: file 9.png would go over');
    c.line('pics', 'pics: warning: file 10.png would go over');
    clock.advanceTo(T0 + 2 * COLLAPSE_WINDOW_MS);
    expect(lines.slice(4)).toEqual([
      'pics: warning: file 10.png would go over (×2 since 16:34 UTC)',
    ]);
    // A window with none: forgotten, and the next one printed at once.
    clock.advanceTo(T0 + 3 * COLLAPSE_WINDOW_MS);
    c.line('pics', 'pics: warning: file 11.png would go over');
    expect(lines.slice(5)).toEqual(['pics: warning: file 11.png would go over']);
  });

  it('prints the counts still open at a flush, and follows a bounded number of shapes', () => {
    const { lines, c } = make(MIN);
    c.line('a', 'a: 1');
    c.line('a', 'a: 2');
    c.line('b', 'b: once');
    c.flush();
    expect(lines).toEqual(['a: 1', 'b: once', 'a: 2 (×2 since 16:24 UTC)']);
    // With no window, every line as it comes.
    const each = make(0);
    each.c.line('a', 'a: 1');
    each.c.line('a', 'a: 2');
    expect(each.lines).toEqual(['a: 1', 'a: 2']);
    expect(each.clock.pending).toBe(0);
    lines.length = 0;
    for (let i = 0; i < COLLAPSE_SHAPES; i++) c.line(`n${i}`, 'same');
    c.line('past', 'x 1');
    c.line('past', 'x 2');
    expect(lines.slice(-2)).toEqual(['x 1', 'x 2']);
    c.flush();
  });
});

const tick = z.object({ n: z.number() });
const gain = z.object({ item: z.string(), level: z.number() });

/** The parser: `quest.tick` declared `debug` by its manifest, `quest.gain` at `info`. */
function questParser(held: { ctx?: PluginContext }): Plugin {
  return definePlugin({
    manifest: {
      id: 'quest',
      kinds: ['parser'],
      description: 'reads a made-up game',
      games: { registers: ['quest'] },
      events: { 'quest.tick': tick, 'quest.gain': gain },
      levels: { 'quest.tick': 'debug', 'quest.note': 'debug' },
    },
    create: (ctx) => {
      held.ctx = ctx;
      return {};
    },
  });
}

/** A listener that hears every quest event, whatever the log keeps. */
function listener(heard: string[]): Plugin {
  return definePlugin({
    manifest: {
      id: 'listener',
      kinds: ['actor'],
      description: 'hears the game',
      inputs: { quest: { type: 'events', namespace: 'quest' } },
    },
    create: (ctx) => {
      ctx.bus.subscribe('quest', (e) => heard.push(e.type));
      return {};
    },
  });
}

/** A state that reduces `quest.tick`: it needs that type kept in the log (D72). */
const tally: Plugin = definePlugin({
  manifest: {
    id: 'tally',
    kinds: ['stats'],
    description: 'counts the ticks',
    inputs: { quest: { type: 'events', namespace: 'quest', types: ['quest.tick'] } },
  },
  create: () => ({}),
});

async function run(o: { logLevel?: 'debug' | 'info'; node?: 'debug'; state?: boolean } = {}) {
  const held: { ctx?: PluginContext } = {};
  const heard: string[] = [];
  const lines: string[] = [];
  const kit = new DevKit({
    start: T0,
    plugins: [questParser(held), listener(heard), ...(o.state === true ? [tally] : [])],
    print: (l) => lines.push(l),
    collapseMs: COLLAPSE_WINDOW_MS,
    ...(o.logLevel === undefined ? {} : { logLevel: o.logLevel }),
    graph: (g) => ({
      ...g,
      nodes: g.nodes.map((n) =>
        n.id === 'quest' && o.node !== undefined ? { ...n, logLevel: o.node } : n
      ),
    }),
  });
  await kit.start();
  const ctx = held.ctx as PluginContext;
  const logged = () =>
    kit.log.records
      .filter((r) => r.type.startsWith('quest.'))
      .map((r) => `${r.type} ${levelOfRecord(r)}`);
  return { kit, ctx, heard, lines, logged };
}

describe('the levels in the core', () => {
  it('leaves a debug event out of the log, and still tells it to every subscriber', async () => {
    const { kit, ctx, heard, logged, lines } = await run();
    ctx.bus.publish('quest.tick', { n: 1 });
    ctx.bus.publish('quest.tick', { n: 2 }, { level: 'info' });
    ctx.bus.publish('quest.gain', { item: 'torch', level: 3 }, T0 + 1);
    ctx.bus.publish('quest.gain', { item: 'rope', level: 4 }, { t: T0 + 2, level: 'warning' });
    ctx.record('quest.note', { text: 'routine' });
    ctx.record('quest.note', { text: 'worth keeping' }, { level: 'info' });
    expect(heard).toEqual(['quest.tick', 'quest.tick', 'quest.gain', 'quest.gain']);
    expect(logged()).toEqual([
      'quest.tick info',
      'quest.gain info',
      'quest.gain warning',
      'quest.note info',
    ]);
    // Read back as written, without the level the log keeps beside it; a game's own `level`, its.
    const gains = ctx.events.read({ type: 'quest.gain', since: T0, until: T0 + 10 });
    expect(gains.map((g) => [g['item'], g['level'], Object.hasOwn(g, '@level')])).toEqual([
      ['torch', 3, false],
      ['rope', 4, false],
    ]);
    expect(ctx.events.after({}).entries.some((e) => Object.hasOwn(e.entry, '@level'))).toBe(false);
    // Its lines: a debug one not printed, the others with their level but info.
    ctx.log.debug('planned');
    ctx.log.info('sent');
    ctx.log.warn('slow');
    ctx.log.error('broken');
    expect(lines.filter((l) => l.startsWith('quest: '))).toEqual([
      'quest: sent',
      'quest: warning: slow',
      'quest: error: broken',
    ]);
    await kit.stop();
  });

  it('keeps a node’s debug events while it is followed, or the instance’s', async () => {
    const node = await run({ node: 'debug' });
    node.ctx.bus.publish('quest.tick', { n: 1 });
    node.ctx.log.debug('planned');
    expect(node.logged()).toEqual(['quest.tick debug']);
    expect(node.lines).toContain('quest: debug: planned');
    await node.kit.stop();
    const all = await run({ logLevel: 'debug' });
    all.ctx.bus.publish('quest.tick', { n: 1 });
    expect(all.logged()).toEqual(['quest.tick debug']);
    await all.kit.stop();
  });

  it('never leaves out a type a state reduces, whatever its level (D72)', async () => {
    const { kit, ctx, logged } = await run({ state: true });
    ctx.bus.publish('quest.tick', { n: 1 });
    ctx.record('quest.note', { text: 'routine' });
    expect(logged()).toEqual(['quest.tick debug']);
    await kit.stop();
  });

  it('collapses a node’s repeated lines, and prints their count as the instance stops', async () => {
    const { kit, ctx, lines } = await run();
    for (let i = 0; i < 5; i++) ctx.log.warn(`file ${i}.png would take the files over`);
    await kit.stop();
    expect(lines.filter((l) => l.startsWith('quest: '))).toEqual([
      'quest: warning: file 0.png would take the files over',
      'quest: warning: file 4.png would take the files over (×5 since 16:24 UTC)',
    ]);
  });
});

describe('a manifest’s levels', () => {
  it('are of its own namespaces', () => {
    expect(() =>
      parseManifest({
        id: 'quest',
        kinds: ['parser'],
        description: 'reads',
        games: { registers: ['quest'] },
        levels: { 'quest.tick': 'debug', 'quest-ish.x': 'debug', 'other.x': 'debug' },
      })
    ).toThrow('namespace other is neither among games.registers nor its id');
  });
});
