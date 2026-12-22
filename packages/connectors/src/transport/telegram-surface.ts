/**
 * A Telegram bot as a chat surface of the core (docs/bot-os-api.md §2, §4.11): the
 * `telegram-bot` connector answers the plugins' commands its commands edges serve (bot-os.md
 * D109), and the owner's with their cards and buttons, on the bot it holds. Once the core serves
 * it the commands (`serve`), it makes the switchboard
 * (packages/connectors/src/transport/telegram-switchboard.ts), with the owner's private chat
 * as its `author` topic; it answers each command in the chats its edge names
 * (packages/connectors/src/transport/telegram-commands.ts), keeps each chat's menu to the commands
 * served there (`CommandMenus`: the author's, and each chat an edge names but a group its gate
 * refuses, D128, retried until set and set again when the bot joins; the private chats', again
 * once connected), and only then lets the bot poll, so that no update arrives before its handlers.
 * It reports nothing on its own (bot-os.md D94): a message with buttons a node sends to the owner's chat through the connector (an
 * `owner-notice` telling a plugin's `ctx.notify`) goes through its switchboard (`send`), so that a
 * tap runs the owner's command as a card's does; and so does a node's edit of a message there
 * (`edit`, D239), its picture too (D240), and its deletion of one (`delete`, D254).
 */
import {
  type Answer,
  type Buttons,
  type ChatCommand,
  type ChatSurface,
  type CommandButton,
  type ConnectorEdit,
  type ConnectorStatus,
  type TextFormat,
} from '@megabottron1999/core';
import { type Bot } from 'grammy';
import { type Logger, type Switchboard } from 'grammy-switchboard';
import {
  captionOf,
  chatMenus,
  installPublicCommands,
  type Later,
  media,
  registerPrivateMenu,
  surfaceOf,
} from './telegram-commands.ts';
import {
  AUTHOR_TOPIC,
  CommandMenus,
  createSwitchboard,
  watchMembership,
} from './telegram-switchboard.ts';

export interface TelegramSurfaceOptions {
  bot: Bot;
  /** The owner's Telegram user id: the owner's private chat, and the only one the owner's answer. */
  owner: number;
  /**
   * Whether to set the menu of a chat an edge names (as it names it): not in a group its gate
   * refuses (D128), which never sees an answer; every chat by default.
   */
  menuIn?: (chat: string) => boolean;
  log: (line: string) => void;
  now: () => number;
  /** Hears the connector's status: the menus are set again each time it connects. */
  onStatus: (listener: (s: ConnectorStatus) => void) => void;
  /** The way back to the owner's main card, at the foot of the core's cards (its config's). */
  home?: CommandButton;
  /**
   * A chat's names as the connector has seen them (its id, its `@username`): where a late answer's
   * command is served (D208).
   */
  names?: (chat: string) => readonly string[];
}

/** The switchboard's logger, on the connector's log. */
export function loggerOf(log: (line: string) => void): Logger {
  const line = (level: string, message: string, fields?: Record<string, unknown>): void =>
    log(`${level}${message}${fields === undefined ? '' : ` ${JSON.stringify(fields)}`}`);
  return {
    info: (m, f) => line('', m, f),
    warn: (m, f) => line('warning: ', m, f),
    error: (m, f) => line('error: ', m, f),
  };
}

export class TelegramSurface implements ChatSurface {
  /** Resolved once served: polling waits for it. */
  readonly listening: Promise<void>;
  readonly home?: CommandButton;
  private readonly o: TelegramSurfaceOptions;
  private listen: () => void = () => {};
  private switchboardIs: (s: Switchboard) => void = () => {};
  private readonly switchboard: Promise<Switchboard>;
  private menus: CommandMenus | undefined;
  private served = false;
  private later: Later | undefined;
  /** The aliases served that Telegram does not mark as commands (D162): none until served. */
  unmarked: ReadonlySet<string> = new Set();

  constructor(o: TelegramSurfaceOptions) {
    this.o = o;
    if (o.home !== undefined) this.home = o.home;
    this.listening = new Promise<void>((r) => (this.listen = r));
    this.switchboard = new Promise<Switchboard>((r) => (this.switchboardIs = r));
  }

  serve(commands: readonly ChatCommand[]): void {
    if (this.served) return;
    this.served = true;
    const { bot, owner, log } = this.o;
    const surface = surfaceOf(commands, { author: owner });
    this.unmarked = surface.unmarked;
    // The commands a menu leaves out rather than be refused whole (D244), each named with why.
    for (const line of surface.leftOut) log(line);
    const switchboard = createSwitchboard({
      api: bot.api,
      authorId: owner,
      authorCommands: surface.authorMenu,
      logger: loggerOf(log),
    });
    // The command menus, the author's and each chat's an edge names: set once connected, again
    // when the bot joins a chat, and retried if refused.
    const menuIn = this.o.menuIn ?? (() => true);
    const menus = new CommandMenus({
      menus: {
        [AUTHOR_TOPIC]: { chat: owner, set: () => switchboard.registerCommandMenu(AUTHOR_TOPIC) },
        ...chatMenus(bot.api, new Map([...surface.chatMenus].filter(([chat]) => menuIn(chat)))),
      },
      log,
    });
    this.menus = menus;
    watchMembership(bot, menus);
    bot.use(switchboard);
    this.later = installPublicCommands(switchboard, bot, {
      handlers: surface.handlers,
      served: surface.served,
      allow: surface.allow,
      intervals: surface.intervals,
      aliases: surface.aliases,
      owner: surface.owner,
      authorId: owner,
      now: this.o.now,
      warn: log,
      api: bot.api,
      ...(this.o.names === undefined ? {} : { names: this.o.names }),
    });
    this.o.onStatus((s) => {
      if (s.state !== 'connected') return;
      menus.registerAll();
      void registerPrivateMenu(bot.api, surface.privateMenu, log);
    });
    this.switchboardIs(switchboard);
    this.listen();
  }

  /**
   * Sends to the owner's chat with buttons, through the switchboard, whose taps run the owner's
   * commands; once served, in reply to `replyTo` if given (D208). Rejects as the switchboard does.
   */
  async send(
    text: string,
    buttons: Buttons,
    format?: TextFormat,
    replyTo?: string
  ): Promise<{ id?: string }> {
    const reply = replyTo === undefined ? NaN : Number(replyTo);
    const sent = await (
      await this.switchboard
    ).send({
      topic: AUTHOR_TOPIC,
      text,
      ...(format === undefined ? {} : { format }),
      buttons: buttons.map((row) => [...row]),
      ...(Number.isSafeInteger(reply) ? { replyTo: reply } : {}),
    });
    const id = sent.messageIds[0];
    return id === undefined ? {} : { id: String(id) };
  }

  /**
   * Edits message `message` of the owner's chat (bot-os.md D239) through the switchboard, once
   * served, its buttons the switchboard's own, whose taps run the owner's commands: a text message's
   * text; a photo message's caption, with the picture the core knows it by (the switchboard edits a
   * caption only with a picture, as a tap's redraw does). Of a photo whose picture the core does not
   * know (a tap redrew it through the switchboard, which gives no id), the caption by the Bot API's
   * `editMessageCaption`, then the buttons through the switchboard. A new picture (`newPhoto`,
   * D240) goes with its caption and buttons in the switchboard's `edit` with `photo`. Rejects as
   * either does.
   */
  async edit(message: string, edit: ConnectorEdit): Promise<void> {
    const switchboard = await this.switchboard;
    const topic = AUTHOR_TOPIC;
    const messageId = Number(message);
    const buttons = edit.buttons.map((row) => [...row]);
    const format = edit.format === undefined ? {} : { format: edit.format };
    // A new picture (D240): the switchboard's edit with it, which gives no id for it.
    if (edit.newPhoto !== undefined)
      return switchboard.edit({
        topic,
        messageId,
        photo: media(edit.newPhoto),
        text: edit.text,
        ...format,
        buttons,
      });
    if (edit.photo !== true)
      return switchboard.edit({ topic, messageId, text: edit.text, ...format, buttons });
    if (edit.picture !== undefined)
      return switchboard.edit({
        topic,
        messageId,
        photo: edit.picture,
        text: edit.text,
        ...format,
        buttons,
      });
    try {
      await this.o.bot.api.editMessageCaption(
        this.o.owner,
        messageId,
        captionOf(edit.text, edit.format)
      );
    } catch (e) {
      // The caption as it was: its buttons may still change.
      if (!String(e).includes('message is not modified')) throw e;
    }
    // The caption's edit dropped its buttons: given again, if it has any.
    if (buttons.length > 0) await switchboard.edit({ topic, messageId, buttons });
  }

  /**
   * Deletes message `message` of the owner's chat (bot-os.md D254) through the switchboard, once
   * served, as a tap's `remove` does there (D238). Rejects as the switchboard does.
   */
  async delete(message: string): Promise<void> {
    await (await this.switchboard).delete({ topic: AUTHOR_TOPIC, messageId: Number(message) });
  }

  /**
   * A late answer (bot-os.md D208): to `command` in `to.chat`, in reply to `to.message`, as it is
   * answered there now, through the same code a command asked now is; undefined until served, and
   * where it is not answered.
   */
  answer(command: string, to: { chat: string; message?: string }): Answer | undefined {
    return this.later?.(command, to);
  }

  /** Stops the menus' retries. */
  stop(): void {
    this.menus?.stop();
  }
}
