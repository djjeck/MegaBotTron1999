/**
 * The messages a node has read (bot-os.md D232): those its chat-in edges delivered to it, live, by
 * account, chat and network id, for `READ_REACH_MS` and the latest `READ_REACH_MAX` of them. A
 * reaction to one of them reaches its chat without a chat-out edge naming it: the node received it,
 * so the chat is one it already hears. Kept in memory: a restart forgets them, and a message played
 * back from history (D83) is never one.
 */

/** How long a message read stays one a node may react to: a day. */
export const READ_REACH_MS = 24 * 3_600_000;
/** How many messages read a node keeps, at most, the oldest dropped first. */
export const READ_REACH_MAX = 5000;

/** What marks a message read: where it was said, and its network id. */
export interface ReadMessage {
  account: string;
  chat: string;
  id?: string | undefined;
  playback?: boolean | undefined;
}

export class ReadMarks {
  /** By key, when it was read; in the order read. */
  private readonly read = new Map<string, number>();

  private readonly now: () => number;

  constructor(now: () => number) {
    this.now = now;
  }

  private static key(account: string, chat: string, id: string): string {
    return JSON.stringify([account, chat, id]);
  }

  /** A message delivered to the node: kept, unless it has no id or was played back. */
  mark(m: ReadMessage): void {
    if (m.id === undefined || m.playback === true) return;
    const key = ReadMarks.key(m.account, m.chat, m.id);
    this.read.delete(key);
    this.read.set(key, this.now());
    this.prune();
  }

  /** Whether the node read message `id` of `chat` on `account`, within `READ_REACH_MS`. */
  has(account: string, chat: string, id: string): boolean {
    this.prune();
    return this.read.has(ReadMarks.key(account, chat, id));
  }

  /** How many it keeps now. */
  get size(): number {
    return this.read.size;
  }

  /** Drops the oldest past `READ_REACH_MAX`, and those read longer than `READ_REACH_MS` ago. */
  private prune(): void {
    const since = this.now() - READ_REACH_MS;
    for (const [key, t] of this.read) {
      if (this.read.size <= READ_REACH_MAX && t > since) break;
      this.read.delete(key);
    }
  }
}
