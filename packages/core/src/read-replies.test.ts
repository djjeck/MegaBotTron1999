/**
 * A text reply by provenance (bot-os.md D233): a node replies, through its chat-in handle, to a
 * message it read there through an edge that allows replies (all do, unless they say
 * `replies: false`), in that message's chat, with no chat-out edge naming it; any other message
 * only where its chat-out edges send; a played-back one never; through the outbox's checks, pace,
 * dry run and log as any text, in reply to that message. A photo reply (D251) the same, with a
 * photo's checks.
 */
import { describe, expect, it } from 'vitest';
import { DevKit, FakeConnector, fakeConnectorPlugin, fakeMedia } from './devkit.ts';
import { type GraphInput, graphSchema } from './graph.ts';
import { graphText } from './graph-view.ts';
import { definePlugin, type PluginContext } from './plugin.ts';
import { READ_REACH_MS } from './read-marks.ts';

const T0 = Date.UTC(2026, 11, 3, 12);
const ACCOUNT = 'telegram-bot:ExampleBot';
const ALICE = '1000000005';

/**
 * ExampleBot's faked account, and `claims`, a node that reads every chat of it (through an edge
 * that says `replies` if given) and hands its context out; with a chat-out edge to the account
 * naming `#lobby` if `sends`, a dry run if `dry`, sending only `/look` if `commands`; an
 * account that sends no photos if `noPhotos`.
 */
async function run(
  o: {
    sends?: boolean;
    dry?: boolean;
    replies?: boolean;
    commands?: string[];
    noPhotos?: boolean;
  } = {}
) {
  const bot = new FakeConnector({
    account: ACCOUNT,
    ...(o.noPhotos === true ? { noPhotos: true } : {}),
  });
  let claims: PluginContext | undefined;
  const graph: GraphInput = {
    version: 2,
    nodes: [
      { id: 'bot', plugin: 'bot', account: ACCOUNT },
      { id: 'claims', plugin: 'claims' },
    ],
    edges: [
      {
        from: 'bot.chat',
        to: 'claims.chat',
        type: 'chat-in',
        reads: '*',
        ...(o.replies === undefined ? {} : { replies: o.replies }),
      },
      ...(o.sends === true
        ? [
            {
              from: 'claims.out',
              to: 'bot.chat',
              type: 'chat-out' as const,
              sends: ['#lobby', ...(o.commands === undefined ? [] : [ALICE])],
              ...(o.commands === undefined ? {} : { commands: o.commands }),
              ...(o.dry === true ? { dryRun: true } : {}),
            },
          ]
        : []),
    ],
  };
  const kit = new DevKit({
    start: T0,
    graph,
    plugins: [
      fakeConnectorPlugin('bot', bot),
      definePlugin({
        manifest: {
          id: 'claims',
          kinds: ['agent'],
          description: 'replies to what it reads',
          inputs: { chat: { type: 'chat-in' } },
          outputs: { out: { type: 'chat-out', optional: true } },
        },
        create: (ctx) => {
          claims = ctx;
          return {
            ready: () => {
              ctx.connector('chat').onMessage(() => undefined);
            },
          };
        },
      }),
    ],
  });
  await kit.start();
  bot.open();
  const ctx = claims as PluginContext;
  return { kit, bot, chat: ctx.connector('chat') };
}

const sends = (kit: DevKit) =>
  kit.log.records.filter((e) => e.type === 'core.send') as unknown as {
    outcome: string;
    mode: string;
    chat: string;
    text: string;
    reason?: string;
  }[];

describe('a reply by provenance (D233)', () => {
  it('replies to a message the node read in a chat no edge names, as a reply to it', async () => {
    const { kit, bot, chat } = await run();
    bot.hear({ chat: ALICE, id: '42', text: 'proof', time: kit.clock.now(), private: true });
    await expect(chat.reply({ chat: ALICE, id: '42' }, 'Got it.')).resolves.toEqual({
      text: 'Got it.',
      outcome: 'sent',
    });
    expect(bot.sent).toEqual([{ chat: ALICE, text: 'Got it.', replyTo: '42' }]);
    expect(sends(kit).at(-1)).toMatchObject({ outcome: 'sent', mode: 'live', chat: ALICE });
    await kit.stop();
  });

  it('refuses a message it did not read, one played back, one read too long ago, and none', async () => {
    const { kit, bot, chat } = await run();
    bot.hear({ chat: ALICE, id: '42', text: 'old', time: kit.clock.now(), playback: true });
    const refused = (id: string) =>
      expect(chat.reply({ chat: ALICE, id }, 'Got it.')).resolves.toMatchObject({
        outcome: 'refused',
        reason: `claims does not send to ${ALICE}, nor read that message there in the last 24 h`,
      });
    await refused('42');
    await refused('7');
    // Read, but in another chat.
    bot.hear({ chat: '1000000006', id: '43', text: 'proof', time: kit.clock.now() });
    await refused('43');
    kit.runUntil(T0 + READ_REACH_MS + 1);
    bot.hear({ chat: ALICE, id: '44', text: 'proof', time: kit.clock.now() });
    kit.runUntil(kit.clock.now() + READ_REACH_MS);
    await refused('44');
    await expect(chat.reply({ chat: ALICE }, 'Got it.')).resolves.toMatchObject({
      outcome: 'refused',
      reason: 'a reply names the message it answers',
    });
    expect(bot.sent).toEqual([]);
    await kit.stop();
  });

  it('is refused through an edge that does not allow replies, and logged so', async () => {
    const { kit, bot, chat } = await run({ replies: false });
    bot.hear({ chat: ALICE, id: '42', text: 'proof', time: kit.clock.now() });
    await expect(chat.reply({ chat: ALICE, id: '42' }, 'Got it.')).resolves.toMatchObject({
      outcome: 'refused',
      reason: 'the chat-in edge bot.chat → claims.chat does not allow replies',
    });
    // A reaction needs no permission of its own (D232).
    await expect(chat.react({ chat: ALICE, id: '42' }, '👍')).resolves.toMatchObject({
      outcome: 'sent',
    });
    expect(bot.sent).toEqual([{ chat: ALICE, text: '👍', reactedTo: '42' }]);
    expect(sends(kit).at(-2)).toMatchObject({
      outcome: 'refused',
      reason: 'the chat-in edge bot.chat → claims.chat does not allow replies',
    });
    await kit.stop();
  });

  it('goes as a dry run when every chat-out edge of the node to the account is one', async () => {
    const { kit, bot, chat } = await run({ sends: true, dry: true });
    bot.hear({ chat: ALICE, id: '42', text: 'proof', time: kit.clock.now() });
    await expect(chat.reply({ chat: ALICE, id: '42' }, 'Got it.')).resolves.toMatchObject({
      outcome: 'dry-run',
    });
    expect(bot.sent).toEqual([]);
    expect(sends(kit).at(-1)).toMatchObject({ outcome: 'dry-run', mode: 'dry-run' });
    await kit.stop();
  });

  it('still reaches a chat its chat-out edge names, read or not, as that edge allows', async () => {
    const { kit, bot, chat } = await run({ sends: true });
    await expect(chat.reply({ chat: '#lobby', id: '9' }, 'Noted.')).resolves.toMatchObject({
      outcome: 'sent',
    });
    expect(bot.sent).toEqual([{ chat: '#lobby', text: 'Noted.', replyTo: '9' }]);
    await kit.stop();
  });

  it('reaches the chat of a message it read, whatever commands an edge to that chat names', async () => {
    const { kit, bot, chat } = await run({ sends: true, commands: ['/look'] });
    bot.hear({ chat: ALICE, id: '42', text: 'proof', time: kit.clock.now() });
    await expect(chat.reply({ chat: ALICE, id: '42' }, 'Got it.')).resolves.toMatchObject({
      outcome: 'sent',
    });
    // One it did not read goes only as that edge allows.
    await expect(chat.reply({ chat: ALICE, id: '7' }, 'Got it.')).resolves.toMatchObject({
      outcome: 'refused',
      reason: "Got is not among claims's commands",
    });
    await kit.stop();
  });

  it('keeps every other check: a stopped node', async () => {
    const { kit, bot, chat } = await run();
    bot.hear({ chat: ALICE, id: '42', text: 'proof', time: kit.clock.now() });
    kit.core.stopNode('claims', 'a safety stop', 'safety');
    await expect(chat.reply({ chat: ALICE, id: '42' }, 'Got it.')).resolves.toMatchObject({
      outcome: 'refused',
    });
    expect(bot.sent).toEqual([]);
    await kit.stop();
  });
});

describe('a photo reply by provenance (D251)', () => {
  const photo = fakeMedia('image/jpeg');

  it('replies with a photo in a private chat no edge names, in reply to the message', async () => {
    const { kit, bot, chat } = await run();
    bot.hear({ chat: ALICE, id: '42', text: '/look', time: kit.clock.now(), private: true });
    await expect(
      chat.reply(
        { chat: ALICE, id: '42' },
        { photo, caption: '<b>The square</b>' },
        { format: 'html' }
      )
    ).resolves.toEqual({
      text: '[photo image/jpeg, 64 bytes]',
      outcome: 'sent',
      id: 'm1',
      photo: 'photo-1',
    });
    expect(bot.sent).toEqual([
      {
        chat: ALICE,
        text: '<b>The square</b>',
        photo,
        format: 'html',
        replyTo: '42',
        id: 'photo-1',
      },
    ]);
    expect(sends(kit).at(-1)).toMatchObject({ outcome: 'sent', mode: 'live', chat: ALICE });
    await kit.stop();
  });

  it("replies in a group, whatever commands an edge to it names, its buttons a reply's", async () => {
    const { kit, bot, chat } = await run({ sends: true, commands: ['/look'] });
    bot.hear({ chat: '#lobby', id: '9', text: '/look', time: kit.clock.now() });
    const buttons = [[{ label: 'Again', action: '/look' }]];
    await expect(
      chat.reply({ chat: '#lobby', id: '9' }, { photo }, { buttons })
    ).resolves.toMatchObject({ outcome: 'sent', id: 'm1' });
    expect(bot.sent).toEqual([
      { chat: '#lobby', text: '', photo, replyTo: '9', buttons, tappable: true, id: 'photo-1' },
    ]);
    // Its buttons are the core's to clear, as a text reply's (D237).
    await expect(chat.clearButtons({ chat: '#lobby', message: 'm1' })).resolves.toMatchObject({
      outcome: 'sent',
    });
    // One it did not read goes only as that edge allows: no photos.
    await expect(chat.reply({ chat: '#lobby', id: '7' }, { photo })).resolves.toMatchObject({
      outcome: 'refused',
      reason: "a photo is not among claims's commands: its edge or output must say photos",
    });
    await kit.stop();
  });

  it('is refused through an edge that does not allow replies', async () => {
    const { kit, bot, chat } = await run({ replies: false });
    bot.hear({ chat: ALICE, id: '42', text: '/look', time: kit.clock.now() });
    await expect(chat.reply({ chat: ALICE, id: '42' }, { photo })).resolves.toMatchObject({
      outcome: 'refused',
      reason: 'the chat-in edge bot.chat → claims.chat does not allow replies',
    });
    expect(bot.sent).toEqual([]);
    await kit.stop();
  });

  it('refuses a bad photo, settled and logged refused, nothing sent', async () => {
    const { kit, bot, chat } = await run();
    bot.hear({ chat: ALICE, id: '42', text: '/look', time: kit.clock.now() });
    const refused = async (
      p: { photo: ReturnType<typeof fakeMedia>; caption?: string },
      reason: RegExp
    ) => {
      await expect(chat.reply({ chat: ALICE, id: '42' }, p)).resolves.toMatchObject({
        outcome: 'refused',
        reason: expect.stringMatching(reason) as unknown,
      });
      expect(sends(kit).at(-1)).toMatchObject({
        outcome: 'refused',
        reason: expect.stringMatching(reason) as unknown,
      });
    };
    await refused(
      { photo: fakeMedia('image/bmp') },
      /^the photo: image\/bmp is not a type taken here/u
    );
    await refused({ photo: { data: new Uint8Array(64), mime: 'image/png' } }, /^the photo: /u);
    await refused({ photo, caption: 'x'.repeat(1025) }, /^a caption of 1025 characters/u);
    expect(bot.sent).toEqual([]);
    await kit.stop();
  });

  it('goes as a dry run when every chat-out edge of the node to the account is one', async () => {
    const { kit, bot, chat } = await run({ sends: true, dry: true });
    bot.hear({ chat: ALICE, id: '42', text: '/look', time: kit.clock.now() });
    await expect(chat.reply({ chat: ALICE, id: '42' }, { photo })).resolves.toMatchObject({
      outcome: 'dry-run',
    });
    expect(bot.sent).toEqual([]);
    expect(sends(kit).at(-1)).toMatchObject({ outcome: 'dry-run', mode: 'dry-run' });
    await kit.stop();
  });

  it('is refused, with why, by an account that sends no photos', async () => {
    const { kit, bot, chat } = await run({ noPhotos: true });
    bot.hear({ chat: ALICE, id: '42', text: '/look', time: kit.clock.now() });
    await expect(chat.reply({ chat: ALICE, id: '42' }, { photo })).resolves.toMatchObject({
      outcome: 'refused',
      reason: `${ACCOUNT} cannot send photos`,
    });
    expect(bot.sent).toEqual([]);
    await kit.stop();
  });
});

describe("a chat-in edge's replies (D233)", () => {
  const nodes = [
    { id: 'bot', plugin: 'bot', account: ACCOUNT },
    { id: 'claims', plugin: 'claims' },
  ];
  it('is kept as given, and said in the graph as text when taken away', () => {
    const graph = graphSchema.parse({
      version: 2,
      nodes,
      edges: [{ from: 'bot.chat', to: 'claims.chat', type: 'chat-in', reads: '*', replies: false }],
    });
    expect(graph.edges[0]).toMatchObject({ replies: false });
    expect(graphText(graph)).toContain('reads any chat; no replies');
  });
});
