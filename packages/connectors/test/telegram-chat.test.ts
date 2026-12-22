/**
 * The Telegram chat simulator (bot-os.md D241): a made-up shop module run through the real core,
 * `telegram-bot` connector and outbox, its whole flows driven as a person would, against a model of
 * Telegram that applies and refuses what Telegram does.
 */
import {
  definePlugin,
  fakeMedia,
  type Inbound,
  type QueuedResult,
  type ReplyAddress,
} from '@megabottron1999/core';
import { GrammyError } from 'grammy';
import { describe, expect, it } from 'vitest';
import { parseTelegramHtml, type SimRecord, TelegramChat } from './telegram-chat.ts';

const HOUR = 3_600_000;

/** The picker's buttons. */
const PICK = [
  [
    { label: 'Rose', action: '/shop pick rose' },
    { label: 'Tulip', action: '/shop pick tulip' },
  ],
  [{ label: 'Search', action: '/shop search' }],
];

/** What the shop's timers, edits and deletions resolved with, for the tests to read. */
interface Seen {
  edits: QueuedResult[];
  deletions: QueuedResult[];
  heard: Inbound[];
}

/**
 * A made-up shop, as a module's conversation would run in its bot's private chat: `/shop` answers
 * a picker; a pick sends the item's picture as a new message, with Buy and Cancel; Buy redraws its
 * caption, Cancel deletes it; Search holds the person's next message and replies with the matches,
 * the buttons of the reply before removed; `later` answers late (D208), from a durable timer;
 * `render` shows a picture "working" and replaces it when done (D240); `count` reads its store;
 * a `/look` it reads, a command it does not own, it answers with a picture in reply (D251);
 * `wrap` opens a side prompt, which Buy, tapped on another message, deletes (D254), and `tidy`
 * deletes the message it names, with no tap.
 */
function shopOf(seen: Seen) {
  return definePlugin({
    manifest: {
      id: 'shop',
      kinds: ['agent'],
      description: 'a made-up shop',
      inputs: { chat: { type: 'chat-in' } },
      interface: { commands: { shop: { help: 'open the shop', menu: 'open the shop' } } },
    },
    create: (ctx) => {
      const chat = ctx.connector('chat');
      let results: string | undefined;
      // The side prompt open in each chat (D254).
      const prompts = new Map<string, string>();
      const deleted = async (where: string, message: string): Promise<void> =>
        void seen.deletions.push(await chat.deleteMessage({ chat: where, message }));
      return {
        ready: () => {
          chat.onMessage(async (m) => {
            seen.heard.push(m);
            if (m.forward !== undefined) {
              const who = m.forward.senderUsername ?? m.forward.senderName ?? 'someone';
              await chat.reply(m, `Forwarded from ${who}`);
              return;
            }
            // A command of a game it does not own, read as text: a picture in reply (D251).
            if (m.text === '/look') {
              await chat.reply(
                m,
                { photo: fakeMedia('image/jpeg'), caption: '<b>The square</b>' },
                { format: 'html', buttons: [[{ label: 'Rose', action: '/shop pick rose' }]] }
              );
              return;
            }
            if (m.held !== true) return;
            const found = ['rose', 'tulip'].filter((x) => x.includes(m.text.toLowerCase()));
            const sent = await chat.reply(m, found.length === 0 ? 'Nothing found' : 'Found:', {
              buttons: found.map((x) => [{ label: x, action: `/shop pick ${x}` }]),
            });
            if (results !== undefined) await chat.clearButtons({ chat: m.chat, message: results });
            results = sent.id;
          });
        },
        onTimer: (name, payload) => {
          if (name.startsWith('late'))
            void ctx.answer((payload as { reply: ReplyAddress }).reply).text('Your order is ready');
          if (name === 'render') {
            const p = payload as { chat: string; message: string };
            void chat
              .editMessage({
                chat: p.chat,
                message: p.message,
                text: '<b>Done</b>',
                format: 'html',
                photo: fakeMedia('image/jpeg'),
                buttons: [],
              })
              .then((r) => void seen.edits.push(r));
          }
        },
        commands: {
          shop: {
            run: async (a, r) => {
              const [verb = '', arg = ''] = r.args.split(' ');
              switch (verb) {
                case '':
                  return a.text('Pick an item', undefined, { buttons: PICK });
                case 'pick':
                  return a.photo(fakeMedia(), `A ${arg}`, undefined, {
                    keep: true,
                    buttons: [
                      [{ label: 'Buy', action: `/shop buy ${arg}` }],
                      [{ label: 'Cancel', action: '/shop cancel' }],
                    ],
                  });
                case 'buy': {
                  // The side prompt is no longer active: deleted (D254).
                  const prompt = prompts.get(r.chat ?? '');
                  prompts.delete(r.chat ?? '');
                  if (prompt !== undefined) await deleted(r.chat ?? '', prompt);
                  ctx.store.write('bought', (ctx.store.read<number>('bought') ?? 0) + 1);
                  return a.text(`Bought a <b>${arg}</b>`, 'html');
                }
                case 'wrap': {
                  const id = await a.text('Gift wrap it?', undefined, {
                    buttons: [[{ label: 'Wrap', action: '/shop buy wrapped' }]],
                  });
                  if (id !== undefined) prompts.set(r.chat ?? '', id);
                  return id;
                }
                case 'tidy':
                  await deleted(r.chat ?? '', arg);
                  return undefined;
                case 'count':
                  return a.text(`Bought ${ctx.store.read<number>('bought') ?? 0}`);
                case 'cancel':
                  return a.text('', undefined, { remove: true });
                case 'search':
                  chat.hold({ chat: r.chat ?? '', person: r.asker?.id ?? '', forMs: HOUR / 6 });
                  return a.text('Type part of its name');
                case 'later':
                  ctx.scheduler.after(`late-${r.message ?? ''}`, HOUR / 6, {
                    payload: { reply: r.reply },
                  });
                  return a.text('Working on it');
                case 'render': {
                  const sent = await a.photo(fakeMedia(), 'Working…', undefined, {
                    buttons: [[{ label: 'Cancel', action: '/shop cancel' }]],
                  });
                  ctx.scheduler.after('render', Number(arg || HOUR / 12), {
                    payload: { chat: r.chat, message: sent.message },
                  });
                  return undefined;
                }
                case 'flip':
                  return a.text('A text', undefined, {
                    buttons: [[{ label: 'Show', action: '/shop show' }]],
                  });
                case 'show':
                  // A photo answering a tap on a text message: refused (D236).
                  return a.photo(fakeMedia(), 'A rose');
                case 'same':
                  return a.text('Same', undefined, {
                    buttons: [[{ label: 'Same', action: '/shop same' }]],
                  });
                case 'long':
                  return a.photo(fakeMedia(), 'x'.repeat(1025));
                default:
                  return a.text('?');
              }
            },
          },
        },
      };
    },
  });
}

/** A run of the shop, and what it saw. */
async function run(o: { paceMs?: number } = {}) {
  const seen: Seen = { edits: [], deletions: [], heard: [] };
  const sim = await TelegramChat.start({ plugins: [shopOf(seen)], people: ['alice', 'bob'], ...o });
  return { sim, seen, alice: sim.person('alice') };
}

/** The records of sends the core logged with `outcome`. */
const sends = (records: readonly SimRecord[], outcome: string) =>
  records.filter(
    (r) =>
      (r as { type?: string }).type === 'core.send' &&
      (r as { outcome?: string }).outcome === outcome
  );

describe('the Telegram chat simulator (D241)', () => {
  it('starts the bot connected, its menus set, and its people known by made-up ids', async () => {
    const { sim, alice } = await run();
    expect(sim.people).toEqual({
      bot: '1000000000',
      owner: '1000000001',
      people: { owner: '1000000001', alice: '1000000002', bob: '1000000003' },
    });
    expect(sim.kit.core.connector('telegram-bot')?.status().state).toBe('connected');
    expect(alice.menu()).toEqual(['shop']);
    expect(sim.owner.menu()).toEqual(expect.arrayContaining(['shop', 'plugins', 'settings']));
    expect(sim.callsOf('getMe')).toHaveLength(1);
    // A new person, the next id.
    expect(sim.person('carol').id).toBe('1000000004');
    expect(sim.person('carol')).toBe(sim.person('carol'));
    await sim.stop();
  });

  it('keeps the chat as a person sees it: a command answered in reply, a tap redrawing it', async () => {
    const { sim, alice } = await run();
    const asked = await alice.send('/shop');
    const answer = alice.last();
    expect(answer).toMatchObject({
      from: 'bot',
      text: 'Pick an item',
      replyTo: asked.id,
      buttons: [
        [
          { label: 'Rose', data: '/shop pick rose' },
          { label: 'Tulip', data: '/shop pick tulip' },
        ],
        [{ label: 'Search', data: '/shop search' }],
      ],
    });
    // A pick sends the picture anew, the picker left as it is.
    expect(await alice.tap('Rose')).toEqual({ answered: true });
    const photo = alice.last();
    expect(photo).toMatchObject({ from: 'bot', caption: 'A rose', photo: 'sim-photo-1' });
    expect(alice.messages()).toHaveLength(3);
    // Buy redraws the photo's caption, the picture kept, its buttons gone.
    await alice.tap('Buy');
    expect(alice.last()).toMatchObject({
      id: photo?.id,
      photo: 'sim-photo-1',
      caption: 'Bought a rose',
      html: 'Bought a <b>rose</b>',
      buttons: [],
    });
    expect(alice.last()?.edited).toBeDefined();
    // An old message's button still works: Tulip, on the picker.
    await alice.tap('Tulip');
    expect(alice.last()).toMatchObject({ caption: 'A tulip' });
    expect(alice.buttons().map((b) => b.label)).toEqual([
      'Rose',
      'Tulip',
      'Search',
      'Buy',
      'Cancel',
    ]);
    expect(sim.callsOf('editMessageCaption').at(-1)?.payload).toMatchObject({
      chat_id: 1000000002,
      caption: 'Bought a <b>rose</b>',
      parse_mode: 'HTML',
    });
    await sim.stop();
  });

  it('deletes a message as Telegram does, refusing one gone or past its 48 hours', async () => {
    const { sim, alice } = await run();
    await alice.send('/shop pick rose');
    const rose = alice.last();
    await alice.tap('Cancel');
    expect(alice.messages().map((m) => m.text ?? m.caption)).toEqual(['/shop pick rose']);
    expect(alice.messages({ deleted: true }).at(-1)).toMatchObject({ id: rose?.id });
    expect(alice.messages({ deleted: true }).at(-1)?.deleted).toBeDefined();
    // A tulip, its Cancel tapped two days later: Telegram can no longer delete it.
    await alice.send('/shop pick tulip');
    await sim.advance(49 * HOUR);
    await alice.tap('Cancel');
    expect(alice.last()).toMatchObject({ caption: 'A tulip' });
    expect(sim.callsOf('deleteMessage').at(-1)?.error).toBe(
      "Bad Request: message can't be deleted"
    );
    expect(sim.lines.some((l) => l.includes('the message tapped was not deleted'))).toBe(true);
    // Deleted already: not found.
    await expect(sim.api.deleteMessage(Number(alice.id), Number(rose?.id))).rejects.toThrow(
      'message to delete not found'
    );
    await sim.stop();
  });

  it('refuses what Telegram refuses, the shell seeing it as it would live', async () => {
    const { sim, alice } = await run();
    await alice.send('/shop flip');
    const text = alice.last();
    await alice.send('/shop pick rose');
    const photo = alice.last();
    const chat = Number(alice.id);
    const refused = async (call: Promise<unknown>, description: string) => {
      const e = await call.then(
        () => undefined,
        (x: unknown) => x
      );
      expect(e).toBeInstanceOf(GrammyError);
      expect((e as GrammyError).description).toEqual(description);
    };
    // A photo message's text, a text message turned into a photo, a caption on a text.
    await refused(
      sim.api.editMessageText(chat, Number(photo?.id), 'x'),
      'Bad Request: there is no text in the message to edit'
    );
    await refused(
      sim.api.editMessageMedia(chat, Number(text?.id), { type: 'photo', media: 'sim-photo-1' }),
      'Bad Request: there is no media in the message to edit'
    );
    await refused(
      sim.api.editMessageCaption(chat, Number(text?.id), { caption: 'x' }),
      'Bad Request: there is no caption in the message to edit'
    );
    // A caption over 1024 characters, a text over 4096, an empty one, a picture it never had.
    await refused(
      sim.api.sendPhoto(chat, 'sim-photo-1', { caption: 'x'.repeat(1025) }),
      'Bad Request: message caption is too long'
    );
    await refused(sim.api.sendMessage(chat, 'x'.repeat(4097)), 'Bad Request: message is too long');
    await refused(sim.api.sendMessage(chat, ' '), 'Bad Request: message text is empty');
    await refused(
      sim.api.sendPhoto(chat, 'never-sent'),
      'Bad Request: wrong file identifier/HTTP URL specified'
    );
    // An edit that changes nothing; a message gone, or a person's.
    await refused(
      sim.api.editMessageText(chat, Number(text?.id), 'A text', {
        reply_markup: { inline_keyboard: [[{ text: 'Show', callback_data: '/shop show' }]] },
      }),
      expect.stringMatching(/^Bad Request: message is not modified/u) as unknown as string
    );
    await refused(
      sim.api.editMessageText(chat, 999, 'x'),
      'Bad Request: message to edit not found'
    );
    await refused(sim.api.editMessageText(chat, 1, 'x'), "Bad Request: message can't be edited");
    // Formatting it cannot parse; a reply to a message that is not there; a chat it never saw.
    await refused(
      sim.api.sendMessage(chat, '<b>x', { parse_mode: 'HTML' }),
      `Bad Request: can't parse entities: Can't find end tag corresponding to start tag "b"`
    );
    await refused(
      sim.api.sendMessage(chat, 'x', { reply_parameters: { message_id: 999 } }),
      'Bad Request: message to be replied not found'
    );
    await refused(sim.api.sendMessage(42, 'x'), 'Bad Request: chat not found');
    await refused(
      sim.api.sendMessage(chat, 'x', {
        reply_markup: { inline_keyboard: [[{ text: 'Long', callback_data: 'x'.repeat(65) }]] },
      }),
      'Bad Request: BUTTON_DATA_INVALID'
    );
    // A tap's photo on a text message: the shell refuses it before Telegram would.
    await alice.tap('Show');
    expect(sends(sim.records, 'refused').at(-1)).toMatchObject({
      reason:
        'a text message cannot be redrawn as a photo: keep: true sends the photo as a new message',
    });
    // A caption too long: the core refuses it, and Telegram is not asked.
    const before = sim.callsOf('sendPhoto').length;
    await alice.send('/shop long');
    expect(sim.callsOf('sendPhoto')).toHaveLength(before);
    expect(sends(sim.records, 'refused').at(-1)).toMatchObject({
      reason: 'a caption of 1025 characters, over the 1024 a photo may carry',
    });
    // A redraw as the message already is: Telegram says "not modified", which is no failure.
    const failed = () => sim.lines.filter((l) => l.includes('answer failed')).length;
    const failedBefore = failed();
    await alice.send('/shop same');
    await alice.tap('Same');
    expect(sim.callsOf('editMessageText').at(-1)?.error).toMatch(
      /^Bad Request: message is not modified/u
    );
    expect(failed()).toBe(failedBefore);
    await sim.stop();
  });

  it('runs the shell’s hold, reply and clearing: a held text goes to the shop alone', async () => {
    const { sim, alice, seen } = await run();
    await alice.send('/shop');
    await alice.tap('Search');
    expect(alice.last()).toMatchObject({ text: 'Type part of its name', buttons: [] });
    // A command typed while held arrives as text: no answer to it.
    await alice.send('/shop');
    expect(seen.heard.at(-1)).toMatchObject({ text: '/shop', held: true });
    expect(alice.last()).toMatchObject({ text: 'Nothing found', buttons: [] });
    await alice.send('/shop search');
    const typed = await alice.send('ros');
    const found = alice.last();
    expect(found).toMatchObject({
      text: 'Found:',
      replyTo: typed.id,
      buttons: [[{ label: 'rose', data: '/shop pick rose' }]],
    });
    await alice.send('/shop search');
    await alice.send('tu');
    // The results before lost their buttons; those that had none, "not modified", no failure.
    expect(alice.messages().find((m) => m.id === found?.id)?.buttons).toEqual([]);
    expect(sim.callsOf('editMessageReplyMarkup').map((c) => c.error ?? 'ok')).toEqual([
      expect.stringMatching(/^Bad Request: message is not modified/u),
      'ok',
    ]);
    // A tap on a result runs the pick.
    await alice.tap('tulip');
    expect(alice.last()).toMatchObject({ caption: 'A tulip' });
    await sim.stop();
  });

  it('replies with a photo to a command it read in a private chat, under that command (D251)', async () => {
    const { sim, alice } = await run();
    const typed = await alice.send('/look');
    const reply = alice.last();
    expect(reply).toMatchObject({
      from: 'bot',
      caption: 'The square',
      html: '<b>The square</b>',
      replyTo: typed.id,
      buttons: [[{ label: 'Rose', data: '/shop pick rose' }]],
    });
    expect(reply?.photo).toBeDefined();
    // Its button runs its command, as a text reply's does (D237).
    await alice.tap('Rose');
    expect(alice.last()).toMatchObject({ caption: 'A rose' });
    await sim.stop();
  });

  it('answers late from a durable timer, through a restart that loses what was in memory', async () => {
    const { sim, alice } = await run();
    const asked = await alice.send('/shop later');
    await alice.send('/shop');
    await alice.tap('Rose');
    await alice.tap('Buy');
    await alice.send('/shop search');
    await sim.restart();
    // The hold is gone with the memory, the store kept: a command is answered again.
    await alice.send('/shop count');
    expect(alice.last()).toMatchObject({ text: 'Bought 1' });
    // The timer was kept: the late answer comes, in reply to the message that asked.
    await sim.advance(HOUR / 6);
    expect(alice.last()).toMatchObject({ text: 'Your order is ready', replyTo: asked.id });
    expect(sim.callsOf('getMe')).toHaveLength(2);
    await sim.stop();
  });

  it('replaces a picture when the work is done, and refuses it once forgotten (D240)', async () => {
    const { sim, alice, seen } = await run();
    await alice.send('/shop render');
    const working = alice.last();
    expect(working).toMatchObject({ caption: 'Working…', buttons: [[{ label: 'Cancel' }]] });
    await sim.advance(HOUR / 12);
    expect(alice.last()).toMatchObject({
      id: working?.id,
      caption: 'Done',
      html: '<b>Done</b>',
      buttons: [],
    });
    expect(alice.last()?.photo).not.toBe(working?.photo);
    expect(seen.edits.at(-1)).toMatchObject({ outcome: 'sent', photo: alice.last()?.photo });
    // After a restart the core no longer knows it sent the message: the edit is refused.
    await alice.send('/shop render 600000');
    await sim.restart();
    await sim.advance(600_000);
    expect(seen.edits.at(-1)).toMatchObject({ outcome: 'refused' });
    // Cancelled before it is done: the edit finds it gone, which is no failure.
    await alice.send('/shop render');
    await alice.tap('Cancel');
    await sim.advance(HOUR / 12);
    expect(seen.edits.at(-1)).toMatchObject({ outcome: 'sent' });
    expect(sim.lines.some((l) => /edit of message \d+ in \d+ not made: it is gone/u.test(l))).toBe(
      true
    );
    await sim.stop();
  });

  it('reads a forward, as Telegram tells where it came from', async () => {
    const { sim, alice, seen } = await run();
    await alice.forward({ text: 'You found a rose', from: { user: '@QuestBot', bot: true } });
    expect(seen.heard.at(-1)?.forward).toMatchObject({
      kind: 'user',
      senderUsername: 'QuestBot',
      senderBot: true,
    });
    expect(alice.last()).toMatchObject({ text: 'Forwarded from QuestBot' });
    await alice.forward({ text: 'News', from: { channel: '@lobby_news', title: 'Lobby News' } });
    expect(seen.heard.at(-1)?.forward).toMatchObject({ kind: 'channel', senderName: 'Lobby News' });
    await alice.forward({ text: 'Psst', from: { hidden: 'Someone' } });
    expect(alice.last()).toMatchObject({ text: 'Forwarded from Someone' });
    // The bot's own message, forwarded back.
    const back = alice.messages().find((m) => m.from === 'bot');
    await alice.forward(back as NonNullable<typeof back>);
    expect(seen.heard.at(-1)?.forward).toMatchObject({
      kind: 'user',
      senderUsername: 'ExampleBot',
    });
    expect(alice.messages().at(-2)).toMatchObject({
      from: 'alice',
      forward: { user: 'ExampleBot', bot: true },
    });
    await sim.stop();
  });

  it('carries a link preview by its URL, as the Bot API tells it (D250)', async () => {
    const { sim, alice, seen } = await run();
    const url = 'https://example.net/rose.png';
    const sent = await alice.send('look', { preview: url });
    expect(sent).toMatchObject({ text: 'look', preview: url });
    expect(seen.heard.at(-1)?.media).toEqual({ kind: 'preview', url });
    await alice.forward({
      text: '​The lantern glows',
      from: { user: '@QuestBot', bot: true },
      preview: url,
    });
    expect(seen.heard.at(-1)).toMatchObject({ media: { kind: 'preview', url } });
    // Forwarded back as it is, its preview with it.
    await alice.forward(sent);
    expect(seen.heard.at(-1)?.media).toEqual({ kind: 'preview', url });
    await alice.send('plain');
    expect(seen.heard.at(-1)?.media).toBeUndefined();
    await sim.stop();
  });

  it('deletes a message the shop sent in a private chat, with no tap on it (D254)', async () => {
    const { sim, alice, seen } = await run();
    await alice.send('/shop wrap');
    const prompt = alice.last();
    expect(prompt).toMatchObject({ from: 'bot', text: 'Gift wrap it?' });
    await alice.send('/shop pick rose');
    // Buy, tapped on the rose, deletes the prompt, which is no longer active.
    await alice.tap('Buy');
    expect(alice.messages().some((m) => m.id === prompt?.id)).toBe(false);
    expect(
      alice.messages({ deleted: true }).find((m) => m.id === prompt?.id)?.deleted
    ).toBeDefined();
    expect(alice.last()).toMatchObject({ caption: 'Bought a rose' });
    expect(seen.deletions.at(-1)).toEqual({
      outcome: 'sent',
      text: `[message ${prompt?.id} deleted]`,
    });
    expect(sim.callsOf('deleteMessage').at(-1)?.payload).toEqual({
      chat_id: Number(alice.id),
      message_id: Number(prompt?.id),
    });
    // Gone already: Telegram cannot find it, which is logged and no failure.
    await alice.send(`/shop tidy ${prompt?.id}`);
    expect(seen.deletions.at(-1)).toMatchObject({ outcome: 'sent' });
    expect(sim.callsOf('deleteMessage').at(-1)?.error).toBe(
      'Bad Request: message to delete not found'
    );
    expect(
      sim.lines.some((l) => l.includes(`message ${prompt?.id} in ${alice.id} not deleted`))
    ).toBe(true);
    // A message the shop did not send, alice's own: refused, Telegram not asked.
    const calls = sim.callsOf('deleteMessage').length;
    const own = await alice.send('hello');
    await alice.send(`/shop tidy ${own.id}`);
    expect(seen.deletions.at(-1)).toEqual({
      outcome: 'refused',
      text: `[message ${own.id} deleted]`,
      reason: `shop did not send message ${own.id} to ${alice.id} in the last 24 h`,
    });
    expect(sim.callsOf('deleteMessage')).toHaveLength(calls);
    expect(alice.messages().some((m) => m.id === own.id)).toBe(true);
    await sim.stop();
  });

  it('deletes a message the shop sent in the owner’s chat, through the switchboard (D254)', async () => {
    const { sim, seen } = await run();
    await sim.owner.send('/shop wrap');
    const prompt = sim.owner.last();
    expect(prompt).toMatchObject({ from: 'bot', text: 'Gift wrap it?' });
    await sim.owner.send('/shop pick rose');
    await sim.owner.tap('Buy');
    expect(sim.owner.messages().some((m) => m.id === prompt?.id)).toBe(false);
    expect(seen.deletions.at(-1)).toMatchObject({ outcome: 'sent' });
    expect(sim.callsOf('deleteMessage').at(-1)?.payload).toEqual({
      chat_id: Number(sim.owner.id),
      message_id: Number(prompt?.id),
    });
    await sim.stop();
  });

  it('serves the owner’s chat through the switchboard, its buttons its own', async () => {
    const { sim } = await run();
    await sim.owner.send('/shop');
    const picker = sim.owner.last();
    expect(picker).toMatchObject({ from: 'bot', text: 'Pick an item' });
    expect(picker?.buttons.flat().every((b) => b.data.startsWith('~'))).toBe(true);
    await sim.owner.tap('Rose');
    expect(sim.owner.last()).toMatchObject({ caption: 'A rose' });
    await sim.owner.tap('Buy');
    expect(sim.owner.last()).toMatchObject({ caption: 'Bought a rose' });
    await sim.stop();
  });

  it('fails or delays a call as asked, and a person who blocked the bot is not reached', async () => {
    const { sim, alice } = await run();
    sim.fail('sendMessage', { description: 'Bad Request: something went wrong' });
    await alice.send('/shop');
    expect(alice.last()).toMatchObject({ from: 'alice' });
    expect(sim.lines.some((l) => l.includes('shop: answer failed: GrammyError'))).toBe(true);
    expect(sim.callsOf('sendMessage').at(-1)?.error).toBe('Bad Request: something went wrong');
    // Only the calls `when` takes, as many `times`.
    sim.fail('sendMessage', 'Bad Request: not to Bob', {
      times: 2,
      when: (p) => p['chat_id'] === Number(sim.people.people['bob']),
    });
    await alice.send('/shop');
    expect(alice.last()).toMatchObject({ text: 'Pick an item' });
    const bob = sim.person('bob');
    await bob.send('/shop');
    await bob.send('/shop');
    await bob.send('/shop');
    expect(bob.messages().map((m) => m.from)).toEqual(['bob', 'bob', 'bob', 'bot']);
    // A network's error, as the connection throws it.
    sim.fail('sendMessage', new Error('socket hang up'));
    await alice.send('/shop count');
    expect(sim.callsOf('sendMessage').at(-1)?.error).toBe('socket hang up');
    // A delayed redraw takes effect once the clock has moved so far.
    sim.delay('editMessageText', 5_000);
    await alice.send('/shop');
    const picker = alice.last();
    await alice.tap({ label: 'Search', ...(picker === undefined ? {} : { message: picker.id }) });
    expect(alice.messages().find((m) => m.id === picker?.id)).toMatchObject({
      text: 'Pick an item',
    });
    await sim.advance(5_000);
    expect(alice.messages().find((m) => m.id === picker?.id)).toMatchObject({
      text: 'Type part of its name',
    });
    // Blocked: the answer is refused, as Telegram refuses it.
    alice.block();
    await alice.send('/shop count');
    expect(sim.callsOf('sendMessage').at(-1)?.error).toBe('Forbidden: bot was blocked by the user');
    // A person who never wrote to the bot: it cannot write first, until they do.
    const dave = sim.person('dave', { started: false });
    await expect(sim.api.sendMessage(Number(dave.id), 'Hi')).rejects.toThrow(
      "Forbidden: bot can't initiate conversation with a user"
    );
    await dave.send('/shop count');
    expect(dave.last()).toMatchObject({ from: 'bot', text: 'Bought 0' });
    alice.unblock();
    await alice.send('/shop count');
    expect(alice.last()).toMatchObject({ text: 'Bought 0' });
    await sim.stop();
  });

  it('answers a delayed call at a restart, as Telegram would have', async () => {
    const { sim, alice } = await run();
    await alice.send('/shop');
    sim.delay('editMessageText', HOUR);
    await alice.tap('Search');
    expect(alice.last()).toMatchObject({ text: 'Pick an item' });
    await sim.restart();
    expect(alice.last()).toMatchObject({ text: 'Type part of its name' });
    await sim.stop();
  });

  it('drops a throttled command, as the bot does, unless the person takes a moment', async () => {
    const { sim, alice } = await run({ paceMs: 0 });
    await alice.send('/shop');
    await alice.send('/shop');
    expect(alice.messages().map((m) => m.from)).toEqual(['alice', 'bot', 'alice']);
    await sim.advance(2_000);
    await alice.send('/shop');
    expect(alice.last()?.from).toBe('bot');
    await sim.stop();
  });

  it('throws for a button a person cannot see, and a bot that does not run', async () => {
    const { sim, alice } = await run();
    await expect(alice.tap('Nowhere')).rejects.toThrow('alice sees no button {"label":"Nowhere"}');
    await sim.stop();
    expect(() => sim.api).toThrow('the bot does not run');
  });
});

describe('the dev kit’s example (bot-os-api.md §4.10)', () => {
  const shop = () => shopOf({ edits: [], deletions: [], heard: [] });
  it('sells a rose', async () => {
    const sim = await TelegramChat.start({ plugins: [shop()] });
    const alice = sim.person('alice');
    await alice.send('/shop');
    await alice.tap('Rose'); // the rose's picture, a new message, with Buy and Cancel
    await alice.tap('Buy'); // its caption redrawn, its buttons gone
    expect(alice.last()).toMatchObject({ from: 'bot', caption: 'Bought a rose', buttons: [] });
    await expect(alice.tap('Buy')).rejects.toThrow('alice sees no button');
    // The stores kept, the memory lost.
    await sim.restart();
    await alice.send('/shop count');
    expect(alice.last()?.text).toBe('Bought 1');
    expect(sim.callsOf('editMessageCaption')).toHaveLength(1);
    await sim.stop();
  });
});

describe('parseTelegramHtml', () => {
  it('reads the text shown and its entities, or why Telegram cannot', () => {
    expect(parseTelegramHtml('<b>Bold</b> &amp; <a href="https://example.net">link</a>')).toEqual({
      text: 'Bold & link',
      entities: ['b:0:4', 'a href="https://example.net":7:4'],
    });
    expect(parseTelegramHtml('<strong>x</strong>&#33;&#x21;&lt;')).toEqual({
      text: 'x!!<',
      entities: ['b:0:1'],
    });
    expect(parseTelegramHtml('<blink>x</blink>')).toBe(
      'Unsupported start tag "blink" at byte offset 0'
    );
    expect(parseTelegramHtml('x</b>')).toBe('Unexpected end tag at byte offset 1');
    expect(parseTelegramHtml('<b><i>x</b></i>')).toBe(
      'Can\'t find end tag corresponding to start tag "i"'
    );
    expect(parseTelegramHtml('a < b')).toBe('Unexpected character "<" at byte offset 2');
    expect(parseTelegramHtml('&nbsp;')).toBe('Unsupported HTML entity "&nbsp;" at byte offset 0');
  });
});
