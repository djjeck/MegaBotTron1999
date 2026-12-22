/**
 * The chat surface of the plugins' commands (docs/bot-os-api.md §2, P11) on a Telegram bot: the
 * commands the graph's commands edges from this bot serve (`core.served(node)`, bot-os.md D109),
 * each registered in the menus of the chats its edge names and answered there alone: in the
 * author's private chat, the switchboard's one topic, and in the other chats it names (every
 * private chat, with `privateChats`), groups included, which the switchboard passes on to a grammY
 * handler after it. A command no edge serves in a chat is neither listed nor answered there; the core's own,
 * the owner's controls, are answered in the author's chat. Each command has one handler, which
 * answers in reply to the command whatever the chat, with the text typed after it, the chat's
 * id and who asked (`Request.asker`, bot-os.md D234; none for a channel's post, which names no
 * one). The switchboard delivers a command as `/ping` or `/ping@ExampleBot`, never one addressed
 * to another bot, and grammY's command filter does the same in the other chats.
 *
 * A surface is one bot's, its node's: the core serves it each name, a command's or an alias, once
 * (bot-os.md D253: the graph's check refuses two commands edges from one connector that serve one
 * name), so its handlers, aliases, throttles, menus and late answers key a command by its name
 * alone. Another plugin's command of that name, served by another bot, is that bot's surface's.
 *
 * A command may have aliases (its manifest's `aliases`), answered as the command is, with its throttles, in the
 * same chats. They are not in any menu, since the switchboard's commands are its menus and Telegram
 * refuses a whole menu over a name longer than 32 characters; so the switchboard passes them on too,
 * and the handler after it answers them in every chat. A command left out of a chat's menu is
 * passed on and answered the same way: a command with no
 * `menu` for the players, is in the author's menu only, and answered in a group all the same; one
 * listed in private chats alone (`menuIn: 'private'`, D242) is in no group's menu, and answered
 * there all the same.
 *
 * Telegram refuses a whole menu over one entry that breaks its limits (bot-os.md D244: a name of
 * 1 to 32 lower-case Latin letters, digits and `_`, a description of 1 to 256 characters, 100
 * commands a menu), and the core refuses a manifest whose listed command breaks them; so an entry
 * that still does (in the owner's menu, a command's `help`; in the players', its `menu`) is left
 * out of that menu, and so are those past the 100th, each logged with its node and why
 * (`Surface.leftOut`), and the rest is set.
 *
 * An alias that is not all Latin letters, digits and `_` (`/benvenutə`, D162) Telegram does not mark
 * as a command: the message comes as plain text, which grammY's command filter passes by. A handler
 * after the others reads it: a text that starts with `/alias` or `/alias@ThisBot`, then a space or
 * nothing, is that alias, answered as a marked one is, in the same chats, with the same checks and
 * throttles, the text after it its arguments. A longer word (`/benvenutəo`) is not. In a group, the
 * bot hears such a text only with Telegram's privacy mode off, or as an admin.
 *
 * A command may be answered only to some (`allow`): to the senders its check lets through, by their
 * Telegram id or username, in every chat; anyone else is ignored without a word, and not counted by
 * the throttles. The author is the instance's owner (`Asker.owner`).
 *
 * Throttles keep a chat from filling with answers, each command its own, at the intervals its
 * commands edge sets (`userIntervalS`, `chatIntervalS`, D252), by default D160's: in a group, one
 * answer per user every 2 s and one a second, each group its own; in another user's private chat,
 * one per user every 2 s; an interval of 0, no such throttle; the author's chat has none. The rest
 * are ignored without a word. The throttles keep the senders' ids in memory only, never on disk or
 * in a log line.
 *
 * A handler may ask for its answer to be deleted from a group after a while
 * (`deleteInGroupAfterMs`); a private chat, the author's included, keeps it. The timer is in memory
 * only, so an answer pending deletion when the bot stops stays.
 *
 * An answer, a text or a photo, may carry buttons, each the command to run again (`/report 8`, any
 * of its names): a tap runs it, with the same check (`allow`) on whoever tapped but no throttle, its
 * handler told who tapped (`Request.asker`), and redraws the message tapped in place by what it is
 * (bot-os.md D236): a text message's text and buttons; a photo message's picture, caption and
 * buttons at once, or its caption and buttons alone, its picture kept, for a text; a photo
 * answering a tap on a text message is refused, unless `keep` sends it anew. Its deletion from a
 * group is counted again from the tap. The buttons of an answer sent through the switchboard are
 * its own (`button` events, which the remote leaves alone: they start with `/`); those sent
 * through the Bot API carry the command as their callback data, which the switchboard passes on,
 * and so do a node's reply's (bot-os.md D237). Each answer resolves with its message's id (the
 * message tapped, for a redraw), a photo's with its picture's too.
 *
 * An answer to a tap with `remove` deletes the message tapped instead (bot-os.md D238): through the
 * Bot API's `deleteMessage`, or the switchboard's `delete` in the author's chat, its deletion from
 * a group pending no more, nothing sent and no id; a message Telegram can no longer delete (gone
 * already, too old) is reported and no failure. With no message tapped (a typed command, a late
 * answer), or with `keep`, it is refused before anything is done.
 */
import {
  type Answer,
  type AnswerOptions,
  AnswerRefused,
  type Asker,
  type Buttons,
  captionRefusal,
  type ChatCommand,
  type CommandPhoto,
  inScope,
  MENU_MAX,
  menuEntryRefusal,
  photoFilename,
  type Request,
  type SentPhoto,
  tapOf,
  type TextFormat,
} from '@megabottron1999/core';
import { type Api, type Bot, InputFile } from 'grammy';
import { type MaybeInaccessibleMessage } from 'grammy/types';
import {
  type Command,
  htmlToPlain,
  markdownToTelegramHtml,
  type Switchboard,
} from 'grammy-switchboard';
import { AUTHOR_TOPIC, type ChatMenu } from './telegram-switchboard.ts';

/** The throttles' defaults (D160), for a command whose edge sets no interval (D252). */
export const PER_USER_MS = 2_000;
export const PER_CHAT_MS = 1_000;

/** A command's throttles (D252): the least ms between two answers to one person, in one group. */
export interface Intervals {
  perUserMs: number;
  perChatMs: number;
}

/**
 * Schedules `remove` of the answer `key` (its chat and message) as `options` ask, in place of any
 * deletion of it scheduled before.
 */
type Expire = (
  options: AnswerOptions | undefined,
  key: string,
  remove: () => Promise<unknown>
) => void;

/** The handler of each public command, by command. */
export type Handlers = Readonly<
  Record<string, (answer: Answer, request: Request) => Promise<unknown>>
>;

/** A chat a command is asked in, as Telegram gives it. */
export interface ChatRef {
  id: number;
  type: string;
  username?: string;
}

/** Whether a command is served in a chat (bot-os.md D109), by command. */
export type Served = Readonly<Record<string, (chat: ChatRef) => boolean>>;

/** The surface of the commands served (`core.served(node)`), as the switchboard takes it. */
export interface Surface {
  handlers: Handlers;
  /** Where each is answered: the chats its edge names; the core's, the author's chat alone. */
  served: Served;
  allow: Readonly<Record<string, (asker: Asker) => boolean>>;
  /** Each command's throttles, as its edge sets them (D252); one it leaves out, the defaults. */
  intervals: Readonly<Record<string, Intervals>>;
  /** Each alias, with the command it stands for. */
  aliases: Readonly<Record<string, string>>;
  /** The aliases Telegram does not mark as commands, in lower case (D162). */
  unmarked: ReadonlySet<string>;
  /** The owner's commands: answered in the author's chat only. */
  owner: ReadonlySet<string>;
  /** Every private chat's menu but the author's: those served in every private chat. */
  privateMenu: readonly Command[];
  /** The author's menu: every command served there but the hidden ones, in the owner's words. */
  authorMenu: readonly Command[];
  /** The menus of the other chats an edge names, by the chat as it names it. */
  chatMenus: ReadonlyMap<string, readonly Command[]>;
  /**
   * The log's lines for the commands left out of a menu (D244): each whose entry breaks a menu
   * entry's limits, by menu, with its node and why, and those past the most a menu lists.
   */
  leftOut: readonly string[];
}

/** What a typed command is answered from: its message's chat, sender, id, and the bot's API. */
interface Typed {
  chat: { id: number; type: string };
  from?: { id: number; username?: string } | undefined;
  api: Api;
  msg: { message_id: number };
}

/** Whether Telegram marks `/name` as a command: Latin letters, digits and `_` alone (D162). */
export const isMarked = (name: string): boolean => /^[A-Za-z0-9_]+$/u.test(name);

/**
 * The alias a message that Telegram did not mark as a command types (D162), one of `names` (those
 * it does not mark, in lower case), and the text after it: `/name` or `/name@ThisBot` (`me`, any
 * bot when unknown), then a space or nothing; none for anything else, or a message marked.
 */
export function unmarkedOf(
  m: { text?: string | undefined; entities?: readonly { type: string; offset: number }[] },
  names: ReadonlySet<string>,
  me: string | undefined
): { name: string; args: string } | undefined {
  if (m.text === undefined || names.size === 0) return undefined;
  if (m.entities?.some((e) => e.type === 'bot_command' && e.offset === 0) === true)
    return undefined;
  const typed = /^\/([^\s@]+)(?:@(\S+))?(?:\s+([\s\S]*))?$/u.exec(m.text);
  const name = typed?.[1]?.toLowerCase();
  if (name === undefined || !names.has(name)) return undefined;
  const to = typed?.[2];
  if (to !== undefined && me !== undefined && to.toLowerCase() !== me.toLowerCase())
    return undefined;
  return { name, args: typed?.[3] ?? '' };
}

/** A chat's names, as an edge may name it (D96): its id, and its `@username` if it has one. */
const namesOf = (chat: ChatRef): string[] => [
  String(chat.id),
  ...(chat.username === undefined ? [] : [`@${chat.username}`]),
];

/**
 * The switchboard's view of the commands served, in their order, with the author's private chat
 * (`author`) where it is known: each command answered where its edge says (`where`), the core's own
 * (none) in the author's chat alone.
 */
export function surfaceOf(
  commands: readonly ChatCommand[],
  chats: { author?: number } = {}
): Surface {
  const handlers: Record<string, Handlers[string]> = {};
  const allow: Record<string, (asker: Asker) => boolean> = {};
  const aliases: Record<string, string> = {};
  const served: Record<string, (chat: ChatRef) => boolean> = {};
  const intervals: Record<string, Intervals> = {};
  for (const c of commands) {
    handlers[c.name] = (answer, request) => c.run(answer, request);
    if (c.allow !== undefined) allow[c.name] = c.allow;
    if (c.userIntervalS !== undefined || c.chatIntervalS !== undefined)
      intervals[c.name] = {
        perUserMs: c.userIntervalS === undefined ? PER_USER_MS : c.userIntervalS * 1000,
        perChatMs: c.chatIntervalS === undefined ? PER_CHAT_MS : c.chatIntervalS * 1000,
      };
    for (const alias of c.aliases) aliases[alias] = c.name;
    const where = c.where;
    served[c.name] =
      where === undefined
        ? (chat) => chat.id === chats.author
        : (chat) => inScope(where, { names: namesOf(chat), private: chat.type === 'private' });
  }
  const at = (chat: ChatRef) => (c: ChatCommand) => served[c.name]?.(chat) === true;
  const players = (c: ChatCommand): boolean => c.menu !== undefined && !c.owner && !c.hidden;
  const leftOut: string[] = [];
  // A menu's entries (D244): one that breaks a menu entry's limits, which would cost the whole
  // menu, left out with why, and those past the most a menu lists; the owner's in the owner's words.
  const menu = (scope: string, list: readonly ChatCommand[], owner = false): Command[] => {
    const out: Command[] = [];
    for (const c of list) {
      const description = owner ? c.help : (c.menu ?? c.help);
      const why = menuEntryRefusal(c.name, description);
      if (why === undefined) out.push({ command: c.name, description });
      else
        leftOut.push(
          `telegram: command menu of ${scope}: /${c.name} of ${c.plugin} left out, ${why} (D244)`
        );
    }
    if (out.length > MENU_MAX)
      leftOut.push(
        `telegram: command menu of ${scope}: ${out
          .slice(MENU_MAX)
          .map((c) => `/${c.command}`)
          .join(', ')} left out, past the ${MENU_MAX} commands a menu lists (D244)`
      );
    return out.slice(0, MENU_MAX);
  };
  const author = chats.author === undefined ? undefined : { id: chats.author, type: 'private' };
  const known = new Set([String(chats.author)]);
  // A command listed in private chats alone (`menuIn`, D242) is in no group's menu: an edge names
  // a person's chat by its positive id, a group by its negative id or its `@username`.
  const listedIn = (c: ChatCommand, chat: string): boolean =>
    c.menuIn !== 'private' || /^\d+$/u.test(chat);
  const listed = new Map<string, ChatCommand[]>();
  for (const c of commands)
    for (const chat of c.where?.chats ?? [])
      if (
        !known.has(chat) &&
        players(c) &&
        listedIn(c, chat) &&
        listed.get(chat)?.some((x) => x.name === c.name) !== true
      )
        listed.set(chat, [...(listed.get(chat) ?? []), c]);
  const chatMenus = new Map([...listed].map(([chat, list]) => [chat, menu(chat, list)]));
  return {
    handlers,
    served,
    allow,
    intervals,
    aliases,
    unmarked: new Set(
      Object.keys(aliases)
        .filter((a) => !isMarked(a))
        .map((a) => a.toLowerCase())
    ),
    owner: new Set(commands.filter((c) => c.owner).map((c) => c.name)),
    privateMenu: menu(
      'private chats',
      commands.filter((c) => players(c) && c.where?.privateChats === true)
    ),
    authorMenu:
      author === undefined
        ? []
        : menu(
            AUTHOR_TOPIC,
            commands.filter((c) => !c.hidden && at(author)(c)),
            true
          ),
    chatMenus,
    leftOut,
  };
}

/** A photo as the Bot API takes it: by its file id, or uploaded. */
export const media = (photo: CommandPhoto): string | InputFile =>
  typeof photo === 'string' ? photo : new InputFile(photo.data, photoFilename(photo));

/**
 * A text as Telegram HTML (bot-os.md D164): Markdown converted, HTML as the plugin wrote it;
 * undefined for a plain one.
 */
export const telegramHtml = (text: string, format: TextFormat | undefined): string | undefined =>
  format === 'markdown' ? markdownToTelegramHtml(text) : format === 'html' ? text : undefined;

/**
 * A text as it goes when Telegram refused its formatting: HTML as the text it shows
 * (`htmlToPlain`), Markdown and plain as written.
 */
export const plainOf = (text: string, format: TextFormat | undefined): string =>
  format === 'html' ? htmlToPlain(text) : text;

/**
 * A photo's caption as the Bot API takes it (bot-os.md D150): Markdown as Telegram HTML, as a
 * text's, and HTML as written (D164); plain as written; none, nothing.
 */
export const captionOf = (
  caption: string | undefined,
  format: TextFormat | undefined
): { caption?: string; parse_mode?: 'HTML' } => {
  if (caption === undefined) return {};
  const html = telegramHtml(caption, format);
  return html === undefined ? { caption } : { caption: html, parse_mode: 'HTML' };
};

export interface PublicCommandsOptions {
  handlers: Handlers;
  /** Other names of the commands, each with the command it stands for. */
  aliases?: Readonly<Record<string, string>>;
  /** The commands answered only to some, each with who may ask it; the rest, to anyone. */
  allow?: Readonly<Record<string, (asker: Asker) => boolean>>;
  /** The owner's commands: answered in the author's chat only, never in reply. */
  owner?: ReadonlySet<string>;
  /**
   * Where each command is answered (bot-os.md D109): a command it does not name, in every group,
   * the author's chat and every private chat, as before the edges.
   */
  served?: Served;
  /**
   * Each command's throttles, as its edge sets them (D252); a command it does not name, D160's
   * (`PER_USER_MS`, `PER_CHAT_MS`).
   */
  intervals?: Readonly<Record<string, Intervals>>;
  /** The author's private chat: no throttle there. */
  authorId: number;
  now: () => number;
  /** Runs `fn` in `ms`: an unreferenced `setTimeout` by default, which never keeps the bot up. */
  schedule?: (ms: number, fn: () => void) => void;
  /** Where a failed answer, or a failed deletion, is reported. */
  warn?: (line: string) => void;
  /** The Bot API a late answer outside the switchboard's topic goes through (D208); none, no such answer. */
  api?: Pick<Api, 'sendMessage' | 'sendPhoto' | 'deleteMessage'>;
  /**
   * A chat's names as the connector has seen them (its id, its `@username`), for a late answer's
   * check of where its command is served (D208); its id alone when not given.
   */
  names?: (chat: string) => readonly string[];
}

/** In memory only: when each sender, and the chat, were last answered. */
export class Throttle {
  private readonly users = new Map<string, number>();
  private chat = Number.NEGATIVE_INFINITY;
  private readonly perUserMs: number;
  private readonly perChatMs: number;

  constructor(perUserMs = PER_USER_MS, perChatMs = PER_CHAT_MS) {
    this.perUserMs = perUserMs;
    this.perChatMs = perChatMs;
  }

  /** Whether to answer now, counting the answer if so. */
  allow(user: string | undefined, now: number): boolean {
    if (now - this.chat < this.perChatMs) return false;
    const last = user === undefined ? undefined : this.users.get(user);
    if (last !== undefined && now - last < this.perUserMs) return false;
    this.chat = now;
    if (user !== undefined) {
      // Forget whoever can ask again, so the map stays small.
      for (const [u, t] of this.users) if (now - t >= this.perUserMs) this.users.delete(u);
      this.users.set(user, now);
    }
    return true;
  }
}

/**
 * Answers the public commands. Call it after `bot.use(switchboard)`: the handler of the other
 * private chats sees only what the switchboard passed on.
 */
export function installPublicCommands(
  switchboard: Pick<Switchboard, 'on' | 'send' | 'edit' | 'delete'>,
  bot: Pick<Bot, 'command' | 'on'>,
  o: PublicCommandsOptions
): Later {
  const warn = o.warn ?? ((line: string) => console.log(line));
  const schedule = o.schedule ?? ((ms: number, fn: () => void) => void setTimeout(fn, ms).unref());
  // The latest deletion scheduled of each answer, so that a tap counts it again.
  const pending = new Map<string, object>();
  const expire =
    (command: string, inAGroup: boolean): Expire =>
    (options, key, remove) => {
      if (!inAGroup || options?.deleteInGroupAfterMs === undefined) return;
      const token = {};
      pending.set(key, token);
      schedule(options.deleteInGroupAfterMs, () => {
        if (pending.get(key) !== token) return;
        pending.delete(key);
        remove().catch((err: unknown) => warn(`${command}: delete failed: ${String(err)}`));
      });
    };
  /**
   * How a tap's answer deletes the message tapped (D238), the answer `key` (its chat and message),
   * by `remove`: its deletion from a group, if pending, dropped once it is gone.
   */
  const deletion = (
    command: string,
    key: string,
    remove: () => Promise<unknown>
  ): Pick<Redraws, 'delete' | 'undeleted'> => ({
    delete: async () => {
      await remove();
      pending.delete(key);
    },
    undeleted: (why) => {
      pending.delete(key);
      warn(`${command}: the message tapped was not deleted: ${why}`);
    },
  });
  const allowed = (command: string, asker: Asker | undefined): boolean => {
    const check = o.allow?.[command];
    return check === undefined || (asker !== undefined && check(asker));
  };
  const servedIn = (command: string, chat: ChatRef): boolean => {
    const check = o.served?.[command];
    return check === undefined
      ? isGroup(chat) || chat.id === o.authorId || chat.type === 'private'
      : check(chat);
  };
  /** The chat of the switchboard's topic: the author's. */
  const authorChat: ChatRef = { id: o.authorId, type: 'private' };
  /** Runs `command`'s handler, told who asked (`asker`, D234; none for a channel's post). */
  const run = (
    command: string,
    answer: Answer,
    args: string,
    chat: number,
    asker: Asker | undefined,
    message?: number
  ): void => {
    o.handlers[command]?.(answer, {
      args: args.trim(),
      ...(asker === undefined ? {} : { asker }),
      chat: String(chat),
      ...(message === undefined ? {} : { message: String(message) }),
    }).catch((err: unknown) => warn(`${command}: answer failed: ${String(err)}`));
  };
  // Each command's intervals, its edge's (D252) or D160's.
  const intervalsOf = (command: string): Intervals =>
    o.intervals?.[command] ?? { perUserMs: PER_USER_MS, perChatMs: PER_CHAT_MS };
  // Each group's throttles its own, by group and command, made as they are first needed.
  const inGroups = new Map<string, Throttle>();
  const inGroup = (chat: number, command: string): Throttle => {
    const key = `${chat} ${command}`;
    const { perUserMs, perChatMs } = intervalsOf(command);
    const t = inGroups.get(key) ?? new Throttle(perUserMs, perChatMs);
    inGroups.set(key, t);
    return t;
  };
  const inPrivate = new Map<string, Throttle>();
  for (const command of Object.keys(o.handlers))
    inPrivate.set(command, new Throttle(intervalsOf(command).perUserMs, 0));
  // Every name of every command: its own, and its aliases.
  const names: Record<string, string> = {};
  for (const command of Object.keys(o.handlers)) names[command] = command;
  for (const [alias, command] of Object.entries(o.aliases ?? {}))
    if (Object.hasOwn(o.handlers, command)) names[alias] = command;
  const isOwner = (command: string): boolean => o.owner?.has(command) === true;
  /**
   * A button's command and what follows it, if it names one of ours: typed (`/report 8`), or in
   * short (`opt:fast:on`, `kill`), as the owner's are (`tapOf`).
   */
  const tapped = (action: string): { command: string; args: string } | undefined => {
    const t = tapOf(action);
    const command = t === undefined ? undefined : names[t.name];
    return command === undefined ? undefined : { command, args: t?.args ?? '' };
  };

  /** Answers in the switchboard's topic (the author's chat), in reply to `replyTo` if given. */
  const inTopic = (topic: string, replyTo: number | undefined, command: string): Answer => {
    // The author's chat keeps its answers.
    const remove = expire(command, false);
    return {
      text: async (text, format, options) => {
        untapped(options);
        const sent = await switchboard.send({
          topic,
          text,
          ...(replyTo === undefined ? {} : { replyTo }),
          ...(format && { format }),
          ...(options?.buttons && { buttons: options.buttons }),
        });
        for (const messageId of sent.messageIds)
          remove(options, `${topic}:${messageId}`, () => switchboard.delete({ topic, messageId }));
        return idOf(sent.messageIds[0]);
      },
      photo: async (photo, caption, format, options) => {
        untapped(options);
        const sent = await switchboard.send({
          topic,
          photo: media(photo),
          ...(caption === undefined ? {} : { text: caption }),
          ...(caption !== undefined && format && { format }),
          ...(replyTo === undefined ? {} : { replyTo }),
          ...(options?.buttons && { buttons: options.buttons }),
        });
        for (const messageId of sent.messageIds)
          remove(options, `${topic}:${messageId}`, () => switchboard.delete({ topic, messageId }));
        return sentPhoto(idOf(sent.messageIds[0]), sent.fileIds[0]);
      },
    };
  };

  // The commands in the menu of the switchboard's topic, the author's chat.
  switchboard.on('command', (e, ctx) => {
    if (!Object.hasOwn(o.handlers, e.command)) return;
    if (e.topic !== AUTHOR_TOPIC) return;
    // Served there by an edge (D109), or not answered.
    const chat = authorChat;
    if (!servedIn(e.command, chat)) return;
    const asker = askerOf(ctx.from, o.authorId);
    if (!allowed(e.command, asker)) {
      if (isOwner(e.command))
        warn(`owner: ${e.from?.name ?? 'someone unknown'} may not ${e.command}`);
      return;
    }
    // The owner's are answered as notices are, not in reply.
    run(
      e.command,
      inTopic(e.topic, isOwner(e.command) ? undefined : e.messageId, e.command),
      e.args,
      chat.id,
      asker,
      e.messageId
    );
  });

  // A tap on the buttons of an answer sent through the switchboard: redrawn in place.
  switchboard.on('button', (e, ctx) => {
    const t = tapped(e.action);
    const { topic, messageId } = e;
    if (t === undefined || messageId === undefined) return;
    if (topic !== AUTHOR_TOPIC) return;
    const chat = authorChat;
    if (!servedIn(t.command, chat)) return;
    const asker = askerOf(ctx.from, o.authorId);
    if (!allowed(t.command, asker)) {
      if (isOwner(t.command))
        warn(`owner: ${e.from?.name ?? 'someone unknown'} may not ${e.action}`);
      return;
    }
    const remove = expire(t.command, false);
    // The picture of the message tapped, if it is a photo message: the button event does not say,
    // the update does.
    const picture = pictureOf(ctx.callbackQuery?.message);
    run(
      t.command,
      redraw(picture, String(messageId), {
        text: (text, format, buttons) =>
          switchboard.edit({ topic, messageId, text, ...(format && { format }), buttons }),
        // The switchboard edits a photo message's caption only with a picture: the one it has.
        caption: (kept, text, format, buttons) =>
          switchboard.edit({
            topic,
            messageId,
            photo: kept,
            text,
            ...(format && { format }),
            buttons,
          }),
        // The switchboard gives no id for an edited picture.
        media: async (photo, caption, format, buttons) =>
          void (await switchboard.edit({
            topic,
            messageId,
            photo: media(photo),
            ...(caption === undefined ? {} : { text: caption }),
            ...(caption !== undefined && format && { format }),
            buttons,
          })),
        expire: (options) =>
          remove(options, `${topic}:${messageId}`, () => switchboard.delete({ topic, messageId })),
        ...deletion(t.command, `${topic}:${messageId}`, () =>
          switchboard.delete({ topic, messageId })
        ),
        // A new message, the one tapped left as it is (a kill under a notice).
        fresh: inTopic(topic, undefined, t.command),
      }),
      t.args,
      chat.id,
      asker
    );
  });

  // The rest, which the switchboard passes on: every command in the other chats, and in its own
  // chats the aliases and the commands left out of their menu; each where it is served (D109).
  /** A command typed in a message (`ctx`), with the text after it: answered where it may be. */
  const typed = (command: string, ctx: Typed, args: string): void => {
    const chat = ctx.chat.id;
    const asker = askerOf(ctx.from, o.authorId);
    const group = isGroup(ctx.chat);
    if (!servedIn(command, ctx.chat as ChatRef)) return;
    if (isOwner(command) && chat !== o.authorId) return;
    if (!allowed(command, asker)) return;
    if (group) {
      if (!inGroup(chat, command).allow(asker?.id, o.now())) return;
    } else if (chat !== o.authorId) {
      if (inPrivate.get(command)?.allow(asker?.id, o.now()) !== true) return;
    }
    run(
      command,
      // The owner's, typed out of the menu (a card's button by hand), as the menu's are answered:
      // through the switchboard, whose buttons come back to it.
      isOwner(command)
        ? inTopic(AUTHOR_TOPIC, undefined, command)
        : inChat(ctx.api, chat, ctx.msg.message_id, expire(command, group)),
      args,
      chat,
      asker,
      ctx.msg.message_id
    );
  };
  for (const [name, command] of Object.entries(names))
    if (isMarked(name)) bot.command(name, (ctx) => typed(command, ctx, ctx.match));

  // The aliases Telegram does not mark as commands (D162), by their name in lower case: plain
  // texts, read after the others.
  const unmarked = new Map(
    Object.entries(names)
      .filter(([n]) => !isMarked(n))
      .map(([n, command]) => [n.toLowerCase(), command])
  );
  if (unmarked.size > 0)
    bot.on('message:text', async (ctx, next) => {
      const u = unmarkedOf(ctx.msg, new Set(unmarked.keys()), ctx.me.username);
      const command = u === undefined ? undefined : unmarked.get(u.name);
      if (u === undefined || command === undefined) return next();
      typed(command, ctx, u.args);
    });

  // A tap on the buttons of an answer sent through the Bot API, which the switchboard passed on.
  bot.on('callback_query:data', async (ctx, next) => {
    const data = ctx.callbackQuery.data;
    // Only a typed command travels as the Bot API's data; the owner's buttons are the switchboard's.
    const t = data.startsWith('/') ? tapped(data) : undefined;
    const message = ctx.callbackQuery.message;
    if (t === undefined || message === undefined || isOwner(t.command)) return next();
    await ctx.answerCallbackQuery().catch(() => undefined);
    const asker = askerOf(ctx.from, o.authorId);
    if (!servedIn(t.command, message.chat as ChatRef) || !allowed(t.command, asker)) return;
    const chat = message.chat.id;
    const id = message.message_id;
    const remove = expire(t.command, isGroup(message.chat));
    run(
      t.command,
      redraw(pictureOf(message), String(id), {
        text: (text, format, buttons) => {
          const html = telegramHtml(text, format);
          return ctx.api.editMessageText(chat, id, html ?? text, {
            ...(html !== undefined && { parse_mode: 'HTML' as const }),
            reply_markup: keyboard(buttons),
          });
        },
        caption: (_kept, text, format, buttons) =>
          ctx.api.editMessageCaption(chat, id, {
            ...captionOf(text, format),
            reply_markup: keyboard(buttons),
          }),
        // One edit: the picture, its caption with its parse mode, and the buttons.
        media: async (photo, caption, format, buttons) => {
          const edited = await ctx.api.editMessageMedia(
            chat,
            id,
            { type: 'photo', media: media(photo), ...captionOf(caption, format) },
            { reply_markup: keyboard(buttons) }
          );
          return edited === true ? undefined : edited.photo?.at(-1)?.file_id;
        },
        expire: (options) =>
          remove(options, `${chat}:${id}`, () => ctx.api.deleteMessage(chat, id)),
        ...deletion(t.command, `${chat}:${id}`, () => ctx.api.deleteMessage(chat, id)),
        // A new message in the chat, the one tapped left as it is.
        fresh: inChat(ctx.api, chat, undefined, remove),
      }),
      t.args,
      chat,
      asker
    );
  });

  // A late answer (D208): as the command would be answered in that chat now, in reply to the
  // message that asked it; none where it is not answered.
  return (command, to) => {
    const api = o.api;
    if (api === undefined || !Object.hasOwn(o.handlers, command)) return undefined;
    // The surface names its chats by id (`Request.chat`); an address naming one otherwise, none.
    if (!/^-?\d+$/u.test(to.chat)) return undefined;
    const id = Number(to.chat);
    const message = to.message === undefined ? undefined : Number(to.message);
    const replyTo = message !== undefined && Number.isSafeInteger(message) ? message : undefined;
    if (id === o.authorId) {
      if (!servedIn(command, authorChat)) return undefined;
      // The owner's, as notices are, not in reply; the rest in reply, in the switchboard's topic.
      return inTopic(AUTHOR_TOPIC, isOwner(command) ? undefined : replyTo, command);
    }
    if (isOwner(command)) return undefined;
    // A chat by its id: a person's private chat by a positive one, a group's by a negative one;
    // its `@username`, where the connector has seen it.
    const username = o
      .names?.(to.chat)
      .find((n) => n.startsWith('@'))
      ?.slice(1);
    const chat: ChatRef = {
      id,
      type: id > 0 ? 'private' : 'supergroup',
      ...(username === undefined ? {} : { username }),
    };
    if (!servedIn(command, chat)) return undefined;
    return inChat(api, id, replyTo, expire(command, isGroup(chat)), true);
  };
}

/**
 * A late answer (D208): to `command` in `to.chat`, in reply to `to.message` where given, as it is
 * answered there now; undefined where it is not.
 */
export type Later = (command: string, to: { chat: string; message?: string }) => Answer | undefined;

/** Whether a chat is a group's (a basic group or a supergroup). */
export const isGroup = (chat: { type: string }): boolean =>
  chat.type === 'group' || chat.type === 'supergroup';

/** How a surface redraws the message tapped (bot-os.md D236), its buttons replaced by `buttons`. */
interface Redraws {
  /** A text message's text. */
  text(text: string, format: TextFormat | undefined, buttons: Buttons): Promise<unknown>;
  /** A photo message's caption, its picture (`kept`, its id) left as it is. */
  caption(
    kept: string,
    text: string,
    format: TextFormat | undefined,
    buttons: Buttons
  ): Promise<unknown>;
  /** A photo message's picture and caption at once; the new picture's id, where it is given. */
  media(
    photo: CommandPhoto,
    caption: string | undefined,
    format: TextFormat | undefined,
    buttons: Buttons
  ): Promise<string | undefined>;
  /** Counts the message's deletion from a group again, as `options` ask. */
  expire(options: AnswerOptions | undefined): void;
  /** Deletes the message, for `remove` (D238), its deletion from a group pending no more. */
  delete(): Promise<void>;
  /** Reports a message Telegram could no longer delete (`why`), its deletion pending no more. */
  undeleted(why: string): void;
  /** Answers in a new message, for `keep`. */
  fresh: Answer;
}

/** Why a photo does not answer a tap on a text message (D236). */
const NO_PHOTO_REDRAW =
  'a text message cannot be redrawn as a photo: keep: true sends the photo as a new message';

/** Why `remove` does not go with `keep` (D238). */
const REMOVE_AND_KEEP =
  'remove: true deletes the message tapped and keep: true leaves it as it is: not both';

/** Why `remove` does not go without a tap (D238). */
const NO_TAP = 'remove: true deletes the message tapped: this answer is to no tap';

/**
 * Telegram's refusals to delete a message it no longer can (D238, D254): gone already ("message to
 * delete not found"), or too old, past its 48 hours ("message can't be deleted", for everyone too).
 */
const UNDELETABLE = ['message to delete not found', "message can't be deleted"];

/** Whether `err` is Telegram's refusal to delete a message it no longer can (`UNDELETABLE`). */
export function undeletable(err: unknown): boolean {
  return UNDELETABLE.some((s) => String(err).includes(s));
}

/** Refuses `remove` on an answer to no tap (D238): a typed command's, a late one's. */
function untapped(options: AnswerOptions | undefined): void {
  if (options?.remove === true) throw new AnswerRefused(NO_TAP);
}

/**
 * Deletes the message tapped, for `remove` (D238): refused with `keep`; a message Telegram can no
 * longer delete is reported, and no failure.
 */
async function deleteTapped(r: Redraws, options: AnswerOptions): Promise<void> {
  if (options.keep === true) throw new AnswerRefused(REMOVE_AND_KEEP);
  try {
    await r.delete();
  } catch (err) {
    if (!undeletable(err)) throw err;
    r.undeleted(String(err));
  }
}

/**
 * An answer to a tap (bot-os.md D236), by what the message tapped is: a photo message, by its
 * picture's id (`picture`), or a text message. A text redraws a text message's text, or a photo
 * message's caption, its picture kept (one over `CAPTION_MAX` refused); a photo redraws a photo
 * message's picture and caption at once, and is refused on a text message. With `keep`, either goes
 * as a new message, the one tapped left as it is; with `remove`, the one tapped is deleted, and
 * nothing sent (D238). Each redraw counts the deletion from a group again.
 */
function redraw(picture: string | undefined, message: string, r: Redraws): Answer {
  return {
    text: async (text, format, options) => {
      if (options?.remove === true) return void (await deleteTapped(r, options));
      if (options?.keep === true) return r.fresh.text(text, format, options);
      const buttons = options?.buttons ?? [];
      if (picture === undefined) await unlessUnchanged(r.text(text, format, buttons));
      else {
        const long = captionRefusal(text, format);
        if (long !== undefined) throw new AnswerRefused(long);
        await unlessUnchanged(r.caption(picture, text, format, buttons));
      }
      r.expire(options);
      return message;
    },
    photo: async (photo, caption, format, options) => {
      if (options?.remove === true) {
        await deleteTapped(r, options);
        return {};
      }
      if (options?.keep === true) return r.fresh.photo(photo, caption, format, options);
      if (picture === undefined) throw new AnswerRefused(NO_PHOTO_REDRAW);
      const id = await unlessUnchanged(r.media(photo, caption, format, options?.buttons ?? []));
      r.expire(options);
      return sentPhoto(message, id);
    },
  };
}

/** A message's id as the core gives it (D237): its number in decimal; none without one. */
const idOf = (id: number | undefined): string | undefined =>
  id === undefined ? undefined : String(id);

/** What a photo answer sent (D237): its message's id and its picture's, where known. */
const sentPhoto = (message: string | undefined, photo: string | undefined): SentPhoto => ({
  ...(message === undefined ? {} : { message }),
  ...(photo === undefined ? {} : { photo }),
});

/**
 * The id of the picture of a message tapped, in its largest size; none for a text message, or one
 * Telegram no longer shows the bot.
 */
function pictureOf(message: MaybeInaccessibleMessage | undefined): string | undefined {
  return message !== undefined && 'photo' in message ? message.photo?.at(-1)?.file_id : undefined;
}

/**
 * An edit, where Telegram's refusal to redraw a message as it already is is no failure (its result
 * then none).
 */
async function unlessUnchanged<T>(edit: Promise<T>): Promise<T | undefined> {
  try {
    return await edit;
  } catch (err) {
    if (!String(err).includes('message is not modified')) throw err;
    return undefined;
  }
}

/** Buttons as the Bot API takes them, each carrying its command as its callback data. */
export function keyboard(buttons: AnswerOptions['buttons']): {
  inline_keyboard: { text: string; callback_data: string }[][];
} {
  return {
    inline_keyboard: (buttons ?? []).map((row) =>
      row.map((b) => ({ text: b.label, callback_data: b.action }))
    ),
  };
}

/**
 * Who sent an update, as `allow` reads it and `Request.asker` carries it (D234), the author as the
 * owner; nobody for a channel's post, which names no person (no `from`, only `sender_chat`).
 */
function askerOf(
  from: { id: number; username?: string } | undefined,
  authorId: number
): Asker | undefined {
  if (from === undefined) return undefined;
  return {
    id: String(from.id),
    ...(from.username === undefined ? {} : { username: from.username }),
    ...(from.id === authorId ? { owner: true } : {}),
  };
}

/**
 * Sets the `/` menu of every private chat (Telegram's `all_private_chats` scope) to the commands
 * served in every private chat (empty when none is, D109); the author's chat keeps its own, whose
 * chat scope comes first. Called once the bot is connected; a refusal is reported and left until
 * the next start of polling.
 */
export async function registerPrivateMenu(
  api: Pick<Api, 'setMyCommands'>,
  menu: readonly Command[],
  log: (line: string) => void
): Promise<void> {
  try {
    await api.setMyCommands([...menu], { scope: { type: 'all_private_chats' } });
    log('telegram: command menu of private chats set');
  } catch (e) {
    log(`telegram: command menu of private chats failed: ${String(e)}`);
  }
}

/**
 * The `/` menu of each other chat an edge serves commands in (D109), beside the author's (the
 * switchboard's), its groups' included (D128): Telegram's `chat` scope, by the chat as the edge
 * names it (an id, or a group's `@username`), set by `CommandMenus`, which retries a refusal (the
 * bot not yet in the group) and sets it again when the bot joins; its commands are answered all
 * the same.
 */
export function chatMenus(
  api: Pick<Api, 'setMyCommands'>,
  menus: ReadonlyMap<string, readonly Command[]>
): Record<string, ChatMenu> {
  return Object.fromEntries(
    [...menus].map(([chat, menu]): [string, ChatMenu] => {
      const id = /^-?\d+$/u.test(chat) ? Number(chat) : chat;
      return [
        chat,
        {
          chat: id,
          set: () => api.setMyCommands([...menu], { scope: { type: 'chat', chat_id: id } }),
        },
      ];
    })
  );
}

/**
 * Answers in a chat outside the switchboard's topics, through the Bot API, in reply to `replyTo`
 * if given; a late answer (D208) all the same if that message is gone.
 */
function inChat(
  api: Pick<Api, 'sendMessage' | 'sendPhoto' | 'deleteMessage'>,
  chatId: number,
  replyTo: number | undefined,
  expire: Expire,
  late = false
): Answer {
  const reply =
    replyTo === undefined
      ? {}
      : {
          reply_parameters: {
            message_id: replyTo,
            ...(late && { allow_sending_without_reply: true }),
          },
        };
  return {
    text: async (text, format, options) => {
      untapped(options);
      const html = telegramHtml(text, format);
      const sent = await api.sendMessage(chatId, html ?? text, {
        ...reply,
        ...(html !== undefined && { parse_mode: 'HTML' as const }),
        ...(options?.buttons && { reply_markup: keyboard(options.buttons) }),
      });
      expire(options, `${chatId}:${sent.message_id}`, () =>
        api.deleteMessage(chatId, sent.message_id)
      );
      return String(sent.message_id);
    },
    photo: async (photo, caption, format, options) => {
      untapped(options);
      const sent = await api.sendPhoto(chatId, media(photo), {
        ...reply,
        ...captionOf(caption, format),
        ...(options?.buttons && { reply_markup: keyboard(options.buttons) }),
      });
      expire(options, `${chatId}:${sent.message_id}`, () =>
        api.deleteMessage(chatId, sent.message_id)
      );
      return sentPhoto(String(sent.message_id), sent.photo.at(-1)?.file_id);
    },
  };
}
