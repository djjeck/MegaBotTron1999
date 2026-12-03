/**
 * A reaction through the outbox (bot-os.md D231): sent, queued and delivered as a photo is, through
 * the same checks but a command's; its emoji checked, a network's refusal reported, never retried,
 * and logged by its label.
 */
import { describe, expect, it } from 'vitest';
import { VirtualClock } from './clock.ts';
import { type Connector, ConnectorBase } from './connector.ts';
import { FakeConnector } from './devkit.ts';
import { type Notice } from './notices.ts';
import {
  FloodWait,
  Outbox,
  type QueueRecord,
  REACTION_MAX,
  reactionLabel,
  reactionRefusal,
  type SenderPolicy,
  type SendFailedRecord,
  type SendRecord,
  unreachableHint,
} from './outbox.ts';

/** A connector whose reactions answer later, as Telegram's do; with no `react` if `none`. */
class ReactConnector extends ConnectorBase implements Connector {
  calls: { chat: string; message: string; emoji: string | null }[] = [];
  texts: string[] = [];
  answers: (() => Promise<void>)[] = [];
  react?: NonNullable<Connector['react']>;
  constructor(none = false) {
    super('test:me', 'test');
    this.changed({ state: 'connected', phase: 'up' });
    if (!none)
      this.react = (chat, message, emoji) => {
        this.calls.push({ chat, message, emoji });
        return (this.answers.shift() ?? (() => Promise.resolve()))();
      };
  }
  send(chat: string, text: string): boolean {
    this.texts.push(`${chat} ${text}`);
    return true;
  }
  down(): void {
    this.changed({ state: 'connecting', phase: 'retry' });
  }
}

function setup(
  o: {
    policy?: SenderPolicy;
    connector?: ReactConnector | null;
    watch?: boolean;
    quiet?: boolean;
  } = {}
) {
  const clock = new VirtualClock(0);
  const connector = o.connector === undefined ? new ReactConnector() : o.connector;
  const records: SendRecord[] = [];
  const failed: SendFailedRecord[] = [];
  const queue: QueueRecord[] = [];
  const notices: Omit<Notice, 't'>[] = [];
  const expected: string[] = [];
  const outbox = new Outbox({
    account: 'test:me',
    connector: () => connector ?? undefined,
    limits: () => ({ minIntervalMs: 3000, maxPerHour: 10, unansweredAt: 1 }),
    clock,
    policy: () => o.policy ?? {},
    record: (r) =>
      r.type === 'core.send'
        ? void records.push(r)
        : r.type === 'core.queue'
          ? void queue.push(r)
          : void failed.push(r),
    notice: (n) => void notices.push(n),
    ...(o.quiet === true ? { quiet: () => true } : {}),
    ...(o.watch === true
      ? {
          watch: () => true,
          expects: (_chat: string, command: string) => (expected.push(command), 60_000),
        }
      : {}),
  });
  return { clock, connector, records, failed, queue, notices, expected, outbox, p: outbox.as('p') };
}

describe('a reaction, as a value (D231)', () => {
  it('is one emoji on a named message, or null to clear', () => {
    expect(reactionRefusal({ react: '✅', message: '42' })).toBeUndefined();
    expect(reactionRefusal({ react: '👍🏽', message: '42' })).toBeUndefined();
    expect(reactionRefusal({ react: '👨‍👩‍👧‍👦', message: '42' })).toBeUndefined();
    expect(reactionRefusal({ react: null, message: '42' })).toBeUndefined();
    expect(reactionRefusal({ react: '✅', message: ' ' })).toBe(
      'a reaction names the message it goes on'
    );
    expect(reactionRefusal({ react: '', message: '42' })).toBe(
      'a reaction is one emoji; null clears it'
    );
    expect(reactionRefusal({ react: 'ok ok', message: '42' })).toBe(
      'a reaction is one emoji, not "ok ok"'
    );
    expect(reactionRefusal({ react: 'x'.repeat(REACTION_MAX + 1), message: '42' })).toMatch(
      /^a reaction is one emoji, not/u
    );
  });

  it('is labelled by its emoji and message', () => {
    expect(reactionLabel({ react: '✅', message: '42' })).toBe('[reaction ✅ to 42]');
    expect(reactionLabel({ react: null, message: '42' })).toBe('[reaction cleared on 42]');
  });

  it('tells a refused reaction in the owner’s words', () => {
    expect(unreachableHint('Bad Request: REACTION_INVALID')).toMatch(
      /does not allow this reaction/u
    );
    expect(unreachableHint('Bad Request: message to react not found')).toBe(
      'the message to react to is gone, or is not in that chat'
    );
  });
});

describe('a reaction through the outbox (D231)', () => {
  it('delivers it and logs it by its label and message', async () => {
    const { p, connector, records } = setup();
    const r = await p.deliver('#lobby', { react: '✅', message: '42' }, { origin: 'judge' });
    expect(r).toEqual({ text: '[reaction ✅ to 42]', outcome: 'sent' });
    expect(connector?.calls).toEqual([{ chat: '#lobby', message: '42', emoji: '✅' }]);
    expect(records).toEqual([
      expect.objectContaining({
        type: 'core.send',
        chat: '#lobby',
        text: '[reaction ✅ to 42]',
        outcome: 'sent',
        origin: 'judge',
        mode: 'live',
        message: '42',
      }),
    ]);
  });

  it('clears one with null, sent now', () => {
    const { p, connector, records } = setup();
    expect(p.send('#lobby', { react: null, message: '42' })).toEqual({
      text: '[reaction cleared on 42]',
      outcome: 'sent',
    });
    expect(connector?.calls).toEqual([{ chat: '#lobby', message: '42', emoji: null }]);
    expect(connector?.texts).toEqual([]);
    expect(records.at(-1)).toMatchObject({ message: '42' });
  });

  it('queues it within the pace, never coalesced, with no command interval or watchdog', async () => {
    const { p, outbox, connector, clock, expected } = setup({ watch: true });
    const a = p.enqueue('#lobby', { react: '✅', message: '42' });
    const b = outbox.as('q').enqueue('#lobby', { react: '✅', message: '42' });
    // The first went at once; the same reaction of another node waits its own turn.
    expect(outbox.waiting).toBe(1);
    expect(outbox.pending()[0]).toMatchObject({
      command: '',
      intervalS: 0,
      nodes: [{ plugin: 'q' }],
    });
    await expect(a).resolves.toEqual({ text: '[reaction ✅ to 42]', outcome: 'sent' });
    expect(connector?.calls).toHaveLength(1);
    clock.advance(3000);
    await expect(b).resolves.toMatchObject({ outcome: 'sent' });
    expect(connector?.calls).toHaveLength(2);
    // No answer waited for, so nothing a watchdog counts.
    expect(expected).toEqual([]);
  });

  it('passes an edge to its chat whatever its commands, as it runs none', () => {
    const { p } = setup({ policy: { reach: { sends: ['#lobby'], commands: ['/look'] } } });
    expect(p.send('#lobby', { react: '✅', message: '42' }).outcome).toBe('sent');
    expect(p.send('#other', { react: '✅', message: '42' })).toMatchObject({
      outcome: 'refused',
      reason: 'p does not send to #other',
    });
  });

  it('goes as a dry run through a dry-run edge, counted and never sent', async () => {
    const { p, connector, records, clock } = setup({
      policy: { reach: { sends: ['#lobby'], dryRun: true } },
    });
    expect(p.mode()).toBe('dry-run');
    await expect(p.deliver('#lobby', { react: '✅', message: '42' })).resolves.toEqual({
      text: '[reaction ✅ to 42]',
      outcome: 'dry-run',
    });
    expect(records.at(-1)).toMatchObject({ mode: 'dry-run', outcome: 'dry-run' });
    // Counted in the pace.
    expect(p.send('#lobby', { react: '✅', message: '43' })).toMatchObject({ reason: 'too soon' });
    clock.advance(3000);
    await expect(p.enqueue('#lobby', { react: null, message: '42' })).resolves.toMatchObject({
      outcome: 'dry-run',
    });
    expect(connector?.calls).toEqual([]);
  });

  it('is refused for a stopped node, and for what is not one emoji', () => {
    const stopped = setup({ policy: { held: 'stopped: by the owner' } });
    expect(stopped.p.send('#lobby', { react: '✅', message: '42' })).toMatchObject({
      outcome: 'refused',
      reason: 'stopped: by the owner',
    });
    const { p, connector } = setup();
    expect(p.send('#lobby', { react: 'nice one', message: '42' })).toMatchObject({
      outcome: 'refused',
      reason: 'a reaction is one emoji, not "nice one"',
    });
    expect(connector?.calls).toEqual([]);
  });

  it('is refused by a connector that cannot react, now, queued or delivered', async () => {
    const { p, records } = setup({ connector: new ReactConnector(true) });
    const why = 'test:me cannot react to messages: its network has no reactions';
    expect(p.send('#lobby', { react: '✅', message: '42' })).toMatchObject({ reason: why });
    await expect(p.enqueue('#lobby', { react: '✅', message: '42' })).resolves.toMatchObject({
      outcome: 'refused',
      reason: why,
    });
    await expect(p.deliver('#lobby', { react: '✅', message: '42' })).resolves.toMatchObject({
      reason: why,
    });
    expect(records.every((r) => r.outcome === 'refused')).toBe(true);
  });

  it('is refused while no connector runs', async () => {
    const { p } = setup({ connector: null });
    await expect(p.deliver('#lobby', { react: '✅', message: '42' })).resolves.toMatchObject({
      outcome: 'refused',
      reason: 'not connected',
    });
    expect(p.send('#lobby', { react: '✅', message: '42' })).toMatchObject({
      reason: 'not connected',
    });
  });

  it('is refused while the connector is not connected', async () => {
    const { p, connector } = setup();
    connector?.down();
    await expect(p.deliver('#lobby', { react: '✅', message: '42' })).resolves.toMatchObject({
      reason: 'not connected',
    });
    expect(p.send('#lobby', { react: '✅', message: '42' })).toMatchObject({
      reason: 'not connected',
    });
  });

  it('reports a network refusal as a failed send, raised once and never retried', async () => {
    const { p, connector, failed, notices, records } = setup();
    connector?.answers.push(() => Promise.reject(new Error('Bad Request: REACTION_INVALID')));
    const r = await p.deliver('#lobby', { react: '🦄', message: '42' });
    expect(r).toEqual({
      text: '[reaction 🦄 to 42]',
      outcome: 'failed',
      reason: 'Bad Request: REACTION_INVALID',
    });
    expect(failed).toEqual([
      expect.objectContaining({
        type: 'core.send-failed',
        text: '[reaction 🦄 to 42]',
        plugins: ['p'],
      }),
    ]);
    expect(notices).toEqual([expect.objectContaining({ kind: 'unreachable', node: 'p' })]);
    expect(records.at(-1)).toMatchObject({ outcome: 'failed' });
    expect(connector?.calls).toHaveLength(1);
  });

  it('settles a queued reaction the network refuses as failed', async () => {
    const { p, connector, failed } = setup({ quiet: true });
    connector?.answers.push(() => Promise.reject(new Error('Bad Request: REACTION_INVALID')));
    await expect(p.enqueue('#lobby', { react: '🦄', message: '42' })).resolves.toMatchObject({
      outcome: 'failed',
      reason: 'Bad Request: REACTION_INVALID',
    });
    expect(failed).toHaveLength(1);
    expect(connector?.calls).toHaveLength(1);
  });

  it('holds the account on a flood wait', async () => {
    const { p, connector } = setup();
    connector?.answers.push(() => Promise.reject(new FloodWait(30_000)));
    await expect(p.deliver('#lobby', { react: '✅', message: '42' })).resolves.toMatchObject({
      outcome: 'refused',
      reason: 'flood wait of 30 s',
    });
    expect(p.send('#lobby', { react: '✅', message: '43' })).toMatchObject({
      reason: 'flood wait, 30 s more',
    });
  });
});

describe('a reaction through the dev kit (D231)', () => {
  it('keeps it in sent, and has none with noReactions', async () => {
    const fake = new FakeConnector({ account: 'test:me' });
    fake.open();
    await fake.react?.('#lobby', '42', '✅');
    await fake.react?.('#lobby', '42', null);
    expect(fake.sent).toEqual([
      { chat: '#lobby', text: '✅', reactedTo: '42' },
      { chat: '#lobby', text: '', reactedTo: '42' },
    ]);
    const refusing = new FakeConnector({ account: 'test:me', onSend: () => false });
    await expect(refusing.react?.('#lobby', '42', '✅')).rejects.toThrow('not sent');
    expect(new FakeConnector({ account: 'irc:me', noReactions: true }).react).toBeUndefined();
  });
});
