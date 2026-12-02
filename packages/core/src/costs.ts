/**
 * What each node costs (docs/bot-os.md D77), to find the top offenders: the time its handlers take
 * where the core hands it an event, a message or a timer, measured around each call; and what a
 * node's instance says of its own (`Instance.cost`: a script's worker thread, its CPU, its heap and
 * its handlers' calls; a model connector's money, D117); and the reads the control API serves a
 * page or a view of it (D172: `GET /plugins/<id>/state/<read>`, each timed with its answer's
 * serialization, its bytes counted); and its reads of the event log (`ctx.events.read`, D225), those
 * from the log's first day apart from those over a window. Time is the process's own
 * (`performance.now()`), real time, never a plugin's clock: the dev kit's is virtual. Kept in
 * memory, from the start.
 */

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
  own?: OwnCost;
}

/** The handlers' time per node, as the core dispatches to them. */
export class Costs {
  private readonly byNode = new Map<string, DispatchCost>();
  private readonly readsByNode = new Map<string, ReadCost>();
  private readonly scansByNode = new Map<string, LogReadCost>();
  private readonly windowsByNode = new Map<string, LogReadCost>();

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
      const ms = performance.now() - start;
      let c = this.byNode.get(node);
      if (c === undefined) this.byNode.set(node, (c = { calls: 0, ms: 0, maxMs: 0 }));
      c.calls += 1;
      c.ms += ms;
      if (ms > c.maxMs) c.maxMs = ms;
    }
  }

  /** A node's, so far: none yet, all zero. */
  of(node: string): DispatchCost {
    const c = this.byNode.get(node);
    return c === undefined ? { calls: 0, ms: 0, maxMs: 0 } : { ...c };
  }
}
