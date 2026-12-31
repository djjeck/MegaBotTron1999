import {
  Core,
  definePlugin,
  type FetchPhoto,
  type Graph,
  type GraphEdge,
  NEEDS_LOGIN,
  parseManifest,
  type PluginContext,
  type ReplyAddress,
  VirtualClock,
} from '@megabottron1999/core';
import { secretsWith } from '@megabottron1999/core/test/secrets.ts';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { PHOTO_UNKNOWN } from '#src/transport/telegram-bot.ts';
import { readWarnings } from '#test/monitors.ts';
import { BOT_INFO, stubBot } from '#test/telegram.ts';
import { telegramBotConfig, telegramBotPlugin } from './telegram-bot.ts';

const AUTHOR = 4242;
const GROUP = -100123;
const OTHER = -100456;

/** The default graph with a commands edge from the bot to the pinger (D109), as `edge` says. */
const served =
  (edge: Partial<GraphEdge> = {}) =>
  (d: Graph): Graph => ({
    ...d,
    edges: [
      ...d.edges,
      {
        from: 'telegram-bot.commands',
        to: 'pinger.commands',
        type: 'commands',
        chats: [String(AUTHOR), String(GROUP)],
        privateChats: true,
        ...edge,
      },
    ],
  });

/** A plugin of one command, `/ping`, that answers `pong`. */
const pinger = () =>
  definePlugin({
    manifest: {
      id: 'pinger',
      kinds: ['stats'],
      description: 'answers',
      interface: { commands: { ping: { help: 'ping', menu: 'il ping' } } },
    },
    create: () => ({ commands: { ping: { run: (a) => a.text('pong') } } }),
  });

describe('the telegram-bot plugin', () => {
  it('makes the bot from its kept token, polls once the app listens, and stops it', async () => {
    const tokens: string[] = [];
    const stub = stubBot();
    let polling = false;
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => ((polling = true), new Promise<void>(() => {}));
    stub.bot.stop = () => ((polling = false), Promise.resolve());
    let listen: () => void = () => {};
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
    });
    core.register(
      telegramBotPlugin({
        listen: new Promise<void>((r) => (listen = r)),
        bot: (token) => (tokens.push(token), stub.bot),
      })
    );
    await core.start();
    expect(tokens).toEqual(['1:abcdef']);
    const connector = core.connector('telegram-bot');
    expect(connector?.account).toBe('telegram-bot:bot');
    // The send-queue watchdog's threshold, by default (D93).
    expect(connector?.limits).toEqual({ commandIntervalMs: 0, unansweredAt: 10 });
    expect(connector?.status().state).toBe('connecting');
    listen();
    await new Promise((r) => setImmediate(r));
    expect(polling).toBe(true);
    expect(connector?.status().state).toBe('connected');
    await core.stop();
    expect(polling).toBe(false);
  });

  it('monitors the chats of its config, or every chat: the check warns of one read beside (D89, D90)', () => {
    const plugin = telegramBotPlugin();
    expect(readWarnings(plugin, undefined, ['@QuestBot', String(GROUP)])).toEqual([]);
    // Not running: a chat named otherwise cannot be told.
    expect(readWarnings(plugin, { chats: [String(GROUP)] }, [String(GROUP), '@QuestBot'])).toEqual(
      []
    );
    // Running: the group seen as @lobby_group too, the bot's chat never.
    const both = [String(GROUP), '@lobby_group'];
    const names = (chat: string) =>
      ({ [String(GROUP)]: both, '@lobby_group': both })[chat.toLowerCase()];
    expect(
      readWarnings(plugin, { chats: [String(GROUP)] }, ['@Lobby_Group', '@QuestBot'], names)
    ).toEqual([
      `node quest: input port chat reads @QuestBot, which conn does not monitor (its chats: ${GROUP}) (edge conn → quest.chat)`,
    ]);
  });

  it('makes a real grammY bot by default', async () => {
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
    });
    core.register(telegramBotPlugin({ listen: new Promise(() => {}) }));
    await core.start();
    expect(core.connector('telegram-bot')?.account).toBe('telegram-bot:bot');
    expect(typeof core.connector('telegram-bot')?.isAdmin).toBe('function');
  });

  it('is a chat surface with the sleep it is given', async () => {
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
      config: { 'telegram-bot': { owner: AUTHOR } },
    });
    core.register(telegramBotPlugin({ bot: () => stub.bot, sleep: () => Promise.resolve() }));
    await core.start();
    expect(core.state('telegram-bot')?.state).toBe('running');
    await core.stop();
  });

  it('is the owner’s chat surface: it answers, sets the menus, then polls; it tells nothing itself', async () => {
    const stub = stubBot();
    let polling = false;
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => ((polling = true), new Promise<void>(() => {}));
    stub.bot.stop = () => Promise.resolve();
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
      config: { 'telegram-bot': { owner: AUTHOR, unansweredAtBy: { '/turn': 2 } } },
      graph: served(),
    });
    core.register(
      telegramBotPlugin({ bot: () => stub.bot }),
      definePlugin({
        manifest: {
          id: 'pinger',
          kinds: ['stats'],
          description: 'answers',
          interface: { commands: { ping: { help: 'ping', menu: 'il ping' } } },
        },
        create: (ctx) => {
          // A notice (D94): no chat is sent it, with no owner-notice in the graph.
          ctx.notify('starting');
          return { commands: { ping: { run: (a) => a.text('pong') } } };
        },
      })
    );
    await core.start();
    await new Promise((r) => setTimeout(r, 20));
    expect(polling).toBe(true);
    expect(core.connector('telegram-bot')?.limits?.unansweredAtBy).toEqual({ '/turn': 2 });
    // Its owner's chat, where owner-notice tells by default (D95).
    expect(core.connector('telegram-bot')?.owner?.()).toBe(String(AUTHOR));
    expect(core.notices().map((n) => `${n.kind} ${n.text}`)).toEqual(['told starting']);
    const sent = () =>
      stub.calls
        .filter((c) => c.method === 'sendMessage')
        .map((c) => `${String(c.payload['chat_id'])} ${String(c.payload['text'])}`);
    expect(sent()).toEqual([]);
    // The menus, once connected: the owner's (every command but the hidden), the group's an edge
    // names and the other private chats' (the players').
    const menus = stub.calls
      .filter((c) => c.method === 'setMyCommands')
      .map(
        (c) =>
          `${JSON.stringify(c.payload['scope'])} ${(c.payload['commands'] as { command: string }[]).map((x) => x.command).join(',')}`
      );
    expect(menus).toEqual(
      expect.arrayContaining([
        `{"type":"chat","chat_id":${AUTHOR}} ping,plugins,kill,settings,set`,
        `{"type":"chat","chat_id":${GROUP}} ping`,
        '{"type":"all_private_chats"} ping',
      ])
    );
    await stub.bot.handleUpdate(stub.command(GROUP, 7, '/ping'));
    await stub.bot.handleUpdate(stub.command(AUTHOR, AUTHOR, '/plugins'));
    await new Promise((r) => setTimeout(r, 20));
    expect(sent().slice(0, 1)).toEqual([`${GROUP} pong`]);
    expect(sent()[1]).toMatch(/^4242 The bot is on\./u);
    await core.stop();
  });

  it('sends buttons to the owner’s chat through its surface, and text alone elsewhere', async () => {
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    stub.bot.stop = () => Promise.resolve();
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
      config: { 'telegram-bot': { owner: AUTHOR } },
    });
    core.register(telegramBotPlugin({ bot: () => stub.bot }));
    await core.start();
    await new Promise((r) => setTimeout(r, 20));
    const c = core.connector('telegram-bot');
    const buttons = [[{ label: 'Kill', action: 'kill' }]];
    await c?.deliver?.(String(AUTHOR), 'pick one', { buttons });
    await c?.deliver?.(String(GROUP), 'no buttons here', { buttons });
    c?.send(String(AUTHOR), 'sent and forgotten', { buttons });
    await new Promise((r) => setTimeout(r, 20));
    const msgs = stub.calls.filter((x) => x.method === 'sendMessage');
    expect(msgs.map((x) => [x.payload['chat_id'], x.payload['text']])).toEqual([
      [AUTHOR, 'pick one'],
      [GROUP, 'no buttons here'],
      [AUTHOR, 'sent and forgotten'],
    ]);
    expect(JSON.stringify(msgs[0]?.payload['reply_markup'])).toContain('Kill');
    expect(msgs[1]?.payload['reply_markup']).toBeUndefined();
    expect(JSON.stringify(msgs[2]?.payload['reply_markup'])).toContain('Kill');
    await core.stop();
  });

  it('edits a message of the owner’s chat through its surface, its buttons its own (D239, D240)', async () => {
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    stub.bot.stop = () => Promise.resolve();
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
      config: { 'telegram-bot': { owner: AUTHOR } },
    });
    core.register(telegramBotPlugin({ bot: () => stub.bot }));
    await core.start();
    await new Promise((r) => setTimeout(r, 20));
    const c = core.connector('telegram-bot');
    const owner = String(AUTHOR);
    const buttons = [[{ label: 'Kill', action: 'kill' }]];
    const edits = () =>
      stub.calls
        .filter((x) => x.method.startsWith('edit'))
        .map((x): [string, string] => [x.method, JSON.stringify(x.payload)]);
    await c?.editMessage?.(owner, '41', { text: 'Done', buttons });
    // A photo's caption with the picture the core knows, as a tap's redraw does.
    await c?.editMessage?.(owner, '42', {
      text: 'Framed',
      photo: true,
      picture: 'f8',
      buttons: [],
    });
    // With none known: the caption by the Bot API, then the buttons through the switchboard.
    await c?.editMessage?.(owner, '43', { text: 'Framed', photo: true, buttons });
    await c?.editMessage?.(owner, '44', { text: 'Framed', photo: true, buttons: [] });
    expect(edits().map(([method]) => method)).toEqual([
      'editMessageText',
      'editMessageMedia',
      'editMessageCaption',
      'editMessageReplyMarkup',
      'editMessageCaption',
    ]);
    const [text, media] = edits();
    // The switchboard's own buttons: not the command as typed (`/…`), as a reply's elsewhere.
    expect(text?.[1]).toContain('"text":"Kill","callback_data":"~');
    expect(media?.[1]).toContain('"media":"f8"');
    // A caption as it was: its buttons still given; any other refusal fails the edit.
    stub.bot.api.editMessageCaption = (() =>
      Promise.reject(
        new Error('Bad Request: message is not modified')
      )) as unknown as typeof stub.bot.api.editMessageCaption;
    await c?.editMessage?.(owner, '45', { text: 'Framed', photo: true, buttons });
    expect(edits().at(-1)?.[0]).toBe('editMessageReplyMarkup');
    stub.bot.api.editMessageCaption = (() =>
      Promise.reject(
        new Error("Bad Request: message can't be edited")
      )) as unknown as typeof stub.bot.api.editMessageCaption;
    await expect(
      c?.editMessage?.(owner, '46', { text: 'Framed', photo: true, buttons })
    ).rejects.toThrow("message can't be edited");
    // A new picture (D240): the switchboard's edit with it, which gives no id for it.
    await expect(
      c?.editMessage?.(owner, '47', {
        text: 'New',
        photo: true,
        picture: 'f8',
        newPhoto: 'f9',
        buttons,
      })
    ).resolves.toEqual({});
    expect(edits().at(-1)?.[0]).toBe('editMessageMedia');
    expect(edits().at(-1)?.[1]).toContain('"media":"f9","caption":"New"');
    await core.stop();
  });

  it('drops the commands of those it does not work for, records and counts each (D128)', async () => {
    const run = async (config: Record<string, unknown>) => {
      const stub = stubBot();
      stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
      stub.bot.start = () => new Promise<void>(() => {});
      stub.bot.stop = () => Promise.resolve();
      const records: { type: string }[] = [];
      const clock = new VirtualClock();
      const core = new Core({
        clock,
        documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
        record: (r) => void records.push(r as { type: string }),
        config: { 'telegram-bot': { owner: AUTHOR, ...config } },
        graph: served({ chats: [String(AUTHOR), String(GROUP), String(OTHER)] }),
      });
      core.register(telegramBotPlugin({ bot: () => stub.bot }), pinger());
      await core.start();
      await new Promise((r) => setTimeout(r, 20));
      const before = {
        view: core.controls.view('telegram-bot'),
        summary: core.controls.status().plugins.find((p) => p.id === 'telegram-bot')?.summary,
      };
      for (const [chat, from] of [
        [GROUP, 66],
        [66, 66],
        [OTHER, 7],
        [GROUP, AUTHOR],
      ] as const) {
        await stub.bot.handleUpdate(stub.command(chat, from, '/ping'));
        // Past the group's throttles.
        clock.advance(60_000);
      }
      await new Promise((r) => setTimeout(r, 20));
      const sent = stub.calls
        .filter((c) => c.method === 'sendMessage')
        .map((c) => `${String(c.payload['chat_id'])} ${String(c.payload['text'])}`);
      const menus = stub.calls
        .filter((c) => c.method === 'setMyCommands')
        .map((c) => JSON.stringify(c.payload['scope']));
      const after = {
        view: core.controls.view('telegram-bot'),
        summary: core.controls.status().plugins.find((p) => p.id === 'telegram-bot')?.summary,
      };
      await core.stop();
      return {
        before,
        after,
        sent,
        menus,
        denied: records.filter((r) => r.type === 'telegram-bot.denied'),
      };
    };
    // Anyone, anywhere: no gate, no view.
    const open = await run({});
    expect(open.sent).toEqual([`${GROUP} pong`, '66 pong', `${OTHER} pong`, `${GROUP} pong`]);
    expect(open.before.view).toBeUndefined();
    // A person blocked, in a group and in a private chat; the owner, never.
    const blocked = await run({ blockPeople: ['66'] });
    expect(blocked.before.view).toMatchObject({ value: { state: { count: 0 } } });
    expect(blocked.before.summary).toBeUndefined();
    expect(blocked.sent).toEqual([`${OTHER} pong`, `${GROUP} pong`]);
    expect(blocked.denied).toEqual([
      expect.objectContaining({
        type: 'telegram-bot.denied',
        chat: String(GROUP),
        sender: '66',
        by: 'person',
        command: '/ping',
        replied: false,
      }),
      expect.objectContaining({ chat: '66', sender: '66', by: 'person' }),
    ]);
    expect(blocked.after.view).toMatchObject({
      value: { state: { count: 2, last: { chat: '66' } } },
    });
    expect(blocked.after.summary).toBe('2 commands denied');
    // Only one group: the other hears nothing, and has no menu.
    const one = await run({ groups: 'only', onlyGroups: [String(GROUP)] });
    expect(one.sent).toEqual([`${GROUP} pong`, '66 pong', `${GROUP} pong`]);
    expect(one.denied).toEqual([
      expect.objectContaining({ chat: String(OTHER), sender: '7', by: 'group' }),
    ]);
    expect(one.after.summary).toBe('1 command denied');
    expect(one.menus).toContain(`{"type":"chat","chat_id":${GROUP}}`);
    expect(one.menus).not.toContain(`{"type":"chat","chat_id":${OTHER}}`);
    // A group blocked, and only some people: the owner always.
    const few = await run({ blockGroups: [String(OTHER)], people: 'only', onlyPeople: ['66'] });
    expect(few.sent).toEqual([`${GROUP} pong`, '66 pong', `${GROUP} pong`]);
    expect(few.menus).not.toContain(`{"type":"chat","chat_id":${OTHER}}`);
  });

  it('answers a plugin’s command only where and to whom an edge serves it (D109)', async () => {
    const run = async (graph?: (d: Graph) => Graph) => {
      const stub = stubBot();
      stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
      stub.bot.start = () => new Promise<void>(() => {});
      stub.bot.stop = () => Promise.resolve();
      const records: { type: string; origin?: string; outcome?: string; chat?: string }[] = [];
      const core = new Core({
        clock: new VirtualClock(),
        documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
        record: (r) => void records.push(r as (typeof records)[number]),
        config: { 'telegram-bot': { owner: AUTHOR } },
        ...(graph === undefined ? {} : { graph }),
      });
      core.register(telegramBotPlugin({ bot: () => stub.bot }), pinger());
      await core.start();
      await new Promise((r) => setTimeout(r, 20));
      await stub.bot.handleUpdate(stub.command(GROUP, 7, '/ping', 'bob'));
      await stub.bot.handleUpdate(stub.command(55, 55, '/ping', 'carol'));
      await stub.bot.handleUpdate(stub.command(AUTHOR, AUTHOR, '/ping'));
      await new Promise((r) => setTimeout(r, 20));
      await core.stop();
      const menus = stub.calls
        .filter((c) => c.method === 'setMyCommands')
        .map(
          (c) =>
            `${JSON.stringify(c.payload['scope'])} ${(c.payload['commands'] as { command: string }[]).map((x) => x.command).join(',')}`
        );
      const sent = stub.calls
        .filter((c) => c.method === 'sendMessage')
        .map((c) => `${String(c.payload['chat_id'])} ${String(c.payload['text'])}`);
      return { menus, sent, answers: records.filter((r) => r.origin === 'command /ping') };
    };
    // No edge, no chat command: listed nowhere, answered nowhere; the owner's controls stay.
    const none = await run();
    expect(none.sent).toEqual([]);
    expect(none.menus.some((m) => m.includes('ping'))).toBe(false);
    expect(none.menus).toContain(`{"type":"chat","chat_id":${AUTHOR}} plugins,kill,settings,set`);
    // The group alone: answered there, and listed in its menu alone.
    const group = await run(served({ chats: [String(GROUP)], privateChats: undefined }));
    expect(group.sent).toEqual([`${GROUP} pong`]);
    expect(group.menus).toContain(`{"type":"all_private_chats"} `);
    expect(group.answers).toEqual([
      expect.objectContaining({ outcome: 'sent', chat: String(GROUP) }),
    ]);
    // Every private chat, to the owner and to carol only: the group's ask is ignored.
    const asked = await run(served({ chats: [], senders: ['owner', '@Carol'] }));
    expect(asked.sent).toEqual(['55 pong', `${AUTHOR} pong`]);
    // A dry run answers nothing, and logs what it would have.
    const dry = await run(served({ dryRun: true }));
    expect(dry.sent).toEqual([]);
    expect(dry.answers.map((r) => `${r.outcome} ${r.chat}`)).toEqual([
      `dry-run ${GROUP}`,
      'dry-run 55',
      `dry-run ${AUTHOR}`,
    ]);
  });

  it('answers on each bot its own plugin’s command of a shared name, menus included (D253)', async () => {
    const stubs = { '1:abcdef': stubBot(), '2:ghijkl': stubBot() };
    for (const stub of Object.values(stubs)) {
      stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
      stub.bot.start = () => new Promise<void>(() => {});
      stub.bot.stop = () => Promise.resolve();
    }
    /** A game whose commands, each with its aliases, answer their game's name and their own. */
    const game = (id: string, commands: Record<string, string[]>) =>
      definePlugin({
        manifest: {
          id,
          kinds: ['stats'],
          description: id,
          interface: {
            commands: Object.fromEntries(
              Object.entries(commands).map(([name, aliases]) => [
                name,
                { help: `${id} ${name}`, menu: `${id} ${name}`, aliases },
              ])
            ),
          },
        },
        create: () => ({
          commands: Object.fromEntries(
            Object.keys(commands).map((name) => [name, { run: (a) => a.text(`${id} ${name}`) }])
          ),
        }),
      });
    const edge = (from: string, to: string): GraphEdge => ({
      from: `${from}.commands`,
      to: `${to}.commands`,
      type: 'commands',
      chats: [String(GROUP)],
      privateChats: true,
      // Unthrottled: `/go` is `/start`, which a throttle would drop.
      userIntervalS: 0,
      chatIntervalS: 0,
    });
    const core = new Core({
      clock: new VirtualClock(),
      documents: {
        'telegram-bot': { login: { token: '1:abcdef' } },
        'quest-bot': { login: { token: '2:ghijkl' } },
      },
      config: { 'telegram-bot': { owner: AUTHOR } },
      graph: (d) => ({
        ...d,
        nodes: [...d.nodes, { id: 'quest-bot', plugin: 'telegram-bot', config: { owner: AUTHOR } }],
        edges: [...d.edges, edge('telegram-bot', 'lobby'), edge('quest-bot', 'quest')],
      }),
    });
    core.register(
      telegramBotPlugin({ bot: (token) => stubs[token as keyof typeof stubs].bot }),
      game('lobby', { start: ['go'] }),
      game('quest', { start: ['go'], stats: [] })
    );
    await core.start();
    await new Promise((r) => setTimeout(r, 20));
    for (const stub of Object.values(stubs))
      for (const text of ['/start', '/go']) {
        await stub.bot.handleUpdate(stub.command(GROUP, 7, text, 'bob'));
      }
    await new Promise((r) => setTimeout(r, 20));
    await core.stop();
    const [lobbyBot, questBot] = Object.values(stubs);
    const sent = (stub: typeof lobbyBot) =>
      stub?.calls.filter((c) => c.method === 'sendMessage').map((c) => String(c.payload['text']));
    const menus = (stub: typeof lobbyBot) =>
      stub?.calls
        .filter((c) => c.method === 'setMyCommands')
        .map(
          (c) =>
            `${JSON.stringify(c.payload['scope'])} ${(c.payload['commands'] as { command: string; description: string }[]).map((x) => `${x.command}=${x.description}`).join(',')}`
        );
    expect(sent(lobbyBot)).toEqual(['lobby start', 'lobby start']);
    expect(sent(questBot)).toEqual(['quest start', 'quest start']);
    expect(menus(lobbyBot)).toEqual(
      expect.arrayContaining([
        `{"type":"chat","chat_id":${GROUP}} start=lobby start`,
        '{"type":"all_private_chats"} start=lobby start',
      ])
    );
    expect(menus(questBot)).toEqual(
      expect.arrayContaining([
        `{"type":"chat","chat_id":${GROUP}} start=quest start,stats=quest stats`,
        '{"type":"all_private_chats"} start=quest start,stats=quest stats',
      ])
    );
  });

  it('throttles each plugin’s commands at its own edge’s intervals (D252)', async () => {
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    stub.bot.stop = () => Promise.resolve();
    const ponger = definePlugin({
      manifest: {
        id: 'ponger',
        kinds: ['stats'],
        description: 'answers too',
        interface: { commands: { pong: { help: 'pong' } } },
      },
      create: () => ({ commands: { pong: { run: (a) => a.text('ping') } } }),
    });
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
      config: { 'telegram-bot': { owner: AUTHOR } },
      // `/ping` unthrottled; `/pong`, on an edge that sets nothing, D160's.
      graph: (d) => {
        const g = served({ userIntervalS: 0, chatIntervalS: 0 })(d);
        return {
          ...g,
          edges: [
            ...g.edges,
            {
              from: 'telegram-bot.commands',
              to: 'ponger.commands',
              type: 'commands',
              chats: [String(GROUP)],
              privateChats: true,
            },
          ],
        };
      },
    });
    core.register(telegramBotPlugin({ bot: () => stub.bot }), pinger(), ponger);
    await core.start();
    await new Promise((r) => setTimeout(r, 20));
    for (const [chat, from, name] of [
      [GROUP, 7, 'bob'],
      [GROUP, 8, 'alice'],
      [55, 55, 'carol'],
    ] as const)
      for (const text of ['/ping', '/ping', '/pong', '/pong'])
        await stub.bot.handleUpdate(stub.command(chat, from, text, name));
    await new Promise((r) => setTimeout(r, 20));
    await core.stop();
    const sent = stub.calls
      .filter((c) => c.method === 'sendMessage')
      .map((c) => `${String(c.payload['chat_id'])} ${String(c.payload['text'])}`);
    expect(sent).toEqual([
      `${GROUP} pong`,
      `${GROUP} pong`,
      `${GROUP} ping`,
      `${GROUP} pong`,
      `${GROUP} pong`,
      '55 pong',
      '55 pong',
      '55 ping',
    ]);
  });

  it('tells a plugin’s handler who asked, typed or tapped, live or in a dry run (D234)', async () => {
    const run = async (edge: Partial<GraphEdge>) => {
      const asked: [string, string, unknown][] = [];
      const whoami = definePlugin({
        manifest: {
          id: 'pinger',
          kinds: ['stats'],
          description: 'answers about whoever asks',
          interface: { commands: { me: { help: 'about you', menu: 'su di te' } } },
        },
        create: () => ({
          commands: {
            me: {
              run: async (a, r) => {
                asked.push([r.chat ?? '', r.args, r.asker]);
                await a.text(`you are ${r.asker?.username ?? r.asker?.id ?? 'nobody'}`, undefined, {
                  buttons: [[{ label: 'again', action: '/me again' }]],
                });
              },
            },
          },
        }),
      });
      const stub = stubBot();
      stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
      stub.bot.start = () => new Promise<void>(() => {});
      stub.bot.stop = () => Promise.resolve();
      const core = new Core({
        clock: new VirtualClock(),
        documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
        config: { 'telegram-bot': { owner: AUTHOR } },
        graph: served(edge),
      });
      core.register(telegramBotPlugin({ bot: () => stub.bot }), whoami);
      await core.start();
      await new Promise((r) => setTimeout(r, 20));
      await stub.bot.handleUpdate(stub.command(GROUP, 7, '/me', 'bob'));
      await stub.bot.handleUpdate(stub.command(55, 55, '/me', 'carol'));
      await stub.bot.handleUpdate(stub.command(AUTHOR, AUTHOR, '/me'));
      // A tap on the button of the group's answer, by someone else.
      await stub.bot.handleUpdate(stub.tap(GROUP, 8, '/me again', 42, 'dave'));
      await new Promise((r) => setTimeout(r, 20));
      await core.stop();
      const sent = stub.calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload);
      return { asked, sent };
    };
    const expected = [
      [String(GROUP), '', { id: '7', username: 'bob' }],
      ['55', '', { id: '55', username: 'carol' }],
      [String(AUTHOR), '', { id: String(AUTHOR), owner: true }],
      [String(GROUP), 'again', { id: '8', username: 'dave' }],
    ];
    const live = await run({});
    expect(live.asked).toEqual(expected);
    expect(live.sent.map((p) => p['text'])).toEqual([
      'you are bob',
      'you are carol',
      'you are 4242',
    ]);
    // A dry run holds the answers, not the request: the handler still knows who asked.
    const dry = await run({ dryRun: true });
    expect(dry.asked).toEqual(expected);
    expect(dry.sent).toEqual([]);
  });

  it('answers a command later, after a restart, in the private chat it came from (D208)', async () => {
    const kept: { reply?: ReplyAddress; ctx?: PluginContext } = {};
    const oracle = definePlugin({
      manifest: {
        id: 'pinger',
        kinds: ['stats'],
        description: 'answers later',
        interface: { commands: { ping: { help: 'ping' } } },
      },
      create: (ctx) => {
        kept.ctx = ctx;
        return {
          commands: { ping: { run: async (_a, r) => void (kept.reply = r.reply as ReplyAddress) } },
        };
      },
    });
    const start = async (graph: (d: Graph) => Graph) => {
      const stub = stubBot();
      stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
      stub.bot.start = () => new Promise<void>(() => {});
      stub.bot.stop = () => Promise.resolve();
      const records: { type: string; origin?: string; outcome?: string; chat?: string }[] = [];
      const core = new Core({
        clock: new VirtualClock(),
        documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
        record: (r) => void records.push(r as (typeof records)[number]),
        config: { 'telegram-bot': { owner: AUTHOR } },
        graph,
      });
      core.register(telegramBotPlugin({ bot: () => stub.bot }), oracle);
      await core.start();
      await new Promise((r) => setTimeout(r, 20));
      return { stub, core, records, ctx: kept.ctx as PluginContext };
    };
    // Asked in a private chat; the process stops before it answers.
    const first = await start(served({ chats: [] }));
    await first.stub.bot.handleUpdate(first.stub.command(55, 55, '/ping', 'carol'));
    await new Promise((r) => setTimeout(r, 20));
    await first.core.stop();
    const reply = JSON.parse(JSON.stringify(kept.reply)) as ReplyAddress;
    expect(reply).toEqual({
      connector: 'telegram-bot',
      command: 'ping',
      chat: '55',
      message: expect.stringMatching(/^\d+$/u) as string,
    });
    // After the restart: answered there, in reply, through the commands edge alone.
    const second = await start(served({ chats: [] }));
    await second.ctx.answer(reply).text('pong, at last');
    const sent = second.stub.calls.filter((c) => c.method === 'sendMessage');
    expect(sent.map((c) => c.payload)).toEqual([
      expect.objectContaining({
        chat_id: 55,
        text: 'pong, at last',
        reply_parameters: { message_id: Number(reply.message), allow_sending_without_reply: true },
      }),
    ]);
    expect(second.records.filter((r) => r.origin === 'command /ping')).toEqual([
      expect.objectContaining({ outcome: 'sent', chat: '55' }),
    ]);
    await second.core.stop();
    // An edge that no longer serves private chats: no late answer there.
    const narrowed = await start(served({ chats: [String(GROUP)], privateChats: undefined }));
    await expect(narrowed.ctx.answer(reply).text('x')).rejects.toThrow(
      'telegram-bot does not answer /ping in 55 now'
    );
    await narrowed.core.stop();
  });

  it('sends a text in reply, to the owner’s chat with buttons too (D208)', async () => {
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    stub.bot.stop = () => Promise.resolve();
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
      config: { 'telegram-bot': { owner: AUTHOR } },
    });
    core.register(telegramBotPlugin({ bot: () => stub.bot }));
    await core.start();
    await new Promise((r) => setTimeout(r, 20));
    const c = core.connector('telegram-bot');
    await c?.deliver?.(String(AUTHOR), 'pick', {
      buttons: [[{ label: 'Go', action: 'kill' }]],
      replyTo: '12',
    });
    await c?.deliver?.(String(GROUP), '**yes**', { format: 'markdown', replyTo: '13' });
    await c?.deliver?.(String(GROUP), 'no', { replyTo: '14' });
    const msgs = stub.calls.filter((x) => x.method === 'sendMessage').map((x) => x.payload);
    expect(JSON.stringify(msgs[0]?.['reply_parameters'])).toMatch(/"message_id":12/u);
    expect(msgs[1]).toMatchObject({
      text: '<b>yes</b>',
      reply_parameters: { message_id: 13, allow_sending_without_reply: true },
    });
    expect(msgs[2]).toMatchObject({
      text: 'no',
      reply_parameters: { message_id: 14, allow_sending_without_reply: true },
    });
    await core.stop();
  });

  it('ends the core’s cards with the way home its config names (D105)', async () => {
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    stub.bot.stop = () => Promise.resolve();
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
      config: { 'telegram-bot': { owner: AUTHOR, home: '/menu' } },
    });
    core.register(telegramBotPlugin({ bot: () => stub.bot }));
    await core.start();
    await new Promise((r) => setTimeout(r, 20));
    await stub.bot.handleUpdate(stub.command(AUTHOR, AUTHOR, '/plugins'));
    await new Promise((r) => setTimeout(r, 20));
    const card = stub.calls.find((c) => c.method === 'sendMessage');
    const rows = (card?.payload['reply_markup'] as { inline_keyboard: { text: string }[][] })
      .inline_keyboard;
    expect(rows.at(-1)?.map((b) => b.text)).toEqual(['🏠 Home']);
    await core.stop();
    // Its form: a command as typed or short, within a button's 64 bytes; a label of its own.
    const parse = (c: Record<string, unknown>) => telegramBotConfig.safeParse(c);
    expect(parse({ home: 'menu' }).data?.homeLabel).toBe('🏠 Home');
    expect(parse({ home: '/menu main', homeLabel: '⬅️ Back' }).success).toBe(true);
    expect(parse({ home: 'menu:main' }).success).toBe(true);
    for (const bad of ['', 'two words', '/', `/${'m'.repeat(64)}`, '/menu\nx'])
      expect(parse({ home: bad }).success, bad).toBe(false);
    expect(parse({ homeLabel: '' }).success).toBe(false);
  });

  it('takes the list of its choice alone, never blocks its owner, and replies in one line (D128)', () => {
    const issues = (c: Record<string, unknown>) =>
      telegramBotConfig.safeParse(c).error?.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    expect(telegramBotConfig.parse({})).toMatchObject({ groups: 'any', people: 'anyone' });
    expect(issues({ owner: AUTHOR, blockPeople: [String(AUTHOR)] })).toEqual([
      'blockPeople: its owner cannot be blocked: it always works for them',
    ]);
    expect(issues({ blockPeople: [String(AUTHOR)] })).toBeUndefined();
    // Not on its own list of people: allowed all the same, no error.
    expect(issues({ owner: AUTHOR, people: 'only', onlyPeople: ['66'] })).toBeUndefined();
    expect(issues({ groups: 'only' })).toBeUndefined();
    // A list of the choice not made: refused, so that no list holds unseen (D127).
    expect(
      issues({
        onlyGroups: [String(GROUP)],
        groups: 'only',
        blockGroups: [String(GROUP)],
        onlyPeople: ['66'],
        people: 'anyone',
        blockPeople: ['66'],
      })
    ).toEqual(['blockGroups: set only with groups: any', 'onlyPeople: set only with people: only']);
    expect(issues({ blockGroups: ['-1'], people: 'only', blockPeople: ['5'] })).toEqual([
      'blockPeople: set only with people: anyone',
    ]);
    expect(issues({ onlyGroups: ['-1'] })).toEqual(['onlyGroups: set only with groups: only']);
    expect(issues({ groups: 'some' })?.[0]).toMatch(/^groups: /u);
    expect(issues({ denyReply: 'one\ntwo' })).toHaveLength(1);
  });

  it('labels its choices and shows each list for its choice in its form (D127), its chats picked (D96)', () => {
    const view = telegramBotPlugin().manifest;
    expect(view.configChats?.map((c) => c.key)).toEqual([
      'owner',
      'onlyGroups',
      'blockGroups',
      'onlyPeople',
      'blockPeople',
    ]);
    const schema = z.toJSONSchema(telegramBotConfig, { io: 'input' }) as {
      properties: Record<string, Record<string, unknown>>;
    };
    expect(schema.properties['groups']).toMatchObject({
      default: 'any',
      choices: { any: 'Any group it is added to', only: 'Only these groups' },
    });
    expect(schema.properties['people']?.['choices']).toEqual({
      anyone: 'Anyone',
      only: 'Only these people',
    });
    expect(schema.properties['onlyGroups']?.['shownWhen']).toEqual({ groups: 'only' });
    expect(schema.properties['blockGroups']?.['shownWhen']).toEqual({ groups: 'any' });
    expect(schema.properties['onlyPeople']?.['shownWhen']).toEqual({ people: 'only' });
    expect(schema.properties['blockPeople']?.['shownWhen']).toEqual({ people: 'anyone' });
    expect(schema.properties['group']).toBeUndefined();
  });
});

describe('the telegram-bot plugin’s photo (D151)', () => {
  /** A plugin that asks the bot's node for a message's photo, through its interface. */
  const asker = (asked: unknown[], request: { chat: string; message: string }) =>
    definePlugin({
      manifest: {
        id: 'postcard',
        kinds: ['agent'],
        description: 'Keeps the pictures of the rooms',
        inputs: { tg: { type: 'interface', plugin: 'telegram-bot', members: ['actions.photo'] } },
      },
      create: (ctx) => ({
        async start() {
          const { actions } = ctx.use<{ actions: { photo: FetchPhoto } }>('tg');
          asked.push(await actions.photo(request));
        },
      }),
    });

  it('offers photo on its interface, refusing a message it kept nothing of, with why', async () => {
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    stub.bot.stop = () => Promise.resolve();
    const asked: unknown[] = [];
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'telegram-bot': { login: { token: '1:abcdef' } } },
    });
    core.register(
      telegramBotPlugin({ bot: () => stub.bot }),
      asker(asked, { chat: String(GROUP), message: '7' })
    );
    expect(parseManifest(telegramBotPlugin().manifest).outputs['interface']).toMatchObject({
      members: ['actions.photo', 'actions.file'],
    });
    await core.start();
    expect(asked).toEqual([
      { ok: false, error: `no photo of message 7 in ${GROUP} kept: ${PHOTO_UNKNOWN}` },
    ]);
    // Its file the same way (D255).
    expect(
      await core.controls.act('telegram-bot', 'file', { chat: String(GROUP), message: '7' })
    ).toMatchObject({ output: { ok: false, reason: 'unsupported' } });
    await core.stop();
  });

  it('refuses it, with why, while it needs a login; a request not of its shape too', async () => {
    const asked: unknown[] = [];
    const core = new Core({ clock: new VirtualClock() });
    core.register(telegramBotPlugin(), asker(asked, { chat: '', message: '7' }));
    await core.start();
    expect(asked).toEqual([{ ok: false, error: 'a photo request is { chat, message }' }]);
    expect(
      await core.controls.act('telegram-bot', 'photo', { chat: '1', message: '2' })
    ).toMatchObject({ output: { ok: false, error: 'not logged in' } });
    await core.stop();
  });
});

describe('the telegram-bot plugin’s login (D116)', () => {
  const TOKEN = '123456:AAnotarealtokenatallxyz';

  it('runs without a token, needing a login, and keeps the token pasted', async () => {
    const tokens: string[] = [];
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    const core = new Core({ clock: new VirtualClock() });
    core.register(telegramBotPlugin({ bot: (token) => (tokens.push(token), stub.bot) }));
    await core.start();
    expect(core.state('telegram-bot')?.state).toBe('running');
    expect(core.connector('telegram-bot')?.status()).toMatchObject({
      state: 'closed',
      phase: NEEDS_LOGIN,
    });
    expect(tokens).toEqual([]);
    expect(await core.controls.loginAct('telegram-bot', 'token', { token: TOKEN })).toMatchObject({
      value: { status: 'done', source: 'store', as: '@ExampleBot', restart: true },
    });
    expect(tokens).toEqual([TOKEN]);
    await core.stop();
  });

  it('refuses on a second node the token of a bot a first one holds, naming it (D121)', async () => {
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    stub.bot.stop = () => Promise.resolve();
    const core = new Core({
      clock: new VirtualClock(),
      documents: { 'quest-bot': { login: { token: TOKEN } } },
      graph: {
        version: 2,
        nodes: [
          { id: 'quest-bot', plugin: 'telegram-bot' },
          { id: 'new-bot', plugin: 'telegram-bot' },
        ],
        edges: [],
      },
    });
    core.register(telegramBotPlugin({ listen: new Promise(() => {}), bot: () => stub.bot }));
    await core.start();
    expect(await core.controls.loginAct('new-bot', 'token', { token: TOKEN })).toMatchObject({
      value: {
        status: 'needed',
        error: expect.stringContaining('used by the node quest-bot already') as unknown,
      },
    });
    // Forgotten there, it is taken here.
    await core.controls.loginAct('quest-bot', 'logout', {});
    expect(await core.controls.loginAct('new-bot', 'token', { token: TOKEN })).toMatchObject({
      value: { status: 'done' },
    });
    expect(await core.controls.loginAct('quest-bot', 'token', { token: TOKEN })).toMatchObject({
      value: { error: expect.stringContaining('the node new-bot') as unknown },
    });
    await core.stop();
  });

  it('keeps its token sealed under bot_os_key, and reads it back at the next start (D123)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-bot-'));
    const secrets = secretsWith({ bot_os_key: 'a-key-made-up-for-the-tests-only' });
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    stub.bot.stop = () => Promise.resolve();
    const tokens: string[] = [];
    const make = () => {
      const core = new Core({ clock: new VirtualClock(), dataDir: dir, secrets });
      core.register(
        telegramBotPlugin({ listen: new Promise(() => {}), bot: (t) => (tokens.push(t), stub.bot) })
      );
      return core;
    };
    const first = make();
    await first.start();
    expect(await first.controls.loginAct('telegram-bot', 'token', { token: TOKEN })).toMatchObject({
      value: { status: 'done', atRest: 'sealed' },
    });
    await first.stop();
    const file = fs.readFileSync(path.join(dir, 'instances', 'telegram-bot', 'login.json'), 'utf8');
    expect(file).not.toContain(TOKEN.slice(7));
    expect(file).toContain('$sealed');
    const second = make();
    await second.start();
    expect(tokens.at(-1)).toBe(TOKEN);
    await second.stop();
  });

  it('makes the bot from its store’s token, in its volume', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tg-bot-'));
    fs.mkdirSync(path.join(dir, 'instances', 'telegram-bot'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'instances', 'telegram-bot', 'login.json'),
      JSON.stringify({ token: TOKEN })
    );
    const tokens: string[] = [];
    const stub = stubBot();
    stub.bot.api.getMe = () => Promise.resolve(BOT_INFO);
    stub.bot.start = () => new Promise<void>(() => {});
    stub.bot.stop = () => Promise.resolve();
    const core = new Core({ clock: new VirtualClock(), dataDir: dir });
    core.register(
      telegramBotPlugin({ listen: Promise.resolve(), bot: (t) => (tokens.push(t), stub.bot) })
    );
    await core.start();
    await new Promise((r) => setImmediate(r));
    expect(tokens).toEqual([TOKEN]);
    expect(core.controls.login('telegram-bot')).toMatchObject({
      value: { status: 'done', source: 'store', as: '@ExampleBot' },
    });
    await core.stop();
  });
});
