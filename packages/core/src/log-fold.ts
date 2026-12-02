/**
 * A fold of the event log kept in the store (bot-os-api.md §4.4, bot-os.md D224): state derived
 * from the log, as D72's state plugins keep theirs, for any plugin. A plugin gives the event types
 * it folds, a pure `apply(state, event)`, the state it starts from and its version; the fold keeps
 * `{ version, state, cursor, updatedAt }` in one document of its store and:
 *
 * - **resumes from its cursor**: at `start` it subscribes and reads the log after its cursor
 *   (`ctx.events.after`) in one synchronous step, so each event is applied exactly once across
 *   restarts, those published while it was down included; a live event behind the catch-up (one
 *   the log read already) is passed;
 * - **keeps state and cursor together**, once a delivery is over (a microtask): an event published
 *   while another is delivered reaches it first, so its cursor may pass one not applied yet until
 *   the delivery ends; a crash before the write loses nothing, the next start reads it again;
 * - **rebuilds once** from the whole log when its kept document's version is not its own (its
 *   reducer changed meaning); a document with no version (kept before versions) counts as its own;
 * - **answers from memory**: `state` is what it holds now, for reads that answer at once (D176).
 *
 * It never reads the whole log but for that rebuild, or for a document it does not find.
 */
import { isDeepStrictEqual } from 'node:util';
import { type BusEvent, type BusHandle } from './bus.ts';
import { behind, type LogCursor, type LogPosition } from './event-log.ts';
import { type PluginContext } from './plugin.ts';

/** What a fold keeps: one document of its plugin's store. */
export interface FoldDoc<S> {
  /** Its reducer's version; none in a document kept before versions (its plugin's own, then). */
  version?: number;
  state: S;
  /** How far into each day file of the log it has read (bot-os.md D72). */
  cursor: LogCursor;
  /** When its state last changed (ms, its clock): for display and freshness, never to reconcile. */
  updatedAt?: number;
}

/** How an event reaches `apply`: live from the bus, or read from the log at `start`. */
export interface FoldDelivery {
  /** Heard live; false for one the catch-up at start read from the log. */
  live: boolean;
  /** Where the log put it; undefined without a log. */
  at: LogPosition | undefined;
}

export interface FoldSpec<S> {
  /** Its document in the store (`state`, `tallies`). */
  doc: string;
  /**
   * The event types it folds (`quest.gain`), or whole namespaces (`quest`): read back from the
   * log, and heard on the bus, as the plugin may read and hear them (its events inputs, §4.4).
   */
  types: readonly string[];
  /**
   * Its reducer's version, 1 by default: bumped when `apply` changes meaning, so that a document
   * kept by another version is dropped and rebuilt once from the whole log.
   */
  version?: number;
  /** The state it starts from, fresh or rebuilt: a new value at each call. */
  init(): S;
  /**
   * The next state, from the state and an event of its types: pure, never changing its arguments.
   * It returns `state` itself for an event that changes nothing (`updatedAt` stays). A throw is
   * the plugin's to catch: one that escapes is the bus's (logged, the event passed live) or fails
   * the start.
   */
  apply(state: S, event: BusEvent, delivery: FoldDelivery): S;
  /**
   * Checks a kept state (its schema's parse), returning it as `S`, or throwing why it cannot be
   * (a migration missing): the throw fails the fold's creation, and with it its node's.
   */
  check?(state: unknown): S;
  /**
   * More fields kept in the same document, beside the fold's own: called at each write, just
   * before it (a plugin may take what it has pending there, and act on it in `saved`).
   */
  fields?(): Record<string, unknown>;
  /** At `start`, after the catch-up and before its write: how many events it read. */
  caughtUp?(events: number): void;
  /** After each write of the document. */
  saved?(): void;
}

export interface LogFold<S> {
  /** The state now, from memory. */
  readonly state: S;
  /** When the state last changed (ms), if ever. */
  readonly updatedAt: number | undefined;
  /** How far into the log it has applied. */
  readonly cursor: LogCursor;
  /**
   * The document found at creation, as kept (of any version, with the plugin's own `fields`), or
   * undefined for none.
   */
  readonly kept: (FoldDoc<unknown> & Record<string, unknown>) | undefined;
  /** Whether the kept document was of another version: dropped, and rebuilt at `start`. */
  readonly rebuilt: boolean;
  /** Subscribes and catches up in one step, then writes; call it from its plugin's `start`. */
  start(): void;
  /** Stops hearing the bus and writes what is pending; call it from its plugin's `stop`. */
  stop(): void;
}

/** What a fold uses of its plugin's context (`ctx` itself). */
export interface FoldContext {
  readonly store: Pick<PluginContext['store'], 'read' | 'write'>;
  readonly events: Pick<PluginContext['events'], 'after'>;
  readonly bus: Pick<BusHandle, 'subscribe'>;
  readonly clock: Pick<PluginContext['clock'], 'now'>;
  readonly log: Pick<PluginContext['log'], 'info'>;
}

/** Whether an event's type is one of `types`, a type or a whole namespace. */
const folds = (types: readonly string[], type: string): boolean =>
  types.some((t) => t === type || type.startsWith(`${t}.`));

/** A fold of the log over `spec.types`, kept in `spec.doc` (create it in its plugin's `create`). */
export function foldLog<S>(ctx: FoldContext, spec: FoldSpec<S>): LogFold<S> {
  const version = spec.version ?? 1;
  if (!Number.isInteger(version) || version < 1)
    throw new Error(`fold ${spec.doc}: its version is a whole number from 1`);
  if (spec.types.length === 0) throw new Error(`fold ${spec.doc}: it folds no event type`);
  const found = ctx.store.read<FoldDoc<unknown> & Record<string, unknown>>(spec.doc);
  const rebuilt = found?.version !== undefined && found.version !== version;
  const kept = rebuilt ? undefined : found;
  if (rebuilt)
    ctx.log.info(
      `${spec.doc}: kept by version ${found.version}, rebuilt by ${version} from the whole log`
    );
  let state: S =
    kept === undefined
      ? spec.init()
      : spec.check === undefined
        ? (kept.state as S)
        : spec.check(kept.state);
  let updatedAt = kept?.updatedAt;
  let cursor: LogCursor = { ...kept?.cursor };
  /** Where the catch-up left the log: what is behind it was applied then. */
  let caught: LogCursor = {};
  let dirty = false;
  let scheduled = false;
  let live = false;
  const unsubscribe: (() => void)[] = [];

  const save = (): void => {
    scheduled = false;
    if (!dirty) return;
    dirty = false;
    ctx.store.write(spec.doc, {
      ...spec.fields?.(),
      version,
      state,
      cursor,
      ...(updatedAt === undefined ? {} : { updatedAt }),
    } satisfies FoldDoc<S>);
    spec.saved?.();
  };
  // Live, a write waits for the end of the synchronous delivery: once it is over, every event
  // behind the cursor is applied.
  const later = (): void => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(save);
  };
  /** Applies one event, and moves the cursor past it (it only grows: see `later`). */
  const apply = (event: BusEvent, at: LogPosition | undefined): void => {
    if (at !== undefined) cursor = { ...cursor, [at.day]: Math.max(cursor[at.day] ?? 0, at.end) };
    dirty = true;
    const next = spec.apply(state, event, { live, at });
    if (next !== state) updatedAt = ctx.clock.now();
    state = next;
  };

  return {
    get state() {
      return state;
    },
    get updatedAt() {
      return updatedAt;
    },
    get cursor() {
      return { ...cursor };
    },
    kept: found,
    rebuilt,
    start() {
      // Live and the catch-up in one step: nothing is published in between, so what the log
      // holds after the cursor is read now, and everything after it is heard live.
      for (const ns of new Set(spec.types.map((t) => t.split('.')[0] ?? t)))
        unsubscribe.push(
          ctx.bus.subscribe(ns, (e, at) => {
            if (!live || !folds(spec.types, e.type)) return;
            if (at !== undefined && behind(at, caught)) return;
            apply(e, at);
            later();
          })
        );
      const tail = ctx.events.after(cursor, { types: spec.types });
      for (const { entry, at } of tail.entries) apply(entry as BusEvent, at);
      cursor = tail.cursor;
      caught = tail.cursor;
      live = true;
      if (tail.entries.length > 0) ctx.log.info(`caught up: ${tail.entries.length} event(s)`);
      spec.caughtUp?.(tail.entries.length);
      // Written when the catch-up moved it, when rebuilt, and once to stamp its version on a
      // document kept without one (so that a later version finds it another's).
      dirty =
        dirty ||
        rebuilt ||
        (found !== undefined && found.version === undefined) ||
        !isDeepStrictEqual(cursor, kept?.cursor ?? {});
      save();
    },
    stop() {
      live = false;
      for (const u of unsubscribe.splice(0)) u();
      save();
    },
  };
}
