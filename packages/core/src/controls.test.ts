import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { VirtualClock } from './clock.ts';
import { type Answer, type AnswerOptions, type ChatCommand, tapOf } from './commands.ts';
import { controlServer } from './control-server.ts';
import { KILLED, STOPPED } from './controls.ts';
import { Core, type CoreRecord } from './core.ts';
import { FakeConnector, fakeConnectorPlugin } from './devkit.ts';
import { lamp, showValue } from './owner-commands.ts';
import { type ActionCall, definePlugin, type PluginContext } from './plugin.ts';
import { sharedStoreId, Stores } from './store.ts';

/** An actor that sends to `#chat` on the fake account, with its controls declared. */
function actor(seen: string[], grab: (ctx: PluginContext) => void = () => {}) {
  let count = 0;
  return definePlugin({
    manifest: {
      id: 'actor',
      kinds: ['actor'],
      description: 'acts',
      inputs: { chat: { type: 'chat-in', bind: { node: 'chat', reads: [] } } },
      outputs: { chat: { type: 'chat-out', bind: { node: 'chat', sends: ['#chat'] } } },
      settings: z.object({
        loud: z.preprocess((v) => (v === 'on' ? true : v === 'off' ? false : v), z.boolean()),
        level: z.coerce.number(),
      }),
      interface: {
        state: {
          status: { help: 'how it is', output: z.object({ count: z.number() }) },
          broken: { help: 'throws', output: z.number() },
          absent: { help: 'not offered', output: z.number() },
        },
        actions: {
          bump: { help: 'counts up', input: z.object({ by: z.number().int() }) },
          refuse: { help: 'always refuses', input: z.object({}) },
        },
        commands: {
          poke: { help: 'pokes it', owner: true },
          tac: { help: 'a button', owner: true, hidden: true },
        },
      },
    },
    create: (ctx) => {
      grab(ctx);
      const values: Record<string, unknown> = { loud: false, level: 1 };
      return {
        settings: {
          apply: (key, value) => {
            values[key] = value;
          },
          read: (key) => values[key] as boolean,
        },
        interface: {
          state: {
            status: () => ({ count }),
            broken: () => {
              throw new Error('no way');
            },
          },
          actions: {
            bump: (input: { by: number }, call?: ActionCall) => {
              // The owner's controls call it as no node (D117).
              if (call === undefined || call.node !== undefined) throw new Error('not the owner');
              return (count += input.by);
            },
            refuse: () => Promise.reject(new Error('not now')),
          },
        },
        commands: {
          poke: { run: (a: Answer) => a.text('poked') },
          tac: { run: (a: Answer, r) => a.text(`tac ${r.args}`) },
        },
        off: () => seen.push('off'),
        on: () => 'actor back',
        kill: () => ({ text: 'actor stopped', buttons: [[{ label: 'On', action: 'master:on' }]] }),
        pause: (why) => seen.push(`pause ${why}`),
      };
    },
  });
}

/** A plugin whose hooks throw, and one with no controls at all. */
const broken = definePlugin({
  manifest: { id: 'broken', kinds: ['stats'], description: 'breaks' },
  create: () => ({
    off: () => {
      throw new Error('cannot stop');
    },
    kill: () => 'broken stopped',
  }),
});

function instance(more: Partial<ConstructorParameters<typeof Core>[0]> = {}) {
  const seen: string[] = [];
  const told: string[] = [];
  const records: CoreRecord[] = [];
  const lines: string[] = [];
  let ctx: PluginContext | undefined;
  const core = new Core({
    clock: new VirtualClock(1000),
    record: (r) => {
      records.push(r as CoreRecord);
      // A plugin's message is a told notice (D94), recorded: with its buttons' labels.
      if (r.type === 'core.notice' && r['kind'] === 'told') {
        const b = (r['detail'] as { buttons?: { label: string }[][] } | undefined)?.buttons;
        told.push(
          b === undefined
            ? String(r['text'])
            : `${String(r['text'])} [${b
                .flat()
                .map((x) => x.label)
                .join()}]`
        );
      }
    },
    print: (l) => lines.push(l),
    home: { label: '← Status', action: 'status' },
    ...more,
  });
  core.register(
    fakeConnectorPlugin('chat', new FakeConnector({ account: 'chat:me' })),
    actor(seen, (c) => (ctx = c)),
    broken
  );
  return {
    core,
    seen,
    told,
    records,
    lines,
    ctx: () => ctx as PluginContext,
  };
}

/** Runs a command and keeps what it answered. */
async function ask(command: ChatCommand | undefined, args = '') {
  const said: { text: string; options?: AnswerOptions }[] = [];
  await command?.run(
    {
      text: (text, _format, options) => {
        said.push({ text, ...(options === undefined ? {} : { options }) });
        return Promise.resolve(undefined);
      },
      photo: () => Promise.resolve({}),
    },
    { args }
  );
  return said;
}

describe('tapOf', () => {
  it('reads a button’s action as a command and its text', () => {
    expect(tapOf('/report 8')).toEqual({ name: 'report', args: '8' });
    expect(tapOf('opt:fast:on')).toEqual({ name: 'opt', args: 'fast:on' });
    expect(tapOf('kill')).toEqual({ name: 'kill', args: '' });
    expect(tapOf('not a command')).toBeUndefined();
  });
});

describe('Controls', () => {
  it('shows each plugin with its state, settings, reads, actions and own status', async () => {
    const { core } = instance();
    await core.start();
    expect(core.controls.status()).toEqual({
      off: false,
      boot: { phase: 'started', failures: [], times: expect.any(Object) as unknown },
      plugins: [
        expect.objectContaining({ id: 'chat', state: 'running', settings: {}, reads: [] }),
        {
          id: 'actor',
          plugin: 'actor',
          description: 'acts',
          kinds: ['actor'],
          state: 'running',
          settings: { loud: false, level: 1 },
          reads: ['status', 'broken', 'absent'],
          actions: ['bump', 'refuse'],
          status: { count: 0 },
          cost: { dispatch: { calls: 0, ms: 0, maxMs: 0 }, start: expect.any(Object) as unknown },
        },
        expect.objectContaining({ id: 'broken', state: 'running' }),
      ],
    });
  });

  it('reads and acts as the owner, refusing what is not declared', async () => {
    const { core } = instance();
    await core.start();
    expect(core.controls.read('actor', 'status')).toEqual({ value: { count: 0 } });
    expect(core.controls.read('actor', 'broken')).toEqual({ error: 'no way' });
    expect(core.controls.read('actor', 'absent')).toEqual({ error: 'actor is not running' });
    expect(core.controls.read('actor', 'secret')).toEqual({
      error: 'actor declares no read secret',
    });
    expect(core.controls.read('nobody', 'x')).toEqual({ error: 'no plugin nobody' });
    expect(await core.controls.act('actor', 'bump', { by: 2 })).toEqual({ output: 2 });
    expect(await core.controls.act('actor', 'bump', { by: 'x' })).toEqual({
      error: 'by: Invalid input: expected number, received string',
    });
    expect(await core.controls.act('actor', 'refuse', {})).toEqual({
      error: 'not now',
      refused: true,
    });
    expect(await core.controls.act('actor', 'fly', {})).toEqual({
      error: 'actor declares no action fly',
    });
    expect(await core.controls.act('nobody', 'fly', {})).toEqual({ error: 'no plugin nobody' });
    await core.stop();
    expect(await core.controls.act('actor', 'bump', { by: 1 })).toEqual({
      error: 'actor is not running',
    });
  });

  it('turns the instance off and on, kept, logged, heard, and silent meanwhile', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'controls-'));
    const { core, seen, told, records, lines, ctx } = instance({ dataDir: dir });
    await core.start();
    expect(core.controls.turnOff()).toBe('off');
    expect(core.controls.turnOff()).toBe('already off');
    expect(ctx().off()).toBe(true);
    expect(seen).toContain('off');
    expect(lines).toContain('broken: error: cannot stop');
    // Raised all the same, for the events panel: owner-notice sends no told notice while off.
    ctx().notify('only recorded');
    expect(told).toEqual(['only recorded']);
    // Kept across a restart.
    await core.stop();
    const again = instance({ dataDir: dir });
    await again.core.start();
    expect(again.core.controls.off).toBe(true);
    expect(again.core.controls.turnOn()).toBe('actor back');
    expect(again.core.controls.turnOn()).toBe('already on');
    again.ctx().notify('heard', [[{ label: 'Go', action: 'go' }]]);
    expect(again.told).toEqual(['heard [Go]']);
    expect(
      [...records, ...again.records].filter((r) => r.type === 'core.power').map((r) => r['off'])
    ).toEqual([true, false]);
    await again.core.stop();
  });

  it('shows each account with its connection, and each parser’s drift', async () => {
    const connector = new FakeConnector({ account: 'chat:me', self: 'me_' });
    const key = definePlugin({
      manifest: {
        id: 'key',
        kinds: ['connector'],
        description: 'fails to make its connector',
        account: 'api:me',
      },
      create: () => ({}),
    });
    const core = new Core({ clock: new VirtualClock(1000) });
    core.register(fakeConnectorPlugin('chat', connector), key);
    expect(core.controls.accounts()).toEqual([]);
    await core.start();
    connector.open('joined');
    expect(core.controls.accounts()).toEqual([
      {
        id: 'chat',
        plugin: 'chat',
        account: 'chat:me',
        state: 'running',
        network: 'chat',
        self: 'me_',
        connection: { state: 'connected', phase: 'joined' },
      },
      {
        id: 'key',
        plugin: 'key',
        account: 'api:me',
        state: 'failed',
        reason: 'a connector plugin offers no connector',
      },
    ]);
    expect(core.controls.drift()).toEqual(core.drift());
  });

  it('pulls the kill switch: each plugin’s own, with their ways on', async () => {
    const { core } = instance();
    await core.start();
    expect(core.controls.kill()).toEqual({
      text: 'Killed: actor stopped; broken stopped',
      buttons: [[{ label: 'On', action: 'master:on' }], [{ label: 'Kill', action: 'kill' }]],
    });
  });
});

describe('a node’s kill (D44) and stop (D64)', () => {
  it('runs its own safety stop, then stops it, kept in its instance until cleared', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'controls-'));
    const { core, seen, records, ctx } = instance({ dataDir: dir });
    await core.start();
    expect(core.controls.killNode('actor')).toEqual({ result: 'actor killed: actor stopped' });
    expect(seen).toContain(`pause ${KILLED}`);
    expect(core.controls.status().plugins[1]).toMatchObject({
      id: 'actor',
      state: 'stopped',
      reason: KILLED,
      stop: { reason: KILLED, source: 'owner', time: new Date(1000).toISOString() },
    });
    // The other nodes go on, and the stopped one's settings can still be changed.
    expect(core.controls.status().plugins[0]).toMatchObject({ id: 'chat', state: 'running' });
    expect(core.settings.set('level', 4)).toBeUndefined();
    expect(records).toContainEqual(
      expect.objectContaining({
        type: 'core.plugin',
        plugin: 'actor',
        state: 'stopped',
        reason: KILLED,
      })
    );
    expect(core.controls.status().plugins[1]).toMatchObject({ state: 'stopped' });
    // Kept across a restart: not started again.
    await core.stop();
    const again = instance({ dataDir: dir });
    await again.core.start();
    expect(again.core.controls.status().plugins[1]).toMatchObject({
      state: 'stopped',
      reason: KILLED,
      stop: { source: 'owner' },
    });
    expect(again.seen).toEqual([]);
    expect(again.core.controls.killNode('actor')).toEqual({ error: 'actor is not running' });
    // Cleared, for the next start.
    expect(again.core.controls.clearStop('actor')).toBeUndefined();
    expect(again.core.controls.clearStop('actor')).toBe('actor is not stopped');
    expect(again.core.controls.clearStop('nobody')).toBe('no plugin nobody');
    await again.core.stop();
    const third = instance({ dataDir: dir });
    await third.core.start();
    expect(third.core.controls.status().plugins[1]).toMatchObject({ state: 'running' });
    expect(third.core.controls.status().plugins[1]).not.toHaveProperty('stop');
    await third.core.stop();
  });

  it('stops a node a drift stopped, and one with no stop of its own, its error logged', async () => {
    const quiet = definePlugin({
      manifest: { id: 'quiet', kinds: ['stats'], description: 'no stop' },
      create: () => ({}),
    });
    const throws = definePlugin({
      manifest: { id: 'throws', kinds: ['stats'], description: 'bad stop' },
      create: () => ({
        kill: () => {
          throw new Error('cannot stop');
        },
        pause: () => {
          throw new Error('cannot pause');
        },
      }),
    });
    const lines: string[] = [];
    const core = new Core({ clock: new VirtualClock(1000), print: (l) => lines.push(l) });
    core.register(quiet, throws);
    await core.start();
    expect(core.controls.killNode('quiet', STOPPED)).toEqual({ result: 'quiet stopped' });
    expect(core.controls.killNode('throws')).toEqual({ result: 'throws killed' });
    expect(lines).toContain('throws: error: cannot stop');
    expect(lines).toContain('throws: error: pause: cannot pause');
    expect(core.stopNode('quiet', 'drift', 'drift')).toBe(true);
    expect(core.controls.status().plugins[0]).toMatchObject({
      state: 'stopped',
      stop: { reason: 'drift', source: 'drift' },
    });
    expect(core.controls.killNode('nobody')).toEqual({ error: 'no plugin nobody' });
    await core.stop();
    expect(core.controls.killNode('quiet')).toEqual({ error: 'quiet is not running' });
    expect(core.stopNode('quiet', 'x', 'owner')).toBe(false);
    expect(core.stopNode('nobody', 'x', 'owner')).toBe(false);
    expect(core.clearStop('nobody')).toBe(false);
  });

  it('replaces a drift’s stop with the kill, heard once', async () => {
    const { core, seen } = instance();
    await core.start();
    core.stopNode('actor', 'drift', 'drift');
    core.controls.killNode('actor');
    expect(core.controls.status().plugins[1]).toMatchObject({
      reason: KILLED,
      stop: { source: 'owner' },
    });
    expect(seen.filter((s) => s.startsWith('pause'))).toEqual(['pause drift']);
  });
});

describe('the core’s commands', () => {
  const named = (core: Core, name: string) => core.commands().find((c) => c.name === name);

  it('are the owner’s, after the plugins’, the buttons’ in no menu', async () => {
    const { core } = instance();
    await core.start();
    const commands = core.commands();
    expect(commands.map((c) => `${c.plugin} ${c.name}${c.hidden ? ' (hidden)' : ''}`)).toEqual([
      'actor poke',
      'actor tac (hidden)',
      'core plugins',
      'core kill',
      'core settings',
      'core set',
      'core off (hidden)',
      'core on (hidden)',
    ]);
    for (const c of commands) {
      expect(c.allow?.({ id: '1', owner: true })).toBe(true);
      expect(c.allow?.({ id: '2' })).toBe(false);
    }
    expect(await ask(named(core, 'tac'), 'evade:on')).toEqual([{ text: 'tac evade:on' }]);
  });

  it('end each surface’s cards with its own way home, or the core’s', async () => {
    const served: Record<string, readonly ChatCommand[]> = {};
    const surfaced = (id: string, home?: { label: string; action: string }) =>
      definePlugin({
        manifest: {
          id,
          kinds: ['connector'],
          description: 'a chat surface',
          account: `${id}:me`,
        },
        create: () => ({
          connector: new FakeConnector({ account: `${id}:me` }),
          surface: {
            serve: (commands: readonly ChatCommand[]) => (served[id] = commands),
            ...(home === undefined ? {} : { home }),
          },
        }),
      });
    const { core } = instance();
    core.register(surfaced('bot', { label: '🏠 Home', action: '/menu' }), surfaced('other'));
    await core.start();
    const foot = async (id: string, name: string): Promise<unknown> => {
      const [card] = await ask(
        served[id]?.find((c) => c.name === name),
        ''
      );
      return card?.options?.buttons?.at(-1);
    };
    expect(await foot('bot', 'plugins')).toEqual([{ label: '🏠 Home', action: '/menu' }]);
    expect(await foot('bot', 'settings')).toEqual([{ label: '🏠 Home', action: '/menu' }]);
    expect(await foot('other', 'plugins')).toEqual([{ label: '← Status', action: 'status' }]);
  });

  it('show the plugins and each one, stop one, and turn the instance off and on', async () => {
    const { core } = instance();
    await core.start();
    const [list] = await ask(named(core, 'plugins'));
    expect(list?.text).toBe(
      [
        'The bot is on. Its plugins, with their states:',
        '🟢 chat: running',
        '🟢 actor: running',
        '🟢 broken: running',
      ].join('\n')
    );
    expect(list?.options?.buttons).toEqual([
      [{ label: '🔴 Turn the bot off', action: 'off' }],
      [
        { label: 'chat', action: 'plugins:chat' },
        { label: 'actor', action: 'plugins:actor' },
      ],
      [{ label: 'broken', action: 'plugins:broken' }],
      [{ label: '← Status', action: 'status' }],
    ]);
    const [one] = await ask(named(core, 'plugins'), 'actor');
    expect(one?.text).toBe(
      [
        '🟢 actor: acts',
        'State: running',
        'loud: off',
        'level: 1',
        'Reads: status, broken, absent',
        'Actions: bump, refuse',
      ].join('\n')
    );
    // Its one action that changes its state: stop.
    expect(one?.options?.buttons).toEqual([
      [{ label: '⛔ Stop', action: 'plugins:actor:stop' }],
      [{ label: '← Plugins', action: 'plugins' }],
      [{ label: '← Status', action: 'status' }],
    ]);
    expect((await ask(named(core, 'plugins'), 'nobody'))[0]?.text).toMatch(
      /^Refused: no plugin nobody\nThe bot is on/u
    );
    const [stopped] = await ask(named(core, 'plugins'), 'actor:stop');
    expect(stopped?.text).toBe(
      [
        '⛔ actor: acts',
        `State: stopped (${STOPPED})`,
        'Stopped at 1970-01-01 00:00 UTC (owner)',
        'Started again only from the editor, then Apply.',
        'loud: off',
        'level: 1',
        'Reads: status, broken, absent',
        'Actions: bump, refuse',
      ].join('\n')
    );
    expect(stopped?.options?.buttons?.[0]).toEqual([{ label: '← Plugins', action: 'plugins' }]);
    // Stopped again, typed: the latest stop is kept.
    expect((await ask(named(core, 'plugins'), 'actor stop'))[0]?.text).toMatch(/^⛔ actor/u);
    expect((await ask(named(core, 'plugins'), 'nobody stop'))[0]?.text).toMatch(
      /^Refused: no plugin nobody\nThe bot is on/u
    );
    const [off] = await ask(named(core, 'off'));
    expect(off?.text).toMatch(/^The bot is off\./u);
    expect(off?.options?.buttons?.[0]).toEqual([{ label: '🟢 Turn the bot on', action: 'on' }]);
    expect((await ask(named(core, 'off')))[0]?.text).toMatch(/^Refused: already off/u);
    expect((await ask(named(core, 'kill')))[0]).toEqual({
      text: 'The bot is off: /on first',
      options: { buttons: [[{ label: '🟢 Turn the bot on', action: 'on' }]], keep: true },
    });
    expect((await ask(named(core, 'on')))[0]?.text).toMatch(/^actor back\nThe bot is on\./u);
    expect((await ask(named(core, 'kill')))[0]).toMatchObject({
      text: 'Killed: actor stopped; broken stopped',
      options: { keep: true },
    });
  });

  it('show the settings by plugin, with a switch for each on or off, and set them', async () => {
    const { core } = instance({ settings: z.object({ every: z.number().default(30) }) });
    await core.start();
    const [card] = await ask(named(core, 'settings'));
    expect(card?.text).toBe(
      [
        'The settings (/set <key> <value>), by plugin:',
        'core:',
        '  every: ?',
        'actor:',
        '  loud: off',
        '  level: 1',
      ].join('\n')
    );
    expect(card?.options?.buttons).toEqual([
      [{ label: '🔴 loud', action: 'set:loud:on' }],
      [{ label: '← Status', action: 'status' }],
    ]);
    expect((await ask(named(core, 'set'), 'loud:on'))[0]?.text).toContain('loud: on');
    expect((await ask(named(core, 'set'), 'level 3'))[0]?.text).toContain('level: 3');
    expect((await ask(named(core, 'set'), 'nothing'))[0]?.text).toMatch(/^Refused: no setting/u);
  });

  it('show values as the cards do', () => {
    expect([showValue(undefined), showValue(true), showValue([]), showValue(['a', 'b'])]).toEqual([
      '?',
      'on',
      'none',
      'a, b',
    ]);
    expect([lamp(true), lamp(false), lamp(undefined)]).toEqual(['🟢', '🔴', '⚪']);
  });
});

describe('controlServer', () => {
  let server: http.Server | undefined;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  it('serves the controls as JSON', async () => {
    const { core } = instance();
    await core.start();
    server = controlServer({
      controls: core.controls,
      settings: core.settings,
      graph: () => core.graph(),
      instances: () => core.instances(),
    });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const call = async (p: string, payload?: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}${p}`, {
        ...(payload === undefined
          ? {}
          : {
              method: 'POST',
              body: typeof payload === 'string' ? payload : JSON.stringify(payload),
            }),
      });
      return [res.status, await res.json()] as const;
    };
    expect((await call('/status'))[1]).toMatchObject({ off: false });
    expect((await call('/instances'))[1]).toMatchObject([
      { id: 'actor', node: 'actor', used: true },
      { id: 'broken', node: 'broken', used: true },
      { id: 'chat', plugin: 'chat', used: true },
    ]);
    expect((await call('/graph'))[1]).toMatchObject({
      version: 2,
      nodes: [{ id: 'chat' }, { id: 'actor' }, { id: 'broken' }],
    });
    const [, view] = await call('/graph/view');
    expect(view).toMatchObject({
      // The actor reads nothing, and sends through its chat-out (bot-os.md D60).
      graph: {
        version: 2,
        edges: [
          { from: 'chat.chat', to: 'actor.chat', type: 'chat-in', reads: [] },
          { from: 'actor.chat', to: 'chat.chat', type: 'chat-out', sends: ['#chat'] },
        ],
      },
      portTypes: {
        'chat-in': { shape: 'circle' },
        'chat-out': { shape: 'circle' },
        events: { shape: 'diamond' },
      },
      nodes: [
        {
          id: 'chat',
          inputs: { chat: { type: 'chat-out', network: 'chat', optional: true } },
          outputs: { chat: { type: 'chat-in', network: 'chat' } },
        },
        {
          id: 'actor',
          inputs: { chat: { type: 'chat-in', optional: false } },
          outputs: { chat: { type: 'chat-out', optional: false } },
          settingsSchema: { type: 'object' },
          interface: { actions: [{ name: 'bump' }, { name: 'refuse' }] },
        },
        { id: 'broken' },
      ],
    });
    expect(await call('/plugins/actor/clear-stop', {})).toEqual([
      409,
      { error: 'actor is not stopped' },
    ]);
    expect(await call('/plugins/actor/kill', {})).toEqual([
      200,
      { result: 'actor killed: actor stopped' },
    ]);
    expect(await call('/plugins/nobody/kill', {})).toEqual([409, { error: 'no plugin nobody' }]);
    expect((await call('/status'))[1]).toMatchObject({
      plugins: [{}, { id: 'actor', state: 'stopped', stop: { source: 'owner' } }, {}],
    });
    expect(await call('/plugins/actor/clear-stop', {})).toEqual([200, { cleared: 'actor' }]);
    expect(await call('/plugins/actor/state/status')).toEqual([200, { count: 0 }]);
    expect(await call('/plugins/actor/state/nope')).toEqual([
      404,
      { error: 'actor declares no read nope' },
    ]);
    expect(await call('/plugins/actor/actions/bump', { by: 3 })).toEqual([200, 3]);
    expect((await call('/plugins/actor/actions/bump', { by: 'x' }))[0]).toBe(400);
    expect(await call('/plugins/actor/actions/refuse', {})).toEqual([409, { error: 'not now' }]);
    expect(await call('/plugins/actor/actions/bump', 'not json')).toEqual([
      400,
      { error: expect.stringContaining('SyntaxError') },
    ]);
    expect(await call('/settings', { key: 'level', value: 5 })).toEqual([
      200,
      { loud: false, level: 5 },
    ]);
    expect((await call('/settings', { key: 'nope', value: 5 }))[0]).toBe(400);
    expect((await call('/settings'))[1]).toEqual({ loud: false, level: 5 });
    expect(await call('/kill', {})).toEqual([
      200,
      { result: 'Killed: actor stopped; broken stopped' },
    ]);
    expect(await call('/off', {})).toEqual([200, { off: true, result: 'off' }]);
    expect(await call('/on', {})).toEqual([200, { off: false, result: 'actor back' }]);
    expect(await call('/elsewhere')).toEqual([404, { error: 'not found' }]);
    expect(await call('/events')).toEqual([404, { error: 'not found' }]);
  });

  it('has no graph view before the graph is loaded, nor without one', async () => {
    const { core } = instance();
    server = controlServer({
      controls: core.controls,
      settings: core.settings,
      graph: () => core.graph(),
    });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/graph/view`);
    expect(await res.json()).toBeNull();
  });

  it('serves the instance’s health, its accounts, drift and the event log’s latest', async () => {
    const { core } = instance();
    await core.start();
    const records = [
      { type: 'core.power', t: 1000, off: true },
      { type: 'game.move', t: 2000, '@level': 'debug' },
      { type: 'core.drift', t: 3000, plugin: 'p', event: 'unread', '@level': 'warning' },
      { type: 'core.power', t: 4000, off: false },
    ];
    const spans: number[][] = [];
    server = controlServer({
      controls: core.controls,
      settings: core.settings,
      records: (from, to, match) => {
        spans.push([from, to]);
        return records.filter((r) => match(r.type));
      },
      now: () => 10 * 3_600_000,
      build: { version: '1.2.3', commit: 'abcdef0123456789' },
    });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const get = async (p: string) => {
      const res = await fetch(`http://127.0.0.1:${port}${p}`);
      expect(res.headers.get('cache-control')).toBe('no-store');
      return [res.status, await res.json()] as const;
    };
    const [, health] = await get('/instance');
    expect(health).toMatchObject({
      off: false,
      version: '1.2.3',
      commit: 'abcdef0123456789',
      node: process.version,
      plugins: { running: 3 },
      accounts: { closed: 1 },
    });
    expect(typeof (health as { uptimeS: unknown }).uptimeS).toBe('number');
    expect((await get('/accounts'))[1]).toMatchObject([{ id: 'chat', account: 'chat:me' }]);
    expect(await get('/drift')).toEqual([200, []]);
    expect((await get('/events'))[1]).toEqual([...records].reverse());
    expect(spans.at(-1)).toEqual([10 * 3_600_000 - 24 * 3_600_000, 10 * 3_600_000]);
    expect((await get('/events?type=core.&limit=2&hours=2'))[1]).toEqual([records[3], records[2]]);
    expect(spans.at(-1)).toEqual([8 * 3_600_000, 10 * 3_600_000]);
    expect((await get('/events?limit=nope&hours=-1'))[1]).toHaveLength(4);
    // By level (D204): a record without one is `info`; a level unknown, every record.
    expect((await get('/events?level=warning'))[1]).toEqual([records[2]]);
    expect((await get('/events?level=info'))[1]).toEqual([records[3], records[2], records[0]]);
    expect((await get('/events?level=loud'))[1]).toHaveLength(4);
    expect(spans.at(-1)?.[0]).toBe(10 * 3_600_000 - 24 * 3_600_000);
    expect((await get('/plugins/act%6Fr/state/st%61tus'))[1]).toEqual({ count: 0 });
  });

  it('serves a connector’s surfaces, once it runs and while it can tell', async () => {
    const lobby = { id: '-1001', title: 'The Lobby', kind: 'group' as const, lastActive: 5 };
    const quest = { id: '@QuestBot', title: 'Quest Bot', kind: 'bot' as const };
    const listing = new FakeConnector({ account: 'list:me', surfaces: [lobby, quest] });
    const core = new Core({ clock: new VirtualClock(1000) });
    core.register(
      fakeConnectorPlugin('chat', new FakeConnector({ account: 'chat:me' })),
      fakeConnectorPlugin('list', listing),
      broken
    );
    core.load();
    expect(await core.controls.surfaces('list')).toEqual({
      running: false,
      listed: false,
      surfaces: [],
    });
    await core.start();
    server = controlServer({ controls: core.controls, settings: core.settings });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const get = async (p: string) => {
      const res = await fetch(`http://127.0.0.1:${port}${p}`);
      return [res.status, await res.json()] as const;
    };
    expect(await get('/accounts/list/surfaces')).toEqual([409, { error: 'not connected' }]);
    listing.open();
    expect(await get('/accounts/list/surfaces')).toEqual([
      200,
      { running: true, listed: true, surfaces: [lobby, quest] },
    ]);
    expect((await get('/accounts/list/surfaces?search=quest&limit=1'))[1]).toMatchObject({
      surfaces: [quest],
    });
    expect(await get('/accounts/chat/surfaces')).toEqual([
      200,
      { running: true, listed: false, surfaces: [] },
    ]);
    expect(await get('/accounts/broken/surfaces')).toEqual([404, { error: 'no such connector' }]);
    expect(await get('/plugins/chat/queue')).toEqual([
      200,
      { account: 'chat:me', entries: [], coalesced: { count: 0, pairs: [] } },
    ]);
    expect(await get('/accounts/nobody/surfaces')).toEqual([404, { error: 'no such connector' }]);
    await core.stop();
  });

  it('serves the people a connector has seen, once it runs (D167)', async () => {
    const seeing = new FakeConnector({ account: 'tg:me', people: true });
    const core = new Core({ clock: new VirtualClock(1000) });
    core.register(
      fakeConnectorPlugin('tg', seeing),
      fakeConnectorPlugin('chat', new FakeConnector({ account: 'chat:me' })),
      broken
    );
    core.load();
    expect(core.controls.people('tg')).toEqual({ running: false, people: [] });
    await core.start();
    seeing.hear({ chat: '-1001', senderId: '1001', senderUsername: 'alice', text: 'hi', time: 5 });
    seeing.hear({ chat: '-1001', senderId: '1002', senderName: 'Bob Stone', text: 'hi', time: 6 });
    server = controlServer({ controls: core.controls, settings: core.settings });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const get = async (p: string) => {
      const res = await fetch(`http://127.0.0.1:${port}${p}`);
      return [res.status, await res.json()] as const;
    };
    expect(await get('/accounts/tg/people')).toEqual([
      200,
      {
        running: true,
        people: [
          { id: '1002', name: 'Bob Stone', seen: 6 },
          { id: '1001', username: 'alice', seen: 5 },
        ],
      },
    ]);
    expect((await get('/accounts/tg/people?search=ALI&limit=1'))[1]).toMatchObject({
      people: [{ id: '1001' }],
    });
    // A connector that keeps no directory has seen no one.
    expect(await get('/accounts/chat/people')).toEqual([200, { running: true, people: [] }]);
    expect(await get('/accounts/broken/people')).toEqual([404, { error: 'no such connector' }]);
    expect(await get('/accounts/nobody/people')).toEqual([404, { error: 'no such connector' }]);
    await core.stop();
  });

  it('names the graph’s people, every connector’s merged, the latest sighting winning (D206)', async () => {
    const bot = new FakeConnector({ account: 'tg:bot', people: true });
    const user = new FakeConnector({ account: 'tg:me', people: true });
    let ctx: PluginContext | undefined;
    const namer = definePlugin({
      manifest: { id: 'namer', kinds: ['actor'], description: 'names people it keeps by id' },
      create: (c) => {
        ctx = c;
        return {};
      },
    });
    const core = new Core({ clock: new VirtualClock(1000) });
    core.register(
      fakeConnectorPlugin('bot', bot),
      fakeConnectorPlugin('user', user),
      fakeConnectorPlugin('chat', new FakeConnector({ account: 'chat:me' })),
      namer
    );
    core.load();
    // Nothing runs yet: no one is known.
    expect(core.controls.resolvePeople(['1001'])).toEqual({});
    await core.start();
    bot.hear({ chat: '-1001', senderId: '1001', senderUsername: 'alice', text: 'hi', time: 5 });
    user.hear({ chat: '-1001', senderId: '1001', senderUsername: 'alice_b', text: 'hi', time: 9 });
    user.hear({ chat: '-1001', senderId: '1002', senderName: 'Bob Stone', text: 'hi', time: 6 });
    bot.hear({ chat: '-1001', senderId: '1003', senderUsername: 'QuestBot', text: 'hi', time: 7 });
    // A plugin with no chat edge reads them through its context.
    expect(ctx?.people.person('1001')).toEqual({ id: '1001', username: 'alice_b', seen: 9 });
    expect(ctx?.people.person('@questbot')?.id).toBe('1003');
    expect(ctx?.people.person('1009')).toBeUndefined();
    server = controlServer({ controls: core.controls, settings: core.settings });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const post = async (body: unknown) => {
      const res = await fetch(`http://127.0.0.1:${port}/people/resolve`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      return [res.status, await res.json()] as const;
    };
    expect(await post({ ids: ['1001', 1002, '1009'] })).toEqual([
      200,
      {
        people: {
          '1001': { id: '1001', username: 'alice_b', seen: 9 },
          '1002': { id: '1002', name: 'Bob Stone', seen: 6 },
        },
      },
    ]);
    // Usernames too (D235), `@` or not, without case: the person as the latest sighting knows them,
    // keyed by what was asked.
    expect(await post({ ids: ['alice', '@QuestBot', 'questbot', '@nobody'] })).toEqual([
      200,
      {
        people: {
          alice: { id: '1001', username: 'alice_b', seen: 9 },
          '@QuestBot': { id: '1003', username: 'QuestBot', seen: 7 },
          questbot: { id: '1003', username: 'QuestBot', seen: 7 },
        },
      },
    ]);
    expect(await post({ ids: 'alice' })).toEqual([
      400,
      { error: 'ids: a list of ids or usernames' },
    ]);
    expect(await post({ ids: ['1001', 1.5] })).toEqual([
      400,
      { error: 'ids.1: an id or a username, a text or a whole number' },
    ]);
    expect(await post({ ids: Array.from({ length: 1001 }, (_, i) => String(i)) })).toEqual([
      400,
      { error: 'ids: at most 1000' },
    ]);
    await core.stop();
  });

  it('lists the chats its network’s other connectors see and it does not (peers, D96)', async () => {
    const lobby = { id: '-1001', title: 'The Lobby', kind: 'group' as const, aliases: ['@lobby'] };
    const ada = { id: '@ada_x', title: 'Ada', kind: 'private' as const, aliases: ['5'] };
    const hall = { id: '-1002', title: 'Guild Hall', kind: 'group' as const };
    const bot = new FakeConnector({
      account: 'tg:bot',
      surfaces: [{ ...lobby }, { id: '5', title: 'Ada', kind: 'private' }],
    });
    const user = new FakeConnector({ account: 'tg:user', surfaces: [lobby, ada, hall] });
    const down = new FakeConnector({ account: 'tg:down', surfaces: [hall] });
    const other = new FakeConnector({
      account: 'irc:me',
      surfaces: [{ id: '#a', title: '#a', kind: 'group' }],
    });
    const core = new Core({ clock: new VirtualClock(1000) });
    core.register(
      fakeConnectorPlugin('bot', bot),
      fakeConnectorPlugin('user', user),
      fakeConnectorPlugin('down', down),
      fakeConnectorPlugin('irc', other)
    );
    core.load();
    await core.start();
    for (const c of [bot, user, other]) c.open();
    expect(await core.controls.surfaces('bot', {}, true)).toEqual({
      running: true,
      listed: true,
      surfaces: [lobby, { id: '5', title: 'Ada', kind: 'private' }],
      peers: [{ connector: 'user', surfaces: [hall] }],
    });
    expect((await core.controls.surfaces('bot'))?.peers).toBeUndefined();
    await core.stop();
  });

  it('leaves its own account out of its peers’ chats: a chat with itself is none', async () => {
    const owner = { id: '42', title: 'Ada', kind: 'private' as const, aliases: ['@Ada_X'] };
    const hall = { id: '-1002', title: 'Guild Hall', kind: 'group' as const };
    const bot = new FakeConnector({ account: 'tg:bot', surfaces: [owner, hall] });
    const user = new FakeConnector({ account: 'tg:user', self: 'ada_x', surfaces: [] });
    const core = new Core({ clock: new VirtualClock(1000) });
    core.register(fakeConnectorPlugin('bot', bot), fakeConnectorPlugin('user', user));
    core.load();
    await core.start();
    for (const c of [bot, user]) c.open();
    expect((await core.controls.surfaces('user', {}, true))?.peers).toEqual([
      { connector: 'bot', surfaces: [hall] },
    ]);
    await core.stop();
  });
});

describe('reads with an input, and a node’s state for the viewer (bot-os.md D72)', () => {
  let server: http.Server | undefined;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));
  it('parses a read’s input, serves a node’s view and its card’s line, and says why not', async () => {
    let fail = false;
    const keeper = definePlugin({
      manifest: {
        id: 'keeper',
        kinds: ['stats'],
        description: 'keeps a state',
        interface: {
          state: {
            at: {
              help: 'a value',
              input: z.object({ path: z.string().optional() }),
              output: z.unknown(),
            },
          },
        },
      },
      create: () => ({
        interface: { state: { at: (i: { path?: string }) => i.path ?? 'all' } },
        view: {
          read: () => {
            if (fail) throw new Error('unreadable');
            return { schema: { type: 'object' }, state: { n: 1 }, pin: ['n'] };
          },
          summary: () => {
            if (fail) throw new Error('no line');
            return 'n: 1';
          },
        },
      }),
    });
    const lines: string[] = [];
    const core = new Core({ clock: new VirtualClock(1000), print: (l) => lines.push(l) });
    core.register(keeper, broken);
    await core.start();
    expect(core.controls.read('keeper', 'at', { path: 'n' })).toEqual({ value: 'n' });
    expect(core.controls.read('keeper', 'at')).toEqual({ value: 'all' });
    expect(core.controls.read('keeper', 'at', { path: 3 })).toEqual({
      error: expect.stringContaining('path:'),
    });
    expect(core.controls.status().plugins.map((p) => p.summary)).toEqual(['n: 1', undefined]);
    server = controlServer({ controls: core.controls, settings: core.settings });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const get = async (p: string) => {
      const res = await fetch(`http://127.0.0.1:${port}${p}`);
      return [res.status, await res.json()] as const;
    };
    expect(await get('/plugins/keeper/state/at?path=a.b')).toEqual([200, 'a.b']);
    // Each read served is counted in its node's cost (D172): its time and its answer's bytes.
    expect(core.cost('keeper')?.reads).toMatchObject({ calls: 1, bytes: '"a.b"\n'.length });
    expect(await get('/plugins/nobody/state/at')).toEqual([404, { error: 'no plugin nobody' }]);
    expect(core.cost('broken')?.reads).toBeUndefined();
    expect(await get('/plugins/keeper/view')).toEqual([
      200,
      { schema: { type: 'object' }, state: { n: 1 }, pin: ['n'] },
    ]);
    expect(await get('/plugins/keeper/queue')).toEqual([404, { error: 'keeper is no connector' }]);
    expect(core.controls.queue('nobody')).toBeUndefined();
    expect(await get('/plugins/broken/view')).toEqual([
      404,
      { error: 'broken keeps no state to view' },
    ]);
    expect(await get('/plugins/nobody/view')).toEqual([
      404,
      { error: 'nobody keeps no state to view' },
    ]);
    fail = true;
    expect(await get('/plugins/keeper/view')).toEqual([409, { error: 'unreadable' }]);
    expect(core.controls.status().plugins[0]?.summary).toBeUndefined();
    expect(lines.some((l) => l.includes('summary: no line'))).toBe(true);
    await core.stop();
    expect(core.controls.view('keeper')).toEqual({ error: 'keeper is not running' });
  });
});

describe('a node’s files, listed and downloaded by the owner (bot-os.md D149)', () => {
  let server: http.Server | undefined;
  let dir: string | undefined;
  afterEach(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    if (dir !== undefined) fs.rmSync(dir, { recursive: true, force: true });
  });
  it('lists them, serves an image inline and anything else as an attachment, sandboxed', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'files-'));
    const painter = definePlugin({
      manifest: {
        id: 'card-painter',
        kinds: ['stats'],
        description: 'keeps pictures',
      },
      create: (ctx) => {
        ctx.store.files.write('card-42.png', Uint8Array.from([0x89, 0x50]));
        ctx.store.files.write('page.html', new TextEncoder().encode('<script>1</script>'));
        expect(() => ctx.store.files.write('huge', new Uint8Array(21))).toThrow(
          'file huge is 21 B, over the 20 B a file may be'
        );
        return {};
      },
    });
    const core = new Core({
      clock: new VirtualClock(1000),
      dataDir: dir,
      fileLimits: { file: 20 },
      graph: {
        version: 2,
        nodes: [{ id: 'painter', plugin: 'card-painter', instance: 'pictures' }],
        edges: [],
      },
    });
    core.register(painter);
    await core.start();
    server = controlServer({ controls: core.controls, settings: core.settings });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const get = (p: string) => fetch(`http://127.0.0.1:${port}${p}`);
    const list = await get('/plugins/painter/files');
    expect([list.status, await list.json()]).toEqual([
      200,
      {
        files: [
          { name: 'card-42.png', size: 2, type: 'image/png', written: 1000 },
          { name: 'page.html', size: 18, type: 'application/octet-stream', written: 1000 },
        ],
        used: 20,
        limits: { file: 20, total: 256 * 2 ** 20 },
      },
    ]);
    // Under the node's instance.
    expect(fs.existsSync(path.join(dir, 'instances', 'pictures', 'files', 'card-42.png'))).toBe(
      true
    );
    const image = await get('/plugins/painter/files/card-42.png');
    expect(image.status).toBe(200);
    expect(image.headers.get('content-type')).toBe('image/png');
    expect(image.headers.get('content-disposition')).toBe('inline; filename="card-42.png"');
    expect(image.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox");
    expect(image.headers.get('x-content-type-options')).toBe('nosniff');
    expect([...new Uint8Array(await image.arrayBuffer())]).toEqual([0x89, 0x50]);
    const page = await get('/plugins/painter/files/page.html');
    expect(page.headers.get('content-disposition')).toBe('attachment; filename="page.html"');
    expect(await page.text()).toBe('<script>1</script>');
    const json = async (p: string) => {
      const res = await get(p);
      return [res.status, await res.json()] as const;
    };
    expect(await json('/plugins/painter/files/none.png')).toEqual([
      404,
      { error: 'painter keeps no file none.png' },
    ]);
    expect(await json('/plugins/nobody/files')).toEqual([404, { error: 'no plugin nobody' }]);
    expect(await json('/plugins/nobody/files/a.png')).toEqual([
      404,
      { error: 'nobody keeps no file a.png' },
    ]);
    expect(await json('/plugins/painter/files/_meta')).toEqual([
      400,
      { error: 'Error: not a file name: "_meta"' },
    ]);
    // Deleting stays the plugin's.
    const del = await fetch(`http://127.0.0.1:${port}/plugins/painter/files/card-42.png`, {
      method: 'POST',
    });
    expect(del.status).toBe(404);
    // Read whatever the node's state.
    await core.stop();
    expect(core.controls.files('painter')?.files).toHaveLength(2);
  });

  it('lists every node’s files by store, the shared and an unused instance’s with them (D203)', async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'files-'));
    const kept = new Stores(dir);
    // What no node uses now, and what the painters share.
    kept.open('gone').files.write('old.bin', new Uint8Array(30));
    kept.open(sharedStoreId('painter')).files.write('palette.png', new Uint8Array(5));
    const painter = definePlugin({
      manifest: { id: 'painter', kinds: ['stats'], description: 'keeps pictures' },
      create: (ctx) => {
        if (ctx.id === 'a') ctx.store.files.write('card.png', new Uint8Array(7));
        return {};
      },
    });
    const quiet = definePlugin({
      manifest: { id: 'quiet', kinds: ['stats'], description: 'keeps none' },
      create: () => ({}),
    });
    const core = new Core({
      clock: new VirtualClock(1000),
      dataDir: dir,
      graph: {
        version: 2,
        nodes: [
          { id: 'b', plugin: 'painter' },
          { id: 'a', plugin: 'painter', instance: 'pictures' },
          { id: 'q', plugin: 'quiet' },
        ],
        edges: [],
      },
    });
    core.register(painter, quiet);
    await core.start();
    server = controlServer({ controls: core.controls, settings: core.settings });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const res = await fetch(`http://127.0.0.1:${port}/files`);
    const written = expect.any(Number);
    expect([res.status, await res.json()]).toEqual([
      200,
      [
        {
          store: 'pictures',
          shared: false,
          plugin: 'painter',
          nodes: ['a'],
          files: [{ name: 'card.png', size: 7, type: 'image/png', written: 1000 }],
          used: 7,
        },
        {
          store: 'gone',
          shared: false,
          nodes: [],
          files: [{ name: 'old.bin', size: 30, type: 'application/octet-stream', written }],
          used: 30,
        },
        {
          store: 'shared:painter',
          shared: true,
          plugin: 'painter',
          nodes: ['a', 'b'],
          files: [{ name: 'palette.png', size: 5, type: 'image/png', written }],
          used: 5,
        },
      ],
    ]);
    // Read whatever the nodes' state.
    await core.stop();
    expect(core.controls.allFiles().map((s) => s.store)).toEqual([
      'pictures',
      'gone',
      'shared:painter',
    ]);
  });
});

describe('a read that answers a promise (D176)', () => {
  let server: http.Server | undefined;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  it('is refused on every route, the widget’s too, and told once per read', async () => {
    const lazy = definePlugin({
      manifest: {
        id: 'lazy',
        kinds: ['stats'],
        description: 'Answers late',
        interface: {
          state: {
            later: { help: 'Late', output: z.number() },
            never: { help: 'Rejected', output: z.number() },
          },
        },
        widget: { show: 'counter', read: 'later' },
      },
      create: () => ({
        interface: {
          state: {
            later: () => Promise.resolve(3),
            never: () => Promise.reject(new Error('no')),
          },
        },
      }),
    });
    const records: Record<string, unknown>[] = [];
    const core = new Core({
      clock: new VirtualClock(1000),
      record: (r) => records.push(r as unknown as Record<string, unknown>),
    });
    core.register(lazy);
    await core.start();
    const said = 'lazy.later answered a promise: a read answers at once';
    expect(core.controls.read('lazy', 'later')).toEqual({ error: said });
    expect(core.controls.read('lazy', 'never')).toEqual({
      error: 'lazy.never answered a promise: a read answers at once',
    });
    // The widget's read in the status is refused alike: no widget.
    expect(core.controls.status().plugins[0]?.widget).toBeUndefined();
    server = controlServer({ controls: core.controls, settings: core.settings });
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const got = await fetch(`http://127.0.0.1:${port}/plugins/lazy/state/later`);
    expect([got.status, await got.json()]).toEqual([404, { error: said }]);
    const batch = await fetch(`http://127.0.0.1:${port}/reads`, {
      method: 'POST',
      body: JSON.stringify({ reads: [{ node: 'lazy', read: 'later' }] }),
    });
    expect(await batch.json()).toEqual({ answers: [{ error: said }] });
    const told = records.filter((r) => r.type === 'core.notice' && r['kind'] === 'async-read');
    expect(told.map((r) => [r['text'], r['level']])).toEqual([
      [said, 'warning'],
      ['lazy.never answered a promise: a read answers at once', 'warning'],
    ]);
  });
});
