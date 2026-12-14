import {
  AnswerRefused,
  type Asker,
  type ChatCommand,
  MENU_MAX,
  type Request,
} from '@megabottron1999/core';
import { Switchboard } from 'grammy-switchboard';
import { describe, expect, it } from 'vitest';
import { callbackData, stubBot } from '#test/telegram.ts';
import {
  chatMenus,
  type Handlers,
  installPublicCommands,
  PER_CHAT_MS,
  PER_USER_MS,
  type PublicCommandsOptions,
  registerPrivateMenu,
  surfaceOf,
  Throttle,
} from './telegram-commands.ts';
import { AUTHOR_TOPIC, telegramTopics } from './telegram-switchboard.ts';

const AUTHOR = 4242;
const GROUP = -100123;
/** Another group an edge names: its own throttles. */
const OTHER = -100777;
const PLAYER = 7;
const T0 = Date.UTC(2026, 9, 27, 18, 0, 0);

const PUBLIC_MENU = [
  { command: 'map', description: 'La mappa delle case dei giocatori' },
  { command: 'countdown', description: 'conto alla rovescia' },
];
const AUTHOR_MENU = [
  { command: 'map', description: "The map of the players' homes" },
  { command: 'countdown', description: 'The countdown' },
];

/**
 * The public commands on a real switchboard with the author's chat and the group, fed through a
 * stub bot: `/map` answers with a photo, a Markdown caption under it, and reports its file id, `/ping` with a line, `/bold` with a
 * line in Markdown, `/brief` with a line to delete from the group in a minute; `/pong` is an alias of `/ping`,
 * and so is `/pongə`, which Telegram does not mark as a command (D162); `/nothing` is of no command. `run()` runs what was scheduled.
 * `intervals`, the throttles each edge sets (D252); none, D160's.
 */
function chats(
  handlers?: Handlers,
  allow?: PublicCommandsOptions['allow'],
  intervals?: PublicCommandsOptions['intervals']
) {
  const stub = stubBot();
  const switchboard = new Switchboard({
    api: stub.bot.api,
    topics: telegramTopics(AUTHOR),
    commands: {
      [AUTHOR_TOPIC]: [
        { command: 'status', description: 'Status' },
        ...AUTHOR_MENU,
        { command: 'brief', description: 'Brief' },
      ],
    },
  });
  const fileIds: (string | undefined)[] = [];
  let now = T0;
  const warned: string[] = [];
  const scheduled: { ms: number; fn: () => void }[] = [];
  stub.bot.use(switchboard);
  const answering: Handlers = handlers ?? {
    map: async (a) =>
      void fileIds.push(
        (await a.photo({ data: Buffer.from([1]), mime: 'image/png' }, 'the **map**', 'markdown'))
          .photo
      ),
    ping: (a) => a.text('pong'),
    bold: (a) => a.text('**pong** & <ping>', 'markdown'),
    brief: (a) => a.text('gone soon', undefined, { deleteInGroupAfterMs: 60_000 }),
  };
  // As an edge naming the group and every private chat would serve them (D109).
  const served = Object.fromEntries(
    Object.keys(answering).map((name) => [
      name,
      (chat: { id: number; type: string }) =>
        chat.id === GROUP || chat.id === OTHER || chat.type === 'private',
    ])
  );
  installPublicCommands(switchboard, stub.bot, {
    handlers: answering,
    served,
    aliases: { pong: 'ping', pongə: 'ping', nothing: 'none', nothingə: 'none' },
    ...(allow && { allow }),
    ...(intervals && { intervals }),
    authorId: AUTHOR,
    now: () => now,
    schedule: (ms, fn) => void scheduled.push({ ms, fn }),
    warn: (l) => warned.push(l),
  });
  const run = async () => {
    for (const s of scheduled.splice(0)) s.fn();
    await new Promise((r) => setTimeout(r, 10));
  };
  const feed = async (chat: number, from: number, text: string, username?: string) => {
    await stub.bot.handleUpdate(stub.command(chat, from, text, username));
    await new Promise((r) => setTimeout(r, 10));
  };
  /** A text Telegram marks nothing in (D162). */
  const say = async (chat: number, from: number, text: string, username?: string) => {
    await stub.bot.handleUpdate(stub.text(chat, from, text, username));
    await new Promise((r) => setTimeout(r, 10));
  };
  /**
   * Taps the button with callback data `data` on the last message sent to `chat`: a photo message
   * with its picture now, if it was sent as one.
   */
  const press = async (chat: number, from: number, data: string, username?: string) => {
    const last = sent()
      .filter((c) => c.payload['chat_id'] === chat)
      .at(-1);
    const message = Number(last?.payload['message_id'] ?? lastId(chat));
    await stub.bot.handleUpdate(stub.tap(chat, from, data, message, username, pictures.get(chat)));
    await new Promise((r) => setTimeout(r, 10));
  };
  // The message id the stub gave the last message sent to a chat, and its picture now if a photo.
  const ids = new Map<number, number>();
  const pictures = new Map<number, string | undefined>();
  stub.bot.api.config.use(async (prev, method, payload, signal) => {
    const res = await prev(method, payload, signal);
    const r = (res as { result?: { message_id?: number; photo?: { file_id: string }[] } }).result;
    const chat = (payload as { chat_id?: number }).chat_id;
    const picture = r?.photo?.at(-1)?.file_id;
    if (chat === undefined || r?.message_id === undefined) return res;
    if (method === 'sendMessage' || method === 'sendPhoto') {
      ids.set(chat, r.message_id);
      pictures.set(chat, picture);
    } else if (method === 'editMessageMedia') pictures.set(chat, picture);
    return res;
  });
  const lastId = (chat: number) => ids.get(chat) ?? 0;
  const edits = () =>
    stub.calls
      .filter((c) => c.method === 'editMessageText')
      .map((c) => [c.payload['chat_id'], c.payload['message_id'], c.payload['text']]);
  const sent = () =>
    stub.calls.filter((c) => c.method === 'sendPhoto' || c.method === 'sendMessage');
  const to = () => sent().map((c) => c.payload['chat_id']);
  const deleted = () =>
    stub.calls
      .filter((c) => c.method === 'deleteMessage')
      .map((c) => [c.payload['chat_id'], c.payload['message_id']]);
  return {
    ...stub,
    feed,
    say,
    press,
    lastId,
    edits,
    sent,
    to,
    fileIds,
    warned,
    scheduled,
    run,
    deleted,
    later: (ms: number) => void (now += ms),
  };
}

describe('installPublicCommands', () => {
  it('answers in the group, in reply, with the photo and its file id', async () => {
    const c = chats();
    await c.feed(GROUP, 1, '/map');
    await c.feed(GROUP, 2, '/ping@ExampleBot');
    const [photo, line] = c.sent();
    expect(photo?.method).toBe('sendPhoto');
    expect(photo?.payload).toMatchObject({
      chat_id: GROUP,
      caption: 'the <b>map</b>',
      parse_mode: 'HTML',
    });
    expect(JSON.stringify(photo?.payload['reply_parameters'])).toMatch(/"message_id":\d+/u);
    // The largest size's id.
    expect(c.fileIds).toEqual([expect.stringMatching(/^photo-\d+$/u)]);
    expect(line?.payload).toMatchObject({ chat_id: GROUP, text: 'pong' });
    expect(c.warned).toEqual([]);
  });

  it("answers in the author's chat without a throttle, through the switchboard alone", async () => {
    const c = chats();
    await c.feed(GROUP, 1, '/map');
    await c.feed(AUTHOR, AUTHOR, '/map');
    await c.feed(AUTHOR, AUTHOR, '/map');
    expect(c.to()).toEqual([GROUP, AUTHOR, AUTHOR]);
    // Its caption, formatted by the switchboard (D150).
    expect(c.sent()[1]?.payload).toMatchObject({ caption: 'the <b>map</b>', parse_mode: 'HTML' });
  });

  it("answers in anyone's private chat, once per user every 2 s", async () => {
    const c = chats();
    await c.feed(PLAYER, PLAYER, '/map');
    await c.feed(PLAYER, PLAYER, '/map');
    await c.feed(8, 8, '/map@ExampleBot');
    expect(c.to()).toEqual([PLAYER, 8]);
    const [first] = c.sent();
    expect(JSON.stringify(first?.payload['reply_parameters'])).toMatch(/"message_id":\d+/u);
    expect(c.fileIds).toEqual([
      expect.stringMatching(/^photo-\d+$/u),
      expect.stringMatching(/^photo-\d+$/u),
    ]);
    c.later(PER_USER_MS);
    await c.feed(PLAYER, PLAYER, '/map');
    expect(c.to()).toEqual([PLAYER, 8, PLAYER]);
  });

  it('answers a line in a private chat in reply too', async () => {
    const c = chats();
    await c.feed(PLAYER, PLAYER, '/ping');
    expect(c.sent()[0]?.payload).toMatchObject({ chat_id: PLAYER, text: 'pong' });
  });

  it('sends Markdown as Telegram HTML, through the switchboard and in a private chat', async () => {
    const c = chats();
    await c.feed(GROUP, 1, '/bold');
    await c.feed(PLAYER, PLAYER, '/bold');
    const html = { text: '<b>pong</b> &amp; &lt;ping&gt;', parse_mode: 'HTML' };
    expect(c.sent().map((s) => s.payload)).toMatchObject([
      { chat_id: GROUP, ...html },
      { chat_id: PLAYER, ...html },
    ]);
  });

  it('sends HTML as written, a text or a caption, wherever it answers (D164)', async () => {
    const c = chats({
      quote: (a) => a.text('<u>Menu:</u>\n<blockquote>a &lt;b&gt;</blockquote>', 'html'),
      card: async (a) =>
        void (await a.photo({ data: Buffer.from([1]), mime: 'image/png' }, '<b>x</b>', 'html')),
    });
    await c.feed(GROUP, 1, '/quote');
    await c.feed(PLAYER, PLAYER, '/quote');
    await c.feed(GROUP, 2, '/card');
    await c.feed(PLAYER, PLAYER, '/card');
    const html = { text: '<u>Menu:</u>\n<blockquote>a &lt;b&gt;</blockquote>', parse_mode: 'HTML' };
    const caption = { caption: '<b>x</b>', parse_mode: 'HTML' };
    expect(c.sent().map((s) => s.payload)).toMatchObject([
      { chat_id: GROUP, ...html },
      { chat_id: PLAYER, ...html },
      { chat_id: GROUP, ...caption },
      { chat_id: PLAYER, ...caption },
    ]);
  });

  it('deletes an answer from the group when its handler asks, and keeps it in private chats', async () => {
    const c = chats({
      brief: (a) => a.text('gone soon', undefined, { deleteInGroupAfterMs: 60_000 }),
      ping: (a) => a.text('pong'),
    });
    await c.feed(GROUP, 1, '/brief');
    await c.feed(GROUP, 2, '/ping');
    await c.feed(AUTHOR, AUTHOR, '/brief');
    await c.feed(PLAYER, PLAYER, '/brief');
    expect(c.sent().map((s) => [s.payload['chat_id'], s.payload['text']])).toEqual([
      [GROUP, 'gone soon'],
      [GROUP, 'pong'],
      [AUTHOR, 'gone soon'],
      [PLAYER, 'gone soon'],
    ]);
    expect(c.scheduled.map((s) => s.ms)).toEqual([60_000]);
    expect(c.deleted()).toEqual([]);
    await c.run();
    expect(c.deleted()).toEqual([[GROUP, expect.any(Number)]]);
    expect(c.warned).toEqual([]);
  });

  it('deletes an alias answer from the group too', async () => {
    const c = chats({
      ping: (a) => a.text('pong', undefined, { deleteInGroupAfterMs: 60_000 }),
    });
    await c.feed(GROUP, 1, '/pong');
    await c.feed(AUTHOR, AUTHOR, '/pong');
    await c.feed(PLAYER, PLAYER, '/pong');
    expect(c.to()).toEqual([GROUP, AUTHOR, PLAYER]);
    await c.run();
    expect(c.deleted()).toEqual([[GROUP, expect.any(Number)]]);
  });

  it('reports a deletion that fails', async () => {
    const c = chats();
    c.bot.api.config.use((prev, method, payload, signal) =>
      method === 'deleteMessage'
        ? Promise.reject(new Error('400: message to delete not found'))
        : prev(method, payload, signal)
    );
    await c.feed(GROUP, 1, '/brief');
    await c.run();
    expect(c.warned).toEqual(['brief: delete failed: Error: 400: message to delete not found']);
  });

  it('is ignored elsewhere, when addressed to another bot, and for other commands', async () => {
    const c = chats();
    await c.feed(GROUP, 1, '/map@AnotherBot');
    await c.feed(AUTHOR, AUTHOR, '/map@AnotherBot');
    await c.feed(PLAYER, PLAYER, '/map@AnotherBot');
    await c.feed(PLAYER, PLAYER, '/status');
    await c.feed(AUTHOR, AUTHOR, '/status');
    await c.feed(-100999, 1, '/map');
    expect(c.sent()).toEqual([]);
  });

  it('answers in the group once per user every 2 s and once a second, each command apart', async () => {
    const c = chats();
    await c.feed(GROUP, 1, '/map');
    await c.feed(GROUP, 2, '/map');
    await c.feed(GROUP, 1, '/ping');
    c.later(PER_CHAT_MS);
    await c.feed(GROUP, 1, '/map');
    await c.feed(GROUP, 2, '/map');
    expect(c.sent().map((s) => s.method)).toEqual(['sendPhoto', 'sendMessage', 'sendPhoto']);
    c.later(PER_USER_MS - PER_CHAT_MS);
    await c.feed(GROUP, 1, '/map');
    expect(c.sent()).toHaveLength(4);
    // Another group, its own throttles (D128): answered at once, and deleted from there too.
    await c.feed(OTHER, 1, '/map');
    await c.feed(OTHER, 1, '/brief');
    expect(c.to().slice(4)).toEqual([OTHER, OTHER]);
    expect(c.scheduled).toHaveLength(1);
  });

  it('answers an alias as its command, with its throttles, in the same chats', async () => {
    const c = chats();
    await c.feed(GROUP, 1, '/pong@ExampleBot');
    await c.feed(GROUP, 1, '/ping');
    await c.feed(AUTHOR, AUTHOR, '/pong');
    await c.feed(AUTHOR, AUTHOR, '/pong');
    await c.feed(PLAYER, PLAYER, '/ping');
    await c.feed(PLAYER, PLAYER, '/pong');
    await c.feed(8, 8, '/pong');
    expect(c.sent().map((s) => [s.payload['chat_id'], s.payload['text']])).toEqual([
      [GROUP, 'pong'],
      [AUTHOR, 'pong'],
      [AUTHOR, 'pong'],
      [PLAYER, 'pong'],
      [8, 'pong'],
    ]);
    expect(JSON.stringify(c.sent()[0]?.payload['reply_parameters'])).toMatch(/"message_id":\d+/u);
  });

  it('throttles nothing of a command whose edge sets its intervals to 0 (D252)', async () => {
    const c = chats(undefined, undefined, { map: { perUserMs: 0, perChatMs: 0 } });
    await c.feed(GROUP, 1, '/map');
    await c.feed(GROUP, 1, '/map');
    await c.feed(GROUP, 2, '/map');
    await c.feed(PLAYER, PLAYER, '/map');
    await c.feed(PLAYER, PLAYER, '/map');
    // Another command keeps D160's.
    await c.feed(GROUP, 1, '/ping');
    await c.feed(GROUP, 2, '/ping');
    await c.feed(PLAYER, PLAYER, '/ping');
    await c.feed(PLAYER, PLAYER, '/ping');
    expect(c.sent().map((s) => [s.method, s.payload['chat_id']])).toEqual([
      ['sendPhoto', GROUP],
      ['sendPhoto', GROUP],
      ['sendPhoto', GROUP],
      ['sendPhoto', PLAYER],
      ['sendPhoto', PLAYER],
      ['sendMessage', GROUP],
      ['sendMessage', PLAYER],
    ]);
  });

  it('throttles a command at its edge’s intervals, per person and per group (D252)', async () => {
    const c = chats(undefined, undefined, { ping: { perUserMs: 5_000, perChatMs: 3_000 } });
    await c.feed(GROUP, 1, '/ping');
    await c.feed(GROUP, 2, '/ping');
    await c.feed(PLAYER, PLAYER, '/ping');
    await c.feed(PLAYER, PLAYER, '/ping');
    // Another group, its own.
    await c.feed(OTHER, 1, '/ping');
    c.later(3_000);
    await c.feed(GROUP, 1, '/ping');
    await c.feed(GROUP, 2, '/ping');
    await c.feed(PLAYER, PLAYER, '/ping');
    c.later(2_000);
    await c.feed(PLAYER, PLAYER, '/ping');
    await c.feed(GROUP, 1, '/ping');
    c.later(1_000);
    await c.feed(GROUP, 1, '/ping');
    expect(c.to()).toEqual([GROUP, PLAYER, OTHER, GROUP, PLAYER, GROUP]);
    // The author's chat, none.
    await c.feed(AUTHOR, AUTHOR, '/ping');
    await c.feed(AUTHOR, AUTHOR, '/ping');
    expect(c.to().slice(6)).toEqual([AUTHOR, AUTHOR]);
  });

  it('answers an alias Telegram does not mark as a command, typed as one (D162)', async () => {
    const asked: string[] = [];
    const c = chats({
      ping: (a, r) => (asked.push(r.args), a.text('pong')),
    });
    let after = 0;
    c.bot.on('message', () => void after++);
    await c.say(GROUP, 1, '/pongə alice');
    await c.say(GROUP, 2, '/Pongə@ExampleBot  bob ');
    await c.say(PLAYER, PLAYER, '/pongə');
    await c.say(AUTHOR, AUTHOR, '/pongə carl');
    expect(c.sent().map((s) => [s.payload['chat_id'], s.payload['text']])).toEqual([
      [GROUP, 'pong'],
      [PLAYER, 'pong'],
      [AUTHOR, 'pong'],
    ]);
    // In reply, its arguments what follows it; the group's throttle as a marked one's (1 s).
    expect(asked).toEqual(['alice', '', 'carl']);
    expect(JSON.stringify(c.sent()[0]?.payload['reply_parameters'])).toMatch(/"message_id":\d+/u);
    c.later(PER_CHAT_MS);
    await c.say(GROUP, 2, '/Pongə@ExampleBot  bob ');
    expect(asked).toEqual(['alice', '', 'carl', 'bob']);
    // Answered, they go no further; the rest does.
    expect(after).toBe(0);
    c.later(PER_USER_MS);
    // A longer word, another bot's, not at the start, an alias of no command: no command. Nor is an
    // unmarked `/pong`: Telegram marks it when it is one.
    for (const text of [
      '/pongəo',
      '/pongə@AnotherBot',
      'say /pongə',
      '/pong',
      'hello',
      '/nothingə',
    ])
      await c.say(GROUP, 3, text);
    // In a chat it is not served in, ignored, as a marked one is.
    await c.say(-100999, 3, '/pongə');
    expect(asked).toHaveLength(4);
    expect(after).toBe(6);
  });

  it('answers a marked command once, its unmarked aliases served too (D162)', async () => {
    const c = chats();
    await c.feed(GROUP, 1, '/pong');
    expect(c.sent()).toHaveLength(1);
  });

  it('ignores an alias elsewhere, addressed to another bot, or of no command', async () => {
    const c = chats();
    await c.feed(-100999, 1, '/pong');
    await c.feed(GROUP, 1, '/pong@AnotherBot');
    await c.feed(PLAYER, PLAYER, '/nothing');
    expect(c.sent()).toEqual([]);
  });

  it("makes the switchboard's view of the plugins' commands: handlers, checks, aliases, menus", async () => {
    const ran: string[] = [];
    const command = (name: string, more: Partial<ChatCommand> = {}): ChatCommand => ({
      plugin: 'p',
      name,
      help: `${name} help`,
      aliases: [],
      owner: false,
      hidden: false,
      run: (_a, r) => (ran.push(`${name} ${r.args}`), Promise.resolve()),
      ...more,
    });
    const owner = (who: Asker) => who.owner === true;
    const everywhere = { chats: [String(AUTHOR), String(GROUP)], privateChats: true };
    const surface = surfaceOf(
      [
        command('map', { menu: 'la mappa', where: everywhere }),
        command('countdown', { menu: 'conto', aliases: ['timer', 'clock'], where: everywhere }),
        command('report', { aliases: ['stats', 'rapportò'], allow: owner, where: everywhere }),
      ],
      { author: AUTHOR }
    );
    expect(surface.aliases).toEqual({
      timer: 'countdown',
      clock: 'countdown',
      stats: 'report',
      rapportò: 'report',
    });
    // Those Telegram does not mark as commands (D162).
    expect([...surface.unmarked]).toEqual(['rapportò']);
    // The group's menu, in the players' words; every private chat's too.
    expect(surface.chatMenus.get(String(GROUP))).toEqual([
      { command: 'map', description: 'la mappa' },
      { command: 'countdown', description: 'conto' },
    ]);
    expect(surface.privateMenu).toEqual(surface.chatMenus.get(String(GROUP)));
    expect(surface.authorMenu.map((c) => c.description)).toEqual([
      'map help',
      'countdown help',
      'report help',
    ]);
    expect(Object.keys(surface.allow)).toEqual(['report']);
    const answer = { text: () => Promise.resolve(undefined), photo: () => Promise.resolve({}) };
    await surface.handlers['report']?.(answer, { args: '8' });
    expect(ran).toEqual(['report 8']);
  });

  it('tells a check whether the asker is the author, the owner', async () => {
    const asked: Asker[] = [];
    const c = chats({ ping: (a) => a.text('pong') }, { ping: (who) => (asked.push(who), true) });
    await c.feed(AUTHOR, AUTHOR, '/ping', 'alice');
    await c.feed(PLAYER, PLAYER, '/ping');
    expect(asked).toEqual([
      { id: String(AUTHOR), username: 'alice', owner: true },
      { id: String(PLAYER) },
    ]);
  });

  it('tells each handler who asked, typed or tapped, in every chat (D234)', async () => {
    const asked: Request[] = [];
    const again = [[{ label: 'again', action: '/map 2' }]];
    const c = chats({
      map: (a, r) => (asked.push(r), a.text(`map ${r.args}`, undefined, { buttons: again })),
      ping: (a, r) => (asked.push(r), a.text('pong')),
    });
    // Typed: in the group, through the Bot API; tapped there, by someone else.
    await c.feed(GROUP, 1, '/map', 'alice');
    await c.press(GROUP, 2, '/map 2', 'bob');
    // In the author's chat: through the switchboard's menu, then its own button.
    await c.feed(AUTHOR, AUTHOR, '/map');
    const tapped = callbackData(c.calls).find((d) => d.startsWith('~'));
    expect(tapped).toBeDefined();
    await c.press(AUTHOR, AUTHOR, tapped ?? '');
    // An alias Telegram does not mark (D162), in a private chat.
    await c.say(PLAYER, PLAYER, '/pongə', 'carol');
    // A channel's post names no person: no asker.
    await c.bot.handleUpdate({
      update_id: 9_000,
      channel_post: {
        message_id: 9_001,
        date: 0,
        chat: { id: OTHER, type: 'channel', title: 'News' },
        sender_chat: { id: OTHER, type: 'channel', title: 'News' },
        text: '/ping',
        entities: [{ type: 'bot_command', offset: 0, length: 5 }],
      },
    } as unknown as Parameters<typeof c.bot.handleUpdate>[0]);
    await new Promise((r) => setTimeout(r, 10));
    expect(asked.map((r) => [r.chat, r.args, r.asker])).toEqual([
      [String(GROUP), '', { id: '1', username: 'alice' }],
      [String(GROUP), '2', { id: '2', username: 'bob' }],
      [String(AUTHOR), '', { id: String(AUTHOR), owner: true }],
      [String(AUTHOR), '2', { id: String(AUTHOR), owner: true }],
      [String(PLAYER), '', { id: String(PLAYER), username: 'carol' }],
      [String(OTHER), '', undefined],
    ]);
    expect(asked.at(-1)).not.toHaveProperty('asker');
  });

  it('hands each handler the text typed after the command, trimmed, in every chat', async () => {
    const c = chats({ echo: (a, r) => a.text(`[${r.args}]`), ping: (a, r) => a.text(r.args) });
    await c.feed(AUTHOR, AUTHOR, '/echo  8 ');
    await c.feed(GROUP, 1, '/echo 12');
    await c.feed(PLAYER, PLAYER, '/echo');
    await c.feed(GROUP, 2, '/ping@ExampleBot hi');
    await c.feed(PLAYER, 8, '/pong there');
    expect(c.sent().map((s) => s.payload['text'])).toEqual(['[8]', '[12]', '[]', 'hi', 'there']);
  });

  it('answers a command left out of a menu, in the group too', async () => {
    const c = chats({ secret: (a) => a.text('shh', undefined, { deleteInGroupAfterMs: 1000 }) });
    await c.feed(GROUP, 1, '/secret@ExampleBot');
    await c.feed(GROUP, 1, '/secret');
    await c.feed(AUTHOR, AUTHOR, '/secret');
    await c.feed(-100999, 1, '/secret');
    expect(c.to()).toEqual([GROUP, AUTHOR]);
    await c.run();
    expect(c.deleted()).toEqual([[GROUP, expect.any(Number)]]);
  });

  it('answers a command with a check only to whom it allows, uncounted by the throttles', async () => {
    const asked: Asker[] = [];
    const c = chats(
      { map: (a) => a.text('map'), ping: (a) => a.text('pong'), secret: (a) => a.text('shh') },
      {
        ping: (who) => (asked.push(who), who.id === String(AUTHOR) || who.username === 'ally'),
        secret: (who) => who.username === 'ally',
      }
    );
    await c.feed(GROUP, 1, '/ping');
    await c.feed(GROUP, 1, '/pong');
    await c.feed(GROUP, 1, '/secret');
    await c.feed(PLAYER, PLAYER, '/ping', 'stranger');
    await c.feed(GROUP, 2, '/ping', 'ally');
    await c.feed(GROUP, 3, '/map');
    await c.feed(AUTHOR, AUTHOR, '/ping');
    await c.feed(AUTHOR, AUTHOR, '/secret');
    await c.feed(PLAYER, 8, '/secret', 'ally');
    expect(c.sent().map((s) => [s.payload['chat_id'], s.payload['text']])).toEqual([
      [GROUP, 'pong'],
      // Another command, under its own throttles.
      [GROUP, 'map'],
      [AUTHOR, 'pong'],
      [PLAYER, 'shh'],
    ]);
    expect(asked).toEqual([
      { id: '1' },
      { id: '1' },
      { id: String(PLAYER), username: 'stranger' },
      { id: '2', username: 'ally' },
      { id: String(AUTHOR), owner: true },
    ]);
  });

  describe('buttons', () => {
    const SPANS = [
      [
        { label: '1', action: '/span 1' },
        { label: '2', action: '/span 2' },
      ],
    ];
    const handlers: Handlers = {
      span: (a, r) =>
        a.text(`span ${r.args || '0'}`, undefined, { deleteInGroupAfterMs: 1000, buttons: SPANS }),
      map: (a) => a.text('map', undefined, { buttons: [[{ label: 'x', action: '/nothing' }]] }),
    };
    const allyOnly = { span: (who: Asker) => who.id === String(AUTHOR) || who.username === 'ally' };
    const allyChats = () => chats(handlers, allyOnly);

    it('sends them through the switchboard, and redraws the answer in place on a tap', async () => {
      const c = allyChats();
      await c.feed(AUTHOR, AUTHOR, '/map');
      const [data] = callbackData(c.calls);
      expect(data).toMatch(/^~/u);
      // In the author's chat, through the switchboard: /map is in its menu.
      const sent = c.calls.filter((x) => x.method === 'sendMessage');
      expect(sent).toHaveLength(1);
      // A switchboard button whose command is not ours does nothing.
      await c.press(AUTHOR, AUTHOR, data ?? '');
      expect(c.edits()).toEqual([]);
    });

    it('redraws an answer sent through the Bot API, for whoever is allowed, again and again', async () => {
      const c = allyChats();
      await c.feed(GROUP, 1, '/span', 'ally');
      const id = c.lastId(GROUP);
      expect(callbackData(c.calls)).toEqual(['/span 1', '/span 2']);
      await c.press(GROUP, 2, '/span 2', 'ally');
      await c.press(GROUP, 3, '/span 1');
      await c.press(GROUP, 2, '/span@ExampleBot 1', 'ally');
      await c.press(GROUP, 2, '/span 1', 'ally');
      expect(c.edits()).toEqual([
        [GROUP, id, 'span 2'],
        [GROUP, id, 'span 1'],
      ]);
      // Answered when the command is ours, whoever tapped; a command addressed to a bot is not.
      expect(c.calls.filter((x) => x.method === 'answerCallbackQuery')).toHaveLength(3);
      const edit = c.calls.find((x) => x.method === 'editMessageText');
      expect(callbackData(edit === undefined ? [] : [edit])).toEqual(['/span 1', '/span 2']);
    });

    it('counts the deletion from the group again from each tap', async () => {
      const c = allyChats();
      await c.feed(GROUP, 1, '/span', 'ally');
      await c.press(GROUP, 1, '/span 1', 'ally');
      expect(c.scheduled).toHaveLength(2);
      const [first, second] = c.scheduled.splice(0);
      first?.fn();
      await new Promise((r) => setTimeout(r, 10));
      expect(c.deleted()).toEqual([]);
      second?.fn();
      await new Promise((r) => setTimeout(r, 10));
      expect(c.deleted()).toEqual([[GROUP, c.lastId(GROUP)]]);
    });

    it('resolves each answer with its message’s id: sent, redrawn or kept anew (D237)', async () => {
      const got: (string | undefined)[] = [];
      const pics: unknown[] = [];
      const buttons = [[{ label: 'Again', action: '/span 1' }]];
      const c = chats({
        span: async (a, r) =>
          void got.push(
            await a.text(`span ${r.args}`, undefined, {
              buttons,
              ...(r.args === 'new' && { keep: true }),
            })
          ),
        map: async (a) => void pics.push(await a.photo('file-a', 'A map', undefined, { buttons })),
      });
      // Through the Bot API, then redrawn in place: the message tapped.
      await c.feed(PLAYER, PLAYER, '/span');
      const id = c.lastId(PLAYER);
      await c.press(PLAYER, PLAYER, '/span 1');
      await c.press(PLAYER, PLAYER, '/span new');
      const kept = c.lastId(PLAYER);
      // Through the switchboard, in the author's chat.
      await c.feed(AUTHOR, AUTHOR, '/span');
      await c.feed(PLAYER, PLAYER, '/map');
      expect(kept).not.toBe(id);
      expect(got).toEqual([String(id), String(id), String(kept), String(c.lastId(AUTHOR))]);
      expect(pics).toEqual([
        { message: String(c.lastId(PLAYER)), photo: `photo-${c.lastId(PLAYER)}` },
      ]);
    });

    it('sends them through the Bot API in a group, and redraws there on a tap', async () => {
      const c = chats(
        {
          ping: (a, r) =>
            a.text(`pong ${r.args}`, undefined, {
              deleteInGroupAfterMs: 1000,
              buttons: [[{ label: 'again', action: '/pong 2' }]],
            }),
        },
        { ping: (who) => who.id !== '9' }
      );
      await c.feed(GROUP, 1, '/ping 1');
      const id = c.lastId(GROUP);
      const [data] = callbackData(c.calls);
      expect(data).toBe('/pong 2');
      await c.press(GROUP, 9, data ?? '');
      await c.press(GROUP, 1, data ?? '');
      expect(c.edits()).toEqual([[GROUP, id, 'pong 2']]);
      expect(c.scheduled).toHaveLength(2);
      await c.run();
      expect(c.deleted()).toEqual([[GROUP, id]]);
    });

    it('takes an unchanged redraw as done, and reports another failure', async () => {
      const c = allyChats();
      let refusal = 'Bad Request: message is not modified';
      c.bot.api.config.use((prev, method, payload, signal) =>
        method === 'editMessageText'
          ? Promise.reject(new Error(refusal))
          : prev(method, payload, signal)
      );
      await c.feed(PLAYER, PLAYER, '/span', 'ally');
      await c.press(PLAYER, PLAYER, '/span 1', 'ally');
      expect(c.warned).toEqual([]);
      refusal = 'Bad Request: chat not found';
      await c.press(PLAYER, PLAYER, '/span 1', 'ally');
      expect(c.warned).toEqual(['span: answer failed: Error: Bad Request: chat not found']);
    });

    it('sends Markdown answers as HTML, and redraws them so', async () => {
      const c = chats(
        {
          span: (a) =>
            a.text('**b**', 'markdown', { buttons: [[{ label: 'b', action: '/span' }]] }),
        },
        allyOnly
      );
      await c.feed(PLAYER, PLAYER, '/span', 'ally');
      await c.press(PLAYER, PLAYER, '/span', 'ally');
      const edit = c.calls.find((x) => x.method === 'editMessageText');
      expect(edit?.payload).toMatchObject({ text: '<b>b</b>', parse_mode: 'HTML' });
    });

    it('leaves alone a tap that names no command, in another chat, or on no message', async () => {
      const c = allyChats();
      const seen: string[] = [];
      c.bot.on('callback_query:data', (ctx) => void seen.push(ctx.callbackQuery.data));
      await c.press(PLAYER, PLAYER, 'other', 'ally');
      await c.press(PLAYER, PLAYER, '/nothing', 'ally');
      await c.press(-100999, 1, '/span 1', 'ally');
      expect(seen).toEqual(['other', '/nothing']);
      expect(c.edits()).toEqual([]);
    });
  });

  describe('a photo answer’s buttons (D236)', () => {
    const PICTURES = ['file-a', 'file-b', 'file-c'];
    /** A carousel's buttons under picture `n`: the one before, the one after, and the pick. */
    const nav = (n: number) => [
      [
        { label: '◀️', action: `/pic ${(n + 2) % 3}` },
        { label: '▶️', action: `/pic ${(n + 1) % 3}` },
      ],
      [{ label: 'Pick', action: `/pick ${n}` }],
    ];
    const ids: (string | undefined)[] = [];
    /**
     * `/pic n` shows picture n with its buttons (`/pic n brief`: to delete from a group in a
     * second); `/pick n` confirms under it, in Markdown.
     */
    const carousel = (more: Handlers = {}) => {
      ids.length = 0;
      return chats({
        pic: async (a, r) => {
          const [arg = '', brief] = r.args.split(' ');
          const n = Number(arg);
          const { photo: id } = await a.photo(
            PICTURES[n] ?? '',
            `Picture ${n + 1} of 3`,
            undefined,
            {
              buttons: nav(n),
              ...(brief === 'brief' && { deleteInGroupAfterMs: 1000 }),
            }
          );
          ids.push(id);
        },
        pick: (a, r) => a.text(`**Picked** ${r.args}`, 'markdown', { buttons: [] }),
        ...more,
      });
    };
    const calls = (c: ReturnType<typeof chats>, method: string) =>
      c.calls.filter((x) => x.method === method).map((x) => x.payload);

    it('sends a photo with its buttons, and a tap redraws its picture, caption and buttons at once', async () => {
      const c = carousel();
      await c.feed(PLAYER, PLAYER, '/pic');
      expect(calls(c, 'sendPhoto')).toEqual([
        expect.objectContaining({ chat_id: PLAYER, photo: 'file-a', caption: 'Picture 1 of 3' }),
      ]);
      expect(callbackData(c.calls)).toEqual(['/pic 2', '/pic 1', '/pick 0']);
      const id = c.lastId(PLAYER);
      await c.press(PLAYER, PLAYER, '/pic 1');
      expect(calls(c, 'editMessageMedia')).toEqual([
        {
          chat_id: PLAYER,
          message_id: id,
          media: { type: 'photo', media: 'file-b', caption: 'Picture 2 of 3' },
          reply_markup: {
            inline_keyboard: nav(1).map((row) =>
              row.map((b) => ({ text: b.label, callback_data: b.action }))
            ),
          },
        },
      ]);
      // Redrawn, not sent anew; each with the picture's id, the largest size's.
      expect(calls(c, 'sendPhoto')).toHaveLength(1);
      expect(ids).toEqual([
        expect.stringMatching(/^photo-\d+$/u),
        expect.stringMatching(/^photo-\d+$/u),
      ]);
      expect(ids[1]).not.toBe(ids[0]);
      expect(c.warned).toEqual([]);
    });

    it('redraws a photo message’s caption for a text, its picture kept, its buttons replaced', async () => {
      const c = carousel();
      await c.feed(GROUP, 1, '/pic');
      await c.press(GROUP, 1, '/pick 0');
      expect(calls(c, 'editMessageCaption')).toEqual([
        {
          chat_id: GROUP,
          message_id: c.lastId(GROUP),
          caption: '<b>Picked</b> 0',
          parse_mode: 'HTML',
          reply_markup: { inline_keyboard: [] },
        },
      ]);
      expect(calls(c, 'editMessageMedia')).toEqual([]);
      expect(calls(c, 'editMessageText')).toEqual([]);
    });

    it('refuses a text over CAPTION_MAX under a picture, before sending', async () => {
      const c = carousel({ pick: (a) => a.text('x'.repeat(1025)) });
      await c.feed(PLAYER, PLAYER, '/pic');
      await c.press(PLAYER, PLAYER, '/pick 0');
      expect(calls(c, 'editMessageCaption')).toEqual([]);
      expect(c.warned).toEqual([
        'pick: answer failed: Error: a caption of 1025 characters, over the 1024 a photo may carry',
      ]);
    });

    it('refuses a photo answering a tap on a text message, unless keep sends it anew', async () => {
      const c = carousel({
        list: (a) => a.text('Drafts', undefined, { buttons: [[{ label: '1', action: '/pic 1' }]] }),
        open: (a) =>
          a
            .photo('file-c', 'Draft 3', undefined, { keep: true, buttons: nav(2) })
            .then(() => undefined),
        again: (a) => a.text('Drafts again', undefined, { keep: true }),
      });
      await c.feed(PLAYER, PLAYER, '/list');
      const list = c.lastId(PLAYER);
      await c.press(PLAYER, PLAYER, '/pic 1');
      expect(c.warned).toEqual([
        'pic: answer failed: Error: a text message cannot be redrawn as a photo: keep: true sends the photo as a new message',
      ]);
      expect(calls(c, 'editMessageText')).toEqual([]);
      expect(calls(c, 'sendPhoto')).toEqual([]);
      // keep: a new message, not in reply; the list tapped left as it is.
      await c.bot.handleUpdate(c.tap(PLAYER, PLAYER, '/open', list));
      await c.bot.handleUpdate(c.tap(PLAYER, PLAYER, '/again', list));
      await new Promise((r) => setTimeout(r, 10));
      expect(calls(c, 'sendPhoto')).toEqual([
        expect.objectContaining({
          chat_id: PLAYER,
          photo: 'file-c',
          caption: 'Draft 3',
          reply_markup: expect.objectContaining({ inline_keyboard: expect.any(Array) }),
        }),
      ]);
      expect(calls(c, 'sendPhoto')[0]?.['reply_parameters']).toBeUndefined();
      expect(calls(c, 'sendMessage').at(-1)).toMatchObject({ text: 'Drafts again' });
      expect(calls(c, 'sendMessage').at(-1)?.['reply_parameters']).toBeUndefined();
      expect(calls(c, 'editMessageText')).toEqual([]);
    });

    it('deletes a photo from the group only when asked, counted again from a redraw', async () => {
      const c = carousel();
      await c.feed(GROUP, 1, '/pic');
      await c.feed(PLAYER, PLAYER, '/pic 0 brief');
      // Not asked in the group; asked in a private chat, which keeps it.
      expect(c.scheduled).toEqual([]);
      c.later(PER_USER_MS);
      await c.feed(GROUP, 1, '/pic 0 brief');
      const id = c.lastId(GROUP);
      await c.press(GROUP, 1, '/pic 1 brief');
      expect(c.scheduled.map((s) => s.ms)).toEqual([1000, 1000]);
      const [first, second] = c.scheduled.splice(0);
      first?.fn();
      await new Promise((r) => setTimeout(r, 10));
      expect(c.deleted()).toEqual([]);
      second?.fn();
      await new Promise((r) => setTimeout(r, 10));
      expect(c.deleted()).toEqual([[GROUP, id]]);
    });

    it('takes an unchanged picture as done, with no id, and reports another failure', async () => {
      const c = carousel();
      let refusal = 'Bad Request: message is not modified';
      c.bot.api.config.use((prev, method, payload, signal) =>
        method === 'editMessageMedia' || method === 'editMessageCaption'
          ? Promise.reject(new Error(refusal))
          : prev(method, payload, signal)
      );
      await c.feed(PLAYER, PLAYER, '/pic');
      await c.press(PLAYER, PLAYER, '/pic 0');
      await c.press(PLAYER, PLAYER, '/pick 0');
      expect(c.warned).toEqual([]);
      expect(ids).toEqual([expect.stringMatching(/^photo-/u), undefined]);
      refusal = 'Bad Request: chat not found';
      await c.press(PLAYER, PLAYER, '/pic 1');
      expect(c.warned).toEqual(['pic: answer failed: Error: Bad Request: chat not found']);
    });

    it('takes a redraw Telegram answers with no message as done, with no id', async () => {
      const c = carousel();
      c.bot.api.config.use((prev, method, payload, signal) =>
        method === 'editMessageMedia'
          ? Promise.resolve({ ok: true, result: true } as never)
          : prev(method, payload, signal)
      );
      await c.feed(PLAYER, PLAYER, '/pic');
      await c.press(PLAYER, PLAYER, '/pic 1');
      expect(ids).toEqual([expect.stringMatching(/^photo-/u), undefined]);
      expect(c.warned).toEqual([]);
    });

    it('does the same in the author’s chat, through the switchboard', async () => {
      ids.length = 0;
      const c = chats({
        map: async (a, r) => {
          const n = Number(r.args || '0');
          const buttons = [
            [{ label: '▶️', action: `/map ${n + 1}` }],
            [{ label: 'Pick', action: '/countdown' }],
          ];
          ids.push(
            (await a.photo(PICTURES[n] ?? '', `Picture ${n + 1} of 3`, undefined, { buttons }))
              .photo
          );
        },
        countdown: (a) => a.text('**Picked**', 'markdown', { buttons: [] }),
        status: (a) =>
          a.text('Drafts', undefined, {
            buttons: [
              [{ label: 'Draft 2', action: '/map 1' }],
              [{ label: 'New', action: '/brief' }],
            ],
          }),
        brief: async (a) => void (await a.photo('file-c', 'Draft 3', undefined, { keep: true })),
      });
      await c.feed(AUTHOR, AUTHOR, '/map');
      const [next, pick] = callbackData(c.calls);
      // The switchboard's own buttons.
      expect(next).toMatch(/^~.*\/map 1$/u);
      const id = c.lastId(AUTHOR);
      await c.press(AUTHOR, AUTHOR, next ?? '');
      expect(calls(c, 'editMessageMedia')).toEqual([
        expect.objectContaining({
          chat_id: AUTHOR,
          message_id: id,
          media: expect.objectContaining({ media: 'file-b', caption: 'Picture 2 of 3' }),
        }),
      ]);
      // A text under the picture: its caption, the picture as it is now kept, and no buttons.
      await c.press(AUTHOR, AUTHOR, pick ?? '');
      expect(calls(c, 'editMessageMedia')[1]).toMatchObject({
        message_id: id,
        media: { media: expect.stringMatching(/^photo-/u), caption: '<b>Picked</b>' },
        reply_markup: { inline_keyboard: [] },
      });
      // The switchboard gives no id for a picture it edited.
      expect(ids).toEqual([expect.stringMatching(/^photo-/u), undefined]);
      expect(calls(c, 'editMessageText')).toEqual([]);
      // A text message: a photo does not redraw it, but goes anew with keep.
      await c.feed(AUTHOR, AUTHOR, '/status');
      const [draft, fresh] = callbackData(c.calls).slice(-2);
      await c.press(AUTHOR, AUTHOR, draft ?? '');
      expect(c.warned).toEqual([
        'map: answer failed: Error: a text message cannot be redrawn as a photo: keep: true sends the photo as a new message',
      ]);
      await c.press(AUTHOR, AUTHOR, fresh ?? '');
      expect(calls(c, 'sendPhoto').map((p) => [p['photo'], p['caption']])).toEqual([
        ['file-a', 'Picture 1 of 3'],
        ['file-c', 'Draft 3'],
      ]);
      expect(calls(c, 'editMessageMedia')).toHaveLength(2);
    });

    it('sends a late answer’s photo with its buttons (D208)', async () => {
      const stub = stubBot();
      const switchboard = new Switchboard({
        api: stub.bot.api,
        topics: telegramTopics(AUTHOR),
        commands: { [AUTHOR_TOPIC]: [] },
      });
      stub.bot.use(switchboard);
      const later = installPublicCommands(switchboard, stub.bot, {
        handlers: { pic: () => Promise.resolve() },
        authorId: AUTHOR,
        now: () => T0,
        api: stub.bot.api,
      });
      const id = await later('pic', { chat: String(PLAYER), message: '8' })?.photo(
        'file-b',
        'Picture 2 of 3',
        undefined,
        { buttons: nav(1) }
      );
      expect(id?.photo).toMatch(/^photo-/u);
      expect(id?.message).toMatch(/^\d+$/u);
      expect(callbackData(stub.calls)).toEqual(['/pic 0', '/pic 2', '/pick 1']);
    });
  });

  describe('an answer that deletes the message tapped (D238)', () => {
    const got: unknown[] = [];
    /**
     * `/side` opens a side message with a "never mind" (`/drop`) under it, `/side photo` a photo
     * one, `/side brief` one to delete from a group in a second; `/drop` deletes the message tapped
     * (`/drop keep`: with keep too), `/droppic` the same by a photo answer.
     */
    const side = () => {
      got.length = 0;
      const buttons = [[{ label: 'Never mind', action: '/drop' }]];
      return chats({
        side: (a, r) =>
          r.args === 'photo'
            ? a.photo('file-a', 'What now?', undefined, { buttons })
            : a.text('What do you want to change?', undefined, {
                buttons,
                ...(r.args === 'brief' && { deleteInGroupAfterMs: 1000 }),
              }),
        drop: async (a, r) =>
          void got.push(
            await a.text('never mind', undefined, {
              remove: true,
              ...(r.args === 'keep' && { keep: true }),
            })
          ),
        droppic: async (a) =>
          void got.push(await a.photo('file-b', 'unsent', undefined, { remove: true })),
      });
    };
    const others = (c: ReturnType<typeof chats>) =>
      c.calls
        .map((x) => x.method)
        .filter((m) => m.startsWith('edit') || m === 'sendMessage' || m === 'sendPhoto');

    it('deletes a text or a photo message tapped through the Bot API, sending nothing', async () => {
      const c = side();
      await c.feed(PLAYER, PLAYER, '/side');
      const text = c.lastId(PLAYER);
      await c.press(PLAYER, PLAYER, '/drop');
      await c.feed(GROUP, 1, '/side photo');
      const photo = c.lastId(GROUP);
      await c.press(GROUP, 1, '/droppic');
      expect(c.deleted()).toEqual([
        [PLAYER, text],
        [GROUP, photo],
      ]);
      // Neither the text nor the photo of the answer went, and nothing was redrawn.
      expect(others(c)).toEqual(['sendMessage', 'sendPhoto']);
      expect(got).toEqual([undefined, {}]);
      expect(c.warned).toEqual([]);
    });

    it('deletes one tapped in the author’s chat through the switchboard, and refuses it typed', async () => {
      const dropped: unknown[] = [];
      // Commands of the author's menu, so that the switchboard sends their answers.
      const c = chats({
        status: (a) =>
          a.text('What do you want to change?', undefined, {
            buttons: [[{ label: 'Never mind', action: '/countdown' }]],
          }),
        countdown: async (a) => void dropped.push(await a.text('', undefined, { remove: true })),
      });
      await c.feed(AUTHOR, AUTHOR, '/status');
      const id = c.lastId(AUTHOR);
      const [drop] = callbackData(c.calls);
      expect(drop).toMatch(/^~.*\/countdown$/u);
      await c.press(AUTHOR, AUTHOR, drop ?? '');
      expect(c.deleted()).toEqual([[AUTHOR, id]]);
      expect(others(c)).toEqual(['sendMessage']);
      expect(dropped).toEqual([undefined]);
      // Typed, it answers no tap.
      await c.feed(AUTHOR, AUTHOR, '/countdown');
      expect(c.warned).toEqual([
        'countdown: answer failed: Error: remove: true deletes the message tapped: this answer is to no tap',
      ]);
      expect(c.deleted()).toEqual([[AUTHOR, id]]);
    });

    it('drops the deletion from a group it was pending', async () => {
      const c = side();
      await c.feed(GROUP, 1, '/side brief');
      const id = c.lastId(GROUP);
      await c.press(GROUP, 1, '/drop');
      expect(c.deleted()).toEqual([[GROUP, id]]);
      await c.run();
      expect(c.deleted()).toEqual([[GROUP, id]]);
      expect(c.warned).toEqual([]);
    });

    it('reports a message Telegram can no longer delete, and fails on another refusal', async () => {
      const c = side();
      let refusal = 'Bad Request: message to delete not found';
      c.bot.api.config.use((prev, method, payload, signal) =>
        method === 'deleteMessage'
          ? Promise.reject(new Error(refusal))
          : prev(method, payload, signal)
      );
      await c.feed(PLAYER, PLAYER, '/side');
      await c.press(PLAYER, PLAYER, '/drop');
      refusal = "Bad Request: message can't be deleted for everyone";
      await c.press(PLAYER, PLAYER, '/droppic');
      // Gone or too old: reported, and the answer resolves.
      expect(c.warned).toEqual([
        'drop: the message tapped was not deleted: Error: Bad Request: message to delete not found',
        "droppic: the message tapped was not deleted: Error: Bad Request: message can't be deleted for everyone",
      ]);
      expect(got).toEqual([undefined, {}]);
      refusal = 'Bad Request: chat not found';
      await c.press(PLAYER, PLAYER, '/drop');
      expect(c.warned.at(-1)).toBe('drop: answer failed: Error: Bad Request: chat not found');
    });

    it('refuses it on no tap, and with keep, before anything is done', async () => {
      const c = side();
      await c.feed(PLAYER, PLAYER, '/drop');
      await c.feed(AUTHOR, AUTHOR, '/droppic');
      await c.feed(PLAYER, PLAYER, '/side');
      await c.press(PLAYER, PLAYER, '/drop keep');
      expect(c.warned).toEqual([
        'drop: answer failed: Error: remove: true deletes the message tapped: this answer is to no tap',
        'droppic: answer failed: Error: remove: true deletes the message tapped: this answer is to no tap',
        'drop: answer failed: Error: remove: true deletes the message tapped and keep: true leaves it as it is: not both',
      ]);
      expect(c.deleted()).toEqual([]);
      expect(others(c)).toEqual(['sendMessage']);
    });

    it('refuses it on a late answer (D208)', async () => {
      const stub = stubBot();
      const switchboard = new Switchboard({
        api: stub.bot.api,
        topics: telegramTopics(AUTHOR),
        commands: { [AUTHOR_TOPIC]: [] },
      });
      stub.bot.use(switchboard);
      const later = installPublicCommands(switchboard, stub.bot, {
        handlers: { drop: () => Promise.resolve() },
        authorId: AUTHOR,
        now: () => T0,
        api: stub.bot.api,
      });
      await expect(
        later('drop', { chat: String(PLAYER), message: '8' })?.text('', undefined, { remove: true })
      ).rejects.toBeInstanceOf(AnswerRefused);
      await expect(
        later('drop', { chat: String(AUTHOR) })?.photo('file-a', undefined, undefined, {
          remove: true,
        })
      ).rejects.toThrow('this answer is to no tap');
      expect(stub.calls).toEqual([]);
    });
  });

  it('reports an answer that fails', async () => {
    const c = chats({ map: () => Promise.reject(new Error('400: chat not found')) });
    await c.feed(GROUP, 1, '/map');
    await c.feed(PLAYER, PLAYER, '/map');
    expect(c.warned).toEqual([
      'map: answer failed: Error: 400: chat not found',
      'map: answer failed: Error: 400: chat not found',
    ]);
  });
});

describe('the owner’s commands', () => {
  /**
   * The owner's commands on a real switchboard: `/status` and `/kill` in the author's menu, `/opt`
   * hidden; `/map` the group's. `kill` answers in a new message even under a tap.
   */
  function owner() {
    const stub = stubBot();
    const switchboard = new Switchboard({
      api: stub.bot.api,
      topics: telegramTopics(AUTHOR),
      commands: {
        [AUTHOR_TOPIC]: [
          { command: 'status', description: 'Status' },
          { command: 'kill', description: 'Kill' },
        ],
      },
    });
    const ran: string[] = [];
    const warned: string[] = [];
    stub.bot.use(switchboard);
    const ownerOnly = (asker: Asker) => asker.owner === true;
    installPublicCommands(switchboard, stub.bot, {
      handlers: {
        status: (a) => (
          ran.push('status'),
          a.text('card', undefined, { buttons: [[{ label: 'Fast', action: 'opt:fast:on' }]] })
        ),
        kill: (a) => (ran.push('kill'), a.text('Killed', undefined, { keep: true })),
        opt: (a, r) => (ran.push(`opt ${r.args}`), a.text(`opt ${r.args}`)),
        map: (a) => (ran.push('map'), a.text('la mappa')),
      },
      allow: { status: ownerOnly, kill: ownerOnly, opt: ownerOnly },
      owner: new Set(['status', 'kill', 'opt']),
      authorId: AUTHOR,
      now: () => T0,
      warn: (l) => warned.push(l),
    });
    const feed = async (update: Parameters<typeof stub.bot.handleUpdate>[0]) => {
      await stub.bot.handleUpdate(update);
      await new Promise((r) => setTimeout(r, 10));
    };
    const sent = () => stub.calls.filter((c) => c.method === 'sendMessage');
    const edits = () => stub.calls.filter((c) => c.method === 'editMessageText');
    return { ...stub, switchboard, ran, warned, feed, sent, edits };
  }

  it('answers them in the author’s chat, not in reply, and a tap redraws or keeps', async () => {
    const o = owner();
    await o.feed(o.command(AUTHOR, AUTHOR, '/status'));
    expect(o.sent()[0]?.payload).toMatchObject({ chat_id: AUTHOR, text: 'card' });
    expect(o.sent()[0]?.payload['reply_parameters']).toBeUndefined();
    // The card's button, in its short form, runs the hidden command and redraws the card.
    const [data] = callbackData(o.calls);
    expect(data).toBe('~6:author-opt:fast:on');
    await o.feed(o.tap(AUTHOR, AUTHOR, data ?? '', 42));
    expect(o.edits()[0]?.payload).toMatchObject({ message_id: 42, text: 'opt fast:on' });
    // A kill tapped under a notice answers in a new message, the notice left as it is.
    await o.feed(o.tap(AUTHOR, AUTHOR, '~6:author-kill', 43));
    expect(o.edits()).toHaveLength(1);
    expect(o.sent().at(-1)?.payload).toMatchObject({ chat_id: AUTHOR, text: 'Killed' });
    // Typed by hand, a hidden one is answered through the switchboard all the same.
    await o.feed(o.command(AUTHOR, AUTHOR, '/opt slow:off'));
    expect(o.sent().at(-1)?.payload).toMatchObject({ chat_id: AUTHOR, text: 'opt slow:off' });
    expect(o.ran).toEqual(['status', 'opt fast:on', 'kill', 'opt slow:off']);
    expect(o.warned).toEqual([]);
  });

  it('refuses anyone but the author, even in the private chat, and says so', async () => {
    const o = owner();
    await o.feed(o.command(AUTHOR, 99, '/kill'));
    await o.feed(o.tap(AUTHOR, 99, '~6:author-kill'));
    expect(o.ran).toEqual([]);
    expect(o.warned).toEqual(['owner: Ada may not kill', 'owner: Ada may not kill']);
  });

  it('does nothing with them in the group or another chat, even from the author', async () => {
    const o = owner();
    for (const text of ['/kill', '/status', '/opt fast:on'])
      await o.feed(o.command(GROUP, AUTHOR, text));
    await o.feed(o.command(PLAYER, AUTHOR, '/kill'));
    await o.feed(o.tap(GROUP, AUTHOR, 'kill'));
    await o.feed(o.tap(PLAYER, AUTHOR, 'kill'));
    expect(o.ran).toEqual([]);
    await o.feed(o.command(GROUP, AUTHOR, '/map'));
    expect(o.ran).toEqual(['map']);
  });

  it('lists them in the author’s menu only, the hidden ones in none', () => {
    const command = (name: string, more: Partial<ChatCommand> = {}): ChatCommand => ({
      plugin: 'p',
      name,
      help: `${name} help`,
      aliases: [],
      owner: true,
      hidden: false,
      run: () => Promise.resolve(),
      ...more,
    });
    const s = surfaceOf(
      [
        command('status', { menu: 'not for the players' }),
        command('opt', { hidden: true }),
        command('map', {
          owner: false,
          menu: 'la mappa',
          where: { chats: [String(AUTHOR), String(GROUP)], privateChats: false },
        }),
      ],
      { author: AUTHOR }
    );
    expect(s.authorMenu.map((c) => c.command)).toEqual(['status', 'map']);
    expect([...s.chatMenus.keys()]).toEqual([String(GROUP)]);
    expect(s.privateMenu).toEqual([]);
    expect([...s.owner]).toEqual(['status', 'opt']);
  });
});

describe('the commands served by edges (D109)', () => {
  const command = (name: string, where?: ChatCommand['where']): ChatCommand => ({
    plugin: 'p',
    name,
    help: `${name} help`,
    menu: `${name} menu`,
    aliases: [],
    owner: false,
    hidden: false,
    run: () => Promise.resolve(),
    ...(where === undefined ? {} : { where }),
  });

  it('lists each in the menus of the chats its edge names, and answers it there alone', () => {
    const s = surfaceOf(
      [
        command('map', { chats: [String(GROUP)], privateChats: false }),
        command('dm', { chats: [], privateChats: true }),
        command('lobby', { chats: ['@other_lobby', '-100999'], privateChats: false }),
        command('plugins'),
      ],
      { author: AUTHOR }
    );
    expect(s.authorMenu.map((c) => c.command)).toEqual(['dm', 'plugins']);
    expect(s.privateMenu.map((c) => c.command)).toEqual(['dm']);
    expect(
      [...s.chatMenus].map(([chat, m]) => `${chat} ${m.map((c) => c.command).join()}`)
    ).toEqual([`${GROUP} map`, '@other_lobby lobby', '-100999 lobby']);
    const at = (name: string, chat: { id: number; type: string; username?: string }) =>
      s.served[name]?.(chat) === true;
    expect(at('map', { id: GROUP, type: 'supergroup' })).toBe(true);
    expect(at('map', { id: PLAYER, type: 'private' })).toBe(false);
    expect(at('dm', { id: PLAYER, type: 'private' })).toBe(true);
    expect(at('lobby', { id: -100555, type: 'supergroup', username: 'Other_Lobby' })).toBe(true);
    // The core's own: the author's chat alone.
    expect(at('plugins', { id: AUTHOR, type: 'private' })).toBe(true);
    expect(at('plugins', { id: PLAYER, type: 'private' })).toBe(false);
    expect(surfaceOf([command('plugins')]).authorMenu).toEqual([]);
  });

  it('throttles each at the intervals its edge sets, in ms, D160’s for one it leaves out (D252)', () => {
    const where = { chats: [String(GROUP)], privateChats: true };
    const s = surfaceOf([
      { ...command('map', where), userIntervalS: 0, chatIntervalS: 0 },
      { ...command('ping', where), userIntervalS: 0.5 },
      { ...command('pong', where), chatIntervalS: 4 },
      command('dm', where),
    ]);
    expect(s.intervals).toEqual({
      map: { perUserMs: 0, perChatMs: 0 },
      ping: { perUserMs: 500, perChatMs: PER_CHAT_MS },
      pong: { perUserMs: PER_USER_MS, perChatMs: 4_000 },
    });
  });

  it('lists one with menuIn private in private chats’ menus alone, answered everywhere (D242)', () => {
    const start: ChatCommand = {
      ...command('start', {
        chats: [String(GROUP), '@other_lobby', String(PLAYER), String(AUTHOR)],
        privateChats: true,
      }),
      menuIn: 'private',
    };
    const s = surfaceOf([start, command('map', { chats: [String(GROUP)], privateChats: true })], {
      author: AUTHOR,
    });
    expect(s.privateMenu.map((c) => c.command)).toEqual(['start', 'map']);
    expect(s.authorMenu.map((c) => c.command)).toEqual(['start', 'map']);
    // A person's chat named by its id keeps it; a group's, by id or @username, does not.
    expect(
      [...s.chatMenus].map(([chat, m]) => `${chat} ${m.map((c) => c.command).join()}`)
    ).toEqual([`${PLAYER} start`, `${GROUP} map`]);
    expect(s.served['start']?.({ id: GROUP, type: 'supergroup' })).toBe(true);
    expect(s.served['start']?.({ id: -100555, type: 'supergroup', username: 'other_lobby' })).toBe(
      true
    );
  });

  it('leaves out of a menu an entry that would cost it whole, and says which and why (D244)', () => {
    const everywhere = { chats: [String(GROUP)], privateChats: true };
    const s = surfaceOf(
      [
        { ...command('quest', everywhere), plugin: 'quest-board', help: 'h'.repeat(257) },
        { ...command('map', everywhere), menu: 'm'.repeat(300) },
        { ...command('logBook', everywhere), plugin: 'log' },
        ...Array.from({ length: MENU_MAX }, (_, i) => command(`c${i}`, everywhere)),
      ],
      { author: AUTHOR }
    );
    // The rest is set: the owner's menu in the owner's words, the players' in theirs.
    expect(s.authorMenu.map((c) => c.command).slice(0, 2)).toEqual(['map', 'c0']);
    expect(s.authorMenu).toHaveLength(MENU_MAX);
    expect(s.privateMenu.map((c) => c.command).slice(0, 2)).toEqual(['quest', 'c0']);
    expect(s.privateMenu).toHaveLength(MENU_MAX);
    expect(s.chatMenus.get(String(GROUP))).toEqual(s.privateMenu);
    // Answered all the same.
    expect(s.served['quest']?.({ id: GROUP, type: 'supergroup' })).toBe(true);
    const notOwner = (scope: string) => [
      `telegram: command menu of ${scope}: /map of p left out, its description is 300 characters, over the 256 a menu entry's may have (D244)`,
      `telegram: command menu of ${scope}: /logBook of log left out, its name logBook is not all lower-case Latin letters, digits and _, as a menu's command is (D244)`,
    ];
    expect(s.leftOut).toEqual([
      ...notOwner(String(GROUP)),
      `telegram: command menu of ${String(GROUP)}: /c99 left out, past the 100 commands a menu lists (D244)`,
      ...notOwner('private chats'),
      `telegram: command menu of private chats: /c99 left out, past the 100 commands a menu lists (D244)`,
      "telegram: command menu of author: /quest of quest-board left out, its description is 257 characters, over the 256 a menu entry's may have (D244)",
      `telegram: command menu of author: /logBook of log left out, its name logBook is not all lower-case Latin letters, digits and _, as a menu's command is (D244)`,
      'telegram: command menu of author: /c99 left out, past the 100 commands a menu lists (D244)',
    ]);
  });

  it('answers in a chat served, with its id, and ignores the others', async () => {
    const stub = stubBot();
    const asked: string[] = [];
    const switchboard = new Switchboard({
      api: stub.bot.api,
      topics: telegramTopics(AUTHOR),
      commands: { [AUTHOR_TOPIC]: [] },
    });
    stub.bot.use(switchboard);
    installPublicCommands(switchboard, stub.bot, {
      handlers: { ping: (_a, r) => (asked.push(r.chat ?? '?'), Promise.resolve()) },
      served: { ping: (chat) => chat.id === -100999 || chat.id === AUTHOR },
      authorId: AUTHOR,
      now: () => T0,
    });
    for (const chat of [GROUP, -100999, PLAYER, AUTHOR])
      await stub.bot.handleUpdate(stub.command(chat, PLAYER, '/ping'));
    await stub.bot.handleUpdate(stub.tap(GROUP, PLAYER, '/ping'));
    await stub.bot.handleUpdate(stub.tap(-100999, PLAYER, '/ping'));
    await new Promise((r) => setTimeout(r, 10));
    expect(asked).toEqual(['-100999', String(AUTHOR), '-100999']);
  });
});

describe('chatMenus', () => {
  it('sets each other chat’s menu by its id or @username, in its chat scope', async () => {
    const calls: unknown[][] = [];
    const menus = chatMenus(
      {
        setMyCommands: (...args: unknown[]) => (calls.push(args), Promise.resolve(true)),
      } as never,
      new Map([
        ['-100999', PUBLIC_MENU],
        ['@other_lobby', PUBLIC_MENU],
      ])
    );
    expect(Object.entries(menus).map(([name, m]) => [name, m.chat])).toEqual([
      ['-100999', -100999],
      ['@other_lobby', '@other_lobby'],
    ]);
    for (const m of Object.values(menus)) await m.set();
    expect(calls).toEqual([
      [PUBLIC_MENU, { scope: { type: 'chat', chat_id: -100999 } }],
      [PUBLIC_MENU, { scope: { type: 'chat', chat_id: '@other_lobby' } }],
    ]);
  });
});

describe('registerPrivateMenu', () => {
  it("sets the private chats' menu to the public commands, and reports a refusal", async () => {
    const calls: unknown[][] = [];
    const lines: string[] = [];
    await registerPrivateMenu(
      { setMyCommands: (...args: unknown[]) => (calls.push(args), Promise.resolve(true)) } as never,
      PUBLIC_MENU,
      (l) => lines.push(l)
    );
    expect(calls).toEqual([[PUBLIC_MENU, { scope: { type: 'all_private_chats' } }]]);
    await registerPrivateMenu(
      { setMyCommands: () => Promise.reject(new Error('429')) } as never,
      PUBLIC_MENU,
      (l) => lines.push(l)
    );
    expect(lines).toEqual([
      'telegram: command menu of private chats set',
      'telegram: command menu of private chats failed: Error: 429',
    ]);
  });
});

describe('Throttle', () => {
  it('lets a sender without an id through on the chat limit alone, and forgets old senders', () => {
    const t = new Throttle();
    expect(t.allow(undefined, T0)).toBe(true);
    expect(t.allow(undefined, T0 + PER_CHAT_MS - 1)).toBe(false);
    expect(t.allow('1', T0 + PER_CHAT_MS)).toBe(true);
    expect(t.allow('2', T0 + PER_CHAT_MS + PER_USER_MS)).toBe(true);
    expect(t.allow('1', T0 + 2 * PER_CHAT_MS + PER_USER_MS)).toBe(true);
  });

  it('can do without the chat limit', () => {
    const t = new Throttle(PER_USER_MS, 0);
    expect(t.allow('1', T0)).toBe(true);
    expect(t.allow('2', T0)).toBe(true);
    expect(t.allow('1', T0 + 1)).toBe(false);
  });
});

describe('a late answer (D208)', () => {
  /**
   * The surface on a fresh stub bot, as after a restart: `/ask` served in the group, `@example_lobby`
   * (seen as -100555) and every private chat; `/status` the owner's. Returns the late answers'
   * maker, and every request a handler was given.
   */
  function surface(o: { api?: boolean } = {}) {
    const stub = stubBot();
    const switchboard = new Switchboard({
      api: stub.bot.api,
      topics: telegramTopics(AUTHOR),
      commands: { [AUTHOR_TOPIC]: [] },
    });
    stub.bot.use(switchboard);
    const asked: Request[] = [];
    const s = surfaceOf(
      [
        {
          plugin: 'p',
          name: 'ask',
          help: 'ask',
          aliases: [],
          owner: false,
          hidden: false,
          run: (_a, r) => (asked.push(r), Promise.resolve()),
          where: { chats: [String(GROUP), '@example_lobby'], privateChats: true },
        },
        {
          plugin: 'core',
          name: 'status',
          help: 'status',
          aliases: [],
          owner: true,
          hidden: false,
          run: () => Promise.resolve(),
        },
      ],
      { author: AUTHOR }
    );
    const later = installPublicCommands(switchboard, stub.bot, {
      handlers: s.handlers,
      served: s.served,
      owner: s.owner,
      authorId: AUTHOR,
      now: () => T0,
      ...(o.api === false ? {} : { api: stub.bot.api }),
      names: (chat) => (chat === '-100555' ? [chat, '@example_lobby'] : [chat]),
    });
    const sent = () =>
      stub.calls.filter((c) => c.method === 'sendMessage' || c.method === 'sendPhoto');
    return { ...stub, later, asked, sent };
  }

  it('hands a command the id of the message that asked it', async () => {
    const s = surface();
    await s.bot.handleUpdate(s.command(GROUP, PLAYER, '/ask why'));
    await s.bot.handleUpdate(s.command(PLAYER, PLAYER, '/ask'));
    await new Promise((r) => setTimeout(r, 10));
    expect(s.asked).toEqual([
      {
        args: 'why',
        asker: { id: String(PLAYER) },
        chat: String(GROUP),
        message: expect.stringMatching(/^\d+$/u),
      },
      {
        args: '',
        asker: { id: String(PLAYER) },
        chat: String(PLAYER),
        message: expect.stringMatching(/^\d+$/u),
      },
    ]);
  });

  it('answers in the chat asked, in reply, after a restart: a group and a private chat', async () => {
    const s = surface();
    expect(s.later('ask', { chat: String(GROUP), message: '31' })).toBeDefined();
    await s.later('ask', { chat: String(GROUP), message: '31' })?.text('**done**', 'markdown');
    await s.later('ask', { chat: String(PLAYER), message: '8' })?.text('yours');
    expect(
      (await s.later('ask', { chat: String(PLAYER) })?.photo('file-9', 'a map'))?.photo
    ).toMatch(/^photo-/u);
    // A group the edge names by its @username, which the connector has seen.
    await s.later('ask', { chat: '-100555', message: '4' })?.text('lobby');
    expect(s.sent().map((c) => c.payload)).toEqual([
      expect.objectContaining({
        chat_id: GROUP,
        text: '<b>done</b>',
        parse_mode: 'HTML',
        reply_parameters: { message_id: 31, allow_sending_without_reply: true },
      }),
      expect.objectContaining({
        chat_id: PLAYER,
        text: 'yours',
        reply_parameters: { message_id: 8, allow_sending_without_reply: true },
      }),
      expect.objectContaining({ chat_id: PLAYER, photo: 'file-9', caption: 'a map' }),
      expect.objectContaining({ chat_id: -100555, text: 'lobby' }),
    ]);
    // Sent without a message to answer: no reply.
    expect(s.sent()[2]?.payload['reply_parameters']).toBeUndefined();
  });

  it("answers in the author's chat through the switchboard, the owner's not in reply", async () => {
    const s = surface();
    await s.later('ask', { chat: String(AUTHOR), message: '5' })?.text('here');
    await s.later('status', { chat: String(AUTHOR), message: '6' })?.text('card');
    const [ask, status] = s.sent();
    expect(ask?.payload).toMatchObject({ chat_id: AUTHOR, text: 'here' });
    expect(JSON.stringify(ask?.payload['reply_parameters'])).toMatch(/"message_id":5/u);
    expect(status?.payload).toMatchObject({ chat_id: AUTHOR, text: 'card' });
    expect(status?.payload['reply_parameters']).toBeUndefined();
  });

  it('answers nowhere its command is not served now', () => {
    const s = surface();
    // A group its edge does not name; the owner's elsewhere; no such command; not an id.
    expect(s.later('ask', { chat: '-100999' })).toBeUndefined();
    expect(s.later('status', { chat: String(PLAYER) })).toBeUndefined();
    expect(s.later('nope', { chat: String(GROUP) })).toBeUndefined();
    expect(s.later('ask', { chat: '@example_lobby' })).toBeUndefined();
    // Without the Bot API, none at all.
    expect(surface({ api: false }).later('ask', { chat: String(GROUP) })).toBeUndefined();
  });
});
