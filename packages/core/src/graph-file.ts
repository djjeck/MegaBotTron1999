/**
 * The instance's graph in its volume (docs/bot-os-api.md §2.3, bot-os.md D50): `<data>/graph.json`
 * is the only source of the instance's composition, its nodes and their edges. The core reads it at
 * start; the owner reads, checks, saves and rolls it back through the control API, and a restart
 * applies it (P8), but for the nodes' file limits, which a save or a rollback puts in force at once
 * (bot-os.md D201).
 *
 * - A missing file is an empty graph. A file that does not read, or that the check refuses, starts
 *   the instance with no nodes, and the file is kept as it is: the problems are reported (the
 *   status, the control API, the owner), for the owner to fix in the UI, so it never crash-loops.
 * - Every graph written (a save, a rollback) is kept as a version of the history
 *   (`graph-history.ts`, bot-os.md D61), with what changed from the one before; at each start the
 *   history says whether the instance ran the file's version or refused it. A rollback writes a
 *   version kept back as the newest. A rollback to a version the check refuses now (one of an
 *   older release's format, a plugin gone) is refused, with the check's problems, and writes
 *   nothing (bot-os.md D110).
 * - A file of another version than `GRAPH_VERSION` is refused, with why: nothing converts it.
 * - A problem is located where it can be: its node, its edge, its port, its config or setting key,
 *   for the editor to mark.
 *
 * Nothing in here knows of any game.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { type Graph, GRAPH_VERSION, type GraphEdge, type GraphNode } from './graph.ts';
import {
  GRAPH_HISTORY_DIR,
  GraphHistory,
  type GraphVersion,
  type GraphVersionSource,
  HISTORY_DAYS,
  HISTORY_KEEP,
} from './graph-history.ts';
import { GRAPH_FILE, graphText, lineDiff, stableJson, writeGraphFile } from './graph-view.ts';
import { isLive, setAt } from './live-config.ts';
import { parseLevel } from './log-levels.ts';

/**
 * One problem of a graph, located where it can be; a warning (bot-os.md D89) has the same shape,
 * and refuses nothing.
 */
export interface GraphProblem {
  /** The problem, in words, as the load says it. */
  text: string;
  /** The node it is about. */
  node?: string;
  /** The edge it is about, as the graph writes it. */
  edge?: { from: string; to: string };
  /** The port of `node` it is about. */
  port?: string;
  /** The key of `node`'s configuration, or of its settings, it is about. */
  config?: string;
  setting?: string;
}

/** What changes from one graph to another: nodes by id, edges by their two ends. */
export interface GraphDiff {
  nodes: { added: string[]; removed: string[]; changed: { id: string; fields: string[] }[] };
  edges: {
    added: { from: string; to: string }[];
    removed: { from: string; to: string }[];
    changed: { from: string; to: string; fields: string[] }[];
  };
}

/**
 * A graph checked: the graph as the core holds it, or the problems; and, either way, its warnings
 * (bot-os.md D89), which refuse nothing (none given: none).
 */
export type GraphCheck =
  | { ok: true; graph: Graph; warnings?: GraphProblem[] }
  | { ok: false; problems: GraphProblem[]; warnings?: GraphProblem[] };

/** What the graph's file needs of the core. */
export interface GraphChecker {
  /** Checks a graph against the plugins the instance offers, as the load does. */
  check(raw: unknown): GraphCheck;
  /** The graph the instance runs. */
  graph(): Graph | undefined;
  /**
   * Puts in force what of a graph written needs no restart (bot-os.md D201: each node's file
   * limit), in the graph it runs too; answers what it put in force, by node (D217).
   */
  applyLive?(graph: Graph): Record<string, string[]> | void;
  /** Why the saved graph was not run at start; none when it was. */
  graphProblems(): GraphProblem[];
  /**
   * What a view may write of a node's config in a saved graph (bot-os.md D205): the live paths its
   * plugin marks, when the view runs and shows that node; else why not, with the HTTP status.
   */
  liveFor?(
    raw: unknown,
    node: string,
    view: string
  ): { live: readonly string[] } | { error: string; status: number };
  /** The nodes whose ports their config declares, as the editor draws them (bot-os.md D74). */
  nodeViews?(raw: unknown): Record<string, unknown>;
  /** Each node's input ports as the check resolves them from its config, by node (#6). */
  nodeInputs?(raw: unknown): Record<string, unknown>;
  /**
   * A graph written to the file (a save or a rollback), after the one before it: the audited
   * config keys it changed are recorded, with who wrote it (bot-os.md D75).
   */
  written?(before: unknown, after: Graph, o: SaveBy & { source: string; version?: string }): void;
  /** A graph as it may be shown: its sensitive config values hidden (bot-os.md D124). */
  hideSensitive?<T>(raw: T): T;
  /** A graph as it is written to the file: its sensitive config values sealed (D124). */
  sealSensitive?<T>(raw: T): T;
}

/** Who writes the graph: the web UI's session, or the loopback's control API (bot-os.md D75). */
export interface SaveBy {
  by?: string;
}

/** A change to the graph's file refused, with why; `status`, the HTTP status it answers with. */
export class GraphFileError extends Error {
  readonly problems: GraphProblem[];
  readonly status: number | undefined;
  constructor(message: string, problems: GraphProblem[] = [], status?: number) {
    super(message);
    this.problems = problems;
    this.status = status;
  }
}

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;
const list = (v: unknown, key: string): unknown[] => {
  const a = record(v)?.[key];
  return Array.isArray(a) ? (a as unknown[]) : [];
};
const text = (v: unknown): string | undefined => (typeof v === 'string' ? v : undefined);

/** An edge's two ends, as a graph (checked or not) writes them. */
function ends(e: unknown): { from: string; to: string } | undefined {
  const from = text(record(e)?.['from']);
  const to = text(record(e)?.['to']);
  return from === undefined || to === undefined ? undefined : { from, to };
}

/**
 * Where a problem of the load is (its words as the core says them), in the graph `raw` that was
 * checked: its node, edge, port, configuration key or setting.
 */
export function locateProblem(problem: string, raw: unknown): GraphProblem {
  const out: GraphProblem = { text: problem };
  const schema = /^graph: (nodes|edges)\.(\d+)(?:\.([^:]+))?:/u.exec(problem);
  if (schema !== null) {
    const item = list(raw, schema[1] as string)[Number(schema[2])];
    if (schema[1] === 'nodes') {
      const id = text(record(item)?.['id']);
      if (id !== undefined) out.node = id;
      const field = schema[3]?.split('.');
      if (field?.[0] === 'config' && field[1] !== undefined) out.config = field[1];
      if (field?.[0] === 'settings' && field[1] !== undefined) out.setting = field[1];
    } else {
      const edge = ends(item);
      if (edge !== undefined) out.edge = edge;
    }
    return out;
  }
  const node = /^(?:node|plugin) (\S+): /u.exec(problem);
  if (node !== null) out.node = node[1] as string;
  const port = /^node \S+: (?:no (?:input|output) port|(?:input|output) port) ([^\s:(]+)/u.exec(
    problem
  );
  if (port !== null) out.port = port[1] as string;
  const key = /^plugin \S+: (config|settings) ([^\s:]+):/u.exec(problem);
  if (key?.[1] === 'config' && key[2] !== '(all)') out.config = key[2] as string;
  if (key?.[1] === 'settings') out.setting = key[2] as string;
  const edge = /^edge (\S+) → (\S+):/u.exec(problem) ?? /\(edge (\S+) → (\S+)\)$/u.exec(problem);
  if (edge !== null) out.edge = { from: edge[1] as string, to: edge[2] as string };
  // An edge dropped for a port gone from its node (D154): the edge, and that node and port.
  const dropped = /^edge (\S+) → (\S+) dropped: (\S+) has no (?:input|output) port (\S+)$/u.exec(
    problem
  );
  if (dropped !== null) {
    out.edge = { from: dropped[1] as string, to: dropped[2] as string };
    out.node = dropped[3] as string;
    out.port = dropped[4] as string;
  }
  const cycle = /^a cycle of required edges: (\S+)/u.exec(problem);
  if (cycle !== null) out.node = cycle[1] as string;
  return out;
}

/** JSON with its keys sorted: two values that mean the same print the same. */
const stable = stableJson;

/** The fields of two records that differ, sorted. */
const changedFields = (a: Record<string, unknown>, b: Record<string, unknown>): string[] =>
  [...new Set([...Object.keys(a), ...Object.keys(b)])]
    .filter((k) => stable(a[k]) !== stable(b[k]))
    .sort();

/** What changes from `before` to `after`, two graphs as files hold them (checked or not). */
export function graphDiff(before: unknown, after: unknown): GraphDiff {
  const nodes = (g: unknown): Map<string, Record<string, unknown>> =>
    new Map(
      list(g, 'nodes').flatMap((n) => {
        const r = record(n);
        const id = text(r?.['id']);
        return r === undefined || id === undefined ? [] : [[id, r] as const];
      })
    );
  const edges = (
    g: unknown
  ): Map<string, { from: string; to: string; value: Record<string, unknown> }> =>
    new Map(
      list(g, 'edges').flatMap((e) => {
        const at = ends(e);
        return at === undefined
          ? []
          : [[`${at.from} → ${at.to}`, { ...at, value: record(e) ?? {} }] as const];
      })
    );
  const [a, b] = [nodes(before), nodes(after)];
  const [x, y] = [edges(before), edges(after)];
  return {
    nodes: {
      added: [...b.keys()].filter((id) => !a.has(id)),
      removed: [...a.keys()].filter((id) => !b.has(id)),
      changed: [...b].flatMap(([id, n]) => {
        const old = a.get(id);
        if (old === undefined) return [];
        const fields = changedFields(old, n);
        return fields.length === 0 ? [] : [{ id, fields }];
      }),
    },
    edges: {
      added: [...y].filter(([k]) => !x.has(k)).map(([, e]) => ({ from: e.from, to: e.to })),
      removed: [...x].filter(([k]) => !y.has(k)).map(([, e]) => ({ from: e.from, to: e.to })),
      changed: [...y].flatMap(([k, e]) => {
        const old = x.get(k);
        const fields = old === undefined ? [] : changedFields(old.value, e.value);
        return fields.length === 0 ? [] : [{ from: e.from, to: e.to, fields }];
      }),
    },
  };
}

/** Whether two graphs are the same, keys in any order. */
export const sameGraph = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

/** How many changes a summary names before it counts the rest. */
const SUMMARY_ITEMS = 8;

/**
 * A diff on one line, for the history (`+ node examine; − edge a.chat → b.chat; ~ node x: config`):
 * `+` added, `−` removed, `~` changed (with the fields that changed); `no change` for none.
 */
export function diffSummary(d: GraphDiff, max = SUMMARY_ITEMS): string {
  const edge = (e: { from: string; to: string }): string => `edge ${e.from} → ${e.to}`;
  const items = [
    ...d.nodes.added.map((id) => `+ node ${id}`),
    ...d.nodes.removed.map((id) => `− node ${id}`),
    ...d.nodes.changed.map((c) => `~ node ${c.id}: ${c.fields.join(', ')}`),
    ...d.edges.added.map((e) => `+ ${edge(e)}`),
    ...d.edges.removed.map((e) => `− ${edge(e)}`),
    ...d.edges.changed.map((e) => `~ ${edge(e)}: ${e.fields.join(', ')}`),
  ];
  if (items.length === 0) return 'no change';
  const shown = items.slice(0, max).join('; ');
  return items.length > max ? `${shown}; … ${items.length - max} more` : shown;
}

const EMPTY: Graph = { version: GRAPH_VERSION, nodes: [], edges: [] };

/** A view's write of a node's live config (D205): its view, and each path set (no value: taken out). */
const CONFIG_WRITE = z.strictObject({
  view: z.string().min(1),
  set: z
    .array(
      z.strictObject({ path: z.array(z.string().min(1)).min(1), value: z.unknown().optional() })
    )
    .min(1),
});

/** Strings, of a list that should hold only them. */
const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;

/**
 * A graph as a file holds it (checked or not) in the shape `graphText` prints: its nodes with an
 * id, and its edges with their two ends; a value of the wrong type is left out.
 */
export function printable(raw: unknown): Graph {
  const obj = (v: unknown): Record<string, unknown> | undefined => record(v);
  return {
    version: GRAPH_VERSION,
    nodes: list(raw, 'nodes').flatMap((n): GraphNode[] => {
      const r = record(n);
      const id = text(r?.['id']);
      if (r === undefined || id === undefined) return [];
      const [instance, account] = [text(r['instance']), text(r['account'])];
      const [config, settings] = [obj(r['config']), obj(r['settings'])];
      const level = parseLevel(text(r['logLevel']));
      return [
        {
          id,
          plugin: text(r['plugin']) ?? '?',
          ...(instance === undefined ? {} : { instance }),
          ...(account === undefined ? {} : { account }),
          ...(r['disabled'] === true ? { disabled: true } : {}),
          ...(typeof r['filesMaxMb'] === 'number' ? { filesMaxMb: r['filesMaxMb'] } : {}),
          ...(level === undefined ? {} : { logLevel: level }),
          ...(config === undefined ? {} : { config }),
          ...(settings === undefined ? {} : { settings }),
        },
      ];
    }),
    edges: list(raw, 'edges').flatMap((e): GraphEdge[] => {
      const at = ends(e);
      if (at === undefined) return [];
      const r = record(e) ?? {};
      const type = text(r['type']);
      const [reads, sends, commands] = [
        strings(r['reads']),
        strings(r['sends']),
        strings(r['commands']),
      ];
      const spacing = record(r['minIntervalS']);
      const intervals =
        spacing === undefined
          ? undefined
          : Object.fromEntries(
              Object.entries(spacing).filter(
                (x): x is [string, number] => typeof x[1] === 'number' && x[1] >= 0
              )
            );
      return [
        {
          ...at,
          ...(type === undefined ? {} : { type: type as NonNullable<GraphEdge['type']> }),
          ...(reads === undefined ? {} : { reads }),
          ...(sends === undefined ? {} : { sends }),
          ...(commands === undefined ? {} : { commands }),
          ...(intervals === undefined ? {} : { minIntervalS: intervals }),
          ...(r['dryRun'] === true ? { dryRun: true } : {}),
        },
      ];
    }),
  };
}

/** What the file holds: nothing, its graph unchecked, or why it does not read. */
export type GraphFileRead =
  { exists: false } | { exists: true; raw: unknown } | { exists: true; error: string };

/** The graph's file in a data directory, and its history (`<dir>/graph-history/`). */
export class GraphFile {
  readonly dir: string;
  readonly history: GraphHistory;
  private readonly now: () => number;

  constructor(dir: string, now: () => number = Date.now) {
    this.dir = dir;
    this.now = now;
    this.history = new GraphHistory(path.join(dir, GRAPH_HISTORY_DIR), now);
  }

  get file(): string {
    return path.join(this.dir, GRAPH_FILE);
  }

  /** The file's graph, unchecked. */
  /**
   * The saved file's nodes, each with its plugin, as it is (disabled ones too); none when it does
   * not read. Removing a module checks them (module-store.ts).
   */
  nodes(): { id: string; plugin: string }[] {
    const r = this.read();
    return list(r.exists && 'raw' in r ? r.raw : undefined, 'nodes').flatMap((n) => {
      const { id, plugin } = record(n) ?? {};
      return typeof id === 'string' && typeof plugin === 'string' ? [{ id, plugin }] : [];
    });
  }

  read(): GraphFileRead {
    let source: string;
    try {
      source = fs.readFileSync(this.file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { exists: false };
      return { exists: true, error: `${GRAPH_FILE} does not read: ${(e as Error).message}` };
    }
    try {
      return { exists: true, raw: JSON.parse(source) as unknown };
    } catch (e) {
      return { exists: true, error: `${GRAPH_FILE} is not JSON: ${(e as Error).message}` };
    }
  }

  /**
   * The instances the file's nodes name (each node's `instance`, or its id), whether or not the
   * graph checks; undefined when the file does not read, so that nothing is taken for unused.
   */
  references(): Set<string> | undefined {
    const r = this.read();
    if (!r.exists) return new Set();
    if ('error' in r) return undefined;
    return new Set(
      list(r.raw, 'nodes').flatMap((n) => {
        const id = text(record(n)?.['instance']) ?? text(record(n)?.['id']);
        return id === undefined ? [] : [id];
      })
    );
  }

  /** The newest version of the history, if it is the file's graph. */
  current(): GraphVersion | undefined {
    const r = this.read();
    const newest = this.history.latest();
    return newest !== undefined && r.exists && 'raw' in r && sameGraph(newest.graph, r.raw)
      ? newest
      : undefined;
  }

  /** Keeps `graph` as the newest version, its summary what changed from the one before. */
  private keep(
    graph: unknown,
    meta: { source: GraphVersionSource; restores?: string; view?: string }
  ): void {
    const before = this.history.latest();
    this.history.record(graph, {
      ...meta,
      summary: diffSummary(graphDiff(before?.graph ?? EMPTY, graph)),
    });
  }

  /**
   * The file's graph kept as a version (`found`) when no version holds it (written by hand, or
   * before the history); the newest version, if it is the file's graph.
   */
  private keepFile(): GraphVersion | undefined {
    const r = this.read();
    if (!r.exists || !('raw' in r)) return undefined;
    if (this.current() === undefined) this.keep(r.raw, { source: 'found' });
    return this.current();
  }

  /**
   * Writes a graph, kept as the newest version of the history (a rollback's naming the version it
   * `restores`, a view's edit the view it came from, D205); false if nothing changed. A file that no
   * version holds is kept first.
   */
  save(
    graph: Graph,
    o: { source?: 'save' | 'view' | 'rollback'; restores?: string; view?: string } = {}
  ): boolean {
    this.keepFile();
    fs.mkdirSync(this.dir, { recursive: true });
    const changed = writeGraphFile(this.dir, graph);
    // A file rewritten the same graph (its keys reordered) is no new version.
    if (changed && this.current() === undefined)
      this.keep(graph, {
        source: o.source ?? 'save',
        ...(o.restores === undefined ? {} : { restores: o.restores }),
        ...(o.view === undefined ? {} : { view: o.view }),
      });
    return changed;
  }

  /**
   * At each start, once the core has loaded the file (`core.load()`): the file kept as a version
   * if none holds it (`found`), and that version marked as run or refused, with why.
   */
  started(core: Pick<GraphChecker, 'graphProblems'>): void {
    const version = this.keepFile();
    if (version === undefined) return;
    const problems = core.graphProblems();
    const at = new Date(this.now()).toISOString();
    this.history.started(
      version.id,
      problems.length === 0
        ? { result: 'ran', at }
        : { result: 'refused', at, problems: problems.map((p) => p.text) }
    );
  }
}

/** The owner's way to the graph's file, through the control API (§4.11). */
export interface GraphFileControls {
  /** The saved file, its text, and whether it differs from the graph the instance runs. */
  file(): unknown;
  /** A proposed graph checked, not saved: its problems, its text, how it differs from the file. */
  check(raw: unknown): unknown;
  /** A graph checked and saved; refused (GraphFileError) with its problems. */
  save(raw: unknown, by?: string): unknown;
  /**
   * Live paths of a node's config written from a view (bot-os.md D205), `{ view, set: [{ path,
   * value? }] }`, each path a list of keys (no value: the key taken out, its default holding):
   * refused (GraphFileError, 403) for a path its plugin does not mark live or a view that does not
   * show the node, then saved as a save is, its version saying the view.
   */
  setConfig(node: string, body: unknown, by?: string): unknown;
  /** The config a node runs with (its sensitive values shown as set), or undefined for none. */
  nodeConfig(node: string): { config: Record<string, unknown> } | undefined;
  /** The version before the current one back; refused (GraphFileError) when there is none. */
  rollback(by?: string): unknown;
  /** Why the saved graph was not run at start: none when it was. */
  problems(): GraphProblem[];
  /** The history's versions, newest first, without their graphs. */
  history(): unknown;
  /** One version: its graph, its text, and how the current graph would change to it. */
  version(id: string): unknown;
  /** One version written as the current graph, kept as a new version that names it. */
  rollbackTo(id: string, by?: string): unknown;
}

/**
 * The control API's graph routes (`GET /graph/file`, `POST /graph/check`, `PUT /graph/file`,
 * `POST /graph/rollback`, `GET /graph/history`, `GET /graph/history/<id>`,
 * `POST /graph/history/<id>/rollback`), on a graph file and the core that checks it; `redact`
 * takes the secrets out of what is shown.
 */
export function graphFileControls(
  file: GraphFile,
  core: GraphChecker,
  redact: <T>(v: T) => T = (v) => v
): GraphFileControls {
  /** The saved graph, unchecked, or undefined. */
  const saved = (): unknown => {
    const r = file.read();
    return r.exists && 'raw' in r ? r.raw : undefined;
  };
  // Every graph shown goes through the core's one redaction of sensitive values (D124), and every
  // graph written is sealed by it.
  const hide = <T>(raw: T): T => (core.hideSensitive === undefined ? raw : core.hideSensitive(raw));
  const seal = <T>(raw: T): T => (core.sealSensitive === undefined ? raw : core.sealSensitive(raw));
  const textOf = (raw: unknown): string => graphText(printable(hide(raw)));
  const version = (id: string): GraphVersion => {
    const v = file.history.get(id);
    if (v === undefined) throw new GraphFileError(`there is no version ${id}`, [], 404);
    return v;
  };
  /** Who wrote it, and what it changed of the audited keys (D75), recorded once written. */
  const written = (before: unknown, after: Graph, source: string, by: string | undefined): void => {
    const version = file.history.latest()?.id;
    core.written?.(hide(before), hide(after), {
      source,
      ...(by === undefined ? {} : { by }),
      ...(version === undefined ? {} : { version }),
    });
  };
  /** A graph checked and saved (a view's edit naming its view), put in force where it can be. */
  const write = (raw: unknown, by: string | undefined, view?: string): unknown => {
    const checked = core.check(raw);
    if (!checked.ok) throw new GraphFileError('the graph is refused', checked.problems);
    const before = saved() ?? EMPTY;
    const changed = file.save(
      seal(checked.graph),
      view === undefined ? {} : { source: 'view', view }
    );
    if (changed) written(before, checked.graph, view === undefined ? 'save' : 'view', by);
    // A node's file limit, level and live config hold at once (D201, D204, D205): a save that
    // changes nothing else needs no restart.
    const live = core.applyLive?.(checked.graph) ?? {};
    return {
      saved: changed,
      restart: !sameGraph(checked.graph, core.graph()),
      // What it put in force with no restart, by node (D217): none, when nothing.
      ...(Object.keys(live).length === 0 ? {} : { live }),
      // Saved all the same (D89): a warning refuses nothing.
      warnings: checked.warnings ?? [],
    };
  };
  const rollbackTo = (id: string, by?: string): unknown => {
    const checked = core.check(version(id).graph);
    // A version the check refuses now (an older release's format, a plugin gone) is not written:
    // the instance would start on it with no nodes (D110).
    if (!checked.ok)
      throw new GraphFileError(`version ${id} is refused by the check`, checked.problems, 409);
    const graph = checked.graph;
    const now = saved();
    if (now !== undefined && sameGraph(now, seal(graph)))
      throw new GraphFileError(`version ${id} is the current graph already`, [], 409);
    file.save(seal(graph), { source: 'rollback', restores: id });
    written(now ?? EMPTY, graph, 'rollback', by);
    core.applyLive?.(graph);
    return redact({
      rolledBack: true,
      version: file.history.latest()?.id,
      restores: id,
      restart: !sameGraph(graph, core.graph()),
    });
  };
  return {
    file: () => {
      const r = file.read();
      const running = core.graph();
      const checked = r.exists && 'raw' in r ? core.check(r.raw) : undefined;
      const differs = !r.exists
        ? (running?.nodes.length ?? 0) > 0
        : checked === undefined || !checked.ok || !sameGraph(checked.graph, running);
      return redact({
        exists: r.exists,
        ...(r.exists && 'raw' in r ? { graph: hide(r.raw), text: textOf(r.raw) } : {}),
        ...(r.exists && 'error' in r ? { error: r.error } : {}),
        ...(checked !== undefined && !checked.ok ? { problems: checked.problems } : {}),
        ...((checked?.warnings?.length ?? 0) > 0 ? { warnings: checked?.warnings } : {}),
        differs,
      });
    },
    check: (raw) => {
      const checked = core.check(raw);
      return redact({
        ok: checked.ok,
        problems: checked.ok ? [] : checked.problems,
        warnings: checked.warnings ?? [],
        diff: graphDiff(hide(saved() ?? EMPTY), hide(raw)),
        text: checked.ok ? graphText(hide(checked.graph)) : textOf(raw),
        // The nodes whose ports their config declares (D74), drawn as the draft declares them.
        ...(core.nodeViews === undefined ? {} : { views: core.nodeViews(raw) }),
        // Each node's inputs as the core resolves them from its config, defaults included (#6).
        ...(core.nodeInputs === undefined ? {} : { inputs: core.nodeInputs(raw) }),
      });
    },
    save: (raw, by) => write(raw, by),
    setConfig: (node, body, by) => {
      const parsed = CONFIG_WRITE.safeParse(body);
      if (!parsed.success)
        throw new GraphFileError(
          `expected { view, set: [{ path, value? }] }: ${parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')}`,
          [],
          400
        );
      const { view, set } = parsed.data;
      const now = saved();
      if (now === undefined) throw new GraphFileError('there is no saved graph', [], 409);
      const may = core.liveFor?.(now, node, view) ?? {
        error: 'no view writes a config here',
        status: 403,
      };
      if ('error' in may) throw new GraphFileError(may.error, [], may.status);
      // The shell's rule, whatever the view says (D205): a view writes live paths alone.
      for (const { path } of set)
        if (!isLive(may.live, path)) {
          const key = path.join('.');
          throw new GraphFileError(
            `config ${key} of ${node} is not live: a view edits only the paths its plugin marks live (configLive)`,
            [{ text: `config ${key} is not live`, node, config: key }],
            403
          );
        }
      const next = structuredClone(now) as { nodes: Record<string, unknown>[] };
      const n = next.nodes.find((x) => x['id'] === node);
      if (n === undefined) throw new GraphFileError(`there is no node ${node}`, [], 404);
      let config = record(n['config']);
      for (const { path, value } of set) config = setAt(config, path, value);
      n['config'] = config;
      return write(next, by, view);
    },
    nodeConfig: (node) => {
      const n = core.graph()?.nodes.find((x) => x.id === node);
      if (n === undefined) return undefined;
      const shown = hide({ ...EMPTY, nodes: [{ ...n, config: n.config ?? {} }] });
      return redact({ config: shown.nodes[0]?.config ?? {} });
    },
    rollback: (by) => {
      // The version before the current one: the second newest, or the newest when the file is
      // not it (written by hand since), which the rollback keeps first.
      const versions = file.history.list();
      const target = file.current() === undefined ? versions[0] : versions[1];
      if (target === undefined)
        throw new GraphFileError('there is no version before the current one to roll back to');
      return rollbackTo(target.id, by);
    },
    problems: () => core.graphProblems(),
    history: () => {
      const versions = file.history.list();
      const now = file.current()?.id;
      const lastGood = versions.find((v) => v.start?.result === 'ran')?.id;
      return redact({
        versions,
        ...(now === undefined ? {} : { current: now }),
        ...(lastGood === undefined ? {} : { lastGood }),
        keep: { days: HISTORY_DAYS, latest: HISTORY_KEEP },
      });
    },
    version: (id) => {
      const v = version(id);
      const now = saved() ?? EMPTY;
      const then = v.graph;
      const checked = core.check(then);
      const [before, after] = [textOf(now), textOf(then)];
      return redact({
        ...v,
        graph: hide(then),
        current: file.current()?.id === id,
        diff: graphDiff(hide(now), hide(then)),
        text: after,
        currentText: before,
        lines: lineDiff(before, after),
        ...(checked.ok ? {} : { problems: checked.problems }),
      });
    },
    rollbackTo,
  };
}
