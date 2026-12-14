/**
 * Chat commands (docs/bot-os-api.md §2 `interface.commands`, P11). A plugin declares its commands
 * in its manifest (name, help, arguments, aliases, and the description of the players' menus) and
 * its instance offers a handler for each. A chat surface serves only those a commands edge of the
 * graph serves from its connector (bot-os.md D109: no edge, no chat command): the core gives it
 * them (`core.served(node)`), each with where it is answered (`where`, the edge's chats) and the
 * edge's senders and dry run held by the core, and the surface registers each in the menus of the
 * chats it is served in and answers it there, in reply to whoever asked. A name, a command's or an
 * alias, is one command on a surface, not in the instance (bot-os.md D253): two plugins may declare
 * `/start`, and the graph's check refuses one connector serving both, so a surface keys what it is
 * served by name alone.
 *
 * The answer goes to the asker in the chat asked (D29), within the edge: the core records each
 * (`core.send`, its origin `command /name`) and, on a dry-run edge, logs it and sends nothing.
 * What a plugin sends on its own goes through the outbox, within its chat-out edges (§4.6, P10).
 *
 * The types are the network's least: a text, plain, Markdown or HTML, with buttons that each run a
 * command again; a photo, as bytes or by the id the network gave it once sent. Nothing in here
 * knows of any network.
 */
import { htmlToPlain } from './html.ts';
import { type Media, mediaRefusal } from './media.ts';
import { type TextFormat } from './outbox.ts';

/**
 * A button under an answer or a notification: tapping it runs `action`, a command, again. The
 * action is the command as typed (`/report 8`), or in short, `name:args` (`opt:fast:on`, the
 * command `opt` with `fast:on`) or a bare name (`kill`): the owner's buttons are short, to fit the
 * networks' limits (Telegram's 64 bytes) (`tapOf` reads both).
 */
export interface CommandButton {
  label: string;
  action: string;
}

/** Rows of buttons. */
export type Buttons = readonly (readonly CommandButton[])[];

/** What an answer, a text or a photo (bot-os.md D236), may carry beside it. */
export interface AnswerOptions {
  /**
   * In a group, deletes the answer, a text or a photo, this long after it was sent, counted again
   * from each redraw; private chats keep it. Never deleted unless asked.
   */
  deleteInGroupAfterMs?: number;
  /**
   * Rows of buttons, each a command to run again, whose answer redraws the message tapped in place
   * (D236): a text message's text; a photo message's picture and caption, or its caption alone.
   */
  buttons?: Buttons;
  /**
   * Answering a tap, sends a new message and leaves the one tapped as it is, rather than redrawing
   * it (the outcome of a kill tapped under a notification; a picture answering a tap on a text
   * message, which cannot be redrawn as one, D236).
   */
  keep?: boolean;
  /**
   * Answering a tap, deletes the message tapped rather than redrawing it (D238: a side message's
   * "never mind"); the answer's text, caption or photo is not sent, so an empty one does. Refused
   * (`AnswerRefused`) where there is no message tapped (a typed command, a late answer), with
   * `keep`, and by a surface that cannot delete one. A message the network can no longer delete
   * (gone already, too old) is no failure: the surface logs it.
   */
  remove?: boolean;
}

/**
 * Thrown by a chat surface's answer that cannot go, before anything is sent (bot-os.md D236): a
 * photo answering a tap on a text message, without `keep`; a text over `CAPTION_MAX` redrawing a
 * photo message's caption; `remove` with no message tapped, or with `keep` (D238). The core logs it
 * `refused`, as a photo `photoRefusal` refuses, not `failed`.
 */
export class AnswerRefused extends Error {}

/** An answer that deletes the message tapped (`remove`, D238), as the log gives it. */
export const REMOVE_LABEL = '[message tapped deleted]';

/** The command a button's action runs, and the text after it (`tapOf('opt:fast:on')`). */
export function tapOf(action: string): { name: string; args: string } | undefined {
  const typed = /^\/(\w+)(?:\s+(.*))?$/su.exec(action);
  if (typed !== null) return { name: typed[1] ?? '', args: typed[2] ?? '' };
  const short = /^(\w+)(?::(.*))?$/su.exec(action);
  if (short !== null) return { name: short[1] ?? '', args: short[2] ?? '' };
  return undefined;
}

/**
 * A photo to send: a `Media` (bot-os.md D153), an image of one of `PHOTO_MIMES`, or the network's
 * id of one sent before.
 */
export type CommandPhoto = string | Media;

/** The types a photo sent may have (D153): those Telegram takes as a photo. */
export const PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;

/**
 * The longest caption a photo may carry (bot-os.md D150): Telegram's, 1024 characters, counted in
 * UTF-16 code units: an HTML caption's as Telegram counts them, those of the text it shows (its
 * tags left out, an entity one character; D164); any other's as written (Markdown's marks
 * included). A longer one is refused before sending.
 */
export const CAPTION_MAX = 1024;

/** Why a photo's caption cannot go (longer than `CAPTION_MAX`); undefined when it can. */
export function captionRefusal(
  caption: string | undefined,
  format?: TextFormat
): string | undefined {
  if (caption === undefined) return undefined;
  const length = (format === 'html' ? htmlToPlain(caption) : caption).length;
  return length > CAPTION_MAX
    ? `a caption of ${length} characters, over the ${CAPTION_MAX} a photo may carry`
    : undefined;
}

/**
 * A menu entry's limits (bot-os.md D244), Telegram's, as `CAPTION_MAX` is: a command listed in a
 * menu is named by at most `MENU_NAME_MAX` lower-case Latin letters, digits and `_`, and described
 * in 1 to `MENU_DESCRIPTION_MAX` characters, counted in UTF-16 code units (never fewer than
 * Telegram counts); a menu lists at most `MENU_MAX` commands. Telegram refuses a whole menu over one
 * entry that breaks them.
 */
export const MENU_NAME_MAX = 32;
export const MENU_DESCRIPTION_MAX = 256;
export const MENU_MAX = 100;

/** Why a command named `name` cannot be listed in a menu (D244); undefined when it can. */
export function menuNameRefusal(name: string): string | undefined {
  if (!/^[a-z0-9_]+$/u.test(name))
    return `its name ${name} is not all lower-case Latin letters, digits and _, as a menu's command is`;
  return name.length > MENU_NAME_MAX
    ? `its name is ${name.length} characters, over the ${MENU_NAME_MAX} a menu's command may have`
    : undefined;
}

/** Why `description` cannot describe a command in a menu (D244); undefined when it can. */
export function menuDescriptionRefusal(description: string): string | undefined {
  if (description.length === 0) return 'its description is empty';
  return description.length > MENU_DESCRIPTION_MAX
    ? `its description is ${description.length} characters, over the ${MENU_DESCRIPTION_MAX} a menu entry's may have`
    : undefined;
}

/**
 * Why a command named `name`, described by `description`, cannot be a menu entry (D244): its name,
 * then its description; undefined when it can.
 */
export const menuEntryRefusal = (name: string, description: string): string | undefined =>
  menuNameRefusal(name) ?? menuDescriptionRefusal(description);

/**
 * Why a photo cannot go (D150, D153): its caption longer than `CAPTION_MAX`, or its bytes no image
 * of `PHOTO_MIMES`, or not of the type they say (`mediaRefusal`); undefined when it can.
 */
export function photoRefusal(
  photo: CommandPhoto,
  caption?: string,
  format?: TextFormat
): string | undefined {
  const long = captionRefusal(caption, format);
  if (long !== undefined || typeof photo === 'string') return long;
  const refused = mediaRefusal(photo, { mimes: PHOTO_MIMES });
  return refused === undefined ? undefined : `the photo: ${refused}`;
}

/**
 * A photo as the log names it, never its bytes: `[photo <type>, <n> bytes]`, or `[photo]` by the
 * network's id.
 */
export function photoLabel(photo: CommandPhoto): string {
  return typeof photo === 'string'
    ? '[photo]'
    : `[photo ${photo.mime}, ${photo.data.byteLength} bytes]`;
}

/** A file name for a photo's upload, from its type (D153): `photo.jpg`, `photo.png`. */
export function photoFilename(photo: Media): string {
  const sub = photo.mime.slice(photo.mime.indexOf('/') + 1);
  return `photo.${sub === 'jpeg' ? 'jpg' : sub}`;
}

/**
 * What a photo answer sent (bot-os.md D237): the network's id of the message (`message`), its
 * buttons to clear by later (`ChatInHandle.clearButtons`), and of the picture (`photo`), to send it
 * again by (D150); each where the network gives it, neither on a dry run.
 */
export interface SentPhoto {
  message?: string;
  photo?: string;
}

/** How a handler answers, in reply to the command, in the chat it came from. */
export interface Answer {
  /**
   * Sends `text`, plain unless `format` says it is Markdown or Telegram HTML (`'html'`, D164), which
   * a network that cannot show it gets as the text it shows. Answering a tap, it redraws the
   * message tapped (D236): a text message's text, or a photo message's caption, its picture kept (a
   * text over `CAPTION_MAX` then refused, `AnswerRefused`); unless `keep` sends it anew, or
   * `remove` deletes it (D238). The network's id of the message sent, or redrawn, where it gives
   * one (bot-os.md D237); none for a message deleted.
   */
  text(text: string, format?: TextFormat, options?: AnswerOptions): Promise<string | undefined>;
  /**
   * Sends a photo, with `caption` under it if given, plain unless `format` says it is Markdown or
   * HTML (a caption over `CAPTION_MAX`, or a photo `photoRefusal` refuses, is thrown, before
   * sending), with `options` as a text's (bot-os.md D236): its buttons, its deletion from a group,
   * `keep` and `remove`. Answering a tap on a photo message, it redraws that message's picture,
   * caption and buttons; on a text message, it is refused (`AnswerRefused`) unless `keep` sends it
   * anew; with `remove`, it deletes the message tapped, sending nothing (D238). The network's ids
   * of the message sent (or redrawn) and of the photo (D237: `SentPhoto`, no longer the photo's id
   * alone); neither for a message deleted.
   */
  photo(
    photo: CommandPhoto,
    caption?: string,
    format?: TextFormat,
    options?: AnswerOptions
  ): Promise<SentPhoto>;
}

/** What was asked: the text typed after the command, trimmed. */
export interface Request {
  args: string;
  /**
   * Who asked (bot-os.md D234): the same `Asker` the command's `allow` was given, set by the chat
   * surface for every command it serves, typed or tapped, on a live edge and a dry run alike.
   * Absent only where the network names no person: a command posted in a Telegram channel (no
   * `from`, only the channel as `sender_chat`), which `allow` sees with no asker and refuses
   * whenever a check exists.
   */
  asker?: Asker;
  /** The chat it was asked in, as its connector names it (a Telegram chat's id), when known. */
  chat?: string;
  /**
   * The network's id of the message that asked it (a Telegram message's), where it has one: an
   * outbox's send may answer it (`SendOptions.replyTo`, bot-os.md D208).
   */
  message?: string;
  /**
   * Where its answer goes, as data the plugin may keep and answer by later, after a restart too
   * (`PluginContext.answer`, D208): set by the core for a command a commands edge serves, asked in
   * a chat the surface names.
   */
  reply?: ReplyAddress;
}

/**
 * Where a command's answer goes (bot-os.md D208): the connector whose commands edge served it, the
 * command, the chat it was asked in and the message that asked it. Plain data, kept as JSON, by
 * which `PluginContext.answer` answers in a later turn or after a restart, through the same edge,
 * while that edge still serves the command in that chat.
 */
export interface ReplyAddress {
  /** The connector's node whose commands edge served it. */
  connector: string;
  /**
   * The command, by its name (never an alias it was typed as): one on its connector's surface
   * (D253), whichever plugin of the instance declares another of that name.
   */
  command: string;
  /** The chat it was asked in, as its connector names it. */
  chat: string;
  /** The network's id of the message that asked it; none where the network has none. */
  message?: string;
}

/** Where a chat surface answers a command (bot-os.md D109), as its commands edge says. */
export interface CommandScope {
  /** The chats it is answered in, as the connector names them (an id, a `@username`). */
  chats: readonly string[];
  /** Every private chat with the account too. */
  privateChats: boolean;
}

/**
 * Who asked: the network's id and username, and whether it is the instance's owner; what `allow`
 * checks, and what `run` reads in `Request.asker` (D234).
 */
export interface Asker {
  id: string;
  username?: string;
  owner?: boolean;
}

/** A command's handler, as a plugin's instance offers it. */
export interface CommandHandler {
  /**
   * Answers the command: `request` says what was asked, where, and by whom (`asker`, D234). What
   * it resolves with is not read (an answer's ids among it, D237).
   */
  run(answer: Answer, request: Request): Promise<unknown>;
  /** Whether `asker` may ask it; anyone, if not given. Anyone else is ignored without a word. */
  allow?(asker: Asker): boolean;
}

/** A command of a running plugin, as the core lists it for the chat surface. */
export interface ChatCommand extends CommandHandler {
  plugin: string;
  name: string;
  /** What it does, in the owner's words (the owner's menu, the UI, the agents). */
  help: string;
  args?: string;
  /** Other names it answers to, in no menu. */
  aliases: readonly string[];
  /** Its description in the players' menus, in their language; not listed there without one. */
  menu?: string;
  /**
   * `'private'`: its `menu` entry is listed in private chats' menus alone, not a group's, though
   * answered wherever it is served (D242); every chat it is served in, without.
   */
  menuIn?: 'private';
  /** The owner's alone: answered to the owner only, in the owner's chat. */
  owner: boolean;
  /** In no menu: a button's action, or typed by hand. */
  hidden: boolean;
  /**
   * Where a surface answers it (D109), as the commands edge that serves it says; none: the core's
   * own, the owner's controls, answered in the owner's chat alone.
   */
  where?: CommandScope;
  /**
   * The least seconds between two answers of it to one person, in a group or a private chat, as
   * its edge says (D252); none: the surface's default (D160); 0, no such throttle.
   */
  userIntervalS?: number;
  /** The least seconds between two answers of it in one group (D252), as above. */
  chatIntervalS?: number;
}

/** Whether `chat`, by its names (an id, a `@username`) and kind, is in `scope` (D109). */
export function inScope(
  scope: CommandScope,
  chat: { names: readonly string[]; private: boolean }
): boolean {
  if (scope.privateChats && chat.private) return true;
  const names = chat.names.map((n) => n.toLowerCase());
  return scope.chats.some((c) => names.includes(c.toLowerCase()));
}
