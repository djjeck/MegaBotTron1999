/**
 * What each node costs (docs/bot-os.md D77), to find the top offenders: the time its handlers take
 * where the core hands it an event, a message or a timer, measured around each call; and what a
 * node's instance says of its own (`Instance.cost`: a script's worker thread, its CPU, its heap and
 * its handlers' calls; a model connector's money, D117); and the reads the control API serves a
 * page or a view of it (D172: `GET /plugins/<id>/state/<read>`, each timed with its answer's
 * serialization, its bytes counted); and its reads of the event log (`ctx.events.read`, D225), those
 * from the log's first day apart from those over a window; and its last start, each phase the core
 * ran of it and when, and its calls to its store, documents and files (D226); the calls other nodes
 * make of its interface, and its own timers' callbacks (D228). Time is the process's
 * own (`performance.now()`, from the process's start), real time, never a plugin's clock: the dev
 * kit's is virtual. Kept in memory, from the start.
 */
import { type FilesSpace, type Store, type StoreFileInfo, type StoreFiles } from './store.ts';

/** A node's handlers, as the core dispatched to them. */
export interface DispatchCost {
  /** Calls: events, messages and timers handed to it. */
  calls: number;
  /** Their time, synchronous parts only, in milliseconds. */
  ms: number;
  /** The longest one. */
  maxMs: number;
}

/** The reads served of a node to a page, a view or a panel (D172), as the control API answered them. */
export interface ReadCost {
  /** Reads served. */
  calls: number;
  /** Their time, the read and its answer's serialization, in milliseconds. */
  ms: number;
  /** The longest one. */
  maxMs: number;
  /** Their answers' bytes. */
  bytes: number;
}

/**
 * A node's reads of the event log (`ctx.events.read`, D225), as the core read and filtered them on
 * its main thread: from the log's first day (no `since`, or one at or before it), or over a window.
 */
export interface LogReadCost {
  /** Reads. */
  calls: number;
  /** Their time, the log's files read and their records filtered, in milliseconds. */
  ms: number;
  /** The longest one. */
  maxMs: number;
  /** The records they read, before the filter kept the node's. */
  records: number;
}

/** What a node's instance says it costs (`Instance.cost`): a script's worker, for one. */
export interface OwnCost {
  /** Where it runs: `worker`, a thread of its own. */
  runs?: 'worker' | 'in-process';
  /** Its handlers' calls, and their time from each call to its end, awaited parts included. */
  calls?: number;
  errors?: number;
  ms?: number;
  maxMs?: number;
  /**
   * The CPU time (user and system) its thread spent running its own code, in milliseconds: a
   * script's first run and its runs from each message until idle (D87), not the thread's upkeep.
   */
  cpuMs?: number;
  /** Its heap in use, in bytes. */
  heapBytes?: number;
  /** What a model connector spent of the owner's money over the last 24 hours (D117). */
  spend?: Spend;
}

/**
 * Money a node spent (D117): a model connector's calls over the last 24 hours (by the hour, so up to
 * an hour more), their cost in USD, and how many of them had no price, so cost unknown.
 */
export interface Spend {
  usd: number;
  calls: number;
  unpriced: number;
}

/**
 * One phase of a node's start (D226): when it began, in milliseconds since the process started; its
 * time to its end, awaited parts included (`ms`); and its synchronous part, until the call returned
 * (`syncMs`), the main thread held.
 */
export interface PhaseTime {
  at: number;
  ms: number;
  syncMs: number;
}

/** The phases of a node's start, as the core runs them (D226), in order. */
export const START_PHASES = ['migrate', 'create', 'start', 'ready'] as const;
export type StartPhase = (typeof START_PHASES)[number];

/**
 * A node's last start (D226): each phase the core ran of it, its store's migrations (`migrate`), its
 * plugin's `create`, its instance's `start` and `ready`; and their time together (`ms`), what it
 * held the instance's start up, the next nodes' starts waiting on it.
 */
export type StartCost = { [P in StartPhase]?: PhaseTime } & { ms: number };

/** Calls of one kind of a node to its store (D226): how many, their time, the longest. */
export interface IoCost {
  calls: number;
  /** Their time, in milliseconds: each call synchronous, so the main thread's. */
  ms: number;
  maxMs: number;
  /** The bytes read or written: a file's, for `files.read` and `files.write`. */
  bytes?: number;
  /** The files listed, for `files.list`. */
  items?: number;
}

/** The calls of a node to its store the core counts (D226): its documents', then its files'. */
export const STORE_OPS = [
  'read',
  'write',
  'remove',
  'names',
  'files.read',
  'files.write',
  'files.delete',
  'files.list',
  'files.info',
  'files.limit',
] as const;
export type StoreOp = (typeof STORE_OPS)[number];

/** A node's calls to its store, by kind (D226); a kind there once it made one. */
export type StoreIoCost = { [O in StoreOp]?: IoCost };

/**
 * How the instance started (D226), in milliseconds: when its start began, since the process
 * started (the wiring serving, D143); each phase once it ended (the image's packages loaded, the
 * modules, the graph loaded and checked, the nodes made and started one after another, their
 * `ready`); and the whole, from its beginning to started.
 */
export interface BootTimes {
  at: number;
  packages?: number;
  modules?: number;
  graph?: number;
  nodes?: number;
  ready?: number;
  ms?: number;
}

/** Calls of a node's interface by one caller (D228): how many, their time, the longest. */
export interface CallCost {
  calls: number;
  /** Their time, synchronous parts only (an action's awaited part is not), in milliseconds. */
  ms: number;
  maxMs: number;
}

/**
 * The calls other nodes made of a node's interface (D228), its reads (a state's queries) and its
 * actions, through `ctx.use`: all of them, and by caller.
 */
export interface CalledCost extends CallCost {
  by: Record<string, CallCost>;
}

/** A node's cost, as `GET /status` gives it (`PluginControl.cost`). */
export interface NodeCost {
  dispatch: DispatchCost;
  /** The reads served of it (D172); none until one is. */
  reads?: ReadCost;
  /**
   * Its reads of the whole event log, from its first day (D225): a backfill at its start, or else
   * state that should be a fold (D224); none until one is. Part of its handlers' or reads' time.
   */
  logScans?: LogReadCost;
  /** Its reads of the event log over a window, `since` after its first day (D225); none until one. */
  logReads?: LogReadCost;
  /** Its last start, each phase the core ran of it (D226); none before it starts. */
  start?: StartCost;
  /** Its calls to its store (D226), documents and files; none until one. */
  storeIo?: StoreIoCost;
  /**
   * The calls other nodes made of its interface (D228), its time on their turn, theirs to wait
   * for; part of the callers' time already. None until one.
   */
  called?: CalledCost;
  /**
   * Its own timers' callbacks (`ctx.clock.setTimeout`, D228): part of `dispatch` already, told
   * apart. None until one fires.
   */
  timers?: DispatchCost;
  own?: OwnCost;
}

/** The handlers' time per node, as the core dispatches to them. */
export class Costs {
  private readonly byNode = new Map<string, DispatchCost>();
  private readonly readsByNode = new Map<string, ReadCost>();
  private readonly scansByNode = new Map<string, LogReadCost>();
  private readonly windowsByNode = new Map<string, LogReadCost>();
  private readonly startsByNode = new Map<string, { [P in StartPhase]?: PhaseTime }>();
  private readonly ioByNode = new Map<string, StoreIoCost>();
  private readonly calledByNode = new Map<string, CalledCost>();
  private readonly timersByNode = new Map<string, DispatchCost>();

  /**
   * Runs `fn`, a phase of `node`'s start (D226), and keeps its time: when it began, its synchronous
   * part (until `fn` returned, or threw) and its whole, awaited, even if it fails.
   */
  async phase<T>(node: string, phase: StartPhase, fn: () => T | Promise<T>): Promise<T> {
    const at = performance.now();
    let syncMs: number | undefined;
    try {
      const out = fn();
      syncMs = performance.now() - at;
      return await out;
    } finally {
      const ms = performance.now() - at;
      let s = this.startsByNode.get(node);
      if (s === undefined) this.startsByNode.set(node, (s = {}));
      s[phase] = { at, ms, syncMs: syncMs ?? ms };
    }
  }

  /** A node's last start (D226): undefined before it starts. */
  start(node: string): StartCost | undefined {
    const s = this.startsByNode.get(node);
    if (s === undefined) return undefined;
    const out: StartCost = { ms: 0 };
    for (const p of START_PHASES) {
      const t = s[p];
      if (t === undefined) continue;
      out[p] = { ...t };
      out.ms += t.ms;
    }
    return out;
  }

  /** Counts a call of `node` to its store (D226): its time, and the bytes or files it moved. */
  io(node: string, op: StoreOp, ms: number, bytes?: number, items?: number): void {
    let by = this.ioByNode.get(node);
    if (by === undefined) this.ioByNode.set(node, (by = {}));
    let c = by[op];
    if (c === undefined) by[op] = c = { calls: 0, ms: 0, maxMs: 0 };
    c.calls += 1;
    c.ms += ms;
    if (ms > c.maxMs) c.maxMs = ms;
    if (bytes !== undefined) c.bytes = (c.bytes ?? 0) + bytes;
    if (items !== undefined) c.items = (c.items ?? 0) + items;
  }

  /** A node's calls to its store, by kind (D226): undefined before the first. */
  storeIo(node: string): StoreIoCost | undefined {
    const by = this.ioByNode.get(node);
    if (by === undefined) return undefined;
    const out: StoreIoCost = {};
    for (const op of STORE_OPS) {
      const c = by[op];
      if (c !== undefined) out[op] = { ...c };
    }
    return out;
  }

  /**
   * `store`, its calls counted as `node`'s (D226): each timed (`performance.now()` around it, every
   * call synchronous), even one that throws; a file's bytes and the files listed counted too.
   */
  timedStore(node: string, store: Store): Store {
    const timed = <T>(op: StoreOp, fn: () => T, size?: (out: T) => number | undefined): T => {
      const start = performance.now();
      let n: number | undefined;
      try {
        const out = fn();
        n = size?.(out);
        return out;
      } finally {
        const ms = performance.now() - start;
        if (op === 'files.list') this.io(node, op, ms, undefined, n);
        else this.io(node, op, ms, n);
      }
    };
    const f = store.files;
    const files: StoreFiles = {
      write: (name, bytes, options) =>
        timed(
          'files.write',
          () => f.write(name, bytes, options),
          () => bytes.byteLength
        ),
      read: (name) =>
        timed(
          'files.read',
          () => f.read(name),
          (b) => b?.byteLength
        ),
      info: (name) => timed('files.info', () => f.info(name)),
      list: () =>
        timed(
          'files.list',
          (): StoreFileInfo[] => f.list(),
          (l) => l.length
        ),
      delete: (name) => timed('files.delete', () => f.delete(name)),
      limit: (): FilesSpace => timed('files.limit', () => f.limit()),
    };
    return {
      read: <T = unknown>(name: string) => timed('read', () => store.read<T>(name)),
      write: (name, value) => timed('write', () => store.write(name, value)),
      remove: (name) => timed('remove', () => store.remove(name)),
      names: () => timed('names', () => store.names()),
      files,
    };
  }

  /**
   * Counts a read of the event log by `node` (D225): from its first day (`whole`) or over a window;
   * its time and the records it read.
   */
  logRead(node: string, whole: boolean, ms: number, records: number): void {
    const by = whole ? this.scansByNode : this.windowsByNode;
    let c = by.get(node);
    if (c === undefined) by.set(node, (c = { calls: 0, ms: 0, maxMs: 0, records: 0 }));
    c.calls += 1;
    c.ms += ms;
    c.records += records;
    if (ms > c.maxMs) c.maxMs = ms;
  }

  /** A node's reads of the event log, whole or over a window (D225): undefined before the first. */
  logReads(node: string, whole: boolean): LogReadCost | undefined {
    const c = (whole ? this.scansByNode : this.windowsByNode).get(node);
    return c === undefined ? undefined : { ...c };
  }

  /** Counts a read served of `node` (D172): its time and its answer's bytes. */
  served(node: string, ms: number, bytes: number): void {
    let c = this.readsByNode.get(node);
    if (c === undefined) this.readsByNode.set(node, (c = { calls: 0, ms: 0, maxMs: 0, bytes: 0 }));
    c.calls += 1;
    c.ms += ms;
    c.bytes += bytes;
    if (ms > c.maxMs) c.maxMs = ms;
  }

  /** The reads served of a node, so far: undefined before the first. */
  reads(node: string): ReadCost | undefined {
    const c = this.readsByNode.get(node);
    return c === undefined ? undefined : { ...c };
  }

  /** Runs `fn`, a handler of `node`'s, and counts its time; what it returns. */
  time<T>(node: string, fn: () => T): T {
    const start = performance.now();
    try {
      return fn();
    } finally {
      add(this.byNode, node, performance.now() - start);
    }
  }

  /**
   * Runs `fn`, a callback of a timer `node` set on its own clock (D228), and counts its time as
   * a handler's, and apart; what it returns.
   */
  timer<T>(node: string, fn: () => T): T {
    const start = performance.now();
    try {
      return fn();
    } finally {
      const ms = performance.now() - start;
      add(this.byNode, node, ms);
      add(this.timersByNode, node, ms);
    }
  }

  /** A node's own timers' callbacks so far (D228): undefined before the first. */
  timers(node: string): DispatchCost | undefined {
    const c = this.timersByNode.get(node);
    return c === undefined ? undefined : { ...c };
  }

  /**
   * Runs `fn`, a member of `node`'s interface that `caller` called (D228), and counts its
   * synchronous time, all together and by caller; what it returns.
   */
  called<T>(node: string, caller: string, fn: () => T): T {
    const start = performance.now();
    try {
      return fn();
    } finally {
      const ms = performance.now() - start;
      let c = this.calledByNode.get(node);
      if (c === undefined) this.calledByNode.set(node, (c = { calls: 0, ms: 0, maxMs: 0, by: {} }));
      c.calls += 1;
      c.ms += ms;
      if (ms > c.maxMs) c.maxMs = ms;
      const b = (c.by[caller] ??= { calls: 0, ms: 0, maxMs: 0 });
      b.calls += 1;
      b.ms += ms;
      if (ms > b.maxMs) b.maxMs = ms;
    }
  }

  /** The calls of `node`'s interface by other nodes so far (D228): undefined before the first. */
  calledOf(node: string): CalledCost | undefined {
    const c = this.calledByNode.get(node);
    if (c === undefined) return undefined;
    const by: Record<string, CallCost> = {};
    for (const [k, v] of Object.entries(c.by)) by[k] = { ...v };
    return { calls: c.calls, ms: c.ms, maxMs: c.maxMs, by };
  }

  /** A node's, so far: none yet, all zero. */
  of(node: string): DispatchCost {
    const c = this.byNode.get(node);
    return c === undefined ? { calls: 0, ms: 0, maxMs: 0 } : { ...c };
  }
}

/** Adds a call of `ms` to `node`'s count in `by`. */
function add(by: Map<string, DispatchCost>, node: string, ms: number): void {
  let c = by.get(node);
  if (c === undefined) by.set(node, (c = { calls: 0, ms: 0, maxMs: 0 }));
  c.calls += 1;
  c.ms += ms;
  if (ms > c.maxMs) c.maxMs = ms;
}
