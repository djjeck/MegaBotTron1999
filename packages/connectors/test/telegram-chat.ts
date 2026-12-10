/**
 * A Telegram chat simulator, for a module's whole-flow tests (docs/bot-os.md D241,
 * docs/bot-os-api.md §4.10): a stateful model of a bot's private chats as their people see them,
 * driven through the shell's real core (the dev kit's `DevKit`), the real `telegram-bot` connector
 * plugin (its transport, its chat surface and switchboard, its command and hold paths) and the real
 * outboxes. Only the Bot API is simulated: a grammY transformer answers each call as Telegram would,
 * from the chats it keeps, and refuses what Telegram refuses (an edit of a photo message's text, a
 * text turned into a photo, a caption over 1024 characters, an edit that changes nothing, a message
 * that is gone, a deletion past 48 hours), in Telegram's words where the shell reads them.
 *
 * A person types a text or a command, taps any button they can see (an old message's too) and
 * forwards a message; the test moves the clock, restarts the instance (what is in memory lost, the
 * stores kept on disk), fails or delays a call, and reads the chat: the visible messages, their
 * buttons, and the log of every Bot API call.
 *
 * A test-only helper (`@megabottron1999/connectors/test/telegram-chat.ts`): production code never
 * imports it. It knows no game.
 */
import {
  DevKit,
  type DevKitOptions,
  type Graph,
  type GraphEdge,
  type GraphInput,
  type Manifest,
  type Media,
  parseManifest,
  type Plugin,
  Stores,
} from '@megabottron1999/core';
import { type Bot, InputFile } from 'grammy';
import { type Update } from 'grammy/types';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { TELEGRAM_BOT, telegramBotPlugin } from '#src/plugins/telegram-bot.ts';
import { createBot } from '#src/transport/telegram-bot.ts';

/** The bot's own user id. */
const BOT_ID = 1_000_000_000;
/** The first person's id; the next ones count up. */
const FIRST_PERSON = 1_000_000_001;
/** A fake token, kept in the bot node's store, as a login would: no secret. */
const TOKEN = '1000000000:simulated-token-for-tests-only';
/** The longest text a message may show, and the longest caption, in UTF-16 code units. */
const TEXT_MAX = 4096;
const CAPTION_MAX = 1024;
/** The clock's start by default: 8 Dec 2026, 12:00 UTC. */
const DEFAULT_START = Date.UTC(2026, 11, 8, 12);
/** How long a message may still be deleted: 48 hours. */
const DELETE_WITHIN_MS = 48 * 3_600_000;

/** A button as a person sees it: its label, and what a tap sends the bot (its callback data). */
export interface SimButton {
  label: string;
  data: string;
}

/** Where a forwarded message came from (Telegram's `forward_origin`), as a test names it. */
export type ForwardFrom =
  | { user: string; id?: string; name?: string; bot?: boolean }
  | { hidden: string }
  | { channel: string; id?: string; title?: string; message?: string };

/** A message of a private chat, as its person sees it. */
export interface SimMessage {
  /** Its id, as the shell names it (decimal). */
  id: string;
  /** The chat: the person's id. */
  chat: string;
  /** `bot`, or the person's name. */
  from: string;
  /** When it was sent, on the clock of the run. */
  time: number;
  /** A text message's text, as shown (its formatting stripped). */
  text?: string;
  /** A photo message's picture, by Telegram's file id (its largest size). */
  photo?: string;
  /** A photo message's caption, as shown. */
  caption?: string;
  /**
   * A person's text's link preview (D250), by its URL, as the Bot API tells it
   * (`link_preview_options`): never its picture, which the Bot API does not give.
   */
  preview?: string;
  /** Its text or caption as written in Telegram HTML, when it has formatting. */
  html?: string;
  /** Its buttons, in rows: none, `[]`. */
  buttons: SimButton[][];
  /** The message it replies to. */
  replyTo?: string;
  /** Where it was forwarded from. */
  forward?: ForwardFrom;
  /** When it was last edited. */
  edited?: number;
  /** When it was deleted (only listed with `{ deleted: true }`). */
  deleted?: number;
  /** The bot's reactions on it. */
  reactions: string[];
  pinned: boolean;
}

/** A call the bot made to the Bot API, as the simulator answered it. */
export interface BotApiCall {
  /** When, on the clock of the run. */
  t: number;
  method: string;
  /** Its parameters, an upload as `{ upload: <file name> }`. */
  payload: Record<string, unknown>;
  /** Telegram's refusal (its description), if it refused; none when it went. */
  error?: string;
}

/** A refusal to inject: Telegram's code (400 by default), its description, its wait (a 429's). */
export interface Failure {
  code?: number;
  description: string;
  retryAfter?: number;
}

/** Which calls an injected failure or delay takes: the next `times` (1) for which `when` holds. */
export interface Injection {
  times?: number;
  when?: (payload: Record<string, unknown>) => boolean;
}

/** What a tap did: whether the bot answered the tap (Telegram's spinner stops), and with what. */
export interface TapResult {
  answered: boolean;
  /** A notice shown to the person, where the answer gave one. */
  notice?: string;
}

/** The ids of the run, for a graph or a config that names a chat. */
export interface SimIds {
  /** The bot's user id. */
  bot: string;
  /** The owner's id: their private chat with the bot, its `owner`. */
  owner: string;
  /** Each person's id, by name, the owner's among them. */
  people: Readonly<Record<string, string>>;
}

export interface TelegramChatOptions {
  /** The plugins under test, beside the `telegram-bot` the simulator adds (node `telegram-bot`). */
  plugins: readonly Plugin[];
  /**
   * The graph, from the simulator's default: the kit's (one node of each plugin, bound as their
   * manifests say), with, for each node but the bot's, a commands edge from the bot serving its
   * commands in every private chat (`privateChats: true`), and a chat-in edge from the bot reading
   * every chat (`reads: '*'`) to each chat-in input no edge binds.
   */
  graph?: (defaults: Graph, ids: SimIds) => GraphInput;
  /** Each node's config, by node; the bot's is merged over its `owner`. */
  config?: Record<string, unknown> | ((ids: SimIds) => Record<string, unknown>);
  /** The owner's settings, as the kit's (`DevKitOptions.settings`). */
  settings?: DevKitOptions['settings'];
  /** The documents each node's store starts with, as the kit's, written once before the start. */
  documents?: Record<string, Record<string, unknown>>;
  /** The files each node's store starts with, as the kit's, written once before the start. */
  files?: Record<string, Record<string, Media>>;
  /** The clock's start, in ms: 8 Dec 2026, 12:00 UTC, by default. */
  start?: number;
  /** The bot's username: `ExampleBot` by default. */
  bot?: string;
  /** The owner's name (and username): `owner` by default. */
  owner?: string;
  /** The people beside the owner, made in this order, ids counting up: `['alice']` by default. */
  people?: readonly string[];
  /**
   * How long the clock moves before each of a person's actions (typing, tapping, forwarding), as a
   * person takes a moment: 2 s by default, past a command's throttle (one per person every 2 s);
   * 0 to keep the clock still.
   */
  paceMs?: number;
  /** Where the run's log lines go, beside `lines`. */
  print?: (line: string) => void;
  /** The run's level, as the kit's (`info` by default). */
  logLevel?: DevKitOptions['logLevel'];
}

/** A record of the run, as the kit hands it on. */
export type SimRecord = Parameters<NonNullable<DevKitOptions['record']>>[0];

/** A Telegram user the simulator keeps. */
interface Person {
  name: string;
  id: number;
  started: boolean;
  blocked: boolean;
}

/** A message as the simulator keeps it. */
interface Kept {
  id: number;
  chat: number;
  /** The sender's user id (the bot's, or the person's). */
  from: number;
  time: number;
  text?: string;
  /** Its formatting: Telegram HTML as written, and its entities, for "not modified". */
  html?: string;
  entities: string[];
  /** A person's message's own entities, as Telegram marks them (a command). */
  marks?: { type: string; offset: number; length: number }[];
  photo?: string;
  caption?: string;
  /** A person's text's link preview, its URL (D250). */
  preview?: string;
  buttons: SimButton[][];
  replyTo?: number;
  forward?: { from: ForwardFrom; origin: Record<string, unknown> };
  edited?: number;
  deleted?: number;
  reactions: string[];
  pinned: boolean;
}

/** A failure or a delay waiting for its call. */
interface Pending {
  method: string;
  left: number;
  when: ((payload: Record<string, unknown>) => boolean) | undefined;
  failure?: Failure | Error;
  delayMs?: number;
}

/** Telegram's refusal of a call. */
class Refused extends Error {
  readonly code: number;
  readonly retryAfter: number | undefined;
  constructor(description: string, code = 400, retryAfter?: number) {
    super(description);
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

const NOT_MODIFIED =
  'Bad Request: message is not modified: specified new message content and reply markup are exactly the same as a current content and reply markup of the message';

/** The tags Telegram HTML allows, each by the entity it makes. */
const TAGS: Readonly<Record<string, string>> = {
  b: 'b',
  strong: 'b',
  i: 'i',
  em: 'i',
  u: 'u',
  ins: 'u',
  s: 's',
  strike: 's',
  del: 's',
  span: 'spoiler',
  'tg-spoiler': 'spoiler',
  a: 'a',
  code: 'code',
  pre: 'pre',
  blockquote: 'blockquote',
  'tg-emoji': 'emoji',
};
const NAMED: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"' };

/**
 * A text in Telegram HTML as Telegram parses it: the text it shows, and its entities (each
 * `<kind>[ <attributes>]:<offset>:<length>`); or why it cannot ("can't parse entities: …").
 */
export function parseTelegramHtml(source: string): { text: string; entities: string[] } | string {
  let text = '';
  const open: { tag: string; kind: string; at: number; attrs: string }[] = [];
  const entities: string[] = [];
  const at = (i: number): number => Buffer.byteLength(source.slice(0, i));
  const re = /<(\/?)([a-zA-Z][\w-]*)(\s[^<>]*)?>|&(#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);|[<&]|[^<&]+/gu;
  for (const m of source.matchAll(re)) {
    const [all, close, name, attrs, entity] = m;
    const index = m.index;
    if (name !== undefined) {
      const tag = name.toLowerCase();
      const kind = TAGS[tag];
      if (close === '/') {
        const top = open.pop();
        if (top === undefined) return `Unexpected end tag at byte offset ${at(index)}`;
        if (top.tag !== tag) return `Can't find end tag corresponding to start tag "${top.tag}"`;
        entities.push(`${top.kind}${top.attrs}:${top.at}:${text.length - top.at}`);
      } else if (kind === undefined)
        return `Unsupported start tag "${tag}" at byte offset ${at(index)}`;
      else {
        const a = attrs?.trim() ?? '';
        open.push({ tag, kind, at: text.length, attrs: a === '' ? '' : ` ${a}` });
      }
    } else if (entity !== undefined) {
      const named = NAMED[entity.toLowerCase()];
      if (entity.startsWith('#x')) text += String.fromCodePoint(parseInt(entity.slice(2), 16));
      else if (entity.startsWith('#')) text += String.fromCodePoint(Number(entity.slice(1)));
      else if (named !== undefined) text += named;
      else return `Unsupported HTML entity "&${entity};" at byte offset ${at(index)}`;
    } else if (all === '<' || all === '&')
      return `Unexpected character "${all}" at byte offset ${at(index)}`;
    else text += all;
  }
  const left = open.at(-1);
  if (left !== undefined) return `Can't find end tag corresponding to start tag "${left.tag}"`;
  return { text, entities };
}

/** A payload's value as the log keeps it: an upload by its file name, never its bytes. */
function logged(v: unknown): unknown {
  if (v instanceof InputFile) return { upload: v.filename ?? 'file' };
  if (Array.isArray(v)) return v.map(logged);
  if (typeof v === 'object' && v !== null)
    return Object.fromEntries(
      Object.entries(v)
        .filter(([, x]) => x !== undefined)
        .map(([k, x]) => [k, logged(x)])
    );
  return v;
}

/** The callback data's length Telegram allows, in bytes. */
const DATA_MAX = 64;

/**
 * The simulated Bot API: the people, their private chats with the bot, the files it was sent, the
 * menus it set and the taps it was told of; it answers each call as Telegram would, or refuses it.
 */
class Telegram {
  readonly people = new Map<number, Person>();
  readonly chats = new Map<number, { messages: Kept[]; next: number }>();
  readonly calls: BotApiCall[] = [];
  readonly menus = new Map<string, { command: string; description: string }[]>();
  readonly taps = new Map<string, TapResult>();
  readonly pending: Pending[] = [];
  private readonly files = new Set<string>();
  private uploads = 0;
  private updates = 0;
  readonly username: string;
  /** Counts each step of work: a call made or answered, an update fed or done. */
  progress = 0;
  now: () => number = () => 0;
  /** Waits `ms` on the clock of the run (a delayed call). */
  sleep: (ms: number) => Promise<void> = () => Promise.resolve();
  /** The delayed calls still waiting, each with the way to answer it now. */
  readonly delayed = new Set<() => void>();

  constructor(username: string) {
    this.username = username;
  }

  /** The bot's own user, as Telegram describes it. */
  botUser(): Record<string, unknown> {
    return { id: BOT_ID, is_bot: true, first_name: this.username, username: this.username };
  }

  /** A person as Telegram describes them. */
  user(p: Person): Record<string, unknown> {
    return { id: p.id, is_bot: false, first_name: p.name, username: p.name };
  }

  /** A person's private chat, as Telegram describes it. */
  chatOf(p: Person): Record<string, unknown> {
    return { id: p.id, type: 'private', first_name: p.name, username: p.name };
  }

  chat(id: number): { messages: Kept[]; next: number } {
    let c = this.chats.get(id);
    if (c === undefined) {
      c = { messages: [], next: 1 };
      this.chats.set(id, c);
    }
    return c;
  }

  /** Message `id` of `chat`, deleted or not. */
  find(chat: number, id: number): Kept | undefined {
    return this.chats.get(chat)?.messages.find((m) => m.id === id);
  }

  /** A message as Telegram gives it in an update or a result. */
  message(m: Kept): Record<string, unknown> {
    const p = this.people.get(m.chat) as Person;
    const markup = m.buttons.map((row) =>
      row.map((b) => ({ text: b.label, callback_data: b.data }))
    );
    const replied = m.replyTo === undefined ? undefined : this.find(m.chat, m.replyTo);
    return {
      message_id: m.id,
      date: Math.floor(m.time / 1000),
      chat: this.chatOf(p),
      from: m.from === BOT_ID ? this.botUser() : this.user(p),
      ...(m.edited === undefined ? {} : { edit_date: Math.floor(m.edited / 1000) }),
      ...(m.text === undefined ? {} : { text: m.text }),
      ...(m.marks === undefined ? {} : { entities: m.marks }),
      ...(m.photo === undefined
        ? {}
        : { photo: [{ file_id: `${m.photo}-thumb` }, { file_id: m.photo }] }),
      ...(m.caption === undefined ? {} : { caption: m.caption }),
      ...(m.preview === undefined ? {} : { link_preview_options: { url: m.preview } }),
      ...(markup.length === 0 ? {} : { reply_markup: { inline_keyboard: markup } }),
      ...(replied === undefined || replied.deleted !== undefined
        ? {}
        : { reply_to_message: this.message(quoted(replied)) }),
      ...(m.forward === undefined ? {} : { forward_origin: m.forward.origin }),
    };
  }

  /** An update for the bot, numbered. */
  update(body: Record<string, unknown>): Update {
    return { update_id: ++this.updates, ...body } as unknown as Update;
  }

  /** A new file id, for a picture uploaded. */
  newFile(): string {
    const id = `sim-photo-${++this.uploads}`;
    this.files.add(id);
    return id;
  }

  /** Answers a call of the bot's, or refuses it, as the Bot API does, after any delay injected. */
  async call(method: string, payload: Record<string, unknown>): Promise<unknown> {
    this.progress++;
    const entry: BotApiCall = {
      t: this.now(),
      method,
      payload: logged(payload) as Record<string, unknown>,
    };
    this.calls.push(entry);
    const pending = this.take(method, payload);
    try {
      if (pending?.delayMs !== undefined) await this.sleep(pending.delayMs);
      if (pending?.failure instanceof Error) throw pending.failure;
      if (pending?.failure !== undefined)
        throw new Refused(
          pending.failure.description,
          pending.failure.code ?? (pending.failure.retryAfter === undefined ? 400 : 429),
          pending.failure.retryAfter
        );
      const result = this.answer(method, payload);
      return { ok: true, result };
    } catch (e) {
      entry.error = e instanceof Error ? e.message : String(e);
      if (!(e instanceof Refused)) throw e;
      return {
        ok: false,
        error_code: e.code,
        description: e.message,
        ...(e.retryAfter === undefined ? {} : { parameters: { retry_after: e.retryAfter } }),
      };
    } finally {
      this.progress++;
    }
  }

  /** The failure or delay injected for this call, if any, counted. */
  private take(method: string, payload: Record<string, unknown>): Pending | undefined {
    const i = this.pending.findIndex(
      (p) => p.method === method && (p.when === undefined || p.when(payload))
    );
    const p = this.pending[i];
    if (p === undefined) return undefined;
    if (--p.left <= 0) this.pending.splice(i, 1);
    return p;
  }

  /** A person's chat the bot may send to, by `chat_id`: refused as Telegram refuses. */
  private to(payload: Record<string, unknown>): Person {
    const id = Number(payload['chat_id']);
    const p = this.people.get(id);
    if (p === undefined) throw new Refused('Bad Request: chat not found');
    if (p.blocked) throw new Refused('Forbidden: bot was blocked by the user', 403);
    if (!p.started)
      throw new Refused("Forbidden: bot can't initiate conversation with a user", 403);
    return p;
  }

  /** The bot's own message of a chat, to edit: refused as Telegram refuses. */
  private own(p: Person, payload: Record<string, unknown>): Kept {
    const m = this.find(p.id, Number(payload['message_id']));
    if (m === undefined || m.deleted !== undefined)
      throw new Refused('Bad Request: message to edit not found');
    if (m.from !== BOT_ID) throw new Refused("Bad Request: message can't be edited");
    return m;
  }

  /** A text or caption as Telegram takes it: its parse mode read, refused if it cannot be. */
  private formatted(
    text: unknown,
    mode: unknown
  ): { text: string; entities: string[]; html?: string } {
    const source = typeof text === 'string' ? text : '';
    if (mode === undefined) return { text: source, entities: [] };
    if (mode !== 'HTML')
      throw new Refused(`Bad Request: the chat simulator reads no parse mode ${String(mode)}`);
    const parsed = parseTelegramHtml(source);
    if (typeof parsed === 'string')
      throw new Refused(`Bad Request: can't parse entities: ${parsed}`);
    return { ...parsed, ...(parsed.entities.length === 0 ? {} : { html: source }) };
  }

  /** A text message's text, checked as Telegram checks it. */
  private text(payload: Record<string, unknown>): {
    text: string;
    entities: string[];
    html?: string;
  } {
    const t = this.formatted(payload['text'], payload['parse_mode']);
    if (t.text.trim() === '') throw new Refused('Bad Request: message text is empty');
    if (t.text.length > TEXT_MAX) throw new Refused('Bad Request: message is too long');
    return t;
  }

  /** A caption, checked as Telegram checks it; none, an empty one. */
  private caption(
    caption: unknown,
    mode: unknown
  ): { text: string; entities: string[]; html?: string } {
    const c = this.formatted(caption, mode);
    if (c.text.length > CAPTION_MAX) throw new Refused('Bad Request: message caption is too long');
    return c;
  }

  /** A reply markup's buttons, checked as Telegram checks them; none, none. */
  private buttons(markup: unknown): SimButton[][] {
    const rows = (markup as { inline_keyboard?: { text: string; callback_data?: string }[][] })
      ?.inline_keyboard;
    return (rows ?? []).map((row) =>
      row.map((b) => {
        const data = b.callback_data ?? '';
        const bytes = Buffer.byteLength(data);
        if (bytes < 1 || bytes > DATA_MAX) throw new Refused('Bad Request: BUTTON_DATA_INVALID');
        if (b.text === '')
          throw new Refused('Bad Request: text buttons are unallowed in the inline keyboard');
        return { label: b.text, data };
      })
    );
  }

  /** The message a send replies to, checked as Telegram checks it. */
  private replyTo(chat: number, payload: Record<string, unknown>): number | undefined {
    const r = payload['reply_parameters'] as
      { message_id: number; allow_sending_without_reply?: boolean } | undefined;
    if (r === undefined) return undefined;
    const m = this.find(chat, r.message_id);
    if (m !== undefined && m.deleted === undefined) return r.message_id;
    if (r.allow_sending_without_reply === true) return undefined;
    throw new Refused('Bad Request: message to be replied not found');
  }

  /** A picture as Telegram takes it: a known file id, or an upload, which gets one. */
  private picture(photo: unknown): string {
    if (photo instanceof InputFile) return this.newFile();
    if (typeof photo === 'string' && this.files.has(photo)) return photo;
    throw new Refused('Bad Request: wrong file identifier/HTTP URL specified');
  }

  /** A message of the bot's, kept. */
  private post(
    p: Person,
    m: Omit<Kept, 'id' | 'chat' | 'from' | 'time' | 'reactions' | 'pinned'>
  ): Kept {
    const c = this.chat(p.id);
    const kept: Kept = {
      ...m,
      id: c.next++,
      chat: p.id,
      from: BOT_ID,
      time: this.now(),
      reactions: [],
      pinned: false,
    };
    c.messages.push(kept);
    return kept;
  }

  /** Whether an edit would leave a message as it is ("message is not modified"). */
  private same(m: Kept, next: Changes): boolean {
    const key = (x: Changes) => JSON.stringify([x.text, x.caption, x.photo, x.entities, x.buttons]);
    return key(m) === key({ ...m, ...next });
  }

  /** The result of one call, or its refusal. */
  private answer(method: string, payload: Record<string, unknown>): unknown {
    switch (method) {
      case 'getMe':
        return {
          ...this.botUser(),
          can_join_groups: true,
          can_read_all_group_messages: false,
          supports_inline_queries: false,
        };
      case 'getChat': {
        const p = this.people.get(Number(payload['chat_id']));
        if (p === undefined) throw new Refused('Bad Request: chat not found');
        return this.chatOf(p);
      }
      case 'getChatMember': {
        const p = this.people.get(Number(payload['user_id']));
        return { status: 'member', user: p === undefined ? this.botUser() : this.user(p) };
      }
      case 'setMyCommands': {
        const commands = (payload['commands'] as { command: string; description: string }[]) ?? [];
        for (const c of commands) {
          if (!/^[a-z0-9_]{1,32}$/u.test(c.command))
            throw new Refused('Bad Request: BOT_COMMAND_INVALID');
          if (c.description.length < 1 || c.description.length > 256)
            throw new Refused('Bad Request: BOT_COMMAND_DESCRIPTION_INVALID');
        }
        this.menus.set(JSON.stringify(payload['scope'] ?? { type: 'default' }), commands);
        return true;
      }
      case 'deleteMyCommands':
        this.menus.delete(JSON.stringify(payload['scope'] ?? { type: 'default' }));
        return true;
      case 'sendChatAction':
        this.to(payload);
        return true;
      case 'sendMessage': {
        const p = this.to(payload);
        const t = this.text(payload);
        const buttons = this.buttons(payload['reply_markup']);
        const replyTo = this.replyTo(p.id, payload);
        return this.message(
          this.post(p, {
            text: t.text,
            entities: t.entities,
            ...(t.html === undefined ? {} : { html: t.html }),
            buttons,
            ...(replyTo === undefined ? {} : { replyTo }),
          })
        );
      }
      case 'sendPhoto': {
        const p = this.to(payload);
        const c = this.caption(payload['caption'], payload['parse_mode']);
        const buttons = this.buttons(payload['reply_markup']);
        const replyTo = this.replyTo(p.id, payload);
        const photo = this.picture(payload['photo']);
        return this.message(
          this.post(p, {
            photo,
            ...(c.text === '' ? {} : { caption: c.text }),
            entities: c.entities,
            ...(c.html === undefined ? {} : { html: c.html }),
            buttons,
            ...(replyTo === undefined ? {} : { replyTo }),
          })
        );
      }
      case 'editMessageText': {
        const m = this.own(this.to(payload), payload);
        if (m.photo !== undefined)
          throw new Refused('Bad Request: there is no text in the message to edit');
        const t = this.text(payload);
        const next = {
          text: t.text,
          entities: t.entities,
          html: t.html,
          buttons: this.buttons(payload['reply_markup']),
        };
        return this.edit(m, next);
      }
      case 'editMessageCaption': {
        const m = this.own(this.to(payload), payload);
        if (m.photo === undefined)
          throw new Refused('Bad Request: there is no caption in the message to edit');
        const c = this.caption(payload['caption'], payload['parse_mode']);
        return this.edit(m, {
          caption: c.text === '' ? undefined : c.text,
          entities: c.entities,
          html: c.html,
          buttons: this.buttons(payload['reply_markup']),
        });
      }
      case 'editMessageMedia': {
        const m = this.own(this.to(payload), payload);
        if (m.photo === undefined)
          throw new Refused('Bad Request: there is no media in the message to edit');
        const media = payload['media'] as Record<string, unknown>;
        if (media['type'] !== 'photo')
          throw new Refused('Bad Request: the chat simulator replaces photos alone');
        const c = this.caption(media['caption'], media['parse_mode']);
        const photo = this.picture(media['media']);
        return this.edit(m, {
          photo,
          caption: c.text === '' ? undefined : c.text,
          entities: c.entities,
          html: c.html,
          buttons: this.buttons(payload['reply_markup']),
        });
      }
      case 'editMessageReplyMarkup': {
        const m = this.own(this.to(payload), payload);
        return this.edit(m, { buttons: this.buttons(payload['reply_markup']) });
      }
      case 'deleteMessage': {
        const p = this.to(payload);
        const m = this.find(p.id, Number(payload['message_id']));
        if (m === undefined || m.deleted !== undefined)
          throw new Refused('Bad Request: message to delete not found');
        if (this.now() - m.time > DELETE_WITHIN_MS)
          throw new Refused("Bad Request: message can't be deleted");
        m.deleted = this.now();
        return true;
      }
      case 'setMessageReaction': {
        const p = this.to(payload);
        const m = this.find(p.id, Number(payload['message_id']));
        if (m === undefined || m.deleted !== undefined)
          throw new Refused('Bad Request: message to react not found');
        const reaction =
          (payload['reaction'] as { type: string; emoji?: string }[] | undefined) ?? [];
        m.reactions = reaction.map((r) => r.emoji ?? r.type);
        return true;
      }
      case 'pinChatMessage':
      case 'unpinChatMessage': {
        const p = this.to(payload);
        const m = this.find(p.id, Number(payload['message_id']));
        if (m === undefined || m.deleted !== undefined)
          throw new Refused('Bad Request: message to pin not found');
        m.pinned = method === 'pinChatMessage';
        return true;
      }
      case 'answerCallbackQuery': {
        const id = String(payload['callback_query_id']);
        const tap = this.taps.get(id);
        if (tap === undefined || tap.answered)
          throw new Refused(
            'Bad Request: query is too old and response timeout expired or query ID is invalid'
          );
        tap.answered = true;
        if (typeof payload['text'] === 'string') tap.notice = payload['text'];
        return true;
      }
      default:
        throw new Refused(`Not Implemented: the chat simulator does not simulate ${method}`, 501);
    }
  }

  /** An edit applied, or refused as changing nothing; the message as Telegram gives it back. */
  private edit(m: Kept, next: Changes): Record<string, unknown> {
    if (this.same(m, next)) throw new Refused(NOT_MODIFIED);
    for (const [k, v] of Object.entries(next))
      if (v === undefined) delete (m as unknown as Record<string, unknown>)[k];
      else (m as unknown as Record<string, unknown>)[k] = v;
    m.edited = this.now();
    return this.message(m);
  }
}

/** A message as a reply quotes it: without the message it replies to. */
function quoted(m: Kept): Kept {
  const { replyTo: _replied, ...rest } = m;
  return rest;
}

/** What an edit changes of a message: each field given, a field `undefined` removed. */
type Changes = { [K in keyof Kept]?: Kept[K] | undefined };

/** A message as a person sees it. */
function seen(t: Telegram, m: Kept): SimMessage {
  const from = m.from === BOT_ID ? 'bot' : (t.people.get(m.from)?.name ?? String(m.from));
  return {
    id: String(m.id),
    chat: String(m.chat),
    from,
    time: m.time,
    ...(m.text === undefined ? {} : { text: m.text }),
    ...(m.photo === undefined ? {} : { photo: m.photo }),
    ...(m.caption === undefined ? {} : { caption: m.caption }),
    ...(m.preview === undefined ? {} : { preview: m.preview }),
    ...(m.html === undefined ? {} : { html: m.html }),
    buttons: m.buttons.map((row) => row.map((b) => ({ ...b }))),
    ...(m.replyTo === undefined ? {} : { replyTo: String(m.replyTo) }),
    ...(m.forward === undefined ? {} : { forward: m.forward.from }),
    ...(m.edited === undefined ? {} : { edited: m.edited }),
    ...(m.deleted === undefined ? {} : { deleted: m.deleted }),
    reactions: [...m.reactions],
    pinned: m.pinned,
  };
}

/** The bot commands Telegram marks in a person's text: each `/name` or `/name@bot`, by offset. */
function commandMarks(text: string): { type: string; offset: number; length: number }[] {
  return [...text.matchAll(/(?<=^|\s)\/[A-Za-z0-9_]{1,32}(?:@[A-Za-z0-9_]{3,32})?(?=\s|$)/gu)].map(
    (m) => ({ type: 'bot_command', offset: m.index, length: m[0].length })
  );
}

/** Telegram's `forward_origin` of a forward, as a test names where it came from. */
function originOf(from: ForwardFrom, date: number, ids: () => number): Record<string, unknown> {
  if ('hidden' in from) return { type: 'hidden_user', sender_user_name: from.hidden, date };
  if ('channel' in from)
    return {
      type: 'channel',
      chat: {
        id: Number(from.id ?? -1_000_000_000_000 - ids()),
        type: 'channel',
        title: from.title ?? from.channel.replace(/^@/u, ''),
        username: from.channel.replace(/^@/u, ''),
      },
      message_id: Number(from.message ?? 1),
      date,
    };
  return {
    type: 'user',
    sender_user: {
      id: Number(from.id ?? 2_000_000_000 + ids()),
      is_bot: from.bot ?? false,
      first_name: from.name ?? from.user.replace(/^@/u, ''),
      username: from.user.replace(/^@/u, ''),
    },
    date,
  };
}

/** A person in a private chat with the bot, as a test drives them. */
export class ChatPerson {
  readonly name: string;
  /** Their Telegram user id, and their private chat's. */
  readonly id: string;
  private readonly sim: TelegramChat;
  private readonly t: Telegram;
  private readonly p: Person;

  /** @internal */
  constructor(sim: TelegramChat, t: Telegram, p: Person) {
    this.sim = sim;
    this.t = t;
    this.p = p;
    this.name = p.name;
    this.id = String(p.id);
  }

  /**
   * Types `text` in their private chat with the bot (a command marked as Telegram marks it), in
   * reply to message `replyTo` if given, with a link preview of URL `preview` if given (D250, as
   * the Bot API tells it: `link_preview_options`, no picture); the message, once the bot has done
   * with it. The chat is open from then on (`started`).
   */
  async send(text: string, o: { replyTo?: string; preview?: string } = {}): Promise<SimMessage> {
    await this.sim.pace();
    this.p.started = true;
    const marks = commandMarks(text);
    const m = this.keep({
      text,
      entities: [],
      ...(marks.length === 0 ? {} : { marks }),
      ...(o.replyTo === undefined ? {} : { replyTo: Number(o.replyTo) }),
      ...(o.preview === undefined ? {} : { preview: o.preview }),
    });
    await this.sim.feed(this.t.update({ message: this.t.message(m) }));
    return seen(this.t, m);
  }

  /**
   * Forwards a message to the bot: a message of a chat as a test names where it came from (a
   * game bot by its username, a hidden user, a channel), its text and its link preview's URL
   * (`preview`, D250); or a message they can see, as it is (a bot's, forwarded back from the bot
   * itself).
   */
  async forward(
    what: { text: string; from: ForwardFrom; time?: number; preview?: string } | SimMessage
  ): Promise<SimMessage> {
    await this.sim.pace();
    this.p.started = true;
    const own = 'id' in what;
    const from: ForwardFrom = own
      ? what.from === 'bot'
        ? { user: this.t.username, id: String(BOT_ID), bot: true }
        : { user: what.from }
      : what.from;
    const date = Math.floor((own ? what.time : (what.time ?? this.sim.now())) / 1000);
    let n = 0;
    const origin = originOf(from, date, () => ++n);
    const text = own ? (what.text ?? what.caption ?? '') : what.text;
    const preview = what.preview;
    const m = this.keep({
      text,
      entities: [],
      forward: { from, origin },
      ...(preview === undefined ? {} : { preview }),
    });
    await this.sim.feed(this.t.update({ message: this.t.message(m) }));
    return seen(this.t, m);
  }

  /**
   * Taps a button they can see: by its label (`label`, the latest message that has one so named)
   * or its callback data (`data`), on message `message` if given (an old one's too). Throws for a
   * button they cannot see. Whether the bot answered the tap, once it has done with it.
   */
  async tap(
    button: string | { label?: string; data?: string; message?: string }
  ): Promise<TapResult> {
    const b = typeof button === 'string' ? { label: button } : button;
    const visible = this.messages()
      .filter((m) => b.message === undefined || m.id === b.message)
      .reverse();
    const on = visible.find((m) =>
      m.buttons
        .flat()
        .some(
          (x) =>
            (b.label === undefined || x.label === b.label) &&
            (b.data === undefined || x.data === b.data)
        )
    );
    const hit = on?.buttons
      .flat()
      .find(
        (x) =>
          (b.label === undefined || x.label === b.label) &&
          (b.data === undefined || x.data === b.data)
      );
    if (on === undefined || hit === undefined)
      throw new Error(`${this.name} sees no button ${JSON.stringify(b)}`);
    await this.sim.pace();
    const kept = this.t.find(this.p.id, Number(on.id)) as Kept;
    const id = `tap-${this.t.taps.size + 1}`;
    const result: TapResult = { answered: false };
    this.t.taps.set(id, result);
    await this.sim.feed(
      this.t.update({
        callback_query: {
          id,
          from: this.t.user(this.p),
          chat_instance: `chat-${this.p.id}`,
          data: hit.data,
          message: this.t.message(kept),
        },
      })
    );
    return { ...result };
  }

  /** Blocks the bot: its sends to them refused (403), as Telegram refuses them. */
  block(): void {
    this.p.blocked = true;
  }

  /** Unblocks the bot. */
  unblock(): void {
    this.p.blocked = false;
  }

  /** The messages of their chat with the bot, oldest first: those they can see, or all. */
  messages(o: { deleted?: boolean } = {}): SimMessage[] {
    return (this.t.chats.get(this.p.id)?.messages ?? [])
      .filter((m) => o.deleted === true || m.deleted === undefined)
      .map((m) => seen(this.t, m));
  }

  /** The latest message they can see, the bot's (`from: 'bot'`) or theirs; with `bot`, the bot's. */
  last(o: { bot?: boolean } = {}): SimMessage | undefined {
    return this.messages()
      .filter((m) => o.bot !== true || m.from === 'bot')
      .at(-1);
  }

  /** The buttons they can see, with the message each is on, oldest first. */
  buttons(): (SimButton & { message: string })[] {
    return this.messages().flatMap((m) => m.buttons.flat().map((b) => ({ ...b, message: m.id })));
  }

  /** The `/` menu Telegram shows them: their chat's own, else every private chat's. */
  menu(): string[] {
    const own = this.t.menus.get(JSON.stringify({ type: 'chat', chat_id: this.p.id }));
    const all = this.t.menus.get(JSON.stringify({ type: 'all_private_chats' }));
    return (own ?? all ?? []).map((c) => c.command);
  }

  /** A message of theirs, kept in their chat. */
  private keep(
    m: Omit<Kept, 'id' | 'chat' | 'from' | 'time' | 'reactions' | 'pinned' | 'buttons'>
  ): Kept {
    const c = this.t.chat(this.p.id);
    const kept: Kept = {
      ...m,
      id: c.next++,
      chat: this.p.id,
      from: this.p.id,
      time: this.sim.now(),
      buttons: [],
      reactions: [],
      pinned: false,
    };
    c.messages.push(kept);
    return kept;
  }
}

/**
 * The simulator: a run of the shell's core with a real `telegram-bot` node (its owner set, so that
 * it serves commands) and the plugins under test, whose Bot API is a model of Telegram's.
 */
export class TelegramChat {
  /** The owner: their private chat with the bot is its `owner` (the switchboard's). */
  readonly owner: ChatPerson;
  /** Every log line of the run, across restarts. */
  readonly lines: string[] = [];
  /** Every record of the run, across restarts (`core.send`, `core.queue`, the events). */
  readonly records: SimRecord[] = [];
  private kitNow: DevKit | undefined;
  private readonly t: Telegram;
  private readonly o: TelegramChatOptions;
  private readonly ids: SimIds;
  private readonly dir: string;
  private readonly handles = new Map<string, ChatPerson>();
  /** The bots made, each with its way to end its polling. */
  private readonly bots: { bot: Bot; stop: () => void }[] = [];
  private readonly failures: unknown[] = [];
  /** The time on the clock while no core runs: before the start, during a restart, after the end. */
  private stoppedAt: number;

  private constructor(o: TelegramChatOptions) {
    this.o = o;
    this.stoppedAt = o.start ?? DEFAULT_START;
    this.t = new Telegram(o.bot ?? 'ExampleBot');
    this.t.now = () => this.now();
    this.t.sleep = (ms) =>
      new Promise<void>((r) => {
        const done = (): void => {
          if (this.t.delayed.delete(done)) r();
        };
        this.t.delayed.add(done);
        this.kit.clock.setTimeout(done, ms);
      });
    const names = [o.owner ?? 'owner', ...(o.people ?? ['alice'])];
    const people: Record<string, string> = {};
    names.forEach((name, i) => {
      const p = { name, id: FIRST_PERSON + i, started: true, blocked: false };
      this.t.people.set(p.id, p);
      people[name] = String(p.id);
    });
    this.ids = { bot: String(BOT_ID), owner: String(FIRST_PERSON), people };
    this.owner = this.person(names[0] as string);
    this.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'telegram-chat-'));
  }

  /** Starts a run: the bot connected, its menus set, and its commands served. */
  static async start(o: TelegramChatOptions): Promise<TelegramChat> {
    const sim = new TelegramChat(o);
    const stores = new Stores(sim.dir);
    stores.open(TELEGRAM_BOT).write('login', { token: TOKEN });
    for (const [id, docs] of Object.entries(o.documents ?? {}))
      for (const [name, value] of Object.entries(docs)) stores.open(id).write(name, value);
    for (const [id, files] of Object.entries(o.files ?? {}))
      for (const [name, f] of Object.entries(files))
        stores.open(id).files.write(name, f.data, { type: f.mime });
    try {
      await sim.boot(sim.now());
    } catch (e) {
      sim.remove();
      throw e;
    }
    return sim;
  }

  /**
   * The running bot's Bot API, for a test to call it as the bot would (`sim.api.editMessageText`),
   * answered by the simulator: its refusals thrown as grammY's `GrammyError`.
   */
  get api(): Bot['api'] {
    const running = this.bots.at(-1);
    if (running === undefined) throw new Error('the bot does not run');
    return running.bot.api;
  }

  /** The run's kit now: its core and its clock (a new one at each restart). */
  get kit(): DevKit {
    return this.kitNow as DevKit;
  }

  /** The ids of the run: the bot's, the owner's and each person's. */
  get people(): SimIds {
    return this.ids;
  }

  /** The time on the clock of the run. */
  now(): number {
    return this.kitNow?.clock.now() ?? this.stoppedAt;
  }

  /**
   * A person by name: one of the run's, or a new one, their id the next, their chat with the bot
   * open unless `started: false` (the bot cannot write first to a person who never wrote to it,
   * until they do).
   */
  person(name: string, o: { started?: boolean } = {}): ChatPerson {
    const known = this.handles.get(name);
    if (known !== undefined) return known;
    let p = [...this.t.people.values()].find((x) => x.name === name);
    if (p === undefined) {
      p = {
        name,
        id: FIRST_PERSON + this.t.people.size,
        started: o.started ?? true,
        blocked: false,
      };
      this.t.people.set(p.id, p);
      (this.ids.people as Record<string, string>)[name] = String(p.id);
    }
    const handle = new ChatPerson(this, this.t, p);
    this.handles.set(name, handle);
    return handle;
  }

  /** Every Bot API call of the run, in order, across restarts. */
  get calls(): readonly BotApiCall[] {
    return this.t.calls;
  }

  /** The calls of a method (or of several), in order. */
  callsOf(...methods: string[]): BotApiCall[] {
    return this.t.calls.filter((c) => methods.includes(c.method));
  }

  /**
   * Fails the next call of `method` (the next `times`, for which `when` holds): with Telegram's
   * refusal (`Failure`, or its description; a 429 with `retryAfter`), or with an error of the
   * network's (an `Error`, thrown as the connection would).
   */
  fail(method: string, failure: Failure | Error | string, o: Injection = {}): void {
    this.t.pending.push({
      method,
      left: o.times ?? 1,
      when: o.when,
      failure: typeof failure === 'string' ? { description: failure } : failure,
    });
  }

  /**
   * Delays the next call of `method` (the next `times`, for which `when` holds) by `ms` on the
   * clock of the run: Telegram answers it, and it takes effect, once the clock has moved so far.
   */
  delay(method: string, ms: number, o: Injection = {}): void {
    this.t.pending.push({ method, left: o.times ?? 1, when: o.when, delayMs: ms });
  }

  /**
   * Moves the clock `ms` on, each timer due on the way run at its time and the work it starts done
   * before the next.
   */
  async advance(ms: number): Promise<void> {
    const clock = this.kit.clock;
    const to = clock.now() + ms;
    await this.settle();
    for (let at = clock.nextAt(); at !== undefined && at <= to; at = clock.nextAt()) {
      clock.advanceTo(at);
      await this.settle();
    }
    clock.advanceTo(to);
    await this.settle();
  }

  /**
   * Restarts the instance: the core stops, and a new one starts on the same stores, at the same
   * time; all it kept in memory is lost (holds, the messages each node sent, timers not kept in a
   * store). Telegram's chats stay as they are; a call still
   * delayed is answered first.
   */
  async restart(): Promise<void> {
    const at = this.now();
    await this.stopKit();
    await this.boot(at);
  }

  /** Stops the run and removes its stores. */
  async stop(): Promise<void> {
    await this.stopKit();
    this.remove();
  }

  /**
   * Waits for the bot to have done with what it was given: the updates fed, the calls they made,
   * and the timers due now. Each of a person's actions and `advance` wait so; a test waits so after
   * driving a plugin itself. Throws what an update's handling threw, as a handler's bug.
   */
  async settle(): Promise<void> {
    let quiet = 0;
    for (let round = 0; quiet < 3 && round < 10_000; round++) {
      const before = this.t.progress;
      this.kitNow?.clock.advanceTo(this.now());
      await new Promise<void>((r) => setImmediate(r));
      quiet = this.t.progress === before ? quiet + 1 : 0;
    }
    const failed = this.failures.splice(0);
    if (failed.length > 0) throw failed[0];
  }

  /** @internal Moves the clock as a person takes a moment before acting (`paceMs`). */
  async pace(): Promise<void> {
    const ms = this.o.paceMs ?? 2_000;
    if (ms > 0) await this.advance(ms);
  }

  /** @internal Feeds an update to the running bot, and waits for it to be done with. */
  async feed(update: Update): Promise<void> {
    const running = this.bots.at(-1);
    if (running === undefined) throw new Error('the bot does not run');
    this.t.progress++;
    void running.bot
      .handleUpdate(update)
      .catch((e: unknown) => void this.failures.push(e))
      .finally(() => this.t.progress++);
    await this.settle();
  }

  /** A core on the stores, at `start`, with the bot and the plugins under test, connected. */
  private async boot(start: number): Promise<void> {
    const ids = this.ids;
    const config = typeof this.o.config === 'function' ? this.o.config(ids) : (this.o.config ?? {});
    const own = (config[TELEGRAM_BOT] ?? {}) as Record<string, unknown>;
    const manifests = this.o.plugins.map((p) => parseManifest(p.manifest));
    const bot = telegramBotPlugin({
      bot: (token, warn) => this.made(createBot(token, warn)),
      sleep: (ms) => new Promise((r) => this.kit.clock.setTimeout(() => r(), ms)),
    });
    const kit = new DevKit({
      start,
      dataDir: this.dir,
      plugins: [bot, ...this.o.plugins],
      config: { ...config, [TELEGRAM_BOT]: { owner: Number(ids.owner), ...own } },
      graph: (d) => {
        const served = withChat(d, manifests);
        return this.o.graph === undefined ? served : this.o.graph(served, ids);
      },
      ...(this.o.settings === undefined ? {} : { settings: this.o.settings }),
      print: (line) => {
        this.lines.push(line);
        this.o.print?.(line);
      },
      record: (r) => void this.records.push(r),
      ...(this.o.logLevel === undefined ? {} : { logLevel: this.o.logLevel }),
    });
    this.kitNow = kit;
    await kit.start();
    await this.settle();
    if (kit.core.connector(TELEGRAM_BOT)?.status().state !== 'connected')
      throw new Error('the simulated bot did not connect');
  }

  /** A bot the plugin made: its polling simulated, its Bot API this simulator's. */
  private made(bot: Bot): Bot {
    let end: () => void = () => {};
    bot.api.config.use(
      (_prev, method, payload) =>
        this.t.call(method, (payload ?? {}) as Record<string, unknown>) as never
    );
    bot.start = () => new Promise<void>((r) => (end = r));
    bot.stop = () => {
      end();
      return Promise.resolve();
    };
    this.bots.push({ bot, stop: () => end() });
    return bot;
  }

  /** Stops the core, and answers the calls still delayed. */
  private async stopKit(): Promise<void> {
    const kit = this.kitNow;
    if (kit === undefined) return;
    await this.settle();
    // A call still delayed was on its way: Telegram answers it now.
    for (const done of [...this.t.delayed]) done();
    await this.settle();
    await kit.stop();
    for (const b of this.bots.splice(0)) b.stop();
    this.stoppedAt = kit.clock.now();
    this.kitNow = undefined;
  }

  private remove(): void {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}

/**
 * The simulator's default graph: for each node but the bot's, its commands served in every private
 * chat, and every chat-in input no edge binds reading every chat of the bot.
 */
function withChat(d: Graph, manifests: readonly Manifest[]): Graph {
  const edges: GraphEdge[] = [...d.edges];
  for (const node of d.nodes) {
    const m = manifests.find((x) => x.id === node.plugin);
    if (m === undefined || node.id === TELEGRAM_BOT) continue;
    const commands = Object.keys(m.interface?.commands ?? {});
    if (commands.length > 0 && !edges.some((e) => e.to === `${node.id}.commands`))
      edges.push({
        from: `${TELEGRAM_BOT}.commands`,
        to: `${node.id}.commands`,
        type: 'commands',
        privateChats: true,
      } as GraphEdge);
    for (const [port, input] of Object.entries(m.inputs))
      if (input.type === 'chat-in' && !edges.some((e) => e.to === `${node.id}.${port}`))
        edges.push({
          from: `${TELEGRAM_BOT}.chat`,
          to: `${node.id}.${port}`,
          type: 'chat-in',
          reads: '*',
        } as GraphEdge);
  }
  return { ...d, edges };
}
