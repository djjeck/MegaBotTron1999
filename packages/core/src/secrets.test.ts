import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { secretsWith } from '#test/secrets.ts';
import { VirtualClock } from './clock.ts';
import { Core } from './core.ts';
import { definePlugin, type PluginContext } from './plugin.ts';
import { KEY_SECRET, REDACTED, Secrets, SecretStore } from './secrets.ts';

// Windows has no POSIX modes: there, a file's is 0o666 (0o444 read-only), whatever was asked.
const posixModes = process.platform !== 'win32';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'store-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('Secrets', () => {
  it('reads Docker secret files once, without their newline, and redacts every value read', () => {
    const s = secretsWith({ web_ui_password: 'hunter22', bot_os_key: 'a-key-xyz-1234' });
    expect(s.has('web_ui_password')).toBe(true);
    expect(s.has('nope')).toBe(false);
    expect(s.has('../etc')).toBe(false);
    expect(s.read('missing')).toBeUndefined();
    expect(() => s.read('Bad/Name')).toThrow("not a secret's name");
    // Not read yet: not known, not redacted.
    expect(s.redact('pass hunter22')).toBe('pass hunter22');
    expect(s.read('web_ui_password')).toBe('hunter22');
    expect(s.read('web_ui_password')).toBe('hunter22');
    s.read('bot_os_key');
    expect(s.redact('logged in with hunter22 and a-key-xyz-1234')).toBe(
      `logged in with ${REDACTED} and ${REDACTED}`
    );
    expect(
      s.redactDeep({ a: ['hunter22', 1, null], b: { c: 'x hunter22' }, d: true, e: undefined })
    ).toEqual({ a: [REDACTED, 1, null], b: { c: `x ${REDACTED}` }, d: true, e: undefined });
    expect(new Secrets(dir).redactDeep({ a: 'x' })).toEqual({ a: 'x' });
  });

  it('does not redact a value too short or only digits, and is at /run/secrets by default', () => {
    const s = secretsWith({ pin: '12', api_id: '37780000' });
    s.read('pin');
    s.read('api_id');
    expect(s.redact('12 apples, 37780000 points')).toBe('12 apples, 37780000 points');
    expect(new Secrets().dir).toBe('/run/secrets');
  });

  it('falls back to the variable of its name in capitals, a file winning over it (D192)', () => {
    const s = new Secrets(path.join(dir, 'nowhere'), {
      WEB_UI_PASSWORD: 'a-password-in-compose',
      BOT_OS_KEY: '',
    });
    expect(Secrets.variable('bot_os_key')).toBe('BOT_OS_KEY');
    expect(s.has('web_ui_password')).toBe(true);
    // An empty variable is none.
    expect(s.has('bot_os_key')).toBe(false);
    expect(s.read('bot_os_key')).toBeUndefined();
    expect(s.read('web_ui_password')).toBe('a-password-in-compose');
    // Read, it is redacted as a file's value is.
    expect(s.redact('logged in with a-password-in-compose')).toBe(`logged in with ${REDACTED}`);
    const both = secretsWith({ web_ui_password: 'from-the-file' });
    const filed = new Secrets(both.dir, { WEB_UI_PASSWORD: 'from-the-variable' });
    expect(filed.read('web_ui_password')).toBe('from-the-file');
  });

  it('takes the variables of the secrets named out of the environment, once read', () => {
    const env: Record<string, string | undefined> = {
      BOT_OS_KEY: 'a-key-in-compose-0123456789',
      WEB_UI_PASSWORD: '',
      PATH: '/usr/bin',
    };
    expect(Secrets.fromEnv(env, ['bot_os_key', 'web_ui_password', 'github_token'])).toEqual({
      BOT_OS_KEY: 'a-key-in-compose-0123456789',
    });
    expect(env).toEqual({ PATH: '/usr/bin' });
  });
});

describe('SecretStore', () => {
  it('keeps secrets encrypted at rest, in files only its user reads', () => {
    const secrets = secretsWith({ [KEY_SECRET]: 'a-long-random-key-from-docker' });
    const store = new SecretStore(path.join(dir, 'secrets'), secrets);
    expect(store.available).toBe(true);
    expect(store.get('session')).toBeUndefined();
    store.put('session', 'the-session-string');
    const file = path.join(dir, 'secrets', 'session.json');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('the-session-string');
    if (posixModes) expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    if (posixModes) expect(fs.statSync(path.join(dir, 'secrets')).mode & 0o777).toBe(0o700);
    expect(store.get('session')).toBe('the-session-string');
    expect(secrets.redact('session the-session-string')).toBe(`session ${REDACTED}`);
    // Another key cannot read it, nor a file moved to another name.
    const other = new SecretStore(
      path.join(dir, 'secrets'),
      secretsWith({ [KEY_SECRET]: 'x'.repeat(30) })
    );
    expect(() => other.get('session')).toThrow();
    fs.copyFileSync(file, path.join(dir, 'secrets', 'moved.json'));
    expect(() => store.get('moved')).toThrow();
    store.remove('session');
    expect(store.get('session')).toBeUndefined();
    expect(() => store.put('Bad Name', 'x')).toThrow("not a secret's name");
    expect(() => store.get('../x')).toThrow("not a secret's name");
    expect(() => store.remove('../x')).toThrow("not a secret's name");
  });

  it('stores nothing without its key', () => {
    const store = new SecretStore(dir, secretsWith({}));
    expect(store.available).toBe(false);
    expect(() => store.put('session', 'x')).toThrow(`no ${KEY_SECRET} secret`);
  });
});

describe('secrets in the core', () => {
  const connector = (id: string, got: Record<string, PluginContext>) =>
    definePlugin({
      manifest: { id, kinds: ['connector'], description: id, account: `test:${id}` },
      create: (ctx) => {
        got[id] = ctx;
        // A credential its login keeps, marked at create: from then on, it is redacted.
        ctx.secrets?.remember('tok-123456');
        return {
          connector: {
            account: `test:${id}`,
            network: 'test',
            status: () => ({ state: 'connected' as const, phase: 'up' }),
            self: () => undefined,
            selfId: () => undefined,
            onMessage: () => () => {},
            onStatus: () => () => {},
            send: () => true,
          },
        };
      },
    });

  it('give the connectors their sealed stores, nobody else, and redact what they mark', async () => {
    const got: Record<string, PluginContext> = {};
    const lines: string[] = [];
    const told: string[] = [];
    const records: unknown[] = [];
    const core = new Core({
      clock: new VirtualClock(),
      secrets: secretsWith({ other: 'other-654321' }),
      print: (l) => lines.push(l),
      record: (r) => {
        records.push(r);
        if (r.type === 'core.notice') told.push(String(r['text']));
      },
    });
    core.register(
      connector('conn', got),
      definePlugin({
        manifest: { id: 'stats', kinds: ['stats'], description: 'stats' },
        create: (ctx) => {
          got['stats'] = ctx;
          throw new Error('cannot start without tok-123456');
        },
      })
    );
    await core.start();
    expect(got['stats']?.secrets).toBeUndefined();
    // No Docker secret reaches a plugin (D189): a connector has only its stores, and remember.
    expect(Object.keys(got['conn']?.secrets ?? {}).sort()).toEqual(['remember', 'shared', 'store']);
    // A plugin's error naming a secret is redacted everywhere the core says it.
    expect(core.state('stats')?.reason).toBe(`cannot start without ${REDACTED}`);
    expect(lines.join('\n')).not.toContain('tok-123456');
    expect(told).toEqual([`stats failed: cannot start without ${REDACTED}`]);
    expect(JSON.stringify(records)).not.toContain('tok-123456');
    expect(core.secretStore).toBeUndefined();
  });

  it('give a store of the core’s own with a data volume', () => {
    const core = new Core({
      clock: new VirtualClock(),
      dataDir: dir,
      secrets: secretsWith({ [KEY_SECRET]: 'k'.repeat(32) }),
    });
    core.secretStore?.put('later', 'login-done-later');
    expect(core.secretStore?.get('later')).toBe('login-done-later');
    expect(fs.existsSync(path.join(dir, 'core', 'secrets', 'later.json'))).toBe(true);
  });
});
