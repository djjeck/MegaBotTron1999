/**
 * Holds on a person's next message in a private chat (bot-os.md D237), one connector's: while one
 * stands, that person's next message there goes to the node that took it alone, before any other
 * reader and before the connector's commands. In memory only: a restart frees them all.
 */
import { type Inbound } from './connector.ts';

/** Whether `m` was said in `chat`, by its name or any of its aliases, without case (D90). */
const said = (m: Inbound, chat: string): boolean =>
  [m.chat, ...(m.aliases ?? [])].some((c) => c.toLowerCase() === chat.toLowerCase());

/** How long a hold may last, at most: an hour. */
export const HOLD_MAX_MS = 3_600_000;

/** A hold as a connector keeps it: who took it, where, on whom, and how it takes the message. */
export interface HoldRequest {
  /** The node that took it. */
  node: string;
  /** The private chat, by the name the connector gives it (a Telegram chat's id). */
  chat: string;
  /** The person, by the network's id (`Inbound.senderId`). */
  person: string;
  /**
   * The message held, handed to its node: true when taken, false to let it go as any message
   * goes (its node is down, its edge no longer hears it). The hold is over either way.
   */
  take(m: Inbound): boolean;
  /** Its node took the hold again: this one is over, without a message. */
  replaced?(): void;
}

export class Holds {
  private list: HoldRequest[] = [];

  /**
   * Keeps `h`: in place of its own node's hold on that person in that chat, which is told it is
   * `replaced`; refused (thrown) while another node's stands. The way to release it.
   */
  add(h: HoldRequest): () => void {
    const same = (x: HoldRequest): boolean =>
      x.person === h.person && x.chat.toLowerCase() === h.chat.toLowerCase();
    const other = this.list.find((x) => same(x) && x.node !== h.node);
    if (other !== undefined)
      throw new Error(`${other.node} holds the next message of ${h.person} in ${h.chat}`);
    const before = this.list.filter(same);
    this.list = [...this.list.filter((x) => !same(x)), h];
    for (const x of before) x.replaced?.();
    return () => {
      this.list = this.list.filter((x) => x !== h);
    };
  }

  /**
   * A message read: taken by the hold on its sender in its chat, if one stands and it is a live
   * message of a private chat (never history, nor the account's own), that hold then over. Whether
   * it was taken: the connector then delivers it to no one else and runs no command on it.
   */
  claim(m: Inbound): boolean {
    if (m.private !== true || m.playback || m.own === true || m.senderId === undefined)
      return false;
    const h = this.list.find((x) => x.person === m.senderId && said(m, x.chat));
    if (h === undefined) return false;
    this.list = this.list.filter((x) => x !== h);
    return h.take(m);
  }
}
