/**
 * An `anthropic` connector's login from its node (docs/bot-os.md D185, after D116): an API key,
 * pasted in its node's panel under a name the owner gives it, checked with the API (a list of the
 * models, which spends nothing) and saved in the keyring the `anthropic` nodes share
 * (`ctx.secrets.shared`, sealed under `bot_os_key`); or a key saved already, picked by its name,
 * none typed. A key can't be read back, from the panel or from the Console, so a second node reuses
 * the first one's by its name. The node keeps only the name of the key it uses (`login`, in its own
 * sealed store); the key is in the keyring, once, shown by its last characters only (`…AbCd`, as
 * the Console shows it). Every key read or typed is marked secret (`remember`), so that the core
 * redacts it from whatever it prints, records or answers. It takes no Docker secret (D188).
 */
import {
  type Clock,
  type Login,
  type LoginAction,
  type LoginState,
  type Store,
} from '@megabottron1999/core';

/** The node's document: the name of the saved key it uses. */
export const KEY_LOGIN_DOC = 'login';
export interface KeyLoginDoc {
  key: string;
}

/** The keyring's document, in the store the `anthropic` nodes share. */
export const KEYRING_DOC = 'keys';
export interface SavedKey {
  name: string;
  key: string;
  /** When it was saved, in ms, and by which node. */
  saved: number;
  by: string;
}
export interface KeyringDoc {
  keys: SavedKey[];
}

/** A key's name: a word or a few, as the owner tells their keys apart. */
const NAME = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,39}$/u;
/** What an API key looks like. */
const KEY = /^sk-ant-[\w-]{20,}$/u;
/** How long the API has to say whether a key works. */
export const CHECK_MS = 20_000;
/** The prefix of the action that picks a saved key: `use:<name>`. */
const USE = 'use:';

/** A key's last characters, as the Console shows them: `…AbCd`. */
export const hintOf = (key: string): string => `…${key.slice(-4)}`;

/** The keys saved, as the keyring has them (none if it has nothing, or something else). */
export function savedKeys(keyring: Store): SavedKey[] {
  const keys = keyring.read<Partial<KeyringDoc>>(KEYRING_DOC)?.keys;
  return Array.isArray(keys) ? keys : [];
}

/**
 * The key a node uses at its start: its saved key's, by the name its login keeps; else none, and
 * why, when its saved key is gone.
 */
export function keyAtStart(
  store: Store,
  keyring: Store
): { source: 'store'; name: string; key: string } | { source: undefined; error?: string } {
  const name = store.read<Partial<KeyLoginDoc>>(KEY_LOGIN_DOC)?.key;
  if (typeof name !== 'string') return { source: undefined };
  const saved = savedKeys(keyring).find((k) => k.name === name);
  return saved !== undefined
    ? { source: 'store', name, key: saved.key }
    : {
        source: undefined,
        error: `its key ${name} is no longer saved: pick another key, or paste one`,
      };
}

export interface KeyLoginOptions {
  /** The node's sealed store, where it keeps the name of its key. */
  store: Store;
  /** The keyring the `anthropic` nodes share, sealed. */
  keyring: Store;
  clock: Clock;
  /** This node's id. */
  node: string;
  /** Where its key came from at the start: its saved key's name, or none. */
  start: ReturnType<typeof keyAtStart>;
  /** The saved key each running node of the plugin uses, by node: this one's included. */
  using: () => ReadonlyMap<string, string>;
  /** This node uses the saved key of this name now, or none. */
  claim: (name: string | undefined) => void;
  /** Asks the API whether a key works; rejects with the API's reason for one it refuses. */
  check: (key: string) => Promise<unknown>;
  /** Marks a value secret, to be redacted (`ctx.secrets.remember`). */
  remember: (value: string) => void;
  log: (line: string) => void;
}

const CANCEL: LoginAction = { name: 'cancel', label: 'Cancel' };

/** The login of an `anthropic` connector (`Instance.login`). */
export class KeyLogin implements Login {
  private readonly o: KeyLoginOptions;
  /** The name of the saved key it uses, if any. */
  private name: string | undefined;
  private changed = false;
  /** The owner asked to pick or paste a key though it has one. */
  private replacing = false;
  private error: string | undefined;

  constructor(o: KeyLoginOptions) {
    this.o = o;
    this.name = o.start.source === 'store' ? o.start.name : undefined;
    this.error = o.start.source === undefined ? o.start.error : undefined;
    for (const k of savedKeys(o.keyring)) o.remember(k.key);
  }

  /** The nodes but this one that use the saved key of this name. */
  private others(name: string): string[] {
    return [...this.o.using()]
      .filter(([node, n]) => node !== this.o.node && n === name)
      .map(([node]) => node)
      .sort();
  }

  state(): LoginState {
    const keys = savedKeys(this.o.keyring);
    const name = this.name;
    const base = {
      ...(name === undefined ? {} : { source: 'store' as const }),
      ...(this.changed ? { restart: true } : {}),
      ...(this.error === undefined ? {} : { error: this.error }),
    };
    const saved = keys.find((k) => k.name === name);
    const as = saved === undefined ? {} : { as: `${saved.name} (${hintOf(saved.key)})` };
    if (name === undefined || this.replacing) {
      const usable = keys.filter((k) => k.name !== name);
      return {
        status: 'needed',
        ...base,
        ...as,
        step: {
          title: 'An API key',
          text: `Create a key in the Claude Console, give it a name here and paste it: it is checked with the API, then saved, sealed, for this node and the other Claude API nodes to use by its name. It is never shown again.${usable.length === 0 ? '' : ' Or use a key saved already.'}`,
          link: {
            href: 'https://platform.claude.com/settings/keys',
            label: 'Claude Console: API keys',
          },
          fields: [
            { name: 'name', label: 'Name', placeholder: 'ExampleBot' },
            { name: 'key', label: 'API key', secret: true, placeholder: 'sk-ant-api03-…' },
          ],
        },
        actions: [
          { name: 'save', label: 'Check and save', submit: true, primary: true },
          ...usable.map((k) => ({
            name: `${USE}${k.name}`,
            label: `Use ${k.name} (${hintOf(k.key)})`,
          })),
          ...(this.replacing ? [CANCEL] : []),
        ],
      };
    }
    const others = this.others(name);
    const users =
      others.length === 0 ? 'No other node uses it.' : `The nodes ${others.join(', ')} use it too.`;
    return {
      status: 'done',
      ...base,
      ...as,
      ...(this.changed ? { note: 'Restart to use it.' } : {}),
      actions: [
        { name: 'replace', label: 'Use another key' },
        {
          name: 'logout',
          label: 'Stop using this key',
          confirm: `Stop using the key ${name}? This node needs a key again at the restart; the key stays saved for the other nodes.`,
        },
        {
          name: 'delete',
          label: 'Delete the saved key',
          confirm: `Delete the key ${name} from the saved keys? ${users} Every node using it needs a key again at its next restart. To revoke the key itself, delete it in the Claude Console.`,
        },
      ],
    };
  }

  async act(action: string, values: Readonly<Record<string, string>>): Promise<LoginState> {
    this.error = undefined;
    const asking = this.name === undefined || this.replacing;
    if (action.startsWith(USE)) {
      if (!asking) throw new Error('the login does not offer a saved key now');
      return this.use(action.slice(USE.length));
    }
    switch (action) {
      case 'replace':
        this.replacing = true;
        return this.state();
      case 'cancel':
        this.replacing = false;
        return this.state();
      case 'save':
        if (!asking) throw new Error('the login does not ask for a key now');
        return this.save((values['name'] ?? '').trim(), (values['key'] ?? '').trim());
      case 'logout':
        if (this.name === undefined) throw new Error('the login does not offer logout now');
        this.forget();
        this.o.log('it stops using its key at the restart');
        return this.state();
      case 'delete': {
        if (this.name === undefined) throw new Error('the login does not offer delete now');
        const name = this.name;
        this.o.keyring.write(KEYRING_DOC, {
          keys: savedKeys(this.o.keyring).filter((k) => k.name !== name),
        } satisfies KeyringDoc);
        this.forget();
        this.o.log(`the key ${name} is deleted from the saved keys`);
        return this.state();
      }
      default:
        throw new Error(`the login does not offer ${action} now`);
    }
  }

  /** Forgets this node's key: it needs one at the restart. */
  private forget(): void {
    this.o.store.remove(KEY_LOGIN_DOC);
    this.o.claim(undefined);
    this.name = undefined;
    this.changed = true;
    this.replacing = false;
  }

  /** Uses the saved key of this name from the restart. */
  private use(name: string): LoginState {
    if (!savedKeys(this.o.keyring).some((k) => k.name === name)) {
      this.error = `no key named ${name} is saved`;
      return this.state();
    }
    this.keep(name);
    this.o.log(`it uses the saved key ${name} at the restart`);
    return this.state();
  }

  private keep(name: string): void {
    this.o.store.write(KEY_LOGIN_DOC, { key: name } satisfies KeyLoginDoc);
    this.o.claim(name);
    this.name = name;
    this.changed = true;
    this.replacing = false;
  }

  private async save(name: string, key: string): Promise<LoginState> {
    if (key !== '') this.o.remember(key);
    if (!NAME.test(name)) {
      this.error =
        'a name: letters, digits, spaces, dots, dashes or underscores, 40 at most, telling this key from the others';
      return this.state();
    }
    if (!KEY.test(key)) {
      this.error = 'not an API key: the Claude Console gives one as sk-ant-api03-…';
      return this.state();
    }
    const keys = savedKeys(this.o.keyring);
    const named = keys.find((k) => k.name === name);
    if (named !== undefined) {
      this.error = `a key named ${name} is saved already (${hintOf(named.key)}): use it, or give this one another name`;
      return this.state();
    }
    const same = keys.find((k) => k.key === key);
    if (same !== undefined) {
      this.error = `this key is saved already, as ${same.name}: use it`;
      return this.state();
    }
    try {
      await new Promise((resolve, reject) => {
        const timer = this.o.clock.setTimeout(
          () => reject(new Error('no answer from the API')),
          CHECK_MS
        );
        this.o.check(key).then(
          (r) => (this.o.clock.clearTimeout(timer), resolve(r)),
          (e: unknown) => (this.o.clock.clearTimeout(timer), reject(e as Error))
        );
      });
    } catch (e) {
      this.error = `the API refused it: ${e instanceof Error ? e.message : String(e)}`;
      return this.state();
    }
    this.o.keyring.write(KEYRING_DOC, {
      keys: [
        ...savedKeys(this.o.keyring),
        { name, key, saved: this.o.clock.now(), by: this.o.node },
      ],
    } satisfies KeyringDoc);
    this.keep(name);
    this.o.log(`the key ${name} (${hintOf(key)}) is checked and saved; a restart uses it`);
    return this.state();
  }
}
