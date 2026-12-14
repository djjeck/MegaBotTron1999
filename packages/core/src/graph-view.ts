/**
 * The graph printed (docs/bot-os-api.md §4.12): the instance's wiring as text (and two printouts'
 * line diff) and as a Mermaid flowchart, the first, read-only form of the graph's view; what the web UI's graph view draws of
 * each node (`describeNodes`): its ports and the JSON Schemas of its config, settings and
 * interface, made from the zod schemas its manifest declares (P11); and the graph file's write.
 *
 * Nothing in here knows of any game.
 */
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  type Graph,
  type GraphEdge,
  networkOf,
  nodeAccount,
  nodeInputs,
  viewPath,
} from './graph.ts';
import { type BotCommand, type Kind, type Manifest } from './manifest.ts';
import { HIDDEN, isSensitiveForm, SENSITIVE_TEXT } from './sensitive.ts';

/** A config with its sensitive keys' values shown as set (D124). */
const hideConfig = (
  config: Record<string, unknown>,
  keys: readonly string[]
): Record<string, unknown> =>
  Object.fromEntries(
    Object.entries(config).map(([k, v]) => [k, keys.includes(k) ? { ...HIDDEN } : v])
  );
import {
  contractUnfit,
  describePort,
  type InputPort,
  type ManifestInputPort,
  optionalMembers,
  type OutputPort,
  PORT_TYPE_INFO,
} from './ports.ts';
import { type View, type Widget } from './widgets.ts';

/** The graph file, in the data volume. */
export const GRAPH_FILE = 'graph.json';

/** JSON with its object keys sorted, on one line: two values that mean the same print the same. */
export const stableJson = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    typeof x === 'object' && x !== null && !Array.isArray(x)
      ? Object.fromEntries(
          Object.keys(x)
            .sort()
            .map((k) => [k, (x as Record<string, unknown>)[k]])
        )
      : x
  ) ?? 'null';

const carried = (e: GraphEdge): string =>
  [
    e.reads === '*' ? 'reads any chat' : '',
    Array.isArray(e.reads) && e.reads.length > 0 ? `reads ${e.reads.join(' ')}` : '',
    e.senders === undefined ? '' : `from ${e.senders.join(' ')}`,
    e.replies === false ? 'no replies' : '',
    e.sends !== undefined && e.sends.length > 0 ? `sends ${e.sends.join(' ')}` : '',
    e.commands === undefined ? '' : `commands ${e.commands.join(' ')}`,
    e.minIntervalS === undefined
      ? ''
      : `spaced ${Object.entries(e.minIntervalS)
          .sort(([a], [b]) => byText(a, b))
          .map(([c, s]) => `${c} ${s}s`)
          .join(' ')}`,
    e.photos === true ? 'photos' : '',
    e.serves === undefined ? '' : `serves ${e.serves.join(' ')}`,
    e.chats !== undefined && e.chats.length > 0 ? `in ${e.chats.join(' ')}` : '',
    e.privateChats === true ? 'in private chats' : '',
    e.userIntervalS === undefined ? '' : `per person ${e.userIntervalS}s`,
    e.chatIntervalS === undefined ? '' : `per group ${e.chatIntervalS}s`,
    e.dryRun === true ? 'dry-run' : '',
  ]
    .filter((x) => x !== '')
    .join('; ');

const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The graph as text, for reading and for a line diff (`lineDiff`): so that a changed value is a
 * changed line, each node is a line (its id, its plugin, its instance when not its id, `disabled`
 * when it is, its account, and its group), then a line per key of its config and of its settings, the value
 * as compact JSON with its keys sorted; then each edge is a line, with what it carries (a chat-out
 * edge's `dry-run` among it). Nodes are sorted by id and edges by their ends, so that the same
 * graph always prints the same.
 */
export function graphText(graph: Graph): string {
  const lines = ['nodes:'];
  for (const n of [...graph.nodes].sort((a, b) => byText(a.id, b.id))) {
    const about = [
      n.instance === undefined || n.instance === n.id ? '' : `instance ${n.instance}`,
      n.disabled === true ? 'disabled' : '',
      n.account === undefined ? '' : `account ${n.account}`,
      n.group === undefined ? '' : `group ${n.group}`,
      n.path === undefined ? '' : `path ${n.path}`,
      n.filesMaxMb === undefined ? '' : `files ${n.filesMaxMb} MB`,
      n.logLevel === undefined ? '' : `log ${n.logLevel}`,
    ].filter((x) => x !== '');
    lines.push(`  ${n.id} (${n.plugin})${about.map((x) => `, ${x}`).join('')}`);
    for (const [part, values] of [
      ['config', n.config],
      ['settings', n.settings],
    ] as const)
      for (const key of Object.keys(values ?? {}).sort(byText)) {
        const value = values?.[key];
        // A sensitive value (D124) prints as such, whatever its form.
        lines.push(
          `    ${part}.${key}: ${isSensitiveForm(value) ? SENSITIVE_TEXT : stableJson(value)}`
        );
      }
  }
  lines.push('edges:');
  const edges = graph.edges.map((e) => {
    const what = carried(e);
    return `  ${e.from} → ${e.to} (${e.type ?? '?'})${what === '' ? '' : `: ${what}`}`;
  });
  lines.push(...edges.sort(byText));
  return lines.join('\n');
}

/** One line of a line diff: kept (` `), only in the first text (`-`), or only in the second (`+`). */
export interface DiffLine {
  op: ' ' | '-' | '+';
  text: string;
}

/** Past this many cells (lines × lines), `lineDiff` gives up on the shortest diff. */
const DIFF_CELLS = 4_000_000;

/**
 * The lines of `before` and `after` (two printouts, `graphText`) as a diff: their longest common
 * subsequence kept, and what each has besides, a line removed before one added at the same place.
 * Two texts too long for it (`DIFF_CELLS`) give every line removed, then every one added.
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  if (a.length * b.length > DIFF_CELLS)
    return [
      ...a.map((text) => ({ op: '-' as const, text })),
      ...b.map((text) => ({ op: '+' as const, text })),
    ];
  // The length of the longest common subsequence of each pair of suffixes.
  const w = b.length + 1;
  const lcs = new Uint32Array((a.length + 1) * w);
  const at = (i: number, j: number): number => lcs[i * w + j] as number;
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i * w + j] = a[i] === b[j] ? at(i + 1, j + 1) + 1 : Math.max(at(i + 1, j), at(i, j + 1));
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push({ op: ' ', text: a[i] as string });
      i++;
      j++;
    } else if (at(i + 1, j) >= at(i, j + 1)) out.push({ op: '-', text: a[i++] as string });
    else out.push({ op: '+', text: b[j++] as string });
  }
  while (i < a.length) out.push({ op: '-', text: a[i++] as string });
  while (j < b.length) out.push({ op: '+', text: b[j++] as string });
  return out;
}

/** A Mermaid id: the node's, with dashes made underscores. */
const mermaidId = (id: string): string => id.replaceAll('-', '_');
/** A label, its quotes escaped as Mermaid's entity. */
const label = (text: string): string => `"${text.replaceAll('"', '#quot;')}"`;

/**
 * The graph as a Mermaid flowchart, left to right: a box per node (its id, and its plugin when
 * another's), an arrow per edge from its output to its input, named by the two ports and coloured
 * by its port type (`PORT_TYPE_INFO`). A connector that chat-out edges send through has a second
 * box, `<id> · out`, so that the sends flow left to right too (bot-os.md D60).
 */
export function graphMermaid(graph: Graph): string {
  const lines = ['flowchart LR'];
  for (const n of graph.nodes)
    lines.push(
      `  ${mermaidId(n.id)}[${label(n.plugin === n.id ? n.id : `${n.id}<br/><i>${n.plugin}</i>`)}]`
    );
  const outs = [
    ...new Set(
      graph.edges.flatMap((e) => (e.type === 'chat-out' ? [e.to.split('.')[0] ?? ''] : []))
    ),
  ];
  for (const id of outs) lines.push(`  ${mermaidId(id)}_out[${label(`${id} · out`)}]`);
  graph.edges.forEach((e) => {
    const [from = '', out = ''] = e.from.split('.');
    const [to = '', input = ''] = e.to.split('.');
    const what = carried(e);
    const text = `${out} → ${input}${what === '' ? '' : `<br/>${what}`}`;
    const target = `${mermaidId(to)}${e.type === 'chat-out' ? '_out' : ''}`;
    lines.push(`  ${mermaidId(from)} -- ${label(text)} --> ${target}`);
  });
  graph.edges.forEach((e, i) => {
    if (e.type !== undefined)
      lines.push(`  linkStyle ${i} stroke:${PORT_TYPE_INFO[e.type].colour}`);
  });
  return lines.join('\n');
}

/**
 * Writes the graph to `<dir>/graph.json` (atomically: a temporary file, then a rename). True if it
 * changed. The versions before it are the history's (`GraphFile`, `graph-history.ts`).
 */
export function writeGraphFile(dir: string, graph: Graph): boolean {
  const file = path.join(dir, GRAPH_FILE);
  const text = `${JSON.stringify(graph, null, 2)}\n`;
  let before: string | undefined;
  try {
    before = fs.readFileSync(file, 'utf8');
  } catch {
    before = undefined;
  }
  if (before === text) return false;
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
  return true;
}

/** A graph file's contents, unchecked: the core checks it against the image at load. */
export function readGraphFile(file: string): unknown {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
}

/** A JSON Schema, as zod writes it: what the UI makes its forms from. */
export type JsonSchema = Record<string, unknown>;

/** A port as the graph view draws it: its type, what it carries, and its words. */
export type PortView = (
  | {
      type: 'chat-in' | 'chat-out';
      network?: string;
      /** A chat-in's: the key of its node's config that, set, gives the node this port. */
      when?: string;
      /** A chat-out output's: the commands it declares it sends, and their spacing (D74). */
      commands?: string[];
      minIntervalS?: Record<string, number>;
      /** A chat-out output's (D97): several edges, one per connector. */
      many?: true;
      /** A chat-out output's (D97): an edge naming no chat sends to its connector's owner's. */
      owner?: true;
      /** A chat-out output's (D97): its edge names exactly one chat, `expected` saying which. */
      single?: { pattern?: string; expected?: string };
      /** A chat-in input's (D97): the chat-out output whose one chat its edge reads. */
      sameAs?: string;
    }
  | {
      type: 'events';
      /** Its namespace: the manifest's, or as its node's config names it; none while unresolved. */
      namespace?: string;
      /** The key of its node's config that names its namespace, when the manifest says so. */
      config?: string;
      /**
       * An input's namespace is its edge's (D156): the events output's its one edge comes from;
       * `namespace` is that once an edge binds it.
       */
      edge?: true;
      /** The key of its node's config that, set, gives the node this port (the reactor's `on`). */
      when?: string;
      /** An input's: the event types it needs (D183); an output registering none does not bind it. */
      needs?: string[];
      /**
       * An output's: the event types its plugin registers in its namespace, each with its schema's
       * description (`.describe()`) if it has one (bot-os.md D71).
       */
      types?: EventTypeView[];
    }
  | {
      type: 'interface';
      plugin?: string;
      members: string[];
      /** An input's: the members of `members` its contract marks optional (D214), not needed to bind. */
      optionalMembers?: string[];
      /** An input's: the kind of node it needs (D183). */
      kind?: Kind;
      /**
       * An input's with a contract (D183): the plugins offered whose interface surely does not fit
       * it, with why, for the editor, which cannot compare schemas; a plugin whose ports its node's
       * config declares is not judged here, its node's interface not being its plugin's.
       */
      refuses?: Record<string, string>;
      /** An output's: its plugin's kinds (D179). */
      kinds?: Kind[];
    }
  /** A simulated person's attention (bot-os.md D133): carries nothing of its own. */
  | { type: 'attention' }
  | {
      type: 'commands';
      /** A connector's output: its network. */
      network?: string;
      /** A plugin's input: its commands, by name, in its manifest's order (D109). */
      commands?: string[];
    }
) & {
  /** The port in words (`describePort`). */
  label: string;
  /**
   * An input left unbound fails nothing (`ctx.useOptional`), nor does a chat-out output; another
   * output's is false.
   */
  optional: boolean;
  help?: string;
};

/**
 * An event type a plugin registers (§4.4), with its schema's description, if any, and its payload's
 * JSON Schema, from which a script's editor types its handlers (bot-os.md D74).
 */
export interface EventTypeView {
  type: string;
  help?: string;
  schema?: JsonSchema;
}

/** A member of a node's declared interface (§2 `interface`), with its schemas. */
export interface MemberView {
  name: string;
  help: string;
  input?: JsonSchema;
  output?: JsonSchema;
  /** A command's: its arguments, and whether it is the owner's alone. */
  args?: string;
  owner?: boolean;
}

/** A plugin as the editor shows it (`GET /available`), and each node of it: what it declares. */
export interface PluginView {
  plugin: string;
  description: string;
  kinds: string[];
  /** The icon its nodes are drawn with, one of the editor's (D181); none: its kind's. */
  icon?: string;
  /** Its quick actions (D181): actions of its interface, offered as buttons on its cards. */
  quickActions?: { action: string; label: string; icon?: string }[];
  /**
   * A connector's account: its manifest's on a plugin (the programmatic wiring's), its node's on a
   * node (`nodeAccount`: the one the graph names, else `<network>:<node id>`, D119).
   */
  account?: string;
  /** A connector's network, the part of its accounts before the colon. */
  network?: string;
  configSchema?: JsonSchema;
  /** Its settings' schema; their values in force are the controls' (`GET /status`). */
  settingsSchema?: JsonSchema;
  /** Its input ports (drawn on the left) and output ports (on the right), by name. */
  inputs: Record<string, PortView>;
  outputs: Record<string, PortView>;
  interface: { reads: MemberView[]; actions: MemberView[]; commands: MemberView[] };
  /** It logs in from its node (D116, D118): its credentials in its store. */
  login?: boolean;
  /** A connector to a model, which bills by the call (D117): its node is marked with a coin. */
  model?: boolean;
  /** The keys of its config whose values are never shown back (D124): written, said set or not. */
  configSensitive?: string[];
  /** The paths of its config it takes live (D205): put in force with no restart, edited in views. */
  configLive?: string[];
  /** The event types it registers (§4.4). */
  events: string[];
  /** Where its nodes declare their own inputs in their config, and of which types (D80). */
  configInputs?: { key: string; types: ('events' | 'interface')[] };
  /** The keys of its config that name a chat, picked from a connector's chats (D96). */
  configChats?: ConfigChatView[];
  /** A game bot's readiness state's: its commands, the turn first, with their mechanics (D141). */
  botCommands?: BotCommand[];
  /** A game bot's readiness state's: its bot's username, without `@` (D139, D141). */
  botUsername?: string;
  /**
   * A player's (D137): the key of its config that lists the commands it plays, picked from the
   * `botCommands` of the node its `input` binds, and its chat-out `output` that sends them.
   */
  configPlays?: { key: string; input: string; output: string };
  /** Its node's widget, drawn on its card (D112). */
  widget?: Widget;
  /** A view's (D170): its title, selector and sections, each read from one of its inputs. */
  view?: View;
}

/** A key of a config that names a chat (bot-os.md D96), as the editor picks it. */
export interface ConfigChatView {
  key: string;
  /** The chat-out output, or chat-in input, whose edge leads to the connector; none: its own. */
  output?: string;
  input?: string;
  kinds?: ('private' | 'group' | 'channel' | 'bot')[];
  template?: true;
  /** A connector's key that names its owner's chat (D97). */
  owner?: true;
  /** People it recognises, not chats it sends to: picked with no word on reaching them (D100). */
  sender?: true;
}

/** One node of the graph, as the graph view shows it: its plugin's declarations, and its own. */
export interface NodeView extends PluginView {
  id: string;
  /** Its configuration, as the graph gives it (defaults are the schema's). */
  config?: Record<string, unknown>;
  /**
   * A view's (D170): where it is served (`/v/<path>/`), and the node bound to each of its
   * interface inputs, by port (an input left unbound, none).
   */
  served?: { path: string; bound: Record<string, string> };
  /** The views whose inputs are bound to this node (D170): each view's node and its path. */
  shownIn?: { node: string; path: string }[];
}

/** A zod schema as a JSON Schema, for a form: as its input, what zod cannot say left open. */
export const jsonSchema = (schema: z.ZodType): JsonSchema =>
  z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema;

function inputView(
  p: ManifestInputPort | InputPort,
  declared: ManifestInputPort = p as ManifestInputPort,
  offered: readonly Manifest[] = []
): PortView {
  const base = {
    label: describePort(p),
    optional: p.optional,
    ...(p.help === undefined ? {} : { help: p.help }),
  };
  if (p.type === 'chat-in' || p.type === 'chat-out')
    return {
      type: p.type,
      ...(p.network === undefined ? {} : { network: p.network }),
      ...(p.type === 'chat-in' && p.when !== undefined ? { when: p.when.config } : {}),
      ...(p.type === 'chat-in' && p.sameAs !== undefined ? { sameAs: p.sameAs } : {}),
      ...base,
    };
  if (p.type === 'commands') return { type: 'commands', commands: [...p.commands], ...base };
  if (p.type === 'attention') return { type: 'attention', ...base };
  if (p.type === 'events') {
    const from = declared.type === 'events' ? declared.namespace : undefined;
    return {
      type: 'events',
      ...(typeof p.namespace === 'string' && p.namespace !== '' ? { namespace: p.namespace } : {}),
      ...(from !== undefined && typeof from !== 'string'
        ? 'edge' in from
          ? { edge: true as const }
          : { config: from.config }
        : {}),
      ...(p.when === undefined ? {} : { when: p.when.config }),
      ...(p.types === undefined ? {} : { needs: [...p.types] }),
      ...base,
    };
  }
  return {
    type: 'interface',
    ...(p.plugin === undefined ? {} : { plugin: p.plugin }),
    members: [...p.members],
    ...(optionalMembers(p).length === 0 ? {} : { optionalMembers: optionalMembers(p) }),
    ...(p.kind === undefined ? {} : { kind: p.kind }),
    ...refusals(p, offered),
    ...base,
  };
}

/** The plugins among `offered` whose interface does not fit an input's contract (D183), with why. */
function refusals(
  p: Extract<InputPort, { type: 'interface' }>,
  offered: readonly Manifest[]
): { refuses?: Record<string, string> } {
  if (p.contract === undefined) return {};
  const refuses: Record<string, string> = {};
  for (const m of offered) {
    const out = m.outputs['interface'];
    if (m.node !== undefined || out?.type !== 'interface') continue;
    const why = contractUnfit(p, out);
    if (why !== undefined) refuses[m.id] = why;
  }
  return Object.keys(refuses).length === 0 ? {} : { refuses };
}

/** The event types of `events` in `namespace`, in order, each with its description. */
function typesOf(events: Manifest['events'], namespace: string): EventTypeView[] {
  return Object.keys(events)
    .filter((type) => type.startsWith(`${namespace}.`))
    .sort()
    .map((type) => {
      const schema = events[type] as z.ZodType;
      const help = schema.description;
      return {
        type,
        ...(help === undefined || help === '' ? {} : { help }),
        schema: z.toJSONSchema(schema, { io: 'output', unrepresentable: 'any' }) as JsonSchema,
      };
    });
}

function outputView(p: OutputPort, events: Manifest['events']): PortView {
  if (p.type === 'events')
    return {
      ...structuredClone(p),
      types: typesOf(events, p.namespace),
      label: describePort(p),
      optional: false,
    };
  if (p.type === 'commands')
    return {
      type: 'commands',
      ...(p.network === undefined ? {} : { network: p.network }),
      label: describePort(p),
      optional: false,
      ...(p.help === undefined ? {} : { help: p.help }),
    };
  if (p.type === 'attention')
    return {
      type: 'attention',
      label: describePort(p),
      optional: false,
      ...(p.help === undefined ? {} : { help: p.help }),
    };
  if (p.type === 'interface') {
    // Its members' schemas are the check's (D183), drawn in the node's interface, not here.
    // What it removed (D210) is the check's too.
    const { schemas: _, removed: _removed, ...port } = p;
    return { ...structuredClone(port), label: describePort(p), optional: false };
  }
  if (p.type !== 'chat-out')
    return { ...structuredClone(p), label: describePort(p), optional: false };
  return {
    type: 'chat-out',
    ...(p.network === undefined ? {} : { network: p.network }),
    ...(p.commands === undefined ? {} : { commands: [...p.commands] }),
    ...(p.minIntervalS === undefined ? {} : { minIntervalS: { ...p.minIntervalS } }),
    ...(p.many === true ? { many: true as const } : {}),
    ...(p.owner === true ? { owner: true as const } : {}),
    ...(p.single === undefined
      ? {}
      : {
          single: {
            ...(p.single.pattern === undefined ? {} : { pattern: p.single.pattern }),
            ...(p.single.expected === undefined ? {} : { expected: p.single.expected }),
          },
        }),
    label: describePort(p),
    optional: p.optional,
    ...(p.help === undefined ? {} : { help: p.help }),
  };
}

/**
 * A plugin as the editor shows it: its manifest's ports, interface, secrets and event types, and
 * the JSON Schemas of its config and settings, for the forms (P11).
 */
export function describePlugin(
  m: Manifest,
  /** The plugins offered, for a contract's refusals (D183). */
  offered: readonly Manifest[] = []
): PluginView {
  const i = m.interface;
  return {
    plugin: m.id,
    description: m.description,
    kinds: [...m.kinds],
    ...(m.icon === undefined ? {} : { icon: m.icon }),
    ...(m.quickActions === undefined
      ? {}
      : {
          quickActions: m.quickActions.map((q) => ({
            action: q.action,
            label: q.label,
            ...(q.icon === undefined ? {} : { icon: q.icon }),
          })),
        }),
    ...(m.account === undefined ? {} : { account: m.account, network: networkOf(m.account) }),
    ...(m.config === undefined ? {} : { configSchema: jsonSchema(m.config) }),
    ...(m.settings === undefined ? {} : { settingsSchema: jsonSchema(m.settings) }),
    inputs: Object.fromEntries(
      Object.entries(m.inputs).map(([k, p]) => [k, inputView(p, p, offered)])
    ),
    outputs: Object.fromEntries(
      Object.entries(m.outputs).map(([k, p]) => [k, outputView(p, m.events)])
    ),
    interface: {
      reads: Object.entries(i.state ?? {}).map(([name, r]) => ({
        name,
        help: r.help,
        ...(r.input === undefined ? {} : { input: jsonSchema(r.input) }),
        output: jsonSchema(r.output),
      })),
      actions: Object.entries(i.actions ?? {}).map(([name, a]) => ({
        name,
        help: a.help,
        input: jsonSchema(a.input),
        ...(a.output === undefined ? {} : { output: jsonSchema(a.output) }),
      })),
      commands: Object.entries(i.commands ?? {}).map(([name, c]) => ({
        name,
        help: c.help,
        ...(c.args === undefined ? {} : { args: c.args }),
        owner: c.owner,
      })),
    },
    ...(m.configSensitive.length === 0 ? {} : { configSensitive: [...m.configSensitive] }),
    ...(m.configLive.length === 0 ? {} : { configLive: [...m.configLive] }),
    ...(m.login ? { login: true } : {}),
    ...(m.model ? { model: true } : {}),
    events: Object.keys(m.events).sort(),
    ...(m.configInputs === undefined
      ? {}
      : { configInputs: { key: m.configInputs.key, types: [...m.configInputs.types] } }),
    ...(m.configChats.length === 0
      ? {}
      : { configChats: m.configChats.map((c) => structuredClone(c) as ConfigChatView) }),
    ...(m.botCommands === undefined ? {} : { botCommands: structuredClone(m.botCommands) }),
    ...(m.botUsername === undefined ? {} : { botUsername: m.botUsername }),
    ...(m.configPlays === undefined ? {} : { configPlays: { ...m.configPlays } }),
    ...(m.widget === undefined ? {} : { widget: structuredClone(m.widget) }),
    ...(m.view === undefined ? {} : { view: structuredClone(m.view) }),
  };
}

/**
 * A node's input ports as the editor draws them, resolved from its config (§2.1, `nodeInputs`):
 * each with what its manifest declared (the config key its namespace comes from, its `when`).
 */
export function describeInputs(
  m: Manifest,
  ports: Readonly<Record<string, InputPort>>,
  /** The plugins offered, for a contract's refusals (D183). */
  offered: readonly Manifest[] = []
): Record<string, PortView> {
  return Object.fromEntries(
    Object.entries(ports).map(([k, p]) => [k, inputView(p, m.inputs[k] ?? p, offered)])
  );
}

/**
 * Each node of the graph as the graph view shows it: its plugin's manifest (`describePlugin`), with
 * the node's own account and configuration, and its input ports as its config resolves them (§2.1):
 * the ones given, or resolved from the graph's node.
 */
export function describeNodes(
  nodes: readonly { id: string; manifest: Manifest; ports?: Record<string, InputPort> }[],
  graph: Graph
): NodeView[] {
  // Each view's bound nodes (D170), by its inputs: an edge's output node, to the view's port.
  const served = new Map<string, { path: string; bound: Record<string, string> }>();
  for (const { id, manifest: m } of nodes) {
    if (m.view === undefined) continue;
    const bound: Record<string, string> = {};
    for (const e of graph.edges) {
      const [to = '', port = ''] = e.to.split('.');
      if (to !== id || m.inputs[port]?.type !== 'interface') continue;
      bound[port] = e.from.split('.')[0] ?? '';
    }
    served.set(id, { path: viewPath(graph.nodes.find((n) => n.id === id) ?? { id }), bound });
  }
  return nodes.map(({ id, manifest: m, ports }) => {
    const node = graph.nodes.find((n) => n.id === id);
    const { account: _, ...plugin } = describePlugin(m);
    const account = nodeAccount(id, m, node?.account);
    const resolved = ports ?? nodeInputs(m, node?.config).ports;
    const view = served.get(id);
    const shownIn = [...served]
      .filter(([, v]) => Object.values(v.bound).includes(id))
      .map(([node, v]) => ({ node, path: v.path }));
    return {
      id,
      ...plugin,
      inputs: describeInputs(m, resolved),
      ...(account === undefined ? {} : { account }),
      // Its sensitive values shown as set, never as they are (D124).
      ...(node?.config === undefined ? {} : { config: hideConfig(node.config, m.configSensitive) }),
      ...(view === undefined ? {} : { served: view }),
      ...(shownIn.length === 0 ? {} : { shownIn }),
    };
  });
}
