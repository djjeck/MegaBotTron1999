/**
 * A reaction by provenance (bot-os.md D232): a node reacts, through its chat-in handle, to a
 * message it read there, in that message's chat, with no chat-out edge naming it; any other
 * message only where its chat-out edges send; a played-back one never; through the outbox's
 * checks, pace, dry run and log as any reaction (D231).
 */
import { describe, expect, it } from 'vitest';
import { DevKit, FakeConnector, fakeConnectorPlugin } from './devkit.ts';
import { type GraphInput } from './graph.ts';
import { definePlugin, type PluginContext } from './plugin.ts';
import { READ_REACH_MAX, READ_REACH_MS, ReadMarks } from './read-marks.ts';

const T0 = Date.UTC(2026, 11, 3, 12);
const ACCOUNT = 'telegram-bot:ExampleBot';

describe('the messages a node read (D232)', () => {
  it('keeps those with an id, live, by account, chat and id', () => {
    let now = T0;
    const marks = new ReadMarks(() => now);
    marks.mark({ account: 'a', chat: '1', id: '42' });
    marks.mark({ account: 'a', chat: '1', id: '43', playback: true });
    marks.mark({ account: 'a', chat: '1' });
    expect(marks.has('a', '1', '42')).toBe(true);
    expect(marks.has('a', '1', '43')).toBe(false);
    expect(marks.has('a', '2', '42')).toBe(false);
    expect(marks.has('b', '1', '42')).toBe(false);
    expect(marks.size).toBe(1);
    // Read again, it is kept from then.
    now += READ_REACH_MS - 1;
    marks.mark({ account: 'a', chat: '1', id: '42' });
    now += READ_REACH_MS - 1;
    expect(marks.has('a', '1', '42')).toBe(true);
    now += 1;
    expect(marks.has('a', '1', '42')).toBe(false);
    expect(marks.size).toBe(0);
  });

  it('keeps the latest READ_REACH_MAX, the oldest dropped first', () => {
    const marks = new ReadMarks(() => T0);
    for (let i = 0; i <= READ_REACH_MAX; i++)
      marks.mark({ account: 'a', chat: '1', id: String(i) });
    expect(marks.size).toBe(READ_REACH_MAX);
    expect(marks.has('a', '1', '0')).toBe(false);
    expect(marks.has('a', '1', '1')).toBe(true);
    expect(marks.has('a', '1', String(READ_REACH_MAX))).toBe(true);
  });
});

/**
 * ExampleBot's faked account, and `claims`, a node that reads every chat of it and hands its
 * context out; with a chat-out edge to the account naming `#lobby` if `sends`, a dry run if `dry`.
 */
async function run(o: { sends?: boolean; dry?: boolean; reads?: string[] } = {}) {
  const bot = new FakeConnector({ account: ACCOUNT });
  let claims: PluginContext | undefined;
  const heard: string[] = [];
  const graph: GraphInput = {
    version: 2,
    nodes: [
      { id: 'bot', plugin: 'bot', account: ACCOUNT },
      { id: 'claims', plugin: 'claims' },
    ],
    edges: [
      { from: 'bot.chat', to: 'claims.chat', type: 'chat-in', reads: o.reads ?? '*' },
      ...(o.sends === true
        ? [
            {
              from: 'claims.out',
              to: 'bot.chat',
              type: 'chat-out' as const,
              sends: ['#lobby'],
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
          description: 'reacts to what it reads',
          inputs: { chat: { type: 'chat-in' } },
          outputs: { out: { type: 'chat-out', optional: true } },
        },
        create: (ctx) => {
          claims = ctx;
          return {
            ready: () => {
              ctx.connector('chat').onMessage((m) => heard.push(m.id ?? ''));
            },
          };
        },
      }),
    ],
  });
  await kit.start();
  bot.open();
  const ctx = claims as PluginContext;
  return { kit, bot, ctx, heard, chat: ctx.connector('chat') };
}

const sends = (kit: DevKit) =>
  kit.log.records.filter((e) => e.type === 'core.send') as unknown as {
    outcome: string;
    mode: string;
    chat: string;
    text: string;
    reason?: string;
  }[];

describe('a reaction by provenance (D232)', () => {
  it('reacts to a message the node read in a chat no edge names, on the account that read it', async () => {
    const { kit, bot, chat, heard } = await run();
    bot.hear({ chat: '1000000005', id: '42', text: 'proof', time: kit.clock.now(), private: true });
    expect(heard).toEqual(['42']);
    await expect(chat.react({ chat: '1000000005', id: '42' }, '👍')).resolves.toEqual({
      text: '[reaction 👍 to 42]',
      outcome: 'sent',
    });
    expect(bot.sent).toEqual([{ chat: '1000000005', text: '👍', reactedTo: '42' }]);
    expect(sends(kit).at(-1)).toMatchObject({ outcome: 'sent', mode: 'live', chat: '1000000005' });
    await kit.stop();
  });

  it('refuses a message it did not read, one played back, and one read too long ago', async () => {
    const { kit, bot, chat } = await run();
    bot.hear({ chat: '1000000005', id: '42', text: 'old', time: kit.clock.now(), playback: true });
    const refused = (id: string) =>
      expect(chat.react({ chat: '1000000005', id }, '👍')).resolves.toMatchObject({
        outcome: 'refused',
        reason: `claims does not send to 1000000005, nor read that message there in the last 24 h`,
      });
    await refused('42');
    await refused('7');
    // Read, but in another chat.
    bot.hear({ chat: '1000000006', id: '43', text: 'proof', time: kit.clock.now() });
    await refused('43');
    kit.runUntil(T0 + READ_REACH_MS + 1);
    bot.hear({ chat: '1000000005', id: '44', text: 'proof', time: kit.clock.now() });
    kit.runUntil(kit.clock.now() + READ_REACH_MS);
    await refused('44');
    await expect(chat.react({ chat: '1000000005' }, '👍')).resolves.toMatchObject({
      outcome: 'refused',
    });
    expect(bot.sent).toEqual([]);
    await kit.stop();
  });

  it('refuses a message its edge does not deliver, as it never read it', async () => {
    const { kit, bot, chat, heard } = await run({ reads: ['#lobby'] });
    bot.hear({ chat: '1000000005', id: '42', text: 'proof', time: kit.clock.now() });
    expect(heard).toEqual([]);
    await expect(chat.react({ chat: '1000000005', id: '42' }, '👍')).resolves.toMatchObject({
      outcome: 'refused',
    });
    await kit.stop();
  });

  it('goes as a dry run when every chat-out edge of the node to the account is one', async () => {
    const { kit, bot, chat } = await run({ sends: true, dry: true });
    bot.hear({ chat: '1000000005', id: '42', text: 'proof', time: kit.clock.now() });
    await expect(chat.react({ chat: '1000000005', id: '42' }, '👍')).resolves.toMatchObject({
      outcome: 'dry-run',
    });
    expect(bot.sent).toEqual([]);
    expect(sends(kit).at(-1)).toMatchObject({ outcome: 'dry-run', mode: 'dry-run' });
    await kit.stop();
  });

  it('still reaches a chat its chat-out edge names, read or not, live through a live edge', async () => {
    const { kit, bot, chat } = await run({ sends: true });
    await expect(chat.react({ chat: '#lobby', id: '9' }, '✅')).resolves.toMatchObject({
      outcome: 'sent',
    });
    bot.hear({ chat: '1000000005', id: '42', text: 'proof', time: kit.clock.now() });
    kit.runUntil(T0 + 5000);
    await expect(chat.react({ chat: '1000000005', id: '42' }, null)).resolves.toMatchObject({
      outcome: 'sent',
    });
    expect(bot.sent.map((s) => [s.chat, s.text, s.reactedTo])).toEqual([
      ['#lobby', '✅', '9'],
      ['1000000005', '', '42'],
    ]);
    await kit.stop();
  });

  it('keeps every other check: one emoji, and a stopped node', async () => {
    const { kit, bot, chat } = await run();
    bot.hear({ chat: '1000000005', id: '42', text: 'proof', time: kit.clock.now() });
    await expect(chat.react({ chat: '1000000005', id: '42' }, 'nice one')).resolves.toMatchObject({
      outcome: 'refused',
      reason: 'a reaction is one emoji, not "nice one"',
    });
    kit.core.stopNode('claims', 'a safety stop', 'safety');
    await expect(chat.react({ chat: '1000000005', id: '42' }, '👍')).resolves.toMatchObject({
      outcome: 'refused',
    });
    expect(bot.sent).toEqual([]);
    await kit.stop();
  });
});
