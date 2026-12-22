/**
 * Conversations in a private chat (bot-os.md D237): a node holds a person's next message there
 * through its chat-in handle, which then reaches it alone, `held: true`; it replies with buttons to
 * a message it read; and it removes the buttons of a message the core sent for it, its answers and
 * its replies resolving with their messages' ids, or edits its text or caption (D239), or a
 * photo's picture (D240), or deletes it from a private chat (D254).
 */
import { describe, expect, it } from 'vitest';
import { type Answer, type ChatCommand, type Request } from './commands.ts';
import {
  type ConnectorEdit,
  type ConnectorEdited,
  type ConnectorSendOptions,
  type Inbound,
} from './connector.ts';
import { DevKit, FakeConnector, fakeMedia } from './devkit.ts';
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
async function run(o: { senders?: string[]; dry?: boolean; sends?: boolean; owner?: string } = {}) {
  const bot = new IdBot({ account: ACCOUNT, ...(o.owner === undefined ? {} : { owner: o.owner }) });
  const served: ChatCommand[] = [];
  const lines: string[] = [];
  const records: CoreRecord[] = [];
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
    record: (r) => void records.push(r as CoreRecord),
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
  return {
    kit,
    bot,
    heard,
    lines,
    records,
    shop,
    chat: shop.connector('chat'),
    other: ctxs['other'],
    buy,
  };
}

/** A record of the core's, as the kit hands it on. */
type CoreRecord = { type: string } & Record<string, unknown>;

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

describe('a message deleted from a private chat (D254)', () => {
  /** An answer the surface sends as message `message`. */
  const answered = (message: string): Answer => ({
    text: () => Promise.resolve(message),
    photo: () => Promise.resolve({ message }),
  });
  /** The messages the connector deleted. */
  const deleted = (bot: FakeConnector) => bot.sent.filter((s) => s.deletedOn !== undefined);

  it('deletes a reply, an answer and a send of the node by their ids, logged without their text', async () => {
    const { kit, bot, chat, buy, shop, records } = await run({ sends: true });
    bot.hear(said(ALICE, '42', 'rose'));
    await chat.reply({ chat: ALICE, id: '42' }, 'A side prompt');
    await buy.run(answered('a7'), { args: '', chat: ALICE });
    await shop.outbox('out').enqueue(ALICE, 'An offer');
    for (const message of ['t1', 'a7', 't2'])
      await expect(chat.deleteMessage({ chat: ALICE, message })).resolves.toEqual({
        outcome: 'sent',
        text: `[message ${message} deleted]`,
      });
    expect(deleted(bot)).toEqual([
      { chat: ALICE, text: '', deletedOn: 't1' },
      { chat: ALICE, text: '', deletedOn: 'a7' },
      { chat: ALICE, text: '', deletedOn: 't2' },
    ]);
    // Logged by its label and the message, never the text it showed.
    const logged = records.filter(
      (r) => r.type === 'core.send' && String(r['text']).endsWith(' deleted]')
    );
    expect(logged).toHaveLength(3);
    expect(logged[0]).toMatchObject({
      plugin: 'shop',
      chat: ALICE,
      text: '[message t1 deleted]',
      message: 't1',
      outcome: 'sent',
      mode: 'live',
    });
    expect(JSON.stringify(logged)).not.toContain('A side prompt');
    await kit.stop();
  });

  it('refuses one outside a private chat, one the node did not send, and one sent over a day ago', async () => {
    const { kit, bot, chat, buy, shop } = await run({ sends: true });
    await buy.run(answered('a7'), { args: '', chat: ALICE });
    await buy.run(answered('g1'), { args: '', chat: '#lobby' });
    await shop.outbox('out').enqueue('#lobby', 'An offer');
    const refused = (chatId: string, message: string, reason: string) =>
      expect(chat.deleteMessage({ chat: chatId, message })).resolves.toEqual({
        outcome: 'refused',
        text: `[message ${message} deleted]`,
        reason,
      });
    // The node sent them, but in a group.
    await refused('#lobby', 'g1', '#lobby is not a private chat');
    await refused('#lobby', 't1', '#lobby is not a private chat');
    // A person's message, another chat's, none named.
    bot.hear(said(ALICE, '42', 'rose'));
    const notSent = (chatId: string, message: string) =>
      `shop did not send message ${message} to ${chatId} in the last 24 h`;
    await refused(ALICE, '42', notSent(ALICE, '42'));
    await refused(BOB, 'a7', notSent(BOB, 'a7'));
    await refused(ALICE, '', 'a deletion names the message it deletes');
    // An outbox's send of a deletion has no such reach.
    await expect(
      shop.outbox('out').enqueue(ALICE, { delete: 'message', message: 'a7' })
    ).resolves.toMatchObject({ outcome: 'refused', reason: notSent(ALICE, 'a7') });
    kit.runUntil(T0 + READ_REACH_MS + 1);
    await refused(ALICE, 'a7', notSent(ALICE, 'a7'));
    expect(deleted(bot)).toEqual([]);
    await kit.stop();
  });

  it('goes as a dry run when every chat-out edge of the node to the account is one', async () => {
    const { kit, bot, chat, buy, records } = await run({ dry: true });
    await buy.run(answered('a7'), { args: '', chat: ALICE });
    await expect(chat.deleteMessage({ chat: ALICE, message: 'a7' })).resolves.toMatchObject({
      outcome: 'dry-run',
    });
    expect(deleted(bot)).toEqual([]);
    expect(records.filter((r) => r.type === 'core.send').at(-1)).toMatchObject({
      text: '[message a7 deleted]',
      message: 'a7',
      outcome: 'dry-run',
      mode: 'dry-run',
    });
    await kit.stop();
  });

  it('is refused on a connector that cannot delete, and fails as the network refuses', async () => {
    const { kit, bot, chat, buy } = await run();
    await buy.run(answered('a7'), { args: '', chat: ALICE });
    const deleteMessage = bot.deleteMessage.bind(bot);
    Object.defineProperty(bot, 'deleteMessage', { value: undefined, configurable: true });
    await expect(chat.deleteMessage({ chat: ALICE, message: 'a7' })).resolves.toMatchObject({
      outcome: 'refused',
      reason: `${ACCOUNT} cannot delete a message`,
    });
    // One that cannot tell a private chat deletes in none.
    Object.defineProperty(bot, 'deleteMessage', { value: deleteMessage, configurable: true });
    Object.defineProperty(bot, 'isPrivate', { value: undefined, configurable: true });
    await expect(chat.deleteMessage({ chat: ALICE, message: 'a7' })).resolves.toMatchObject({
      outcome: 'refused',
      reason: `${ALICE} is not a private chat`,
    });
    Object.defineProperty(bot, 'isPrivate', { value: () => true, configurable: true });
    Object.defineProperty(bot, 'deleteMessage', {
      value: () => Promise.reject(new Error('Forbidden: bot was blocked by the user')),
      configurable: true,
    });
    await expect(chat.deleteMessage({ chat: ALICE, message: 'a7' })).resolves.toMatchObject({
      outcome: 'failed',
      reason: 'Forbidden: bot was blocked by the user',
    });
    await kit.stop();
  });
});

describe('a message’s text or caption edited (D239)', () => {
  const pick = [[{ label: 'Rose', action: '/buy pick rose' }]];
  const search = [[{ label: 'Search', action: '/buy search' }]];
  const undo = [[{ label: 'Undo', action: '/buy undo' }]];
  /** An answer the surface sends as message `message`, a text; or a photo, with its picture. */
  const answered = (message: string, picture?: string): Answer => ({
    text: () => Promise.resolve(message),
    photo: () => Promise.resolve(picture === undefined ? { message } : { message, photo: picture }),
  });
  /** The edits the connector was given, by message. */
  const edits = (bot: FakeConnector) =>
    bot.sent
      .filter((s) => s.editedOn !== undefined)
      .map((s): [string | undefined, ConnectorEdit | undefined] => [s.editedOn, s.edit]);

  it('replaces a reply’s, an answer’s and a send’s text, and a photo’s caption, its buttons kept', async () => {
    const { kit, bot, chat, buy, shop, records } = await run({ sends: true });
    bot.hear(said(ALICE, '42', 'rose'));
    await chat.reply({ chat: ALICE, id: '42' }, 'Found', { buttons: pick });
    await buy.run(answered('a7'), { args: '', chat: ALICE });
    await buy.run(answered('a8', 'f8'), { args: 'pic', chat: ALICE });
    await shop.outbox('out').enqueue(ALICE, 'An offer');
    const edit = (message: string, text: string, more: object = {}) =>
      chat.editMessage({ chat: ALICE, message, text, ...more });
    await expect(edit('t1', 'Working…')).resolves.toMatchObject({
      outcome: 'sent',
      text: '[message t1 edited]',
    });
    await edit('a7', '**Done**', { format: 'markdown' });
    await edit('a8', 'A rose, framed');
    await edit('t2', 'Offer taken', { buttons: undo });
    expect(edits(bot)).toEqual([
      ['t1', { text: 'Working…', buttons: pick }],
      ['a7', { text: '**Done**', format: 'markdown', buttons: search }],
      ['a8', { text: 'A rose, framed', photo: true, picture: 'f8', buttons: search }],
      ['t2', { text: 'Offer taken', buttons: undo }],
    ]);
    // Logged by its label and the message, never its new text.
    const logged = records.filter((r) => r.type === 'core.send' && r['message'] !== undefined);
    expect(logged).toHaveLength(4);
    expect(logged[0]).toMatchObject({
      plugin: 'shop',
      chat: ALICE,
      text: '[message t1 edited]',
      message: 't1',
      outcome: 'sent',
      mode: 'live',
    });
    await kit.stop();
  });

  it('keeps the buttons last put on it: an edit’s, or none once removed', async () => {
    const { kit, bot, chat } = await run();
    bot.hear(said(ALICE, '42', 'rose'));
    await chat.reply({ chat: ALICE, id: '42' }, 'Found', { buttons: pick });
    const edit = (text: string, buttons?: typeof pick) =>
      chat.editMessage({ chat: ALICE, message: 't1', text, buttons });
    // Queued at once, each keeps the buttons of the one before it as it goes.
    const queued = [edit('Step 1', undo), edit('Step 2')];
    await Promise.all(queued);
    await chat.clearButtons({ chat: ALICE, message: 't1' });
    await edit('Step 3');
    await edit('Step 4', pick);
    await edit('Step 5', []);
    await edit('Step 6');
    expect(edits(bot).map(([, e]) => e?.buttons)).toEqual([undo, undo, [], pick, [], []]);
    await kit.stop();
  });

  it('keeps a photo a photo when a tap’s text redraws its caption, its picture known or not', async () => {
    const { kit, bot, chat, buy } = await run();
    await buy.run(answered('a8', 'f8'), { args: 'pic', chat: ALICE });
    // A tap's text on it redraws its caption: the answer resolves with the message tapped.
    await buy.run(answered('a8'), { args: '', chat: ALICE });
    // A tap's photo redraws it through a surface that gives no picture's id.
    await buy.run(answered('a9'), { args: 'pic', chat: ALICE });
    for (const message of ['a8', 'a9'])
      await chat.editMessage({ chat: ALICE, message, text: 'Framed' });
    expect(edits(bot)).toEqual([
      ['a8', { text: 'Framed', photo: true, picture: 'f8', buttons: search }],
      ['a9', { text: 'Framed', photo: true, buttons: search }],
    ]);
    await kit.stop();
  });

  it('knows the buttons a send carried: to the owner’s chat, not elsewhere; a photo’s, none', async () => {
    const { kit, bot, chat, shop } = await run({ sends: true, owner: ALICE });
    const out = shop.outbox('out');
    await out.enqueue(ALICE, 'Pick one', { buttons: pick });
    await out.enqueue('#lobby', 'Pick one', { buttons: pick });
    await out.deliver(ALICE, 'Or this', { buttons: undo });
    const photo = await out.enqueue(ALICE, { photo: 'file-9', caption: 'A rose' });
    expect(photo).toMatchObject({ outcome: 'sent', id: 'm1', photo: 'file-9' });
    for (const [where, message] of [
      [ALICE, 't1'],
      ['#lobby', 't2'],
      [ALICE, 't3'],
      [ALICE, 'm1'],
    ] as const)
      await chat.editMessage({ chat: where, message, text: 'Taken' });
    expect(edits(bot)).toEqual([
      ['t1', { text: 'Taken', buttons: pick }],
      ['t2', { text: 'Taken', buttons: [] }],
      ['t3', { text: 'Taken', buttons: undo }],
      ['m1', { text: 'Taken', photo: true, picture: 'file-9', buttons: [] }],
    ]);
    await kit.stop();
  });

  it('refuses a message the core did not send for it, a long caption and an empty text', async () => {
    const { kit, bot, chat, buy, shop } = await run({ sends: true });
    await buy.run(answered('a7'), { args: '', chat: ALICE });
    await buy.run(answered('a8', 'f8'), { args: 'pic', chat: ALICE });
    const refused = (o: { chat?: string; message: string; text: unknown }, reason: string) =>
      expect(
        chat.editMessage({
          chat: o.chat ?? ALICE,
          message: o.message,
          text: o.text as string,
          format: 'html',
        })
      ).resolves.toMatchObject({ outcome: 'refused', reason });
    const notSent = (chatId: string, message: string) =>
      `shop did not send message ${message} to ${chatId} in the last 24 h`;
    await refused({ message: '9', text: 'x' }, notSent(ALICE, '9'));
    await refused({ chat: BOB, message: 'a7', text: 'x' }, notSent(BOB, 'a7'));
    await refused({ message: ' ', text: 'x' }, 'an edit names the message it edits');
    await refused({ message: 'a7', text: undefined }, 'an edit gives the new text');
    await refused(
      { message: 'a7', text: '<b> </b>' },
      'a text message cannot be edited to show nothing'
    );
    await refused(
      { message: 'a8', text: `<b>${'x'.repeat(1025)}</b>` },
      'a caption of 1025 characters, over the 1024 a photo may carry'
    );
    // Its outbox's own queue gives it no such reach.
    await expect(
      shop.outbox('out').enqueue(ALICE, { edit: 'text', message: 'a7', text: 'x' })
    ).resolves.toMatchObject({ outcome: 'refused', reason: notSent(ALICE, 'a7') });
    expect(edits(bot)).toEqual([]);
    // A caption may go empty: it is removed.
    await expect(chat.editMessage({ chat: ALICE, message: 'a8', text: '' })).resolves.toMatchObject(
      { outcome: 'sent' }
    );
    kit.runUntil(T0 + READ_REACH_MS + 1);
    await refused({ message: 'a7', text: 'x' }, notSent(ALICE, 'a7'));
    await kit.stop();
  });

  it('goes as a dry run when every chat-out edge of the node to the account is one', async () => {
    const { kit, bot, chat, buy } = await run({ dry: true });
    await buy.run(answered('a7'), { args: '', chat: ALICE });
    await expect(
      chat.editMessage({ chat: ALICE, message: 'a7', text: 'Done' })
    ).resolves.toMatchObject({ outcome: 'dry-run', text: '[message a7 edited]' });
    expect(edits(bot)).toEqual([]);
    await kit.stop();
  });

  it('is refused on a connector that cannot edit, and fails as the network refuses', async () => {
    const { kit, bot, chat, buy } = await run();
    await buy.run(answered('a7'), { args: '', chat: ALICE });
    Object.defineProperty(bot, 'editMessage', { value: undefined, configurable: true });
    await expect(
      chat.editMessage({ chat: ALICE, message: 'a7', text: 'Done' })
    ).resolves.toMatchObject({ outcome: 'refused', reason: `${ACCOUNT} cannot edit a message` });
    Object.defineProperty(bot, 'editMessage', {
      value: () => Promise.reject(new Error('Bad Request: message can’t be edited')),
    });
    await expect(
      chat.editMessage({ chat: ALICE, message: 'a7', text: 'Done' })
    ).resolves.toMatchObject({ outcome: 'failed', reason: 'Bad Request: message can’t be edited' });
    await kit.stop();
  });
});

describe('a photo message’s picture replaced (D240)', () => {
  const undo = [[{ label: 'Undo', action: '/buy undo' }]];
  const search = [[{ label: 'Search', action: '/buy search' }]];
  /** An answer the surface sends as message `message`, a text; or a photo, with its picture. */
  const answered = (message: string, picture?: string): Answer => ({
    text: () => Promise.resolve(message),
    photo: () => Promise.resolve(picture === undefined ? { message } : { message, photo: picture }),
  });
  /** The edits the connector was given, by message. */
  const edits = (bot: FakeConnector) =>
    bot.sent
      .filter((s) => s.editedOn !== undefined)
      .map((s): [string | undefined, ConnectorEdit | undefined] => [s.editedOn, s.edit]);

  it('replaces the picture and caption at once, its buttons kept, and keeps the new picture’s id', async () => {
    const { kit, bot, chat, buy, shop, records } = await run({ sends: true });
    await buy.run(answered('a8', 'f8'), { args: 'pic', chat: ALICE });
    const picture = fakeMedia('image/jpeg');
    await expect(
      chat.editMessage({ chat: ALICE, message: 'a8', text: 'Done', photo: picture })
    ).resolves.toMatchObject({ outcome: 'sent', text: '[message a8 edited]', photo: 'photo-1' });
    // The next edit of its caption keeps the new picture, by the id the network gave.
    await chat.editMessage({ chat: ALICE, message: 'a8', text: 'Done, framed', buttons: undo });
    // A photo the outbox sent, by the id of a picture sent before: that id is its new one.
    const sent = await shop.outbox('out').enqueue(ALICE, { photo: 'file-9', caption: 'Queued' });
    expect(sent).toMatchObject({ outcome: 'sent', id: 'm2' });
    await expect(
      chat.editMessage({
        chat: ALICE,
        message: 'm2',
        text: '**Ready**',
        format: 'markdown',
        photo: 'file-7',
      })
    ).resolves.toMatchObject({ outcome: 'sent', photo: 'file-7' });
    await chat.editMessage({ chat: ALICE, message: 'm2', text: 'Ready' });
    expect(edits(bot)).toEqual([
      ['a8', { text: 'Done', photo: true, picture: 'f8', newPhoto: picture, buttons: search }],
      ['a8', { text: 'Done, framed', photo: true, picture: 'photo-1', buttons: undo }],
      [
        'm2',
        {
          text: '**Ready**',
          format: 'markdown',
          photo: true,
          picture: 'file-9',
          newPhoto: 'file-7',
          buttons: [],
        },
      ],
      ['m2', { text: 'Ready', photo: true, picture: 'file-7', buttons: [] }],
    ]);
    // Logged by its label, never its picture's bytes nor its caption.
    const logged = records.filter((r) => r.type === 'core.send' && r['message'] === 'a8');
    expect(logged[0]).toMatchObject({ text: '[message a8 edited]', outcome: 'sent' });
    expect(JSON.stringify(logged)).not.toContain('Done');
    await kit.stop();
  });

  it('knows no picture while the new one is on its way: an edit right behind keeps none', async () => {
    const { kit, bot, chat, buy } = await run();
    await buy.run(answered('a8', 'f8'), { args: 'pic', chat: ALICE });
    let answer: (photo: string) => void = () => {};
    const edit = bot.editMessage.bind(bot);
    bot.editMessage = (c, m, e) =>
      e.newPhoto === undefined
        ? edit(c, m, e)
        : edit(c, m, e).then(
            () => new Promise<ConnectorEdited>((r) => (answer = (photo) => r({ photo })))
          );
    const swapped = chat.editMessage({
      chat: ALICE,
      message: 'a8',
      text: 'New',
      photo: fakeMedia(),
    });
    const behind = chat.editMessage({ chat: ALICE, message: 'a8', text: 'Newer' });
    await behind;
    answer('f9');
    await expect(swapped).resolves.toMatchObject({ outcome: 'sent', photo: 'f9' });
    await chat.editMessage({ chat: ALICE, message: 'a8', text: 'Newest' });
    expect(edits(bot).map(([, e]) => e?.picture)).toEqual(['f8', undefined, 'f9']);
    await kit.stop();
  });

  it('refuses a text message, a photo or caption a photo may not be, and a connector that cannot', async () => {
    const { kit, bot, chat, buy } = await run();
    await buy.run(answered('a7'), { args: '', chat: ALICE });
    await buy.run(answered('a8', 'f8'), { args: 'pic', chat: ALICE });
    const refused = (message: string, more: object, reason: string) =>
      expect(
        chat.editMessage({ chat: ALICE, message, text: 'x', photo: fakeMedia(), ...more })
      ).resolves.toMatchObject({ outcome: 'refused', reason });
    await refused(
      'a7',
      {},
      'a text message cannot be edited into a photo: send the photo as a new message'
    );
    await refused(
      'a8',
      { photo: fakeMedia('application/pdf') },
      expect.stringMatching(/^the photo: /u)
    );
    await refused(
      'a8',
      { text: 'x'.repeat(1025) },
      'a caption of 1025 characters, over the 1024 a photo may carry'
    );
    await refused('9', {}, `shop did not send message 9 to ${ALICE} in the last 24 h`);
    expect(edits(bot)).toEqual([]);
    Object.defineProperty(bot, 'replacesPhotos', { value: false });
    await refused('a8', {}, `${ACCOUNT} cannot replace a message's picture`);
    // Its caption alone still goes.
    await expect(
      chat.editMessage({ chat: ALICE, message: 'a8', text: 'x' })
    ).resolves.toMatchObject({ outcome: 'sent' });
    await kit.stop();
  });

  it('goes as a dry run when every chat-out edge of the node to the account is one', async () => {
    const { kit, bot, chat, buy } = await run({ dry: true });
    await buy.run(answered('a8', 'f8'), { args: 'pic', chat: ALICE });
    await expect(
      chat.editMessage({ chat: ALICE, message: 'a8', text: 'Done', photo: 'file-7' })
    ).resolves.toMatchObject({ outcome: 'dry-run', text: '[message a8 edited]' });
    expect(edits(bot)).toEqual([]);
    await kit.stop();
  });
});
