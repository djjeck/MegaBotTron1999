/**
 * A local instance for development (`npm run dev`): the image's entry point, run from the working
 * tree, with its volume and its secrets in `.dev/` (git-ignored), restarted whenever it exits, as
 * the image's `restart: unless-stopped` does (Apply's restart exits it). Ctrl+C stops it.
 *
 * Its web UI listens on every interface, as the image's does, so that other machines and phones on
 * the network can test it (`WEB_HOST` narrows it); the banner lists the addresses to open. Its UI
 * password is the same on every machine, `DEV_PASSWORD`, written in the README and printed before
 * each start, so that nobody has to be told it. On its first run it makes a placeholder
 * `anthropic_api_key`, so that the Claude API's node starts (any call it makes fails),
 * and seeds `.dev/data/graph.json` from `scripts/dev-graph.json`: a synthetic graph, a node of most
 * of the image's plugins in two lanes, its connectors on made-up accounts that need a login. `--reset`
 * clears the volume first, for the seed graph again. The web UI is built when it has not been: after
 * a change to it, `npm run build` and a reload show it; a change to the rest needs a restart.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const dev = path.join(root, '.dev');
const data = path.join(dev, 'data');
const secretsDir = path.join(dev, 'secrets');
const env = process.env;

if (process.argv.includes('--reset')) fs.rmSync(data, { recursive: true, force: true });
fs.mkdirSync(data, { recursive: true });
fs.mkdirSync(secretsDir, { recursive: true });

/**
 * The local instance's UI password, the same on every machine, so that no agent has to pass it on.
 * It is public: it keeps out only who has not read the README, so log no real account into a dev
 * instance on a network you do not trust.
 */
const DEV_PASSWORD = 'megabottron-dev';

/** Writes a secret's file, unless it holds that value already. */
const secret = (name: string, value: string): void => {
  const file = path.join(secretsDir, name);
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8').trim() !== value)
    fs.writeFileSync(file, value, { mode: 0o600 });
};
// A random password of an older run is replaced, which ends its sessions once.
secret('web_ui_password', DEV_PASSWORD);
if (!fs.existsSync(path.join(secretsDir, 'anthropic_api_key')))
  secret('anthropic_api_key', 'not-a-real-key');

const graph = path.join(data, 'graph.json');
if (!fs.existsSync(graph)) fs.copyFileSync(path.join(root, 'scripts', 'dev-graph.json'), graph);

if (!fs.existsSync(path.join(root, 'packages', 'web', 'dist')))
  await new Promise<void>((resolve, reject) =>
    spawn('npm', ['run', 'build'], { cwd: root, stdio: 'inherit', shell: true }).on(
      'exit',
      (code) => (code === 0 ? resolve() : reject(new Error(`the web UI's build failed (${code})`)))
    )
  );

const webPort = env['WEB_PORT'] || '8082';
let stopping = false;
let child: ReturnType<typeof spawn> | undefined;
// Ctrl+C reaches the instance too, from the terminal; a SIGTERM is passed on to it.
process.on('SIGINT', () => (stopping = true));
process.on('SIGTERM', () => {
  stopping = true;
  child?.kill('SIGTERM');
});

/** This machine's addresses on its networks (IPv4), where other machines reach its web UI. */
const lan = (): string[] =>
  Object.values(os.networkInterfaces())
    .flat()
    .filter((a) => a !== undefined && a.family === 'IPv4' && !a.internal)
    .map((a) => a!.address);

/** Where the web UI is and its password, printed before each start. */
const banner = (): string =>
  [
    '',
    `  Web UI:   http://127.0.0.1:${webPort}/`,
    ...(env['WEB_HOST'] === undefined || env['WEB_HOST'] === '0.0.0.0'
      ? lan().map((a) => `            http://${a}:${webPort}/  (from other machines)`)
      : []),
    `  Password: ${DEV_PASSWORD}  (the same everywhere: see the README)`,
    `  Volume:   ${data}`,
    '',
  ].join('\n');

/** One run of the instance, then another unless it was stopped. */
const run = (): void => {
  console.log(banner());
  child = spawn(process.execPath, ['src/main.ts'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...env, LOG_DIR: data, SECRETS_DIR: secretsDir },
  }).on('exit', (code) => {
    if (stopping) return;
    console.log(`dev: exited (${code}); restarting`);
    setTimeout(run, 1000);
  });
};
run();
