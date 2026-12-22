/**
 * A plugin as its author writes it (docs/bot-os-api.md §1): a manifest, and `create`, which makes
 * the running instance from the context the core gives it. A plugin keeps no global state: all it
 * holds hangs off its instance, so that tests can make as many as they like.
 */
import { type BusHandle } from './bus.ts';
import { type Clock } from './clock.ts';
import {
  type Answer,
  type Buttons,
  type CommandHandler,
  type CommandPhoto,
  type ReplyAddress,
} from './commands.ts';
import {
  type ChatSurface,
  type Connector,
  type ConnectorHandle,
  type Inbound,
  type ReadFilter,
} from './connector.ts';
import { type OwnCost } from './costs.ts';
import { type DriftReporter } from './drift.ts';
import { type LogCursor, type LogEntry, type LogTail } from './event-log.ts';
import { type Login } from './login.ts';
import { type ManifestInput } from './manifest.ts';
import { type Media } from './media.ts';
import { type Level, type NoticeOptions, type NoticesHandle } from './notices.ts';
import { type OutboxHandle, type QueuedSend, type TextFormat } from './outbox.ts';
import { type PeopleReader } from './people.ts';
import { type Render } from './render.ts';
import { type Scheduler } from './scheduler.ts';
import { type SettingValue } from './settings.ts';
import { type StateView } from './state-view.ts';
import { type Store } from './store.ts';
import { type SummaryHandle } from './summary.ts';

/**
 * A plugin's log lines, on stdout, prefixed with its id (bot-os.md D204): each printed while it is
 * at or above its node's level (`info` by default, so `debug` lines only for a node lowered to it),
 * the same line repeated collapsed into one with a count.
 */
export interface Logger {
  /** A routine step, printed only while its node is followed closely (its level `debug`). */
  debug(line: string): void;
  info(line: string): void;
  warn(line: string): void;
  error(line: string): void;
}

/**
 * A photo a reply through a chat-in handle sends (bot-os.md D251): the picture, as a `Media`
 * (§4.18), and the words under it, at most `CAPTION_MAX` characters, written as the reply's
 * `format` says.
 */
export interface ReplyPhoto {
  photo: Media;
  caption?: string | undefined;
}

/** What a reply through a chat-in handle carries beside its text (bot-os.md D233, D237). */
export interface ReplyOptions {
  /** How the text is written: Markdown or Telegram HTML (D164); plain without. */
  format?: TextFormat;
  /**
   * Rows of buttons, each a command a tap runs (D237), as an answer's (`/report 8`): it runs where
   * a commands edge from the connector serves that command in that chat, and redraws the reply.
   */
  buttons?: Buttons;
}

/** A hold on a person's next message (bot-os.md D237): where, on whom, and for how long. */
export interface HoldOptions {
  /** The private chat, as the connector names it (a Telegram chat's id). */
  chat: string;
  /** The person, by the network's id (`Inbound.senderId`); a username is refused. */
  person: string;
  /** How long it holds at most, in ms: more than 0, at most `HOLD_MAX_MS` (an hour). */
  forMs: number;
}

/** A hold taken (bot-os.md D237). */
export interface MessageHold {
  /** Ends it now, if it still stands: the person's next message goes as any does. */
  release(): void;
}

/**
 * A plugin's handle on the connector of one of its chat-in edges (§4.5): what it reads, a reaction
 * or a reply to a message it read (bot-os.md D232, D233), a hold on a person's next message, and
 * the removal of a message's buttons it sent (D237), an edit of its text (D239) or its picture
 * (D240), or its deletion from a private chat (D254).
 */
export interface ChatInHandle extends ConnectorHandle {
  /**
   * Reacts to `message` with one emoji, or clears the account's reaction (`null`), on this
   * handle's account, in the message's chat, queued through that account's outbox as
   * `enqueue(chat, { react, message: id })` is (D231: the same checks, pace, dry run and log). Its
   * reach is the message itself: one the node read through a chat-in edge on this account, live
   * (not played back, D83), in the last `READ_REACH_MS`, reaches its chat with no chat-out edge
   * naming it; any other goes only where its chat-out edges send. Only a reaction: a text or a
   * photo needs an edge. A dry run when every chat-out edge of the node to this account is one.
   */
  react(message: { chat: string; id?: string | undefined }, emoji: string | null): QueuedSend;
  /**
   * Replies to `message` with `text`, on this handle's account, in the message's chat, as a reply
   * to it where the network has replies (Telegram), queued through that account's outbox as
   * `enqueue(chat, text, { replyTo: id })` is (the same checks, pace, dry run and log, bot-os.md
   * D233). Its reach is a reaction's (D232), but by an edge that allows replies: a message the node
   * read through such an edge on this account, live, in the last `READ_REACH_MS`, reaches its chat
   * with no chat-out edge naming it; any other goes only where its chat-out edges send. Through an
   * edge that says `replies: false`, refused. A text, formatted as `options.format` says, with
   * `options.buttons` (D237) where the connector carries a reply's buttons (`telegram-bot`; refused
   * through any other). Or a photo (D251), `{ photo, caption? }`, its caption formatted as
   * `options.format` says, queued as `enqueue(chat, { photo, caption, replyTo: id })` is, with a
   * text reply's reach, buttons, pace, dry run and log: a photo `photoRefusal` refuses, and a
   * connector that sends none (IRC), settle it `refused`, with why. Its result carries the
   * message's `id`.
   */
  reply(
    message: { chat: string; id?: string | undefined },
    reply: string | ReplyPhoto,
    options?: ReplyOptions
  ): QueuedSend;
  /**
   * Holds the next message of `person` in the private chat `chat` for this node (D237): delivered to
   * the handlers it set through this handle (`onMessage`) alone, `held: true`, before every other
   * reader and every command (a command among them, as text); a tap on a button is not held. It
   * ends at that message, at `release()`, after `forMs` (at most an hour) or at a restart. Taken
   * again by this node, it replaces its own; refused (thrown, with why) while another node's stands
   * there, for a chat this edge does not read or that is not private, a person its `senders` keep
   * out or named otherwise than by id, a `forMs` out of range, and on a connector that holds
   * nothing. Released when the node stops. Logged: taken, delivered, released, expired.
   */
  hold(options: HoldOptions): MessageHold;
  /**
   * Removes the buttons of `message` in `chat` (D237), a message the core sent for this node on
   * this handle's account in the last `READ_REACH_MS` (an answer, a reply, an outbox's send: their
   * ids, kept in memory), queued through that account's outbox as a reaction is (the same checks,
   * pace, dry run and log); any other is refused.
   */
  clearButtons(target: { chat: string; message: string }): QueuedSend;
  /**
   * Deletes `message` in `chat` (D254), a message the core sent for this node on this handle's
   * account in the last `READ_REACH_MS`, as `clearButtons` reaches (any other refused), in a chat
   * the connector says is private (any other refused), queued through that account's outbox as a
   * clearing is (the same checks, pace, dry run and log, its text never logged). In any handler:
   * no tap is needed. A connector that cannot delete refuses it; a message the network can no
   * longer delete (gone already, or too old) is no failure, which the connector logs.
   */
  deleteMessage(target: { chat: string; message: string }): QueuedSend;
  /**
   * Replaces the text of `message` in `chat`, or its caption if it is a photo, by `text`, written as
   * `format` says (D164), and its buttons by `buttons` where given (none removes them; left out,
   * those it has stay) (D239): a message the core sent for this node on this handle's account in
   * the last `READ_REACH_MS`, as `clearButtons` reaches (any other refused), queued through that
   * account's outbox as a clearing is (the same checks, pace, dry run and log). A caption over
   * `CAPTION_MAX`, a text message's text that shows nothing, and a connector that cannot edit are
   * refused with why; a message as it already is, or that the network no longer has, is no
   * failure. With `photo` (D240), a photo message's picture and caption are replaced at once, and
   * the result carries the new picture's id (`photo`) where the network gives one; refused for a
   * text message (no network turns a text into a photo), a photo `photoRefusal` refuses, and a
   * connector that cannot (`Connector.replacesPhotos`).
   */
  editMessage(edit: MessageEditTarget): QueuedSend;
  /**
   * Runs `read` as the reading of `message`, one this handle delivered earlier that the node held
   * before reading it (bot-os.md D248: a turn parser's hold, for a send told late): as during the
   * message's delivery, an event the node publishes meanwhile is heard from its chat (D93) and, if
   * its manifest declares it an answer, answers a command sent there (D98); its own messages and
   * history none. Synchronous: what `read` publishes after it returns is not the message's.
   */
  readAgain(message: Inbound, read: () => void): void;
}

/** What `ChatInHandle.editMessage` edits, and to what (bot-os.md D239, D240). */
export interface MessageEditTarget {
  /** The chat, as the connector names it. */
  chat: string;
  /** The network's id of the message, as an answer, a reply or a send resolved with it (D237). */
  message: string;
  /** Its new text, or a photo's new caption (an empty caption removes it). */
  text: string;
  /** How `text` is written: Markdown or Telegram HTML (D164); plain without. */
  format?: TextFormat | undefined;
  /** Its buttons now, each a command a tap runs (D237); none removes them; left out, they stay. */
  buttons?: Buttons | undefined;
  /**
   * A photo message's new picture (D240): a `Media` (D153), or the network's id of a photo sent
   * before; `text` is then its caption. Left out, the picture stays.
   */
  photo?: CommandPhoto | undefined;
}

/** What the core gives a plugin; everything in it is bound to that plugin (§4). */
export interface PluginContext {
  readonly id: string;
  readonly log: Logger;
  readonly clock: Clock;
  /**
   * The graph's people (§4.5, bot-os.md D206), read only: every running connector's directory
   * merged by id, the latest sighting winning, so that a plugin that keeps people by id (a state,
   * a table, a view) names them with no chat edge. `person(id)` is undefined for one never seen.
   */
  readonly people: PeopleReader;
  /** Its own documents, under `<data>/plugins/<id>/` (§4.2). */
  readonly store: Store;
  /**
   * A connector's credentials (§4.9, P9): those its login keeps, never a Docker secret (D189).
   * Other kinds of plugin receive none. `remember` marks a value as secret, to be redacted from the
   * logs, the records and the errors (a credential it keeps in its store, an answer to its login).
   */
  readonly secrets?: {
    remember(value: string): void;
    /**
     * Its store's documents that hold credentials, sealed at rest (D123): the same documents as
     * `ctx.store`'s, written sealed under `bot_os_key` (in clear without it), read opened; one that
     * does not open (no key, another key) reads as none. A login keeps what it gets here.
     */
    store: Store;
    /**
     * A store the nodes of its plugin share, sealed as `store` is (D185): credentials one node
     * keeps for another of the same plugin to use (a key saved under a name), under
     * `<data>/shared/<plugin>/`. Every node of the plugin reads and writes the same documents.
     */
    shared: Store;
  };
  /**
   * A connector's readers (§4.5, bot-os.md D62, D66): what each chat-in edge leaving its node reads,
   * as the graph says, of the nodes that read now (starting or running: not disabled, stopped,
   * inactive or failed), so that it fetches back only the chats some running reader needs. Asked
   * again, it says what holds then. Other kinds of plugin receive none.
   */
  readers?(): ReadFilter[];
  /**
   * Its configuration, as the deployment set it and its schema made it (§2). Read anew each time:
   * a save that changes only the paths its manifest marks live (`configLive`, bot-os.md D205)
   * puts them in force with no restart, so a plugin reads those where it uses them, never once
   * at `create`.
   */
  readonly config: Readonly<Record<string, unknown>>;
  /** Its own durable timers, which fire through its instance's `onTimer` (§4.3). */
  readonly scheduler: Scheduler;
  /** Publishes the event types it registers, and hears those of the namespaces it consumes (§4.4). */
  readonly bus: BusHandle;
  /**
   * A handle on the connector its chat-in input `port` is bound to (§2.1, §4.5): it reads the
   * chats the edge reads and tells the status; it sends nothing but a reaction or a reply to a
   * message the node read (`react`, `reply`, bot-os.md D232, D233), holds a person's next message,
   * removes a message's buttons the node sent, edits its text and deletes it from a private chat
   * (`hold`, `clearButtons`, D237; `editMessage`, D239; `deleteMessage`, D254). `port` may also
   * name the connector instance the edge binds. Refused if no edge binds one.
   */
  connector(port: string): ChatInHandle;
  /**
   * Its way out through the outbox of the account its chat-out output `port` is bound to (§4.6):
   * within what the edge sends to and the commands it allows, a dry run when the edge is one
   * (`mode()` says which). `port` may also name the connector instance or the account. Refused if
   * no edge binds one.
   */
  outbox(port: string): OutboxHandle;
  /**
   * Its ways out through every edge of its chat-out output `port` (bot-os.md D97), one per
   * connector it binds: for an output of several edges (`many`), owner-notice's on Telegram and
   * IRC at once. None while no edge binds it.
   */
  outboxes(port: string): OutboxHandle[];
  /**
   * A late answer to one of its commands (bot-os.md D208), by the `Request.reply` it kept: in the
   * chat it was asked in, in reply to the message that asked it, as the connector's surface
   * answers there, held as an answer is (recorded; a dry run on a dry-run edge). Through the
   * commands edge that served it: each send rejects, with why, while no edge from that connector
   * serves the command, the connector's surface does not answer it in that chat (not running, not
   * served yet, or the chat out of the edge's scope), or the plugin is down.
   */
  answer(to: ReplyAddress): Answer;
  /**
   * The interface its input `port` is bound to (§2.1 `interface`, P6): only the members the input
   * uses, as the other instance offers them; `port` may also name the instance bound. Refused for
   * an input it does not have, unbound, or whose other end is not running.
   */
  use<T = PluginInterface>(port: string): T;
  /**
   * As `use`, for an optional input: undefined while it is unbound or its other end is not running
   * (a helper's data that the plugin can do without).
   */
  useOptional<T = PluginInterface>(port: string): T | undefined;
  /**
   * What the node its attention input `port` (`attention` by default) binds offers it (§2.1,
   * bot-os.md D133): that node's instance's `attention`, called with this node's id; the two
   * plugins agree on its shape, as on an interface's members. Refused for an input it does not
   * have, unbound, or whose other end is not running.
   */
  attention<T = unknown>(port?: string): T;
  /** Its runtime settings (§2): the owner's values as kept, and a change, kept and put in force. */
  readonly settings: PluginSettingsHandle;
  /** A parser's reports of the messages it read and could not read (§4.7). */
  readonly drift: DriftReporter;
  /**
   * A message for the owner (§4.8), with buttons that each run a command (§2): raised as a `told`
   * notice about its node (§4.16, bot-os.md D94), which a node that tells the owner (`owner-notice`)
   * sends at once, with its buttons where its chat can run them; with no such node, the editor's
   * events panel alone shows it. The core sends it to no chat itself. Its level (D171) is a
   * `warning` unless `options` says otherwise: it asks the owner to act.
   */
  notify(text: string, buttons?: Buttons, options?: NoticeOptions): void;
  /**
   * Raises a notice for the owner's attention (§4.16, bot-os.md D91), about its node: `kind`, lower-case
   * words and dashes (a state node's `refused`, or the plugin's own), `text`, one line naming nodes
   * by id, and `detail`, fields a listener may group by. Heard by the nodes that tell the owner
   * (`owner-notice`), which group and pace them, and send them by their level (D171: `options`, else
   * the kind's default, else a `warning`); nothing is sent by raising one.
   */
  notice(
    kind: string,
    text: string,
    detail?: Readonly<Record<string, unknown>>,
    options?: NoticeOptions
  ): void;
  /**
   * The owner's notices (§4.16, D91), raised by the core and the plugins: given only to a plugin whose
   * manifest declares `notices: true`, which hears those raised since the start, then each as it
   * is raised, while its node is up.
   */
  readonly notices?: NoticesHandle;
  /**
   * Its reads may answer differently now, though it wrote nothing to its store and published no
   * event (bot-os.md D173): a connection's status, a queue held in memory. The views that show its
   * reads, or those of a node that reads its interface, ask them again within about half a second.
   */
  changed(): void;
  /**
   * The owner's summary (§4.17, bot-os.md D92): given only to a plugin whose manifest declares
   * `summary: true`. `contribute` adds its lines for a window of time to every summary;
   * `collect` and `instance` are for a node that tells the summary (`owner-notice`).
   */
  readonly summary?: SummaryHandle;
  /**
   * Stops its node (bot-os.md D64), its safety stop: its sends refused from now on, its `pause`
   * heard, and the stop kept in its instance across restarts, until the owner clears it in the
   * editor.
   */
  stop(reason: string): void;
  /**
   * Fails its node at runtime (§3), for what it cannot run on (a script that hung, or ran out of
   * memory): its events, messages and timers cut at once, its sends refused, its `stop` called,
   * and the nodes that require it failed too; a `failed` notice says why (§4.16). A failure is not kept
   * across restarts: the next start starts it again.
   */
  fail(reason: string): void;
  /** Whether the owner turned the instance off (§4.11). */
  off(): boolean;
  /** What `serialise` returned at the last stop, if anything (§3). */
  readonly restored?: unknown;
  /** The render service (§4.13): SVG to PNG. */
  readonly render: Render;
  /**
   * The event log, read back (§4.4): the records of the namespaces it registers, of its plugin's
   * own, and of those its events inputs consume; of one type (`dice.roll`) or namespace (`dice`),
   * or of all of them; over the whole log or since a time. For a window that is the question (a
   * day's digest), never for state: state derived from the log is a fold (`foldLog`, D224).
   */
  readonly events: {
    read(query?: EventQuery): LogEntry[];
    /**
     * What was written to the log after `cursor` (bot-os.md D72), of the types or namespaces
     * `types` (all it may read without), filtered as `read` filters them, each with where it sits;
     * and the cursor past everything read, kept or not: for a reader that resumes where it left
     * the log, as the state plugins do. The bus gives each event's place as it delivers it.
     */
    after(cursor: LogCursor, options?: { types?: readonly string[] }): LogTail;
  };
  /**
   * Writes a record to the event log (§4.4), `{ type, t, instance, ...fields }`, `t` now and
   * `instance` its node's instance (§2.2): of a type in a
   * namespace it registers or of its plugin's id (`dice-roller.turn`), with no schema; the bus's
   * events are written as they are published. Its level (D204) is `options.level`, else its type's
   * in the manifest's `levels`, else `info`: a `debug` one is kept only while its node is
   * followed closely.
   */
  record(type: string, fields: Record<string, unknown>, options?: RecordOptions): void;
  /** A connector's account (§4.5): its node's, or its manifest's. */
  readonly account?: string;
}

/** What a plugin says of a record or an event beside its fields (bot-os.md D204). */
export interface RecordOptions {
  /** Its level: `debug` for a routine step, kept only while its node is followed closely. */
  level?: Level;
}

/** Which of the event log's records a plugin reads (`ctx.events.read`). */
export interface EventQuery {
  /** A type (`dice.roll`) or a namespace (`dice`); all it may read without. */
  type?: string;
  /** From this time (ms); the log's first day without. */
  since?: number;
  /** Up to this time (ms); now without. */
  until?: number;
  /**
   * Every instance's records: without it, only its own instance's records of its own namespaces,
   * and those of the nodes its events inputs bind (records with no instance, written before records
   * carried one, always).
   */
  all?: boolean;
}

/** A plugin's settings, as its context gives them. */
export interface PluginSettingsHandle {
  /** The owner's values, as kept (a key never set has none: its default holds). */
  kept(): Record<string, SettingValue>;
  /** Sets one, from its text form or a value: kept, put in force, and heard; why not, or undefined. */
  set(key: string, raw: unknown): string | undefined;
}

/**
 * Who calls an action (§2 Interfaces, bot-os.md D117), as the core tells it: the node whose
 * interface input the call came through, or none for the owner's controls (the panel's actions).
 */
export interface ActionCall {
  node?: string;
}

/**
 * What a plugin offers others through `use` (§2 `interface`): its typed reads (`state`) and its
 * actions, by the names its manifest declares.
 */
export interface PluginInterface {
  /** Its reads; one that declares an input takes it, as its schema makes it. */
  state?: Record<string, (input: never) => unknown>;
  /**
   * Its actions, each called with its input and who calls it (`ActionCall`), which the core adds:
   * a caller passes the input alone.
   */
  actions?: Record<string, (input: never, call?: ActionCall) => unknown>;
}

/** The hooks of a running plugin, all optional (§3). */
export interface Instance {
  start?(): void | Promise<void>;
  /**
   * Every plugin has started, in load order (§3): for the work that needs the plugins that use
   * this one in place, such as a replay of the history they hear.
   */
  ready?(): void | Promise<void>;
  stop?(): void | Promise<void>;
  /** State cheap to lose but costly to rebuild, kept at stop and handed back as `restored`. */
  serialise?(): unknown;
  /**
   * The core stopped it (bot-os.md D64: a safety stop, drift, the owner's kill or stop): its sends
   * are refused, and it is not started again until the owner clears the stop in the editor.
   */
  pause?(reason: string): void;
  /** A connector plugin's connector (§4.5): the core hands out handles to it. */
  readonly connector?: Connector;
  /** A connector's chat surface (§2, §4.11): the core serves it the commands. */
  readonly surface?: ChatSurface;
  /**
   * A connector's login from its node (§4.5, bot-os.md D116), for one whose manifest says `login`:
   * what it asks next, and the owner's answers (`GET` and `POST /plugins/<id>/login`).
   */
  readonly login?: Login;
  /**
   * A save of the graph changed live paths of its config (bot-os.md D205), already in force in
   * `ctx.config`: each path changed, dotted (`ads.guru.weight`). For a plugin that holds
   * something made from them (a timer to plan again); one that reads them at the moment of use
   * needs none.
   */
  configChanged?(paths: string[]): void;
  /** The owner changed one of its settings, already in force (§2). */
  settingsChanged?(): void;
  /**
   * Puts its own settings in force and reads the values in force (§2), in place of the instance's
   * wiring: for a plugin whose settings live in its own objects.
   */
  readonly settings?: {
    apply(key: string, value: SettingValue): void;
    read(key: string): SettingValue | undefined;
  };
  /** What it offers other plugins (§2 `interface`), for those that use it. */
  readonly interface?: PluginInterface;
  /**
   * What its attention output offers each node its edges bind (§2.1, bot-os.md D133), given the
   * asking node's id, as that node's `ctx.attention` asks for it.
   */
  readonly attention?: (node: string) => unknown;
  /**
   * The state it keeps, for the owner's eyes (bot-os.md D72, §4.11): read whole, with its schema,
   * by the node panel's generic viewer (`GET /plugins/<id>/view`), and one line of it on its card
   * (`summary`, in `GET /status`). Read only: nothing changes through it.
   */
  readonly view?: { read(): StateView; summary?(): string | undefined };
  /** The handlers of the chat commands its manifest declares (§2 `interface.commands`, P11). */
  readonly commands?: Readonly<Record<string, CommandHandler>>;
  /** The owner turned the instance off (§4.11): stop what it does, and send nothing. */
  off?(): void;
  /** The instance back on: take up what it did; what came of it, for the owner. */
  on?(): string | undefined;
  /**
   * The kill switch (§4.11): its safety stop; what came of it, with buttons for the ways on (for
   * example: "all off, commands read-only", and a button to turn them on).
   */
  kill?(): string | { text: string; buttons?: Buttons } | undefined;
  /** One of its timers is due (§4.3). */
  onTimer?(name: string, payload: unknown): void;
  /**
   * What it costs of its own, beyond its handlers' time the core measures (bot-os.md D77): a
   * script's worker thread, its CPU, heap and calls. Read for `GET /status`; cheap, from what it
   * last learned.
   */
  cost?(): OwnCost;
}

export interface Plugin {
  manifest: ManifestInput;
  create(ctx: PluginContext): Instance | Promise<Instance>;
}

/** A plugin, typed: the identity function, for the editor's sake. */
export function definePlugin(plugin: Plugin): Plugin {
  return plugin;
}
