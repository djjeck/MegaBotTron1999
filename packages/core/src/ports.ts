/**
 * Ports (docs/bot-os-api.md §2.1, P17, D27): what a plugin consumes (its inputs, drawn on the left)
 * and what it produces (its outputs, on the right), each of a port type the core defines. An edge of
 * the instance's graph (packages/core/src/graph.ts) binds an input to an output of the same
 * type; the edges are the permissions (P6): a plugin reads a chat, sends through an outbox, uses an
 * interface or hears a namespace's events only through a port an edge binds.
 *
 * - `chat-in`: the chats a plugin reads, from a connector's account (bot-os.md D60). A connector's
 *   output; a parser's input, on its left. Bound, it carries the chats read (`reads`).
 * - `chat-out`: what a plugin sends, to a connector's account. A plugin's output, on its right; the
 *   connector's input. Bound, it carries the chats sent to (`sends`) and the commands sent
 *   (`commands`). Data flows left to right: the connector reads on the left of the graph, and is
 *   written to on its right.
 * - `events`: the events of a namespace, from the plugins that register it. The manifest names the
 *   namespace, or the key of its node's config that does (`{ config: 'on' }`), so that a plugin
 *   that learns what it listens to from its config (the reactor) has the port resolved per node;
 *   or `{ edge: true }` (bot-os.md D156): the namespace of the events output its one edge comes
 *   from, a collection's or a script node's own id, resolved by the graph, so that wiring the edge
 *   is enough. An input may name the event types it needs (`types`, bot-os.md D183): an output
 *   whose plugin registers none of them does not bind it.
 * - `interface`: a plugin's declared interface (§2): its reads and actions; an input names the
 *   members it uses, none for a plugin it only needs started first. An input that names no plugin
 *   is a contract: any interface that declares its members binds it, of a node of the kind it
 *   names (`kind`, bot-os.md D183) when it names one, whose members' schemas fit its `contract`
 *   when it carries one.
 * - `commands`: a plugin's chat commands (§2 `interface.commands`, bot-os.md D109), served by a
 *   connector that answers them in its chats (a `telegram-bot`, its chat surface). The connector's
 *   output, declared (`{ type: 'commands' }`); the plugin's input, derived from its manifest's
 *   commands, on its left. Bound, it carries which of them it serves (`serves`), the chats it answers
 *   in (`chats`, `privateChats`), who may ask (`senders`), how often (`userIntervalS`,
 *   `chatIntervalS`, D252) and whether it is a dry run (`dryRun`). No edge, no chat command.
 * - `attention` (bot-os.md D133): a simulated person's attention, from the node that holds it (its
 *   output, on its right) to each node that plays when that person sits down (its input, on its
 *   left): many players to one person, one person to a player. Bound, it carries nothing: the core
 *   hands the player what the person's node offers it (`ctx.attention`, its instance's
 *   `attention`), which the two plugins agree on, as an interface's members.
 *
 * Nothing in here knows of any game or any network.
 */
import { z } from 'zod';
import { type MemberSchemas, memberUnfit } from './schema-fit.ts';

/**
 * The kinds of node (bot-os.md D179), as a manifest declares them and an interface input names the
 * one it needs (D183).
 */
export const KINDS = [
  'connector',
  'parser',
  'actor',
  // A game's state, a collection, a script with no sends: the graph's data (`stats` until D181).
  'state',
  'agent',
  'simulator',
  'view',
  // A simulated person, whose sittings its players share (D133); its attention output confirms it (D179).
  'attention',
] as const;
export type Kind = (typeof KINDS)[number];

/** The port types, by their stable id. */
export const PORT_TYPES = [
  'chat-in',
  'chat-out',
  'events',
  'interface',
  'commands',
  'attention',
] as const;
export type PortType = (typeof PORT_TYPES)[number];

/** What the UI shows of a port type: stable, so that a drawing keeps its look. */
export interface PortTypeInfo {
  id: PortType;
  /** A human description. */
  description: string;
  /** A shape hint for the drawing. */
  shape: 'circle' | 'diamond' | 'square';
  /** A colour hint, as CSS. */
  colour: string;
}

export const PORT_TYPE_INFO: Readonly<Record<PortType, PortTypeInfo>> = {
  'chat-in': {
    id: 'chat-in',
    description:
      'The chats read from a connector’s account: from the connector, on its left, to a plugin that reads them',
    shape: 'circle',
    colour: '#2f7ed8',
  },
  'chat-out': {
    id: 'chat-out',
    description:
      'What a plugin sends through a connector’s account, the chats sent to and the commands sent: from the plugin to the connector, on its right',
    shape: 'circle',
    colour: '#8a4fd1',
  },
  events: {
    id: 'events',
    description: 'The typed events of a namespace (a game, or a plugin’s own), as published',
    shape: 'diamond',
    colour: '#d97b29',
  },
  interface: {
    id: 'interface',
    description: 'A plugin’s declared interface: its reads and actions, and its start before',
    shape: 'square',
    colour: '#3a9a5b',
  },
  commands: {
    id: 'commands',
    description:
      'A plugin’s chat commands, served by a connector in the chats its edge names, to whom it names: from the connector to the plugin',
    shape: 'diamond',
    colour: '#c2407a',
  },
  attention: {
    id: 'attention',
    description:
      'A simulated person’s attention: the sittings they play in and their pace, from the node that holds it to each node that plays then',
    shape: 'square',
    colour: '#b8860b',
  },
};

/** A port's name in a manifest: lower-case words and dashes, as an id. */
export const PORT_NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
/** A network, the part of an account before the colon (`irc`, `telegram-bot`). */
export const NETWORK = /^[a-z][a-z0-9-]*$/u;
const ID = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
/** A member of an interface, as an input names it: `state.<read>` or `actions.<action>`. */
const MEMBER = /^(?:state|actions)\.[A-Za-z_$][\w$]*$/u;
const zodSchema = z.custom<z.ZodType>((v) => v instanceof z.ZodType, 'expected a zod schema');
/** An event type, `<namespace>.<name>` (as the manifest's `EVENT_TYPE`). */
const EVENT_TYPE = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*\.[a-z][A-Za-z0-9]*$/u;

const chats = z.array(z.string().min(1));

/** A chat-in edge's `reads` meaning every chat its connector monitors (bot-os.md D62). */
export const ANY_CHAT = '*';
/** In a chat-in edge's `senders`, the account's own messages (bot-os.md D62). */
export const ME = 'me';
/** In a commands edge's `senders`, the connector's owner (bot-os.md D109: its `owner()`). */
export const OWNER = 'owner';

/**
 * What a bound chat carries: the chats read (a chat-in edge's: a list, or `'*'`, any chat its
 * connector monitors) and the senders read from (`senders`: usernames, with `me` for the account's
 * own messages; none: anyone), the chats sent to and the commands (first words) sent (a chat-out
 * edge's). Each edge carries only its own: the others are empty.
 */
/** A chat-in's reads: the chats, or `'*'`. */
export const readsSchema = z.union([z.literal(ANY_CHAT), chats]);

export const chatBindingSchema = z.strictObject({
  reads: readsSchema.default([]),
  /** The senders it hears, by username (`@QuestBot`), `me` for the account's own; none: anyone. */
  senders: chats.optional(),
  sends: chats.default([]),
  /** The commands it may send, by their first word (`!roll`); none: any text. */
  commands: chats.optional(),
  /**
   * A queued send's least seconds between two sends of a command in one chat (bot-os.md D73), by
   * the command's first word; a command not named: the connector's default.
   */
  minIntervalS: z.record(z.string().min(1), z.number().nonnegative()).optional(),
  /**
   * It lets photos through where it names its `commands` (bot-os.md D150): a photo has no first
   * word, so an edge that names its commands refuses one unless it says so. None: no photo, where
   * it names commands; any, where it names none.
   */
  photos: z.boolean().optional(),
  /**
   * A chat-in edge's: whether its node may reply, with text, to a message it delivered (bot-os.md
   * D233, the handle's `reply`). None: it may; `false`: it may not.
   */
  replies: z.boolean().optional(),
});
export type ChatBinding = z.output<typeof chatBindingSchema>;

const common = {
  /** What it is for, for the UI and the agents. */
  help: z.string().min(1).optional(),
  /**
   * An optional input may be left unbound, imposes no order and fails nothing: the plugin asks for
   * it when it needs it (`ctx.useOptional`), and does without while its other end is not running.
   */
  optional: z.boolean().default(false),
};

/** A key of a node's config, as a port names it. */
const configKey = z.strictObject({
  config: z.string().regex(/^[A-Za-z_$][\w$]*$/u, 'expected a config key'),
});

/** An events input's namespace, from its edge (D156): the events output's it comes from. */
const fromEdge = z.strictObject({ edge: z.literal(true) });

/**
 * An input port, as a manifest declares it. `bind` is the edge the programmatic wiring gives it
 * by default (the core's default graph); an explicit graph binds it as it says.
 */
export const inputSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('chat-in'),
    /** The network it reads; none: any. */
    network: z.string().regex(NETWORK).optional(),
    /**
     * The key of its node's config that, set, gives the node this port; unset, the node has none
     * (`resolveInputs`): a reactor reads a chat only with a `match`.
     */
    when: configKey.optional(),
    /**
     * The chat-out output of its node whose one chat (its `single`) its edge reads, that chat
     * alone (bot-os.md D97): the turn actor read the bot's chat it sent to, until D99.
     */
    sameAs: z.string().min(1).optional(),
    ...common,
    bind: z
      .strictObject({
        node: z.string().regex(ID),
        reads: chatBindingSchema.shape.reads,
        senders: chatBindingSchema.shape.senders,
      })
      .optional(),
  }),
  z.strictObject({
    type: z.literal('events'),
    /**
     * Its namespace; or `{ config: key }`, the key of its node's config whose value names it (a
     * namespace, or an event type of it), resolved per node (`resolveInputs`); or `{ edge: true }`
     * (D156), the namespace of the events output its edge comes from, resolved by the graph: the
     * port always exists, takes one edge from any events output, and hears nothing without one.
     */
    namespace: z.union([z.string().regex(ID), configKey, fromEdge]),
    /**
     * The key of its node's config that, set, gives the node this port, as a chat-in's: unset, the
     * node has none; set, it is required unless `optional` (a reactor on events must hear some).
     */
    when: configKey.optional(),
    /**
     * The event types it needs (bot-os.md D183), each `<namespace>.<name>`: an events output whose
     * plugin registers none of them does not bind it (each type is one plugin's, so an input that
     * needs several may take an edge from each). None: any of its namespace.
     */
    types: z
      .array(z.string().regex(EVENT_TYPE, 'expected an event type, <namespace>.<name>'))
      .min(1)
      .optional(),
    ...common,
    /** By default, every other node whose plugin registers the namespace. */
    bind: z.strictObject({ nodes: z.array(z.string().regex(ID)) }).optional(),
  }),
  z
    .strictObject({
      type: z.literal('interface'),
      /**
       * The plugin whose interface it uses; none: any plugin whose interface declares the members
       * (a contract), so that each instance of one plugin may use another's.
       */
      plugin: z.string().regex(ID).optional(),
      /** The members it uses (`state.game`, `actions.review`); none: it only needs it first. */
      members: z.array(z.string().min(1)).default([]),
      /**
       * The kind of node it needs (bot-os.md D183): only an interface of a plugin of that kind binds
       * it, and the editor draws it in that kind's colour. A contract's way to say what it takes.
       */
      kind: z.enum(KINDS).optional(),
      /**
       * Its contract (bot-os.md D183): the schemas of the members it uses, by member, each its
       * `input` (what it sends: an action's, a read's) and `output` (what it expects back), as zod
       * schemas. Only an interface whose members' schemas fit them binds it: what it sends taken by
       * the member, what the member gives fitting what it expects. Its members are among `members`.
       * A member marked `optional` (D214) need not be offered: an interface without it binds, and
       * the node using it finds it absent (`undefined` in its `state` or `actions`); offered, its
       * schemas must fit as any other's.
       */
      contract: z
        .record(
          z.string().regex(MEMBER, 'expected state.<read> or actions.<action>'),
          z.strictObject({
            input: zodSchema.optional(),
            output: zodSchema.optional(),
            optional: z.boolean().optional(),
          })
        )
        .optional(),
      ...common,
      /** By default, the node whose id is the plugin's; a contract has no default. */
      bind: z.strictObject({ node: z.string().regex(ID) }).optional(),
    })
    .refine((p) => p.plugin !== undefined || p.members.length > 0 || p.kind !== undefined, {
      message: 'an interface input names its plugin, the members it uses, or its kind',
      path: ['members'],
    }),
  z.strictObject({
    type: z.literal('attention'),
    ...common,
    /** By default, the node of this id (bot-os.md D133). */
    bind: z.strictObject({ node: z.string().regex(ID) }).optional(),
  }),
]);

/**
 * An output port a manifest declares: a chat-out, what it sends through a connector's account
 * (the others, a connector's chat-in, events and interface, are derived from the manifest).
 * Required unless `optional`: the plugin needs the connector started first.
 */
export const outputSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('chat-out'),
    /** The network it sends on; none: any. */
    network: z.string().regex(NETWORK).optional(),
    /**
     * The commands it sends, by their first word, declared (bot-os.md D74): an edge from it may
     * allow only these (the check refuses one that allows another, or any text), and a new edge
     * drawn from it starts with them. None: whatever its edge allows.
     */
    commands: chats.min(1).optional(),
    /**
     * It sends photos too (bot-os.md D150): any edge from it lets them through, its `commands`
     * restricting its texts alone.
     */
    photos: z.literal(true).optional(),
    /**
     * The least seconds between two queued sends of a command in one chat, by its first word, as
     * the plugin needs them (D73, D74): its edge's own `minIntervalS` wins for a command it names.
     */
    minIntervalS: chatBindingSchema.shape.minIntervalS,
    /**
     * Several edges may leave it, one per connector (bot-os.md D97): its node sends through each
     * (`ctx.outboxes`), as `owner-notice` tells the owner on Telegram and IRC at once. Without it,
     * one edge.
     */
    many: z.literal(true).optional(),
    /**
     * An edge from it that names no chat sends to its connector's owner's chat (bot-os.md D95,
     * D97: `Connector.owner()`, a `telegram-bot`'s `owner`), which the outbox lets it reach.
     */
    owner: z.literal(true).optional(),
    /**
     * Its edge names exactly one chat (bot-os.md D97), the one its node sends to (`OutboxHandle.
     * chats()`), matching `pattern` (a regular expression) when given; `expected` says what it is,
     * in the check's words (`the bot's @username`).
     */
    single: z
      .strictObject({
        pattern: z.string().min(1).optional(),
        expected: z.string().min(1).optional(),
      })
      .optional(),
    ...common,
    bind: z
      .strictObject({
        node: z.string().regex(ID),
        sends: chatBindingSchema.shape.sends,
        commands: chatBindingSchema.shape.commands,
        minIntervalS: chatBindingSchema.shape.minIntervalS,
      })
      .optional(),
  }),
  /**
   * A connector's: it serves the plugins' chat commands (bot-os.md D109), answering each where the
   * edge to the plugin says. Of its account's network.
   */
  z.strictObject({
    type: z.literal('commands'),
    help: z.string().min(1).optional(),
  }),
  /**
   * A simulated person's attention (bot-os.md D133), for the nodes that play when they sit down:
   * any number of edges leave it, one per player.
   */
  z.strictObject({
    type: z.literal('attention'),
    help: z.string().min(1).optional(),
  }),
]);
export type DeclaredOutput = z.output<typeof outputSchema>;
export type OutputPortInput = z.input<typeof outputSchema>;

/** An input port as a manifest declares it, parsed: chat-in, events, interface or attention. */
export type DeclaredInput = z.output<typeof inputSchema>;
export type InputPortInput = z.input<typeof inputSchema>;
/** A connector's chat-out input, derived from its account: what the plugins send through it. */
export interface ChatOutInput {
  type: 'chat-out';
  network?: string;
  optional: boolean;
  help?: string;
}
/**
 * An input port of a manifest as the core holds it: as declared, with a connector's chat-out and a
 * plugin's commands input added.
 */
export type ManifestInputPort = DeclaredInput | ChatOutInput | CommandsInput;
/**
 * A plugin's commands input, derived from its manifest's `interface.commands` (bot-os.md D109):
 * the connectors that serve them, each edge saying which, where and to whom. Optional: a plugin
 * with no edge there runs, and no chat asks it anything.
 */
export interface CommandsInput {
  type: 'commands';
  /** Its commands, by name, in the manifest's order. */
  commands: string[];
  optional: true;
  help?: string;
}
/** The name of the derived commands input (and of a connector's commands output). */
export const COMMANDS_PORT = 'commands';
/** An events input's namespace as declared: a namespace, or the config key that names one. */
export type NamespaceSource = Extract<DeclaredInput, { type: 'events' }>['namespace'];
/**
 * An input port of a node: its namespace resolved (`resolveInputs`), as the graph compares it. An
 * events input whose namespace is its edge's (`edge`, D156) has `''` until the graph binds it,
 * then the namespace of the events output its edge comes from.
 */
export type InputPort =
  | Exclude<ManifestInputPort, { type: 'events' }>
  | (Omit<Extract<DeclaredInput, { type: 'events' }>, 'namespace'> & {
      namespace: string;
      edge?: true;
    });

/** Whether an events input's namespace, as declared, is its edge's (D156). */
export const isFromEdge = (namespace: NamespaceSource): namespace is { edge: true } =>
  typeof namespace === 'object' && 'edge' in namespace;

/** An output port: a connector's chat-in, a declared chat-out, and the derived events and interface. */
export type OutputPort =
  | { type: 'chat-in'; network: string }
  | Exclude<DeclaredOutput, { type: 'commands' }>
  | (Extract<DeclaredOutput, { type: 'commands' }> & { network?: string })
  | {
      type: 'events';
      namespace: string;
      /** The event types its plugin registers in its namespace (D183); undefined: unknown. */
      types?: string[];
    }
  | {
      type: 'interface';
      plugin: string;
      members: string[];
      /** Its plugin's kinds (D179), which an input's `kind` names one of (D183). */
      kinds?: Kind[];
      /** Its members' schemas (D183), for a contract to compare; not drawn. */
      schemas?: Record<string, MemberSchemas>;
      /**
       * Members its plugin once offered and removed, each with what replaces it (bot-os.md D210),
       * said where an input still needs one; not drawn.
       */
      removed?: Record<string, string>;
    };

/**
 * A port in words: `chat-in of irc`, `chat-out of any network`, `events of dice`, `interface of
 * dice`; an events input whose namespace its node's config names, unresolved, `events of config on`.
 */
export function describePort(p: ManifestInputPort | InputPort | OutputPort): string {
  if (p.type === 'chat-in' || p.type === 'chat-out')
    return `${p.type} of ${p.network ?? 'any network'}`;
  if (p.type === 'commands')
    return 'commands' in p ? 'commands' : `commands of ${p.network ?? 'any network'}`;
  if (p.type === 'attention') return 'attention';
  if (p.type === 'events') {
    if (typeof p.namespace === 'string')
      return 'edge' in p && p.edge === true && p.namespace === ''
        ? 'events of the node its edge comes from'
        : `events of ${p.namespace}`;
    return isFromEdge(p.namespace)
      ? 'events of the node its edge comes from'
      : `events of config ${p.namespace.config}`;
  }
  if (p.plugin !== undefined) return `interface of ${p.plugin}`;
  const kind = 'kind' in p && p.kind !== undefined ? p.kind : undefined;
  const members = p.members.length === 0 ? '' : `with ${p.members.join(', ')}`;
  return kind === undefined
    ? `interface ${members}`
    : `interface of ${/^[aeiou]/u.test(kind) ? 'an' : 'a'} ${kind}${members === '' ? '' : ` ${members}`}`;
}

/** Why an output cannot feed an input, or undefined if it can. */
export function mismatch(input: InputPort, output: OutputPort): string | undefined {
  const no = `${describePort(output)} cannot bind ${describePort(input)}`;
  if (input.type === 'chat-in')
    return output.type === 'chat-in' && (input.network ?? output.network) === output.network
      ? undefined
      : no;
  if (input.type === 'chat-out')
    return output.type === 'chat-out' &&
      (output.network === undefined ||
        input.network === undefined ||
        output.network === input.network)
      ? undefined
      : no;
  if (input.type === 'events') {
    if (output.type !== 'events' || (input.edge !== true && input.namespace !== output.namespace))
      return no;
    // The types it needs (D183): an output that registers none of them brings it nothing.
    const needs = input.types ?? [];
    return needs.length === 0 ||
      output.types === undefined ||
      needs.some((t) => output.types?.includes(t) === true)
      ? undefined
      : `${describePort(output)} registers none of ${needs.join(', ')}: ${no}`;
  }
  if (input.type === 'commands') return output.type === 'commands' ? undefined : no;
  if (input.type === 'attention') return output.type === 'attention' ? undefined : no;
  if (output.type === 'commands' || output.type === 'attention') return no;
  if (output.type !== 'interface' || (input.plugin ?? output.plugin) !== output.plugin) return no;
  // The kind it needs (D183): an interface of a plugin of another kind does not bind it.
  if (input.kind !== undefined && output.kinds !== undefined && !output.kinds.includes(input.kind))
    return `${output.plugin} is not ${/^[aeiou]/u.test(input.kind) ? 'an' : 'a'} ${input.kind}: ${no}`;
  const members = [...new Set([...input.members, ...Object.keys(input.contract ?? {})])];
  // A member its contract marks optional (D214) need not be offered.
  const optional = optionalMembers(input);
  const missing = members.filter((m) => !output.members.includes(m) && !optional.includes(m));
  if (missing.length > 0) {
    // A member its plugin removed says what replaces it (D210).
    const removed = missing.flatMap((m) => {
      const instead = output.removed?.[m];
      return instead === undefined ? [] : [`${m} was removed: ${instead}`];
    });
    return `${output.plugin} does not declare ${missing.join(', ')}${removed.length === 0 ? '' : ` (${removed.join('; ')})`}`;
  }
  return contractUnfit(input, output);
}

/**
 * The members an interface input's contract marks optional (bot-os.md D214): an interface that
 * offers none of them still binds it, and its node finds each one absent.
 */
export function optionalMembers(input: {
  contract?: Record<string, { optional?: boolean | undefined }> | undefined;
}): string[] {
  return Object.entries(input.contract ?? {}).flatMap(([m, c]) => (c.optional === true ? [m] : []));
}

/**
 * Why an interface does not fit an interface input's contract (D183), its members' schemas as the
 * contract expects them, or undefined (no contract, or a member not offered, which `mismatch`
 * says).
 */
export function contractUnfit(
  input: Extract<InputPort, { type: 'interface' }>,
  output: Extract<OutputPort, { type: 'interface' }>
): string | undefined {
  for (const [member, expected] of Object.entries(input.contract ?? {})) {
    const offered = output.schemas?.[member];
    const why = offered === undefined ? undefined : memberUnfit(member, offered, expected);
    if (why !== undefined) return `${output.plugin} does not fit its contract: ${why}`;
  }
  return undefined;
}

/**
 * The namespace a config value names: a namespace (`dice`), or an event type's (`dice.roll`);
 * undefined if it names neither.
 */
export function namespaceOf(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const ns = value.includes('.') ? value.slice(0, value.indexOf('.')) : value;
  return ID.test(ns) ? ns : undefined;
}

/**
 * A node's input ports, each resolved from its node's `config` when the manifest says so: an
 * events input's namespace (`{ config: key }`), the namespace the key's value names, or the event
 * type's (one from its edge, `{ edge: true }`, is there with `''`, for the graph to resolve); a chat-in or events input's presence (`when: { config: key }`), there only while the key
 * is set (and not false). An events input whose namespace key is not set is left out if it is optional or has such
 * a `when` (the node has no such port), and is a problem if it is required; one whose value names
 * no namespace is a problem. Each problem names the port; the caller names the node.
 */
export function resolveInputs(
  inputs: Readonly<Record<string, ManifestInputPort>>,
  config: Readonly<Record<string, unknown>> | undefined
): { ports: Record<string, InputPort>; problems: string[] } {
  const ports: Record<string, InputPort> = {};
  const problems: string[] = [];
  // A key set to false sets nothing: a switch off (an attention's followsMyPlay, D138).
  const set = (key: string): boolean =>
    config?.[key] !== undefined && config[key] !== null && config[key] !== false;
  for (const [name, p] of Object.entries(inputs)) {
    if (
      (p.type === 'chat-in' || p.type === 'events') &&
      p.when !== undefined &&
      !set(p.when.config)
    )
      continue;
    if (p.type !== 'events' || typeof p.namespace === 'string') {
      ports[name] = p as InputPort;
      continue;
    }
    // Its edge's (D156): always there, its namespace the graph's to resolve.
    if (isFromEdge(p.namespace)) {
      ports[name] = { ...p, namespace: '', edge: true };
      continue;
    }
    const key = p.namespace.config;
    const value = config?.[key];
    const ns = namespaceOf(value);
    // An event type named (`dice.roll`) is the one it needs (D183), unless it names its own.
    if (ns !== undefined)
      ports[name] = {
        ...p,
        namespace: ns,
        ...(p.types === undefined && typeof value === 'string' && value.includes('.')
          ? { types: [value] }
          : {}),
      };
    else if (set(key))
      problems.push(
        `input port ${name}: its namespace comes from config ${key}, and ${JSON.stringify(value)} names no event type or namespace`
      );
    else if (!p.optional)
      problems.push(`input port ${name}: its namespace comes from config ${key}, which is not set`);
  }
  return { ports, problems };
}
