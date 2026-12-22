/**
 * The outbox (docs/bot-os-api.md §4.6, bot-os.md §3): one per account, and every send leaves
 * through it. It runs its checks in a fixed order, each refusal
 * with its reason:
 *
 * 1. the caller's own refusal, if it gives one (a game's grammar: not one of its commands);
 * 2. the sender's reach: the chats its chat-out edges send to, and the commands, by their first
 *    word; an edge that is `dryRun` (bot-os.md D64) lets the send through as a dry run, which stops
 *    before the network and is logged as sent;
 * 3. why the sender cannot send now: stopped by the core (a safety stop, drift, the owner), or not
 *    running;
 * 4. a flood wait the network asked for (Telegram's `FLOOD_WAIT`), which holds the account;
 * 5. the account's rate: at least `minIntervalMs` between two sends and at most `maxPerHour` in
 *    any hour, dry runs counted;
 * 6. the connector, which may not be connected: a queued live send waits while its account
 *    connects (bot-os.md D108), up to its deadline or `CONNECT_WAIT_MS`.
 *
 * A **watchdog** (bot-os.md D93) stands before a live send of a node that waits for answers (an
 * actor, to a chat a parser reads): the sends of one command (its first word), by one node, to one
 * chat, that went without any event read from that chat before the next, are counted; past the
 * connector's threshold (`unansweredAt`, per command `unansweredAtBy`), the node is paused as drift
 * pauses (P5) and a `stalled` notice is raised. Dry runs are never counted.
 *
 * **Command answers** (bot-os.md D98, `answers.ts`): a live send of a command that a parser
 * reading its chat declares an answer for waits for that answer; a queued one settles with it
 * (`answer`: `ok`, `refused`, or `unanswered` past its window). The retry-loop guard backs off a
 * node whose command keeps being refused for the same reason (a queued send waits it out, an
 * immediate one is refused). The outbox keeps no game's cooldown (bot-os.md D142): when a command
 * may be played is a state's readiness, which a sender that cares binds to.
 *
 * Every attempt is logged (`core.send`), with its outcome. `send` sends now or refuses, for actors
 * that time their sends to the second; `enqueue` waits its turn within the limits; `deliver` sends
 * now or refuses, as `send` does, and waits for the network's answer (Telegram's), with the sent
 * message's id, or `failed` with why if the network refused it.
 *
 * **A photo** (bot-os.md D150) goes as a text does, each of the three taking one (`PhotoSend`: a
 * `Media`, D153, or the network's id of one sent before, a caption, the message it answers) where they take
 * a text, through the same checks but those of a command: it has no first word, so an edge that
 * names its commands lets it through only if it, or its output, says `photos`; no watchdog, no
 * answer waited for, no command's interval, never coalesced. A caption over `CAPTION_MAX`, bytes no
 * image of `PHOTO_MIMES` or not of the type they say (`photoRefusal`), and a connector that cannot
 * send photos (no `deliverPhoto`) refuse it at once. It is logged by its label (its type and its
 * bytes' count) and its caption's length, never its bytes; it answers the network's id of the photo sent
 * (`photo`), to send it again by.
 *
 * **A reaction** (bot-os.md D231) goes as a photo does (`ReactionSend`: one emoji on a message of
 * the chat, by its id, or none to clear the account's), through the same checks: the reach by its
 * chat alone, since it runs no command (an edge's `commands` do not hold it back), a dry run, a
 * stop, a flood wait, the rate and the connection; no watchdog, no answer, no command's interval,
 * never coalesced. Not one emoji (`reactionRefusal`) and a connector that cannot react (no `react`,
 * IRC) refuse it at once; a network's refusal (an emoji the chat does not allow) is a failed send,
 * never retried. It is logged by its label (`[reaction ✅ to 42]`). A reaction through a node's
 * chat-in handle (`reactTo`, D232) reaches the chat of a message the node read, too, with no edge
 * naming it: the core vouches that it read it. So does a text reply through it (`replyTo`, D233),
 * in reply to that message, when the edge that delivered it allows replies, with its buttons sent
 * as the connector's own in any chat where it carries them (D237); and a photo reply (D251), with
 * a photo's checks and a text reply's reach and buttons.
 *
 * **A clearing of a message's buttons** (bot-os.md D237, `ButtonsClear`) goes as a reaction does,
 * through a node's chat-in handle (`clearButtons`), its reach its provenance alone: a message the
 * core saw that node send on this account in the last day (`sent`, told by the outbox's live sends
 * and by the core's answers); refused otherwise, whatever chat-out edges name the chat.
 *
 * **An edit of a message's text or caption** (bot-os.md D239, `MessageEdit`) goes as a clearing
 * does, through a node's chat-in handle (`editMessage`), its reach the same provenance: what the
 * core knows of that message (`sentMessage`: a text or a photo, its picture, the buttons it last
 * put on it) says what is edited, a text's text or a photo's caption (over `CAPTION_MAX` refused),
 * and the buttons it keeps when the edit names none, which a network drops otherwise. Each edit and
 * clearing that goes tells the core the message's buttons now (`sent`), so that the next one keeps
 * those. A connector that cannot edit (no `editMessage`) refuses it at once. With a new picture
 * (D240, `MessageEdit.photo`), a photo message's picture and caption go in one edit, checked as a
 * photo sent (`photoRefusal`), refused for a text message and through a connector that cannot
 * (`replacesPhotos`); its result carries the new picture's id (`photo`), which the core keeps.
 *
 * **A deletion of a message** (bot-os.md D254, `MessageDelete`) goes as a clearing does, through a
 * node's chat-in handle (`deleteMessage`), its reach the same provenance, and only in a chat the
 * connector says is private (`isPrivate`); a connector that cannot delete (no `deleteMessage`)
 * refuses it at once. It is logged by its label (`[message 42 deleted]`), never the message's text,
 * which the outbox does not know.
 *
 * **A send the network refuses** (bot-os.md D95), whichever way it went: a queued or immediate send
 * goes through the connector's `deliver` where it has one, so its answer comes back to the outbox
 * rather than to the container's log alone. A refusal (not a flood wait, which holds the account)
 * is recorded (`core.send-failed`: the account, the nodes, the chat, the reason) and raised as an
 * `unreachable` notice per node, its reason in the owner's words (`unreachableHint`), but for a
 * node that tells the owner itself (`quiet`: `owner-notice`, no loop); a queued send settles
 * `failed`, with why.
 */
import { z } from 'zod';
import {
  Answers,
  type BackoffView,
  type CommandAnswer,
  firstWord,
  type Hold,
  type Pending,
  type ReadAnswer,
} from './answers.ts';
import { type Clock, type TimerHandle } from './clock.ts';
import {
  type Buttons,
  captionRefusal,
  type CommandPhoto,
  photoLabel,
  photoRefusal,
} from './commands.ts';
import { type Connector, type ConnectorEdited } from './connector.ts';
import { htmlToPlain } from './html.ts';
import { type Notice } from './notices.ts';
import { READ_REACH_MS } from './read-marks.ts';

/**
 * How a sender's send goes (bot-os.md D64): `dry-run` when every edge that lets it through is a dry
 * run, logged as sent and never sent; `live` otherwise.
 */
export type SendMode = 'dry-run' | 'live';

/** An account's limits, below the network's own; one not given does not limit. */
export interface Limits {
  minIntervalMs?: number;
  maxPerHour?: number;
  /**
   * The least time between two sends of one command in one chat that a queued send waits for
   * (bot-os.md D73), where the edge names none for it; none: 0.
   */
  commandIntervalMs?: number;
  /**
   * How many sends of one command, by one node, to one chat, may go unanswered in a row before the
   * node is paused (bot-os.md D93); 0: never. None: `DEFAULT_UNANSWERED_AT`.
   */
  unansweredAt?: number;
  /** The same, per command (by first word), over `unansweredAt`; 0 turns a command's off. */
  unansweredAtBy?: Readonly<Record<string, number>>;
}

/** How many sends of a command may go unanswered in a row by default (bot-os.md D93). */
export const DEFAULT_UNANSWERED_AT = 10;

export type SendResult = {
  text: string;
  outcome: 'sent' | 'dry-run' | 'refused';
  reason?: string;
  /** Refused as the retry-loop guard backs its node off (D98, D142): when it may go again. */
  retryAt?: number;
};

/**
 * A photo to send (bot-os.md D150): a `Media` (D153), or the network's id of one sent before
 * (`CommandPhoto`); the words under it, plain unless `SendOptions.format` says Markdown or HTML,
 * at most `CAPTION_MAX` characters (an HTML caption's, those it shows); and the network's id of a
 * message in that chat it answers.
 */
export interface PhotoSend {
  photo: CommandPhoto;
  caption?: string;
  replyTo?: string;
}

/**
 * A reaction to send (bot-os.md D231): one emoji (`react`) on the message of the chat whose network
 * id is `message` (`Inbound.id`), or `null` to clear the account's reaction there.
 */
export interface ReactionSend {
  react: string | null;
  message: string;
}

/**
 * A message's buttons to remove (bot-os.md D237): those of the message of the chat whose network id
 * is `message`, one the core sent for the node that asks (`ChatInHandle.clearButtons`).
 */
export interface ButtonsClear {
  clear: 'buttons';
  message: string;
}

/**
 * A message's text, or a photo's caption, to replace (bot-os.md D239): that of the message of the
 * chat whose network id is `message`, one the core sent for the node that asks
 * (`ChatInHandle.editMessage`); `text` written as `format` says (D164), plain without; its buttons
 * replaced by `buttons` where given (none removes them), kept otherwise. With `photo` (D240), a
 * photo message's picture too, `text` its caption, in one edit.
 */
export interface MessageEdit {
  edit: 'text';
  message: string;
  text: string;
  format?: TextFormat | undefined;
  buttons?: Buttons | undefined;
  photo?: CommandPhoto | undefined;
}

/**
 * A message to delete (bot-os.md D254): the message of the chat whose network id is `message`, one
 * the core sent for the node that asks (`ChatInHandle.deleteMessage`), in a private chat.
 */
export interface MessageDelete {
  delete: 'message';
  message: string;
}

/**
 * What the core knows of a message it sent for a node (bot-os.md D237, D239): a photo or a text,
 * the picture's network id where it has it, and the buttons it last put on it (none: `[]`).
 */
export interface SentMessage {
  photo: boolean;
  picture?: string | undefined;
  buttons: Buttons;
}

/**
 * What a send carries: a text, a photo, a reaction, a message's buttons to remove, its text to
 * replace, or the message to delete.
 */
export type Outgoing =
  string | PhotoSend | ReactionSend | ButtonsClear | MessageEdit | MessageDelete;

/** What a send carries but a text. */
type Rich = Exclude<Outgoing, string>;

/** The longest a reaction's emoji may be, in code points (a flag, a skin tone, a joined family). */
export const REACTION_MAX = 16;

/**
 * Why a reaction cannot go, whatever the network (bot-os.md D231): no message to react to, or not
 * one emoji (empty, with a space, or too long; `null` clears); undefined when it may.
 */
export function reactionRefusal(r: ReactionSend): string | undefined {
  if (typeof r.message !== 'string' || r.message.trim() === '')
    return 'a reaction names the message it goes on';
  if (r.react === null) return undefined;
  if (typeof r.react !== 'string' || r.react === '')
    return 'a reaction is one emoji; null clears it';
  if (/\s/u.test(r.react) || [...r.react].length > REACTION_MAX)
    return `a reaction is one emoji, not ${JSON.stringify(r.react)}`;
  return undefined;
}

/** A reaction's label, as results and the log give it (D231). */
export function reactionLabel(r: ReactionSend): string {
  return r.react === null
    ? `[reaction cleared on ${r.message}]`
    : `[reaction ${r.react} to ${r.message}]`;
}

/** A clearing of a message's buttons' label, as results and the log give it (D237). */
export function buttonsClearLabel(c: ButtonsClear): string {
  return `[buttons cleared on ${c.message}]`;
}

/**
 * An edit's label, as results and the log give it (D239): the message it edits, never its new text,
 * as a clearing's.
 */
export function messageEditLabel(e: MessageEdit): string {
  return `[message ${e.message} edited]`;
}

/**
 * A deletion's label, as results and the log give it (D254): the message it deletes, never its
 * text, which the outbox does not know.
 */
export function messageDeleteLabel(d: MessageDelete): string {
  return `[message ${d.message} deleted]`;
}

/** Why a new picture does not go on a text message (D240). */
export const NO_PHOTO_EDIT =
  'a text message cannot be edited into a photo: send the photo as a new message';

/**
 * Why an edit cannot go, whatever the network (bot-os.md D239): no text; a photo's caption
 * (`photo`) over `CAPTION_MAX` (`captionRefusal`); a text message's text that shows nothing, which
 * no text message may be (a caption may: it is then removed). A new picture (`e.photo`, D240) on a
 * text message, which no network turns into a photo, or one `photoRefusal` refuses. Undefined when
 * it may.
 */
export function editRefusal(e: MessageEdit, photo: boolean): string | undefined {
  if (typeof e.text !== 'string') return 'an edit gives the new text';
  if (e.photo !== undefined) {
    if (!photo) return NO_PHOTO_EDIT;
    return photoRefusal(e.photo, e.text, e.format);
  }
  if (photo) return captionRefusal(e.text, e.format);
  const shown = e.format === 'html' ? htmlToPlain(e.text) : e.text;
  return shown.trim() === '' ? 'a text message cannot be edited to show nothing' : undefined;
}

/** A photo's network id, if it is sent by one (D150); none for a `Media`'s bytes. */
const idOf = (photo: CommandPhoto): string | undefined =>
  typeof photo === 'string' ? photo : undefined;

/** The photo a send carries, if it is one (an edit's new picture is no photo sent, D240). */
const photoOf = (m: Outgoing): PhotoSend | undefined =>
  typeof m !== 'string' && 'photo' in m && !('edit' in m) ? m : undefined;

/** The edit a send is, if it is one (D239). */
const editOf = (m: Outgoing): MessageEdit | undefined =>
  typeof m !== 'string' && 'edit' in m ? m : undefined;

/** The reaction a send carries, if it is one (D231). */
const reactionOf = (m: Outgoing): ReactionSend | undefined =>
  typeof m !== 'string' && 'react' in m ? m : undefined;

/** The buttons a send removes, if it is a clearing (D237). */
const clearOf = (m: Outgoing): ButtonsClear | undefined =>
  typeof m !== 'string' && 'clear' in m ? m : undefined;

/** The message a send deletes, if it is a deletion (D254). */
const deletionOf = (m: Outgoing): MessageDelete | undefined =>
  typeof m !== 'string' && 'delete' in m ? m : undefined;

/**
 * The message a reaction goes on, whose buttons a clearing removes, that an edit edits or that a
 * deletion deletes: as the log names it.
 */
const targetOf = (m: Outgoing): string | undefined =>
  reactionOf(m)?.message ?? clearOf(m)?.message ?? editOf(m)?.message ?? deletionOf(m)?.message;

/**
 * A send's text as results and the log give it: the text, or the photo's, the reaction's, the
 * clearing's, the edit's or the deletion's label, never a photo's bytes.
 */
const textOf = (m: Outgoing): string => {
  if (typeof m === 'string') return m;
  const photo = photoOf(m);
  if (photo !== undefined) return photoLabel(photo.photo);
  const edit = editOf(m);
  if (edit !== undefined) return messageEditLabel(edit);
  const deletion = deletionOf(m);
  if (deletion !== undefined) return messageDeleteLabel(deletion);
  const clear = clearOf(m);
  return clear === undefined ? reactionLabel(m as ReactionSend) : buttonsClearLabel(clear);
};

/** A text as it goes without its format (D164): HTML as the text it shows, any other as written. */
const unformatted = (text: string, options: SendOptions): string =>
  options.format === 'html' ? htmlToPlain(text) : text;

/** A send that waited for the network's answer (`deliver`): its id, or why it failed there. */
export type DeliverResult = {
  text: string;
  outcome: SendResult['outcome'] | 'failed';
  reason?: string;
  /** The network's id of the message sent. */
  id?: string;
  /** A photo's: the network's id of the photo sent, to send it again by (D150). */
  photo?: string;
  /** Refused as the retry-loop guard backs its node off (D98, D142): when it may go again. */
  retryAt?: number;
};

/** An attempt, as the log keeps it. */
export type SendRecord = DeliverResult & {
  type: 'core.send';
  t: number;
  plugin: string;
  account: string;
  chat: string;
  /** Who in the plugin asked: `strategy`, `control`, … */
  origin: string;
  mode: SendMode;
  /** The other nodes a coalesced queued send went for (bot-os.md D73). */
  with?: string[];
  /** A photo's caption's length, in characters (D150); its text, the photo's label. */
  caption?: number;
  /**
   * A reaction's (D231): the message it went on, its text the reaction's label; a clearing's
   * (D237): the message whose buttons it removed, its text the clearing's label; an edit's (D239):
   * the message it edited, its text the edit's label; a deletion's (D254): the message it deleted,
   * its text the deletion's label.
   */
  message?: string;
};

/** Thrown by a connector's `send` when the network asks to wait: the account holds that long. */
export class FloodWait extends Error {
  readonly ms: number;
  constructor(ms: number) {
    super(`flood wait of ${Math.round(ms / 1000)} s`);
    this.ms = ms;
  }
}

/**
 * A connector's default interval between two queued sends of one command in one chat (bot-os.md
 * D73), a field of its config: where a chat-out edge names none for a command.
 */
export const commandIntervalS = z
  .number()
  .min(0)
  .default(0)
  .describe(
    'The least seconds between two queued sends of one command in one chat, where the edge names none (0: only the account’s pace)'
  );

/**
 * A connector's send-queue watchdog (bot-os.md D93), fields of its config beside
 * `commandIntervalS`: how many sends of one command, by one node, to one chat, may go without an
 * answer in a row before that node is paused; and the same per command.
 */
export const unansweredAt = z
  .number()
  .int()
  .min(0)
  .default(DEFAULT_UNANSWERED_AT)
  .describe(
    'How many sends of one command, by one node, to one chat, may go without any event read from that chat before the next, before the node is stopped (0: never)'
  );
export const unansweredAtBy = z
  .record(z.string().min(1), z.number().int().min(0))
  .optional()
  .describe(
    'The same per command, by its first word, such as { "/inventory": 3 }; 0 turns a command’s off'
  );

/**
 * What one edge lets a sender send: its chats, and its commands by first word (none: any text);
 * `dryRun`, logged as sent and never sent (bot-os.md D64).
 */
export interface Reach {
  sends: readonly string[];
  commands?: readonly string[] | undefined;
  /**
   * The least seconds between two sends of a command (by first word) in one chat, for a queued
   * send (bot-os.md D73); a command not named: the connector's `commandIntervalMs`.
   */
  minIntervalS?: Readonly<Record<string, number>> | undefined;
  dryRun?: boolean | undefined;
  /**
   * It lets photos through (bot-os.md D150) where it names its `commands`: a photo has no first
   * word. An edge that names none lets them through anyway.
   */
  photos?: boolean | undefined;
}

/** What the outbox knows of a sender: its reach on this account's connector, and a stop. */
export interface SenderPolicy {
  /**
   * The chats it may send to, and the commands (by first word), of each edge that binds it to this
   * account (§2.1); undefined: anything, for real.
   */
  reach?: Reach | readonly Reach[] | undefined;
  /** Why it cannot send now (`stopped: …`, `not running (…)`), if it cannot. */
  held?: string | undefined;
}

export interface OutboxOptions {
  account: string;
  /** The account's connector, while it runs. */
  connector: () => Connector | undefined;
  /** The account's limits; none: no rate limit. */
  limits?: () => Limits | undefined;
  clock: Clock;
  /** What the outbox knows of a sender, at each send: through its output `port`, if one is named. */
  policy?: (plugin: string, port?: string) => SenderPolicy;
  /** Where every attempt, and every step of the queue, goes: the event log. */
  record?: (r: SendRecord | QueueRecord | SendFailedRecord) => void;
  /**
   * What the owner should hear of (bot-os.md D91): a send coalesced across nodes (`coalesced`),
   * raised as a notice; and a node its watchdog paused (`stalled`, D93).
   */
  notice?: (n: Omit<Notice, 't'>) => void;
  /**
   * Whether a sender's sends to a chat wait for an answer (bot-os.md D93): it acts, and a node that
   * publishes events reads that chat. None: no send is watched.
   */
  watch?: (plugin: string, chat: string) => boolean;
  /**
   * Whether a node tells the owner itself (`owner-notice`, D95): a send of its that the network
   * refuses is recorded, never raised as a notice, which it would send again.
   */
  quiet?: (plugin: string) => boolean;
  /** A chat's title, as the connector knows it, for the owner's words (D95). */
  title?: (chat: string) => string | undefined;
  /** Pauses a node whose sends went unanswered (D93), with why: the core's stop. */
  pause?: (plugin: string, reason: string) => void;
  /**
   * How long a live send of a command (its first word) to a chat waits for its answer (bot-os.md
   * D98): a parser that reads the chat declares one; undefined: no answer is waited for.
   */
  expects?: (chat: string, command: string) => number | undefined;
  /**
   * Where the account's connection is (bot-os.md D108): `connected`; `connecting`, its connector
   * about to start, starting, or running and (re)connecting, so that a queued live send waits for
   * it; `down`, no connector running (stopped, disabled, failed), so that it is refused at once.
   * None: never waited for.
   */
  connection?: () => 'connected' | 'connecting' | 'down';
  /**
   * A text or a photo went live, for `plugins`, as message `id` of `chat` (bot-os.md D237): the
   * messages a node sent, whose buttons it may clear and whose text it may edit (D239), with what
   * it is (`what`: a photo, its picture, the buttons it carried). Told again, with its buttons now,
   * when a clearing or an edit of it goes.
   */
  sent?: (plugins: readonly string[], chat: string, id: string, what: SentMessage) => void;
  /**
   * What the core knows of message `id` of `chat` it sent for `plugin` on this account in the last
   * `READ_REACH_MS` (D239): an edit's reach, and what it edits; undefined for any other.
   */
  sentMessage?: (plugin: string, chat: string, id: string) => SentMessage | undefined;
}

export interface SendOptions {
  /** Who in the plugin asks; the plugin's id if not given. */
  origin?: string;
  /** The caller's own reason to refuse it, logged as every attempt is. */
  refuse?: string;
  /**
   * How the text, or a photo's caption, is written (`deliver`, and a photo's caption): a connector
   * that formats sends it formatted (Telegram's as HTML); any other sends Markdown as written and
   * HTML as the text it shows (`htmlToPlain`, D164). A text sent without its format (`send`,
   * `enqueue`) goes so too.
   */
  format?: TextFormat;
  /**
   * The chat-out output it goes through (the core's handles set it, `ctx.outbox(port)`): only that
   * output's edge reaches, and makes it a dry run or not; none: every edge to this account.
   */
  port?: string;
  /**
   * Rows of buttons, each a command a tap runs (bot-os.md D94, `owner-notice` telling a `told`
   * notice): a connector that can run them in that chat sends them, any other the text alone. A
   * queued send with buttons is never coalesced.
   */
  buttons?: Buttons;
  /**
   * The network's id of a message in that chat it answers (bot-os.md D208): a command's
   * (`Request.message`), or any message read there (`Inbound.id`). A connector whose network has
   * replies (Telegram) sends it as one, all the same if that message is gone; any other (IRC) as a
   * plain message. A photo's own `replyTo` wins. A queued send that answers a message is never
   * coalesced.
   */
  replyTo?: string;
}

/**
 * How a text is written: Markdown; Telegram HTML the plugin wrote, what it did not write escaped
 * with `escapeHtml` (bot-os.md D164); or plain when not said.
 */
export type TextFormat = 'markdown' | 'html';

/** A plugin's way out through one account's outbox. */
export interface OutboxHandle {
  readonly account: string;
  readonly plugin: string;
  /**
   * How it sends now: `dry-run` when every edge that binds it to this account is a dry run, `live`
   * otherwise.
   */
  mode(): SendMode;
  /** Sends a text, or a photo (D150), now, or refuses with why. */
  send(chat: string, message: Outgoing, options?: SendOptions): SendResult;
  /**
   * Queues a send (bot-os.md D73): in its turn, spaced within the account's limits and its
   * command's interval in that chat, coalesced with the same text another node has waiting for the
   * same chat (never a photo), and dropped if its `cancel` holds before it goes. Awaited, its
   * outcome, with a photo's id once sent.
   */
  enqueue(chat: string, message: Outgoing, options?: QueueOptions): QueuedSend;
  /**
   * Sends now or refuses, and waits for the network's answer: the message's id, and a photo's
   * (`photo`), to send it again by.
   */
  deliver(chat: string, message: Outgoing, options?: SendOptions): Promise<DeliverResult>;
  /**
   * What holds its sends of `command` (a first word) to `chat` back now (bot-os.md D98, D142): the
   * retry-loop guard, until when, and why; never a game's cooldown, which is a state's. Undefined:
   * nothing does.
   */
  held(chat: string, command: string): Hold | undefined;
  /**
   * The account's owner's own chat, where its connector has one (a telegram-bot's `owner`).
   * Undefined while the connector does not run.
   */
  owner(): string | undefined;
  /**
   * The chats it may send to (bot-os.md D97): those its edges name, or, for an edge that names
   * none from an output that sends to the owner's (`owner`), the owner's chat while the connector
   * runs. A node whose edge is its only setting (owner-notice, the player) sends there.
   */
  chats(): string[];
}

/** An event as a cancel tests it: the bus's, `{ type, t, ...payload }`. */
export interface CancelEvent {
  type: string;
  t: number;
  [field: string]: unknown;
}

/**
 * When a queued send is dropped before it goes (bot-os.md D73), each condition enough: an event of
 * `on` (a type or a namespace the node hears) whose fields equal `when` (dotted paths, as a
 * reaction's; a list at a path matches a value it contains) and pass `test`, a plugin's own; or
 * the time: `deadline` (ms), or `withinMs` from now, after which it expires.
 */
export interface CancelWhen {
  on?: string | readonly string[];
  when?: Readonly<Record<string, unknown>>;
  test?: (event: CancelEvent) => boolean;
  deadline?: number;
  withinMs?: number;
}

export interface QueueOptions extends SendOptions {
  cancel?: CancelWhen;
}

/**
 * What came of a queued send: the send's outcome (`failed`: the network refused it, D95), or
 * dropped before it went.
 */
export type QueueOutcome = SendResult['outcome'] | 'failed' | 'cancelled' | 'expired';

export interface QueuedResult {
  text: string;
  outcome: QueueOutcome;
  reason?: string;
  /** Refused as the retry-loop guard backs its node off: when it may go again. */
  retryAt?: number;
  /** A photo sent: the network's id of it, to send it again by (D150). */
  photo?: string;
  /**
   * A text or a photo sent: the network's id of the message (bot-os.md D237), where it gives one;
   * its buttons to clear by later (`ChatInHandle.clearButtons`).
   */
  id?: string;
  /** The event that cancelled it. */
  event?: CancelEvent;
  /**
   * What the game answered (bot-os.md D98): for a live send of a command a parser declares an
   * answer for, once it came, or `unanswered` past its window.
   */
  answer?: CommandAnswer;
}

/**
 * A queued send's handle (bot-os.md D73): awaited (or `result`), its outcome; `status()` now;
 * `cancel()` drops it if it still waits (true then).
 */
export interface QueuedSend extends PromiseLike<QueuedResult> {
  readonly id: number;
  readonly result: Promise<QueuedResult>;
  status(): 'waiting' | QueueOutcome;
  cancel(reason?: string): boolean;
}

/** A step of the queue, as the log keeps it (`core.queue`). */
export type QueueRecord = {
  type: 'core.queue';
  t: number;
  account: string;
  plugin: string;
  chat: string;
  text: string;
  event: 'queued' | 'coalesced' | QueueOutcome;
  reason?: string;
  /** The event that cancelled it, by type. */
  by?: string;
};

/** A send the network refused (bot-os.md D95), as the log keeps it (`core.send-failed`). */
export type SendFailedRecord = {
  type: 'core.send-failed';
  t: number;
  account: string;
  /** The nodes it went for (several, coalesced). */
  plugins: string[];
  chat: string;
  /** The chat's title, where the connector knows it. */
  title?: string;
  text: string;
  /** The network's words. */
  reason: string;
  /** What it means, in the owner's words, and what to do. */
  hint: string;
};

/**
 * A network's refusal of a send, in the owner's words (bot-os.md D95): what it means, and what to
 * do; the network's own words when they say nothing known.
 */
export function unreachableHint(reason: string): string {
  const r = reason.toLowerCase();
  if (/reaction_invalid|reaction_empty|reactions_too_many|reactions_uniq_max/u.test(r))
    return 'that chat does not allow this reaction (a bot may use only the standard emoji, and a chat may allow fewer): pick another emoji';
  if (/message to react not found|message_id_invalid|msg_id_invalid/u.test(r))
    return 'the message to react to is gone, or is not in that chat';
  if (/bot was blocked/u.test(r)) return 'the person blocked the bot';
  if (/user is deactivated|input_user_deactivated/u.test(r)) return 'that account was deleted';
  if (/kicked|not a member|user_not_participant|channel_private/u.test(r))
    return 'it is not a member of that chat: add it again, or pick another chat';
  if (/not enough rights|have no rights|chat_write_forbidden|chat_admin_required/u.test(r))
    return 'it may not post in that chat: give it the right to send there';
  if (/chat not found|peer_id_invalid|username_not_occupied|username_invalid|input entity/u.test(r))
    return 'it cannot find that chat: a person must message it first (a bot: /start), a group or channel must add it; pick the chat again in its picker';
  if (/only to its channel/u.test(r)) return reason;
  return `refused: ${reason}`;
}

/** A queued send, as the owner sees it (the connector's panel, `GET /plugins/<id>/queue`). */
export interface QueueEntryView {
  chat: string;
  text: string;
  command: string;
  queuedAt: number;
  /** When it may go at the earliest: its command's interval, and the account's pace. */
  waitingUntil: number;
  intervalS: number;
  /** Each node that asked for it (several, coalesced), with its conditions. */
  nodes: {
    plugin: string;
    origin: string;
    cancel?: { on?: string[]; when?: Record<string, unknown>; test?: boolean; deadline?: number };
  }[];
}

/**
 * The sends coalesced since the instance started (bot-os.md D73), which may say that two nodes
 * duplicate a piece of logic: how many times a node joined another's waiting send, and each pair
 * of nodes that shared one, with how many times.
 */
export interface CoalescedView {
  count: number;
  pairs: { nodes: [string, string]; count: number }[];
}

/** One node's share of a queued send. */
interface Member {
  id: number;
  plugin: string;
  options: SendOptions;
  /** A reaction through its node's chat-in handle (D232): whether the node read that message. */
  read?: boolean;
  cancel?: CancelWhen;
  deadline?: number;
  intervalMs: number;
  status: 'waiting' | QueueOutcome;
  /** Its handle has settled. */
  done: boolean;
  settle: (r: QueuedResult) => void;
  timer?: TimerHandle;
}

/**
 * A send waiting in its chat's queue: one text, for one or more nodes, or one node's photo or
 * reaction.
 */
interface Waiting {
  chat: string;
  /** Its text, or a photo's, a reaction's, a clearing's, an edit's or a deletion's label. */
  text: string;
  /**
   * A photo's (D150), a reaction's (D231), a clearing's (D237), an edit's (D239) or a deletion's
   * (D254): what goes.
   */
  rich?: Rich;
  /** Its first word; `''` for any but a text, which alone may be a command. */
  command: string;
  queuedAt: number;
  members: Member[];
  /** Since when it waits for the account to connect (D108), while it does. */
  connectingSince?: number;
}

/** The sends of one command, by one node, to one chat, gone unanswered in a row (D93). */
interface Unanswered {
  plugin: string;
  chat: string;
  command: string;
  /** Sends that went without an answer before the next. */
  count: number;
  /** The last send waits for its answer still. */
  open: boolean;
}

const HOUR = 3_600_000;

/**
 * How long a queued live send with no deadline waits for its account to connect (bot-os.md D108),
 * before it is refused `not connected`; one with a deadline waits until it.
 */
export const CONNECT_WAIT_MS = 5 * 60_000;
/** How often a queue that waits for its account to connect looks again. */
export const CONNECT_POLL_MS = 1000;

export class Outbox {
  readonly account: string;
  private readonly o: OutboxOptions;
  /** Times of the sends (and dry runs) in the last hour. */
  private recent: number[] = [];
  /** No send before this: a flood wait. */
  private heldUntil = Number.NEGATIVE_INFINITY;
  /** What waits, in the order queued: each chat's queue, side by side (bot-os.md D73). */
  private waitingList: Waiting[] = [];
  /** When each command was last sent in each chat (`<chat> <command>`), dry runs counted. */
  private readonly lastSent = new Map<string, number>();
  private members = 0;
  private timer: TimerHandle | undefined;
  /** The sends coalesced since it was made: how many, and per pair of nodes (`[a, b]`, as JSON). */
  private merges = 0;
  private readonly mergedPairs = new Map<string, number>();
  /** The watchdog's counts (D93), by `[plugin, chat, command]` as JSON, the chat without case. */
  private readonly unanswered = new Map<string, Unanswered>();
  /** The queue is being pumped: a pump asked meanwhile (a pause dropping a node's sends) waits. */
  private pumping = false;
  /** The sends waiting for their answers, and the guard (D98). */
  private readonly answers: Answers;

  constructor(options: OutboxOptions) {
    this.account = options.account;
    this.o = options;
    this.answers = new Answers({
      account: options.account,
      clock: options.clock,
      ...(options.notice === undefined ? {} : { notice: options.notice }),
      // An answer that did not come is a send unanswered for the watchdog, now (D93).
      unanswered: (plugins, chat, command) => {
        for (const plugin of plugins) {
          const u = this.unanswered.get(this.unansweredKey(plugin, chat, command));
          if (u?.open !== true) continue;
          u.count += 1;
          u.open = false;
        }
      },
    });
  }

  /** The way out for one plugin, through its output `port` if named (every edge otherwise). */
  as(plugin: string, port?: string): OutboxHandle {
    const via = (o: SendOptions): SendOptions => (port === undefined ? o : { ...o, port });
    return {
      account: this.account,
      plugin,
      mode: () => this.modeOf(plugin, port),
      send: (chat, text, options = {}) => this.send(plugin, chat, text, via(options)),
      enqueue: (chat, text, options = {}) => this.enqueue(plugin, chat, text, via(options)),
      deliver: (chat, text, options = {}) => this.deliver(plugin, chat, text, via(options)),
      owner: () => this.o.connector()?.owner?.(),
      chats: () => this.chatsOf(plugin, port),
      held: (chat, command) => this.answers.held(plugin, chat, firstWord(command)),
    };
  }

  /** The chats a sender's edges let it send to on this account, each once (`OutboxHandle.chats`). */
  private chatsOf(plugin: string, port?: string): string[] {
    const reaches = this.reachesOf(this.o.policy?.(plugin, port)) ?? [];
    return [...new Set(reaches.flatMap((r) => r.sends))];
  }

  /** How many sends wait in the queue (a coalesced one once). */
  get waiting(): number {
    return this.waitingList.length;
  }

  send(plugin: string, chat: string, message: Outgoing, options: SendOptions = {}): SendResult {
    const v = this.check(plugin, chat, message, options);
    let result: SendResult;
    if ('refused' in v) result = v.refused;
    else {
      const hold = this.holdOf(plugin, chat, message, v.dryRun);
      const attempt =
        hold === undefined ? this.attempt(chat, message, v.dryRun, options, [plugin]) : undefined;
      result = hold ?? (attempt as NonNullable<typeof attempt>).result;
      this.track([plugin], chat, attempt?.answer, (picture) =>
        this.sentAs(chat, message, options, false, picture)
      );
    }
    this.sent(chat, message, result);
    if (result.outcome === 'sent' && typeof message === 'string') {
      this.went(plugin, chat, message);
      this.expect([plugin], chat, message);
    }
    this.log(plugin, chat, options, result, v.mode, [], message);
    return result;
  }

  /**
   * A live send's message, once the network gives its id: told as one `plugins` sent (D237), whose
   * buttons they may clear and whose text they may edit (D239), as `what` says it is.
   */
  private track(
    plugins: readonly string[],
    chat: string,
    answer: Promise<{ failed?: string; id?: string; photo?: string }> | undefined,
    what: (picture: string | undefined) => SentMessage
  ): void {
    void answer?.then((a) => {
      if (a.failed === undefined && a.id !== undefined && plugins.length > 0)
        this.o.sent?.(plugins, chat, a.id, what(a.photo));
    });
  }

  /**
   * What a text or a photo that went live is (D237, D239): a photo, with its picture where the
   * network gave its id, and no buttons (none goes with one); a text, with the buttons it carried:
   * a reply's through a chat-in handle (`reply`, D237), any other's only in the owner's chat, where
   * the connector runs them (D94), and none elsewhere, where it drops them.
   */
  private sentAs(
    chat: string,
    message: Outgoing,
    options: SendOptions,
    reply: boolean,
    picture: string | undefined
  ): SentMessage {
    if (typeof message !== 'string')
      return {
        photo: true,
        ...(picture === undefined ? {} : { picture }),
        // A photo reply's buttons (D251), which the connector carried.
        buttons: reply ? (options.buttons ?? []) : [],
      };
    const carried = reply || chat === this.o.connector()?.owner?.();
    return { photo: false, buttons: carried ? (options.buttons ?? []) : [] };
  }

  /**
   * What holds a command's send back now: the guard (D98), and for a live one the watchdog (D93).
   * A photo is no command: nothing.
   */
  private holdOf(
    plugin: string,
    chat: string,
    message: Outgoing,
    dryRun: boolean
  ): SendResult | undefined {
    if (typeof message !== 'string') return undefined;
    return (
      this.resting(plugin, chat, message) ??
      (dryRun ? undefined : this.stalled(plugin, chat, message))
    );
  }

  /**
   * A send held back now (D98): the guard backs its node off; refused with why and when it may go
   * again.
   */
  private resting(plugin: string, chat: string, text: string): SendResult | undefined {
    const hold = this.answers.held(plugin, chat, firstWord(text));
    if (hold === undefined) return undefined;
    const s = Math.ceil((hold.until - this.o.clock.now()) / 1000);
    return { text, outcome: 'refused', reason: `${hold.reason}, ${s} s more`, retryAt: hold.until };
  }

  /** A live send that waits for its answer, if a parser of its chat declares one (D98). */
  private expect(plugins: readonly string[], chat: string, text: string): Pending | undefined {
    const command = firstWord(text);
    const ms = this.o.expects?.(chat, command);
    return ms === undefined ? undefined : this.answers.expect(plugins, chat, command, ms);
  }

  /**
   * An answer read from a message of `chat` (by any of its names, D90), declared by the parser
   * that read it (D98): the send it answers settled, whose nodes' sends of the command are
   * answered for the watchdog too (D93).
   */
  answered(
    m: { chat: string; aliases?: readonly string[] | undefined; replyTo?: string | undefined },
    read: ReadAnswer
  ): void {
    const paired = this.answers.answered([m.chat, ...(m.aliases ?? [])], m.replyTo, read);
    if (paired === undefined) return;
    for (const plugin of paired.plugins)
      this.unanswered.delete(this.unansweredKey(plugin, paired.chat, paired.command));
  }

  /** A node's commands the retry-loop guard holds back (D98), for `GET /status`. */
  backoffs(plugin: string): BackoffView[] {
    return this.answers.backoffs(plugin);
  }

  /** Notes when a command went (or went as a dry run), for its interval (D73); a photo is none. */
  private sent(chat: string, message: Outgoing, r: { outcome: string }): void {
    if (typeof message === 'string' && (r.outcome === 'sent' || r.outcome === 'dry-run'))
      this.lastSent.set(`${chat} ${firstWord(message)}`, this.o.clock.now());
  }

  /** How a sender sends now (`OutboxHandle.mode`). */
  private modeOf(plugin: string, port?: string): SendMode {
    const reaches = this.reachesOf(this.o.policy?.(plugin, port));
    return reaches !== undefined && reaches.length > 0 && reaches.every((r) => r.dryRun === true)
      ? 'dry-run'
      : 'live';
  }

  /** A sender's reaches on this account, as its policy gives them; undefined: anything. */
  private reachesOf(policy: SenderPolicy | undefined): readonly Reach[] | undefined {
    const reach = policy?.reach;
    if (reach === undefined) return undefined;
    return Array.isArray(reach) ? reach : [reach as Reach];
  }

  /**
   * Sends now or refuses, as `send` does, and waits for the network: through the connector's
   * `deliver` where it has one (its `send` otherwise). The rate counts the send when it leaves, so
   * that two at once keep to the limits; a `FloodWait` holds the account and refuses it, any other
   * rejection is `failed` with why. Logged once, with the outcome.
   */
  async deliver(
    plugin: string,
    chat: string,
    message: Outgoing,
    options: SendOptions = {}
  ): Promise<DeliverResult> {
    const text = textOf(message);
    const isText = typeof message === 'string';
    const v = this.check(plugin, chat, message, options);
    let result: DeliverResult =
      'refused' in v
        ? v.refused
        : (this.holdOf(plugin, chat, message, v.dryRun) ??
          this.admit(text, v.dryRun) ?? { text, outcome: 'sent' });
    let pending: Pending | undefined;
    if (result.outcome === 'sent') {
      const connector = this.o.connector();
      const now = this.o.clock.now();
      const unable = this.unable(connector, chat, message);
      if (unable !== undefined) result = { text, outcome: 'refused', reason: unable };
      else if (isText && connector?.deliver === undefined)
        result = this.attempt(chat, text, false, options, [plugin]).result;
      else if (connector?.status().state !== 'connected')
        result = { text, outcome: 'refused', reason: 'not connected' };
      else {
        this.recent.push(now);
        // Waiting before the network acks it: the bot may answer first. A photo waits for none.
        pending = isText ? this.expect([plugin], chat, text) : undefined;
        try {
          const sent = await this.transmit(connector, chat, message, options, true, false, plugin);
          result = {
            text,
            outcome: 'sent',
            ...(sent.id === undefined ? {} : { id: sent.id }),
            ...(sent.photo === undefined ? {} : { photo: sent.photo }),
          };
          if (sent.id !== undefined) {
            pending?.identify(sent.id);
            this.o.sent?.(
              [plugin],
              chat,
              sent.id,
              this.sentAs(chat, message, options, false, sent.photo)
            );
          }
        } catch (e) {
          pending?.drop();
          if (e instanceof FloodWait) {
            this.heldUntil = this.o.clock.now() + e.ms;
            result = { text, outcome: 'refused', reason: e.message };
          } else {
            result = {
              text,
              outcome: 'failed',
              reason: e instanceof Error ? e.message : String(e),
            };
            this.unreachable([plugin], chat, text, result.reason ?? '');
          }
        }
      }
    }
    this.sent(chat, message, result);
    if (result.outcome === 'sent' && isText) {
      this.went(plugin, chat, text);
      // Sent by the connector's `send`, with no answer of the network's to wait for first.
      if (pending === undefined) this.expect([plugin], chat, text);
    }
    this.log(plugin, chat, options, result, v.mode, [], message);
    return result;
  }

  /**
   * Why the account cannot send a photo (D150) or a reaction (D231) now: its connector does not
   * run, or has no way to. Undefined for a text, which any connector sends.
   */
  private unable(
    connector: Connector | undefined,
    chat: string,
    message: Outgoing
  ): string | undefined {
    if (typeof message === 'string') return undefined;
    if (connector === undefined) return 'not connected';
    return this.incapable(connector, chat, message);
  }

  /**
   * What a running connector cannot send to `chat` of a photo, a reaction, a clearing (D237), an
   * edit (D239) or a deletion (D254): it has no way to, or, for a deletion, `chat` is not one it
   * says is private.
   */
  private incapable(connector: Connector, chat: string, message: Rich): string | undefined {
    if (deletionOf(message) !== undefined) {
      if (connector.deleteMessage === undefined) return `${this.account} cannot delete a message`;
      return connector.isPrivate?.(chat) === true ? undefined : `${chat} is not a private chat`;
    }
    const edit = editOf(message);
    if (edit !== undefined) {
      if (connector.editMessage === undefined) return `${this.account} cannot edit a message`;
      // A new picture (D240) only through a connector that says it can.
      return edit.photo !== undefined && connector.replacesPhotos !== true
        ? `${this.account} cannot replace a message's picture`
        : undefined;
    }
    if (reactionOf(message) !== undefined)
      return connector.react === undefined
        ? `${this.account} cannot react to messages: its network has no reactions`
        : undefined;
    if (clearOf(message) !== undefined)
      return connector.clearButtons === undefined
        ? `${this.account} cannot clear a message's buttons: its messages carry none`
        : undefined;
    return connector.deliverPhoto === undefined ? `${this.account} cannot send photos` : undefined;
  }

  /**
   * A send through the connector, awaited: a text through its `deliver` (its `format` only where
   * `format` says, as `deliver` alone sends it formatted; HTML without it, as the text it shows), a
   * photo through its `deliverPhoto`, a reaction through its `react` (D231), a clearing through its
   * `clearButtons` (D237) and an edit through its `editMessage` (D239), each of these two telling
   * the core the message's buttons now, as it goes, for `plugin`'s next edit; a deletion through
   * its `deleteMessage` (D254).
   */
  private transmit(
    connector: Connector,
    chat: string,
    message: Outgoing,
    options: SendOptions,
    format: boolean,
    tappable = false,
    plugin = ''
  ): Promise<{ id?: string; photo?: string }> {
    if (typeof message === 'string') {
      const text = format ? message : unformatted(message, options);
      const extra = {
        ...(!format || options.format === undefined ? {} : { format: options.format }),
        ...(options.buttons === undefined ? {} : { buttons: options.buttons }),
        ...(options.replyTo === undefined ? {} : { replyTo: options.replyTo }),
        ...(tappable && options.buttons !== undefined ? { tappable: true } : {}),
      };
      return (connector.deliver as NonNullable<Connector['deliver']>).call(
        connector,
        chat,
        text,
        Object.keys(extra).length === 0 ? undefined : extra
      );
    }
    const reaction = reactionOf(message);
    if (reaction !== undefined)
      return (connector.react as NonNullable<Connector['react']>)
        .call(connector, chat, reaction.message, reaction.react)
        .then(() => ({}));
    const clear = clearOf(message);
    if (clear !== undefined) {
      this.buttonsNow(plugin, chat, clear.message, []);
      return (connector.clearButtons as NonNullable<Connector['clearButtons']>)
        .call(connector, chat, clear.message)
        .then(() => ({}));
    }
    const deletion = deletionOf(message);
    if (deletion !== undefined)
      return (connector.deleteMessage as NonNullable<Connector['deleteMessage']>)
        .call(connector, chat, deletion.message)
        .then(() => ({}));
    const edit = editOf(message);
    if (edit !== undefined) {
      const known = this.o.sentMessage?.(plugin, chat, edit.message);
      // Left out, the buttons it has stay: given again, since a network's edit drops them otherwise.
      const buttons = edit.buttons ?? known?.buttons ?? [];
      this.buttonsNow(plugin, chat, edit.message, buttons);
      // A new picture (D240): known by the id it was given by, else by none until the network
      // answers, so that an edit queued right behind never puts the old one back.
      const swap = edit.photo;
      if (swap !== undefined) this.pictureNow(plugin, chat, edit.message, idOf(swap));
      return (connector.editMessage as NonNullable<Connector['editMessage']>)
        .call(connector, chat, edit.message, {
          text: edit.text,
          ...(edit.format === undefined ? {} : { format: edit.format }),
          ...(known?.photo === true
            ? { photo: true, ...(known.picture === undefined ? {} : { picture: known.picture }) }
            : {}),
          ...(swap === undefined ? {} : { newPhoto: swap }),
          buttons,
        })
        .then((edited) => {
          const given = (edited as ConnectorEdited | undefined)?.photo;
          const photo = swap === undefined ? undefined : (given ?? idOf(swap));
          if (photo !== undefined) this.pictureNow(plugin, chat, edit.message, photo);
          return photo === undefined ? {} : { photo };
        });
    }
    const photo = message as PhotoSend;
    const extra = {
      ...(photo.caption === undefined ? {} : { caption: photo.caption }),
      ...(options.format === undefined ? {} : { format: options.format }),
      ...((photo.replyTo ?? options.replyTo) === undefined
        ? {}
        : { replyTo: photo.replyTo ?? options.replyTo }),
      // A photo reply's buttons through a chat-in handle (D251), as a text reply's (D237).
      ...(tappable && options.buttons !== undefined
        ? { buttons: options.buttons, tappable: true }
        : {}),
    };
    return (connector.deliverPhoto as NonNullable<Connector['deliverPhoto']>).call(
      connector,
      chat,
      photo.photo,
      Object.keys(extra).length === 0 ? undefined : extra
    );
  }

  /**
   * What the chat's parsers read, from a message of `chat` (its `aliases` too, D90) they published
   * an event for (bot-os.md D93): every send to it waits for an answer no more, and the counts of
   * its unanswered sends start again.
   */
  heard(m: { chat: string; aliases?: readonly string[] | undefined }): void {
    const names = new Set([m.chat, ...(m.aliases ?? [])].map((c) => c.toLowerCase()));
    for (const [key, u] of this.unanswered)
      if (names.has(u.chat.toLowerCase())) this.unanswered.delete(key);
  }

  private unansweredKey(plugin: string, chat: string, text: string): string {
    return JSON.stringify([plugin, chat.toLowerCase(), firstWord(text)]);
  }

  /** The threshold of a command (D93): the connector's for it, else its own, else the default. */
  private unansweredAt(command: string): number {
    const limits = this.o.limits?.();
    return limits?.unansweredAtBy?.[command] ?? limits?.unansweredAt ?? DEFAULT_UNANSWERED_AT;
  }

  /**
   * The watchdog (D93), before a live send of a node watched: its sends of the command to the chat
   * unanswered so far (the last one, still waiting, among them); at the threshold the node is paused
   * and a `stalled` notice raised, and the send refused with why. Undefined: it may go.
   */
  private stalled(plugin: string, chat: string, text: string): SendResult | undefined {
    if (this.o.watch?.(plugin, chat) !== true) return undefined;
    const key = this.unansweredKey(plugin, chat, text);
    const u = this.unanswered.get(key);
    if (u === undefined) return undefined;
    const count = u.count + (u.open ? 1 : 0);
    const at = this.unansweredAt(u.command);
    if (at <= 0 || count < at) return undefined;
    this.unanswered.delete(key);
    const reason = `stalled: ${count} sends of ${u.command} to ${chat} went unanswered`;
    this.o.pause?.(plugin, reason);
    this.o.notice?.({
      kind: 'stalled',
      node: plugin,
      text: `${plugin} sent ${u.command} to ${chat} ${count} times with no answer read from it; stopped until you clear the stop in the editor`,
      detail: { account: this.account, chat, command: u.command, count, reason },
    });
    return { text, outcome: 'refused', reason: `stopped: ${reason}` };
  }

  /**
   * A live send of a node watched went (D93): it waits for its answer, and the one before it, if
   * still waiting, is counted unanswered.
   */
  private went(plugin: string, chat: string, text: string): void {
    if (this.o.watch?.(plugin, chat) !== true) return;
    const key = this.unansweredKey(plugin, chat, text);
    const u = this.unanswered.get(key);
    if (u === undefined)
      this.unanswered.set(key, { plugin, chat, command: firstWord(text), count: 0, open: true });
    else {
      // The last one went without an answer before this one.
      if (u.open) u.count += 1;
      u.open = true;
    }
  }

  /**
   * Queues a send (bot-os.md D73). Refused at once, as `send` refuses, what can never go now. The
   * same text waiting for the same chat, anywhere in the queue, takes this node too if another
   * node queued it (coalesced: one send, a handle each); a node's own same send again is a send of
   * its own.
   * It goes in its turn: the oldest send whose command's interval in its chat has passed since that
   * command last went (the edges', the connector's by default), within the account's pace; a send
   * of another command does not wait behind it. Until then, its cancel may drop it. A photo (D150)
   * or a reaction (D231) is never coalesced, and waits for no command's interval.
   */
  enqueue(plugin: string, chat: string, message: Outgoing, options: QueueOptions = {}): QueuedSend {
    return this.queue(plugin, chat, message, options, undefined);
  }

  /**
   * A reaction through a node's chat-in handle (bot-os.md D232): queued as `enqueue` queues one,
   * through the same checks, but its reach is also by provenance: `read`, the core saw that node
   * read the message (live, through a chat-in edge, on this account), lets it through to that chat
   * with no chat-out edge naming it. It is then a dry run when every chat-out edge of the node to
   * this account is one (`mode()`), live otherwise, as with none. A text or a photo has no such path.
   */
  reactTo(
    plugin: string,
    chat: string,
    reaction: ReactionSend,
    read: boolean,
    options: QueueOptions = {}
  ): QueuedSend {
    return this.queue(plugin, chat, reaction, options, read);
  }

  /**
   * A message's buttons removed through a node's chat-in handle (bot-os.md D237): queued as a
   * reaction is, through the same checks but its reach, which is its provenance alone: `sent`, the
   * core saw that node send that message on this account in the last `READ_REACH_MS`; refused
   * otherwise, whatever chat-out edges name the chat.
   */
  clearButtons(
    plugin: string,
    chat: string,
    message: string,
    sent: boolean,
    options: QueueOptions = {}
  ): QueuedSend {
    return this.queue(plugin, chat, { clear: 'buttons', message }, options, sent);
  }

  /**
   * A message deleted through a node's chat-in handle (bot-os.md D254): queued as a clearing is,
   * through the same checks, its reach the same provenance (`sent`); refused otherwise, whatever
   * chat-out edges name the chat, and in a chat the connector does not say is private.
   */
  deleteMessage(
    plugin: string,
    chat: string,
    message: string,
    sent: boolean,
    options: QueueOptions = {}
  ): QueuedSend {
    return this.queue(plugin, chat, { delete: 'message', message }, options, sent);
  }

  /**
   * A message's text, or a photo's caption, replaced through a node's chat-in handle (bot-os.md
   * D239): queued as a clearing is, through the same checks; its reach the same provenance, what the
   * core knows of that message (`sentMessage`, asked at each check and as it goes), which says
   * whether it edits a text or a caption and which buttons it keeps when `edit.buttons` names none;
   * refused otherwise, whatever chat-out edges name the chat. A send's `enqueue` of an edit is
   * refused: it has no such reach.
   */
  editMessage(
    plugin: string,
    chat: string,
    edit: MessageEdit,
    options: QueueOptions = {}
  ): QueuedSend {
    return this.queue(plugin, chat, edit, options, true);
  }

  /**
   * A message `plugin` sent has `buttons` now (a clearing, D237; an edit, D239), as it goes: told
   * to the core, for the next edit that names none.
   */
  private buttonsNow(plugin: string, chat: string, id: string, buttons: Buttons): void {
    const known = this.o.sentMessage?.(plugin, chat, id);
    if (known !== undefined) this.o.sent?.([plugin], chat, id, { ...known, buttons });
  }

  /**
   * A photo message `plugin` sent has a new picture (D240): its network id, or none while unknown;
   * told to the core, for the next edit, which keeps a picture by it.
   */
  private pictureNow(plugin: string, chat: string, id: string, picture: string | undefined): void {
    const known = this.o.sentMessage?.(plugin, chat, id);
    if (known === undefined) return;
    this.o.sent?.([plugin], chat, id, {
      photo: known.photo,
      ...(picture === undefined ? {} : { picture }),
      buttons: known.buttons,
    });
  }

  /**
   * A text reply through a node's chat-in handle (bot-os.md D233): `text` queued to `chat` in reply
   * to `message` (`replyTo`), as `enqueue` queues one, through the same checks; its reach by
   * provenance as `reactTo`'s: `read`, the node read that message through an edge that allows
   * replies, lets it through to that chat with no chat-out edge naming it. With no message to
   * answer, it is refused. Its buttons (`options.buttons`, D237) go as the connector's own, which
   * run their commands where a commands edge serves them, in any chat, where the connector can
   * carry them (`replyButtons`); refused through any other. Its result carries the message's id.
   * A photo reply (D251), `{ photo, caption? }`, goes so too, as the `PhotoSend` it is with
   * `replyTo`: the same reach, buttons, checks (a photo's: `photoRefusal`, a connector that can
   * send one) and log, never coalesced.
   */
  replyTo(
    plugin: string,
    chat: string,
    reply: string | { photo: CommandPhoto; caption?: string | undefined },
    message: string,
    read: boolean,
    options: QueueOptions = {}
  ): QueuedSend {
    return this.queue(
      plugin,
      chat,
      typeof reply === 'string'
        ? reply
        : {
            photo: reply.photo,
            ...(reply.caption === undefined ? {} : { caption: reply.caption }),
            replyTo: message,
          },
      {
        ...(message.trim() === '' && options.refuse === undefined
          ? { refuse: 'a reply names the message it answers' }
          : {}),
        ...options,
        replyTo: message,
      },
      read
    );
  }

  private queue(
    plugin: string,
    chat: string,
    message: Outgoing,
    options: QueueOptions,
    read: boolean | undefined
  ): QueuedSend {
    const text = textOf(message);
    const rich = typeof message === 'string' ? undefined : message;
    const { cancel, ...sendOptions } = options;
    const id = ++this.members;
    let settle!: (r: QueuedResult) => void;
    const result = new Promise<QueuedResult>((r) => (settle = r));
    const member: Member = {
      id,
      plugin,
      options: sendOptions,
      ...(read === undefined ? {} : { read }),
      ...(cancel === undefined ? {} : { cancel }),
      intervalMs: 0,
      status: 'waiting',
      done: false,
      settle: (r) => {
        if (member.done) return;
        member.done = true;
        member.status = r.outcome;
        if (member.timer !== undefined) this.o.clock.clearTimeout(member.timer);
        settle(r);
      },
    };
    const handle: QueuedSend = {
      id,
      result,
      status: () => member.status,
      cancel: (reason = 'cancelled by its node') => this.cancelQueued(id, reason),
      then: (onDone, onFail) => result.then(onDone, onFail),
    };
    // What can never go now waits for nothing: refused at once.
    const v = this.check(plugin, chat, message, sendOptions, read);
    if ('refused' in v) {
      this.log(plugin, chat, sendOptions, v.refused, v.mode, [], message);
      member.settle(v.refused);
      return handle;
    }
    member.intervalMs = rich === undefined ? this.intervalOf(plugin, chat, text, sendOptions) : 0;
    const deadline =
      cancel?.withinMs === undefined
        ? cancel?.deadline
        : Math.min(cancel.deadline ?? Infinity, this.o.clock.now() + cancel.withinMs);
    if (deadline !== undefined) member.deadline = deadline;
    // Coalesced with the same text for the same chat, wherever it waits, but only another node's:
    // a node's own repeated send (buying an item twice) stays a send of its own.
    // A send with buttons stays its own: its buttons are its sender's; and so do a photo, a
    // reaction and a reply (D208), which answers its sender's message.
    const same =
      sendOptions.buttons === undefined && sendOptions.replyTo === undefined && rich === undefined
        ? this.waitingList.find(
            (w) =>
              w.chat === chat &&
              w.text === text &&
              w.rich === undefined &&
              !w.members.some(
                (m) =>
                  m.plugin === plugin ||
                  m.options.buttons !== undefined ||
                  m.options.replyTo !== undefined
              )
          )
        : undefined;
    if (same === undefined)
      this.waitingList.push({
        chat,
        text,
        ...(rich === undefined ? {} : { rich }),
        command: rich === undefined ? firstWord(text) : '',
        queuedAt: this.o.clock.now(),
        members: [member],
      });
    else {
      this.merges += 1;
      for (const other of new Set(same.members.map((m) => m.plugin))) {
        const key = JSON.stringify([other, plugin].sort());
        this.mergedPairs.set(key, (this.mergedPairs.get(key) ?? 0) + 1);
      }
      same.members.push(member);
      const others = [...new Set(same.members.map((m) => m.plugin))].filter((p) => p !== plugin);
      this.o.notice?.({
        kind: 'coalesced',
        node: plugin,
        text: `${plugin} queued ${JSON.stringify(text)} to ${chat}, as ${others.join(', ')} had: sent once`,
        detail: { account: this.account, chat, text, with: others },
      });
    }
    this.queueLog(plugin, chat, text, same === undefined ? 'queued' : 'coalesced');
    if (deadline !== undefined)
      member.timer = this.o.clock.setTimeout(
        () => this.drop(id, { text, outcome: 'expired', reason: 'its deadline passed' }),
        Math.max(0, deadline - this.o.clock.now())
      );
    this.pump();
    return handle;
  }

  /**
   * Drops one node's share of a queued send if it still waits (its handle's `cancel`, or the core
   * for an event of its `cancel.on`): cancelled, with why and the event. False if it went already.
   */
  cancelQueued(id: number, reason: string, event?: CancelEvent): boolean {
    const w = this.waitingList.find((x) => x.members.some((m) => m.id === id));
    if (w === undefined) return false;
    return this.drop(id, {
      text: w.text,
      outcome: 'cancelled',
      reason,
      ...(event === undefined ? {} : { event }),
    });
  }

  /** Drops what a node queued (it stopped, or the instance stops): cancelled, with why. */
  dropQueued(plugin: string | undefined, reason: string): void {
    for (const w of [...this.waitingList])
      for (const m of [...w.members])
        if (plugin === undefined || m.plugin === plugin)
          this.drop(m.id, { text: w.text, outcome: 'cancelled', reason });
  }

  /** What waits, in order, as the owner sees it. */
  pending(): QueueEntryView[] {
    const pace = this.o.clock.now() + this.wait();
    return this.waitingList.map((w) => ({
      chat: w.chat,
      text: w.text,
      command: w.command,
      queuedAt: w.queuedAt,
      waitingUntil: Math.max(pace, this.readyAt(w)),
      intervalS: this.intervalMsOf(w) / 1000,
      nodes: w.members.map((m) => {
        const c = m.cancel;
        const on = c?.on === undefined ? undefined : typeof c.on === 'string' ? [c.on] : [...c.on];
        return {
          plugin: m.plugin,
          origin: m.options.origin ?? m.plugin,
          ...(c === undefined ||
          (on === undefined && c.test === undefined && m.deadline === undefined)
            ? {}
            : {
                cancel: {
                  ...(on === undefined ? {} : { on }),
                  ...(c.when === undefined ? {} : { when: { ...c.when } }),
                  ...(c.test === undefined ? {} : { test: true }),
                  ...(m.deadline === undefined ? {} : { deadline: m.deadline }),
                },
              }),
        };
      }),
    }));
  }

  /** The sends coalesced since it was made, and the pairs of nodes that shared them, most first. */
  coalesced(): CoalescedView {
    const pairs = [...this.mergedPairs]
      .map(([key, count]) => ({ nodes: JSON.parse(key) as [string, string], count }))
      .sort((x, y) => y.count - x.count || x.nodes.join(' ').localeCompare(y.nodes.join(' ')));
    return { count: this.merges, pairs };
  }

  /** A member settled before its send went: out of its send, logged, and the queue moves on. */
  private drop(id: number, r: QueuedResult): boolean {
    const w = this.waitingList.find((x) => x.members.some((m) => m.id === id));
    const m = w?.members.find((x) => x.id === id);
    if (w === undefined || m === undefined) return false;
    w.members = w.members.filter((x) => x !== m);
    if (w.members.length === 0) this.waitingList = this.waitingList.filter((x) => x !== w);
    m.settle(r);
    this.queueLog(m.plugin, w.chat, w.text, r.outcome, r.reason, r.event?.type);
    this.pump();
    return true;
  }

  /**
   * A sender's interval for a command in a chat (D73): the longest its edges that let it send it
   * name, else the connector's default.
   */
  private intervalOf(plugin: string, chat: string, text: string, options: SendOptions): number {
    const word = firstWord(text);
    const named = (this.reachesOf(this.o.policy?.(plugin, options.port)) ?? [])
      .filter((r) => r.sends.includes(chat))
      .flatMap((r) => (r.minIntervalS?.[word] === undefined ? [] : [r.minIntervalS[word] * 1000]));
    return named.length > 0 ? Math.max(...named) : (this.o.limits?.()?.commandIntervalMs ?? 0);
  }

  private intervalMsOf(w: Waiting): number {
    return Math.max(0, ...w.members.map((m) => m.intervalMs));
  }

  /**
   * When a waiting send's command may go again in its chat: its interval since it last went, and
   * what holds it back (D98: a node's guard; for a coalesced one, the longest).
   */
  private readyAt(w: Waiting): number {
    const last = this.lastSent.get(`${w.chat} ${w.command}`);
    return Math.max(
      last === undefined ? Number.NEGATIVE_INFINITY : last + this.intervalMsOf(w),
      ...w.members.map(
        (m) => this.answers.held(m.plugin, w.chat, w.command)?.until ?? Number.NEGATIVE_INFINITY
      )
    );
  }

  /** Sends the oldest send whose command's interval has passed, when the account may; again. */
  private pump(): void {
    // A pump asked while one runs (a pause dropping a node's sends as one goes) is the running one's.
    if (this.pumping) return;
    this.pumping = true;
    try {
      this.pumpNow();
    } finally {
      this.pumping = false;
    }
  }

  private pumpNow(): void {
    if (this.timer !== undefined) this.o.clock.clearTimeout(this.timer);
    this.timer = undefined;
    for (;;) {
      if (this.waitingList.length === 0) return;
      const now = this.o.clock.now();
      const pace = this.wait();
      // While the account connects, a live send waits for it, a dry run does not (D108).
      const connecting = this.o.connection?.() === 'connecting';
      const blocked = (w: Waiting): boolean => connecting && this.goesLive(w);
      for (const w of this.waitingList)
        if (!blocked(w)) delete w.connectingSince;
        else w.connectingSince ??= now;
      if (this.connectWaitOver(now)) continue;
      const next = this.waitingList.find((w) => !blocked(w) && this.readyAt(w) <= now);
      if (pace > 0 || next === undefined) {
        const soonest = Math.min(
          ...this.waitingList.map((w) =>
            blocked(w) ? Math.max(this.readyAt(w), now + CONNECT_POLL_MS) : this.readyAt(w)
          )
        );
        const ms = Math.max(pace, soonest - now, 0);
        this.timer = this.o.clock.setTimeout(() => {
          this.timer = undefined;
          this.pump();
        }, ms);
        return;
      }
      this.issue(next);
    }
  }

  /** Whether a waiting send would go live for any of its nodes now (not only as a dry run). */
  private goesLive(w: Waiting): boolean {
    return w.members.some((m) => {
      const v = this.check(m.plugin, w.chat, w.rich ?? w.text, m.options, m.read);
      return !('refused' in v) && !v.dryRun;
    });
  }

  /**
   * The shares of a send that waited `CONNECT_WAIT_MS` for the account to connect with no deadline
   * of their own (D108): refused `not connected`, logged as a refused send. Whether any was.
   */
  private connectWaitOver(now: number): boolean {
    let any = false;
    for (const w of [...this.waitingList]) {
      if (w.connectingSince === undefined || now < w.connectingSince + CONNECT_WAIT_MS) continue;
      for (const m of w.members.filter((x) => x.deadline === undefined)) {
        const refused: SendResult = {
          text: w.text,
          outcome: 'refused',
          reason: `not connected: waited ${CONNECT_WAIT_MS / 60_000} min for the connection`,
        };
        const message = w.rich ?? w.text;
        this.log(
          m.plugin,
          w.chat,
          m.options,
          refused,
          this.check(m.plugin, w.chat, message, m.options, m.read).mode,
          [],
          message
        );
        this.drop(m.id, refused);
        any = true;
      }
    }
    return any;
  }

  /**
   * A waiting send goes: each node's checks again (one refused is told so, and the others go),
   * then one send, for real if any of them sends through a live edge, else a dry run; logged once
   * (`core.send`, with the other nodes it went for), and each node told.
   */
  private issue(w: Waiting): void {
    this.waitingList = this.waitingList.filter((x) => x !== w);
    const message = w.rich ?? w.text;
    const going: { m: Member; dryRun: boolean; mode: SendMode }[] = [];
    for (const m of w.members) {
      const v = this.check(m.plugin, w.chat, message, m.options, m.read);
      // A live share of a node its watchdog pauses now (D93) is refused, as a stop's would be.
      const refused =
        'refused' in v
          ? v.refused
          : v.dryRun || w.rich !== undefined
            ? undefined
            : this.stalled(m.plugin, w.chat, w.text);
      if (refused !== undefined) {
        this.log(m.plugin, w.chat, m.options, refused, v.mode, [], message);
        m.settle(refused);
        this.queueLog(m.plugin, w.chat, w.text, 'refused', refused.reason);
      } else if (!('refused' in v)) going.push({ m, dryRun: v.dryRun, mode: v.mode });
    }
    const lead = going.find((g) => !g.dryRun) ?? going[0];
    if (lead === undefined) return;
    const live = [...new Set(going.filter((g) => !g.dryRun).map((g) => g.m.plugin))];
    // A reply through a chat-in handle carries its format (D164) and its buttons to any chat (D237):
    // `read` is given there; a photo reply's buttons so too (D251).
    const reply =
      (typeof message === 'string' || photoOf(message) !== undefined) && lead.m.read !== undefined;
    const { result, answer } = this.attempt(
      w.chat,
      message,
      lead.dryRun,
      lead.m.options,
      live,
      reply
    );
    this.track(live, w.chat, answer, (picture) =>
      this.sentAs(w.chat, message, lead.m.options, reply, picture)
    );
    // It waits for the game's answer from now (D98): the bot may answer before the network acks.
    const pending =
      result.outcome === 'sent' && live.length > 0 && w.rich === undefined
        ? this.expect(live, w.chat, w.text)
        : undefined;
    void answer?.then((a) => {
      if (a.failed !== undefined) pending?.drop();
      else if (a.id !== undefined) pending?.identify(a.id);
    });
    this.sent(w.chat, message, result);
    const others = [
      ...new Set(going.filter((g) => g.m.plugin !== lead.m.plugin).map((g) => g.m.plugin)),
    ];
    this.log(lead.m.plugin, w.chat, lead.m.options, result, lead.mode, others, message);
    for (const g of going) {
      const outcome = result.outcome === 'sent' && g.dryRun ? 'dry-run' : result.outcome;
      if (outcome === 'sent' && w.rich === undefined) this.went(g.m.plugin, w.chat, w.text);
      const settle = (a: { failed?: string; id?: string; photo?: string } | undefined): void => {
        const failed = a?.failed;
        const reason = failed ?? result.reason;
        const r: QueuedResult = {
          text: w.text,
          outcome: failed === undefined ? outcome : 'failed',
          ...(reason === undefined ? {} : { reason }),
          ...(a?.photo === undefined ? {} : { photo: a.photo }),
          ...(a?.id === undefined ? {} : { id: a.id }),
        };
        this.queueLog(g.m.plugin, w.chat, w.text, r.outcome, reason);
        if (r.outcome !== 'sent' || pending === undefined) {
          g.m.settle(r);
          return;
        }
        // Sent, and its handle waits for the game's answer (D98).
        g.m.status = 'sent';
        pending.wait((x) => g.m.settle({ ...r, answer: x }));
      };
      // A live share settles once the network answers (D95); a dry run, at once.
      if (answer === undefined || outcome !== 'sent') settle(undefined);
      else void answer.then(settle);
    }
  }

  private queueLog(
    plugin: string,
    chat: string,
    text: string,
    event: QueueRecord['event'],
    reason?: string,
    by?: string
  ): void {
    this.o.record?.({
      type: 'core.queue',
      t: this.o.clock.now(),
      account: this.account,
      plugin,
      chat,
      text,
      event,
      ...(reason === undefined ? {} : { reason }),
      ...(by === undefined ? {} : { by }),
    });
  }

  /** How long until the account may send again. */
  private wait(): number {
    const now = this.o.clock.now();
    this.recent = this.recent.filter((t) => now - t < HOUR);
    const limits = this.o.limits?.();
    const last = this.recent.at(-1);
    const first = this.recent[0];
    return Math.max(
      0,
      this.heldUntil - now,
      limits?.minIntervalMs === undefined || last === undefined
        ? 0
        : last + limits.minIntervalMs - now,
      limits?.maxPerHour === undefined ||
        first === undefined ||
        this.recent.length < limits.maxPerHour
        ? 0
        : first + HOUR - now
    );
  }

  /**
   * Why a send cannot go whatever the clock (the caller, the reach, the mode, a stop); or, when it
   * may, whether it is a dry run. With the mode it is logged in. `read`, for a reaction or a reply
   * through a chat-in handle (D232, D233): whether its node read that message, which reaches its
   * chat too.
   */
  private check(
    plugin: string,
    chat: string,
    message: Outgoing,
    options: SendOptions,
    read?: boolean
  ): ({ refused: SendResult } | { dryRun: boolean }) & { mode: SendMode } {
    const text = textOf(message);
    const photo = photoOf(message);
    const reaction = reactionOf(message);
    const policy = this.o.policy?.(plugin, options.port) ?? {};
    const reaches = this.reachesOf(policy);
    const own = clearOf(message) ?? editOf(message) ?? deletionOf(message);
    if (own !== undefined) return this.checkOwn(plugin, chat, own, options, policy, read);
    const word = text.split(/\s/u, 1)[0] ?? '';
    // The edges that let it send this: through a live one, it goes for real (D64). A photo has no
    // first word: an edge that names its commands lets it through only if it says photos (D150). A
    // reaction runs no command: any edge to its chat lets it through (D231).
    const through = reaches?.filter(
      (r) =>
        r.sends.includes(chat) &&
        (r.commands === undefined ||
          reaction !== undefined ||
          (photo === undefined ? r.commands.includes(word) : r.photos === true))
    );
    // A reaction to a message its node read, or a reply to it, a text or a photo (D232, D233, D251),
    // in a chat no edge of it lets it through to: a dry run when every edge of the node to this
    // account is one, live otherwise (with none too). `read` is given only through a chat-in handle.
    const byRead = read === true && through?.length === 0;
    const dryRun = byRead
      ? (reaches as readonly Reach[]).length > 0 &&
        (reaches as readonly Reach[]).every((r) => r.dryRun === true)
      : through !== undefined && through.length > 0 && through.every((r) => r.dryRun === true);
    const mode: SendMode = dryRun ? 'dry-run' : 'live';
    const refuse = (reason: string) => ({
      refused: { text, outcome: 'refused' as const, reason },
      mode,
    });
    if (options.refuse !== undefined) return refuse(options.refuse);
    if (reaches !== undefined && !byRead) {
      if (!reaches.some((r) => r.sends.includes(chat)))
        return refuse(
          read === false
            ? `${plugin} does not send to ${chat}, nor read that message there in the last ${READ_REACH_MS / 3_600_000} h`
            : `${plugin} does not send to ${chat}`
        );
      if (through?.length === 0)
        return refuse(
          photo === undefined
            ? `${word} is not among ${plugin}'s commands`
            : `a photo is not among ${plugin}'s commands: its edge or output must say photos`
        );
    }
    if (photo !== undefined || reaction !== undefined) {
      const why =
        photo === undefined
          ? reactionRefusal(reaction as ReactionSend)
          : photoRefusal(photo.photo, photo.caption, options.format);
      if (why !== undefined) return refuse(why);
      const connector = this.o.connector();
      const cannot =
        connector === undefined
          ? undefined
          : this.incapable(connector, chat, (photo ?? reaction) as PhotoSend | ReactionSend);
      if (cannot !== undefined) return refuse(cannot);
    }
    // A reply's buttons through a chat-in handle (D237), a text's or a photo's (D251): only a
    // connector that carries them.
    const connector = this.o.connector();
    if (
      reaction === undefined &&
      read !== undefined &&
      (options.buttons?.length ?? 0) > 0 &&
      connector !== undefined &&
      connector.replyButtons !== true
    )
      return refuse(`${this.account} cannot put buttons on a reply`);
    if (policy.held !== undefined) return refuse(policy.held);
    return { dryRun, mode };
  }

  /**
   * A clearing's (D237), an edit's (D239) and a deletion's (D254) checks: the reach is the
   * provenance alone, whatever chat-out edges name the chat: the core saw this node send that
   * message on this account in the last `READ_REACH_MS` (a clearing's and a deletion's `sent`, which
   * the core told; an edit's, asked of it now, `sentMessage`, through a chat-in handle alone,
   * `via`); then the caller's refusal, a message named, an edit's text (`editRefusal`: a caption
   * over `CAPTION_MAX`), the connector's way to (a deletion's, in a private chat alone), and a stop.
   * A dry run when every chat-out edge of the node to this account is one, live otherwise (with
   * none too).
   */
  private checkOwn(
    plugin: string,
    chat: string,
    own: ButtonsClear | MessageEdit | MessageDelete,
    options: SendOptions,
    policy: SenderPolicy,
    via: boolean | undefined
  ): ({ refused: SendResult } | { dryRun: boolean }) & { mode: SendMode } {
    const reaches = this.reachesOf(policy);
    const dryRun =
      reaches !== undefined && reaches.length > 0 && reaches.every((r) => r.dryRun === true);
    const mode: SendMode = dryRun ? 'dry-run' : 'live';
    const refuse = (reason: string) => ({
      refused: { text: textOf(own), outcome: 'refused' as const, reason },
      mode,
    });
    const edit = editOf(own);
    if (options.refuse !== undefined) return refuse(options.refuse);
    if (typeof own.message !== 'string' || own.message.trim() === '')
      return refuse(
        edit !== undefined
          ? 'an edit names the message it edits'
          : deletionOf(own) === undefined
            ? 'clearing buttons names the message they are on'
            : 'a deletion names the message it deletes'
      );
    const known =
      edit === undefined || via !== true
        ? undefined
        : this.o.sentMessage?.(plugin, chat, own.message);
    if (edit === undefined ? via !== true : known === undefined)
      return refuse(
        `${plugin} did not send message ${own.message} to ${chat} in the last ${READ_REACH_MS / 3_600_000} h`
      );
    const why = edit === undefined ? undefined : editRefusal(edit, known?.photo === true);
    if (why !== undefined) return refuse(why);
    const connector = this.o.connector();
    const cannot = connector === undefined ? undefined : this.incapable(connector, chat, own);
    if (cannot !== undefined) return refuse(cannot);
    if (policy.held !== undefined) return refuse(policy.held);
    return { dryRun, mode };
  }

  /**
   * The checks against the clock: a flood wait, the rate, and a dry run (counted, and not sent).
   * The refusal or the dry run; undefined to send.
   */
  private admit(text: string, dryRun: boolean): SendResult | undefined {
    const refuse = (reason: string): SendResult => ({ text, outcome: 'refused', reason });
    const now = this.o.clock.now();
    if (now < this.heldUntil)
      return refuse(`flood wait, ${Math.ceil((this.heldUntil - now) / 1000)} s more`);
    this.recent = this.recent.filter((t) => now - t < HOUR);
    const limits = this.o.limits?.();
    const last = this.recent.at(-1);
    if (limits !== undefined) {
      if (
        limits.minIntervalMs !== undefined &&
        last !== undefined &&
        now - last < limits.minIntervalMs
      )
        return refuse('too soon');
      if (limits.maxPerHour !== undefined && this.recent.length >= limits.maxPerHour)
        return refuse('hourly limit');
    }
    if (dryRun) {
      this.recent.push(now);
      return { text, outcome: 'dry-run' };
    }
    return undefined;
  }

  /**
   * A send the checks allow, against the clock and the network: through the connector's `deliver`
   * where it has one, whose refusal comes back (`answer`, its reason; D95) and is told for
   * `plugins`, the nodes it goes for live; its `send` otherwise. A text goes without its format
   * (D164), but a `reply` through a chat-in handle (D233, D237): its format and its buttons go to
   * `deliver` as the connector's own.
   */
  private attempt(
    chat: string,
    message: Outgoing,
    dryRun: boolean,
    options: SendOptions,
    plugins: readonly string[],
    reply = false
  ): {
    result: SendResult;
    answer?: Promise<{ failed?: string; id?: string; photo?: string }>;
  } {
    const text = textOf(message);
    const refuse = (reason: string): SendResult => ({ text, outcome: 'refused', reason });
    const admitted = this.admit(text, dryRun);
    if (admitted !== undefined) return { result: admitted };
    const now = this.o.clock.now();
    const connector = this.o.connector();
    const rich = typeof message !== 'string';
    // A photo goes through `deliverPhoto` alone (D150), a reaction through `react` (D231).
    const unable = this.unable(connector, chat, message);
    if (unable !== undefined) return { result: refuse(unable) };
    if (connector !== undefined && (rich || connector.deliver !== undefined)) {
      if (connector.status().state !== 'connected') return { result: refuse('not connected') };
      this.recent.push(now);
      const answer = this.transmit(
        connector,
        chat,
        message,
        options,
        reply,
        reply,
        plugins[0]
      ).then(
        ({ id, photo: sent }) => ({
          ...(id === undefined ? {} : { id }),
          ...(sent === undefined ? {} : { photo: sent }),
        }),
        (e: unknown) => {
          if (e instanceof FloodWait) {
            this.heldUntil = this.o.clock.now() + e.ms;
            return { failed: e.message };
          }
          const reason = e instanceof Error ? e.message : String(e);
          this.unreachable(plugins, chat, text, reason);
          return { failed: reason };
        }
      );
      return { result: { text, outcome: 'sent' }, answer };
    }
    const { buttons, replyTo } = options;
    const plain = unformatted(text, options);
    const extra = {
      ...(buttons === undefined ? {} : { buttons }),
      ...(replyTo === undefined ? {} : { replyTo }),
      ...(reply && buttons !== undefined ? { tappable: true } : {}),
    };
    let sent: boolean;
    try {
      sent =
        (Object.keys(extra).length === 0
          ? connector?.send(chat, plain)
          : connector?.send(chat, plain, extra)) ?? false;
    } catch (e) {
      if (!(e instanceof FloodWait)) throw e;
      this.heldUntil = now + e.ms;
      return { result: refuse(e.message) };
    }
    if (!sent) return { result: refuse('not connected') };
    this.recent.push(now);
    return { result: { text, outcome: 'sent' } };
  }

  /**
   * A send the network refused (D95): recorded (`core.send-failed`), and an `unreachable` notice
   * for each node it went for, but those that tell the owner themselves (`quiet`).
   */
  private unreachable(
    plugins: readonly string[],
    chat: string,
    text: string,
    reason: string
  ): void {
    const title = this.o.title?.(chat);
    const hint = unreachableHint(reason);
    this.o.record?.({
      type: 'core.send-failed',
      t: this.o.clock.now(),
      account: this.account,
      plugins: [...plugins],
      chat,
      ...(title === undefined ? {} : { title }),
      text,
      reason,
      hint,
    });
    const named = title === undefined || title === chat ? chat : `${title} (${chat})`;
    for (const plugin of plugins)
      if (this.o.quiet?.(plugin) !== true)
        this.o.notice?.({
          kind: 'unreachable',
          node: plugin,
          text: `${plugin} could not send to ${named} through ${this.account}: ${hint}`,
          detail: { account: this.account, chat, reason },
        });
  }

  private log(
    plugin: string,
    chat: string,
    options: SendOptions,
    result: DeliverResult,
    mode: SendMode,
    coalesced: readonly string[] = [],
    message: Outgoing = result.text
  ): void {
    const caption = photoOf(message)?.caption;
    const reacted = targetOf(message);
    this.o.record?.({
      type: 'core.send',
      t: this.o.clock.now(),
      plugin,
      account: this.account,
      chat,
      origin: options.origin ?? plugin,
      mode,
      ...result,
      ...(coalesced.length === 0 ? {} : { with: [...coalesced] }),
      // A photo's caption by its length alone (D150); the photo by its label, never its bytes.
      ...(caption === undefined ? {} : { caption: caption.length }),
      ...(reacted === undefined ? {} : { message: reacted }),
    });
  }
}
