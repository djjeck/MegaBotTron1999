import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { secretsWith } from '#test/secrets.ts';
import { VirtualClock } from './clock.ts';
import { Core } from './core.ts';
import { LoginNeeded } from './login.ts';
import { definePlugin } from './plugin.ts';
import { SealedStore } from './sealed-store.ts';
import { isSealed, REDACTED, Sealer, SealError } from './secrets.ts';
import { SHARED_DIR, sharedStoreId, Stores } from './store.ts';

const KEY = 'a-key-made-up-for-the-tests-only';

describe('the sealer (D123)', () => {
  it('seals any JSON under bot_os_key, the same value the same way, and opens it', () => {
    const secrets = secretsWith({ bot_os_key: KEY });
    const sealer = new Sealer(secrets);
    expect(sealer.available).toBe(true);
    const sealed = sealer.seal({ token: '123:secret-token-value' }, 'tg/login');
    expect(isSealed(sealed)).toBe(true);
    expect(JSON.stringify(sealed)).not.toContain('secret-token-value');
    expect(sealer.seal({ token: '123:secret-token-value' }, 'tg/login')).toEqual(sealed);
    expect(sealer.seal({ token: '123:secret-token-value' }, 'other/login')).not.toEqual(sealed);
    expect(sealer.open(sealed, 'tg/login')).toEqual({ token: '123:secret-token-value' });
    // Its strings are not remembered (D186): whoever opens it marks which are secret.
    expect(secrets.redact('a 123:secret-token-value')).toBe('a 123:secret-token-value');
    // Moved elsewhere, or tampered with: it does not open.
    expect(() => sealer.open(sealed, 'other/login')).toThrow(SealError);
    expect(() => sealer.open({ ...sealed, data: 'AAAA' }, 'tg/login')).toThrow(
      'it does not open with this bot_os_key'
    );
    // Another key does not open it; no key, neither.
    expect(() =>
      new Sealer(secretsWith({ bot_os_key: `${KEY}-2` })).open(sealed, 'tg/login')
    ).toThrow('the key changed since it was sealed');
    const none = new Sealer(secretsWith({}));
    expect(none.available).toBe(false);
    expect(() => none.open(sealed, 'tg/login')).toThrow('there is no bot_os_key secret to open it');
    expect(() => none.seal('x', 'tg/login')).toThrow('nothing is sealed without its key');
    expect(isSealed({ $sealed: 1, iv: 'x' })).toBe(false);
    expect(isSealed(null)).toBe(false);
  });
});

describe('a connector’s sealed store (D123)', () => {
  const warned: string[] = [];
  /** The view on `base`, with `key` as bot_os_key, or none (null). */
  const view = (base = new Stores().open('tg'), key: string | null = KEY) =>
    new SealedStore({
      base,
      sealer: new Sealer(secretsWith(key === null ? {} : { bot_os_key: key })),
      scope: 'tg',
      warn: (l) => warned.push(l),
    });

  it('writes sealed with the key, in clear without, and seals a clear one as it reads it', () => {
    const base = new Stores().open('tg');
    const clear = view(base, null);
    clear.write('login', { token: 'clear-token-1' });
    expect(base.read('login')).toEqual({ token: 'clear-token-1' });
    expect(clear.state()).toEqual({ sealed: false });
    const sealed = view(base);
    expect(sealed.read('login')).toEqual({ token: 'clear-token-1' });
    expect(isSealed(base.read('login'))).toBe(true);
    expect(sealed.state()).toEqual({ sealed: true });
    sealed.write('login', { token: 'next-token-2' });
    expect(JSON.stringify(base.read('login'))).not.toContain('next-token-2');
    expect(sealed.read('login')).toEqual({ token: 'next-token-2' });
    expect(sealed.names()).toEqual(['login']);
    // Its files are the store's, unsealed (D149).
    expect(sealed.files).toBe(base.files);
    sealed.remove('login');
    expect(sealed.read('login')).toBeUndefined();
  });

  it('reads one that does not open as none, and says why, until it is written again', () => {
    const base = new Stores().open('tg');
    view(base).write('login', { token: 'kept-token-3' });
    for (const other of [view(base, `${KEY}-2`), view(base, null)]) {
      expect(other.read('login')).toBeUndefined();
      expect(other.state().unreadable).toMatch(/bot_os_key/u);
    }
    expect(warned.at(-1)).toMatch(/^its kept login does not open: /u);
    const again = view(base, `${KEY}-2`);
    again.read('login');
    again.write('login', { token: 'new-token-4' });
    expect(again.state()).toEqual({ sealed: true });
    expect(again.read('login')).toEqual({ token: 'new-token-4' });
    const gone = view(base, null);
    gone.read('login');
    gone.remove('login');
    expect(gone.state()).toEqual({ sealed: false });
  });

  it('gives a connector its store sealed, and its login says where its credentials sit', async () => {
    const run = async (key: Record<string, string>, docs?: Record<string, unknown>) => {
      const core = new Core({ clock: new VirtualClock(1), secrets: secretsWith(key) });
      core.register(
        definePlugin({
          manifest: {
            id: 'tg',
            kinds: ['connector'],
            description: 'logs in',
            account: 'tg:me',
            login: true,
          },
          create: (ctx) => {
            const store = ctx.secrets?.store ?? ctx.store;
            if (docs !== undefined) ctx.store.write('login', docs);
            const kept = store.read<{ token: string }>('login');
            return {
              connector: new LoginNeeded('tg:me', 'tg'),
              login: {
                state: () =>
                  kept === undefined
                    ? { status: 'needed', actions: [] }
                    : { status: 'done', source: 'store', actions: [] },
                act: (_a, values) => {
                  store.write('login', { token: values['token'] ?? '' });
                  return Promise.resolve({ status: 'done', source: 'store', actions: [] });
                },
              },
            };
          },
        })
      );
      await core.start();
      return core;
    };
    const sealed = await run({ bot_os_key: KEY });
    expect(await sealed.controls.loginAct('tg', 'token', { token: 'pasted-token-5' })).toEqual({
      value: { status: 'done', source: 'store', atRest: 'sealed', actions: [] },
    });
    await sealed.stop();
    const clear = await run({}, { token: 'clear-token-6' });
    expect(clear.controls.login('tg')).toEqual({
      value: { status: 'done', source: 'store', atRest: 'clear', actions: [] },
    });
    await clear.stop();
    const lost = await run(
      {},
      new Sealer(secretsWith({ bot_os_key: KEY })).seal({ token: 't' }, 'tg/login') as never
    );
    expect(lost.controls.login('tg')).toMatchObject({
      value: {
        status: 'needed',
        error: expect.stringMatching(/^its kept login does not open: /u) as unknown,
      },
    });
    await lost.stop();
  });
});

describe('a store the nodes of a plugin share (D185)', () => {
  const keyring = definePlugin({
    manifest: {
      id: 'keyring',
      kinds: ['connector'],
      description: 'shares a key',
      account: 'keyring:me',
      optionalSecrets: ['keyring_key'],
      interface: {
        actions: {
          save: { help: 'Saves', input: z.object({ name: z.string() }) },
          read: { help: 'Reads', input: z.object({}), output: z.unknown() },
          secret: { help: 'Its secret', input: z.object({}), output: z.string().nullable() },
        },
      },
    },
    create: (ctx) => ({
      connector: new LoginNeeded(ctx.account ?? 'keyring:me', 'keyring'),
      interface: {
        actions: {
          save: (v: unknown) => void ctx.secrets?.shared.write('keys', v),
          read: () => ctx.secrets?.shared.read('keys'),
          secret: () =>
            ctx.secrets?.has('keyring_key') === true ? ctx.secrets.get('keyring_key') : null,
        },
      },
    }),
  });
  const graph = {
    version: 2 as const,
    nodes: [
      { id: 'first', plugin: 'keyring' },
      { id: 'second', plugin: 'keyring' },
    ],
    edges: [],
  };

  it('lets one node read what another wrote, sealed, under shared/<plugin>, no instance', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'shared-'));
    const core = new Core({
      clock: new VirtualClock(1),
      dataDir: dir,
      secrets: secretsWith({ bot_os_key: KEY }),
      graph,
    });
    core.register(keyring);
    await core.start();
    expect(await core.controls.act('first', 'save', { name: 'ExampleBot' })).toMatchObject({
      output: undefined,
    });
    expect(await core.controls.act('second', 'read', {})).toEqual({
      output: { name: 'ExampleBot' },
    });
    const file = path.join(dir, SHARED_DIR, 'keyring', 'keys.json');
    expect(isSealed(JSON.parse(fs.readFileSync(file, 'utf8')))).toBe(true);
    expect(new Stores(dir).ids()).not.toContain('keyring');
    expect(new Stores().ids()).toEqual([]);
    await core.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('redacts only what the connector marks secret, not the ids and names beside it (D186)', async () => {
    // Made up: no key of anyone's.
    const SECRET = 'sk-made-up-key-for-the-tests-AbCd';
    const vault = definePlugin({
      manifest: {
        id: 'vault',
        kinds: ['connector'],
        description: 'keeps a key by name',
        account: 'vault:me',
        interface: {
          actions: {
            save: { help: 'Saves', input: z.object({ name: z.string(), key: z.string() }) },
          },
        },
      },
      create: (ctx) => {
        const own = ctx.secrets?.store;
        const shared = ctx.secrets?.shared;
        // At its start, as a connector does: it marks the key it reads, and nothing else.
        const keys = shared?.read<{ keys: { key: string }[] }>('keys')?.keys ?? [];
        for (const k of keys) ctx.secrets?.remember(k.key);
        return {
          connector: new LoginNeeded(ctx.account ?? 'vault:me', 'vault'),
          interface: {
            actions: {
              save: (v: unknown) => {
                const { name, key } = v as { name: string; key: string };
                ctx.secrets?.remember(key);
                own?.write('login', { key: name, as: '@QuestBot' });
                shared?.write('keys', { keys: [{ name, key, saved: 1, by: ctx.id }] });
              },
            },
          },
        };
      },
    });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-'));
    const run = async () => {
      const secrets = secretsWith({ bot_os_key: KEY });
      const core = new Core({
        clock: new VirtualClock(1),
        dataDir: dir,
        secrets,
        graph: { version: 2 as const, nodes: [{ id: 'quest-ai', plugin: 'vault' }], edges: [] },
      });
      core.register(vault);
      await core.start();
      // What the UI is shown: the graph, as src/main.ts gives it, and a line logged.
      const shown = (): string =>
        JSON.stringify(secrets.redactDeep(core.hideSensitive(core.graph()))) +
        secrets.redact(` quest-ai saved ExampleBot for @QuestBot: ${SECRET}`);
      return { core, shown };
    };
    // The node's id, its key's name and its handle stay; the key alone is redacted.
    const check = (text: string): void => {
      expect(text).toContain('"id":"quest-ai"');
      expect(text).toContain(`quest-ai saved ExampleBot for @QuestBot: ${REDACTED}`);
      expect(text).not.toContain(SECRET);
    };
    const first = await run();
    await first.core.controls.act('quest-ai', 'save', { name: 'ExampleBot', key: SECRET });
    check(first.shown());
    await first.core.stop();
    // Started again (a deploy): what was sealed opens, and the same holds.
    for (const f of [
      path.join(dir, SHARED_DIR, 'vault', 'keys.json'),
      path.join(new Stores(dir).dirOf('quest-ai') ?? dir, 'login.json'),
    ])
      expect(isSealed(JSON.parse(fs.readFileSync(f, 'utf8')))).toBe(true);
    const again = await run();
    check(again.shown());
    await again.core.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('gives an optional secret when provided, and loads without it', async () => {
    const run = async (secrets: Record<string, string>) => {
      const core = new Core({ clock: new VirtualClock(1), secrets: secretsWith(secrets), graph });
      core.register(keyring);
      await core.start();
      const out = await core.controls.act('first', 'secret', {});
      await core.stop();
      return out;
    };
    expect(await run({ keyring_key: 'key-from-a-file' })).toEqual({ output: 'key-from-a-file' });
    expect(await run({})).toEqual({ output: null });
  });

  it('keeps the shared stores apart from the instances, by an id no instance can have', () => {
    const stores = new Stores();
    stores.open(sharedStoreId('keyring')).write('keys', {});
    expect(stores.ids()).toEqual([]);
    expect(new Stores('/data').dirOf(sharedStoreId('keyring'))).toBe(
      path.join('/data', SHARED_DIR, 'keyring')
    );
    expect(() => sharedStoreId('Not A Plugin')).toThrow('not a plugin id');
  });
});
