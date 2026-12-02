/**
 * What each node costs (bot-os.md D77): its handlers' time where the core dispatches events,
 * messages and timers to it, and what its instance says of its own, in `GET /status`.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { Costs } from './costs.ts';
import { DevKit, FakeConnector, fakeConnectorPlugin } from './devkit.ts';
import { definePlugin, type PluginContext } from './plugin.ts';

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
    expect(kit.core.cost('broken')).toEqual({ dispatch: { calls: 0, ms: 0, maxMs: 0 } });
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
    expect(scans()?.records).toBeGreaterThanOrEqual(6);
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
