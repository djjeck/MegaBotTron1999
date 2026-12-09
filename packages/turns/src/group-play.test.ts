/**
 * Three bots played in one group by one person (bot-os.md D139, D140): @QuestBot and @DuelBot,
 * whose turn is `/play`, and @LoreBot, whose turn is `/play` with the alias `/quest`, and whose
 * `/boost` (alias `/b`) ends its turn's rest; each bot with its parser, its readiness state (D141)
 * and its player, the players sharing alice's attention and sending in the group. A bare `/play` reaches every bot; `/quest`,
 * or a command addressed to its bot, only that bot. Each player sends a command as the form that
 * plays the most ready turns at once.
 */
import { TELEGRAM_USER } from '@megabottron1999/connectors/plugins/telegram-user.ts';
import {
  type BusEvent,
  type Clock,
  DevKit,
  FakeConnector,
  fakeConnectorPlugin,
  type GraphInput,
} from '@megabottron1999/core';
import { describe, expect, it } from 'vitest';
import {
  ATTENTION,
  attentionPlugin,
  type AttentionStatus,
  DEFAULT_ALERT_S,
} from '#src/attention.ts';
import { ANSWER_POLL_MS, MAX_SENDS_PER_SITTING, PLAYER, playerPlugin } from '#src/player.ts';
import { type Readiness } from '#src/readiness.ts';
import { readinessPlugin, STATE_DOC } from '#src/state-plugin.ts';
import {
  firstInPrivate,
  type Pairing,
  turnParserPlugin,
  type TurnReading,
} from '#src/turn-parser.ts';

const T0 = Date.parse('2026-11-06T12:00:00Z');
const MIN = 60_000;
const GROUP = '-1001000000001';
/** Each bot, its parser's id, its turn's names and its other commands. */
const BOTS = [
  { id: 'quest', bot: 'QuestBot', turn: ['/play'] },
  { id: 'duel', bot: 'DuelBot', turn: ['/play'] },
  { id: 'lore', bot: 'LoreBot', turn: ['/play', '/quest'], boost: ['/boost', '/b'] },
] as const;
type Bot = (typeof BOTS)[number];

/** A bot's vocabulary: its turn, and LoreBot's boost. */
const vocabularyOf = (b: Bot) => ({
  bot: b.bot,
  turnCommands: b.turn,
  ...('boost' in b ? { commands: { '/boost': { aliases: ['/b'] } } } : {}),
});

/**
 * A bot's parser: "Found an apple." rests it 15 minutes, "Too soon: N minutes." N, "Boosted." ends
 * the rest, as the bot says (its effect names the turn by its alias, `/quest`). Paired as `pair`
 * says (D248): by default, `firstInPrivate`, the rule of a bot that replies in its group.
 */
function parser(b: Bot, pair: Pairing = firstInPrivate) {
  return turnParserPlugin({
    id: b.id,
    description: `@${b.bot}'s answers to the owner's turns`,
    ...vocabularyOf(b),
    pair,
    read: (m): TurnReading => {
      if (!m.answers) return undefined;
      if (m.text === 'Found an apple.')
        return { outcome: { kind: 'gain', bot: b.bot }, restMs: 15 * MIN };
      if (m.text === 'Boosted.')
        return {
          outcome: { kind: 'boost', bot: b.bot },
          effects: [{ command: '/quest', clear: true }],
        };
      const soon = /^Too soon: (\d+) minutes\.$/u.exec(m.text);
      if (soon !== null)
        return {
          outcome: { kind: 'nothing', bot: b.bot, reason: 'cooldown' },
          restMs: Number(soon[1]) * MIN,
        };
      return { unread: true };
    },
  });
}

/**
 * A bot's readiness state (D141): LoreBot's boost, once an hour (or every `boostCooldownMin`),
 * ends its turn's rest.
 */
function state(b: Bot, boostCooldownMin = 60) {
  return readinessPlugin({
    id: `${b.id}-ready`,
    parser: { id: b.id, ...vocabularyOf(b) },
    ...('boost' in b
      ? {
          mechanics: {
            '/boost': {
              cooldownMin: boostCooldownMin,
              effects: [{ command: '/quest', clear: true as const }],
            },
          },
        }
      : {}),
  });
}

/**
 * alice's account in the group, where every bot sees every command (admins): each answers, a
 * second later and in reply, a command it takes, bare or addressed to it; in a bot's private chat,
 * that bot alone.
 */
class Group extends FakeConnector {
  private readonly clock: Clock;
  private n = 500;
  readonly rest = new Map<string, number>();
  readonly replies: { bot: string; text: string }[] = [];
  /** The bots that answer in the group with a message of their own, replying to nothing (D248). */
  private readonly standalone: readonly string[];

  constructor(clock: Clock, standalone: readonly string[] = []) {
    super({ account: 'telegram:alice' });
    this.clock = clock;
    this.standalone = standalone;
  }

  deliver(chat: string, text: string): Promise<{ id?: string }> {
    this.send(chat, text);
    const id = String(this.n++);
    this.clock.setTimeout(() => this.answer(chat, text, id), 1000);
    return Promise.resolve({ id });
  }

  /** alice writes `text` by hand: heard as her own, and answered. */
  byHand(chat: string, text: string): void {
    const id = String(this.n++);
    this.hear({ chat, senderUsername: 'alice', own: true, time: this.clock.now(), id, text });
    this.clock.setTimeout(() => this.answer(chat, text, id), 1000);
  }

  private answer(chat: string, text: string, replyTo: string): void {
    const t = this.clock.now();
    const [word = '', to] = text.split('@');
    for (const b of BOTS) {
      if (to !== undefined && to !== b.bot) continue;
      // A bot's private chat: that bot alone answers there.
      if (chat.startsWith('@') && chat !== `@${b.bot}`) continue;
      const boost = 'boost' in b && (b.boost as readonly string[]).includes(word);
      if (!boost && !(b.turn as readonly string[]).includes(word)) continue;
      const until = this.rest.get(b.bot) ?? 0;
      let reply: string;
      if (boost) {
        this.rest.delete(b.bot);
        reply = 'Boosted.';
      } else if (t < until) reply = `Too soon: ${Math.ceil((until - t) / MIN)} minutes.`;
      else {
        this.rest.set(b.bot, t + 15 * MIN);
        reply = 'Found an apple.';
      }
      this.replies.push({ bot: b.bot, text: reply });
      this.hear({
        chat,
        senderUsername: b.bot,
        time: t,
        id: String(this.n++),
        ...(this.standalone.includes(b.bot) && !chat.startsWith('@') ? {} : { replyTo }),
        text: reply,
      });
    }
  }
}

interface RunOptions {
  /** Each player's config, by its parser's id; unset, its turn alone. */
  players?: Partial<Record<Bot['id'], Record<string, unknown>>>;
  attention?: Record<string, unknown>;
  /** The players on another person, `bob`, who never sits down. */
  bob?: Bot['id'][];
  /** alice's attention listens to the group (D138). */
  listen?: boolean;
  /** Each bot resting until then, as its state and the bot know it. */
  resting?: Partial<Record<Bot['id'], number>>;
  /**
   * In @LoreBot's private chat, on LoreBot's state: a player on alice's attention, its config, and
   * a probe on bob's that plays only `/boost` (#96).
   */
  privateChat?: Record<string, unknown>;
  /**
   * The bots that answer in the group with a message of their own (D248), each with its parser's
   * pairing.
   */
  standalone?: Partial<Record<Bot['id'], Pairing>>;
  /** LoreBot's boost held until then, as its state knows it (D249). */
  boostReadyAt?: number;
  /** LoreBot's boost's cooldown, in minutes (60 by default). */
  boostCooldownMin?: number;
}

async function run(o: RunOptions = {}) {
  const steps: BusEvent[] = [];
  const turnOnly = (b: Bot) => ({ commands: [{ command: b.turn[0] }] });
  const kit = new DevKit({
    start: T0,
    documents: Object.fromEntries(
      Object.entries(o.resting ?? {}).map(([id, until]) => [
        `${id}-ready`,
        {
          [STATE_DOC]: {
            state: {
              readiness: {
                commands: {
                  '/play': { readyAt: until, why: 'its rest after a turn' },
                  ...(id === 'lore' && o.boostReadyAt !== undefined
                    ? { '/boost': { readyAt: o.boostReadyAt, why: 'its cooldown' } }
                    : {}),
                },
                holds: {},
              },
            },
            cursor: {},
            freshness: {},
            batch: 0,
            unannounced: [],
          },
        },
      ])
    ),
    graph: (d): GraphInput => ({
      ...d,
      nodes: [
        ...d.nodes.filter((n) => n.id === TELEGRAM_USER),
        ...BOTS.flatMap((b) => [
          { id: b.id, plugin: b.id },
          { id: `${b.id}-ready`, plugin: `${b.id}-ready` },
        ]),
        { id: 'alice', plugin: ATTENTION, config: { seed: 3, skipChance: 0, ...o.attention } },
        { id: 'bob', plugin: ATTENTION, config: { scheduled: false } },
        ...BOTS.map((b) => ({
          id: `${b.id}-player`,
          plugin: PLAYER,
          config: o.players?.[b.id] ?? turnOnly(b),
        })),
        ...(o.privateChat === undefined
          ? []
          : [
              { id: 'lore-private', plugin: PLAYER, config: o.privateChat },
              { id: 'lore-probe', plugin: PLAYER, config: { commands: [{ command: '/boost' }] } },
            ]),
      ],
      edges: [
        ...BOTS.flatMap((b) => [
          {
            from: `${TELEGRAM_USER}.chat`,
            to: `${b.id}.chat`,
            type: 'chat-in' as const,
            reads: [`@${b.bot}`, GROUP],
          },
          { from: `${b.id}.events`, to: `${b.id}-ready.events`, type: 'events' as const },
          { from: `${b.id}.interface`, to: `${b.id}-ready.parser`, type: 'interface' as const },
          {
            from: `${b.id}-ready.interface`,
            to: `${b.id}-player.state`,
            type: 'interface' as const,
          },
          {
            from: `${o.bob?.includes(b.id) === true ? 'bob' : 'alice'}.attention`,
            to: `${b.id}-player.attention`,
            type: 'attention' as const,
          },
          {
            from: `${b.id}-player.chat`,
            to: `${TELEGRAM_USER}.chat`,
            type: 'chat-out' as const,
            sends: [GROUP],
            // Every form of its commands (the editor keeps it to those its checklist allows).
            commands: [...b.turn, ...('boost' in b ? b.boost : [])].flatMap((c) => [
              c,
              `${c}@${b.bot}`,
            ]),
          },
        ]),
        ...(o.privateChat === undefined
          ? []
          : (['lore-private', 'lore-probe'] as const).flatMap((id) => [
              { from: 'lore-ready.interface', to: `${id}.state`, type: 'interface' as const },
              {
                from: `${id === 'lore-probe' ? 'bob' : 'alice'}.attention`,
                to: `${id}.attention`,
                type: 'attention' as const,
              },
              {
                from: `${id}.chat`,
                to: `${TELEGRAM_USER}.chat`,
                type: 'chat-out' as const,
                sends: ['@LoreBot'],
                commands: ['/play', '/quest', '/boost', '/b'],
              },
            ])),
        ...(o.listen === true
          ? [
              {
                from: `${TELEGRAM_USER}.chat`,
                to: 'alice.listen',
                type: 'chat-in' as const,
                reads: [GROUP],
              },
            ]
          : []),
      ],
    }),
    record: (r) => {
      if (r.type === `${PLAYER}.step`) steps.push(r as BusEvent);
    },
  });
  const standalone = o.standalone ?? {};
  const group = new Group(
    kit.clock,
    BOTS.filter((b) => b.id in standalone).map((b) => b.bot)
  );
  for (const [id, until] of Object.entries(o.resting ?? {}))
    group.rest.set(BOTS.find((b) => b.id === id)?.bot as string, until);
  kit.core.register(
    fakeConnectorPlugin(TELEGRAM_USER, group),
    ...BOTS.map((b) => parser(b, standalone[b.id])),
    ...BOTS.map((b) => state(b, o.boostCooldownMin)),
    attentionPlugin(),
    playerPlugin()
  );
  await kit.start();
  group.open();
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };
  const until = async (t: number): Promise<void> => {
    await flush();
    for (let at = kit.clock.nextAt(); at !== undefined && at <= t; at = kit.clock.nextAt()) {
      kit.clock.runNext();
      await flush();
    }
    kit.clock.advanceTo(t);
    await flush();
  };
  const read = <T>(node: string, what: string): T => {
    const r = kit.core.controls.read(node, what);
    return ('value' in r ? r.value : r) as T;
  };
  const ready = (p: Bot['id']) => read<Record<string, Readiness>>(`${p}-ready`, 'ready');
  const turn = (p: Bot['id']) => ready(p)[BOTS.find((b) => b.id === p)?.turn[0] as string];
  /** A player's steps of one kind, each its time and detail. */
  const stepsOf = (player: string, event: string) =>
    steps.filter((e) => e['player'] === player && e['event'] === event);
  const sent = (player: string) => stepsOf(player, 'sent').map((e) => e['detail']);
  const texts = () => group.sent.map((s) => s.text);
  const first = () => read<AttentionStatus>('alice', 'status').next as number;
  return { kit, group, until, read, ready, turn, stepsOf, sent, texts, first };
}

describe('three bots in one group, one person: each command as the form of widest reach (D140)', () => {
  it('all ready: one bare send, every turn held, no second send', async () => {
    const r = await run();
    await r.until(r.first() + 5 * MIN);
    expect(r.group.sent.map((s) => `${s.chat} ${s.text}`)).toEqual([`${GROUP} /play`]);
    expect(r.group.replies).toEqual([
      { bot: 'QuestBot', text: 'Found an apple.' },
      { bot: 'DuelBot', text: 'Found an apple.' },
      { bot: 'LoreBot', text: 'Found an apple.' },
    ]);
    for (const p of ['quest', 'duel', 'lore'] as const)
      expect(r.turn(p)).toMatchObject({ ready: false, sent: { byHand: false } });
    // The alias shares its command's state: one turn, whichever name.
    expect(Object.keys(r.ready('lore'))).toEqual(['/play', '/boost']);
    // One player sent it; the others heard, waited for its answer, and sent nothing.
    expect([...r.sent('quest-player'), ...r.sent('duel-player'), ...r.sent('lore-player')]).toEqual(
      ['/play #500']
    );
    await r.kit.stop();
  });

  it('one ready after a reset ended its rest: its own bare alias, not an addressed form', async () => {
    const r = await run({ players: { lore: {} } });
    await r.until(r.first() + 5 * MIN);
    // The turn for all; LoreBot's boost while its turn rests; its turn again as /quest, which only
    // it declares: on a tie in reach, every bare alias comes before any addressed form.
    expect(r.texts()).toEqual(['/play', '/boost', '/quest']);
    expect(r.group.replies.some((x) => x.text.startsWith('Too soon'))).toBe(false);
    expect(r.ready('lore')['/boost']).toMatchObject({ ready: false });
    await r.kit.stop();
  });

  it('never sends a form its checklist unticked', async () => {
    const r = await run({
      players: {
        lore: {
          commands: [
            { command: '/quest', forms: ['/play', '/play@LoreBot', '/quest@LoreBot'] },
            { command: '/b' },
          ],
        },
      },
    });
    await r.until(r.first() + 5 * MIN);
    expect(r.texts()).toEqual(['/play', '/boost', '/play@LoreBot']);
    await r.kit.stop();
  });

  it('two ready, the third resting: each its own, addressed, never the bare form', async () => {
    const r = await run({ resting: { lore: T0 + 5 * 60 * MIN } });
    await r.until(r.first() + 5 * MIN);
    expect(r.texts()).toEqual(['/play@QuestBot', '/play@DuelBot']);
    expect(r.turn('quest')).toMatchObject({ ready: false });
    expect(r.turn('duel')).toMatchObject({ ready: false });
    expect(r.turn('lore')).toMatchObject({ until: T0 + 5 * 60 * MIN });
    expect(r.group.replies.some((x) => x.text.startsWith('Too soon'))).toBe(false);
    await r.kit.stop();
  });

  it('a player of another person, not in a sitting: the bare form is not allowed', async () => {
    const r = await run({ bob: ['duel'] });
    await r.until(r.first() + 5 * MIN);
    expect(r.texts()).toEqual(['/play@QuestBot', '/quest']);
    expect(r.turn('duel')).toMatchObject({ ready: true });
    await r.kit.stop();
  });

  it('settles: waits for a turn ready 4 s later, and its margin, then one bare send plays all three', async () => {
    // A sitting 3 s after alice writes; each player's first look 4 s after the last's.
    const m = T0 + 10 * MIN;
    const r = await run({
      attention: {
        scheduled: false,
        followsMyPlay: true,
        listen: [GROUP],
        reaction: { minS: 4, maxS: 4, longChance: 0 },
      },
      listen: true,
      // DuelBot rests until 4 s after QuestBot's player's first look.
      resting: { duel: m + 11_000 },
    });
    await r.until(m);
    r.group.byHand(GROUP, 'hello');
    await r.until(m + 5 * MIN);
    expect(r.texts()).toEqual(['/play']);
    expect(r.group.sent).toHaveLength(1);
    const at = r.kit.clock.now();
    expect(at).toBeGreaterThan(m + 11_000);
    // DuelBot's turn ready at 11 s, and 5 s more, its margin (D146).
    for (const p of ['quest', 'duel', 'lore'] as const)
      expect(r.turn(p)).toMatchObject({ ready: false, sent: { t: m + 16_000 } });
    await r.kit.stop();
  });

  it('follows your bare turn by hand in the group: every turn yours, none sent (D129, D138)', async () => {
    const r = await run({
      attention: { scheduled: false, followsMyPlay: true, listen: [GROUP] },
      listen: true,
    });
    await r.until(T0 + 10 * MIN);
    r.group.byHand(GROUP, '/play');
    await r.until(T0 + 20 * MIN);
    expect(r.group.sent).toEqual([]);
    for (const p of ['quest', 'duel', 'lore'] as const)
      expect(r.turn(p)).toMatchObject({ ready: false, sent: { byHand: true } });
    expect(r.read<AttentionStatus>('alice', 'status')).toMatchObject({ byHand: true });
    await r.kit.stop();
  });
});

describe('a player in its bot’s private chat, beside a probe there that plays another command (#96)', () => {
  const sends = (r: Awaited<ReturnType<typeof run>>) =>
    r.group.sent.map((s) => `${s.chat} ${s.text}`);

  it('plays its turn: the probe does not play it, so its form does not reach the probe', async () => {
    const r = await run({
      bob: ['quest', 'duel', 'lore'],
      privateChat: { commands: [{ command: '/play', forms: ['/play'] }] },
    });
    await r.until(r.first() + 5 * MIN);
    expect(sends(r)).toEqual(['@LoreBot /play']);
    expect(r.sent('lore-probe')).toEqual([]);
    await r.kit.stop();
  });

  it('takes the turn a boost in the group freed, which the bare form there may not', async () => {
    const r = await run({
      players: {
        lore: { commands: [{ command: '/play', forms: ['/play'] }, { command: '/boost' }] },
      },
      privateChat: { commands: [{ command: '/play', forms: ['/play'] }] },
    });
    await r.until(r.first() + 10 * MIN);
    // The shared bare turn, the boost while LoreBot rests, then LoreBot's turn alone, in private:
    // a bare `/play` in the group would reach QuestBot and DuelBot, still resting.
    expect(sends(r)).toEqual([`${GROUP} /play`, `${GROUP} /boost`, '@LoreBot /play']);
    expect(r.group.replies.some((x) => x.text.startsWith('Too soon'))).toBe(false);
    await r.kit.stop();
  });
});

describe('a bot that answers in the group with a message of its own, not a reply (D248)', () => {
  /** Pairs a message with the oldest send not answered yet: the bot answers in order. */
  const inOrder: Pairing = (_m, sent) => sent.find((s) => !s.answered);
  /** QuestBot alone ready, answering standalone; its parser paired as `pair` says. */
  const play = async (pair: Pairing) => {
    const r = await run({
      standalone: { quest: pair },
      resting: { duel: T0 + 5 * 60 * MIN, lore: T0 + 5 * 60 * MIN },
    });
    await r.until(r.first() + 5 * MIN);
    const [sent] = r.stepsOf('quest-player', 'sent');
    const unanswered = r.kit.core.notices().filter((n) => n.kind === 'unanswered');
    return { r, sent, unanswered };
  };

  it('its parser pairs it in order: the player reads it at once, and the core tells no unanswered', async () => {
    const { r, sent, unanswered } = await play(inOrder);
    expect(r.texts()).toEqual(['/play@QuestBot']);
    expect(r.group.replies).toEqual([{ bot: 'QuestBot', text: 'Found an apple.' }]);
    // The answer, a second after the send, read at the player's next look: not its 120 s window.
    const read = r.stepsOf('quest-player', 'read');
    expect(read.map((e) => e['detail'])).toEqual(['/play: 15 characters']);
    expect((read[0]?.t as number) - (sent?.t as number)).toBeLessThanOrEqual(ANSWER_POLL_MS);
    expect(r.turn('quest')).toMatchObject({ ready: false, answer: { length: 15 } });
    expect(unanswered).toEqual([]);
    await r.kit.stop();
  });

  it("paired by replies alone, it answers nothing: the player waits its window, the core tells it's unanswered", async () => {
    const { r, unanswered } = await play('replies');
    expect(r.group.replies).toEqual([{ bot: 'QuestBot', text: 'Found an apple.' }]);
    expect(r.stepsOf('quest-player', 'read')).toEqual([]);
    expect(r.turn('quest')).not.toHaveProperty('answer');
    expect(unanswered.map((n) => n.node)).toEqual(['quest-player']);
    await r.kit.stop();
  });
});

describe('an alert sitting: its players keep looking for its window (D249)', () => {
  /** alice, following her own messages in the group, each reaction 4 s. */
  const following = {
    scheduled: false,
    followsMyPlay: true,
    listen: [GROUP],
    reaction: { minS: 4, maxS: 4, longChance: 0 },
  };
  const ALERT = DEFAULT_ALERT_S * 1000;
  const m = T0 + 10 * MIN;

  it('plays a turn another player’s boost freed a minute into the sitting, in that sitting', async () => {
    const r = await run({
      attention: following,
      listen: true,
      bob: ['quest', 'duel'],
      // LoreBot's boost in the group, its cooldown over a minute into the sitting; its turn in
      // private, by another player of alice's, sent as soon as ready (no margin).
      players: { lore: { commands: [{ command: '/boost' }] } },
      privateChat: { commands: [{ command: '/play', forms: ['/play'] }], marginS: 0 },
      resting: { lore: T0 + 5 * 60 * MIN },
      boostReadyAt: m + MIN,
    });
    await r.until(m);
    r.group.byHand(GROUP, 'hello');
    await r.until(m + ALERT + 3 * MIN);
    expect(r.group.sent.map((s) => `${s.chat} ${s.text}`)).toEqual([
      `${GROUP} /boost`,
      '@LoreBot /play',
    ]);
    expect(r.group.replies.some((x) => x.text.startsWith('Too soon'))).toBe(false);
    // One sitting, the one that followed alice's message.
    expect(r.read<AttentionStatus>('alice', 'status')).toMatchObject({ last: m + 3000 });
    const [boost] = r.stepsOf('lore-player', 'sent');
    const [play] = r.stepsOf('lore-private', 'sent');
    // The boost once ready, a minute in; the turn it freed after its answer, and a reaction.
    expect(boost?.t).toBeGreaterThanOrEqual(m + MIN);
    expect((play?.t as number) - (boost?.t as number)).toBeGreaterThanOrEqual(1000 + 4000);
    expect(r.stepsOf('lore-private', 'done').map((e) => e['detail'])).toEqual([
      'sitting #1 done: the alert window is over',
    ]);
    await r.kit.stop();
  });

  it('plays a rest that ends 30 s after a message it followed, each send and answer keeping it open', async () => {
    const r = await run({
      attention: following,
      listen: true,
      bob: ['duel', 'lore'],
      resting: { quest: m + 30_000 },
    });
    const status = () => r.read<AttentionStatus>('alice', 'status');
    await r.until(m);
    expect(status()).not.toHaveProperty('alertUntil');
    expect(status().icon).toBe('eye-closed');
    r.group.byHand(GROUP, 'hello');
    await r.until(m + 3000);
    // Alert from the sitting's start, for its window.
    expect(status()).toMatchObject({ alertUntil: m + 3000 + ALERT, icon: 'eye' });
    const step = async (event: string) => {
      while (r.stepsOf('quest-player', event).length === 0) await r.until(r.kit.clock.now() + 1000);
      return r.stepsOf('quest-player', event)[0]?.t as number;
    };
    const sent = await step('sent');
    expect(r.texts()).toEqual(['/play@QuestBot']);
    // Its rest over, and its margin, then sent within the sitting.
    expect(sent).toBeGreaterThanOrEqual(m + 35_000);
    expect(status().alertUntil).toBe(sent + ALERT);
    const read = await step('read');
    expect(status().alertUntil).toBe(read + ALERT);
    const done = await step('done');
    // Nothing left in flight: over when its window is.
    expect(done).toBe(read + ALERT);
    expect(r.stepsOf('quest-player', 'done')[0]?.['detail']).toBe(
      'sitting #1 done: the alert window is over'
    );
    expect(status()).not.toHaveProperty('alertUntil');
    expect(status().icon).toBe('eye-closed');
    await r.kit.stop();
  });

  it('ends a sitting at its most sends, its window open still', async () => {
    const r = await run({
      // A boost every 6 s: it and the turn free each other forever.
      boostCooldownMin: 0.1,
      bob: ['quest', 'duel'],
      players: { lore: { commands: [{ command: '/play' }, { command: '/boost' }] } },
    });
    await r.until(r.first() + 15 * MIN);
    // The turn and the boost, each freeing the other: the guard ends it.
    expect(r.sent('lore-player')).toHaveLength(MAX_SENDS_PER_SITTING);
    const done = r.stepsOf('lore-player', 'done');
    expect(done.map((e) => e['detail'])).toEqual([
      `sitting #1 done: ${MAX_SENDS_PER_SITTING} sends, the most in one`,
    ]);
    const last = r.stepsOf('lore-player', 'sent').at(-1)?.t as number;
    expect(done[0]?.t).toBeLessThan(last + ALERT);
    await r.kit.stop();
  });
});
