/**
 * What each node costs (bot-os.md D77): its handlers' time where the core dispatches events,
 * messages and timers to it, and what its instance says of its own, in `GET /status`.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Costs } from './costs.ts';
import { DevKit, FakeConnector, fakeConnectorPlugin } from './devkit.ts';
import { definePlugin, type PluginContext } from './plugin.ts';
import { Stores } from './store.ts';

describe('Costs', () => {
  it('counts each call’s time per node, and its longest, even one that throws', () => {
    const c = new Costs();
    expect(c.of('a')).toEqual({ calls: 0, ms: 0, maxMs: 0 });
    expect(c.time('a', () => 7)).toBe(7);
    expect(() =>
      c.time('a', () => {
        const end = performance.now() + 2;
        while (performance.now() < end);
        throw new Error('no');
      })
    ).toThrow('no');
    const a = c.of('a');
    expect(a.calls).toBe(2);
    expect(a.maxMs).toBeGreaterThanOrEqual(2);
    expect(a.ms).toBeGreaterThanOrEqual(a.maxMs);
  });
});

describe('the reads served (D172)', () => {
  it('counts each read’s time, its longest and its bytes, per node', () => {
    const c = new Costs();
    expect(c.reads('a')).toBeUndefined();
    c.served('a', 2, 100);
    c.served('a', 5, 20);
    expect(c.reads('a')).toEqual({ calls: 2, ms: 7, maxMs: 5, bytes: 120 });
  });
});

describe('a node’s cost', () => {
  it('counts the events, messages and timers the core hands it, and adds its own', async () => {
    const connector = new FakeConnector({ account: 'irc:alice' });
    let publish: ((n: number) => void) | undefined;
    let ctx: PluginContext | undefined;
    const kit = new DevKit({
      plugins: [
        fakeConnectorPlugin('irc', connector),
        definePlugin({
          manifest: {
            id: 'game',
            kinds: ['parser'],
            description: 'A game',
            games: { registers: ['game'] },
            events: { 'game.turn': z.object({ n: z.number() }) },
          },
          create: (c) => {
            publish = (n) => c.bus.publish('game.turn', { n });
            return {};
          },
        }),
        definePlugin({
          manifest: {
            id: 'watch',
            kinds: ['stats'],
            description: 'Watches',
            inputs: {
              turns: { type: 'events', namespace: 'game' },
              chat: { type: 'chat-in', bind: { node: 'irc', reads: ['#lobby'] } },
            },
          },
          create: (c) => {
            ctx = c;
            return {
              start() {
                c.bus.subscribe('game', () => {});
                c.connector('chat').onMessage(() => {});
                c.scheduler.after('soon', 10);
              },
              onTimer() {},
              cost: () => ({ cpuMs: 3 }),
            };
          },
        }),
        definePlugin({
          manifest: { id: 'broken', kinds: ['stats'], description: 'Broken' },
          create: () => ({
            cost: () => {
              throw new Error('no idea');
            },
          }),
        }),
      ],
    });
    await kit.start();
    publish?.(1);
    publish?.(2);
    connector.hear({ chat: '#lobby', senderUsername: 'bob', text: 'hi', time: 0 });
    kit.runUntil(20);
    const watch = kit.core.cost('watch');
    expect(watch?.dispatch.calls).toBe(4);
    expect(watch?.own).toEqual({ cpuMs: 3 });
    expect(kit.core.cost('broken')).toEqual({
      dispatch: { calls: 0, ms: 0, maxMs: 0 },
      start: expect.objectContaining({ create: expect.any(Object) }) as unknown,
    });
    expect(kit.core.cost('nowhere')).toBeUndefined();
    const status = kit.core.controls.status().plugins.find((p) => p.id === 'watch');
    expect(status?.cost?.dispatch.calls).toBe(4);
    expect(ctx).toBeDefined();
    await kit.stop();
  });
});

describe('the reads of the event log (D225)', () => {
  it('counts them per node, from the first day apart from a window', () => {
    const c = new Costs();
    expect(c.logReads('a', true)).toBeUndefined();
    c.logRead('a', true, 300, 9000);
    c.logRead('a', true, 100, 9001);
    c.logRead('a', false, 2, 10);
    expect(c.logReads('a', true)).toEqual({ calls: 2, ms: 400, maxMs: 300, records: 18_001 });
    expect(c.logReads('a', false)).toEqual({ calls: 1, ms: 2, maxMs: 2, records: 10 });
    expect(c.logReads('b', false)).toBeUndefined();
  });

  it('counts a node’s reads in its cost, and warns once of a whole-log read outside its start', async () => {
    const DAY = 86_400_000;
    const T0 = Date.UTC(2026, 10, 5, 12);
    const lines: string[] = [];
    let ctx: PluginContext | undefined;
    const kit = new DevKit({
      start: T0,
      print: (l) => lines.push(l),
      history: [
        { type: 'dice.roll', t: T0 - 2 * DAY, value: 1 },
        { type: 'dice.roll', t: T0 - 1000, value: 2 },
        { type: 'other.thing', t: T0 - 1000 },
      ],
      plugins: [
        definePlugin({
          manifest: {
            id: 'dice',
            kinds: ['parser'],
            description: 'Reads the dice',
            games: { registers: ['dice'] },
            events: { 'dice.roll': z.object({ value: z.number() }) },
          },
          create: (c) => {
            ctx = c;
            // A backfill as it is created, and in its ready: its start, no warning.
            c.events.read({ type: 'dice.roll' });
            return {
              ready: () => {
                c.events.read({ type: 'dice.roll', since: T0 - 10 * DAY });
              },
            };
          },
        }),
      ],
    });
    await kit.start();
    const scans = () => kit.core.cost('dice')?.logScans;
    expect(scans()?.calls).toBe(2);
    // The records of the types it asked for, read through the index (D229): other.thing is not.
    expect(scans()?.records).toBe(4);
    expect(kit.core.cost('dice')?.logReads).toBeUndefined();
    const warned = () => lines.filter((l) => l.includes('read the whole event log'));
    expect(warned()).toEqual([]);
    // A window: counted apart, never warned of.
    expect(ctx?.events.read({ type: 'dice.roll', since: T0 - DAY })).toHaveLength(1);
    expect(kit.core.cost('dice')?.logReads?.calls).toBe(1);
    expect(warned()).toEqual([]);
    // The whole log, running: warned of once, each read counted.
    ctx?.events.read({ type: 'dice.roll' });
    ctx?.events.read();
    expect(scans()?.calls).toBe(4);
    expect(scans()?.ms).toBeGreaterThanOrEqual(scans()?.maxMs ?? 0);
    expect(warned()).toHaveLength(1);
    expect(warned()[0]).toContain('dice');
    expect(warned()[0]).toContain('D224');
    expect(warned()[0]).toContain('docs/plugin-guide.md');
    const status = kit.core.controls.status().plugins.find((p) => p.id === 'dice');
    expect(status?.cost?.logScans?.calls).toBe(4);
    await kit.stop();
  });
});

/** Holds the main thread for `ms`. */
const busy = (ms: number): void => {
  const end = performance.now() + ms;
  while (performance.now() < end);
};

describe('a node’s start (D226)', () => {
  it('times each phase: when it began, its synchronous part and its whole, even one that fails', async () => {
    const c = new Costs();
    expect(c.start('a')).toBeUndefined();
    const out = await c.phase('a', 'create', async () => {
      busy(2);
      await new Promise((r) => setTimeout(r, 20));
      return 7;
    });
    expect(out).toBe(7);
    await expect(
      c.phase('a', 'start', () => {
        busy(2);
        throw new Error('no');
      })
    ).rejects.toThrow('no');
    await expect(c.phase('a', 'ready', () => Promise.reject(new Error('late')))).rejects.toThrow(
      'late'
    );
    const s = c.start('a');
    expect(Object.keys(s ?? {})).toEqual(['ms', 'create', 'start', 'ready']);
    expect(s?.create?.syncMs).toBeGreaterThanOrEqual(2);
    expect(s?.create?.ms).toBeGreaterThanOrEqual(15);
    expect(s?.create?.syncMs).toBeLessThan(s?.create?.ms ?? 0);
    // One that throws as it is called: all of it synchronous.
    expect(s?.start?.syncMs).toBe(s?.start?.ms);
    expect(s?.start?.at).toBeGreaterThan(s?.create?.at ?? Infinity);
    expect(s?.ms).toBeCloseTo((s?.create?.ms ?? 0) + (s?.start?.ms ?? 0) + (s?.ready?.ms ?? 0), 6);
  });

  it('is in each node’s cost, its phases in order', async () => {
    const kit = new DevKit({
      plugins: [
        definePlugin({
          manifest: { id: 'slow', kinds: ['stats'], description: 'Slow to start' },
          create: () => {
            busy(3);
            return {
              start: () => busy(2),
              ready: async () => {
                await new Promise((r) => setTimeout(r, 5));
              },
            };
          },
        }),
        definePlugin({
          manifest: { id: 'plain', kinds: ['stats'], description: 'No start of its own' },
          create: () => ({}),
        }),
      ],
    });
    await kit.start();
    const slow = kit.core.cost('slow')?.start;
    expect(slow?.migrate).toBeDefined();
    expect(slow?.create?.syncMs).toBeGreaterThanOrEqual(3);
    expect(slow?.start?.syncMs).toBeGreaterThanOrEqual(2);
    expect(slow?.ready?.ms).toBeGreaterThanOrEqual(4);
    const plain = kit.core.cost('plain')?.start;
    expect(Object.keys(plain ?? {}).sort()).toEqual(['create', 'migrate', 'ms']);
    // The nodes start one after another, in load order: the second began after the first's start.
    expect(plain?.migrate?.at).toBeGreaterThan((slow?.start?.at ?? 0) + (slow?.start?.ms ?? 0));
    expect(kit.core.boot().times).toMatchObject({ graph: expect.any(Number) as unknown });
    await kit.stop();
  });
});

describe('a node’s calls to its store (D226)', () => {
  it('counts each kind, its time, its longest, a file’s bytes and the files listed', () => {
    const c = new Costs();
    expect(c.storeIo('a')).toBeUndefined();
    const store = c.timedStore('a', new Stores().open('a'));
    store.write('doc', { n: 1 });
    expect(store.read<{ n: number }>('doc')).toEqual({ n: 1 });
    expect(store.read('none')).toBeUndefined();
    expect(store.names()).toEqual(['doc']);
    store.remove('doc');
    store.files.write('a.png', new Uint8Array(10));
    store.files.write('b.png', new Uint8Array(5), { type: 'image/png' });
    expect(store.files.read('a.png')?.byteLength).toBe(10);
    expect(store.files.read('none.png')).toBeUndefined();
    expect(store.files.list()).toHaveLength(2);
    expect(store.files.info('b.png')?.size).toBe(5);
    expect(store.files.limit().used).toBe(15);
    store.files.delete('b.png');
    // One that throws: counted all the same.
    expect(() => store.read('../out')).toThrow();
    const io = c.storeIo('a');
    expect(Object.keys(io ?? {})).toEqual([
      'read',
      'write',
      'remove',
      'names',
      'files.read',
      'files.write',
      'files.delete',
      'files.list',
      'files.info',
      'files.limit',
    ]);
    expect(io?.read?.calls).toBe(3);
    expect(io?.read?.bytes).toBeUndefined();
    expect(io?.['files.write']).toMatchObject({ calls: 2, bytes: 15 });
    expect(io?.['files.read']).toMatchObject({ calls: 2, bytes: 10 });
    expect(io?.['files.list']).toMatchObject({ calls: 1, items: 2 });
    expect(io?.['files.list']?.bytes).toBeUndefined();
    expect(io?.write?.ms).toBeGreaterThanOrEqual(io?.write?.maxMs ?? Infinity);
  });

  it('is in each node’s cost, as GET /status gives it', async () => {
    let ctx: PluginContext | undefined;
    const kit = new DevKit({
      plugins: [
        definePlugin({
          manifest: { id: 'keeper', kinds: ['stats'], description: 'Keeps things' },
          create: (c) => {
            ctx = c;
            c.store.write('seen', 1);
            return {};
          },
        }),
      ],
    });
    await kit.start();
    ctx?.store.files.list();
    const io = kit.core.cost('keeper')?.storeIo;
    expect(io?.write?.calls).toBe(1);
    expect(io?.['files.list']).toMatchObject({ calls: 1, items: 0 });
    expect(
      kit.core.controls.status().plugins.find((p) => p.id === 'keeper')?.cost?.storeIo
    ).toEqual(io);
    await kit.stop();
  });
});

describe('the calls of a node by others, and its own timers (D228)', () => {
  it('counts each call by its caller, and each timer apart and among its handlers', () => {
    const c = new Costs();
    expect(c.calledOf('a')).toBeUndefined();
    expect(c.timers('a')).toBeUndefined();
    expect(c.called('a', 'b', () => 5)).toBe(5);
    expect(() =>
      c.called('a', 'c', () => {
        throw new Error('no');
      })
    ).toThrow('no');
    c.called('a', 'b', () => 1);
    const called = c.calledOf('a');
    expect(called?.calls).toBe(3);
    expect(called?.by['b']?.calls).toBe(2);
    expect(called?.by['c']?.calls).toBe(1);
    expect(called?.ms).toBeGreaterThanOrEqual(called?.maxMs ?? Infinity);
    expect(c.timer('a', () => 'fired')).toBe('fired');
    expect(c.timers('a')?.calls).toBe(1);
    expect(c.of('a').calls).toBe(1);
  });

  it('is in each node’s cost: the calls of its interface, by caller, and its clock’s timers', async () => {
    let shop: PluginContext | undefined;
    const kit = new DevKit({
      graph: {
        version: 2,
        nodes: [
          { id: 'store', plugin: 'store' },
          { id: 'shop', plugin: 'shop' },
        ],
        edges: [{ from: 'store', to: 'shop.store' }],
      },
      plugins: [
        definePlugin({
          manifest: {
            id: 'store',
            kinds: ['state'],
            description: 'Keeps prices',
            interface: {
              state: { price: { help: 'A price', input: z.object({}), output: z.number() } },
              actions: { restock: { help: 'Restocks', input: z.object({}) } },
            },
          },
          create: () => ({
            interface: { state: { price: () => 3 }, actions: { restock: () => undefined } },
          }),
        }),
        definePlugin({
          manifest: {
            id: 'shop',
            kinds: ['actor'],
            description: 'Asks for prices',
            inputs: {
              store: {
                type: 'interface',
                plugin: 'store',
                members: ['state.price', 'actions.restock'],
              },
            },
          },
          create: (c) => {
            shop = c;
            return {};
          },
        }),
      ],
    });
    await kit.start();
    const store = shop?.use<{
      state: { price(i: object): number };
      actions: { restock(i?: unknown): unknown };
    }>('store');
    expect(store?.state.price({})).toBe(3);
    store?.state.price({});
    await store?.actions.restock();
    // Its own timers, on the clock its context gives it.
    let fired = 0;
    shop?.clock.setTimeout(() => (fired += 1), 10);
    const cleared = shop?.clock.setTimeout(() => (fired += 10), 10);
    shop?.clock.clearTimeout(cleared);
    expect(shop?.clock.now()).toBe(kit.clock.now());
    kit.runUntil(kit.clock.now() + 20);
    expect(fired).toBe(1);
    const cost = kit.core.cost('store');
    expect(cost?.called?.calls).toBe(3);
    expect(cost?.called?.by['shop']?.calls).toBe(3);
    expect(kit.core.cost('shop')?.called).toBeUndefined();
    expect(kit.core.cost('shop')?.timers?.calls).toBe(1);
    expect(kit.core.cost('shop')?.dispatch.calls).toBe(1);
    await kit.stop();
  });
});
