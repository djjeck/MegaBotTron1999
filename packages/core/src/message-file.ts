/**
 * A message's file, fetched on demand (docs/bot-os.md D255, docs/bot-os-api.md §4.5): the action
 * `file({ chat, message })` that a connector plugin offers on its interface, beside `photo` (D151)
 * and used alike, when its connector can fetch one (`Connector.file`, both Telegram connectors).
 * An interface input with the member `actions.file` reaches it: the edge is the permission (P6,
 * P17). Nothing is downloaded with a message (D82).
 *
 * The action never throws: it answers the file, whole, as `media`, `null` for a message without
 * one, or why not, with a `reason` that tells a file gone for good from one to ask again. It has no
 * size limit of its own: the network's, where it has one, is the reason `too-large`.
 */
import { z } from 'zod';
import { type Connector } from './connector.ts';
import { mediaSchema, type MessageFile, sniffMime } from './media.ts';
import { type PhotoRequest } from './message-photo.ts';
import { type ActionCall } from './plugin.ts';

/**
 * Why a file is not answered (D255):
 * - `gone`: the message is not there, or its file has expired: asking again does not help;
 * - `unsupported`: this connector has no way to it (a bot, a message it did not keep);
 * - `too-large`: more than the network lets the account download (`limit`, and `size` when known);
 * - `refused`: the request itself (its shape, a chat not monitored, not a message's id);
 * - `retry`: anything else (not connected, a flood wait, a failed download): nothing says that the
 *   file is gone, so ask again later, after `retryAfterMs` where the network says.
 */
export const FILE_REASONS = ['gone', 'unsupported', 'too-large', 'refused', 'retry'] as const;
export type FileReason = (typeof FILE_REASONS)[number];

/** What a refusal adds to its reason: sizes in bytes, a wait in ms. */
export interface FileRefusalDetails {
  size?: number;
  limit?: number;
  retryAfterMs?: number;
}

/** What `file` answers: a `MediaResult` (D153) whose media is a `MessageFile`, a refusal its reason. */
export type FileResult =
  | { ok: true; media: MessageFile | null }
  | ({ ok: false; error: string; reason: FileReason } & FileRefusalDetails);

/** A `FileResult`'s schema. */
export const fileResultSchema = z.union([
  z.object({
    ok: z.literal(true),
    media: mediaSchema
      .extend({ size: z.number().int().nonnegative(), name: z.string().optional() })
      .meta({ media: {} })
      .nullable(),
  }),
  z.object({
    ok: z.literal(false),
    error: z.string(),
    reason: z.enum(FILE_REASONS),
    size: z.number().nonnegative().optional(),
    limit: z.number().nonnegative().optional(),
    retryAfterMs: z.number().nonnegative().optional(),
  }),
]);

/** What `file` asks, as `photo` does: the chat, by any of its names, and the message's id. */
export type FileRequest = PhotoRequest;

/** The action, as a plugin calls it through its interface input. */
export type FetchFile = (request: FileRequest, call?: ActionCall) => Promise<FileResult>;

/** The action's entry in a connector plugin's manifest (`interface.actions.file`). */
export const FILE_ACTION = {
  help: 'Fetches the file of a message, in a chat it monitors (a document, audio, a voice note, a video, an animation, a sticker): its bytes, its name, its type and its size; null when the message has none',
  input: z.object({ chat: z.string().min(1), message: z.string().min(1) }),
  output: fileResultSchema,
};

/** What a connector's `file` rejects with to give the reason; any other error is a `retry`. */
export class FileRefusal extends Error {
  readonly reason: FileReason;
  readonly details: FileRefusalDetails;
  constructor(reason: FileReason, message: string, details: FileRefusalDetails = {}) {
    super(message);
    this.reason = reason;
    this.details = details;
  }
}

/**
 * A `MessageFile` from its bytes and what the network states of it (D255): its type as stated, in
 * lower case and without parameters, else read from the bytes (`sniffMime`), else
 * `application/octet-stream`; its size the bytes'; its pixels where both are stated.
 */
export function messageFile(
  data: Uint8Array,
  stated: {
    name?: string | undefined;
    mime?: string | undefined;
    width?: number | undefined;
    height?: number | undefined;
  } = {}
): MessageFile {
  const { name, width, height } = stated;
  const mime = mediaSchema.shape.mime.safeParse(stated.mime?.split(';')[0]?.trim().toLowerCase());
  const pixels = mediaSchema.pick({ width: true, height: true }).safeParse({ width, height });
  return {
    data,
    mime: mime.success ? mime.data : (sniffMime(data) ?? 'application/octet-stream'),
    size: data.byteLength,
    ...(name === undefined ? {} : { name }),
    ...(pixels.success && width !== undefined && height !== undefined ? { width, height } : {}),
  };
}

/**
 * The action `file` of a connector (`connector.file`), for its plugin's interface: the request
 * checked, any failure answered with its reason, never thrown. Without a connector (a node needing
 * a login) every request is a `retry`. Each call is logged (`log`) with its caller, the chat, the
 * message and the bytes' count, never the bytes nor the file's name.
 */
export function fileAction(
  connector: Pick<Connector, 'file' | 'account'> | undefined,
  log: (line: string) => void = () => {}
): FetchFile {
  return async (request, call) => {
    const r = FILE_ACTION.input.safeParse(request);
    if (!r.success)
      return { ok: false, reason: 'refused', error: 'a file request is { chat, message }' };
    const { chat, message } = r.data;
    const answer = (result: FileResult): FileResult => {
      const what = !result.ok
        ? `${result.reason}: ${result.error}`
        : result.media === null
          ? 'none'
          : `${result.media.size} bytes`;
      log(`file of message ${message} in ${chat}, for ${call?.node ?? '(owner)'}: ${what}`);
      return result;
    };
    if (connector === undefined)
      return answer({ ok: false, reason: 'retry', error: 'not logged in' });
    if (connector.file === undefined)
      return answer({
        ok: false,
        reason: 'unsupported',
        error: `${connector.account} cannot fetch a message's file`,
      });
    try {
      return answer({ ok: true, media: await connector.file(chat, message) });
    } catch (e) {
      if (e instanceof FileRefusal)
        return answer({ ok: false, reason: e.reason, error: e.message, ...e.details });
      return answer({
        ok: false,
        reason: 'retry',
        error: e instanceof Error ? e.message : String(e),
      });
    }
  };
}
