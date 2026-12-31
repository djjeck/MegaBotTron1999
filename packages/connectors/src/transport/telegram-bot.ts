/**
 * A Telegram bot account, run in-process with grammY, as a connector of the core
 * (docs/bot-os-api.md §4.5). The process owns the one `Bot` its token allows:
 * it creates it with `@grammyjs/auto-retry`, starts polling and retries a failed start.
 *
 * It hears the messages Telegram delivers the bot (with privacy mode on: commands addressed to it in
 * a group, and everything in a private chat), and sends through the account's outbox. Its chat
 * surface (packages/connectors/src/transport/telegram-surface.ts) answers the commands
 * on the bot it holds, and it tells a plugin whether it administers a chat (`isAdmin`).
 *
 * Its surfaces (bot-os.md D63): the Bot API cannot list a bot's chats, so it keeps those it has
 * seen in updates in its store, and adds one searched for by its id or `@username` (`getChat`).
 * Given `chats`, it monitors only those (by id or `@username`); none, every chat it hears. What was
 * said while it was down Telegram keeps for the bot (up to a day) and delivers at its next poll: its
 * own catch-up, whose messages, older than the connection, it marks `playback` and `missed`.
 * Telegram delivers an update again when its poll was not confirmed (the process killed before it
 * stopped): each message is delivered to the readers at most once all the same, against the last
 * message id delivered in its chat, kept in its store (`last-seen`, docs/bot-os.md D66).
 *
 * Given a gate (D128, packages/connectors/src/transport/telegram-gate.ts), first in the bot's
 * chain: in a group it does not work in, nothing goes further, no message reaching a reader and no
 * command its chat surface; a command (or a tap on a button) from a person it does not work for,
 * in any chat, goes no further either, while their other messages still reach the readers. Each
 * command dropped is counted and recorded (`onDenied`), a person's answered only with the owner's
 * reply line, if any. The people it has seen in its groups, which the Bot API cannot list, it keeps
 * in memory (never in its store) and lists among its surfaces as people it cannot message, so that
 * the owner picks whom to block or allow.
 *
 * A message's photo (D151): the Bot API fetches no message by its id, so it keeps the largest
 * size's `file_id` of the photos of the messages it hears and sends, the latest `PHOTOS_KEPT`, in
 * its store, and downloads one when its plugin's action `photo` asks; any other it refuses, saying
 * why.
 *
 * A message's file (D255): kept and downloaded the same way (`file`), the latest `FILES_KEPT`; one
 * over the Bot API's own limit for a bot's download is refused as too large, with the limit.
 *
 * A conversation in a private chat (bot-os.md D237): a hold a node took on a person takes their next
 * message there after the gate and before every reader, the switchboard and every command (taps are
 * not held); a reply's buttons go as its inline keyboard in any chat, each carrying its command; and
 * a message's buttons are removed with `editMessageReplyMarkup`. A message a node sent is edited
 * (D239) with `editMessageText`, or `editMessageCaption` for a photo, its buttons given again, and in
 * the owner's chat through the surface's switchboard (`edit`); a photo's picture with its caption
 * in one `editMessageMedia` (D240). One sent in a private chat is deleted (D254) with
 * `deleteMessage`, and in the owner's chat through the switchboard (`delete`).
 */
import { autoRetry } from '@grammyjs/auto-retry';
import {
  type Buttons,
  type CommandPhoto,
  type Connector,
  ConnectorBase,
  type ConnectorEdit,
  type ConnectorEdited,
  type ConnectorPhotoOptions,
  type ConnectorSendOptions,
  FileRefusal,
  FloodWait,
  type HoldRequest,
  type InboundDocument,
  type InboundForward,
  type InboundMedia,
  LIVE_GRACE_S,
  type Media,
  type MessageFile,
  messageFile,
  photoTooLarge,
  readDocument,
  sniffMime,
  type Surface,
  type SurfaceQuery,
  type TextFormat,
} from '@megabottron1999/core';
import { Bot, GrammyError } from 'grammy';
import {
  type Chat,
  type Document,
  type Message,
  type ReactionType,
  type UserFromGetMe,
} from 'grammy/types';
import { SeenLedger } from './seen-ledger.ts';
import {
  captionOf,
  keyboard,
  media,
  plainOf,
  telegramHtml,
  undeletable,
} from './telegram-commands.ts';
import { commandOf, type Denied, type DenyCount, type Gate } from './telegram-gate.ts';

// A 429 is waited out as Telegram asks, a few times; network errors and 5xx fail the call, so the
// outbox reports them and the startup retry below keeps its own backoff.
export function createBot(token: string, warn: (line: string) => void): Bot {
  const bot = new Bot(token);
  bot.api.config.use(
    autoRetry({
      maxDelaySeconds: 30,
      maxRetryAttempts: 3,
      rethrowHttpErrors: true,
      rethrowInternalServerErrors: true,
    })
  );
  // grammY's default handler stops polling on the first update a handler throws on; one bad
  // update must not take the remote down, so it is reported and polling goes on.
  bot.catch((e) => warn(`update ${e.ctx.update.update_id} failed: ${String(e.error)}`));
  return bot;
}

/** What starting needs of a grammY `Bot`. */
export interface Startable {
  api: { getMe(): Promise<UserFromGetMe> };
  botInfo: UserFromGetMe;
  start(): Promise<void>;
}

export interface StartOptions {
  /** Where the connection and its failures are reported. */
  log: (line: string) => void;
  sleep?: (ms: number) => Promise<void>;
  /** Called once the bot is connected, and again after each restart of polling. */
  onStart?: () => void;
  /** Called when polling stops on an error, before it is started again. */
  onStop?: (error: unknown) => void;
  /** Whether to go on: false once the bot was stopped, so a retry under way gives up. */
  running?: () => boolean;
}

/**
 * Whether the bot is an admin (or the creator) of the group, as Telegram says; not when Telegram
 * does not say, or the bot is not connected yet (`bot` undefined).
 */
export async function adminIn(
  api: { getChatMember(chatId: number, userId: number): Promise<{ status: string }> },
  groupId: number,
  bot: () => { id: number } | undefined
): Promise<boolean> {
  const me = bot();
  const status = me && (await api.getChatMember(groupId, me.id).catch(() => undefined))?.status;
  return status === 'administrator' || status === 'creator';
}

const FIRST_RETRY_MS = 1_000;
const MAX_RETRY_MS = 10 * 60_000;
const POLLING_RESTART_MS = 60_000;

const timerSleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Connects (`getMe`) and starts long polling, retrying with a backoff capped at ten minutes until it
 * connects. Polling ends only on an error grammY doesn't retry itself (a revoked token, a second
 * consumer of the same token): it is reported and started again after a minute.
 */
export async function startBotWithRetry(bot: Startable, o: StartOptions): Promise<void> {
  const sleep = o.sleep ?? timerSleep;
  const running = o.running ?? (() => true);
  let delay = FIRST_RETRY_MS;
  for (;;) {
    try {
      bot.botInfo = await bot.api.getMe();
      break;
    } catch (e) {
      o.log(`could not connect, retrying in ${delay / 1000} s: ${String(e)}`);
      await sleep(delay);
      if (!running()) return;
      delay = Math.min(delay * 2, MAX_RETRY_MS);
    }
  }
  if (!running()) return;
  o.log(`connected as @${bot.botInfo.username}`);
  o.onStart?.();
  // start() runs the polling loop and resolves only when the bot stops.
  bot.start().catch(async (e: unknown) => {
    o.log(`polling stopped, restarting in a minute: ${String(e)}`);
    o.onStop?.(e);
    await sleep(POLLING_RESTART_MS);
    if (running()) await startBotWithRetry(bot, o);
  });
}

/**
 * The Bot API's reply to `replyTo` (D208), a message's id in the chat sent to, sent all the same if
 * that message is gone; nothing without one, or one not a message's id.
 */
function replyOf(replyTo: string | undefined): {
  reply_parameters?: { message_id: number; allow_sending_without_reply: true };
} {
  const id = replyTo === undefined ? NaN : Number(replyTo);
  return Number.isSafeInteger(id)
    ? { reply_parameters: { message_id: id, allow_sending_without_reply: true } }
    : {};
}

/** The wait Telegram asked for past what auto-retry waits out itself, in ms. */
function floodMs(e: unknown): number | undefined {
  if (!(e instanceof GrammyError) || e.error_code !== 429) return undefined;
  return (e.parameters.retry_after ?? 0) * 1000;
}

/** Names joined with a space, the empty and missing left out; undefined when none is there. */
function joined(...names: (string | undefined)[]): string | undefined {
  const s = names.map((n) => n?.trim()).filter((n) => n !== undefined && n !== '');
  return s.length === 0 ? undefined : s.join(' ');
}

/** The field, when there is one. */
const opt = <K extends string>(key: K, v: string | undefined): Partial<Record<K, string>> =>
  v === undefined ? {} : ({ [key]: v } as Record<K, string>);

/**
 * What a message carries besides its text (D161), from the Bot API's fields: none for a text
 * alone. A link's preview (D250) only where the Bot API tells it, a text's `link_preview_options`
 * with its `url` (it gives them when the sender changed them), never its picture: the Bot API
 * gives none, so `photo` is left unsaid and `photo()` answers null.
 */
export function mediaOf(m: Message): InboundMedia | undefined {
  if (m.sticker !== undefined) return { kind: 'sticker', ...opt('emoji', joined(m.sticker.emoji)) };
  if (m.animation !== undefined) return { kind: 'animation' };
  if (m.video_note !== undefined) return { kind: 'round' };
  if (m.video !== undefined) return { kind: 'video' };
  if (m.voice !== undefined) return { kind: 'voice' };
  if (m.audio !== undefined)
    return { kind: 'audio', ...opt('title', joined(m.audio.performer, m.audio.title)) };
  if (m.photo !== undefined) return { kind: 'photo' };
  if (m.document !== undefined) return { kind: 'file' };
  if (m.poll !== undefined) {
    const options = m.poll.options.map((o) => joined(o.text)).filter((t) => t !== undefined);
    return {
      kind: 'poll',
      ...opt('title', joined(m.poll.question)),
      ...(options.length === 0 ? {} : { options }),
    };
  }
  if (m.venue !== undefined) return { kind: 'venue', ...opt('title', joined(m.venue.title)) };
  if (m.location !== undefined) return { kind: 'location' };
  if (m.contact !== undefined)
    return { kind: 'contact', ...opt('title', joined(m.contact.first_name, m.contact.last_name)) };
  if (m.dice !== undefined) return { kind: 'dice', ...opt('emoji', joined(m.dice.emoji)) };
  if (m.game !== undefined) return { kind: 'game', ...opt('title', joined(m.game.title)) };
  if (m.story !== undefined) return { kind: 'story' };
  if (m.paid_media !== undefined || m.invoice !== undefined || m.giveaway !== undefined)
    return { kind: 'other' };
  const preview = m.link_preview_options;
  if (preview !== undefined && preview.is_disabled !== true)
    return { kind: 'preview', ...opt('url', joined(preview.url)) };
  return undefined;
}

/**
 * Where a forwarded message came from (D230), from the Bot API's `forward_origin`: none for a
 * message that is not a forward.
 */
export function forwardOf(m: Pick<Message, 'forward_origin'>): InboundForward | undefined {
  const o = m.forward_origin;
  if (o === undefined) return undefined;
  const time = o.date * 1000;
  switch (o.type) {
    case 'user':
      return {
        kind: 'user',
        time,
        senderId: String(o.sender_user.id),
        ...opt('senderUsername', o.sender_user.username),
        ...opt('senderName', joined(o.sender_user.first_name, o.sender_user.last_name)),
        senderBot: o.sender_user.is_bot,
      };
    case 'hidden_user':
      return { kind: 'hidden_user', time, ...opt('senderName', joined(o.sender_user_name)) };
    case 'chat':
      return {
        kind: 'chat',
        time,
        senderId: String(o.sender_chat.id),
        ...opt('senderUsername', o.sender_chat.username),
        ...opt('senderName', joined(o.sender_chat.title)),
        ...opt('signature', o.author_signature),
      };
    case 'channel':
      return {
        kind: 'channel',
        time,
        senderId: String(o.chat.id),
        ...opt('senderUsername', o.chat.username),
        ...opt('senderName', joined(o.chat.title)),
        messageId: String(o.message_id),
        ...opt('signature', o.author_signature),
      };
  }
}

/** The store's document of the chats the bot has seen, by id. */
export const SURFACES_DOC = 'surfaces';
/** How many of the latest chats the surfaces list without a search. */
const SURFACES_LIMIT = 50;
/** A chat's last activity is kept again only once it moved by this much. */
const ACTIVE_STEP_MS = 60_000;
/** How many of the people seen in its groups it keeps in memory, the latest. */
const MEMBERS_LIMIT = 200;
/** Why a person seen only in a group is listed as one it cannot message. */
export const MEMBER_UNREACHABLE =
  'seen in a group only: the bot can message them once they open it and send it /start';

/** A chat as the bot saw it, as a surface: by its id, the one name a bot can always send to. */
export function surfaceOf(chat: Chat, lastActive?: number): Surface {
  const title =
    chat.type === 'private'
      ? [chat.first_name, chat.last_name].filter((x) => x !== undefined).join(' ')
      : chat.title;
  return {
    id: String(chat.id),
    title: title || (chat.username === undefined ? String(chat.id) : `@${chat.username}`),
    kind: chat.type === 'private' ? 'private' : chat.type === 'channel' ? 'channel' : 'group',
    ...(chat.username === undefined ? {} : { aliases: [`@${chat.username}`] }),
    ...(lastActive === undefined ? {} : { lastActive }),
  };
}

/** Why its owner's chat is listed as one it cannot reach. */
export const OWNER_UNREACHABLE =
  'the bot cannot message its owner yet: the owner must open the bot and send it /start';

/** A sender as recorded: by `@username`, else by id; `?` for none. */
/**
 * Who sent a message (D167): its id, the Bot API's own, and its username. A chat that sent it (a
 * channel, a group's anonymous admin) is named by the chat's id and username, though Telegram puts
 * a stand-in bot of its own in `from`.
 */
function whoOf(m: {
  from?: { id: number; username?: string | undefined } | undefined;
  sender_chat?: { id: number; username?: string | undefined } | undefined;
}): { senderId?: string; senderUsername?: string } {
  const who = m.sender_chat ?? m.from;
  if (who === undefined) return {};
  return {
    senderId: String(who.id),
    ...(who.username === undefined ? {} : { senderUsername: who.username }),
  };
}

/**
 * A message's sender's display name and whether it is a bot (D159): a chat that sent it (a channel,
 * a group's anonymous admin) by its title, and no bot, though Telegram puts its own bot in `from`;
 * else the user's first and last names.
 */
function senderOf(m: {
  from?: { first_name: string; last_name?: string | undefined; is_bot: boolean } | undefined;
  sender_chat?: { title?: string | undefined } | undefined;
}): { senderName?: string; senderBot?: boolean } {
  if (m.sender_chat !== undefined)
    return {
      ...(m.sender_chat.title ? { senderName: m.sender_chat.title } : {}),
      senderBot: false,
    };
  if (m.from === undefined) return {};
  const name = [m.from.first_name, m.from.last_name]
    .filter((n) => n !== undefined && n !== '')
    .join(' ');
  return { ...(name === '' ? {} : { senderName: name }), senderBot: m.from.is_bot };
}

const nameOf = (from: { id: number; username?: string } | undefined): string =>
  from === undefined ? '?' : from.username === undefined ? String(from.id) : `@${from.username}`;

/**
 * The store's document of the photos of the messages it heard and sent (bot-os.md D151), by
 * `<chat id> <message id>`: the Bot API fetches no message by its id, so a photo it did not keep
 * cannot be fetched.
 */
export const PHOTOS_DOC = 'photos';
/** How many photos it keeps (D151), the latest; and as many messages heard without one. */
export const PHOTOS_KEPT = 1000;

/** A photo kept (D151): its largest size's `file_id`, its size in pixels and in bytes. */
interface KeptPhoto {
  file: string;
  width: number;
  height: number;
  size?: number;
}

/** Why the bot cannot fetch the photo of a message it kept nothing of (D151). */
export const PHOTO_UNKNOWN =
  'a bot fetches only the photo of a message it heard or sent while it kept it (the Bot API fetches no message by its id, and a bot never hears another bot)';

/** The store's document of the files of the messages it heard and sent (D255), as `PHOTOS_DOC`. */
export const FILES_DOC = 'files';
/** How many files it keeps (D255), the latest; and as many messages heard without one. */
export const FILES_KEPT = 1000;
/** The largest file the Bot API lets a bot download (`getFile`): 20 MB. */
export const BOT_DOWNLOAD_MAX_BYTES = 20 * 1024 * 1024;

/** A file kept (D255): its `file_id`, and what Telegram states of it. */
interface KeptFile {
  file: string;
  name?: string;
  mime?: string;
  size?: number;
  width?: number;
  height?: number;
}

/** Why the bot cannot fetch the file of a message it kept nothing of (D255). */
export const FILE_UNKNOWN =
  'a bot fetches only the file of a message it heard or sent while it kept it (the Bot API fetches no message by its id, and a bot never hears another bot)';

/**
 * A message's file (D255), of any kind the Bot API gives a `file_id` of; undefined without one. A
 * type the Bot API leaves out is the one Telegram has for that kind.
 */
function fileOf(m: Message): KeptFile | undefined {
  const sticker = m.sticker && {
    ...m.sticker,
    mime_type: m.sticker.is_animated
      ? 'application/x-tgsticker'
      : m.sticker.is_video
        ? 'video/webm'
        : 'image/webp',
  };
  const round = m.video_note && {
    ...m.video_note,
    mime_type: 'video/mp4',
    width: m.video_note.length,
    height: m.video_note.length,
  };
  const f: Omit<KeptFile, 'file'> & {
    file_id: string;
    file_name?: string;
    mime_type?: string;
    file_size?: number;
  } = (m.animation ??
    m.document ??
    m.video ??
    m.audio ??
    m.voice ??
    round ??
    sticker ??
    m.live_photo ??
    m.game?.animation) as never;
  if (f === undefined) return undefined;
  return {
    file: f.file_id,
    ...opt('name', f.file_name),
    ...opt('mime', f.mime_type),
    ...(f.file_size === undefined ? {} : { size: f.file_size }),
    ...(f.width === undefined || f.height === undefined
      ? {}
      : { width: f.width, height: f.height }),
  };
}

/** How long a chat Telegram would not give (`getChat`) is not asked for again. */
const UNKNOWN_TTL_MS = 10 * 60_000;

export interface BotConnectorOptions {
  /** `telegram-bot:<name>`. */
  account: string;
  bot: Bot;
  log: (line: string) => void;
  /** The chats it monitors, by id or `@username`; none: every chat it hears. */
  chats?: readonly string[] | undefined;
  /**
   * Its owner's user id, from its config: listed among its surfaces even before it has seen them
   * (bot-os.md D96), asked of Telegram (`getChat`), and listed as not reachable, with why, when
   * Telegram does not give them.
   */
  ownerId?: number | undefined;
  /** Where it keeps the chats it has seen, its surfaces, and the last message delivered in each. */
  store?: { read<T>(name: string): T | undefined; write(name: string, value: unknown): void };
  /** The time now, in ms: what came before its connection was missed. */
  now?: () => number;
  /** Polling waits for this: the app installs its handlers on the bot first. */
  listen?: Promise<unknown>;
  sleep?: (ms: number) => Promise<void>;
  /**
   * How old a message Telegram kept while it was down may be and still count as news, in ms (D83):
   * from its own time to its delivery. Older, it is played back. `LIVE_GRACE_S` by default.
   */
  liveGraceMs?: number;
  /** Downloads a file by its id (D82); by default, `getFile` and its URL on the Bot API. */
  download?: (fileId: string) => Promise<Uint8Array>;
  /**
   * The owner's chat, where a send's buttons can run the owner's commands (bot-os.md D94): its id,
   * and the way to send there with buttons (its chat surface's, whose taps come back to it). A send
   * with buttons to any other chat goes as text alone.
   */
  ownerChat?: {
    chat: string;
    send(
      text: string,
      buttons: Buttons,
      format?: TextFormat,
      replyTo?: string
    ): Promise<{ id?: string }>;
    /**
     * Edits message `message` of the owner's chat (bot-os.md D239) through the same surface, its
     * buttons its own, whose taps come back to it; a photo's picture too (`newPhoto`, D240), the
     * new picture's id unknown (the switchboard gives none). Rejects as the surface does.
     */
    edit(message: string, edit: ConnectorEdit): Promise<void>;
    /**
     * Deletes message `message` of the owner's chat (bot-os.md D254) through the same surface's
     * switchboard. Rejects as the surface does.
     */
    delete(message: string): Promise<void>;
  };
  /** Where and for whom it works (D128); none: everywhere, for anyone. */
  gate?: Gate;
  /**
   * The aliases of the commands it serves that Telegram does not mark as commands, in lower case
   * (D162): the gate counts them as commands. None until its surface is served.
   */
  unmarked?: () => ReadonlySet<string>;
  /** Hears each command it drops, once (the event log). */
  onDenied?: (d: Denied) => void;
}

/**
 * Downloads a file the bot was sent, through the Bot API (`getFile`, then its URL). The URL holds
 * the bot's token, so an error says only the HTTP status, never the URL.
 */
export async function downloadFile(
  bot: Pick<Bot, 'api' | 'token'>,
  fileId: string,
  fetcher: typeof fetch = fetch
): Promise<Uint8Array> {
  const file = await bot.api.getFile(fileId);
  if (file.file_path === undefined) throw new Error('Telegram gave no path for the file');
  const res = await fetcher(`https://api.telegram.org/file/bot${bot.token}/${file.file_path}`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

export class TelegramBotConnector extends ConnectorBase implements Connector {
  /** The bot, for its chat surface (packages/connectors/src/transport/telegram-surface.ts). */
  readonly bot: Bot;
  /** A reply's buttons go in any chat, each carrying its command (D237). */
  readonly replyButtons = true;
  /** It replaces a photo message's picture through `editMessage` (D240). */
  readonly replacesPhotos = true;
  private readonly o: BotConnectorOptions;
  private started = false;
  /** When it connected, in seconds: a message sent before was missed while it was down. */
  private since = 0;
  private readonly chats: Set<string> | undefined;
  private readonly seen: Record<string, Surface>;
  /**
   * Each chat's names (its id, and its `@username` where it has one, D90), by each of them in lower
   * case: from the chats it has seen since it started.
   */
  private readonly names = new Map<string, readonly string[]>();
  /** The last message id delivered in each chat: one delivered again is not delivered twice. */
  private readonly ledger: SeenLedger;
  /** Its owner's chat, while Telegram does not give it: when it was asked. */
  private ownerUnknown: number | undefined;
  /** The people seen in its groups, by id, in memory only (D100): those it may block or allow. */
  private readonly members = new Map<string, Surface>();
  /** The photos of the messages it heard and sent, as kept (D151). */
  private readonly photos: Record<string, KeptPhoto>;
  /** The messages it heard without a photo, the latest, in memory only (D151): theirs is none. */
  private readonly plain = new Set<string>();
  /** The files of the messages it heard and sent, as kept (D255). */
  private readonly files: Record<string, KeptFile>;
  /** The messages it heard without a file, the latest, in memory only (D255): theirs is none. */
  private readonly fileless = new Set<string>();

  constructor(options: BotConnectorOptions) {
    super(options.account, 'telegram');
    // Everyone it reads a message of, by id (D167), in its store (D168).
    this.keepPeople(options.store);
    this.o = options;
    this.bot = options.bot;
    this.chats =
      options.chats === undefined ? undefined : new Set(options.chats.map((c) => c.toLowerCase()));
    this.seen = { ...(options.store?.read<Record<string, Surface>>(SURFACES_DOC) ?? {}) };
    // The names of the chats seen before, kept with them: a `@username` sends again after a restart.
    for (const x of Object.values(this.seen)) {
      const names = [x.id, ...(x.aliases ?? [])];
      for (const n of names) this.names.set(n.toLowerCase(), names);
    }
    this.ledger = new SeenLedger(options.store);
    this.photos = { ...(options.store?.read<Record<string, KeptPhoto>>(PHOTOS_DOC) ?? {}) };
    this.files = { ...(options.store?.read<Record<string, KeptFile>>(FILES_DOC) ?? {}) };
    // First in the bot's chain, so it hears every message before the app's handlers.
    this.bot.on('message', async (ctx, next) => {
      const m = ctx.message;
      this.saw(m.chat, m.date * 1000);
      this.met(m.chat, m.from, m.date * 1000);
      // The gate (D128): in a group it does not work in, nothing goes further; a command of a
      // person it does not work for neither. A command dropped is recorded once; the chain ends.
      const gate = this.o.gate;
      const group = gate?.refusesGroup(m.chat);
      const person = group === undefined ? gate?.refusesPerson(m.from) : undefined;
      const command =
        group === undefined && person === undefined
          ? undefined
          : commandOf(m, this.self(), this.o.unmarked?.());
      if (group !== undefined || (person !== undefined && command !== undefined)) {
        const key = String(m.chat.id);
        if (this.ledger.covered(key, m.message_id)) return;
        if (this.monitors(m.chat)) this.ledger.advance(key, m.message_id);
        if (command === undefined) return;
        const line = person === undefined ? undefined : gate?.replyTo(person);
        if (line !== undefined)
          await this.bot.api
            .sendMessage(m.chat.id, line, { reply_parameters: { message_id: m.message_id } })
            .catch((e: unknown) => this.o.log(`deny reply failed: ${String(e)}`));
        this.drop(
          m.chat,
          person ?? nameOf(m.from),
          person === undefined ? 'group' : 'person',
          command,
          line
        );
        return;
      }
      const missed = m.date < this.since;
      // News still within its grace (D83): a quick restart costs nothing.
      const grace = this.o.liveGraceMs ?? LIVE_GRACE_S * 1000;
      const old = missed && (this.o.now ?? Date.now)() - m.date * 1000 > grace;
      const key = String(m.chat.id);
      // Accounted for before it is delivered, once (D66); the app's handlers still hear it.
      const again = this.ledger.covered(key, m.message_id);
      const heard = !again && this.monitors(m.chat);
      // Its file is read before it is accounted for: a stop in between, and Telegram delivers it
      // again (D82).
      const document =
        heard && m.document !== undefined ? await this.document(m.document) : undefined;
      const media = heard ? mediaOf(m) : undefined;
      const forward = heard ? forwardOf(m) : undefined;
      // A file or other media without a caption has no text: its text is then '' (D161).
      const text =
        m.text ?? m.caption ?? (document === undefined && media === undefined ? undefined : '');
      if (heard) {
        this.ledger.advance(key, m.message_id);
        this.keep(m.chat.id, m);
      }
      // Taken by a hold on its sender (D237): no other reader, nor the switchboard or a command
      // after this, sees it.
      let held = false;
      if (text !== undefined && heard)
        try {
          const aliases = this.namesOf(m.chat).slice(1);
          held = this.received({
            chat: String(m.chat.id),
            ...(aliases.length === 0 ? {} : { aliases }),
            private: m.chat.type === 'private',
            ...whoOf(m),
            ...senderOf(m),
            text,
            time: m.date * 1000,
            id: String(m.message_id),
            ...(m.reply_to_message === undefined
              ? {}
              : { replyTo: String(m.reply_to_message.message_id) }),
            playback: old,
            ...(missed ? { missed } : {}),
            ...(document === undefined ? {} : { document }),
            ...(media === undefined ? {} : { media }),
            ...(forward === undefined ? {} : { forward }),
          });
        } catch (e) {
          this.o.log(`a listener failed on message ${m.message_id}: ${String(e)}`);
        }
      if (held) return;
      await next();
    });
    // A tap on a button runs a command too (D128): dropped where a command would be.
    this.bot.on('callback_query:data', async (ctx, next) => {
      const message = ctx.callbackQuery.message;
      const gate = this.o.gate;
      const group = message === undefined ? undefined : gate?.refusesGroup(message.chat);
      const person =
        message === undefined || group !== undefined ? undefined : gate?.refusesPerson(ctx.from);
      if (message === undefined || (group === undefined && person === undefined)) return next();
      await ctx.answerCallbackQuery().catch(() => undefined);
      const command = ctx.callbackQuery.data.split(' ')[0] ?? '';
      this.drop(
        message.chat,
        person ?? nameOf(ctx.from),
        group === undefined ? 'person' : 'group',
        command
      );
    });
  }

  /** A command dropped (D128): counted, and told to `onDenied`. */
  private drop(
    chat: Chat,
    sender: string,
    by: Denied['by'],
    command: string,
    reply?: string
  ): void {
    const d: Denied = {
      chat: String(chat.id),
      ...('title' in chat && chat.title !== undefined ? { chatTitle: chat.title } : {}),
      sender,
      by,
      command,
      replied: reply !== undefined,
    };
    this.o.gate?.count(d);
    this.o.log(`denied ${command} of ${sender} in ${d.chatTitle ?? d.chat}`);
    this.o.onDenied?.(d);
  }

  /**
   * A person (or a bot) seen in a group (D100): kept in memory, the latest `MEMBERS_LIMIT`, and
   * listed among its surfaces as one it cannot message, for the owner's lists of people (D128).
   */
  private met(chat: Chat, from: Message['from'], at: number): void {
    if (from === undefined || (chat.type !== 'group' && chat.type !== 'supergroup')) return;
    const id = String(from.id);
    const before = this.members.get(id);
    if (before !== undefined && at - (before.lastActive ?? 0) < ACTIVE_STEP_MS) return;
    this.members.delete(id);
    this.members.set(id, {
      id,
      title: [from.first_name, from.last_name].filter((x) => x !== undefined).join(' ') || id,
      kind: from.is_bot ? 'bot' : 'private',
      ...(from.username === undefined ? {} : { aliases: [`@${from.username}`] }),
      ...(at === 0 ? {} : { lastActive: at }),
      unreachable: MEMBER_UNREACHABLE,
    });
    // The oldest first, as a Map keeps its insertion order.
    for (const old of this.members.keys()) {
      if (this.members.size <= MEMBERS_LIMIT) break;
      this.members.delete(old);
    }
  }

  /** What it has denied since it started (D128): none without a gate. */
  denied(): DenyCount {
    return this.o.gate?.denied() ?? { count: 0 };
  }

  /** A message's file (D82): a text file under the limit with its text, any other described. */
  private document(d: Document): Promise<InboundDocument> {
    const download = this.o.download ?? ((id: string) => downloadFile(this.bot, id));
    return readDocument(
      { name: d.file_name, mime: d.mime_type, size: d.file_size },
      () => download(d.file_id),
      this.o.log
    );
  }

  /** Connects and polls, once the app is listening; retried as `startBotWithRetry` does. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.changed({ state: 'connecting', phase: 'connecting' });
    void (this.o.listen ?? Promise.resolve()).then(() => {
      if (!this.started) return;
      return startBotWithRetry(this.bot, {
        log: this.o.log,
        ...(this.o.sleep === undefined ? {} : { sleep: this.o.sleep }),
        running: () => this.started,
        onStart: () => {
          this.since = Math.floor((this.o.now ?? Date.now)() / 1000);
          this.named(this.bot.botInfo.username, String(this.bot.botInfo.id));
          this.changed({ state: 'connected', phase: 'polling' });
        },
        onStop: (e) =>
          this.changed({ state: 'connecting', phase: 'restarting', detail: String(e) }),
      });
    });
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    this.changed({ state: 'closed', phase: 'closed' });
    await this.bot.stop();
  }

  /**
   * Its surfaces (bot-os.md D63, D96): the Bot API cannot list a bot's chats, so the chats it has
   * seen (each by its id, its `@username` an alias), and its owner's, asked of Telegram once and
   * listed as not reachable, with why, when it does not give it; latest first. With a search, those whose title or any name has it, and,
   * searched by an id or a `@username` no chat seen has, a chat from Telegram (`getChat`), kept
   * from then on: Telegram gives a bot only a chat it can reach (a person who started it, a group
   * it is in, a public one).
   */
  async surfaces(query: SurfaceQuery = {}): Promise<Surface[]> {
    const search = query.search?.trim() ?? '';
    const lower = search.toLowerCase();
    await this.learnOwner();
    const named = (x: Surface): string[] => [x.title, x.id, ...(x.aliases ?? [])];
    const listed = (): Surface[] => [
      ...Object.values(this.seen),
      // The people seen in its groups only (D100); one with a private chat is listed by it.
      ...[...this.members.values()].filter(
        (x) => this.seen[x.id] === undefined && x.id !== String(this.o.ownerId)
      ),
      ...(this.ownerUnknown === undefined || this.seen[String(this.o.ownerId)] !== undefined
        ? []
        : [
            {
              id: String(this.o.ownerId),
              title: 'its owner',
              kind: 'private' as const,
              unreachable: OWNER_UNREACHABLE,
            },
          ]),
    ];
    const found = (): Surface[] =>
      listed()
        .filter((x) => lower === '' || named(x).some((n) => n.toLowerCase().includes(lower)))
        .sort((a, b) => (b.lastActive ?? 0) - (a.lastActive ?? 0))
        .slice(0, query.limit ?? SURFACES_LIMIT);
    const exact = listed().some((x) =>
      [x.id, ...(x.aliases ?? [])].some((n) => n.toLowerCase() === lower)
    );
    if (exact || !/^(?:-?\d+|@\w{4,})$/u.test(search)) return found();
    const chat = await this.bot.api
      .getChat(/^-?\d+$/u.test(search) ? Number(search) : search)
      .catch(() => undefined);
    if (chat !== undefined) this.saw(chat);
    return found();
  }

  /**
   * Its owner's chat, from its config, when it has not seen it: asked of Telegram, at most once
   * every `UNKNOWN_TTL_MS` while Telegram does not give it.
   */
  private async learnOwner(): Promise<void> {
    const owner = this.o.ownerId;
    const now = (this.o.now ?? Date.now)();
    const before = this.ownerUnknown;
    if (
      owner === undefined ||
      this.seen[String(owner)] !== undefined ||
      (before !== undefined && now - before < UNKNOWN_TTL_MS)
    )
      return;
    try {
      this.saw(await this.bot.api.getChat(owner));
      this.ownerUnknown = undefined;
    } catch {
      this.ownerUnknown = now;
    }
  }

  /** Its owner's private chat with it, by id, where its config names an owner. */
  owner(): string | undefined {
    return this.o.ownerChat?.chat;
  }

  /** A chat's title, by any of its names, as the bot saw it; undefined for one it never saw. */
  chatTitle(chat: string): string | undefined {
    const id = this.names.get(chat.toLowerCase())?.[0] ?? chat;
    return this.seen[id]?.title;
  }

  /** Whether it monitors `chat`: one of its chats (by id or `@username`), or any without. */
  private monitors(chat: Chat): boolean {
    const chats = this.chats;
    return chats === undefined || this.namesOf(chat).some((n) => chats.has(n.toLowerCase()));
  }

  /** A chat's names: its id, and its `@username` where it has one. */
  private namesOf(chat: Chat): string[] {
    const id = String(chat.id);
    return 'username' in chat && chat.username !== undefined ? [id, `@${chat.username}`] : [id];
  }

  /**
   * Every name it knows `chat` by (D90), `chat` among them: its id and its `@username`, as the chats
   * it has seen since it started told them; undefined for one it has not seen.
   */
  chatNames(chat: string): readonly string[] | undefined {
    const names = this.names.get(chat.toLowerCase());
    return names === undefined ? undefined : [...names];
  }

  /** A chat seen: its names learnt; kept among its surfaces, when new or its activity moved enough. */
  private saw(chat: Chat, lastActive?: number): void {
    const names = this.namesOf(chat);
    for (const n of names) this.names.set(n.toLowerCase(), names);
    const id = String(chat.id);
    const before = this.seen[id];
    const active = Math.max(lastActive ?? 0, before?.lastActive ?? 0);
    const renamed =
      before !== undefined &&
      JSON.stringify(before.aliases ?? []) !== JSON.stringify(names.slice(1));
    if (before !== undefined && !renamed && active - (before.lastActive ?? 0) < ACTIVE_STEP_MS)
      return;
    this.seen[id] = surfaceOf(chat, active === 0 ? undefined : active);
    this.o.store?.write(SURFACES_DOC, this.seen);
  }

  /** Whether the bot administers `chat` (a group's id), as Telegram says now. */
  isAdmin(chat: string): Promise<boolean> {
    return adminIn(this.bot.api, Number(chat), () => {
      try {
        return { id: this.bot.botInfo.id };
      } catch {
        // Not connected yet: the bot's information comes with getMe.
        return undefined;
      }
    });
  }

  /** Sends without waiting for the answer, which is logged if it fails; `deliver` waits. */
  send(chat: string, text: string, options: ConnectorSendOptions = {}): boolean {
    if (this.status().state !== 'connected') return false;
    this.deliver(chat, text, options).catch((e: unknown) =>
      this.o.log(`send to ${chat} failed: ${String(e)}`)
    );
    return true;
  }

  /**
   * Sends `text` and waits for Telegram's answer. Markdown goes as Telegram HTML, as the
   * switchboard sends it, and HTML as written (D164): if Telegram cannot parse the HTML, the text
   * goes again plain (Markdown as written, HTML as the text it shows), so a slip of the formatting
   * never costs the message. Buttons go only to the owner's chat, through
   * its chat surface, where a tap runs the owner's command (`ownerChat`); elsewhere, the text alone.
   * In reply to `replyTo` (D208), sent all the same if that message is gone.
   */
  async deliver(
    chat: string,
    text: string,
    options: ConnectorSendOptions & { format?: TextFormat } = {}
  ): Promise<{ id?: string }> {
    const to = this.to(chat);
    try {
      const owner = this.o.ownerChat;
      if (owner !== undefined && String(to) === owner.chat && (options.buttons?.length ?? 0) > 0)
        return await owner.send(text, options.buttons ?? [], options.format, options.replyTo);
      // A reply's buttons (D237), elsewhere: each carrying its command, as an answer's do.
      const markup =
        options.tappable === true && (options.buttons?.length ?? 0) > 0
          ? { reply_markup: keyboard(options.buttons) }
          : {};
      const reply = { ...replyOf(options.replyTo), ...markup };
      const html = telegramHtml(text, options.format);
      if (html !== undefined)
        try {
          const sent = await this.bot.api.sendMessage(to, html, { ...reply, parse_mode: 'HTML' });
          return { id: String(sent.message_id) };
        } catch (e) {
          if (!(e instanceof GrammyError && /can't parse entities/iu.test(e.description))) throw e;
          this.o.log(`formatting refused, sending plain text: ${e.description}`);
        }
      const plain = plainOf(text, options.format);
      const sent = await (Object.keys(reply).length === 0
        ? this.bot.api.sendMessage(to, plain)
        : this.bot.api.sendMessage(to, plain, reply));
      return { id: String(sent.message_id) };
    } catch (e) {
      const ms = floodMs(e);
      throw ms === undefined ? e : new FloodWait(ms);
    }
  }

  /**
   * Where the Bot API sends to `chat`: a chat named by a `@username` it has seen goes to its id,
   * since the Bot API reaches a person by id alone (D96); any other `@username` (a public group's,
   * a channel's) as written.
   */
  private to(chat: string): number | string {
    const id = this.names.get(chat.toLowerCase())?.[0] ?? chat;
    return /^-?\d+$/u.test(id) ? Number(id) : chat;
  }

  /**
   * Sends a photo with `sendPhoto` and waits for Telegram's answer (bot-os.md D150): the message's
   * id, and the photo's `file_id` (its largest size), to send it again by. A Markdown or HTML
   * caption goes as Telegram HTML, and plain if Telegram cannot parse it, as a text does; in reply to
   * `replyTo`, sent all the same if that message is gone; a reply's buttons (`tappable`, D251)
   * under it, in any chat.
   */
  async deliverPhoto(
    chat: string,
    photo: CommandPhoto,
    options: ConnectorPhotoOptions = {}
  ): Promise<{ id?: string; photo?: string }> {
    const to = this.to(chat);
    // A photo reply's buttons (D251), each carrying its command, as a text reply's (D237).
    const reply = {
      ...replyOf(options.replyTo),
      ...(options.tappable === true && (options.buttons?.length ?? 0) > 0
        ? { reply_markup: keyboard(options.buttons) }
        : {}),
    };
    const send = async (
      caption: string | undefined,
      format: TextFormat | undefined
    ): Promise<{ id: string; photo?: string }> => {
      const sent = await this.bot.api.sendPhoto(to, media(photo), {
        ...reply,
        ...captionOf(caption, format),
      });
      // Its chat by id, as Telegram answers it (a `@username` sent to, as written otherwise).
      this.keep((sent.chat as Chat | undefined)?.id ?? to, sent);
      const file = sent.photo.at(-1)?.file_id;
      return { id: String(sent.message_id), ...(file === undefined ? {} : { photo: file }) };
    };
    try {
      const { caption, format } = options;
      if (format !== undefined && caption !== undefined)
        try {
          return await send(caption, format);
        } catch (e) {
          if (!(e instanceof GrammyError && /can't parse entities/iu.test(e.description))) throw e;
          this.o.log(`formatting refused, sending the caption plain: ${e.description}`);
        }
      return await send(caption === undefined ? undefined : plainOf(caption, format), undefined);
    } catch (e) {
      const ms = floodMs(e);
      throw ms === undefined ? e : new FloodWait(ms);
    }
  }

  /**
   * Reacts to message `message` in `chat` with one emoji, or clears the bot's reaction with `null`,
   * by `setMessageReaction` (bot-os.md D231). Telegram lets a bot use only its standard reaction
   * emoji, and a chat may allow fewer: a refusal rejects with Telegram's words (`REACTION_INVALID`),
   * a failed send the outbox reports and never retries; a 429 becomes `FloodWait`.
   */
  async react(chat: string, message: string, emoji: string | null): Promise<void> {
    const id = Number(message);
    if (!/^\d+$/u.test(message) || !Number.isSafeInteger(id))
      throw new Error(`${message} is not a message id`);
    // grammY types the standard emoji as a union: the one asked for goes as given, Telegram judges.
    const reaction = (emoji === null ? [] : [{ type: 'emoji', emoji }]) as ReactionType[];
    try {
      await this.bot.api.setMessageReaction(this.to(chat), id, reaction);
    } catch (e) {
      const ms = floodMs(e);
      throw ms === undefined ? e : new FloodWait(ms);
    }
  }

  /**
   * Removes the buttons of message `message` in `chat` by `editMessageReplyMarkup` with none
   * (bot-os.md D237), in any chat, the owner's included (the switchboard keeps no store: every
   * button carries itself); a message that has none already ("message is not modified") is no
   * failure; a 429 becomes `FloodWait`.
   */
  async clearButtons(chat: string, message: string): Promise<void> {
    const id = Number(message);
    if (!/^\d+$/u.test(message) || !Number.isSafeInteger(id))
      throw new Error(`${message} is not a message id`);
    try {
      await this.bot.api.editMessageReplyMarkup(this.to(chat), id);
    } catch (e) {
      if (String(e).includes('message is not modified')) return;
      const ms = floodMs(e);
      throw ms === undefined ? e : new FloodWait(ms);
    }
  }

  /**
   * Deletes message `message` in `chat`, a private chat (bot-os.md D254), by the Bot API's
   * `deleteMessage`, and in the owner's chat through its surface's switchboard (`ownerChat.delete`),
   * as a tap's `remove` does (D238). A message Telegram can no longer delete (gone already, "message
   * to delete not found"; past its 48 hours, "message can't be deleted") is no failure, which is
   * logged; a 429 becomes `FloodWait`.
   */
  async deleteMessage(chat: string, message: string): Promise<void> {
    const id = Number(message);
    if (!/^\d+$/u.test(message) || !Number.isSafeInteger(id))
      throw new Error(`${message} is not a message id`);
    const to = this.to(chat);
    try {
      const owner = this.o.ownerChat;
      if (owner !== undefined && String(to) === owner.chat) await owner.delete(message);
      else await this.bot.api.deleteMessage(to, id);
    } catch (e) {
      if (undeletable(e)) {
        this.o.log(`message ${message} in ${chat} not deleted: ${String(e)}`);
        return;
      }
      const ms = floodMs(e);
      throw ms === undefined ? e : new FloodWait(ms);
    }
  }

  /**
   * Whether `chat`, by any of its names, is a private chat (D237, D254): its id is a person's,
   * positive, as Telegram gives a private chat's.
   */
  isPrivate(chat: string): boolean {
    return /^[1-9]\d*$/u.test(this.names.get(chat.toLowerCase())?.[0] ?? chat);
  }

  /**
   * Edits message `message` in `chat` (bot-os.md D239): a text message's text by `editMessageText`,
   * a photo message's caption by `editMessageCaption`, its buttons as the edit gives them in
   * `reply_markup` (each carrying its command, as a reply's), Markdown as Telegram HTML and HTML as
   * written, sent again plain if Telegram cannot parse it, as `deliver` does; in the owner's chat,
   * through its surface's switchboard (`ownerChat.edit`), whose buttons are its own. A message as it
   * already is ("message is not modified") is no failure; nor one Telegram no longer has ("message to
   * edit not found"), which is logged; a 429 becomes `FloodWait`. A new picture (`edit.newPhoto`,
   * D240) replaces a photo message's picture and caption in one `editMessageMedia`, the caption
   * with its parse mode and the buttons in `reply_markup`, and resolves with the new picture's id
   * (none through the owner's chat's switchboard, which gives none).
   */
  async editMessage(chat: string, message: string, edit: ConnectorEdit): Promise<ConnectorEdited> {
    const id = Number(message);
    if (!/^\d+$/u.test(message) || !Number.isSafeInteger(id))
      throw new Error(`${message} is not a message id`);
    const to = this.to(chat);
    try {
      const owner = this.o.ownerChat;
      if (owner !== undefined && String(to) === owner.chat) {
        await owner.edit(message, edit);
        return {};
      }
      return await this.editByApi(to, id, edit);
    } catch (e) {
      if (String(e).includes('message is not modified')) return {};
      if (String(e).includes('message to edit not found')) {
        this.o.log(`edit of message ${message} in ${chat} not made: it is gone`);
        return {};
      }
      const ms = floodMs(e);
      throw ms === undefined ? e : new FloodWait(ms);
    }
  }

  /**
   * An edit through the Bot API (D239), plain again if Telegram cannot parse its formatting; with a
   * new picture (D240), its id as Telegram gives it, in its largest size.
   */
  private async editByApi(
    to: number | string,
    id: number,
    edit: ConnectorEdit
  ): Promise<ConnectorEdited> {
    const reply_markup = keyboard(edit.buttons);
    const swap = edit.newPhoto;
    const go = async (text: string, format: TextFormat | undefined): Promise<unknown> => {
      // One edit: the picture, its caption with its parse mode, and the buttons (D240).
      if (swap !== undefined)
        return this.bot.api.editMessageMedia(
          to,
          id,
          { type: 'photo', media: media(swap), ...captionOf(text, format) },
          { reply_markup }
        );
      if (edit.photo === true)
        return this.bot.api.editMessageCaption(to, id, {
          ...captionOf(text, format),
          reply_markup,
        });
      const html = telegramHtml(text, format);
      return this.bot.api.editMessageText(to, id, html ?? text, {
        ...(html === undefined ? {} : { parse_mode: 'HTML' as const }),
        reply_markup,
      });
    };
    const edited = (result: unknown): ConnectorEdited => {
      const photo =
        typeof result === 'object' && result !== null && 'photo' in result
          ? (result as Message).photo?.at(-1)?.file_id
          : undefined;
      return photo === undefined ? {} : { photo };
    };
    if (edit.format !== undefined)
      try {
        return edited(await go(edit.text, edit.format));
      } catch (e) {
        if (!(e instanceof GrammyError && /can't parse entities/iu.test(e.description))) throw e;
        this.o.log(`formatting refused, editing with plain text: ${e.description}`);
      }
    return edited(await go(plainOf(edit.text, edit.format), undefined));
  }

  /**
   * Holds a person's next message in a private chat for a node (bot-os.md D237): the chat by any
   * of its names, held by its id, which is a person's (positive) for a private chat; refused for
   * any other, and while another node's hold there stands. The hold takes the message after the
   * gate (D128) and before the switchboard and every command.
   */
  hold(h: HoldRequest): () => void {
    const id = this.names.get(h.chat.toLowerCase())?.[0] ?? h.chat;
    return this.holdIn({ ...h, chat: id }, this.isPrivate(id));
  }

  /**
   * A message heard or sent, for `photo` (D151) and `file` (D255): its photo's largest size and its
   * file kept in its store, the latest `PHOTOS_KEPT` and `FILES_KEPT`; a message without one
   * remembered in memory, as many, as having none. Paid media and a story, which may hold a file it
   * is not given, are not remembered as having none.
   */
  private keep(chat: number | string, m: Message): void {
    const key = `${chat} ${m.message_id}`;
    const largest = m.photo?.at(-1);
    if (largest === undefined) this.without(this.plain, key, PHOTOS_KEPT);
    else
      this.with(PHOTOS_DOC, this.photos, PHOTOS_KEPT, key, {
        file: largest.file_id,
        width: largest.width,
        height: largest.height,
        ...(largest.file_size === undefined ? {} : { size: largest.file_size }),
      });
    const file = fileOf(m);
    if (file !== undefined) this.with(FILES_DOC, this.files, FILES_KEPT, key, file);
    else if (m.paid_media === undefined && m.story === undefined)
      this.without(this.fileless, key, FILES_KEPT);
  }

  /** Keeps `value` in `kept`, its latest `most`, written to its store as `doc`. */
  private with<T>(doc: string, kept: Record<string, T>, most: number, key: string, value: T): void {
    delete kept[key];
    kept[key] = value;
    // The oldest first, as an object keeps its string keys in insertion order.
    const keys = Object.keys(kept);
    for (const old of keys.slice(0, Math.max(0, keys.length - most))) delete kept[old];
    this.o.store?.write(doc, kept);
  }

  /** Remembers a message as having none, among the latest `most`. */
  private without(none: Set<string>, key: string, most: number): void {
    none.add(key);
    for (const old of none) {
      if (none.size <= most) break;
      none.delete(old);
    }
  }

  /** The key `keep` keeps a message of `chat` by, a chat it monitors, by any of its names. */
  private keyOf(chat: string, message: string): string {
    const names = this.names.get(chat.toLowerCase()) ?? [chat];
    const chats = this.chats;
    if (chats !== undefined && !names.some((n) => chats.has(n.toLowerCase())))
      throw new FileRefusal('refused', `${chat} is not a chat ${this.account} monitors`);
    return `${names[0] ?? chat} ${message}`;
  }

  /**
   * The file of message `message` in `chat` (bot-os.md D255), as `photo` fetches a photo: one it
   * kept (`keep`), downloaded by its `file_id`. Null for a message it heard without one since it
   * started; any other it refuses with why (`FILE_UNKNOWN`). Telegram judges the size: its refusal
   * of a file over `BOT_DOWNLOAD_MAX_BYTES` is `too-large`.
   */
  async file(chat: string, message: string): Promise<MessageFile | null> {
    const key = this.keyOf(chat, message);
    const kept = this.files[key];
    if (kept === undefined) {
      if (this.fileless.has(key)) return null;
      throw new FileRefusal(
        'unsupported',
        `no file of message ${message} in ${chat} kept: ${FILE_UNKNOWN}`
      );
    }
    const download = this.o.download ?? ((id: string) => downloadFile(this.bot, id));
    try {
      return messageFile(await download(kept.file), kept);
    } catch (e) {
      const ms = floodMs(e);
      if (ms !== undefined)
        throw new FileRefusal('retry', `Telegram asks to wait ${ms / 1000} s`, {
          retryAfterMs: ms,
        });
      if (e instanceof GrammyError && /file is too big/iu.test(e.description))
        throw new FileRefusal(
          'too-large',
          `the file of message ${message} is more than the 20 MB the Bot API lets a bot download`,
          {
            ...(kept.size === undefined ? {} : { size: kept.size }),
            limit: BOT_DOWNLOAD_MAX_BYTES,
          }
        );
      throw new Error(
        `the file of message ${message} could not be downloaded: ${e instanceof Error ? e.message : String(e)}`
      );
    }
  }

  /**
   * The photo of message `message` in `chat` (bot-os.md D151), a chat it monitors, by any of its
   * names: the largest size of a photo it kept (`keep`) downloaded by its `file_id` (`getFile`, as
   * a file of D82), refused before the download when Telegram stated more than `PHOTO_MAX_BYTES`.
   * Null for a message it heard without one since it started; any other it refuses with why
   * (`PHOTO_UNKNOWN`): the Bot API fetches no message by its id.
   */
  async photo(chat: string, message: string): Promise<Media | null> {
    const key = this.keyOf(chat, message);
    const kept = this.photos[key];
    if (kept === undefined) {
      if (this.plain.has(key)) return null;
      throw new Error(`no photo of message ${message} in ${chat} kept: ${PHOTO_UNKNOWN}`);
    }
    const large = photoTooLarge(kept.size);
    if (large !== undefined) throw new Error(large);
    const download = this.o.download ?? ((id: string) => downloadFile(this.bot, id));
    let data: Uint8Array;
    try {
      data = await download(kept.file);
    } catch (e) {
      const ms = floodMs(e);
      throw new Error(
        ms === undefined
          ? `the photo of message ${message} could not be downloaded: ${e instanceof Error ? e.message : String(e)}`
          : `Telegram asks to wait ${ms / 1000} s`
      );
    }
    return { data, mime: sniffMime(data) ?? 'image/jpeg', width: kept.width, height: kept.height };
  }
}
