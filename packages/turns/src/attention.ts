/**
 * `attention` (docs/bot-os-api.md §5, bot-os.md D134): a simulated person, one node per person (or
 * per account). It holds, once, what every turn actor held on its own: when the person comes back
 * (a gap between a minimum and a maximum, a chance to forget, nights off in a time zone, a seed:
 * packages/turns/src/sittings.ts), and how fast they act within a sitting (their reaction time:
 * reading an answer, scaled to its length up to a cap, now and then longer). It starts **sittings**, given to
 * the players bound to its `attention` output (bot-os.md D133), so that the bots one person plays
 * share their sittings and gameplay comes in bursts, as a person's does.
 *
 * **Two behaviours, each on its own** (bot-os.md D138): `scheduled`, its own sittings planned from
 * its schedule (off: it plans none); and `followsMyPlay`, a sitting `followDelayS` after any message
 * of the owner's own in a chat it `listen`s to, heard on its `listen` chat-in (there only while
 * `followsMyPlay` is on), so that it types for the owner while they are there. A message during a sitting
 * starts none: its players still in it look again. A sitting that follows counts as the owner's
 * own, so a scheduled one still comes a full gap after it. Both off, the check warns (`warns`).
 *
 * - Its players join it at their start (`AttentionHandle.join`, through `ctx.attention`), each
 *   with how to start a sitting and how to tell the person's last play by hand.
 * - **The owner's own play counts as a sitting by the real person:** when a sitting is due, it
 *   asks each of its players for the latest play by hand its state read (`ready`'s sends marked
 *   `byHand`: a turn, or any other command, from any device); one newer than its last sitting is a
 *   sitting of the person's own, logged `seen`, and the next simulated one is planned a gap after
 *   it, none played now. So the bot plays only once the owner has been away longer than their pace
 *   (D99, D129, now for every bot of the person at once). It asks again once every node has
 *   started (`ready`), so that a restart after the owner played does not play at once.
 * - A sitting due while the person is still busy with the last (a reaction reserved past now) waits
 *   a gap after that.
 * - **An alert window** (bot-os.md D249): each sitting stays open at least `alertS` (a draw between
 *   its `minS` and `maxS`) from its start, as a person keeps glancing at the chat after sitting
 *   down; its players look again meanwhile, so that a command freed during it (another player's
 *   boost, a rest ending) is played in it. Each send and answer read of a player (`keepAlert`),
 *   and the owner's message during it, keep it open at least `minS` from then. Its next sitting is
 *   still planned from the sitting's start.
 * - **Reaction:** a player asks when the person acts next (`react`), after reading `length`
 *   characters; it reserves that moment, so that the players of one person act one after the
 *   other, never in the same second.
 * - Its next sitting is the durable timer `sitting`, kept across restarts (dropped if it came due
 *   more than `SITTING_GRACE_MS` before a start: it plans afresh); its last sitting is kept in its
 *   store (`state`), so a restart never sits sooner.
 * - It plays while its node runs and the instance is on; stopped (its own safety stop, `kill`, or
 *   the owner's), it drops its plan, and its players are inactive with it (a required input).
 *
 * Its read `status` gives its behaviours, its players, its last sitting and its next (not
 * scheduled, `follows your play`), when its alert window ends, and the icon its card draws (an open
 * eye while a sitting is alert, a closed one otherwise, D249), which its node's widget (its
 * next sitting, on its card) and page (Sittings) show (D112). Its action `sitNow` starts a sitting
 * at once, its card's **Wake now** (its quick action, D181). Each step is published as
 * `attention.step`, with its node's id. It knows no game and sends nothing.
 */
import {
  activity,
  counted,
  definePlugin,
  type Inbound,
  inChat,
  type Plugin,
  type PluginContext,
  type Self,
  sentBy,
  type SummaryWindow,
  Tally,
} from '@megabottron1999/core';
import { Rng } from '@megabottron1999/core/rng.ts';
import { z } from 'zod';
import { DEFAULT_SCHEDULE, hash, type Plan, Planner, scheduleProblem } from '#src/sittings.ts';

export const ATTENTION = 'attention';
/** The timer of the next sitting. */
export const SITTING_TIMER = 'sitting';
/** How late a kept sitting may still start after a restart. */
export const SITTING_GRACE_MS = 10 * 60_000;
/** The timer of a sitting that follows the owner's message (D138). */
export const FOLLOW_TIMER = 'follow';
/** How long after the owner's message a sitting that follows it starts, by default. */
export const DEFAULT_FOLLOW_DELAY_S = 3;
/** Its card's icon while a sitting is alert, and otherwise (D249). */
export const ALERT_ICON = 'eye';
export const RESTING_ICON = 'eye-closed';
/** How long a sitting stays alert, by default (D249): the minutes a person keeps glancing. */
export const DEFAULT_ALERT_S = 240;
/** Its next sitting, when it plans none of its own (D138). */
export const FOLLOWS = 'follows your play';
export const NEVER = 'never: neither scheduled nor following your play';

/** A sitting, as its players are given it. */
export interface Sitting {
  /** Its number, one more each sitting of this person. */
  id: number;
  start: number;
  /**
   * It follows the owner's message (D138): the owner may have just sent a command whose answer
   * is not read yet, which its player waits for before it plays.
   */
  follow?: boolean;
}

/** A player, as it joins its person. */
export interface AttentionPlayer {
  /** A sitting starts: it plays what is ready, then waits for the next. */
  sitting(s: Sitting): void;
  /** The person's latest play by hand it knows of (its state's), in ms; none: undefined. */
  lastByHand(): number | undefined;
  /** Whether it is in a sitting still (D138): a message of the owner's starts none then. */
  inSitting(): boolean;
  /**
   * The owner wrote during its sitting (D138): it looks again, waiting first for the answer to
   * their command, if any.
   */
  again(): void;
}

/** What a player has of its person (`ctx.attention`, bot-os.md D133). */
export interface AttentionHandle {
  /** Joins its sittings; the function returned leaves them. */
  join(player: AttentionPlayer): () => void;
  /**
   * Until when its sittings' alert window is open (D249), in ms; none open: a moment past. A player
   * in a sitting with nothing in flight keeps looking until then.
   */
  alertUntil(): number;
  /** A player sent or read an answer (D249): the window stays open at least `minS` from now. */
  keepAlert(): void;
  /**
   * When the person acts next, after reading `length` characters (an answer; none: a glance), as
   * of now, or of `after` if later (a moment awaited, D146): that moment, reserved, so that the
   * next one asked comes after it.
   */
  react(o?: { length?: number; after?: number }): number;
  /**
   * The next sitting planned, if any; when it plans none of its own (D138), what it does instead
   * (`follows your play`, or `never`).
   */
  next(): number | string | undefined;
}

const D = DEFAULT_SCHEDULE;

/** How fast the person acts within a sitting, each field with its default. */
const reactionShape = z
  .object({
    minS: z.number().min(0).default(2).describe('The least seconds before acting, a glance'),
    maxS: z.number().min(0).default(8).describe('The most seconds before acting, a glance'),
    perCharMs: z
      .number()
      .min(0)
      .default(40)
      .describe('Milliseconds more per character of the answer read (40: 25 characters a second)'),
    readMaxS: z
      .number()
      .min(0)
      .default(4)
      .describe(
        'The most seconds reading an answer adds, however long: a person skims a long story they have seen the like of (D146)'
      ),
    longChance: z
      .number()
      .min(0)
      .max(1)
      .default(0.1)
      .describe('The chance that the person takes longer, distracted'),
    longMaxS: z.number().min(0).default(60).describe('The most seconds a longer one adds'),
  })
  .refine((r) => r.maxS >= r.minS, { message: 'maxS must not be under minS', path: ['maxS'] });

/** How long a sitting stays alert (D249), each field with its default. */
const alertShape = z
  .object({
    minS: z
      .number()
      .min(0)
      .default(DEFAULT_ALERT_S)
      .describe(
        'The least seconds a sitting stays open from its start; each send, answer read or message of yours keeps it open this long from then'
      ),
    maxS: z
      .number()
      .min(0)
      .default(DEFAULT_ALERT_S)
      .describe('The most seconds a sitting stays open from its start'),
  })
  .refine((r) => r.maxS >= r.minS, { message: 'maxS must not be under minS', path: ['maxS'] });

/** Shown in the editor only while it plays on its own schedule (D127, D138). */
const scheduleField = (description: string) => ({
  description,
  shownWhen: { scheduled: true },
});

/**
 * An `attention` node's configuration (D138): its two behaviours first, each on its own, then the
 * person's pace and nights (only while `scheduled`), the chats it follows the owner's play in (only
 * while `followsMyPlay`), and their reactions.
 */
export const attentionConfig = z
  .object({
    scheduled: z
      .boolean()
      .default(true)
      .describe(
        'Plays on its own schedule: sittings planned from the gaps, the nights and the time zone below. Off, it plans none'
      ),
    followsMyPlay: z
      .boolean()
      .default(false)
      .describe(
        'Follows your play: any message you send in the chats it listens to starts a sitting, a few seconds later, in which it plays what is ready for you'
      ),
    listen: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .meta({
        description:
          'The chats it listens to for your messages, picked among those of the account its listen edge reads (your own Telegram account)',
        shownWhen: { followsMyPlay: true },
      }),
    followDelayS: z
      .number()
      .min(0)
      .default(DEFAULT_FOLLOW_DELAY_S)
      .meta({
        description:
          'How many seconds after your message it starts the sitting, so that your own typing wins a race',
        shownWhen: { followsMyPlay: true },
      }),
    minGapMin: z
      .number()
      .default(D.minGapMin)
      .meta(scheduleField('The shortest interval between two sittings, in minutes (1 at least)')),
    maxGapMin: z
      .number()
      .default(D.maxGapMin)
      .meta(
        scheduleField('The longest interval between two sittings, in minutes, not under minGapMin')
      ),
    skipChance: z
      .number()
      .default(D.skipChance)
      .meta(scheduleField('The chance that a sitting is forgotten, from 0 to under 1')),
    wake: z
      .string()
      .default(D.wake)
      .meta(
        scheduleField(
          'When they wake up, HH:MM on the clock of timeZone: no sitting from bedtime until then'
        )
      ),
    bedtime: z
      .string()
      .default(D.bedtime)
      .meta(
        scheduleField(
          'When they go to sleep, HH:MM on the clock of timeZone, not equal to wake; a wake earlier than it is the next morning (wake 07:00, bedtime 23:00)'
        )
      ),
    jitterMin: z
      .number()
      .default(D.jitterMin)
      .meta(scheduleField('How far wake and bedtime may each move, either way, in minutes')),
    wakeDelayMaxMin: z
      .number()
      .default(D.wakeDelayMaxMin)
      .meta(scheduleField('The most extra minutes after waking before the first sitting')),
    timeZone: z
      .string()
      .default(D.timeZone)
      .meta(scheduleField('The time zone of wake and bedtime, an IANA name such as Europe/Rome')),
    reaction: reactionShape
      .default(() => reactionShape.parse({}))
      .describe('How fast they act within a sitting'),
    alertS: alertShape
      .default(() => alertShape.parse({}))
      .describe(
        'How long a sitting stays alert: its players keep looking, as a person keeps glancing at the chat, so that a command ready meanwhile is played in it'
      ),
    seed: z
      .number()
      .int()
      .optional()
      .describe('The seed of its draws; unset, drawn from the clock and its id'),
  })
  .superRefine((c, ctx) => {
    // The schedule's check applies only to a schedule it keeps.
    const problem = c.scheduled ? scheduleProblem(c) : undefined;
    if (problem !== undefined) ctx.addIssue({ code: 'custom', message: problem });
    if (c.followsMyPlay && c.listen === undefined)
      ctx.addIssue({
        code: 'custom',
        message: 'followsMyPlay needs the chats it listens to (listen)',
        path: ['listen'],
      });
    if (!c.followsMyPlay && c.listen !== undefined)
      ctx.addIssue({
        code: 'custom',
        message: 'listen applies only with followsMyPlay',
        path: ['listen'],
      });
  });
export type AttentionConfig = z.output<typeof attentionConfig>;

/**
 * What it keeps: its last sitting (the person's by hand too), the last one's number, and until when
 * its alert window is open (D249).
 */
export interface AttentionState {
  last?: { t: number; byHand: boolean };
  sittings?: number;
  alertUntil?: number;
}

export interface AttentionStatus {
  /** Its behaviours (D138): `scheduled`, `follows your play`, both, or `never plays`. */
  mode: string;
  players: number;
  last?: number;
  byHand?: boolean;
  next?: number | string;
  /** When its alert window ends, while it is open (D249). */
  alertUntil?: number;
  /** The icon its card draws (D249): an open eye while a sitting is alert, else a closed one. */
  icon: string;
}

const stepSchema = z.object({
  attention: z.string(),
  event: z.enum(['planned', 'sitting', 'seen', 'busy', 'heard', 'stopped']),
  detail: z.string(),
});
export type AttentionStep = z.infer<typeof stepSchema>;

/** Its routine steps (D204): `debug`, out of the log unless its node is followed closely. */
const ROUTINE_STEPS: ReadonlySet<AttentionStep['event']> = new Set(['planned', 'busy', 'sitting']);

const clock = (t: number) => new Date(t).toISOString().slice(11, 16);

/** The `attention` plugin, one node per person. */
export function attentionPlugin(): Plugin {
  return definePlugin({
    manifest: {
      id: ATTENTION,
      // A person, not a player: it sends nothing, its players do (D179).
      kinds: ['attention'],
      description:
        'A simulated person: when they sit down to play, how fast they act, for the players bound to it',
      config: attentionConfig,
      // The chats it follows the owner's play in, picked among its listen edge's account's (D96),
      // written on that edge's reads (D97).
      configChats: [{ key: 'listen', input: 'listen' }],
      warns: (config) =>
        config['scheduled'] === false && config['followsMyPlay'] !== true
          ? ['it never plays: neither scheduled nor following your play']
          : [],
      summary: true,
      games: { registers: [ATTENTION] },
      events: {
        [`${ATTENTION}.step`]: stepSchema.describe(
          "A step of its plan: a sitting planned, started, seen played by hand, put off while busy, a message of the owner's heard, or its stop"
        ),
      },
      inputs: {
        // There only while it follows the owner's play (D138): then required, so the check
        // refuses one not wired; the editor draws it as soon as followsMyPlay is ticked, so that
        // its listen chats are picked among its edge's account's. Of the owner's own account
        // (network telegram, as a player's chat-out): only there are the owner's messages their
        // own; a bot's account never hears one, so the check refuses its edge.
        listen: {
          type: 'chat-in',
          network: 'telegram',
          when: { config: 'followsMyPlay' },
          help: 'With followsMyPlay: your own account, whose messages in the chats it listens to start a sitting',
        },
      },
      outputs: {
        attention: {
          type: 'attention',
          help: 'Its sittings and its pace, for each player bound to it: one person, many bots',
        },
      },
      interface: {
        state: {
          status: {
            help: 'Its behaviours, its players, and its last and next sitting',
            output: z.object({
              mode: z.string().describe('Mode'),
              players: z.number().describe('Players'),
              last: z.number().optional().describe('Last sitting'),
              byHand: z.boolean().optional().describe('By hand'),
              next: z.union([z.number(), z.string()]).optional().describe('Next sitting'),
              alertUntil: z.number().optional().describe('Alert until'),
              icon: z
                .string()
                .describe(
                  'The icon its card draws: an open eye while a sitting is alert, a closed one otherwise'
                ),
            }),
          },
        },
        actions: {
          sitNow: {
            help: 'Starts a sitting now, as if the person sat down: its players play what is ready (in a sitting already, they look again); its next planned sitting comes a gap after it',
            input: z.object({}),
            output: z.object({
              started: z.boolean().describe('Started'),
              detail: z.string().describe('What it did'),
            }),
          },
        },
      },
      // Wake now, on its card (D181): the owner's most frequent call on a person.
      quickActions: [{ action: 'sitNow', label: 'Wake now', icon: 'wake' }],
      // Its next sitting on its card (D112); its page moved into a view (`attention-view`, D177).
      widget: { show: 'until', read: 'status', path: 'next' },
    },
    create: (ctx) => new Attention(ctx).instance(),
  });
}

/** The attention's view (bot-os.md D177): what its page showed, at `/v/<path>/`, one per person. */
export const ATTENTION_VIEW = 'attention-view';

/**
 * A simulated person's sittings as a view (D170, D177): its mode, its players and whether it plays
 * by hand, and its last and next sitting, of the attention node wired to its input.
 */
export function attentionViewPlugin(): Plugin {
  return definePlugin({
    manifest: {
      id: ATTENTION_VIEW,
      kinds: ['view'],
      description: 'A person’s sittings: their mode, players, and last and next sitting',
      inputs: {
        person: {
          type: 'interface',
          plugin: ATTENTION,
          optional: true,
          help: 'The person it shows',
        },
      },
      view: {
        title: 'Sittings',
        sections: [
          {
            show: 'keyValue',
            from: 'person',
            read: 'status',
            label: 'Person',
            fields: ['mode', 'players', 'byHand'],
          },
          {
            show: 'grid',
            columns: 2,
            sections: [
              { show: 'until', from: 'person', read: 'status', path: 'last' },
              { show: 'until', from: 'person', read: 'status', path: 'next' },
            ],
          },
        ],
      },
    },
    create: () => ({}),
  });
}

/** One person: its plan, its players, and its hooks. */
class Attention {
  private readonly ctx: PluginContext;
  private readonly c: AttentionConfig;
  private readonly planner: Planner;
  private readonly rng: Rng;
  /** Its alert windows' draws (D249), apart, so that its reactions draw as before. */
  private readonly alertRng: Rng;
  private readonly players = new Map<string, AttentionPlayer>();
  private last: AttentionState['last'];
  private sittings: number;
  private plan: Plan | undefined;
  /** Until when the person is busy: the last reaction reserved. */
  private busyUntil = 0;
  /** Until when its sittings' alert window is open (D249), kept across a restart. */
  private alertUntil: number;
  private stopped = false;
  /** Its sittings by how they went (`sat`, `by hand`), for the summary. */
  private readonly tally: Tally;

  constructor(ctx: PluginContext) {
    this.ctx = ctx;
    this.c = ctx.config as AttentionConfig;
    const seed = this.c.seed ?? (ctx.clock.now() ^ hash(ctx.id)) >>> 0;
    this.rng = new Rng(seed);
    this.alertRng = new Rng(seed ^ 0x2545f491);
    // Its nights drawn from their date and its id: a restart keeps them.
    this.planner = new Planner(this.c, new Rng(seed ^ 0x5bd1e995), ctx.id);
    const kept = ctx.store.read<AttentionState>('state');
    this.last = kept?.last;
    this.sittings = kept?.sittings ?? 0;
    this.alertUntil = kept?.alertUntil ?? 0;
    this.tally = new Tally(ctx.clock);
    this.plan = ctx.scheduler.get(SITTING_TIMER)?.payload as Plan | undefined;
  }

  instance() {
    return {
      start: () => {
        this.ctx.summary?.contribute((w) => activity(this.summaryLines(w)));
        if (this.c.followsMyPlay && this.c.listen !== undefined) {
          const listen = this.ctx.connector('listen');
          listen.onMessage((m) => this.heard(m, { name: listen.self(), id: listen.selfId() }));
        }
        this.settle();
      },
      // Every player has joined: the owner's play while it was down counts.
      ready: () => {
        if (this.byHand() && this.plan !== undefined) this.replan();
      },
      onTimer: (name: string) => {
        if (name === SITTING_TIMER) this.due();
        if (name === FOLLOW_TIMER) this.follow();
      },
      pause: (reason: string) => {
        this.stopped = true;
        this.ctx.scheduler.cancel(FOLLOW_TIMER);
        this.closeAlert();
        this.drop(`stopped: ${reason}`);
      },
      off: () => {
        this.ctx.scheduler.cancel(FOLLOW_TIMER);
        this.closeAlert();
        this.drop('the bot is off');
      },
      on: () => {
        this.settle();
        const next = this.next();
        return next === undefined
          ? undefined
          : `${this.ctx.id}: ${typeof next === 'number' ? `next sitting ${clock(next)} UTC` : next}`;
      },
      kill: () => {
        this.ctx.stop('safety stop');
        return `${this.ctx.id}: stopped`;
      },
      attention: (node: string): AttentionHandle => ({
        join: (player) => {
          this.players.set(node, player);
          return () => {
            if (this.players.get(node) === player) this.players.delete(node);
          };
        },
        alertUntil: () => this.alertUntil,
        keepAlert: () => this.keepAlert(),
        react: (o = {}) => this.react(o.length ?? 0, o.after),
        next: () => this.next(),
      }),
      interface: {
        state: { status: () => this.status() },
        actions: { sitNow: () => this.sitNow() },
      },
    };
  }

  /**
   * A sitting now, at the owner's call (D181's Wake now): its players play what is ready, or look
   * again when in one already; the next planned sitting comes a full gap after it. None while it is
   * stopped or the bot is off.
   */
  private sitNow(): { started: boolean; detail: string } {
    if (!this.playing())
      return { started: false, detail: 'not playing: it is stopped, or the bot is off' };
    if (this.inSitting()) {
      this.step('heard', 'woken by the owner in a sitting: its players look again');
      this.keepAlert();
      for (const p of [...this.players.values()]) if (p.inSitting()) p.again();
      return { started: false, detail: 'in a sitting already: its players look again' };
    }
    this.ctx.scheduler.cancel(FOLLOW_TIMER);
    const now = this.ctx.clock.now();
    this.sittings++;
    this.alert(now);
    this.remember({ t: now, byHand: false });
    this.tally.add('sat');
    const sitting: Sitting = { id: this.sittings, start: now };
    const detail = `#${sitting.id}, ${counted(this.players.size, 'player')}, woken by the owner`;
    this.step('sitting', detail);
    for (const p of [...this.players.values()]) p.sitting(sitting);
    if (this.playing() && this.c.scheduled) this.replan();
    return { started: true, detail: `sitting ${detail}` };
  }

  private status(): AttentionStatus {
    const next = this.next();
    const open = this.playing() && this.alertUntil > this.ctx.clock.now();
    // Alert while its window is open, or while a player of the sitting has something in flight.
    const alert = open || (this.playing() && this.inSitting());
    return {
      mode: this.mode(),
      players: this.players.size,
      ...(this.last === undefined ? {} : { last: this.last.t, byHand: this.last.byHand }),
      ...(next === undefined ? {} : { next }),
      ...(open ? { alertUntil: this.alertUntil } : {}),
      icon: alert ? ALERT_ICON : RESTING_ICON,
    };
  }

  /**
   * A sitting starts at `now` (D249): its alert window, drawn between `alertS`'s `minS` and
   * `maxS`, never shortening one still open.
   */
  private alert(now: number): void {
    const a = this.c.alertS;
    const ms = Math.round((a.minS + this.alertRng.next() * (a.maxS - a.minS)) * 1000);
    this.alertUntil = Math.max(this.alertUntil, now + ms);
  }

  /** A send, an answer read, or the owner's message in a sitting: open `minS` more from now. */
  private keepAlert(): void {
    const until = this.ctx.clock.now() + Math.round(this.c.alertS.minS * 1000);
    if (until <= this.alertUntil) return;
    this.alertUntil = until;
    this.keep();
  }

  /** Stopped, or the bot off: no window open (D249). */
  private closeAlert(): void {
    if (this.alertUntil === 0) return;
    this.alertUntil = 0;
    this.keep();
  }

  /** Its behaviours, in words (D138). */
  private mode(): string {
    const modes = [
      ...(this.c.scheduled ? ['scheduled'] : []),
      ...(this.c.followsMyPlay ? [FOLLOWS] : []),
    ];
    return modes.length === 0 ? 'never plays' : modes.join(', ');
  }

  /**
   * Its next sitting: the one planned; when it plans none of its own, what it does instead, while
   * it plays (D138).
   */
  private next(): number | string | undefined {
    if (this.c.scheduled || !this.playing()) return this.plan?.at;
    return this.c.followsMyPlay ? FOLLOWS : NEVER;
  }

  private playing(): boolean {
    return !this.stopped && !this.ctx.off();
  }

  private settle(): void {
    if (!this.playing()) this.drop('stopped');
    else if (!this.c.scheduled) this.drop('not scheduled');
    else if (this.plan === undefined) this.replan();
  }

  /**
   * A message heard on its listen edge (D138): the owner's own, live, in a chat it listens to,
   * starts a sitting `followDelayS` later; during a sitting, its players look again instead; while
   * one is about to start, nothing more.
   */
  private heard(m: Inbound, self: Self): void {
    // The owner's own: as the connector marks it, else by the account's id or name (D167).
    const own =
      m.own === true ||
      (self.id !== undefined && m.senderId === self.id) ||
      (self.name !== undefined && sentBy(m, self.name));
    if (!own || m.playback || !this.playing()) return;
    if (!(this.c.listen ?? []).some((c) => inChat(m, c))) return;
    if (this.inSitting()) {
      this.step('heard', 'a message of yours: its players look again');
      this.keepAlert();
      for (const p of [...this.players.values()]) if (p.inSitting()) p.again();
      return;
    }
    if (this.ctx.scheduler.get(FOLLOW_TIMER) !== undefined) return;
    const at = this.ctx.clock.now() + this.c.followDelayS * 1000;
    this.ctx.scheduler.at(FOLLOW_TIMER, at, { late: 'fire', graceMs: SITTING_GRACE_MS });
    this.step('heard', `a message of yours: a sitting at ${clock(at)} UTC`);
  }

  private inSitting(): boolean {
    return [...this.players.values()].some((p) => p.inSitting());
  }

  /**
   * A sitting following the owner's message (D138): their own sitting, which the bot plays for
   * them, so the next planned one comes a full gap after it.
   */
  private follow(): void {
    if (!this.playing()) return;
    if (this.inSitting()) {
      this.keepAlert();
      for (const p of [...this.players.values()]) if (p.inSitting()) p.again();
      return;
    }
    const now = this.ctx.clock.now();
    this.sittings++;
    this.alert(now);
    this.remember({ t: now, byHand: true });
    this.tally.add('followed');
    const sitting: Sitting = { id: this.sittings, start: now, follow: true };
    this.step('sitting', `#${sitting.id}, ${counted(this.players.size, 'player')}, following you`);
    for (const p of [...this.players.values()]) p.sitting(sitting);
    if (this.playing() && this.c.scheduled) this.replan();
  }

  /**
   * The person's next reaction, after reading `length` characters, from now or `after` if later:
   * reserved.
   */
  private react(length: number, after?: number): number {
    const r = this.c.reaction;
    const reading = Math.min(length * r.perCharMs, r.readMaxS * 1000);
    let ms = (r.minS + this.rng.next() * (r.maxS - r.minS)) * 1000 + reading;
    if (this.rng.chance(r.longChance)) ms += this.rng.next() * r.longMaxS * 1000;
    const at = Math.max(this.ctx.clock.now(), after ?? 0, this.busyUntil) + Math.round(ms);
    this.busyUntil = at;
    return at;
  }

  /**
   * The owner's latest play by hand, as its players' states read it, if newer than its last
   * sitting: a sitting of the real person's, kept as its last. Whether there was one.
   */
  private byHand(): boolean {
    let latest: number | undefined;
    for (const p of this.players.values()) {
      const t = p.lastByHand();
      if (t !== undefined && (latest === undefined || t > latest)) latest = t;
    }
    if (latest === undefined || (this.last !== undefined && latest <= this.last.t)) return false;
    this.remember({ t: latest, byHand: true });
    this.tally.add('by hand');
    this.step('seen', `played by hand at ${clock(latest)}`);
    return true;
  }

  /** Plans from the last sitting; one "at once" comes a few minutes later instead. */
  private replan(from = this.last?.t): void {
    const now = this.ctx.clock.now();
    const plan = this.planner.next(from, now);
    this.setPlan(plan.at <= now ? this.planner.after(now) : plan);
  }

  private drop(why: string): void {
    if (this.plan === undefined) return;
    this.plan = undefined;
    this.ctx.scheduler.cancel(SITTING_TIMER);
    this.step('stopped', `plan dropped: ${why}`);
  }

  private setPlan(plan: Plan, event: 'planned' | 'busy' = 'planned'): void {
    this.plan = plan;
    this.ctx.scheduler.at(SITTING_TIMER, plan.at, {
      payload: plan,
      late: 'fire',
      graceMs: SITTING_GRACE_MS,
    });
    const notes = [
      ...(event === 'busy' ? ['still busy'] : []),
      ...(plan.skipped > 0
        ? [`${plan.skipped} sitting${plan.skipped > 1 ? 's' : ''} forgotten`]
        : []),
      ...(plan.afterSleep ? ['after the night'] : []),
    ];
    this.step(event, `${clock(plan.at)} UTC${notes.length > 0 ? ` (${notes.join(', ')})` : ''}`);
  }

  /** A sitting is due: the owner's own play puts it off, a busy person too; else it starts. */
  private due(): void {
    this.plan = undefined;
    if (!this.playing() || !this.c.scheduled) return;
    if (this.byHand()) {
      this.replan();
      return;
    }
    const now = this.ctx.clock.now();
    if (this.busyUntil > now) {
      const plan = this.planner.next(this.busyUntil, now);
      this.setPlan(plan.at <= now ? this.planner.after(now) : plan, 'busy');
      return;
    }
    this.sittings++;
    this.alert(now);
    this.remember({ t: now, byHand: false });
    this.tally.add('sat');
    const sitting: Sitting = { id: this.sittings, start: now };
    this.step('sitting', `#${sitting.id}, ${counted(this.players.size, 'player')}`);
    for (const p of [...this.players.values()]) p.sitting(sitting);
    if (this.playing()) this.replan();
  }

  private remember(last: NonNullable<AttentionState['last']>): void {
    this.last = last;
    this.keep();
  }

  private keep(): void {
    this.ctx.store.write('state', {
      ...(this.last === undefined ? {} : { last: this.last }),
      sittings: this.sittings,
      ...(this.alertUntil === 0 ? {} : { alertUntil: this.alertUntil }),
    } satisfies AttentionState);
  }

  /**
   * Its sittings in a summary's window: `5 sittings (2 following you), 2 by hand`; none, nothing.
   */
  private summaryLines(w: SummaryWindow): string[] {
    const sat = this.tally.count('sat', w);
    const followed = this.tally.count('followed', w);
    const hand = this.tally.count('by hand', w);
    if (sat === 0 && followed === 0 && hand === 0) return [];
    return [
      [
        `${counted(sat + followed, 'sitting')}${followed > 0 ? ` (${followed} following you)` : ''}`,
        ...(hand > 0 ? [`${hand} by hand`] : []),
      ].join(', '),
    ];
  }

  /**
   * A step, published and printed at its level (bot-os.md D204): a sitting planned, put off or
   * started is routine, `debug`, kept and printed only while its node is followed closely; one seen
   * played by hand, a message of the owner's heard and the plan dropped are `info`.
   */
  private step(event: AttentionStep['event'], detail: string): void {
    const level = ROUTINE_STEPS.has(event) ? 'debug' : 'info';
    this.ctx.bus.publish(
      `${ATTENTION}.step`,
      { attention: this.ctx.id, event, detail } satisfies AttentionStep,
      { level }
    );
    if (level === 'debug') this.ctx.log.debug(`${event}: ${detail}`);
    else this.ctx.log.info(`${event}: ${detail}`);
  }
}
