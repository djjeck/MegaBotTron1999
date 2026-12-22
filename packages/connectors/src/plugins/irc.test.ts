import {
  type BusEvent,
  type ChatInHandle,
  type ConnectorStatus,
  Core,
  fakeMedia,
  type Inbound,
  type Plugin,
  VirtualClock,
} from '@megabottron1999/core';
import fs from 'node:fs';
import type http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import { type IrcClientOptions } from '#src/transport/irc-client.ts';
import { type ChannelLine, type TransportEvents } from '#src/transport/transport.ts';
import { IRC_CONFIG, IRC_OPTIONS, loggedIn, ZNC_PASSWORD } from '#test/irc.ts';
import { readWarnings } from '#test/monitors.ts';
import { transportOver } from '#test/transport.ts';
import { healthServer, IrcConnector, ircPlugin } from './irc.ts';

/** An IRC connector on a fake client: what it was told, and its events to play. */
function fake() {
  const calls: string[] = [];
  let events: TransportEvents | undefined;
  let connected = true;
  const connector = new IrcConnector(IRC_OPTIONS, (e) => {
    events = e;
    return {
      start: () => calls.push('start'),
      say: (text) => {
        calls.push(`say ${text}`);
        return connected;
      },
      stop: () => calls.push('stop'),
    };
  });
  return {
    connector,
    calls,
    events: () => events as TransportEvents,
    disconnect: () => {
      connected = false;
    },
  };
}

const line = (text: string, playback = false): ChannelLine => ({
  nick: 'GameBot',
  text,
  time: 1000,
  playback,
});

describe('IrcConnector', () => {
  it('is one account, connected once however often started', () => {
    const f = fake();
    expect(f.connector.account).toBe('irc:alice');
    expect(f.connector.network).toBe('irc');
    f.connector.start();
    f.connector.start();
    f.connector.stop();
    f.connector.stop();
    f.connector.start();
    expect(f.calls).toEqual(['start', 'stop', 'start']);
  });

  it('hands out the channel’s lines as messages of its account, and its statuses', () => {
    const f = fake();
    const seen: Inbound[] = [];
    const statuses: ConnectorStatus[] = [];
    f.connector.onMessage((m) => seen.push(m));
    const stop = f.connector.onStatus((s) => statuses.push(s));
    expect(f.connector.status()).toEqual({ state: 'closed', phase: 'closed' });
    f.events().status('connecting');
    f.events().status('registered');
    f.events().status('joined');
    f.events().line(line('hello', true));
    stop();
    f.events().status('closed', 'ECONNRESET');
    expect(statuses).toEqual([
      { state: 'connecting', phase: 'connecting' },
      { state: 'connecting', phase: 'registered' },
      { state: 'connected', phase: 'joined' },
    ]);
    expect(f.connector.status()).toEqual({
      state: 'closed',
      phase: 'closed',
      detail: 'ECONNRESET',
    });
    expect(seen).toEqual([
      {
        account: 'irc:alice',
        network: 'irc',
        chat: '#lobby',
        senderUsername: 'GameBot',
        text: 'hello',
        time: 1000,
        playback: true,
      },
    ]);
  });

  it('offers its channel as its one surface, with its last line', async () => {
    const f = fake();
    const ch = IRC_OPTIONS.channel;
    expect(await f.connector.surfaces()).toEqual([{ id: ch, title: ch, kind: 'group' }]);
    f.events().line(line('hi', true));
    expect(await f.connector.surfaces({ search: ch.slice(1, 3).toUpperCase() })).toEqual([
      { id: ch, title: ch, kind: 'group', lastActive: 1000 },
    ]);
    expect(await f.connector.surfaces({ search: 'nowhere' })).toEqual([]);
  });

  it('sends only to its channel, and says when it cannot', () => {
    const f = fake();
    expect(f.connector.send('#LOBBY', '!profile')).toBe(true);
    expect(f.connector.send('#other', '!profile')).toBe(false);
    f.disconnect();
    expect(f.connector.send('#lobby', '!house')).toBe(false);
    expect(f.calls).toEqual(['say !profile', 'say !house']);
  });

  it('delivers to its channel, and refuses any other chat with why (D95)', async () => {
    const f = fake();
    await expect(f.connector.deliver('#lobby', 'hi')).resolves.toEqual({});
    await expect(f.connector.deliver('alice', 'hi')).rejects.toThrow(
      'it sends only to its channel #lobby, not alice'
    );
    // No formatting on IRC: Markdown as written, HTML as the text it shows (D164).
    await f.connector.deliver('#lobby', '**a**', { format: 'markdown' });
    await f.connector.deliver('#lobby', '<u>b</u> &lt;3', { format: 'html' });
    expect(f.calls.slice(-2)).toEqual(['say **a**', 'say b <3']);
    // No replies on IRC (D208): a reply goes as a plain line.
    await f.connector.deliver('#lobby', 'done', { replyTo: '12' });
    expect(f.calls.at(-1)).toBe('say done');
    f.disconnect();
    await expect(f.connector.deliver('#lobby', 'hi')).rejects.toThrow('not connected');
  });

  it('makes a real IRC client by default, which does not connect until started', () => {
    expect(new IrcConnector(IRC_OPTIONS).status().state).toBe('closed');
  });
});

describe('the irc plugin in the core', () => {
  it('makes its connector from its configuration, started and stopped with the core', async () => {
    const calls: string[] = [];
    const given: IrcClientOptions[] = [];
    let got: unknown;
    const reader: Plugin = {
      manifest: {
        id: 'reader',
        kinds: ['parser'],
        description: 'reads irc',
        inputs: { irc: { type: 'chat-in', bind: { node: 'irc', reads: ['#lobby'] } } },
      },
      create: (ctx) => {
        got = ctx.connector('irc');
        expect(() => ctx.connector('other')).toThrow('reader has no reach on other');
        return {};
      },
    };
    const core = new Core({
      clock: new VirtualClock(),
      config: { irc: { ...IRC_CONFIG, unansweredAtBy: { '/inventory': 3 } } },
      dataDir: loggedIn(),
    });
    core.register(
      ircPlugin({
        nick: 'alice',
        client: (options) => {
          given.push(options);
          return {
            start: () => calls.push('start'),
            say: () => true,
            stop: () => calls.push('stop'),
          };
        },
      }),
      reader
    );
    await core.start();
    expect(calls).toEqual(['start']);
    expect(given[0]).toMatchObject({
      host: 'znc',
      password: ZNC_PASSWORD,
      channel: '#lobby',
    });
    expect(Object.keys(got as object).sort()).toEqual([
      'account',
      // A message's buttons removed (D237), which the outbox refuses for IRC, which has none.
      'clearButtons',
      // A message deleted from a private chat (D254), which the outbox refuses for IRC.
      'deleteMessage',
      // A message's text edited (D239), which the outbox refuses for IRC, which cannot edit.
      'editMessage',
      // A hold on a person's next message (D237), which IRC refuses: its messages have no ids.
      'hold',
      'network',
      // Every connector's handle offers deletions (D158) and edits (D144); IRC never has either.
      'onDelete',
      'onEdit',
      'onMessage',
      'onRename',
      'onStatus',
      'person',
      // A reaction to a message read (D232), which the outbox refuses for IRC (D231).
      'react',
      // A message delivered earlier, read again as it was (D248).
      'readAgain',
      'reads',
      // A reply to a message read (D233), which IRC's messages, with no ids, never allow.
      'reply',
      'self',
      'selfId',
      'status',
    ]);
    expect((got as { self(): string }).self()).toBe('alice');
    // IRC has no ids (D167), so no one in its directory either.
    expect((got as { selfId(): string | undefined }).selfId()).toBeUndefined();
    expect((got as { person(x: string): unknown }).person('alice')).toBeUndefined();
    // An IRC message has no id: a reply to one names no message, and is refused (D233).
    await expect(
      (got as ChatInHandle).reply({ chat: '#lobby', id: undefined }, 'noted')
    ).resolves.toMatchObject({
      outcome: 'refused',
      reason: 'a reply names the message it answers',
    });
    // And so is a photo reply (D251), which IRC could not send anyway: it has no photos.
    await expect(
      (got as ChatInHandle).reply({ chat: '#lobby', id: undefined }, { photo: fakeMedia() })
    ).resolves.toMatchObject({
      outcome: 'refused',
      reason: 'a reply names the message it answers',
    });
    const connector = core.connector('irc');
    expect(connector?.account).toBe('irc:alice');
    expect(connector?.limits).toEqual({
      minIntervalMs: 3000,
      maxPerHour: 60,
      commandIntervalMs: 0,
      unansweredAt: 10,
      unansweredAtBy: { '/inventory': 3 },
    });
    expect(core.connector('reader')).toBeUndefined();
    expect(core.connector('nobody')).toBeUndefined();
    await core.stop();
    expect(calls).toEqual(['start', 'stop']);
  });

  it('fails the start for a bad configuration, naming the plugin and the key', async () => {
    const core = new Core({
      clock: new VirtualClock(),
      config: { irc: { ...IRC_CONFIG, port: 0, channel: 'lobby' } },
      dataDir: loggedIn(),
    });
    core.register(ircPlugin({ nick: 'alice' }));
    await expect(core.start()).rejects.toThrow(
      /^plugin irc: config port: .*\nplugin irc: config channel: expected a channel, such as #lobby$/su
    );
  });

  it('monitors its channel: the check warns of an edge reading another (D89)', () => {
    const plugin = ircPlugin({ nick: 'alice' });
    expect(readWarnings(plugin, IRC_CONFIG, [IRC_CONFIG.channel.toUpperCase()])).toEqual([]);
    expect(readWarnings(plugin, IRC_CONFIG, ['#games'])).toEqual([
      `node quest: input port chat reads #games, which conn does not monitor (its channel: ${IRC_CONFIG.channel}) (edge conn → quest.chat)`,
    ]);
  });

  it('runs on its node’s account, from its config alone', async () => {
    const core = new Core({
      clock: new VirtualClock(),
      dataDir: loggedIn('net'),
      graph: {
        version: 2,
        nodes: [{ id: 'net', plugin: 'irc', account: 'irc:bob', config: IRC_CONFIG }],
        edges: [],
      },
    });
    core.register(
      ircPlugin({ client: () => ({ start: () => {}, stop: () => {}, say: () => true }) })
    );
    await core.start();
    expect(core.connector('net')?.account).toBe('irc:bob');
    expect(core.available()[0]).toMatchObject({ id: 'irc' });
    await core.stop();
  });

  it('makes a real IRC client without one given, which connects only once started', async () => {
    const core = new Core({
      clock: new VirtualClock(),
      config: { irc: IRC_CONFIG },
      dataDir: loggedIn(),
    });
    core.register(ircPlugin({ nick: 'alice' }));
    core.load();
    expect(core.status()).toEqual([{ id: 'irc', state: 'registered' }]);
  });
});

describe('transportOver', () => {
  it('gives the client the lines of one chat and the statuses, and says through the connector', () => {
    const f = fake();
    const lines: ChannelLine[] = [];
    const statuses: [string, string | undefined][] = [];
    f.connector.start();
    f.events().status('connecting');
    const transport = transportOver(
      f.connector,
      '#lobby'
    )({
      line: (l) => lines.push(l),
      status: (s, d) => statuses.push([s, d]),
    });
    transport.start();
    f.events().status('joined');
    f.events().line(line('in the channel'));
    expect(transport.say('!profile')).toBe(true);
    transport.stop();
    f.events().line(line('after stop'));
    expect(statuses).toEqual([
      ['connecting', undefined],
      ['joined', undefined],
    ]);
    expect(lines.map((l) => l.text)).toEqual(['in the channel']);
    expect(f.calls).toContain('say !profile');
  });

  it('replays no status while closed, and keeps to its chat', () => {
    const f = fake();
    const lines: string[] = [];
    const statuses: string[] = [];
    const transport = transportOver(
      f.connector,
      '#elsewhere'
    )({
      line: (l) => lines.push(l.text),
      status: (s) => statuses.push(s),
    });
    transport.start();
    f.events().line(line('in #lobby'));
    expect(statuses).toEqual([]);
    expect(lines).toEqual([]);
  });
});

describe('the irc plugin’s login (D189)', () => {
  it('runs needing a login without a password, takes one checked with ZNC, and connects on it', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'irc-'));
    onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
    const checked: IrcClientOptions[] = [];
    const given: IrcClientOptions[] = [];
    const plugin = () =>
      ircPlugin({
        nick: 'alice',
        client: (options) => (given.push(options), { start() {}, stop() {}, say: () => true }),
        check: (options) => (checked.push(options), Promise.resolve()),
      });
    const first = new Core({
      clock: new VirtualClock(),
      config: { irc: IRC_CONFIG },
      dataDir: dir,
    });
    first.register(plugin());
    await first.start();
    expect(first.connector('irc')?.status()).toMatchObject({ phase: 'needs login' });
    expect(given).toEqual([]);
    expect(first.controls.login('irc')).toMatchObject({
      value: { status: 'needed', as: 'alice/ExampleNet' },
    });
    expect(
      await first.controls.loginAct('irc', 'password', { password: ZNC_PASSWORD })
    ).toMatchObject({ value: { status: 'done', restart: true } });
    expect(checked[0]).toMatchObject({ host: 'znc', zncUser: 'alice', password: ZNC_PASSWORD });
    await first.stop();
    // Kept, it is what the next start connects with.
    const second = new Core({
      clock: new VirtualClock(),
      config: { irc: IRC_CONFIG },
      dataDir: dir,
    });
    second.register(plugin());
    await second.start();
    expect(given[0]).toMatchObject({ password: ZNC_PASSWORD, channel: '#lobby' });
    expect(second.controls.login('irc')).toMatchObject({
      value: { status: 'done', source: 'store' },
    });
    await second.stop();
  });
});
describe('healthServer', () => {
  let server: http.Server | undefined;
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  it('answers 200 while connected, 503 when not, 404 elsewhere', async () => {
    const health = { connected: false };
    server = healthServer(() => health);
    await new Promise<void>((r) => server?.listen(0, '127.0.0.1', r));
    const { port } = server.address() as { port: number };
    const get = (p: string) => fetch(`http://127.0.0.1:${port}${p}`);
    expect((await get('/health')).status).toBe(503);
    health.connected = true;
    const ok = await get('/health');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ connected: true });
    expect((await get('/')).status).toBe(404);
  });
});

describe('the irc plugin’s records and health', () => {
  it('logs every line and step as irc.*, prints the steps, and serves the health', async () => {
    let events: TransportEvents | undefined;
    const records: BusEvent[] = [];
    const lines: string[] = [];
    const core = new Core({
      clock: new VirtualClock(),
      config: { irc: { ...IRC_CONFIG, healthPort: 0 } },
      dataDir: loggedIn(),
      record: (r) => records.push(r as BusEvent),
      print: (l) => lines.push(l),
      validateEvents: true,
    });
    core.register(
      ircPlugin({
        nick: 'alice',
        client: (_options, e) => {
          events = e;
          return { start: () => e.status('connecting'), say: () => true, stop() {} };
        },
      })
    );
    await core.start();
    events?.status('joined');
    events?.line(line('played back', true));
    events?.line({ ...line('live'), time: 2000 });
    events?.status('closed', 'ECONNRESET');
    expect(records.filter((r) => r.type.startsWith('irc.'))).toEqual([
      { type: 'irc.status', t: 0, instance: 'irc', status: 'connecting' },
      { type: 'irc.status', t: 0, instance: 'irc', status: 'joined' },
      {
        type: 'irc.line',
        t: 1000,
        instance: 'irc',
        nick: 'GameBot',
        text: 'played back',
        playback: true,
      },
      {
        type: 'irc.line',
        t: 2000,
        instance: 'irc',
        nick: 'GameBot',
        text: 'live',
        playback: false,
      },
      { type: 'irc.status', t: 0, instance: 'irc', status: 'closed', detail: 'ECONNRESET' },
    ]);
    expect(lines).toEqual(['irc: connecting', 'irc: joined', 'irc: closed (ECONNRESET)']);
    await core.stop();
  });
});
