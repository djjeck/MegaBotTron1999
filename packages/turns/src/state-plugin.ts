/**
 * The base of the state plugins (docs/bot-os-api.md §5, bot-os.md D72): a game's player state (an
 * inventory, a character sheet), kept by the shell from the events its parsers publish. A game
 * gives `statePlugin` a spec: the state's zod schema (its top-level keys are its **sections**,
 * their `.describe()`s the viewer's labels), the state it starts from, the event types it applies,
 * a pure reducer, and optionally the freshness each event gives the sections it touches and named
 * queries. The shell does the rest:
 *
 * - **Applies** each event of its types, heard live on the bus from the nodes its events edges
 *   bind (required: a parser disabled or stopped makes it inactive, and what requires it, D65),
 *   with the reducer; a reducer that throws, or makes a state its schema refuses, leaves the
 *   state as it was, and the event is recorded as refused (`<id>.refused`), raised as a notice for
 *   the owner (`refused`, bot-os.md D91) and passed.
 * - **Keeps** `{ version, state, updatedAt, cursor, freshness }` in its store (`state`), so that it
 *   survives restarts (P8).
 * - **Resumes from its cursor** (D72): at start it reads the event log after its cursor, applies
 *   what it finds of its types in order, and goes live in the same step, so each event is applied
 *   exactly once across restarts and day files, those published while it was down or stopped
 *   included. A fresh instance reads the whole log, and so does one whose kept state was kept by
 *   another `reducerVersion`. The log's keeping is the core's `foldLog` (bot-os.md D224).
 * - **Announces** each applied event that changed something as `<id>.changed` (the sections whose
 *   value changed, and those whose freshness did), after the state is kept: a crash between the
 *   two announces it again at the next start, so a change is announced at least once, never lost.
 * - **Tells what happened** in the spec's own events (`events`, `announce`: an item gained, a level
 *   reached, D83), for an event applied live and not played back alone: news, never history. Each
 *   is checked against its schema and published after the state is kept, with its event's time;
 *   kept nowhere, so a crash before it loses it, and the catch-up at start makes none.
 * - **Offers** its interface: `state.get({ path? })`, `state.freshness({ section? })` and the
 *   spec's queries, each run on the live state and its answer copied (bot-os.md D227); and its
 *   view, for the node panel's generic viewer and its card's line, from its node's `pin`
 *   (`config.pin`, dotted paths drawn first).
 * - **Keeps a bot's commands' readiness** when its spec says so (`readiness`, bot-os.md D141): a
 *   section `readiness`, reduced from its parser's events by the reusable `ReadinessModel`
 *   (`src/readiness.ts`) before the spec's own reducer sees the state, which may fold more facts
 *   in (a ban); a second input, `parser`, the contract of its parser it hands a player's sends
 *   to; its bot's commands with their mechanics and its bot's name in its manifest (`botCommands`,
 *   `botUsername`, for the editor's checklist, D137); and the player's contract,
 *   `READINESS_MEMBERS`. `readinessPlugin` is such a state with nothing else, for a game with none.
 *
 * It never sends: acquiring a piece of state (a command that makes the bot list an inventory) is
 * the acting nodes' business, through their outbox's queue (§4.6).
 */
import {
  activity,
  type BusEvent,
  counted,
  definePlugin,
  type FoldDoc,
  foldLog,
  type Plugin,
  schemaAtPath,
  type SectionFreshness,
  type StateView,
  summaryOf,
  Tally,
  valueAtPath,
} from '@megabottron1999/core';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  READINESS_CONTRACT,
  READINESS_SECTION,
  type ReadinessInterface,
  ReadinessModel,
  type ReadinessSpec,
  type ReadinessState,
} from '#src/readiness.ts';
import {
  TURN_PARSER_CONTRACT,
  TURN_PARSER_MEMBERS,
  type TurnParserInterface,
} from '#src/turn-parser.ts';

/**
 * What an event says of a section's freshness: a full `snapshot` of it (its deltas counted from
 * zero again), a `delta` known exactly, or an `uncertain` one (an unknown change: a loss the bot
 * did not itemise).
 */
export type Mark = 'snapshot' | 'delta' | 'uncertain';

/**
 * A named query of a state: a pure function of it, offered as a read of its interface. It is handed
 * the live state, never a copy (bot-os.md D227), so it must not change it; its answer is copied
 * for its caller. It runs on its caller's turn of the main thread: keep it cheap, and when callers
 * need a set (every recipe of a player), offer one query that answers for the set rather than one
 * they call per item (docs/plugin-guide.md, rules 2.5 to 2.7).
 */
export interface StateQuery<S> {
  help: string;
  /** Its input, an object whose fields are its arguments; none: it takes none. */
  input?: z.ZodObject;
  output: z.ZodType;
  run(state: S, input: never): unknown;
}

export interface StateSpec<S extends Record<string, unknown>> {
  /** The plugin's id, and its namespace (`<id>.changed`). */
  id: string;
  description: string;
  /**
   * @deprecated Ignored (bot-os.md D166): a plugin's version is its module's. Still accepted, so
   * that a spec that passes it compiles.
   */
  version?: string;
  /**
   * Its reducer's version (bot-os.md D224), 1 by default: bumped when `reduce` changes meaning,
   * so that a state kept by another version is dropped and rebuilt once from the whole log. A
   * state kept before versions counts as this one's.
   */
  reducerVersion?: number;
  /** The state's schema: an object, whose keys are its sections, each `.describe()`d for the viewer. */
  schema: z.ZodObject;
  /** The state a fresh instance starts from. */
  initial: S;
  /**
   * The event types it applies (`quest.inventory`), heard through a required events input per
   * namespace: at least one, or a `readiness`.
   */
  consumes: readonly string[];
  /**
   * The next state, from the state and an event of its types: pure, never changing its arguments.
   * With a `readiness`, it also sees its parser's events (after the readiness section reduced
   * them), and may fold more facts into that section with the model's steps (bot-os.md D141).
   */
  reduce(state: S, event: BusEvent): S;
  /**
   * A bot's commands' readiness, kept in the section `readiness` (bot-os.md D141): its parser and
   * its vocabulary, and the mechanics. Its parser's events are consumed too.
   */
  readiness?: ReadinessSpec | ReadinessModel;
  /**
   * What an event says of the freshness of the sections it touches, from the event and the
   * sections whose value it changed: by default, each changed section a `delta`. A section may be
   * marked without changing (a snapshot that confirms it).
   */
  freshness?(event: BusEvent, changed: readonly string[]): Partial<Record<string, Mark>>;
  /** Named queries, offered beside `get` and `freshness` as reads of its interface. */
  queries?: Record<string, StateQuery<S>>;
  /**
   * Its own events (D83), by name (`gained`: `<id>.gained`), each with its payload's schema,
   * declared beside `<id>.changed`; `changed` and `refused` are its own already.
   */
  events?: Record<string, z.ZodObject>;
  /**
   * What an applied event means, in its own events (D83): pure, from the state before it, the
   * state after it and the event. Called only for news: an event applied live (not one refused,
   * nor one the catch-up at start reads from the log) that is not played back (`playback: true`,
   * derived from a message of history). Each is published once the state is kept, in order, with
   * the event's time; best effort: never kept, never published again after a crash.
   */
  announce?(before: S, after: S, event: BusEvent): readonly Announcement[];
  /**
   * The store's migrations (§4.2, the manifest's `state`), in order, for a kept state whose schema
   * changed: one that does not fit the schema fails the node, with why.
   */
  migrations?: readonly ((...args: never[]) => unknown)[];
}

/** The store's document of the state, and of the last announcement made. */
export const STATE_DOC = 'state';
export const ANNOUNCED_DOC = 'announced';

/** One announcement of a change: `<id>.changed`'s payload. */
export interface Changed {
  /** The sections whose value changed. */
  sections: string[];
  /** The sections whose freshness changed (a snapshot, a delta, an uncertain one). */
  refreshed: string[];
  /** The event applied; none for the sum of a catch-up at start. */
  event?: { type: string; t: number };
}

/** One of the spec's own events (D83): its name (`gained`), and its payload. */
export interface Announcement {
  type: string;
  payload: Record<string, unknown>;
}

/** An announcement of the spec's, checked and waiting: its full type, its payload, its time. */
interface Announced {
  type: string;
  payload: Record<string, unknown>;
  t: number;
}

/** What the store keeps: its fold (bot-os.md D224), and its freshness and announcements. */
interface Kept<S> extends FoldDoc<S> {
  freshness: Record<string, SectionFreshness>;
  /** The number of the last batch of announcements, and those not known announced yet. */
  batch: number;
  unannounced: Changed[];
}

const TYPE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.[a-z][A-Za-z0-9]*$/u;
const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const RESERVED = new Set(['get', 'freshness']);
/** The reads a state with a readiness offers (D141). */
const READINESS_READS = ['ready', 'commands', 'bot'];
const OWN_EVENTS = new Set(['changed', 'refused']);
const EVENT_NAME = /^[a-z][A-Za-z0-9]*$/u;

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/**
 * A query's answer as it crosses to its caller (D227): an object or a list copied, so that a
 * caller that changes it cannot change the live state through it; a plain value as it is.
 */
const answer = (v: unknown): unknown =>
  typeof v === 'object' && v !== null ? structuredClone(v) : v;

const stampSchema = z.object({ t: z.number(), event: z.string() });
const freshnessSchema = z.object({
  snapshot: stampSchema.optional().describe('The last full snapshot of the section'),
  deltas: z.number().describe('Changes since the snapshot'),
  uncertain: z.number().describe('Of them, the uncertain ones'),
  updated: stampSchema.optional().describe('Its last change'),
});

/** The input ports of a state's consumed namespaces: `events`, or `<ns>-events` for several. */
function inputsOf(consumes: readonly string[]) {
  const namespaces = [...new Set(consumes.map((t) => t.slice(0, t.indexOf('.'))))];
  return Object.fromEntries(
    namespaces.map((ns) => [
      namespaces.length === 1 ? 'events' : `${ns}-events`,
      {
        type: 'events' as const,
        namespace: ns,
        // The types it applies (D183): a node that registers none of them brings it nothing.
        types: consumes.filter((t) => t.startsWith(`${ns}.`)),
        help: `The nodes whose ${consumes.filter((t) => t.startsWith(`${ns}.`)).join(', ')} it applies`,
      },
    ])
  );
}

/** A state plugin of a game, from its spec (code a game gives). */
export function statePlugin<S extends Record<string, unknown>>(spec: StateSpec<S>): Plugin {
  const fail = (why: string): never => {
    throw new Error(`state plugin ${spec.id}: ${why}`);
  };
  if (!ID.test(spec.id)) fail('its id is lower-case words and dashes');
  const model =
    spec.readiness === undefined || spec.readiness instanceof ReadinessModel
      ? spec.readiness
      : new ReadinessModel(spec.readiness);
  if (spec.consumes.length === 0 && model === undefined) fail('it consumes no event type');
  if (model !== undefined && Object.hasOwn(spec.schema.shape, READINESS_SECTION))
    fail(`its schema cannot have a section ${READINESS_SECTION}: its readiness is kept there`);
  const consumes = [...new Set([...spec.consumes, ...(model?.consumes ?? [])])];
  const reserved = new Set([...RESERVED, ...(model === undefined ? [] : READINESS_READS)]);
  for (const t of consumes) {
    if (!TYPE.test(t)) fail(`${t} is not an event type, <namespace>.<name>`);
    if (t.startsWith(`${spec.id}.`)) fail(`it cannot consume its own ${t}`);
  }
  for (const q of Object.keys(spec.queries ?? {}))
    if (reserved.has(q)) fail(`a query cannot be named ${q}`);
  const own = Object.entries(spec.events ?? {});
  for (const [name] of own) {
    if (!EVENT_NAME.test(name)) fail(`${name} is not an event's name, as gained`);
    if (OWN_EVENTS.has(name)) fail(`an event cannot be named ${name}`);
  }
  if (spec.announce !== undefined && own.length === 0) fail('it announces, but declares no event');
  const schema =
    model === undefined ? spec.schema : spec.schema.extend({ [READINESS_SECTION]: model.schema });
  const start = (): S =>
    model === undefined
      ? structuredClone(spec.initial)
      : ({ ...structuredClone(spec.initial), [READINESS_SECTION]: model.initial() } as S);
  const initial = schema.safeParse(start());
  if (!initial.success) fail(`its initial state does not fit its schema: ${initial.error.message}`);
  const sections = Object.keys(schema.shape);
  const viewSchema = z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' });
  const ownTypes = new Set(spec.consumes);
  /** The next state: its readiness first, then the spec's reducer, each for its own events. */
  const reduce = (state: S, event: BusEvent): S => {
    let next = state;
    if (model?.consumes.includes(event.type) === true)
      next = {
        ...next,
        [READINESS_SECTION]: model.reduce(next[READINESS_SECTION] as ReadinessState, event),
      };
    return ownTypes.has(event.type) || model !== undefined ? spec.reduce(next, event) : next;
  };
  const config = z.object({
    pin: z
      .array(
        z
          .string()
          .min(1)
          .refine((p) => schemaAtPath(viewSchema, p) !== undefined, 'no such path in the state')
      )
      .default([])
      .describe(
        'Paths of the state (dotted: inventory.items) drawn first in its panel; the first two make the line on its card'
      ),
  });
  const queries = Object.entries(spec.queries ?? {});
  return definePlugin({
    manifest: {
      id: spec.id,
      kinds: ['state'],
      description: spec.description,
      // The events it applied and refused since the last summary, for the owner (bot-os.md D92).
      summary: true,
      games: { registers: [spec.id] },
      // Its bot's commands and name, for the editor's player checklist (D137, D141).
      ...(model === undefined ? {} : { botCommands: model.declared, botUsername: model.bot }),
      events: {
        [`${spec.id}.changed`]: z
          .object({
            sections: z.array(z.string()),
            refreshed: z.array(z.string()),
            event: z.object({ type: z.string(), t: z.number() }).optional(),
          })
          .describe('Its state changed: the sections whose value or freshness did, and the event'),
        ...Object.fromEntries(own.map(([name, schema]) => [`${spec.id}.${name}`, schema])),
      },
      inputs: {
        ...inputsOf(consumes),
        ...(model === undefined
          ? {}
          : {
              parser: {
                type: 'interface' as const,
                kind: 'parser' as const,
                members: TURN_PARSER_MEMBERS,
                contract: TURN_PARSER_CONTRACT,
                bind: { node: model.parser },
                help: `Its parser, ${model.parser}: a player's sends it hands on, whose answers it pairs`,
              },
            }),
      },
      config,
      ...(spec.migrations === undefined ? {} : { state: { migrations: [...spec.migrations] } }),
      interface: {
        state: {
          get: {
            help: 'The state, or the value at a dotted path of it (inventory.items)',
            input: z.object({ path: z.string().optional() }),
            output: z.unknown(),
          },
          freshness: {
            help: `How fresh each section is (${sections.join(', ')}), or one: its last snapshot, the deltas since, the uncertain ones`,
            input: z.object({ section: z.string().optional() }),
            output: z.union([freshnessSchema, z.record(z.string(), freshnessSchema)]),
          },
          ...Object.fromEntries(
            queries.map(([name, q]) => [
              name,
              {
                help: q.help,
                ...(q.input === undefined ? {} : { input: q.input }),
                output: q.output,
              },
            ])
          ),
          ...(model === undefined ? {} : readinessReads(model)),
        },
        ...(model === undefined
          ? {}
          : {
              actions: {
                sent: {
                  help: "A command a player sent (its own, or another's of its account), handed to its parser, which pairs its answer: a turn when it names none",
                  input: READINESS_CONTRACT['actions.sent'].input,
                },
              },
            }),
      },
    },
    create: (ctx) => {
      const pin = (ctx.config as z.output<typeof config>).pin;
      /** The announcements of what was applied since the last save. */
      let pending: Changed[] = [];
      /** The spec's own events of the news applied since the last save (D83): never kept. */
      let news: Announced[] = [];
      /** What the next write keeps as unannounced, announced once it is kept. */
      let out: Changed[] = [];
      /** Each section's freshness: the kept one's, filled once the fold has read its document. */
      const freshness: Record<string, SectionFreshness> = {};
      /** The number of the last batch of announcements kept. */
      let batch = 0;
      /** The events heard live, `applied` or `refused`, for the owner's summary (D92). */
      const tally = new Tally(ctx.clock);
      ctx.summary?.contribute((w) => {
        const applied = tally.count('applied', w);
        const refused = tally.count('refused', w);
        if (applied + refused === 0) return [];
        return activity([
          `${counted(applied, 'event')} applied${refused > 0 ? `, ${refused} refused` : ''}`,
        ]);
      });

      const announce = (changes: readonly Changed[], n: number): void => {
        if (changes.length === 0) return;
        for (const c of changes) ctx.bus.publish(`${spec.id}.changed`, { ...c });
        ctx.store.write(ANNOUNCED_DOC, { batch: n });
      };

      const mark = (section: string, how: Mark, stamp: { t: number; event: string }): void => {
        const f = freshness[section] ?? { deltas: 0, uncertain: 0 };
        freshness[section] =
          how === 'snapshot'
            ? { snapshot: stamp, deltas: 0, uncertain: 0, updated: stamp }
            : {
                ...f,
                deltas: f.deltas + 1,
                uncertain: f.uncertain + (how === 'uncertain' ? 1 : 0),
                updated: stamp,
              };
      };

      /**
       * The next state for one event of its types (the fold moves the cursor past it, and keeps
       * both once the delivery is over, bot-os.md D224): the state itself for an event refused,
       * or one that changes no section.
       */
      const apply = (state: S, event: BusEvent, live: boolean): S => {
        let next: S;
        try {
          next = reduce(state, event);
          const fits = schema.safeParse(next);
          if (!fits.success) throw new Error(`a state its schema refuses: ${fits.error.message}`);
        } catch (e) {
          if (live) tally.add('refused');
          ctx.log.warn(`${event.type} at ${event.t} not applied: ${message(e)}`);
          ctx.record(`${spec.id}.refused`, { event: event.type, at: event.t, reason: message(e) });
          // For the owner's attention (D91): a node that tells them groups these.
          ctx.notice('refused', `${ctx.id} refused ${event.type}: ${message(e)}`, {
            event: event.type,
            at: event.t,
            reason: message(e),
          });
          return state;
        }
        const changed = sections.filter((s) => !isDeepStrictEqual(state[s], next[s]));
        const marks: Partial<Record<string, Mark>> =
          spec.freshness?.(event, changed) ??
          Object.fromEntries(changed.map((s): [string, Mark] => [s, 'delta']));
        const stamp = { t: event.t, event: event.type };
        const refreshed = Object.entries(marks).flatMap(([s, how]) =>
          how === undefined || !sections.includes(s) ? [] : (mark(s, how, stamp), [s])
        );
        if (live) tally.add('applied');
        if (changed.length > 0 || refreshed.length > 0)
          pending.push({ sections: changed, refreshed, event: { type: event.type, t: event.t } });
        if (live && event['playback'] !== true) news.push(...told(state, next, event));
        return changed.length > 0 ? next : state;
      };

      const fold = foldLog<S>(ctx, {
        doc: STATE_DOC,
        types: consumes,
        version: spec.reducerVersion ?? 1,
        init: start,
        apply: (state, event, { live }) => apply(state, event, live),
        check: (kept) => {
          const fits = schema.safeParse(kept);
          if (!fits.success)
            fail(
              `its kept state does not fit its schema (a migration is missing): ${fits.error.message}`
            );
          return kept as S;
        },
        // Keeps the announcements with the state, then announces them once it is kept.
        fields: () => {
          out = pending;
          pending = [];
          if (out.length > 0) batch += 1;
          return { freshness, batch, unannounced: out } satisfies Omit<Kept<S>, keyof FoldDoc<S>>;
        },
        saved: () => {
          announce(out, batch);
          const said = news;
          news = [];
          for (const a of said) ctx.bus.publish(a.type, a.payload, a.t);
        },
        // The catch-up announced as one change, its sections summed (every one, rebuilt: each
        // may differ from the state dropped); it tells nothing of what happened (D83): history,
        // not news.
        caughtUp: () => {
          const applied = pending;
          pending =
            applied.length === 0 && !fold.rebuilt
              ? []
              : [
                  {
                    sections: fold.rebuilt
                      ? [...sections]
                      : [...new Set(applied.flatMap((c) => c.sections))],
                    refreshed: [...new Set(applied.flatMap((c) => c.refreshed))],
                  },
                ];
        },
      });
      const kept = fold.kept as Partial<Kept<S>> | undefined;
      // A state rebuilt from the whole log counts its freshness again; its batches go on counting.
      if (!fold.rebuilt) Object.assign(freshness, kept?.freshness);
      batch = kept?.batch ?? 0;
      const announced = ctx.store.read<{ batch: number }>(ANNOUNCED_DOC)?.batch ?? 0;

      /**
       * The spec's own events for an applied event (D83), each checked against its schema: one
       * not declared, or whose payload its schema refuses, is warned of and dropped, as are all
       * of an event's when `announce` throws; the state stays applied.
       */
      const told = (before: S, after: S, event: BusEvent): Announced[] => {
        if (spec.announce === undefined) return [];
        let made: readonly Announcement[];
        try {
          made = spec.announce(before, after, event);
        } catch (e) {
          ctx.log.warn(`${event.type} at ${event.t} announced nothing: ${message(e)}`);
          return [];
        }
        return made.flatMap((a): Announced[] => {
          const schema = spec.events?.[a.type];
          const checked = schema?.safeParse(a.payload);
          if (checked?.success !== true) {
            const why = checked === undefined ? 'no such event' : checked.error.message;
            ctx.log.warn(`${event.type} at ${event.t}: ${a.type} not announced: ${why}`);
            return [];
          }
          return [
            {
              type: `${spec.id}.${a.type}`,
              payload: checked.data,
              t: event.t,
            },
          ];
        });
      };

      /** The player's contract (D141): the readiness now, and a send handed to its parser. */
      const readiness = (m: ReadinessModel): ReadinessInterface => ({
        state: {
          // Its answer copied, as a query's (D227): it holds parts of the live state.
          ready: () =>
            answer(
              m.ready(fold.state[READINESS_SECTION] as ReadinessState, ctx.clock.now())
            ) as ReturnType<ReadinessModel['ready']>,
          commands: () => structuredClone(m.declared),
          bot: () => m.bot,
        },
        actions: {
          sent: (sent) => ctx.use<TurnParserInterface>('parser').actions.sent(sent),
        },
      });
      const contract = model === undefined ? undefined : readiness(model);
      const view = (): StateView => ({
        schema: viewSchema,
        state: fold.state,
        ...(fold.updatedAt === undefined ? {} : { updatedAt: fold.updatedAt }),
        freshness,
        pin,
      });
      return {
        start() {
          // A crash between keeping the state and announcing its change: announced now.
          if (batch > announced && kept !== undefined) announce(kept.unannounced ?? [], batch);
          fold.start();
        },
        stop() {
          fold.stop();
        },
        interface: {
          state: {
            get: (input: { path?: string } = {}) =>
              structuredClone(valueAtPath(fold.state, input.path)),
            freshness: (input: { section?: string } = {}) =>
              input.section === undefined
                ? structuredClone(freshness)
                : structuredClone(freshness[input.section] ?? { deltas: 0, uncertain: 0 }),
            // Each query runs on the live state, never a copy of it (D227): a state and its queries
            // are one module's code. What crosses to the caller is the answer, copied.
            ...Object.fromEntries(
              queries.map(([name, q]) => [
                name,
                (input?: unknown) => answer(q.run(fold.state, (input ?? {}) as never)),
              ])
            ),
            ...contract?.state,
          },
          ...(contract === undefined ? {} : { actions: contract.actions }),
        },
        view: { read: view, summary: () => summaryOf(view()) },
      };
    },
  });
}

/** The reads of the player's contract (D141), as a manifest declares them. */
function readinessReads(m: ReadinessModel) {
  return {
    ready: {
      help: `Each of @${m.bot}'s commands: ready since when, or held until when and why; its last send, by hand or not, and its last answer`,
      output: READINESS_CONTRACT['state.ready'].output,
    },
    commands: {
      help: `@${m.bot}'s commands, the turn first, each with its aliases and mechanics (D137, D140): a player's defaults`,
      output: READINESS_CONTRACT['state.commands'].output,
    },
    bot: {
      help: `Its bot's username, ${m.bot}: a command addressed to it is /play@${m.bot} (D139)`,
      output: z.string(),
    },
  };
}

/**
 * The generic readiness state (bot-os.md D141): for a game with no state of its own, a state that
 * keeps its bot's commands' readiness alone, from its parser's events and the mechanics given,
 * and offers a player its contract.
 */
export function readinessPlugin(
  spec: ReadinessSpec & { id: string; description?: string }
): Plugin {
  const { id, description, ...readiness } = spec;
  return statePlugin({
    id,
    description:
      description ??
      `When each of @${readiness.parser.bot}'s commands may be played, from its parser's events`,
    schema: z.object({}),
    initial: {},
    consumes: [],
    reduce: (s) => s,
    readiness,
  });
}
