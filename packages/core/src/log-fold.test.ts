import { describe, expect, it } from 'vitest';
import { type BusEvent, type EventHandler } from '#src/bus.ts';
import { type LogCursor, type LogPosition, MemoryEventLog } from '#src/event-log.ts';
import { type FoldContext, type FoldDoc, foldLog, type FoldSpec } from '#src/log-fold.ts';

const T0 = Date.parse('2026-11-10T12:00:00Z');
const DAY = 86_400_000;

/** Whether `type` is one of `types`: a type, or a whole namespace. */
const matches = (types: readonly string[], type: string): boolean =>
  types.some((t) => t === type || type.startsWith(`${t}.`));

/**
 * A made-up instance's log, store and bus, kept across restarts: `ctx()` is a node's context,
 * started anew each time.
 */
function world() {
  const log = new MemoryEventLog();
  const docs = new Map<string, unknown>();
  const writes: string[] = [];
  const lines: string[] = [];
  let handlers: { pattern: string; handler: EventHandler }[] = [];
  let now = T0;
  const deliver = (event: BusEvent, at: LogPosition | undefined): void => {
    for (const h of [...handlers]) if (matches([h.pattern], event.type)) h.handler(event, at);
  };
  /** Publishes to the log and the bus, as the core does. */
  const publish = (type: string, payload: Record<string, unknown> = {}, t = now): LogPosition => {
    const event = { type, t, ...payload };
    const at = log.write(event);
    deliver(event, at);
    return at;
  };
  const ctx = (): FoldContext => {
    handlers = [];
    return {
      store: {
        read: <T>(name: string) => structuredClone(docs.get(name)) as T | undefined,
        write: (name, value) => {
          writes.push(name);
          docs.set(name, structuredClone(value));
        },
      },
      events: {
        after: (cursor: LogCursor, options?: { types?: readonly string[] }) => {
          const tail = log.after(cursor);
          const types = options?.types;
          return {
            entries: tail.entries.filter(
              (e) => types === undefined || matches(types, e.entry.type)
            ),
            cursor: tail.cursor,
          };
        },
      },
      bus: {
        subscribe: (pattern, handler) => {
          const h = { pattern, handler };
          handlers.push(h);
          return () => {
            handlers = handlers.filter((x) => x !== h);
          };
        },
      },
      clock: { now: () => now },
      log: { info: (l) => lines.push(l) },
    };
  };
  return {
    log,
    docs,
    writes,
    lines,
    publish,
    deliver,
    ctx,
    tick: (ms: number) => (now += ms),
    doc: () => docs.get('tally') as (FoldDoc<Tally> & Record<string, unknown>) | undefined,
  };
}

/** A made-up fold: how many of each item the player gained, of the made-up game's events. */
type Tally = Record<string, number>;
const gains = (more: Partial<FoldSpec<Tally>> = {}): FoldSpec<Tally> => ({
  doc: 'tally',
  types: ['quest.gain'],
  init: () => ({}),
  apply: (s, e) => {
    const name = e['name'] as string;
    if (name === '') return s;
    return { ...s, [name]: (s[name] ?? 0) + 1 };
  },
  ...more,
});

describe('foldLog', () => {
  it('folds the log at its start, then what it hears, kept once a delivery is over', async () => {
    const w = world();
    w.publish('quest.gain', { name: 'rope' });
    w.publish('quest.other', { name: 'lamp' });
    w.publish('quest.gain', { name: 'rope' });
    const fold = foldLog(w.ctx(), gains());
    expect(fold.state).toEqual({});
    fold.start();
    expect(fold.state).toEqual({ rope: 2 });
    expect(w.lines).toEqual(['caught up: 2 event(s)']);
    expect(w.doc()).toEqual({
      version: 1,
      state: { rope: 2 },
      cursor: { '2026-11-10': 3 },
      updatedAt: T0,
    });

    w.tick(1000);
    w.publish('quest.gain', { name: 'map' });
    w.publish('quest.other', { name: 'lamp' });
    // From memory at once; kept once the delivery is over.
    expect(fold.state).toEqual({ rope: 2, map: 1 });
    expect(w.doc()?.state).toEqual({ rope: 2 });
    await Promise.resolve();
    expect(w.doc()).toEqual({
      version: 1,
      state: { rope: 2, map: 1 },
      cursor: { '2026-11-10': 4 },
      updatedAt: T0 + 1000,
    });
    expect(fold.cursor).toEqual({ '2026-11-10': 4 });
    expect(fold.updatedAt).toBe(T0 + 1000);
    fold.stop();
  });

  it('applies each event exactly once across restarts, those written while it was down too', async () => {
    const w = world();
    const first = foldLog(w.ctx(), gains());
    first.start();
    w.publish('quest.gain', { name: 'rope' });
    first.stop();
    expect(w.doc()?.state).toEqual({ rope: 1 });

    // While it is down: today's, an old day's (published late with its own time), a new day's.
    w.publish('quest.gain', { name: 'lamp' });
    w.publish('quest.gain', { name: 'map' }, T0 - DAY);
    w.publish('quest.gain', { name: 'rope' }, T0 + DAY);
    const second = foldLog(w.ctx(), gains());
    second.start();
    expect(second.state).toEqual({ rope: 2, lamp: 1, map: 1 });
    w.publish('quest.gain', { name: 'map' });
    await Promise.resolve();
    second.stop();

    const writes = w.writes.length;
    const third = foldLog(w.ctx(), gains());
    third.start();
    expect(third.state).toEqual({ rope: 2, lamp: 1, map: 2 });
    third.stop();
    // Nothing new: nothing applied twice, nothing written.
    expect(w.writes.length).toBe(writes);
    expect(third.rebuilt).toBe(false);
  });

  it('passes a live event the catch-up read already, and applies one after it', async () => {
    const w = world();
    // Written before it subscribed, delivered after (it starts inside that event's delivery).
    const early = w.publish('quest.gain', { name: 'rope' });
    const fold = foldLog(w.ctx(), gains());
    fold.start();
    w.deliver({ type: 'quest.gain', t: T0, name: 'rope' }, early);
    expect(fold.state).toEqual({ rope: 1 });
    w.publish('quest.gain', { name: 'rope' });
    expect(fold.state).toEqual({ rope: 2 });
    await Promise.resolve();
    expect(w.doc()?.cursor).toEqual({ '2026-11-10': 2 });
    fold.stop();
  });

  it('only moves its cursor forward, for an event published inside another’s delivery', async () => {
    const w = world();
    const fold = foldLog(w.ctx(), gains());
    fold.start();
    // The second is written after the first, but reaches it first.
    const first = w.log.write({ type: 'quest.gain', t: T0, name: 'rope' });
    const second = w.log.write({ type: 'quest.gain', t: T0, name: 'lamp' });
    w.deliver({ type: 'quest.gain', t: T0, name: 'lamp' }, second);
    w.deliver({ type: 'quest.gain', t: T0, name: 'rope' }, first);
    // Without a place in the log (no log): applied, the cursor left as it is.
    w.deliver({ type: 'quest.gain', t: T0, name: 'map' }, undefined);
    await Promise.resolve();
    expect(w.doc()).toMatchObject({
      state: { rope: 1, lamp: 1, map: 1 },
      cursor: { '2026-11-10': 2 },
    });
    fold.stop();
  });

  it('keeps its time of change for an event that changes nothing', async () => {
    const w = world();
    const fold = foldLog(w.ctx(), gains());
    fold.start();
    w.publish('quest.gain', { name: 'rope' });
    w.tick(5000);
    w.publish('quest.gain', { name: '' });
    await Promise.resolve();
    expect(w.doc()).toMatchObject({ updatedAt: T0, cursor: { '2026-11-10': 2 } });
    fold.stop();
  });

  it('rebuilds once from the whole log a state kept by another version', () => {
    const w = world();
    w.publish('quest.gain', { name: 'rope' });
    w.publish('quest.gain', { name: 'lamp' });
    const v1 = foldLog(w.ctx(), gains());
    v1.start();
    v1.stop();

    // Version 2 counts in tens: its meaning changed.
    const tens = (): FoldSpec<Tally> =>
      gains({
        version: 2,
        apply: (s, e) => ({ ...s, [e['name'] as string]: (s[e['name'] as string] ?? 0) + 10 }),
      });
    const v2 = foldLog(w.ctx(), tens());
    expect(v2.rebuilt).toBe(true);
    expect(v2.kept?.version).toBe(1);
    expect(v2.state).toEqual({});
    v2.start();
    expect(v2.state).toEqual({ rope: 10, lamp: 10 });
    expect(w.doc()).toMatchObject({ version: 2, state: { rope: 10, lamp: 10 } });
    expect(w.lines).toContain('tally: kept by version 1, rebuilt by 2 from the whole log');
    v2.stop();

    const again = foldLog(w.ctx(), tens());
    expect(again.rebuilt).toBe(false);
    again.start();
    expect(again.state).toEqual({ rope: 10, lamp: 10 });
    again.stop();
  });

  it('rebuilds a version changed over an empty log too, and keeps the new version', () => {
    const w = world();
    w.docs.set('tally', { version: 1, state: { rope: 4 }, cursor: {} });
    const fold = foldLog(w.ctx(), gains({ version: 3 }));
    fold.start();
    expect(w.doc()).toEqual({ version: 3, state: {}, cursor: {} });
    fold.stop();
  });

  it('counts a state kept without a version as its own: no rebuild, its version stamped', () => {
    const w = world();
    w.publish('quest.gain', { name: 'rope' });
    // Kept before versions: the log's event is behind its cursor, its state already counts it.
    w.docs.set('tally', { state: { rope: 1 }, cursor: { '2026-11-10': 1 }, updatedAt: T0 });
    const fold = foldLog(w.ctx(), gains({ version: 4 }));
    expect(fold.rebuilt).toBe(false);
    fold.start();
    expect(fold.state).toEqual({ rope: 1 });
    expect(w.doc()).toEqual({
      version: 4,
      state: { rope: 1 },
      cursor: { '2026-11-10': 1 },
      updatedAt: T0,
    });
    fold.stop();
    // Stamped, so that a later version finds it another's.
    const next = foldLog(w.ctx(), gains({ version: 5 }));
    expect(next.rebuilt).toBe(true);
  });

  it('checks a kept state, and fails on one it refuses', () => {
    const w = world();
    w.docs.set('tally', { version: 1, state: { rope: 'two' }, cursor: {} });
    const check = (s: unknown): Tally => {
      if (Object.values(s as object).some((v) => typeof v !== 'number'))
        throw new Error('a count is not a number');
      return s as Tally;
    };
    expect(() => foldLog(w.ctx(), gains({ check }))).toThrow('a count is not a number');
    w.docs.set('tally', { version: 1, state: { rope: 2 }, cursor: {} });
    expect(foldLog(w.ctx(), gains({ check })).state).toEqual({ rope: 2 });
  });

  it('keeps its plugin’s fields beside its own, and tells it of the catch-up and each write', async () => {
    const w = world();
    w.publish('quest.gain', { name: 'rope' });
    const said: string[] = [];
    let n = 0;
    const fold = foldLog(
      w.ctx(),
      gains({
        types: ['quest'],
        fields: () => ({ writes: ++n }),
        caughtUp: (events) => said.push(`caught ${events}`),
        saved: () => said.push('saved'),
      })
    );
    fold.start();
    w.publish('quest.gain', { name: 'lamp' });
    await Promise.resolve();
    expect(said).toEqual(['caught 1', 'saved', 'saved']);
    expect(w.doc()).toMatchObject({ writes: 2, state: { rope: 1, lamp: 1 } });
    expect(foldLog(w.ctx(), gains()).kept).toMatchObject({ writes: 2 });
    fold.stop();
  });

  it('hears nothing once stopped, and writes at its stop only what is pending', () => {
    const w = world();
    const fold = foldLog(w.ctx(), gains());
    fold.start();
    expect(w.writes).toEqual([]);
    w.publish('quest.gain', { name: 'rope' });
    fold.stop();
    expect(w.writes).toEqual(['tally']);
    w.publish('quest.gain', { name: 'lamp' });
    fold.stop();
    expect(fold.state).toEqual({ rope: 1 });
    expect(w.writes).toEqual(['tally']);
  });

  it('refuses a fold that cannot work', () => {
    const w = world();
    expect(() => foldLog(w.ctx(), gains({ version: 0 }))).toThrow(
      'fold tally: its version is a whole number from 1'
    );
    expect(() => foldLog(w.ctx(), gains({ version: 1.5 }))).toThrow('whole number');
    expect(() => foldLog(w.ctx(), gains({ types: [] }))).toThrow('fold tally: it folds no event');
  });
});
