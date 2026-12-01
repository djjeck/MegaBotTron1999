/**
 * The bus (docs/bot-os-api.md §4.4, P7): typed events from the plugins that register them to the
 * plugins that declared they consume them.
 *
 * - An event type is `<namespace>.<name>`, registered by one plugin's manifest with the zod schema
 *   of its payload; two plugins registering one type is an error of the deployment.
 * - A plugin publishes only the types it registered. Outside production the payload is checked
 *   against its schema, and a bad one throws; in production it is not, to spare the parse.
 * - A plugin instance subscribes to a type or a whole namespace, only among the namespaces of its
 *   events inputs or its own, and hears only the instances its edges bind (P6, §2.1). Delivery is synchronous, in order of subscription: an event has reached
 *   every subscriber before `publish` returns. A subscriber that throws is logged, and the others
 *   still get the event.
 * - Every event published is written to the event log, `{ type, t, instance, ...payload }`, its
 *   `instance` the one whose state the publishing node runs on, with its level (bot-os.md D204):
 *   the publish's, else its type's as the manifest declares it, else `info`. The log may leave out
 *   a `debug` one; every subscriber hears it all the same.
 */
import { type z } from 'zod';
import { type LogPosition } from './event-log.ts';
import { type Manifest } from './manifest.ts';
import { type Level } from './notices.ts';
import { type Logger } from './plugin.ts';

/** An event as subscribers get it, and as the log keeps it. */
export interface BusEvent {
  type: string;
  t: number;
  [field: string]: unknown;
}

/** What a publish says beside the payload: its time and its level (bot-os.md D204). */
export interface PublishOptions {
  /** Its time (ms); now without. */
  t?: number;
  /** Its level, for the log: `debug` for a routine step; its type's, else `info`, without. */
  level?: Level;
}

export interface BusHandle {
  /**
   * Publishes an event of a type the plugin registered, at `t` (now if not given), or as
   * `options` say: its time and its level (D204).
   */
  publish(type: string, payload: Record<string, unknown>, at?: number | PublishOptions): void;
  /**
   * Hears every event of `pattern`: a type, or a namespace, each with where the event log put it
   * (`at`, bot-os.md D72; undefined without a log). Returns the way to stop.
   */
  subscribe(pattern: string, handler: EventHandler): () => void;
  /**
   * The namespace its events input `port` hears (D156): its manifest's, its config's, or, for one
   * declared `{ edge: true }`, the namespace of the events output its edge comes from (a
   * collection's or a script node's own id: the node bound); undefined while no edge binds that
   * one. Throws for a port that is not one of its events inputs.
   */
  namespace(port: string): string | undefined;
  /**
   * Hears `pattern`, relative to its events input `port` (D156): a name (`'changed'`, the type
   * `<namespace>.changed`) or `'*'` (its whole namespace), each event with its full `type`. An
   * input from its edge that no edge binds hears nothing: the stop returned does nothing. Throws
   * as `namespace` does, and as `subscribe` does for a type not registered.
   */
  subscribeTo(port: string, pattern: string, handler: EventHandler): () => void;
}

/** A subscriber: the event, and where the log put it (undefined without a log). */
export type EventHandler = (event: BusEvent, at: LogPosition | undefined) => void;

interface Subscription {
  plugin: string;
  /** The instances whose events of its namespace it hears: the edges' (§2.1). */
  from: ReadonlySet<string>;
  pattern: string;
  handler: EventHandler;
  log: Logger;
}

/** What the bus tells the log of an event beside it: its level, and the node that published it. */
export interface RecordMeta {
  level: Level;
  node: string;
}

export interface BusOptions {
  now: () => number;
  /**
   * Where every event published goes: the event log, which may say where it put it (`LogPosition`),
   * or leave it out (a `debug` one, D204).
   */
  record?: (event: BusEvent, meta: RecordMeta) => unknown;
  /** Whether payloads are checked against their schemas: outside production. */
  validate: boolean;
  /** Runs a subscriber's handler, counting its time for its node (bot-os.md D77). */
  time?: (plugin: string, fn: () => void) => void;
}

const namespaceOf = (type: string): string => type.slice(0, type.indexOf('.'));

/** Whether what the log said of a record is where it put it (bot-os.md D72). */
const isPosition = (v: unknown): v is LogPosition =>
  typeof v === 'object' &&
  v !== null &&
  typeof (v as LogPosition).day === 'string' &&
  typeof (v as LogPosition).end === 'number';

export class Bus {
  private readonly o: BusOptions;
  /** Each type, with the plugin that registers it (any of its instances publishes it). */
  private readonly types = new Map<
    string,
    { owner: string; schema: z.ZodType; level: Level | undefined }
  >();
  private subscriptions: Subscription[] = [];

  constructor(options: BusOptions) {
    this.o = options;
  }

  /**
   * The types an instance's manifest registers; why not, for each one another plugin has registered
   * (the instances of one plugin share its types).
   */
  register(instance: string, manifest: Manifest): string[] {
    const problems: string[] = [];
    for (const [type, schema] of Object.entries(manifest.events)) {
      const other = this.types.get(type);
      if (other !== undefined && other.owner !== manifest.id)
        problems.push(`plugin ${instance}: event ${type} is registered by ${other.owner} too`);
      else this.types.set(type, { owner: manifest.id, schema, level: manifest.levels[type] });
    }
    return problems;
  }

  /**
   * An instance's way onto the bus: it publishes its plugin's types, and hears a namespace's events
   * from the instances its edges bind (`sources`, by namespace: its events inputs', and itself for
   * its own namespaces).
   */
  handle(
    instance: string,
    manifest: Manifest,
    sources: ReadonlyMap<string, ReadonlySet<string>>,
    log: Logger,
    kept: string = instance,
    /** Its events inputs' namespaces, by port: `''` for one from its edge that none binds (D156). */
    ports: Readonly<Record<string, string>> = {}
  ): BusHandle {
    const namespace = (port: string): string | undefined => {
      const ns = ports[port];
      if (ns === undefined)
        throw new Error(
          `${instance} has no events input ${port}` +
            (Object.keys(ports).length === 0 ? '' : `: its are ${Object.keys(ports).join(', ')}`)
        );
      return ns === '' ? undefined : ns;
    };
    const handle: BusHandle = {
      publish: (type, payload, when) => {
        const o: PublishOptions = typeof when === 'number' ? { t: when } : (when ?? {});
        const entry = this.types.get(type);
        if (entry === undefined) throw new Error(`no event type ${type} is registered`);
        // Its plugin's type, of a namespace its node registers: two nodes of one plugin whose
        // config declares their namespaces (script nodes, bot-os.md D74) publish only their own.
        if (entry.owner !== manifest.id || !manifest.games.registers.includes(namespaceOf(type)))
          throw new Error(`${instance} cannot publish ${type}: ${entry.owner} registers it`);
        if (this.o.validate) {
          const result = entry.schema.safeParse(payload);
          if (!result.success)
            throw new Error(
              `${type}: ${result.error.issues.map((i) => `${i.path.join('.') || '(payload)'}: ${i.message}`).join('; ')}`
            );
        }
        // The type, the time and the instance whose state the writer runs on (`kept`, §2.2), as
        // every plugin's record of the log has them; the payload's own `type`, `t` or `instance`, if
        // any, never replaces them.
        const head = { type, t: o.t ?? this.o.now(), instance: kept };
        const event: BusEvent = Object.assign({ ...head }, payload, head);
        const placed = this.o.record?.(event, {
          level: o.level ?? entry.level ?? 'info',
          node: instance,
        });
        const at = isPosition(placed) ? placed : undefined;
        for (const s of [...this.subscriptions])
          if ((s.pattern === type || s.pattern === namespaceOf(type)) && s.from.has(instance)) {
            try {
              if (this.o.time === undefined) s.handler(event, at);
              else this.o.time(s.plugin, () => s.handler(event, at));
            } catch (e) {
              s.log.error(`on ${type}: ${e instanceof Error ? e.message : String(e)}`);
            }
          }
      },
      subscribe: (pattern, handler) => {
        const ns = pattern.includes('.') ? namespaceOf(pattern) : pattern;
        const from = sources.get(ns);
        if (from === undefined)
          throw new Error(`${instance} does not consume ${ns}: add an events input of it`);
        if (pattern.includes('.') && !this.types.has(pattern))
          throw new Error(`no event type ${pattern} is registered`);
        const s: Subscription = { plugin: instance, from, pattern, handler, log };
        this.subscriptions.push(s);
        return () => {
          this.subscriptions = this.subscriptions.filter((x) => x !== s);
        };
      },
      namespace,
      subscribeTo: (port, pattern, handler) => {
        const ns = namespace(port);
        if (ns === undefined) return () => {};
        return handle.subscribe(pattern === '*' ? ns : `${ns}.${pattern}`, handler);
      },
    };
    return handle;
  }

  /** Drops every subscription of a plugin: it failed, or stopped. */
  drop(plugin: string): void {
    this.subscriptions = this.subscriptions.filter((s) => s.plugin !== plugin);
  }
}
