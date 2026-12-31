import { describe, expect, it } from 'vitest';
import { DevKit, FakeConnector, fakeConnectorPlugin } from './devkit.ts';
import { type MediaResult } from './media.ts';
import {
  type FetchFile,
  fileAction,
  FileRefusal,
  type FileResult,
  fileResultSchema,
  messageFile,
} from './message-file.ts';
import { definePlugin } from './plugin.ts';

const SCRIPT = new TextEncoder().encode('export const answer = 42;\n');
const FILE = messageFile(SCRIPT, { name: 'answer.ts', mime: 'video/mp2t' });

describe('messageFile', () => {
  it('keeps the name, the type as stated and the size of the bytes', () => {
    expect(FILE).toEqual({
      data: SCRIPT,
      name: 'answer.ts',
      mime: 'video/mp2t',
      size: SCRIPT.byteLength,
    });
    expect(messageFile(SCRIPT, { mime: 'Text/Plain; charset=utf-8' }).mime).toBe('text/plain');
  });

  it('reads the type from the bytes when none is stated, or not one', () => {
    const pdf = new TextEncoder().encode('%PDF-1.7\n');
    expect(messageFile(pdf).mime).toBe('application/pdf');
    expect(messageFile(pdf, { mime: 'nonsense' }).mime).toBe('application/pdf');
    expect(messageFile(SCRIPT, { mime: '' }).mime).toBe('application/octet-stream');
  });

  it('has its pixels only where both are stated', () => {
    expect(messageFile(SCRIPT, { width: 320, height: 240 })).toMatchObject({
      width: 320,
      height: 240,
    });
    expect(messageFile(SCRIPT, { width: 320 })).not.toHaveProperty('width');
    expect(messageFile(SCRIPT, { width: 0, height: 0 })).not.toHaveProperty('width');
  });
});

describe('fileAction', () => {
  it('answers the file, none, or why not with its reason, logging neither bytes nor name', async () => {
    const logs: string[] = [];
    const answers: Record<string, () => Promise<typeof FILE | null>> = {
      '1': () => Promise.resolve(FILE),
      '2': () => Promise.resolve(null),
      '3': () => Promise.reject(new FileRefusal('gone', 'no message 3 in #lobby')),
      '4': () =>
        Promise.reject(new FileRefusal('too-large', 'too big', { size: 30_000_000, limit: 20 })),
      '5': () => Promise.reject(new Error('HTTP 502')),
      '6': () => Promise.reject('odd'),
    };
    const act = fileAction(
      { account: 'telegram:alice', file: (_c, m) => (answers[m] as () => Promise<null>)() },
      (l) => logs.push(l)
    );
    const ask = (message: string) => act({ chat: '#lobby', message });
    const got: MediaResult = await act({ chat: '#lobby', message: '1' }, { node: 'librarian' });
    expect(got).toEqual({ ok: true, media: FILE });
    expect(await ask('2')).toEqual({ ok: true, media: null });
    expect(await ask('3')).toEqual({ ok: false, reason: 'gone', error: 'no message 3 in #lobby' });
    expect(await ask('4')).toEqual({
      ok: false,
      reason: 'too-large',
      error: 'too big',
      size: 30_000_000,
      limit: 20,
    });
    // Whatever says nothing of the file being gone is to be asked again.
    expect(await ask('5')).toEqual({ ok: false, reason: 'retry', error: 'HTTP 502' });
    expect(await ask('6')).toEqual({ ok: false, reason: 'retry', error: 'odd' });
    expect(await act({ chat: '#lobby' } as never)).toEqual({
      ok: false,
      reason: 'refused',
      error: 'a file request is { chat, message }',
    });
    expect(logs).toEqual([
      `file of message 1 in #lobby, for librarian: ${SCRIPT.byteLength} bytes`,
      'file of message 2 in #lobby, for (owner): none',
      'file of message 3 in #lobby, for (owner): gone: no message 3 in #lobby',
      'file of message 4 in #lobby, for (owner): too-large: too big',
      'file of message 5 in #lobby, for (owner): retry: HTTP 502',
      'file of message 6 in #lobby, for (owner): retry: odd',
    ]);
  });

  it('is to be asked again without a login, and unsupported without a way to a file', async () => {
    const request = { chat: '#lobby', message: '1' };
    expect(await fileAction(undefined)(request)).toEqual({
      ok: false,
      reason: 'retry',
      error: 'not logged in',
    });
    expect(await fileAction({ account: 'irc:alice' })(request)).toEqual({
      ok: false,
      reason: 'unsupported',
      error: "irc:alice cannot fetch a message's file",
    });
  });

  it('has a schema that keeps every field of an answer', () => {
    const answers: FileResult[] = [
      { ok: true, media: { ...FILE, width: 1, height: 2 } },
      { ok: true, media: null },
      { ok: false, error: 'x', reason: 'too-large', size: 3, limit: 2, retryAfterMs: 1 },
    ];
    for (const a of answers) expect(fileResultSchema.parse(a)).toEqual(a);
  });
});

describe('a fake connector’s files (D255)', () => {
  it('answers the files it is given, through its plugin’s interface', async () => {
    const fake = new FakeConnector({
      account: 'telegram:alice',
      files: [
        { chat: '-100123', message: '42', file: FILE },
        { chat: '-100123', message: '43', file: 'CHANNEL_PRIVATE' },
      ],
    });
    fake.giveFile('-100123', '44', new FileRefusal('gone', 'expired'));
    const asked: unknown[] = [];
    const librarian = definePlugin({
      manifest: {
        id: 'librarian',
        kinds: ['agent'],
        description: 'Keeps the files of the lobby',
        inputs: { tg: { type: 'interface', plugin: 'telegram-user', members: ['actions.file'] } },
      },
      create: (ctx) => ({
        async start() {
          const { actions } = ctx.use<{ actions: { file: FetchFile } }>('tg');
          for (const message of ['42', '43', '44', '45'])
            asked.push(await actions.file({ chat: '-100123', message }));
        },
      }),
    });
    const kit = new DevKit({ plugins: [fakeConnectorPlugin('telegram-user', fake), librarian] });
    await kit.start();
    expect(asked).toEqual([
      { ok: true, media: FILE },
      { ok: false, reason: 'retry', error: 'CHANNEL_PRIVATE' },
      { ok: false, reason: 'gone', error: 'expired' },
      { ok: true, media: null },
    ]);
    await kit.stop();
  });

  it('offers what it is given alone: files, photos, both or neither', () => {
    const offered = (o: object) => {
      const fake = new FakeConnector({ account: 'telegram:alice', ...o });
      const { manifest } = fakeConnectorPlugin('telegram-user', fake);
      return manifest.interface && Object.keys(manifest.interface.actions ?? {});
    };
    expect(offered({})).toBeUndefined();
    expect(offered({ files: [] })).toEqual(['file']);
    expect(offered({ files: [], photos: [] })).toEqual(['photo', 'file']);
    expect(() =>
      new FakeConnector({ account: 'telegram:alice' }).giveFile('-100123', '1', FILE)
    ).toThrow('telegram:alice was made without files');
  });
});

describe('an optional file (D214)', () => {
  /** A plugin that uses `photo`, and `file` where the connector's node offers it. */
  const archivist = (seen: unknown[]) =>
    definePlugin({
      manifest: {
        id: 'archivist',
        kinds: ['agent'],
        description: 'Keeps what the lobby shares',
        inputs: {
          tg: {
            type: 'interface',
            plugin: 'telegram-user',
            members: ['actions.photo'],
            contract: { 'actions.file': { output: fileResultSchema, optional: true } },
          },
        },
      },
      create: (ctx) => ({
        async start() {
          const { actions } = ctx.use<{ actions: { file?: FetchFile } }>('tg');
          seen.push(await actions.file?.({ chat: '-100123', message: '1' }));
        },
      }),
    });

  it('binds a connector with it, and one without', async () => {
    const seen: unknown[] = [];
    for (const more of [{ files: [] }, {}]) {
      const fake = new FakeConnector({ account: 'telegram:alice', photos: [], ...more });
      const kit = new DevKit({
        plugins: [fakeConnectorPlugin('telegram-user', fake), archivist(seen)],
      });
      await kit.start();
      await kit.stop();
    }
    expect(seen).toEqual([{ ok: true, media: null }, undefined]);
  });
});
