/**
 * A local instance for development (`npm run dev`): the image's entry point, run from the working
 * tree, with its volume and its secrets in `.dev/` (git-ignored), restarted whenever it exits, as
 * the image's `restart: unless-stopped` does (Apply's restart exits it). Ctrl+C stops it.
 *
 * On its first run it makes `.dev/secrets/web_ui_password`, a random one, printed before each start
 * with the address (and a note for an agent running it to tell its human), and
 * a placeholder `anthropic_api_key`, so that the Claude API's node starts (any call it makes fails),
 * and seeds `.dev/data/graph.json` from `scripts/dev-graph.json`: a synthetic graph, a node of most
 * of the image's plugins in two lanes, its connectors on made-up accounts that need a login. `--reset`
 * clears the volume first, for the seed graph again. The web UI is built when it has not been: after
 * a change to it, `npm run build` and a reload show it; a change to the rest needs a restart.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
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

/** The secret's value, written first if it is not there. */
const secret = (name: string, make: () => string): string => {
  const file = path.join(secretsDir, name);
  if (!fs.existsSync(file)) fs.writeFileSync(file, make(), { mode: 0o600 });
  return fs.readFileSync(file, 'utf8').trim();
};
const password = secret('web_ui_password', () => randomBytes(12).toString('base64url'));
secret('anthropic_api_key', () => 'not-a-real-key');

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

/** Where the web UI is and its password, printed before each start, for whoever runs it. */
const banner = [
  '',
  `  Web UI:   http://127.0.0.1:${webPort}/`,
  `  Password: ${password}`,
  `  Volume:   ${data}`,
  '',
  '  An agent running this for someone: tell them this address and password.',
  '',
].join('\n');

/** One run of the instance, then another unless it was stopped. */
const run = (): void => {
  console.log(banner);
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
