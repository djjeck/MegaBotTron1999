/**
 * Conversations in a private chat (bot-os.md D237): a node holds a person's next message there
 * through its chat-in handle, which then reaches it alone, `held: true`; it replies with buttons to
 * a message it read; and it removes the buttons of a message the core sent for it, its answers and
 * its replies resolving with their messages' ids.
 */
import { describe, expect, it } from 'vitest';
import { type Answer, type ChatCommand, type Request } from './commands.ts';
import { type ConnectorSendOptions, type Inbound } from './connector.ts';
import { DevKit, FakeConnector } from './devkit.ts';
import { type GraphInput } from './graph.ts';
import { HOLD_MAX_MS } from './holds.ts';
import { type TextFormat } from './outbox.ts';
import { definePlugin, type PluginContext } from './plugin.ts';
import { READ_REACH_MS } from './read-marks.ts';

const T0 = Date.UTC(2026, 11, 6, 12);
const ACCOUNT = 'chat:ExampleBot';
const ALICE = '1000000005';
const BOB = '1000000006';

/**
 * ExampleBot, whose sends answer with the message's id (`t<n>`), as Telegram's do, and keep the
 * format they were given.
 */
class IdBot extends FakeConnector {
  private n = 0;
  deliver(
    chat: string,
    text: string,
    options?: ConnectorSendOptions & { format?: TextFormat }
  ): Promise<{ id?: string }> {
    this.send(chat, text, options);
    const sent = this.sent.at(-1);
    if (sent !== undefined && options?.format !== undefined) sent.format = options.format;
    return Promise.resolve({ id: `t${++this.n}` });
  }
}

/**
 * ExampleBot's account and its surface, which hands out the commands it is served; `shop`, a node
 * that reads every chat of it (only `senders` if given) and answers `/buy` in private chats; and
 * `other`, a second reader of every chat, which notes what it hears.
 */
async function run(o: { senders?: string[]; dry?: boolean; sends?: boolean } = {}) {
  const bot = new IdBot({ account: ACCOUNT });
  const served: ChatCommand[] = [];
  const lines: string[] = [];
  const heard: Record<string, Inbound[]> = { shop: [], other: [] };
  const ctxs: Record<string, PluginContext> = {};
  const reader = (id: string) =>
    definePlugin({
      manifest: {
        id,
        kinds: ['agent'],
        description: 'reads the chats',
        inputs: { chat: { type: 'chat-in' } },
        outputs: { out: { type: 'chat-out', optional: true } },
        ...(id === 'shop' ? { interface: { commands: { buy: { help: 'buy an item' } } } } : {}),
      },
      create: (ctx) => {
        ctxs[id] = ctx;
        return {
          ready: () => {
            ctx.connector('chat').onMessage((m) => void heard[id]?.push(m));
          },
          ...(id === 'shop'
            ? {
                commands: {
                  buy: {
                    run: (answer: Answer, request: Request) => {
                      const buttons = [[{ label: 'Search', action: '/buy search' }]];
                      return request.args === 'pic'
                        ? answer.photo('file-1', 'A rose', undefined, { buttons })
                        : answer.text('Which item?', undefined, { buttons });
                    },
                  },
                },
              }
            : {}),
        };
      },
    });
  const graph: GraphInput = {
    version: 2,
    nodes: [
      { id: 'bot', plugin: 'bot', account: ACCOUNT },
      { id: 'shop', plugin: 'shop' },
      { id: 'other', plugin: 'other' },
    ],
    edges: [
      {
        from: 'bot.chat',
        to: 'shop.chat',
        type: 'chat-in',
        reads: '*',
        ...(o.senders === undefined ? {} : { senders: o.senders }),
      },
      { from: 'bot.chat', to: 'other.chat', type: 'chat-in', reads: '*' },
      { from: 'bot.commands', to: 'shop.commands', privateChats: true },
      ...(o.dry === true || o.sends === true
        ? [
            {
              from: 'shop.out',
              to: 'bot.chat',
              type: 'chat-out' as const,
              sends: ['#lobby', ALICE],
              ...(o.dry === true ? { dryRun: true } : {}),
            },
          ]
        : []),
    ],
  };
  const kit = new DevKit({
    start: T0,
    graph,
    print: (line) => void lines.push(line),
    plugins: [
      definePlugin({
        manifest: {
          id: 'bot',
          kinds: ['connector'],
          description: 'a bot',
          account: ACCOUNT,
          outputs: { commands: { type: 'commands' } },
        },
        create: () => ({
          connector: bot,
          surface: { serve: (commands) => void served.push(...commands) },
        }),
      }),
      reader('shop'),
      reader('other'),
    ],
  });
  await kit.start();
  bot.open();
  const shop = ctxs['shop'] as PluginContext;
  const buy = served.find((c) => c.name === 'buy') as ChatCommand;
  return { kit, bot, heard, lines, shop, chat: shop.connector('chat'), other: ctxs['other'], buy };
}

/** A message of `who` in their private chat with the bot. */
const said = (who: string, id: string, text: string, time = T0) => ({
  chat: who,
  id,
  text,
  time,
  private: true,
  senderId: who,
});

/** The node's lines about its holds, from `hold` on. */
const holdLines = (lines: string[]) =>
  lines.filter((l) => l.includes(': hold ')).map((l) => l.slice(l.indexOf('hold ')));

describe('a hold on a person’s next message (D237)', () => {
  it('takes their next message for the node alone, held, then lets the next one go to all', async () => {
    const { kit, bot, heard, lines, chat } = await run();
    chat.hold({ chat: ALICE, person: ALICE, forMs: 60_000 });
    bot.hear(said(ALICE, '42', '/buy rose'));
    expect(heard['shop']).toEqual([expect.objectContaining({ id: '42', held: true })]);
    expect(heard['other']).toEqual([]);
    bot.hear(said(ALICE, '43', 'and then'));
    expect(heard['other']?.map((m) => m.id)).toEqual(['43']);
    expect(heard['shop']?.at(-1)).not.toHaveProperty('held');
    expect(holdLines(lines)).toEqual([
      `hold taken: ${ALICE}'s next message in ${ALICE} on ${ACCOUNT}, for at most 60 s`,
      `hold delivered: ${ALICE}'s next message in ${ALICE} on ${ACCOUNT}`,
    ]);
    // A message it held counts as read: a reply to it reaches its chat (D233).
    await expect(chat.reply({ chat: ALICE, id: '42' }, 'Searching.')).resolves.toMatchObject({
      outcome: 'sent',
    });
    await kit.stop();
  });

  it('holds only that person in that private chat, never history nor the account’s own', async () => {
    const { kit, bot, heard, chat } = await run();
    chat.hold({ chat: ALICE, person: ALICE, forMs: 60_000 });
    bot.hear(said(BOB, '1', 'hi'));
    bot.hear({ ...said(ALICE, '2', 'old'), playback: true });
    bot.hear({ ...said(ALICE, '3', 'mine'), own: true });
    bot.hear({ ...said(ALICE, '4', 'not private'), private: false });
    expect(heard['other']?.map((m) => m.id)).toEqual(['1', '2', '3', '4']);
    bot.hear(said(ALICE, '5', 'rose'));
    expect(heard['other']?.map((m) => m.id)).toEqual(['1', '2', '3', '4']);
    expect(heard['shop']?.at(-1)).toMatchObject({ id: '5', held: true });
    await kit.stop();
  });

  it('ends at release, after its time, and when its node stops, each logged', async () => {
    const { kit, bot, heard, lines, chat } = await run();
    chat.hold({ chat: ALICE, person: ALICE, forMs: 60_000 }).release();
    bot.hear(said(ALICE, '1', 'free'));
    chat.hold({ chat: ALICE, person: ALICE, forMs: 1000 });
    kit.runUntil(T0 + 1000);
    bot.hear(said(ALICE, '2', 'free again'));
    const hold = chat.hold({ chat: ALICE, person: ALICE, forMs: 60_000 });
    kit.core.stopNode('shop', 'a safety stop', 'safety');
    bot.hear(said(ALICE, '3', 'still free'));
    hold.release();
    expect(heard['other']?.map((m) => m.id)).toEqual(['1', '2', '3']);
    const where = `${ALICE}'s next message in ${ALICE} on ${ACCOUNT}`;
    expect(holdLines(lines).filter((l) => !l.includes('taken'))).toEqual([
      `hold released: ${where}, by its node`,
      `hold expired: ${where}, after 1 s`,
      `hold released: ${where}, shop is stopped`,
    ]);
    await kit.stop();
  });

  it('is refused while another node’s stands, and replaced when its own node takes it again', async () => {
    const { kit, bot, heard, lines, chat, other } = await run();
    chat.hold({ chat: ALICE, person: ALICE, forMs: 1000 });
    expect(() =>
      other?.connector('chat').hold({ chat: ALICE, person: ALICE, forMs: 1000 })
    ).toThrow(`shop holds the next message of ${ALICE} in ${ALICE}`);
    // Its own again: the first is over, the time counted from the second.
    kit.runUntil(T0 + 500);
    chat.hold({ chat: ALICE, person: ALICE, forMs: 1000 });
    kit.runUntil(T0 + 1200);
    bot.hear(said(ALICE, '1', 'rose', T0 + 1200));
    expect(heard['shop']?.at(-1)).toMatchObject({ held: true });
    expect(heard['other']).toEqual([]);
    expect(holdLines(lines).filter((l) => l.includes('expired'))).toEqual([]);
    await kit.stop();
  });

  it('refuses what it cannot hold, saying why', async () => {
    const { kit, chat } = await run({ senders: [BOB] });
    const refused = (o: { chat: string; person: string; forMs: number }, why: string) =>
      expect(() => chat.hold(o)).toThrow(why);
    refused({ chat: BOB, person: BOB, forMs: 0 }, 'a hold lasts more than 0 ms and at most 60 min');
    refused({ chat: BOB, person: BOB, forMs: HOLD_MAX_MS + 1 }, 'at most 60 min');
    refused({ chat: BOB, person: 'alice', forMs: 1000 }, 'a hold names a person by their id');
    refused({ chat: '#lobby', person: BOB, forMs: 1000 }, '#lobby is not a private chat');
    refused(
      { chat: ALICE, person: ALICE, forMs: 1000 },
      `the chat-in edge bot.chat → shop.chat does not hear ${ALICE}`
    );
    expect(chat.hold({ chat: BOB, person: BOB, forMs: HOLD_MAX_MS })).toHaveProperty('release');
    await kit.stop();
  });

  it('refuses a chat its edge does not read, and a connector that holds nothing', async () => {
    // An account whose network has no ids (IRC): it holds nothing.
    const plain = new FakeConnector({ account: 'irc:alice' });
    Object.defineProperty(plain, 'hold', { value: undefined });
    let ctx: PluginContext | undefined;
    const kit = new DevKit({
      start: T0,
      graph: {
        version: 2,
        nodes: [
          { id: 'bot', plugin: 'bot', account: ACCOUNT },
          { id: 'irc', plugin: 'irc', account: 'irc:alice' },
          { id: 'shop', plugin: 'shop' },
        ],
        edges: [
          { from: 'bot.chat', to: 'shop.chat', type: 'chat-in', reads: [BOB] },
          { from: 'irc.chat', to: 'shop.lines', type: 'chat-in', reads: '*' },
        ],
      },
      plugins: [
        definePlugin({
          manifest: { id: 'bot', kinds: ['connector'], description: 'a bot', account: ACCOUNT },
          create: () => ({ connector: new FakeConnector({ account: ACCOUNT }) }),
        }),
        definePlugin({
          manifest: { id: 'irc', kinds: ['connector'], description: 'irc', account: 'irc:alice' },
          create: () => ({ connector: plain }),
        }),
        definePlugin({
          manifest: {
            id: 'shop',
            kinds: ['agent'],
            description: 'reads',
            inputs: { chat: { type: 'chat-in' }, lines: { type: 'chat-in' } },
          },
          create: (c) => {
            ctx = c;
            return {};
          },
        }),
      ],
    });
    await kit.start();
    expect(() => ctx?.connector('chat').hold({ chat: ALICE, person: ALICE, forMs: 1000 })).toThrow(
      `the chat-in edge bot.chat → shop.chat does not read ${ALICE}`
    );
    expect(() => ctx?.connector('lines').hold({ chat: ALICE, person: ALICE, forMs: 1000 })).toThrow(
      'irc:alice holds no messages'
    );
    await kit.stop();
  });

  it('keeps a held message from the others when a handler of its node fails on it', async () => {
    const { kit, bot, heard, lines, chat } = await run();
    chat.hold({ chat: ALICE, person: ALICE, forMs: 60_000 });
    chat.onMessage(() => {
      throw new Error('broken');
    });
    bot.hear(said(ALICE, '1', 'rose'));
    expect(heard['other']).toEqual([]);
    expect(lines.some((l) => l.includes('a handler failed on a held message: broken'))).toBe(true);
    await kit.stop();
  });
});

describe('a reply with buttons (D237)', () => {
  it('carries its buttons and format to the chat of a message read, and its id', async () => {
    const { kit, bot, chat } = await run();
    bot.hear(said(ALICE, '42', 'rose'));
    const buttons = [[{ label: 'Rose', action: '/buy pick rose' }]];
    const r = await chat.reply({ chat: ALICE, id: '42' }, '**Found**', {
      format: 'markdown',
      buttons,
    });
    expect(r).toMatchObject({ outcome: 'sent', id: 't1' });
    expect(bot.sent).toEqual([
      {
        chat: ALICE,
        text: '**Found**',
        buttons,
        tappable: true,
        replyTo: '42',
        format: 'markdown',
      },
    ]);
    await kit.stop();
  });

  it('goes as the HTML it was written in, with buttons or without (#118)', async () => {
    const { kit, bot, chat, shop } = await run({ sends: true });
    bot.hear(said(ALICE, '42', 'rose'));
    const buttons = [[{ label: 'Rose', action: '/buy pick rose' }]];
    const html = '<b>Found</b> &lt;rose&gt;';
    await chat.reply({ chat: ALICE, id: '42' }, html, { format: 'html', buttons });
    await chat.reply({ chat: ALICE, id: '42' }, html, { format: 'html' });
    // A queued send still goes without its format (D164), as before.
    await shop.outbox('out').enqueue(ALICE, html, { format: 'html' });
    expect(bot.sent).toEqual([
      { chat: ALICE, text: html, buttons, tappable: true, replyTo: '42', format: 'html' },
      { chat: ALICE, text: html, replyTo: '42', format: 'html' },
      { chat: ALICE, text: 'Found <rose>' },
    ]);
    await kit.stop();
  });

  it('is refused through a connector that cannot carry a reply’s buttons', async () => {
    const { kit, bot, chat } = await run();
    Object.defineProperty(bot, 'replyButtons', { value: false });
    bot.hear(said(ALICE, '42', 'rose'));
    await expect(
      chat.reply({ chat: ALICE, id: '42' }, 'Found', { buttons: [[{ label: 'x', action: '/x' }]] })
    ).resolves.toMatchObject({
      outcome: 'refused',
      reason: `${ACCOUNT} cannot put buttons on a reply`,
    });
    // Without buttons, as before.
    await expect(chat.reply({ chat: ALICE, id: '42' }, 'Found')).resolves.toMatchObject({
      outcome: 'sent',
    });
    await kit.stop();
  });
});

describe('a message’s buttons removed (D237)', () => {
  it('removes those of a reply, an answer and a send of the node, by their ids', async () => {
    const { kit, bot, chat, buy, shop } = await run({ sends: true });
    bot.hear(said(ALICE, '42', 'rose'));
    const reply = await chat.reply({ chat: ALICE, id: '42' }, 'Found');
    // An answer resolves with its message's id, which the surface gives.
    const id = await buy.run(
      { text: () => Promise.resolve('a7'), photo: () => Promise.resolve({}) },
      { args: '', chat: ALICE }
    );
    expect(id).toBe('a7');
    // A photo answer resolves with its message's id and its picture's.
    const photo = await buy.run(
      {
        text: () => Promise.resolve(undefined),
        photo: () => Promise.resolve({ message: 'a8', photo: 'f8' }),
      },
      { args: 'pic', chat: ALICE }
    );
    expect(photo).toEqual({ message: 'a8', photo: 'f8' });
    // A send through its outbox carries its message's id too.
    const sent = await shop.outbox('out').enqueue(ALICE, 'An offer');
    expect(sent).toMatchObject({ outcome: 'sent', id: 't2' });
    for (const message of [reply.id ?? '', 'a7', 'a8', 't2'])
      await expect(chat.clearButtons({ chat: ALICE, message })).resolves.toMatchObject({
        outcome: 'sent',
        text: `[buttons cleared on ${message}]`,
      });
    expect(bot.sent.filter((s) => s.clearedOn !== undefined)).toEqual([
      { chat: ALICE, text: '', clearedOn: 't1' },
      { chat: ALICE, text: '', clearedOn: 'a7' },
      { chat: ALICE, text: '', clearedOn: 'a8' },
      { chat: ALICE, text: '', clearedOn: 't2' },
    ]);
    await kit.stop();
  });

  it('refuses a message the core did not send for it, or sent over a day ago', async () => {
    const { kit, bot, chat, buy } = await run();
    await buy.run(
      { text: () => Promise.resolve('a7'), photo: () => Promise.resolve({}) },
      { args: '', chat: ALICE }
    );
    const refused = (chatId: string, message: string) =>
      expect(chat.clearButtons({ chat: chatId, message })).resolves.toMatchObject({
        outcome: 'refused',
        reason: `shop did not send message ${message} to ${chatId} in the last 24 h`,
      });
    await refused(ALICE, '9');
    await refused(BOB, 'a7');
    await expect(chat.clearButtons({ chat: ALICE, message: '' })).resolves.toMatchObject({
      outcome: 'refused',
      reason: 'clearing buttons names the message they are on',
    });
    kit.runUntil(T0 + READ_REACH_MS + 1);
    await refused(ALICE, 'a7');
    expect(bot.sent).toEqual([]);
    await kit.stop();
  });

  it('goes as a dry run when every chat-out edge of the node to the account is one', async () => {
    const { kit, bot, chat, buy } = await run({ dry: true });
    await buy.run(
      { text: () => Promise.resolve('a7'), photo: () => Promise.resolve({}) },
      { args: '', chat: ALICE }
    );
    await expect(chat.clearButtons({ chat: ALICE, message: 'a7' })).resolves.toMatchObject({
      outcome: 'dry-run',
    });
    expect(bot.sent).toEqual([]);
    await kit.stop();
  });

  it('is refused on a connector that cannot remove buttons', async () => {
    const { kit, bot, chat, buy } = await run();
    Object.defineProperty(bot, 'clearButtons', { value: undefined });
    await buy.run(
      { text: () => Promise.resolve('a7'), photo: () => Promise.resolve({}) },
      { args: '', chat: ALICE }
    );
    await expect(chat.clearButtons({ chat: ALICE, message: 'a7' })).resolves.toMatchObject({
      outcome: 'refused',
      reason: `${ACCOUNT} cannot clear a message's buttons: its messages carry none`,
    });
    await kit.stop();
  });
});
