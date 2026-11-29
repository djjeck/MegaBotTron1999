import { Stores, VirtualClock } from '@megabottron1999/core';
import { describe, expect, it } from 'vitest';
import {
  CHECK_MS,
  hintOf,
  KEY_LOGIN_DOC,
  keyAtStart,
  KeyLogin,
  type KeyLoginOptions,
  KEYRING_DOC,
  savedKeys,
} from './anthropic-login.ts';

// Made up: no key of anyone's.
const KEY = 'sk-ant-api03-notarealkeyatallxyzAbCd';
const OTHER = 'sk-ant-api03-anotherfakekeyforteststWxYz';
let stores = 0;
const open = () => new Stores().open(`k${++stores}`);

function setUp(o: Partial<KeyLoginOptions> = {}) {
  const store = o.store ?? open();
  const keyring = o.keyring ?? open();
  const clock = new VirtualClock(1000);
  const using = new Map<string, string>();
  const remembered: string[] = [];
  const logged: string[] = [];
  const checked: string[] = [];
  const login = new KeyLogin({
    store,
    keyring,
    clock,
    node: 'quest-ai',
    start: { source: undefined },
    using: () => using,
    claim: (name) => (name === undefined ? using.delete('quest-ai') : using.set('quest-ai', name)),
    check: (k) => (checked.push(k), Promise.resolve()),
    remember: (v) => remembered.push(v),
    log: (l) => logged.push(l),
    ...o,
  });
  return { login, store, keyring, clock, using, remembered, logged, checked };
}

describe('an anthropic login (D185)', () => {
  it('asks for a named key, checks it with the API, and saves it in the keyring', async () => {
    const { login, store, keyring, using, remembered, logged, checked } = setUp();
    const first = login.state();
    expect(first).toMatchObject({ status: 'needed', step: { title: 'An API key' } });
    expect(first.step?.link?.href).toBe('https://platform.claude.com/settings/keys');
    expect(first.step?.fields.map((f) => [f.name, f.secret === true])).toEqual([
      ['name', false],
      ['key', true],
    ]);
    // No key saved yet: no button to use one.
    expect(first.actions.map((a) => a.name)).toEqual(['save']);
    expect(await login.act('save', { name: '', key: KEY })).toMatchObject({
      error: expect.stringMatching(/^a name: /u) as unknown,
    });
    expect(await login.act('save', { name: 'ExampleBot', key: 'nonsense' })).toMatchObject({
      status: 'needed',
      error: 'not an API key: the Claude Console gives one as sk-ant-api03-…',
    });
    expect(checked).toEqual([]);
    expect(await login.act('save', { name: ' ExampleBot ', key: ` ${KEY} ` })).toEqual({
      status: 'done',
      source: 'store',
      restart: true,
      as: 'ExampleBot (…AbCd)',
      note: 'Restart to use it.',
      actions: [
        { name: 'replace', label: 'Use another key' },
        expect.objectContaining({ name: 'logout', label: 'Stop using this key' }) as unknown,
        expect.objectContaining({
          name: 'delete',
          label: 'Delete the saved key',
          confirm: expect.stringContaining('No other node uses it.') as unknown,
        }) as unknown,
      ],
    });
    expect(store.read(KEY_LOGIN_DOC)).toEqual({ key: 'ExampleBot' });
    expect(savedKeys(keyring)).toEqual([
      { name: 'ExampleBot', key: KEY, saved: 1000, by: 'quest-ai' },
    ]);
    expect(using.get('quest-ai')).toBe('ExampleBot');
    expect(checked).toEqual([KEY]);
    // Each key typed is redacted, before anything else is checked.
    expect(remembered).toEqual([KEY, 'nonsense', KEY]);
    expect(logged.join('\n')).not.toContain(KEY);
    expect(hintOf(KEY)).toBe('…AbCd');
  });

  it('says why the API refused a key, and gives up on one it does not answer for', async () => {
    const refused = setUp({ check: () => Promise.reject(new Error('401 invalid x-api-key')) });
    expect(await refused.login.act('save', { name: 'ExampleBot', key: KEY })).toMatchObject({
      status: 'needed',
      error: 'the API refused it: 401 invalid x-api-key',
    });
    expect(savedKeys(refused.keyring)).toEqual([]);
    const silent = setUp({ check: () => new Promise(() => {}) });
    const pending = silent.login.act('save', { name: 'ExampleBot', key: KEY });
    silent.clock.advance(CHECK_MS);
    expect(await pending).toMatchObject({ error: 'the API refused it: no answer from the API' });
    const odd = setUp({ check: () => Promise.reject(new Error('down')) });
    expect(await odd.login.act('save', { name: 'ExampleBot', key: KEY })).toMatchObject({
      error: 'the API refused it: down',
    });
  });

  it('lets a new node use a key saved already, by its name, none typed', async () => {
    const keyring = open();
    keyring.write(KEYRING_DOC, { keys: [{ name: 'ExampleBot', key: KEY, saved: 1, by: 'first' }] });
    const { login, store, remembered, checked } = setUp({ keyring });
    // Every saved key is redacted, from the start.
    expect(remembered).toEqual([KEY]);
    expect(login.state().actions).toEqual([
      expect.objectContaining({ name: 'save' }) as unknown,
      { name: 'use:ExampleBot', label: 'Use ExampleBot (…AbCd)' },
    ]);
    expect(JSON.stringify(login.state())).not.toContain(KEY);
    expect(await login.act('use:ExampleBot', {})).toMatchObject({
      status: 'done',
      as: 'ExampleBot (…AbCd)',
      restart: true,
    });
    expect(store.read(KEY_LOGIN_DOC)).toEqual({ key: 'ExampleBot' });
    expect(checked).toEqual([]);
    // A name, or a key, saved already is refused with the one to use.
    await login.act('replace', {});
    expect(await login.act('save', { name: 'ExampleBot', key: OTHER })).toMatchObject({
      error:
        'a key named ExampleBot is saved already (…AbCd): use it, or give this one another name',
    });
    expect(await login.act('save', { name: 'QuestBot', key: KEY })).toMatchObject({
      error: 'this key is saved already, as ExampleBot: use it',
    });
    // Replacing, it offers the other keys, not its own.
    expect(login.state().actions.map((a) => a.name)).toEqual(['save', 'cancel']);
    expect(await login.act('use:QuestBot', {})).toMatchObject({
      error: 'no key named QuestBot is saved',
    });
    expect(await login.act('cancel', {})).toMatchObject({ status: 'done' });
  });

  it('stops using a key, keeping it saved; deletes one, naming the nodes that use it', async () => {
    const keyring = open();
    const store = open();
    keyring.write(KEYRING_DOC, { keys: [{ name: 'ExampleBot', key: KEY, saved: 1, by: 'first' }] });
    store.write(KEY_LOGIN_DOC, { key: 'ExampleBot' });
    const using = new Map([['other-ai', 'ExampleBot']]);
    const { login } = setUp({
      keyring,
      store,
      using: () => using,
      start: keyAtStart(store, keyring, undefined),
    });
    expect(login.state()).toMatchObject({ status: 'done', as: 'ExampleBot (…AbCd)' });
    expect(login.state().actions[2]?.confirm).toContain('The nodes other-ai use it too.');
    expect(await login.act('logout', {})).toMatchObject({ status: 'needed', restart: true });
    expect(store.read(KEY_LOGIN_DOC)).toBeUndefined();
    expect(savedKeys(keyring)).toHaveLength(1);
    await login.act('use:ExampleBot', {});
    expect(await login.act('delete', {})).toMatchObject({ status: 'needed' });
    expect(savedKeys(keyring)).toEqual([]);
    expect(store.read(KEY_LOGIN_DOC)).toBeUndefined();
  });

  it('starts on its saved key, else the deprecated Docker secret, else none, saying why', () => {
    const keyring = open();
    const store = open();
    expect(keyAtStart(store, keyring, undefined)).toEqual({ source: undefined });
    expect(keyAtStart(store, keyring, OTHER)).toEqual({ source: 'secret', key: OTHER });
    store.write(KEY_LOGIN_DOC, { key: 'ExampleBot' });
    expect(keyAtStart(store, keyring, undefined)).toEqual({
      source: undefined,
      error: 'its key ExampleBot is no longer saved: pick another key, or paste one',
    });
    expect(keyAtStart(store, keyring, OTHER)).toEqual({ source: 'secret', key: OTHER });
    keyring.write(KEYRING_DOC, { keys: [{ name: 'ExampleBot', key: KEY, saved: 1, by: 'x' }] });
    expect(keyAtStart(store, keyring, OTHER)).toEqual({
      source: 'store',
      name: 'ExampleBot',
      key: KEY,
    });
    // A keyring holding something else reads as none.
    keyring.write(KEYRING_DOC, { keys: 'none' });
    expect(savedKeys(keyring)).toEqual([]);
  });

  it('says the Docker secret is deprecated, and offers a key of its own', async () => {
    const { login } = setUp({ start: { source: 'secret', key: OTHER } });
    expect(login.state()).toEqual({
      status: 'done',
      as: 'the anthropic_api_key Docker secret',
      note: 'The anthropic_api_key Docker secret is deprecated: give this node a key of its own, then remove the secret.',
      actions: [{ name: 'replace', label: 'Use a key of its own', primary: true }],
    });
    await expect(login.act('logout', {})).rejects.toThrow('does not offer logout');
    await expect(login.act('delete', {})).rejects.toThrow('does not offer delete');
    await expect(login.act('save', {})).rejects.toThrow('does not ask for a key now');
    await expect(login.act('use:ExampleBot', {})).rejects.toThrow('does not offer a saved key');
    await expect(login.act('nonsense', {})).rejects.toThrow('does not offer nonsense');
    expect(await login.act('replace', {})).toMatchObject({ status: 'needed' });
    expect(await login.act('save', {})).toMatchObject({
      error: expect.stringMatching(/^a name/u) as unknown,
    });
  });

  it('says why it needs a key when the one its node used is gone', () => {
    const { login } = setUp({
      start: { source: undefined, error: 'its key X is no longer saved' },
    });
    expect(login.state()).toMatchObject({
      status: 'needed',
      error: 'its key X is no longer saved',
    });
  });
});
