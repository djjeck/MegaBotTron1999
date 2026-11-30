import { Stores, VirtualClock } from '@megabottron1999/core';
import { describe, expect, it } from 'vitest';
import { CHECK_MS, ZNC_LOGIN_DOC, ZncLogin, type ZncLoginOptions } from './irc-login.ts';

// Made up, as all test data is.
const PASSWORD = 'not a real password';
let stores = 0;
const open = () => new Stores().open(`z${++stores}`);

function setUp(o: Partial<ZncLoginOptions> = {}) {
  const store = o.store ?? open();
  const clock = new VirtualClock(1000);
  const remembered: string[] = [];
  const logged: string[] = [];
  const checked: string[] = [];
  const login = new ZncLogin({
    store,
    clock,
    as: 'alice/ExampleNet',
    server: 'znc.example.net:6697',
    check: (p) => (checked.push(p), Promise.resolve()),
    remember: (v) => remembered.push(v),
    log: (l) => logged.push(l),
    ...o,
  });
  return { login, store, clock, remembered, logged, checked };
}

describe('a ZNC login (D189)', () => {
  it('asks for the ZNC user’s password, checks it with ZNC, and keeps it', async () => {
    const { login, store, remembered, logged, checked } = setUp();
    const first = login.state();
    expect(first).toMatchObject({
      status: 'needed',
      as: 'alice/ExampleNet',
      step: { title: 'The ZNC password' },
    });
    expect(first.step?.text).toContain('alice/ExampleNet, on znc.example.net:6697');
    expect(first.step?.fields).toEqual([{ name: 'password', label: 'Password', secret: true }]);
    expect(first.actions.map((a) => a.name)).toEqual(['password']);
    expect(await login.act('password', {})).toMatchObject({
      status: 'needed',
      error: 'a password: the ZNC user’s',
    });
    expect(checked).toEqual([]);
    // Taken as typed: a space is part of a ZNC password.
    expect(await login.act('password', { password: PASSWORD })).toEqual({
      status: 'done',
      source: 'store',
      restart: true,
      as: 'alice/ExampleNet',
      note: 'Restart to connect with it.',
      actions: [
        { name: 'replace', label: 'Use another password' },
        expect.objectContaining({ name: 'logout', label: 'Forget the password' }) as unknown,
      ],
    });
    expect(store.read(ZNC_LOGIN_DOC)).toEqual({ password: PASSWORD });
    expect(ZncLogin.password(store)).toBe(PASSWORD);
    expect(checked).toEqual([PASSWORD]);
    expect(remembered).toEqual([PASSWORD]);
    expect(logged.join('\n')).not.toContain(PASSWORD);
  });

  it('says why ZNC refused a password, and gives up on one it does not answer for', async () => {
    const refused = setUp({ check: () => Promise.reject(new Error('Invalid Password')) });
    expect(await refused.login.act('password', { password: PASSWORD })).toMatchObject({
      status: 'needed',
      error: 'ZNC refused it: Invalid Password',
    });
    expect(refused.store.read(ZNC_LOGIN_DOC)).toBeUndefined();
    const odd = setUp({ check: () => Promise.reject(new Error('down')) });
    expect(await odd.login.act('password', { password: PASSWORD })).toMatchObject({
      error: 'ZNC refused it: down',
    });
    const silent = setUp({ check: () => new Promise(() => {}) });
    const pending = silent.login.act('password', { password: PASSWORD });
    silent.clock.advance(CHECK_MS);
    expect(await pending).toMatchObject({
      error: 'ZNC refused it: no answer from ZNC at znc.example.net:6697',
    });
  });

  it('starts on the password it kept, replaces it, and forgets it', async () => {
    const store = open();
    store.write(ZNC_LOGIN_DOC, { password: PASSWORD });
    const { login, remembered } = setUp({ store });
    // A kept password is redacted from the start.
    expect(remembered).toEqual([PASSWORD]);
    expect(login.state()).toEqual({
      status: 'done',
      source: 'store',
      as: 'alice/ExampleNet',
      actions: [
        { name: 'replace', label: 'Use another password' },
        expect.objectContaining({ name: 'logout' }) as unknown,
      ],
    });
    await expect(login.act('password', { password: 'x' })).rejects.toThrow(
      'does not ask for a password now'
    );
    expect(await login.act('replace', {})).toMatchObject({
      status: 'needed',
      actions: [{ name: 'password' }, { name: 'cancel' }],
    });
    expect(await login.act('cancel', {})).toMatchObject({ status: 'done' });
    expect(await login.act('logout', {})).toMatchObject({ status: 'needed', restart: true });
    expect(store.read(ZNC_LOGIN_DOC)).toBeUndefined();
    expect(ZncLogin.password(store)).toBeUndefined();
    await expect(login.act('logout', {})).rejects.toThrow('does not offer logout now');
    await expect(login.act('nonsense', {})).rejects.toThrow('does not offer nonsense now');
  });

  it('reads a kept document that holds no password as none', () => {
    const store = open();
    store.write(ZNC_LOGIN_DOC, { password: 42 });
    expect(ZncLogin.password(store)).toBeUndefined();
    expect(setUp({ store }).login.state()).toMatchObject({ status: 'needed' });
  });
});
