/** A ZNC login for the IRC connector's tests: invented, as all test data is. */
import { Stores } from '@megabottron1999/core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { onTestFinished } from 'vitest';
import { ZNC_LOGIN_DOC } from '#src/plugins/irc-login.ts';
import { type IrcClientOptions } from '#src/transport/irc-client.ts';

export const IRC_OPTIONS: IrcClientOptions = {
  host: 'znc',
  port: 6501,
  tls: false,
  zncUser: 'alice',
  zncNetwork: 'ExampleNet',
  password: 'secret',
  nick: 'alice',
  channel: '#lobby',
};

/** The `irc` plugin's configuration, as the core hands it over. */
export const IRC_CONFIG = {
  host: 'znc',
  port: 6501,
  tls: false,
  zncUser: 'alice',
  zncNetwork: 'ExampleNet',
  nick: 'alice',
  channel: '#lobby',
  minIntervalS: 3,
  maxPerHour: 60,
};

/** The ZNC password its login keeps in the tests. */
export const ZNC_PASSWORD = 'secret-znc-password';

/**
 * A data directory where the `irc` nodes named logged in already (D189), their ZNC password kept in
 * their store: in clear, as a sealed store reads it without `bot_os_key`. Removed after the test.
 */
export function loggedIn(...nodes: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'irc-'));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const stores = new Stores(dir);
  for (const node of nodes.length === 0 ? ['irc'] : nodes)
    stores.open(node).write(ZNC_LOGIN_DOC, { password: ZNC_PASSWORD });
  return dir;
}
