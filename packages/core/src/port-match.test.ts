/**
 * Ports matched by what a node is and what it carries (bot-os.md D183): an interface input's kind,
 * an events input's types, an interface input's contract.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { GraphError, type GraphInput, resolveGraph } from './graph.ts';
import { describePlugin } from './graph-view.ts';
import { type Manifest, type ManifestInput, parseManifest } from './manifest.ts';
import {
  describePort,
  type InputPort,
  mismatch,
  optionalMembers,
  type OutputPort,
} from './ports.ts';

const manifests = (...ms: ManifestInput[]): Map<string, Manifest> =>
  new Map(ms.map((m) => [m.id, parseManifest(m)]));

const problems = (g: GraphInput, ms: Map<string, Manifest>): string[] => {
  try {
    resolveGraph(g, ms);
    return [];
  } catch (e) {
    return e instanceof GraphError ? e.problems : [String(e)];
  }
};

const graph = (nodes: [string, string][], edges: { from: string; to: string }[]): GraphInput => ({
  version: 2,
  nodes: nodes.map(([id, plugin]) => ({ id, plugin })),
  edges,
});

/** A plugin of `kind` that offers `state.ready`. */
const offering = (id: string, kind: 'state' | 'actor'): ManifestInput => ({
  id,
  kinds: [kind],
  description: id,
  interface: { state: { ready: { help: 'ready', output: z.number() } } },
});

describe("an interface input's kind (D183)", () => {
  const reader: ManifestInput = {
    id: 'reader',
    kinds: ['actor'],
    description: 'reads a state',
    inputs: { state: { type: 'interface', kind: 'state', members: ['state.ready'] } },
  };

  it('binds an interface of a plugin of its kind alone, and says why another does not', () => {
    const ms = manifests(reader, offering('store', 'state'), offering('script', 'actor'));
    const input = ms.get('reader')?.inputs['state'] as InputPort;
    expect(describePort(input)).toBe('interface of a state with state.ready');
    const store = ms.get('store')?.outputs['interface'] as OutputPort;
    expect(store).toEqual({
      type: 'interface',
      plugin: 'store',
      kinds: ['state'],
      members: ['state.ready'],
      schemas: { 'state.ready': { output: expect.any(z.ZodType) } },
    });
    expect(mismatch(input, store)).toBeUndefined();
    expect(mismatch(input, ms.get('script')?.outputs['interface'] as OutputPort)).toBe(
      'script is not a state: interface of script cannot bind interface of a state with state.ready'
    );
    expect(
      problems(
        graph(
          [
            ['reader', 'reader'],
            ['script', 'script'],
          ],
          [{ from: 'script.interface', to: 'reader.state' }]
        ),
        ms
      )
    ).toEqual([
      'node reader: input port state: script is not a state: interface of script cannot bind interface of a state with state.ready (edge script.interface → reader.state)',
    ]);
  });

  it('may name its kind alone, an article before a vowel, and is drawn with it', () => {
    const ms = manifests({
      id: 'watcher',
      kinds: ['view'],
      description: 'watches a person',
      inputs: { person: { type: 'interface', kind: 'attention', optional: true } },
      view: { title: 'Watch', sections: [] },
    });
    const input = ms.get('watcher')?.inputs['person'] as InputPort;
    expect(describePort(input)).toBe('interface of an attention');
    expect(describePlugin(ms.get('watcher') as Manifest).inputs['person']).toEqual({
      type: 'interface',
      members: [],
      kind: 'attention',
      label: 'interface of an attention',
      optional: true,
    });
    expect(() =>
      parseManifest({
        id: 'bad',
        kinds: ['actor'],
        description: 'bad',
        inputs: { x: { type: 'interface', kind: 'robot' } },
      })
    ).toThrow('inputs.x.kind');
  });
});

describe("an events input's types (D183)", () => {
  /** A plugin that registers `types` in the namespace `game`. */
  const publishing = (id: string, ...types: string[]): ManifestInput => ({
    id,
    kinds: ['parser'],
    description: id,
    games: { registers: ['game'] },
    events: Object.fromEntries(types.map((t) => [t, z.object({})])),
  });
  const applying: ManifestInput = {
    id: 'ledger',
    kinds: ['state'],
    description: 'applies turns and bans',
    inputs: { events: { type: 'events', namespace: 'game', types: ['game.turn', 'game.ban'] } },
  };

  it('binds an output that registers one of the types it needs, and no other', () => {
    const ms = manifests(
      applying,
      publishing('turns', 'game.turn', 'game.score'),
      publishing('bans', 'game.ban'),
      publishing('chatter', 'game.chat')
    );
    const input = ms.get('ledger')?.inputs['events'] as InputPort;
    // Each type is one plugin's: an edge from each of two brings it both.
    for (const from of ['turns', 'bans'])
      expect(mismatch(input, ms.get(from)?.outputs['events'] as OutputPort)).toBeUndefined();
    expect(ms.get('turns')?.outputs['events']).toEqual({
      type: 'events',
      namespace: 'game',
      types: ['game.turn', 'game.score'],
    });
    expect(mismatch(input, ms.get('chatter')?.outputs['events'] as OutputPort)).toBe(
      'events of game registers none of game.turn, game.ban: events of game cannot bind events of game'
    );
    // An output whose types are not known (built by hand) is the namespace's to judge.
    expect(mismatch(input, { type: 'events', namespace: 'game' })).toBeUndefined();
    const g = graph(
      [
        ['ledger', 'ledger'],
        ['turns', 'turns'],
        ['bans', 'bans'],
        ['chatter', 'chatter'],
      ],
      [
        { from: 'turns.events', to: 'ledger.events' },
        { from: 'bans.events', to: 'ledger.events' },
        { from: 'chatter.events', to: 'ledger.events' },
      ]
    );
    expect(problems(g, ms)).toEqual([
      'node ledger: input port events: events of game registers none of game.turn, game.ban: events of game cannot bind events of game (edge chatter.events → ledger.events)',
    ]);
    expect(describePlugin(ms.get('ledger') as Manifest).inputs['events']).toMatchObject({
      needs: ['game.turn', 'game.ban'],
    });
  });

  it('refuses a type of another namespace, or not a type', () => {
    expect(() =>
      parseManifest({
        ...applying,
        inputs: { events: { type: 'events', namespace: 'game', types: ['dice.roll'] } },
      })
    ).toThrow('inputs.events.types: dice.roll is not of its namespace game');
    expect(() =>
      parseManifest({
        ...applying,
        inputs: { events: { type: 'events', namespace: 'game', types: ['turn'] } },
      })
    ).toThrow(/inputs.events/u);
  });
});

describe("an interface input's contract (D183)", () => {
  const bot = z.string();
  const sent = z.object({ chat: z.string(), t: z.number() });
  /** A state offering `state.bot` and `actions.sent`, of the schemas given. */
  const state = (id: string, botOut: z.ZodType, sentIn: z.ZodType): ManifestInput => ({
    id,
    kinds: ['state'],
    description: id,
    interface: {
      state: { bot: { help: 'its bot', output: botOut } },
      actions: { sent: { help: 'a send', input: sentIn } },
    },
  });
  const player: ManifestInput = {
    id: 'player',
    kinds: ['actor'],
    description: 'plays',
    inputs: {
      state: {
        type: 'interface',
        kind: 'state',
        contract: { 'state.bot': { output: bot }, 'actions.sent': { input: sent } },
      },
    },
  };

  it('binds an interface whose members fit it, and says why one does not', () => {
    const ms = manifests(
      player,
      // It takes less than the player sends, and gives what it expects: it fits.
      state('fits', z.string(), z.object({ chat: z.string() })),
      state('numbered', z.number(), sent),
      state('wanting', z.string(), z.object({ chat: z.string(), id: z.string() }))
    );
    const input = ms.get('player')?.inputs['state'] as InputPort;
    // Its contract's members are its members.
    expect(input).toMatchObject({ members: ['state.bot', 'actions.sent'] });
    const out = (id: string) => ms.get(id)?.outputs['interface'] as OutputPort;
    expect(mismatch(input, out('fits'))).toBeUndefined();
    expect(mismatch(input, out('numbered'))).toBe(
      'numbered does not fit its contract: state.bot: its output is a number, not string'
    );
    expect(mismatch(input, out('wanting'))).toBe(
      'wanting does not fit its contract: actions.sent: its input.id is missing'
    );
    expect(
      problems(
        graph(
          [
            ['player', 'player'],
            ['numbered', 'numbered'],
          ],
          [{ from: 'numbered.interface', to: 'player.state' }]
        ),
        ms
      )
    ).toEqual([
      'node player: input port state: numbered does not fit its contract: state.bot: its output is a number, not string (edge numbered.interface → player.state)',
    ]);
  });

  it('gives the editor the plugins offered it refuses, with why, and no schema', () => {
    const ms = manifests(
      player,
      state('fits', z.string(), sent),
      state('numbered', z.number(), sent),
      // A plugin whose ports its node's config declares is not judged by its plugin's.
      { ...state('declared', z.number(), sent), node: () => state('declared', z.number(), sent) }
    );
    const offered = [...ms.values()];
    const view = describePlugin(ms.get('player') as Manifest, offered).inputs['state'];
    expect(view).toEqual({
      type: 'interface',
      members: ['state.bot', 'actions.sent'],
      kind: 'state',
      refuses: {
        numbered:
          'numbered does not fit its contract: state.bot: its output is a number, not string',
      },
      label: 'interface of a state with state.bot, actions.sent',
      optional: false,
    });
    // Without the plugins offered: nothing refused.
    expect(describePlugin(ms.get('player') as Manifest).inputs['state']).not.toHaveProperty(
      'refuses'
    );
    // An output's schemas are the check's: not in its view.
    expect(describePlugin(ms.get('fits') as Manifest).outputs['interface']).not.toHaveProperty(
      'schemas'
    );
  });
});

describe("an interface input's optional members (D214)", () => {
  const reader: ManifestInput = {
    id: 'reader',
    kinds: ['actor'],
    description: 'reads a state',
    inputs: {
      state: {
        type: 'interface',
        kind: 'state',
        contract: {
          'state.ready': { output: z.number() },
          'state.extra': { output: z.string(), optional: true },
        },
      },
    },
  };
  const extra = (id: string, out: z.ZodType): ManifestInput => ({
    id,
    kinds: ['state'],
    description: id,
    interface: {
      state: {
        ready: { help: 'ready', output: z.number() },
        extra: { help: 'extra', output: out },
      },
    },
  });

  it('binds an interface without one, checks one offered, and still needs the others', () => {
    const ms = manifests(
      reader,
      offering('plain', 'state'),
      extra('fits', z.string()),
      extra('odd', z.number()),
      {
        id: 'bare',
        kinds: ['state'],
        description: 'bare',
        interface: { state: { extra: { help: 'extra', output: z.string() } } },
      }
    );
    const input = ms.get('reader')?.inputs['state'] as InputPort;
    expect(optionalMembers(input as { contract?: Record<string, { optional?: boolean }> })).toEqual(
      ['state.extra']
    );
    const out = (id: string) => ms.get(id)?.outputs['interface'] as OutputPort;
    expect(mismatch(input, out('plain'))).toBeUndefined();
    expect(mismatch(input, out('fits'))).toBeUndefined();
    expect(mismatch(input, out('odd'))).toBe(
      'odd does not fit its contract: state.extra: its output is a number, not string'
    );
    expect(mismatch(input, out('bare'))).toBe('bare does not declare state.ready');
    // The editor is told which members are optional, to check as the core does.
    expect(describePlugin(ms.get('reader') as Manifest).inputs['state']).toMatchObject({
      members: ['state.ready', 'state.extra'],
      optionalMembers: ['state.extra'],
    });
    expect(describePlugin(ms.get('plain') as Manifest).inputs).toEqual({});
  });
});
