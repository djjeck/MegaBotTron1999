/**
 * An `irc` connector's login from its node (docs/bot-os.md D189): the password of its ZNC user,
 * typed in its node's panel, checked by logging in to ZNC (its welcome, or its refusal), and kept
 * in the connector's sealed store (`login`), which the next start reads: its only place, no Docker
 * secret. The ZNC user, its network and the bouncer's address stay in the node's config, which says
 * whom the password is for. Forgetting it drops it from the store; changing it is ZNC's (its
 * webadmin, or `/msg *controlpanel`). The password is marked secret as soon as it is typed
 * (`remember`), so that the core redacts it from whatever it prints, records or answers.
 */
import {
  type Clock,
  type Login,
  type LoginAction,
  type LoginState,
  type Store,
} from '@megabottron1999/core';

/** The store's document of the login: the ZNC user's password. */
export const ZNC_LOGIN_DOC = 'login';
export interface ZncLoginDoc {
  password: string;
}

/** How long ZNC has to welcome or refuse a password. */
export const CHECK_MS = 20_000;

export interface ZncLoginOptions {
  store: Store;
  clock: Clock;
  /** Whom the password logs in as, from the node's config: `<user>/<network>`. */
  as: string;
  /** Where the bouncer is, from the node's config: `<host>:<port>`. */
  server: string;
  /** Logs in to ZNC with a password, and out again; rejects with why ZNC refused it. */
  check: (password: string) => Promise<void>;
  /** Marks a value secret, to be redacted (`ctx.secrets.remember`). */
  remember: (value: string) => void;
  log: (line: string) => void;
}

const CANCEL: LoginAction = { name: 'cancel', label: 'Cancel' };

/** The login of an `irc` connector (`Instance.login`). */
export class ZncLogin implements Login {
  private readonly o: ZncLoginOptions;
  private has: boolean;
  private changed = false;
  /** The owner asked to type a password though it has one. */
  private replacing = false;
  private error: string | undefined;

  constructor(o: ZncLoginOptions) {
    this.o = o;
    const kept = o.store.read<Partial<ZncLoginDoc>>(ZNC_LOGIN_DOC)?.password;
    this.has = typeof kept === 'string';
    if (typeof kept === 'string') o.remember(kept);
  }

  /** The password kept, if any: the one the connector logs in with. */
  static password(store: Store): string | undefined {
    const kept = store.read<Partial<ZncLoginDoc>>(ZNC_LOGIN_DOC)?.password;
    return typeof kept === 'string' ? kept : undefined;
  }

  state(): LoginState {
    const base = {
      ...(this.has ? { source: 'store' as const } : {}),
      ...(this.changed ? { restart: true } : {}),
      ...(this.error === undefined ? {} : { error: this.error }),
      as: this.o.as,
    };
    if (!this.has || this.replacing)
      return {
        status: 'needed',
        ...base,
        step: {
          title: 'The ZNC password',
          text: `The password of the ZNC user ${this.o.as}, on ${this.o.server} (its user, network and address are in the config below). It is checked by logging in to ZNC, then kept in this connector’s store.`,
          fields: [{ name: 'password', label: 'Password', secret: true }],
        },
        actions: [
          { name: 'password', label: 'Check and save', submit: true, primary: true },
          ...(this.replacing ? [CANCEL] : []),
        ],
      };
    return {
      status: 'done',
      ...base,
      ...(this.changed ? { note: 'Restart to connect with it.' } : {}),
      actions: [
        { name: 'replace', label: 'Use another password' },
        {
          name: 'logout',
          label: 'Forget the password',
          confirm:
            'Forget the ZNC password? The connector stays offline from the restart until a password is typed again. To change the password itself, change it in ZNC.',
        },
      ],
    };
  }

  async act(action: string, values: Readonly<Record<string, string>>): Promise<LoginState> {
    this.error = undefined;
    switch (action) {
      case 'replace':
        this.replacing = true;
        return this.state();
      case 'cancel':
        this.replacing = false;
        return this.state();
      case 'password':
        if (this.has && !this.replacing)
          throw new Error('the login does not ask for a password now');
        return this.password(values['password'] ?? '');
      case 'logout':
        if (!this.has) throw new Error('the login does not offer logout now');
        this.o.store.remove(ZNC_LOGIN_DOC);
        this.has = false;
        this.changed = true;
        this.o.log('its ZNC password is forgotten');
        return this.state();
      default:
        throw new Error(`the login does not offer ${action} now`);
    }
  }

  private async password(password: string): Promise<LoginState> {
    // A password is taken as typed, spaces included: ZNC's are.
    if (password === '') {
      this.error = 'a password: the ZNC user’s';
      return this.state();
    }
    this.o.remember(password);
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = this.o.clock.setTimeout(
          () => reject(new Error(`no answer from ZNC at ${this.o.server}`)),
          CHECK_MS
        );
        this.o.check(password).then(
          () => (this.o.clock.clearTimeout(timer), resolve()),
          (e: unknown) => (this.o.clock.clearTimeout(timer), reject(e as Error))
        );
      });
    } catch (e) {
      this.error = `ZNC refused it: ${e instanceof Error ? e.message : String(e)}`;
      return this.state();
    }
    this.o.store.write(ZNC_LOGIN_DOC, { password } satisfies ZncLoginDoc);
    this.has = true;
    this.changed = true;
    this.replacing = false;
    this.o.log(`its ZNC password is kept: ZNC welcomed ${this.o.as}; a restart connects it`);
    return this.state();
  }
}
