/**
 * Chat commands served through the graph (bot-os.md D109): a plugin's derived commands input, a
 * connector's commands output, the check of the edge between them, what the core serves each chat
 * surface (where, to whom, and its answers held as sends are).
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { VirtualClock } from './clock.ts';
import {
  type Answer,
  AnswerRefused,
  type Asker,
  CAPTION_MAX,
  type ChatCommand,
  type ReplyAddress,
  type Request,
} from './commands.ts';
import { Core } from './core.ts';
import { FakeConnector, fakeMedia } from './devkit.ts';
import { type GraphInput, resolveGraph } from './graph.ts';
import { type Manifest, parseManifest } from './manifest.ts';
import { definePlugin, type Plugin, type PluginContext } from './plugin.ts';

/** A record of the event log, as a test reads it. */
type CoreRecord = { type: string } & Record<string, unknown>;

const OWNER = '4242';
const GROUP = '-100123';

/** A chat surface's connector, as a `telegram-bot` with its owner is: what it is served, kept. */
function bot(id = 'bot', served: ChatCommand[][] = []): Plugin {
  return definePlugin({
    manifest: {
      id,
      kinds: ['connector'],
      description: 'a bot',
      account: `chat:${id}`,
      config: z.object({ owner: z.number().optional(), group: z.number().optional() }),
      outputs: {
        commands: { type: 'commands' },
      },
    },
    create: () => ({
      connector: new FakeConnector({ account: `chat:${id}`, owner: OWNER }),
      surface: { serve: (c) => void served.push([...c]) },
    }),
  });
}

/** A plugin of two commands: `/map` for anyone, `/ban` for alice alone. */
const mapper = definePlugin({
  manifest: {
    id: 'mapper',
    kinds: ['stats'],
    description: 'draws the map',
    interface: {
      commands: {
        map: { help: 'the map', menu: 'la mappa' },
        ban: { help: 'ban someone' },
        long: { help: 'a long caption' },
        pic: { help: 'a picture with its buttons' },
        drop: { help: 'deletes the message tapped' },
      },
    },
  },
  create: () => ({
    commands: {
      // A carousel's picture, its buttons under it (D236).
      pic: {
        run: async (a) =>
          void (await a.photo('file-2', 'Picture 2 of 3', undefined, {
            buttons: [[{ label: '▶️', action: '/pic 3' }]],
            deleteInGroupAfterMs: 60_000,
          })),
      },
      map: {
        run: async (a) => {
          await a.text('here');
          await a.photo(fakeMedia('image/png', { size: 16 }), 'the *map*', 'markdown');
        },
      },
      // A caption over Telegram's limit (D150).
      long: { run: async (a) => void (await a.photo('file-1', 'x'.repeat(CAPTION_MAX + 1))) },
      ban: { run: (a) => a.text('banned'), allow: (who) => who.username === 'alice' },
      // A side message's "never mind" (D238): a photo too, its caption over the limit unchecked.
      drop: {
        run: async (a, r) =>
          r.args === 'photo'
            ? void (await a.photo('file-1', 'x'.repeat(CAPTION_MAX + 1), undefined, {
                remove: true,
              }))
            : void (await a.text('never mind', undefined, { remove: true })),
      },
    },
  }),
});

const manifests = (...plugins: Plugin[]): Map<string, Manifest> =>
  new Map(plugins.map((p) => [p.manifest.id as string, parseManifest(p.manifest)]));

const nodes = [
  { id: 'bot', plugin: 'bot', config: { owner: Number(OWNER), group: Number(GROUP) } },
  { id: 'mapper', plugin: 'mapper' },
];

/**
 * A plugin whose commands, and aliases, are named as `commands` says, each answering its name and
 * the connector of its reply address (D208).
 */
const commander = (id: string, commands: Record<string, string[]>) =>
  definePlugin({
    manifest: {
      id,
      kinds: ['stats'],
      description: id,
      interface: {
        commands: Object.fromEntries(
          Object.entries(commands).map(([name, aliases]) => [
            name,
            { help: `${id}'s ${name}`, menu: `${id} ${name}`, aliases },
          ])
        ),
      },
    },
    create: () => ({
      commands: Object.fromEntries(
        Object.keys(commands).map((name) => [
          name,
          {
            run: (a: Answer, r: Request) =>
              a.text(`${id} ${name} ${r.reply?.connector ?? 'nowhere'}`),
          },
        ])
      ),
    }),
  });

/** Two games of one verb (D253): each a `/start`, its alias `/go`; the quest's `/help` an alias. */
const lobby = commander('lobby', { start: ['go'], help: [] });
const quest = commander('quest', { start: ['go'], stats: ['help'] });
const games = [
  { id: 'other', plugin: 'other' },
  { id: 'lobby', plugin: 'lobby' },
  { id: 'quest', plugin: 'quest' },
];

describe('the commands ports (D109)', () => {
  it('derives a plugin’s commands input, and a connector’s output of its network', () => {
    const m = parseManifest(mapper.manifest);
    expect(m.inputs['commands']).toEqual({
      type: 'commands',
      commands: ['map', 'ban', 'long', 'pic', 'drop'],
      optional: true,
      help: 'Its chat commands: the connectors that answer them, where, and to whom',
    });
    expect(parseManifest(bot().manifest).outputs['commands']).toMatchObject({
      type: 'commands',
      network: 'chat',
    });
    // None without commands; the name is the derived port's.
    expect(parseManifest({ ...mapper.manifest, interface: {} }).inputs).toEqual({});
    expect(() =>
      parseManifest({
        ...mapper.manifest,
        inputs: { commands: { type: 'interface', plugin: 'x' } },
      })
    ).toThrow('the input commands is derived from its commands (D109)');
    expect(() =>
      parseManifest({ ...mapper.manifest, outputs: { commands: { type: 'commands' } } })
    ).toThrow('only a connector serves commands (D109)');
  });

  it('checks the edge: its ends, the commands it serves, and what only it carries', () => {
    const check = (edges: GraphInput['edges']) => {
      try {
        return resolveGraph({ version: 2, nodes, edges }, manifests(bot(), mapper));
      } catch (e) {
        return (e as { problems: string[] }).problems;
      }
    };
    const ok = check([{ from: 'bot', to: 'mapper.commands', chats: [GROUP], senders: ['owner'] }]);
    expect(Array.isArray(ok) ? ok : ok.graph.edges).toEqual([
      {
        from: 'bot.commands',
        to: 'mapper.commands',
        type: 'commands',
        chats: [GROUP],
        senders: ['owner'],
      },
    ]);
    expect(check([{ from: 'bot.chat', to: 'mapper.commands' }])).toEqual([
      'node mapper: input port commands: chat-in of chat cannot bind commands (edge bot.chat → mapper.commands)',
    ]);
    expect(
      check([
        { from: 'bot.commands', to: 'mapper.commands', serves: ['map', 'nuke'], chats: [GROUP] },
      ])
    ).toEqual([
      'node mapper: input port commands has no command nuke (edge bot.commands → mapper.commands)',
    ]);
    expect(
      check([
        { from: 'bot.commands', to: 'mapper.commands', chats: [GROUP] },
        { from: 'bot.commands', to: 'mapper.commands', chats: [OWNER] },
      ])
    ).toEqual(['edge bot.commands → mapper.commands: twice in the graph']);
    expect(check([{ from: 'bot.commands', to: 'mapper.commands', sends: [GROUP] }])).toEqual([
      'edge bot.commands → mapper.commands: only a chat-out edge carries sends, commands, minIntervalS and photos',
    ]);
    expect(check([{ from: 'bot.commands', to: 'mapper.commands', reads: '*' }])).toEqual([
      'edge bot.commands → mapper.commands: only a chat-in edge carries reads',
    ]);
    // An edge that names no chat answers nowhere: warned of.
    const none = check([{ from: 'bot.commands', to: 'mapper.commands' }]);
    expect(Array.isArray(none) ? none : none.warnings).toEqual([
      'node mapper: input port commands is served in no chat: its edge names none (edge bot.commands → mapper.commands)',
    ]);
  });

  it('refuses the commands edge’s fields on another edge', () => {
    const chat = definePlugin({
      manifest: {
        id: 'reader',
        kinds: ['parser'],
        description: 'reads',
        inputs: { chat: { type: 'chat-in' } },
      },
      create: () => ({}),
    });
    expect(() =>
      resolveGraph(
        {
          version: 2,
          nodes: [...nodes, { id: 'reader', plugin: 'reader' }],
          edges: [{ from: 'bot.chat', to: 'reader.chat', reads: '*', privateChats: true }],
        },
        manifests(bot(), mapper, chat)
      )
    ).toThrow('only a commands edge carries serves, chats and privateChats');
    for (const field of ['userIntervalS', 'chatIntervalS'])
      expect(() =>
        resolveGraph(
          {
            version: 2,
            nodes: [...nodes, { id: 'reader', plugin: 'reader' }],
            edges: [{ from: 'bot.chat', to: 'reader.chat', reads: '*', [field]: 0 }],
          },
          manifests(bot(), mapper, chat)
        )
      ).toThrow(
        'edge bot.chat → reader.chat: only a commands edge carries userIntervalS and chatIntervalS'
      );
  });

  it('keeps its intervals, seconds of 0 or more, and refuses any other (D252)', () => {
    const check = (more: Record<string, unknown>): unknown => {
      try {
        return resolveGraph(
          {
            version: 2,
            nodes,
            edges: [{ from: 'bot.commands', to: 'mapper.commands', chats: [GROUP], ...more }],
          } as GraphInput,
          manifests(bot(), mapper)
        ).graph.edges;
      } catch (e) {
        return (e as { problems: string[] }).problems;
      }
    };
    expect(check({ userIntervalS: 0, chatIntervalS: 2.5 })).toEqual([
      {
        from: 'bot.commands',
        to: 'mapper.commands',
        type: 'commands',
        chats: [GROUP],
        userIntervalS: 0,
        chatIntervalS: 2.5,
      },
    ]);
    expect(check({ userIntervalS: -1, chatIntervalS: '1' })).toEqual([
      'graph: edges.0.userIntervalS: expected a number of seconds, 0 or more',
      'graph: edges.0.chatIntervalS: expected a number of seconds, 0 or more',
    ]);
  });

  it('refuses one connector serving one name for two plugins; two connectors may (D253)', () => {
    const check = (edges: GraphInput['edges']): unknown => {
      try {
        return resolveGraph(
          { version: 2, nodes: [...nodes, ...games], edges },
          manifests(bot(), mapper, bot('other'), lobby, quest)
        ).graph.edges.length;
      } catch (e) {
        return (e as { problems: string[] }).problems;
      }
    };
    const edge = (from: string, to: string, serves?: string[]) => ({
      from: `${from}.commands`,
      to: `${to}.commands`,
      chats: [GROUP],
      ...(serves === undefined ? {} : { serves }),
    });
    // Every command of both: their /start, their alias /go, and the lobby's /help that is an alias
    // of the quest's /stats.
    expect(check([edge('bot', 'lobby'), edge('bot', 'quest')])).toEqual([
      'node bot: serves /start for lobby and for quest',
      'node bot: serves /go for lobby and for quest',
      'node bot: serves /help for lobby and for quest',
    ]);
    // Only what an edge serves counts: an alias with its command.
    expect(check([edge('bot', 'lobby'), edge('bot', 'quest', ['stats'])])).toEqual([
      'node bot: serves /help for lobby and for quest',
    ]);
    expect(check([edge('bot', 'lobby', ['start']), edge('bot', 'quest', ['stats'])])).toBe(2);
    // Two bots, each serving its own /start: each surface tells them apart.
    expect(check([edge('bot', 'lobby'), edge('other', 'quest')])).toBe(2);
  });
});

describe('what the core serves a chat surface (D109)', () => {
  const answered: string[] = [];
  const answer: Answer = {
    text: (t) => (answered.push(t), Promise.resolve('41')),
    photo: (_p, caption, format) => (
      answered.push(`photo ${caption ?? ''} ${format ?? 'plain'}`),
      Promise.resolve({ message: '42', photo: 'file-1' })
    ),
  };
  const asker = (more: Partial<Asker> = {}): Asker => ({ id: '7', username: 'bob', ...more });

  async function start(edges: GraphInput['edges'], more: GraphInput['nodes'] = []) {
    answered.length = 0;
    const records: CoreRecord[] = [];
    const served: ChatCommand[][] = [];
    const core = new Core({
      clock: new VirtualClock(Date.UTC(2026, 10, 15)),
      record: (r) => void records.push(r as CoreRecord),
      graph: { version: 2, nodes: [...nodes, ...more], edges },
    });
    core.register(bot('bot', served), mapper, bot('other'));
    await core.start();
    return { core, records, served: served[0] ?? [] };
  }

  it('serves no plugin command without an edge; the owner’s controls always', async () => {
    const { served, core } = await start([]);
    expect(served.map((c) => `${c.plugin} ${c.name}`)).toEqual([
      'core plugins',
      'core kill',
      'core settings',
      'core set',
      'core off',
      'core on',
    ]);
    expect(served.every((c) => c.where === undefined)).toBe(true);
    // The admin side still lists every plugin's.
    expect(core.commands().filter((c) => c.plugin === 'mapper')).toHaveLength(5);
    await core.stop();
  });

  it('serves those of its edges, where and to whom they say, the plugin’s check on top', async () => {
    const { served, core, records } = await start(
      [
        {
          from: 'bot.commands',
          to: 'mapper.commands',
          serves: ['map', 'ban'],
          chats: [GROUP],
          senders: ['owner', '@Bob', '8'],
        },
        // Another bot's edge: not this surface's.
        { from: 'other.commands', to: 'mapper.commands', chats: ['#x'], privateChats: true },
      ],
      [{ id: 'other', plugin: 'other' }]
    );
    const map = served.find((c) => c.name === 'map') as ChatCommand;
    const ban = served.find((c) => c.name === 'ban') as ChatCommand;
    expect(map.where).toEqual({ chats: [GROUP], privateChats: false });
    expect(map.allow?.(asker())).toBe(true);
    expect(map.allow?.(asker({ username: 'carol', id: '8' }))).toBe(true);
    expect(map.allow?.(asker({ username: 'carol', owner: true }))).toBe(true);
    expect(map.allow?.(asker({ username: 'carol' }))).toBe(false);
    // Bob may ask, but the plugin answers /ban to alice alone.
    expect(ban.allow?.(asker())).toBe(false);
    await map.run(answer, { args: '', chat: GROUP });
    expect(answered).toEqual(['here', 'photo the *map* markdown']);
    expect(
      records
        .filter((r) => r.type === 'core.send')
        .map((r) => `${String(r['origin'])} ${String(r['chat'])} ${String(r['outcome'])}`)
    ).toEqual([`command /map ${GROUP} sent`, `command /map ${GROUP} sent`]);
    // An edge that sets no interval sets none: the surface's default (D252).
    expect(map).not.toHaveProperty('userIntervalS');
    expect(map).not.toHaveProperty('chatIntervalS');
    // A photo logged by its name and its caption's length, never its bytes (D150).
    expect(records.filter((r) => r.type === 'core.send').at(-1)).toMatchObject({
      text: '[photo image/png, 16 bytes]',
      caption: 9,
    });
    await core.stop();
  });

  it('serves each command with the intervals its edge sets (D252)', async () => {
    const { served, core } = await start([
      {
        from: 'bot.commands',
        to: 'mapper.commands',
        serves: ['map'],
        chats: [GROUP],
        userIntervalS: 0,
        chatIntervalS: 3,
      },
    ]);
    expect(served.find((c) => c.name === 'map')).toMatchObject({
      userIntervalS: 0,
      chatIntervalS: 3,
    });
    // The core's own, the owner's controls, none.
    expect(served.filter((c) => c.plugin === 'core' && 'userIntervalS' in c)).toEqual([]);
    await core.stop();
  });

  it('logs a dry run’s answers and sends none, and records a failed one', async () => {
    const { served, core, records } = await start([
      {
        from: 'bot.commands',
        to: 'mapper.commands',
        serves: ['map'],
        privateChats: true,
        dryRun: true,
      },
    ]);
    const map = served.find((c) => c.name === 'map') as ChatCommand;
    expect(map.allow).toBeUndefined();
    expect(served.some((c) => c.name === 'ban')).toBe(false);
    await map.run(answer, { args: '' });
    expect(answered).toEqual([]);
    expect(
      records
        .filter((r) => r.type === 'core.send')
        .map((r) => `${String(r['text'])} ${String(r['mode'])} ${String(r['outcome'])}`)
    ).toEqual(['here dry-run dry-run', '[photo image/png, 16 bytes] dry-run dry-run']);
    await core.stop();
    // A caption over CAPTION_MAX: refused before anything is sent, and logged so (D150).
    const long = await start([{ from: 'bot.commands', to: 'mapper.commands', serves: ['long'] }]);
    await expect(
      (long.served.find((c) => c.name === 'long') as ChatCommand).run(answer, { args: '' })
    ).rejects.toThrow(`a caption of ${CAPTION_MAX + 1} characters, over the ${CAPTION_MAX}`);
    expect(answered).toEqual([]);
    expect(long.records.filter((r) => r.type === 'core.send').at(-1)).toMatchObject({
      text: '[photo]',
      outcome: 'refused',
      caption: CAPTION_MAX + 1,
    });
    await long.core.stop();
    const live = await start([{ from: 'bot.commands', to: 'mapper.commands', chats: [OWNER] }]);
    const broken: Answer = {
      text: () => Promise.reject(new Error('blocked')),
      photo: answer.photo,
    };
    await expect(
      (live.served.find((c) => c.name === 'map') as ChatCommand).run(broken, { args: '' })
    ).rejects.toThrow('blocked');
    expect(live.records.filter((r) => r.type === 'core.send').at(-1)).toMatchObject({
      outcome: 'failed',
      reason: 'blocked',
      chat: '',
    });
    await live.core.stop();
  });

  it('passes a photo’s options through, logs a surface’s refusal so, and a dry run sends none (D236)', async () => {
    const edge = { from: 'bot.commands', to: 'mapper.commands', serves: ['pic'], chats: [GROUP] };
    const given: unknown[] = [];
    const surface: Answer = {
      text: () => Promise.resolve(undefined),
      photo: (photo, caption, format, options) => (
        given.push({ photo, caption, format, options }),
        Promise.resolve({ photo: 'file-3' })
      ),
    };
    const live = await start([edge]);
    const pic = live.served.find((c) => c.name === 'pic') as ChatCommand;
    await pic.run(surface, { args: '', chat: GROUP });
    expect(given).toEqual([
      {
        photo: 'file-2',
        caption: 'Picture 2 of 3',
        format: undefined,
        options: { buttons: [[{ label: '▶️', action: '/pic 3' }]], deleteInGroupAfterMs: 60_000 },
      },
    ]);
    // Refused by the surface before sending (a text message tapped): logged refused, not failed.
    const refusing: Answer = {
      ...surface,
      photo: () => Promise.reject(new AnswerRefused('a text message cannot be redrawn as a photo')),
    };
    await expect(pic.run(refusing, { args: '', chat: GROUP })).rejects.toThrow('cannot be redrawn');
    expect(
      live.records
        .filter((r) => r.type === 'core.send')
        .map((r) => [r['text'], r['outcome'], r['reason'], r['caption']])
    ).toEqual([
      ['[photo]', 'sent', undefined, 14],
      ['[photo]', 'refused', 'a text message cannot be redrawn as a photo', 14],
    ]);
    await live.core.stop();
    // A dry run: logged, and nothing sent, a redraw neither.
    given.length = 0;
    const dry = await start([{ ...edge, dryRun: true }]);
    await (dry.served.find((c) => c.name === 'pic') as ChatCommand).run(surface, { args: '' });
    expect(given).toEqual([]);
    expect(dry.records.filter((r) => r.type === 'core.send').at(-1)).toMatchObject({
      text: '[photo]',
      mode: 'dry-run',
      outcome: 'dry-run',
      caption: 14,
    });
    await dry.core.stop();
  });

  it('logs an answer that deletes the message tapped by its label, and a dry run deletes nothing (D238)', async () => {
    const edge = { from: 'bot.commands', to: 'mapper.commands', serves: ['drop'], chats: [GROUP] };
    const given: unknown[] = [];
    const surface: Answer = {
      text: (text, _format, options) => (given.push({ text, options }), Promise.resolve(undefined)),
      photo: (photo, _caption, _format, options) => (
        given.push({ photo, options }),
        Promise.resolve({})
      ),
    };
    const live = await start([edge]);
    const drop = live.served.find((c) => c.name === 'drop') as ChatCommand;
    await drop.run(surface, { args: '', chat: GROUP });
    await drop.run(surface, { args: 'photo', chat: GROUP });
    expect(given).toEqual([
      { text: 'never mind', options: { remove: true } },
      { photo: 'file-1', options: { remove: true } },
    ]);
    // Refused by the surface (no message tapped): logged so.
    const refusing: Answer = {
      ...surface,
      text: () => Promise.reject(new AnswerRefused('this answer is to no tap')),
    };
    await expect(drop.run(refusing, { args: '', chat: GROUP })).rejects.toThrow('no tap');
    expect(
      live.records
        .filter((r) => r.type === 'core.send')
        .map((r) => [r['text'], r['outcome'], r['reason'], r['caption']])
    ).toEqual([
      ['[message tapped deleted]', 'sent', undefined, undefined],
      ['[message tapped deleted]', 'sent', undefined, undefined],
      ['[message tapped deleted]', 'refused', 'this answer is to no tap', undefined],
    ]);
    await live.core.stop();
    // A dry run: logged, and nothing deleted.
    given.length = 0;
    const dry = await start([{ ...edge, dryRun: true }]);
    const dryDrop = dry.served.find((c) => c.name === 'drop') as ChatCommand;
    await dryDrop.run(surface, { args: '' });
    await dryDrop.run(surface, { args: 'photo' });
    expect(given).toEqual([]);
    expect(
      dry.records
        .filter((r) => r.type === 'core.send')
        .map((r) => [r['text'], r['mode'], r['outcome']])
    ).toEqual([
      ['[message tapped deleted]', 'dry-run', 'dry-run'],
      ['[message tapped deleted]', 'dry-run', 'dry-run'],
    ]);
    await dry.core.stop();
  });

  it('serves each connector its own plugin’s command of a shared name, its reply address its own (D253)', async () => {
    const surfaces: Record<string, ChatCommand[][]> = { bot: [], other: [] };
    const core = new Core({
      clock: new VirtualClock(),
      graph: {
        version: 2,
        nodes: [...nodes, ...games],
        edges: [
          { from: 'bot.commands', to: 'lobby.commands', chats: [GROUP], userIntervalS: 0 },
          { from: 'other.commands', to: 'quest.commands', chats: [GROUP], chatIntervalS: 5 },
        ],
      },
    });
    core.register(
      bot('bot', surfaces['bot']),
      bot('other', surfaces['other']),
      mapper,
      lobby,
      quest
    );
    await core.start();
    const startOf = (node: string): ChatCommand =>
      surfaces[node]?.[0]?.find((c) => c.name === 'start') as ChatCommand;
    expect(startOf('bot')).toMatchObject({ plugin: 'lobby', aliases: ['go'], userIntervalS: 0 });
    expect(startOf('bot')).not.toHaveProperty('chatIntervalS');
    expect(startOf('other')).toMatchObject({ plugin: 'quest', aliases: ['go'], chatIntervalS: 5 });
    const told: string[] = [];
    const answer: Answer = {
      text: (t) => (told.push(t), Promise.resolve(undefined)),
      photo: () => Promise.resolve({}),
    };
    for (const node of ['bot', 'other'])
      await startOf(node).run(answer, { args: '', chat: GROUP, message: '9' });
    expect(told).toEqual(['lobby start bot', 'quest start other']);
    // Each surface is served each name once.
    for (const node of ['bot', 'other']) {
      const names = (surfaces[node]?.[0] ?? []).flatMap((c) => [c.name, ...c.aliases]);
      expect(new Set(names).size).toBe(names.length);
    }
    await core.stop();
  });

  it('serves nothing of a node down', async () => {
    const { served, core } = await start(
      [{ from: 'bot.commands', to: 'mapper.commands', chats: [GROUP] }],
      []
    );
    expect(served.some((c) => c.plugin === 'mapper')).toBe(true);
    await core.stop();
    const records: CoreRecord[] = [];
    const surfaced: ChatCommand[][] = [];
    const down = new Core({
      clock: new VirtualClock(),
      record: (r) => void records.push(r as CoreRecord),
      graph: {
        version: 2,
        nodes: [
          nodes[0] as GraphInput['nodes'][number],
          { id: 'mapper', plugin: 'mapper', disabled: true },
        ],
        edges: [{ from: 'bot.commands', to: 'mapper.commands', chats: [GROUP] }],
      },
    });
    down.register(bot('bot', surfaced), mapper);
    await down.start();
    expect(surfaced[0]?.some((c) => c.plugin === 'mapper')).toBe(false);
    await down.stop();
  });
});

describe('a late answer, by the reply address the plugin kept (D208)', () => {
  /** What the surface was asked to answer later, and sent. */
  const later: string[] = [];
  /** A bot whose surface answers later in every chat but `#elsewhere`. */
  const surfaced = (id = 'bot'): Plugin =>
    definePlugin({
      manifest: {
        id,
        kinds: ['connector'],
        description: 'a bot',
        account: `chat:${id}`,
        config: z.object({ owner: z.number().optional(), group: z.number().optional() }),
        outputs: { commands: { type: 'commands' } },
      },
      create: () => ({
        connector: new FakeConnector({ account: `chat:${id}`, owner: OWNER }),
        surface: {
          serve: () => undefined,
          answer: (command, to) =>
            to.chat === '#elsewhere'
              ? undefined
              : {
                  text: (t) => (
                    later.push(`${command} ${to.chat} ${to.message ?? '-'} ${t}`),
                    Promise.resolve(undefined)
                  ),
                  photo: (_p, _c, _f, options) => (
                    later.push(
                      `${command} ${to.chat} photo${options?.buttons ? ' with buttons' : ''}`
                    ),
                    Promise.resolve({ message: '90', photo: 'f1' })
                  ),
                },
        },
      }),
    });
  /** A plugin whose `/ask` keeps the request, and its context, to answer later. */
  const kept: { request?: Request; ctx?: PluginContext } = {};
  const oracle = definePlugin({
    manifest: {
      id: 'oracle',
      kinds: ['stats'],
      description: 'answers in a while',
      interface: { commands: { ask: { help: 'ask it' }, other: { help: 'another' } } },
    },
    create: (ctx) => {
      kept.ctx = ctx;
      return {
        commands: {
          ask: { run: async (_a, request) => void (kept.request = request) },
          other: { run: () => Promise.resolve() },
        },
      };
    },
  });
  const graphNodes = [
    { id: 'bot', plugin: 'bot', config: { owner: Number(OWNER) } },
    { id: 'oracle', plugin: 'oracle' },
  ];

  async function start(edges: GraphInput['edges']) {
    later.length = 0;
    const records: CoreRecord[] = [];
    const core = new Core({
      clock: new VirtualClock(Date.UTC(2026, 10, 15)),
      record: (r) => void records.push(r as CoreRecord),
      graph: { version: 2, nodes: graphNodes, edges },
    });
    core.register(surfaced('bot'), oracle);
    await core.start();
    return { core, records, ctx: kept.ctx as PluginContext };
  }
  const sends = (records: CoreRecord[]) =>
    records
      .filter((r) => r.type === 'core.send')
      .map((r) => `${String(r['origin'])} ${String(r['chat'])} ${String(r['outcome'])}`);
  const noAnswer: Answer = {
    text: () => Promise.resolve(undefined),
    photo: () => Promise.resolve({}),
  };

  it('gives a command its reply address, and answers by it after a restart', async () => {
    const edge = { from: 'bot.commands', to: 'oracle.commands', privateChats: true };
    const first = await start([edge]);
    const ask = first.core.served('bot').find((c) => c.name === 'ask') as ChatCommand;
    // Who asked passes through to the plugin as the surface gave it (D234).
    const asker = { id: '77', username: 'carol' };
    await ask.run(noAnswer, { args: 'why', asker, chat: '77', message: '12' });
    const reply = kept.request?.reply;
    expect(kept.request).toEqual({
      args: 'why',
      asker,
      chat: '77',
      message: '12',
      reply: { connector: 'bot', command: 'ask', chat: '77', message: '12' },
    });
    // In this process, by the address.
    await first.ctx.answer(reply as ReplyAddress).text('soon');
    expect(later).toEqual(['ask 77 12 soon']);
    expect(sends(first.records)).toEqual(['command /ask 77 sent']);
    await first.core.stop();
    // Stopped: no answer.
    await expect(first.ctx.answer(reply as ReplyAddress).text('x')).rejects.toThrow(
      'oracle is not running'
    );
    // After a restart, by the address kept as JSON, with no chat-out edge at all.
    const second = await start([edge]);
    const address = JSON.parse(JSON.stringify(reply)) as ReplyAddress;
    await second.ctx.answer(address).text('done');
    expect(await second.ctx.answer(address).photo('file-1')).toEqual({
      message: '90',
      photo: 'f1',
    });
    // A photo's buttons go with it (D236).
    const buttons = [[{ label: 'Pick', action: '/ask pick' }]];
    expect(await second.ctx.answer(address).photo('file-1', 'x', undefined, { buttons })).toEqual({
      message: '90',
      photo: 'f1',
    });
    expect(later).toEqual(['ask 77 12 done', 'ask 77 photo', 'ask 77 photo with buttons']);
    expect(sends(second.records)).toEqual([
      'command /ask 77 sent',
      'command /ask 77 sent',
      'command /ask 77 sent',
    ]);
    // A command asked in no chat has no address.
    const again = second.core.served('bot').find((c) => c.name === 'ask') as ChatCommand;
    await again.run(noAnswer, { args: '' });
    expect(kept.request).toEqual({ args: '' });
    await second.core.stop();
  });

  it('answers only through an edge that serves it, where the surface answers it', async () => {
    const address: ReplyAddress = { connector: 'bot', command: 'ask', chat: '77' };
    // No edge from that connector any more.
    const none = await start([]);
    await expect(none.ctx.answer(address).text('x')).rejects.toThrow(
      'no commands edge from bot serves /ask of oracle'
    );
    await none.core.stop();
    // An edge that serves another command alone; an unknown command; a chat out of its scope.
    const narrow = await start([
      { from: 'bot.commands', to: 'oracle.commands', serves: ['other'], chats: [GROUP] },
    ]);
    await expect(narrow.ctx.answer(address).text('x')).rejects.toThrow('no commands edge');
    await expect(narrow.ctx.answer({ ...address, command: 'nope' }).text('x')).rejects.toThrow(
      'no commands edge'
    );
    await expect(
      narrow.ctx.answer({ ...address, command: 'other', chat: '#elsewhere' }).text('x')
    ).rejects.toThrow('bot does not answer /other in #elsewhere now');
    await expect(
      narrow.ctx.answer({ ...address, connector: 'ghost' }).photo('file-1')
    ).rejects.toThrow('no commands edge from ghost');
    expect(later).toEqual([]);
    await narrow.core.stop();
    // A dry-run edge: logged, never sent.
    const dry = await start([
      { from: 'bot.commands', to: 'oracle.commands', privateChats: true, dryRun: true },
    ]);
    await dry.ctx.answer(address).text('x');
    expect(later).toEqual([]);
    expect(dry.records.filter((r) => r.type === 'core.send').at(-1)).toMatchObject({
      origin: 'command /ask',
      mode: 'dry-run',
      outcome: 'dry-run',
    });
    await dry.core.stop();
  });
});
