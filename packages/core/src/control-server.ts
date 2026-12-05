/**
 * The owner's control API over HTTP (docs/bot-os-api.md §4.11): the core's controls (`Controls`)
 * as JSON. One request handler (`controlHandler`), served twice by the instance's wiring: on the
 * container's loopback (`controlServer`; `docker exec <container> wget -qO- 127.0.0.1:8081/status`),
 * which nothing on the Docker network can reach, and under `/api/` by the web UI's server, only
 * behind its login (`@megabottron1999/web`). Nothing here knows of any plugin: the routes are the
 * controls', and each plugin's are its declared reads and actions.
 *
 * - `GET /status`: the instance (off or on) and each plugin: its state (bot-os.md D64: running,
 *   disabled, stopped with its stop, inactive with the node it needs, failed), settings, reads,
 *   actions, and its own `status` read if it declares one; `graph.refused`, why the saved graph
 *   did not run, when it did not.
 * - `GET /instance`: the instance's health: off or on, the release it runs (`version`, and the
 *   `commit` its image was built from, when known), the process's uptime, Node's version and
 *   memory, the plugins and the accounts counted by state.
 * - `GET /accounts`: each connector instance, its account and its connection's status.
 * - `GET /accounts/<id>/surfaces?search=&limit=50&peers=1`: the chats a connector can see, latest
 *   first (bot-os.md D63): `running` false until it runs, `listed` false if it cannot list them; 409
 *   with why when it cannot tell now (not connected); with `peers=1`, those the other connectors of
 *   its network list and it does not (`peers`, D96).
 * - `GET /accounts/<id>/people?search=&limit=200`: the people a connector has seen (bot-os.md
 *   D167), most recently first, for the editor's senders: `running` false until it runs.
 * - `POST /people/resolve {"ids": ["1001", "@alice", …]}`: the graph's people (bot-os.md D206), for
 *   the views and the editor to show a person by name: `{ people: { <asked>: { id, username?, name?,
 *   bot?, seen } } }`, each id or username (D235: digits are an id, any other text a username, `@`
 *   or not) some running connector has seen, as the one that saw them last knows them, keyed by what
 *   was asked; the others left out. At most `MAX_RESOLVE`; 400 for a body that is no such list.
 * - `GET /drift`: each parser's counts of what it read and could not read (§4.7).
 * - `GET /events?limit=100&type=core.&hours=24&level=warning`: the event log's latest records,
 *   newest first, those whose type starts with `type` and whose level (bot-os.md D204, `@level`,
 *   `info` when absent) is `level` or above (when the wiring gives the log).
 * - `POST /off`, `POST /on`: the off switch; `POST /kill`: the kill switch.
 * - `GET /settings`, `POST /settings {"key": "verbose", "value": true}`: every setting, as in force.
 * - `GET /graph`: the graph the instance runs (§2.1), every edge written out.
 * - `GET /graph/view`: what the web UI's graph view draws: the graph, the port types' looks,
 *   and each node's ports, interface and the JSON Schemas of its config and settings.
 * - `GET /graph/file`: the saved graph (`<data>/graph.json`, §2.3) and its text, whether it
 *   differs from the one running, its problems if it is refused, and its warnings (D89).
 * - `POST /graph/check` with a graph as the body: its problems and its warnings (bot-os.md D89,
 *   which refuse nothing), each located (node, edge, port, config or setting), its text, and how
 *   it differs from the saved file; nothing is saved.
 * - `PUT /graph/file` with a graph as the body: checked, then saved, and kept as a version of the
 *   history, with its warnings; 400 with its problems when refused.
 * - `GET /graph/layout`: the graph editor's layout (`<data>/graph-layout.json`, D196), the columns
 *   its nodes are pinned to; `PUT /graph/layout` with one as the body saves it (400 when it is no
 *   layout), applying nothing.
 * - `GET /graph/history`: the history's versions, newest first, each with its time, its summary
 *   and how the instance started on it; which one is current, and the last one that ran.
 * - `GET /graph/history/<id>`: one version: its graph and text, and the diff from the current
 *   graph to it, structured and line by line; 404 for none.
 * - `POST /graph/history/<id>/rollback`: that version written as the current graph, kept as a new
 *   version that names it (404 for none, 409 when it is the current graph already).
 * - `POST /graph/rollback`: the version before the current one back, as above (409 when none).
 * - `GET /plugins/<id>/config`: the config a node runs with, `{ config }`, its sensitive values
 *   shown as set; 404 for no node.
 * - `POST /plugins/<id>/config {"view": "<view node>", "set": [{"path": ["ads", "guru", "weight"],
 *   "value": 3}]}`: a view's edit of the node's live config (bot-os.md D205), each path a list of
 *   keys, one with no value taken out: refused with 403 for a path its plugin does not mark live
 *   (`configLive`) or a view that does not show the node, 400 with the problems for a value its
 *   schema refuses; else saved in the graph's file and its history (its version's `source`
 *   `view`, naming the view), and put in force with no restart: `{ saved, restart, warnings }`,
 *   `restart` true only for other changes the file still holds.
 * - `POST /restart`: the instance stops, its state kept, and exits to be started again: how a
 *   saved graph, or a module installed, takes effect.
 * - `POST /plugins/<id>/kill`: that node's kill (D44): its own safety stop, then stopped (D64),
 *   kept in its instance until the owner clears it.
 * - `POST /plugins/<id>/clear-stop`: that node's stop cleared, for the next start (the editor's
 *   Clear stop, which Apply sends before its restart); 409 when it is not stopped.
 * - `GET /plugins/<id>/state/<name>?<field>=<value>`: a declared read, its input the query's fields.
 * - `POST /reads {"reads": [{"node", "read", "input"?}, …]}`: several reads at once (bot-os.md
 *   D173), at most `MAX_READS`, each input's fields as a query gives them; their answers in order,
 *   each `{ "value" }` or `{ "error" }`; each counted in its node's cost (D172). 400 for a body
 *   that is no list of reads.
 * - `GET /views/<id>/style.css`: a view node's stylesheet (bot-os.md D175), as its module shipped
 *   it and the check took it, scoped to the view's body; `GET /views/<id>/files/<path>`, a picture
 *   it points at. 404 for a node that has none.
 * - `GET /widgets/<module>/<name>.js?v=<hash>`: a module's widget's bundle (bot-os.md D200), an
 *   ES module, kept by the browser for good when `v` is its content's hash (a changed bundle
 *   changes the address, whatever its module's version), never otherwise; 404 for no such widget,
 *   409 with why for one refused. `GET /graph/view` lists them (`widgets`: each its version and
 *   hash, or why it is refused, and the API).
 * - `GET /changes?nodes=<id>,<id>`: a stream of server-sent events (D173), one `changed` event
 *   (`{"nodes": [...]}`) each time some of those nodes change, coalesced over about half a second
 *   and propagated along interface edges; a comment every `HEARTBEAT_MS` keeps it open. Every
 *   node without `nodes`. It opens with a `started` event (`{"at": <ms>}`), when the instance
 *   started, so that a page open across a restart reads its layout again.
 * - `GET /plugins/<id>/queue`: what waits in a connector's queue (D73), with each send's nodes and
 *   their cancel conditions, and the sends it coalesced since the start, by pair of nodes; 404
 *   for a node that is not a connector.
 * - `GET /plugins/<id>/view`: the state a node keeps, with its schema, for the viewer (D72); 404
 *   for a node that keeps none, 409 for one not running.
 * - `POST /plugins/<id>/actions/<name>` with the action's input as the body: its output, a 400 for
 *   an input its schema refuses, a 409 when the plugin refuses, with why. Bytes go both ways as
 *   `{ "$bytes": "<base64>" }` (bot-os.md D155): a `Media` in the input (a file the panel sends,
 *   within the body's `MAX_UPLOAD`, 64 MiB, so about 48 MiB of bytes), and in every answer.
 * - `GET /plugins/<id>/files`: a node's files (D149), each with its name, size, media type and
 *   when it was written, what they take together and the limits; read from its instance's store,
 *   whatever the node's state. 404 for no node.
 * - `GET /files`: every node's files (D203), by store: each node's instance's, an instance no node
 *   uses, and the files each plugin's nodes share, each with its plugin, its nodes, its files and
 *   what they take; only the stores that keep any.
 * - `GET /plugins/<id>/files/<name>`: one file's bytes, as its media type; inline for a raster
 *   image (PNG, JPEG, GIF, WebP), as an attachment otherwise, and sandboxed, so that a file a
 *   plugin wrote never runs in the UI's origin. 404 for no node or no such file.
 * - `GET /plugins/<id>/login`: where a connector's login stands (D116), what it asks next;
 *   `POST /plugins/<id>/login {"action": "token", "values": {"token": "…"}}` answers it, and says
 *   where it stands next (a refused answer in its `error`). 404 for a node that offers no login,
 *   409 for one not running or an action not offered now, 400 for a body that is no answer.
 *
 * - `GET /available`: the plugins the instance offers, the image's and the modules' (§7), each
 *   with its ports, schemas, interface and event types, for the editor.
 * - `GET /instances`: the plugin instances kept, each with its plugin and whether a node uses it.
 * - `GET /modules`: the modules installed, with the version each had loaded, and those refused at
 *   the start with why.
 * - `POST /modules`: installs a module, from `{"dir": "/path/in/the/container"}`, from
 *   `{"tarball": "<base64 of a .tar.gz or .tar>"}`, from its files one by one
 *   (`{"files": [{"path": "module.json", "content": "<base64>"}, …]}`, as a folder picked in a
 *   browser gives them), or from the tarball itself as the body (`content-type: application/gzip`,
 *   `application/x-tar` or `application/octet-stream`); it is loaded at the next start. 400 with
 *   why for what is not a module.
 *   `{"git": {"host"?, "repo", "ref", "refType"?, "path", "commit"?}}` installs one module of a
 *   repository at a commit, on GitHub (no host, bot-os.md D67) or a Git server allowed (D102);
 *   `{"github": {…}}` is GitHub's. A folder's or a tarball's may name it (`"name"`), as
 *   its source.
 * - `POST /modules/plan` with a tree's listing (`{"paths": [...], "manifests": {"<path>": "<text>"}}`,
 *   and its `.gitignore` files' text, `"ignores"`, as a folder picked gives it): the modules in it, each with its status against the one installed
 *   and the files it would install and leave out.
 * - `POST /modules/link {"url": "https://github.com/<owner>/<repo>[/tree/<ref>[/<path>]]"}` (or a
 *   link on a Git server allowed; `POST /modules/github` is the same): the link resolved to a
 *   commit, and the modules found in the repository's tarball there, as above.
 * - `POST /modules/updates`: checks the repositories' sources for newer commits now, and answers
 *   the list.
 * - `GET /modules/hosts`: the self-hosted Git servers allowed (`{host, api, token}`: whether each
 *   has a token, never the token), and whether GitHub has one (`github: {token}`, D102, D190).
 *   `POST /modules/hosts {"host": "git.example.lan", "token"?}` adds one, or replaces its token,
 *   once it answers as a Gitea-compatible API; `DELETE /modules/hosts/<host>` forgets one.
 *   `POST /modules/github-token {"token"}` keeps GitHub's token once GitHub takes it, an empty
 *   one forgetting it.
 * - `POST /modules/<id>/rollback`: puts the previous version back (409 when there is none).
 * - `DELETE /modules/<id>`: removes a module, kept as its previous version for a rollback to
 *   restore (bot-os.md D68); 409 with why while the saved graph's nodes use its plugins or another
 *   module imports it, 404 for a module not installed. It takes effect at the next start.
 *
 * Ids and names in a path may be URL-encoded.
 */
import http from 'node:http';
import { z } from 'zod';
import { type Controls } from './controls.ts';
import { type AvailablePlugin } from './core.ts';
import { type LogEntry } from './event-log.ts';
import { type Graph } from './graph.ts';
import { type GraphFileControls, GraphFileError } from './graph-file.ts';
import { type GraphLayoutFile } from './graph-layout.ts';
import { describeNodes } from './graph-view.ts';
import { type InstanceInfo } from './instance-registry.ts';
import { atLeast, levelOfRecord, parseLevel } from './log-levels.ts';
import { loginAnswer } from './login.ts';
import { bytesJson } from './media.ts';
import { type TreeListing } from './module-files.ts';
import { GitError, type HostControls, type RepoPick } from './module-git.ts';
import { type ModuleFile, ModuleInUse, type ModuleSource } from './module-store.ts';
import { ModuleError } from './modules.ts';
import { MAX_RESOLVE } from './people.ts';
import { PORT_TYPE_INFO } from './ports.ts';
import { type SettingsRegistry } from './settings.ts';

/** The most reads one `POST /reads` asks (D173). */
export const MAX_READS = 200;
/** How often an open `GET /changes` stream hears a comment, so that no proxy closes it idle. */
export const HEARTBEAT_MS = 25_000;

/** When this process started (ms since the epoch), as `/changes` tells it as it opens. */
const STARTED_AT = Date.now() - Math.round(process.uptime() * 1000);

/** A `POST /reads` body: reads by node, name and input (each field a text, as a query's). */
function readsOf(body: unknown): { node: string; read: string; input: Record<string, string> }[] {
  const list = (body as { reads?: unknown } | null)?.reads;
  if (!Array.isArray(list)) throw new Error('reads: a list of { node, read, input? }');
  if (list.length > MAX_READS) throw new Error(`reads: at most ${MAX_READS}`);
  return list.map((r: unknown, i) => {
    const { node, read, input } = (r ?? {}) as Record<string, unknown>;
    if (typeof node !== 'string' || typeof read !== 'string')
      throw new Error(`reads.${i}: a node and a read, each a text`);
    const fields = input ?? {};
    if (
      typeof fields !== 'object' ||
      Array.isArray(fields) ||
      Object.values(fields).some((v) => typeof v !== 'string')
    )
      throw new Error(`reads.${i}.input: fields, each a text`);
    return { node, read, input: fields as Record<string, string> };
  });
}

/**
 * The people a body asks the graph's people for (bot-os.md D206, D235): `{ ids }`, each an id or a
 * username as a text, or a whole number (an id kept as one), at most `MAX_RESOLVE`; thrown with why
 * for anything else.
 */
function idsOf(body: unknown): string[] {
  const list = (body as { ids?: unknown } | null)?.ids;
  if (!Array.isArray(list)) throw new Error('ids: a list of ids or usernames');
  if (list.length > MAX_RESOLVE) throw new Error(`ids: at most ${MAX_RESOLVE}`);
  return list.map((id: unknown, i) => {
    if (typeof id === 'string' && id !== '') return id;
    if (Number.isSafeInteger(id)) return String(id);
    throw new Error(`ids.${i}: an id or a username, a text or a whole number`);
  });
}

/** The largest module uploaded, in bytes (base64 in JSON is a third more). */
export const MAX_UPLOAD = 64 * 2 ** 20;

/** A request's body, refused past `max` bytes. */
async function bytes(req: http.IncomingMessage, max = MAX_UPLOAD): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > max) throw new ModuleError(`the body is over ${max} bytes`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function body(req: http.IncomingMessage, max?: number): Promise<unknown> {
  const text = (await bytes(req, max)).toString('utf8');
  return text === '' ? {} : (JSON.parse(text) as unknown);
}

/** The media types a file is served inline as, and the UI shows: raster images, which run nothing. */
const INLINE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

const TARBALL = /^application\/(?:gzip|x-gzip|x-tar|octet-stream)\b/iu;

/** A module's files uploaded one by one (`{"files": [{path, content}]}`), within `MAX_UPLOAD`. */
function moduleFiles(files: unknown[]): ModuleFile[] {
  let total = 0;
  return files.map((f) => {
    const p = field(f, 'path');
    const content = field(f, 'content');
    if (typeof p !== 'string' || typeof content !== 'string')
      throw new ModuleError('files: each is {"path": "…", "content": "<base64>"}');
    const bytes = Buffer.from(content, 'base64');
    total += bytes.length;
    if (total > MAX_UPLOAD) throw new ModuleError(`the files are over ${MAX_UPLOAD} bytes`);
    return { path: p, content: bytes };
  });
}

/** What `POST /modules` installs from: a module's source, or a module of a repository. */
export type ModuleRequest = ModuleSource | { git: RepoPick };

/**
 * A repository's module, as `{"git": {…}}` names it (its `host`, GitHub's when none), or as
 * `{"github": {…}}` does (GitHub's).
 */
function repoPick(g: unknown, github: boolean): RepoPick {
  const text = (key: string): string | undefined => {
    const v = field(g, key);
    return typeof v === 'string' ? v : undefined;
  };
  const refType = text('refType');
  const host = github ? undefined : text('host');
  const repo = text('repo');
  const ref = text('ref');
  const commit = text('commit');
  const commitDate = text('commitDate');
  if (repo === undefined || ref === undefined)
    throw new ModuleError(
      github
        ? 'github: {"repo": "<owner>/<repo>", "ref", "path", "commit"?}'
        : 'git: {"host"?, "repo": "<owner>/<repo>", "ref", "path", "commit"?}'
    );
  return {
    ...(host === undefined ? {} : { host }),
    repo,
    ref,
    path: text('path') ?? '',
    ...(refType === 'branch' || refType === 'tag' || refType === 'commit' ? { refType } : {}),
    ...(commit === undefined ? {} : { commit }),
    ...(commitDate === undefined ? {} : { commitDate }),
  };
}

async function moduleSource(req: http.IncomingMessage): Promise<ModuleRequest> {
  if (TARBALL.test(req.headers['content-type'] ?? '')) return { tarball: await bytes(req) };
  const b = await body(req, Math.ceil(MAX_UPLOAD * 1.4));
  const dir = field(b, 'dir');
  const tarball = field(b, 'tarball');
  const files = field(b, 'files');
  const github = field(b, 'github');
  const git = field(b, 'git');
  const name = field(b, 'name');
  const named = typeof name === 'string' && name !== '' ? { name } : {};
  if (typeof dir === 'string') return { dir };
  if (typeof tarball === 'string') return { tarball: Buffer.from(tarball, 'base64'), ...named };
  if (Array.isArray(files)) return { files: moduleFiles(files), ...named };
  if (typeof github === 'object' && github !== null) return { git: repoPick(github, true) };
  if (typeof git === 'object' && git !== null) return { git: repoPick(git, false) };
  throw new ModuleError(
    'give a dir, a tarball in base64, files, a git (or github) module, or the tarball as the body'
  );
}

/** A tree's listing, as `POST /modules/plan` takes it. */
function treeListing(b: unknown): TreeListing {
  const paths = field(b, 'paths');
  const manifests = field(b, 'manifests');
  const ignores = field(b, 'ignores');
  const texts = (o: unknown): o is Record<string, string> =>
    typeof o === 'object' &&
    o !== null &&
    !Array.isArray(o) &&
    Object.values(o).every((t) => typeof t === 'string');
  if (
    !Array.isArray(paths) ||
    !paths.every((p) => typeof p === 'string') ||
    !texts(manifests) ||
    (ignores !== undefined && !texts(ignores))
  )
    throw new ModuleError(
      'give {"paths": ["…"], "manifests": {"<path>": "<text>"}, "ignores"?: {"<path>": "<text>"}}'
    );
  return {
    paths: paths as string[],
    manifests,
    ...(ignores === undefined ? {} : { ignores }),
  };
}

/** The owner's changes to the modules (module-store.ts), as the wiring offers them. */
export interface ModuleControls {
  report(): unknown;
  /** Installs one module; a repository's only when the wiring offers `lookup`. */
  install(source: ModuleRequest): unknown;
  rollback(id: string): unknown;
  /** Removes a module; refused (`ModuleInUse`) while it is used, with why. */
  remove?(id: string): unknown;
  /** The modules in a tree's listing (module-files.ts). */
  plan?(listing: TreeListing): unknown;
  /** A repository link's modules (module-git.ts). */
  lookup?(url: string): Promise<unknown>;
  /** Checks the repositories' sources for updates now, and answers the list. */
  checkUpdates?(): Promise<unknown>;
  /** The self-hosted Git servers allowed (module-hosts.ts). */
  hosts?: HostControls;
}

/**
 * The header by which the web UI's server says who asks (its session, bot-os.md D75); a request
 * without it came through the container's loopback. The server drops the one a browser sends.
 */
export const ACTOR_HEADER = 'x-megabottron-by';
/** Who asks, as a save of the graph records it. */
const actorOf = (req: http.IncomingMessage): string => {
  const h = req.headers[ACTOR_HEADER];
  return typeof h === 'string' && h !== '' ? h : 'the control API (loopback)';
};

const field = (v: unknown, key: string): unknown =>
  typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined;

export interface ControlOptions {
  controls: Controls;
  settings: SettingsRegistry;
  /** The graph the instance runs (`core.graph()`), its secrets redacted. */
  graph?: () => Graph | undefined;
  /**
   * The event log's records from `from` to `to` of the types `match` takes, in time order
   * (`EventLog.recordsSince`, through its index, D229).
   */
  records?: (from: number, to: number, match: (type: string) => boolean) => LogEntry[];
  /** The time now, for the event log's span. */
  now?: () => number;
  /** The plugins the instance offers (`core.available()`). */
  available?: () => AvailablePlugin[];
  /** The modules: listed, installed, rolled back (§7). */
  modules?: ModuleControls;
  /** The plugin instances kept, apart from the nodes (`core.instances()`, §2.2). */
  instances?: () => InstanceInfo[];
  /** The saved graph's file: read, checked, saved, rolled back (§2.3). */
  graphFile?: GraphFileControls;
  /** The graph editor's layout (D196): the columns its nodes are pinned to. */
  graphLayout?: Pick<GraphLayoutFile, 'read' | 'write'>;
  /**
   * Applies the saved graph: the instance stops, its state kept, and exits for its supervisor
   * (Docker's `restart: unless-stopped`) to start it again. Called once the answer has gone.
   */
  restart?: () => void;
  /** The release the instance runs, and the commit its image was built from when known. */
  build?: Build;
  /** When the instance started (ms since the epoch); this process's start by default. */
  startedAt?: number;
}

/** A release, and the commit its image was built from (unknown outside a published image). */
export interface Build {
  version: string;
  commit?: string;
}

const HOUR = 3_600_000;

/** A whole number from the query, within bounds, else the default. */
function bounded(v: string | null, fallback: number, max: number): number {
  const n = v === null ? Number.NaN : Number(v);
  return Number.isInteger(n) && n > 0 ? Math.min(n, max) : fallback;
}

/** How many of `states` are in each state. */
function byState(states: { state: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const { state } of states) out[state] = (out[state] ?? 0) + 1;
  return out;
}

/** The control API as a request handler, for any server. */
export function controlHandler(
  o: ControlOptions
): (req: http.IncomingMessage, res: http.ServerResponse) => void {
  const { controls, settings } = o;
  return (req, res) => {
    // Bytes in an answer (a read's media, D155) go as `{ "$bytes": "<base64>" }`.
    const json = (value: unknown): string => `${JSON.stringify(value, bytesJson)}\n`;
    const send = (status: number, text: string): void => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(text);
    };
    const reply = (status: number, value: unknown): void => send(status, json(value));
    const handle = async (): Promise<void> => {
      const url = new URL(req.url ?? '/', 'http://control');
      const route = url.pathname;
      const post = req.method === 'POST';
      const put = req.method === 'PUT';
      const gf = o.graphFile;
      if (post && route === '/reads') {
        let asked: ReturnType<typeof readsOf>;
        try {
          asked = readsOf(JSON.parse((await bytes(req)).toString('utf8') || 'null'));
        } catch (e) {
          return reply(400, { error: e instanceof Error ? e.message : String(e) });
        }
        // Each timed with its answer's serialization, in its node's cost (D172).
        const parts = asked.map((a) => {
          const start = performance.now();
          const r = controls.read(a.node, a.read, a.input);
          const text = JSON.stringify(r, bytesJson);
          controls.served(a.node, performance.now() - start, Buffer.byteLength(text));
          return text;
        });
        return send(200, `{"answers":[${parts.join(',')}]}\n`);
      }
      const style = /^\/views\/([^/]+)\/(?:(style\.css)|files\/(.+))$/u.exec(route);
      if (!post && !put && style !== null) {
        const id = decodeURIComponent(style[1] ?? '');
        if (style[2] !== undefined) {
          const css = controls.viewSheet(id);
          if (css === undefined) return reply(404, { error: `${id} has no stylesheet` });
          res.writeHead(200, {
            'content-type': 'text/css; charset=utf-8',
            'cache-control': 'no-store',
          });
          res.end(css);
          return;
        }
        const picture = controls.viewPicture(id, decodeURIComponent(style[3] ?? ''));
        if (picture === undefined) return reply(404, { error: 'no such picture' });
        res.writeHead(200, {
          'content-type': picture.type,
          'cache-control': 'no-store',
          'content-security-policy': "default-src 'none'; sandbox",
        });
        res.end(picture.data);
        return;
      }
      // A module's widget's bundle (D200): long kept by the browser when its address carries its
      // content's hash (`?v=`), which any change to it changes; never otherwise.
      const widget = /^\/widgets\/([^/]+)\/([^/]+)\.js$/u.exec(route);
      if (!post && !put && widget !== null) {
        const ref = `${decodeURIComponent(widget[1] ?? '')}/${decodeURIComponent(widget[2] ?? '')}`;
        const bundle = controls.widgetBundle(ref);
        if (bundle === undefined) return reply(404, { error: `no widget ${ref}` });
        if ('error' in bundle) return reply(409, { error: `widget ${ref}: ${bundle.error}` });
        res.writeHead(200, {
          'content-type': 'text/javascript; charset=utf-8',
          'cache-control':
            url.searchParams.get('v') === bundle.hash
              ? 'private, max-age=31536000, immutable'
              : 'no-store',
        });
        res.end(bundle.data);
        return;
      }
      if (!post && !put && route === '/changes') {
        const wanted = url.searchParams.get('nodes');
        const only = wanted === null ? undefined : new Set(wanted.split(',').filter(Boolean));
        res.writeHead(200, {
          'content-type': 'text/event-stream',
          'cache-control': 'no-store',
          // No proxy buffers it.
          'x-accel-buffering': 'no',
        });
        // When the instance started: an open page tells a restart from a broken stream by it, and
        // reads its layout again (a module upgraded since, D170).
        res.write(
          `: open\n\nevent: started\ndata: ${JSON.stringify({ at: o.startedAt ?? STARTED_AT })}\n\n`
        );
        const stop = controls.changes((nodes) => {
          const told = [...nodes].filter((n) => only === undefined || only.has(n));
          if (told.length > 0)
            res.write(`event: changed\ndata: ${JSON.stringify({ nodes: told })}\n\n`);
        });
        const beat = setInterval(() => res.write(': beat\n\n'), HEARTBEAT_MS);
        beat.unref();
        // The response's close, not the request's (which closes once its empty body is read).
        res.on('close', () => {
          clearInterval(beat);
          stop();
        });
        return;
      }
      if (!post && !put && route === '/status') {
        const refused = gf?.problems() ?? [];
        return reply(200, {
          ...controls.status(),
          ...(refused.length === 0 ? {} : { graph: { refused } }),
        });
      }
      const gl = o.graphLayout;
      if (gl !== undefined && route === '/graph/layout' && (put || !post)) {
        if (!put) return reply(200, gl.read());
        try {
          return reply(200, gl.write(await body(req)));
        } catch (e) {
          if (e instanceof z.ZodError) return reply(400, { error: e.message });
          throw e;
        }
      }
      if (gf !== undefined && route === '/graph/file' && (put || !post)) {
        if (!put) return reply(200, gf.file());
        try {
          return reply(200, gf.save(await body(req), actorOf(req)));
        } catch (e) {
          if (e instanceof GraphFileError)
            return reply(400, { error: e.message, problems: e.problems });
          throw e;
        }
      }
      const config = /^\/plugins\/([^/]+)\/config$/u.exec(route);
      if (gf !== undefined && config !== null && !put) {
        const id = decodeURIComponent(config[1] ?? '');
        if (!post) {
          const shown = gf.nodeConfig(id);
          return shown === undefined ? reply(404, { error: `no node ${id}` }) : reply(200, shown);
        }
        try {
          return reply(200, gf.setConfig(id, await body(req), actorOf(req)));
        } catch (e) {
          if (e instanceof GraphFileError)
            return reply(e.status ?? 400, {
              error: e.message,
              ...(e.problems.length === 0 ? {} : { problems: e.problems }),
            });
          throw e;
        }
      }
      if (gf !== undefined && post && route === '/graph/check')
        return reply(200, gf.check(await body(req)));
      const history = /^\/graph\/history(?:\/([^/]+)(\/rollback)?)?$/u.exec(route);
      if (gf !== undefined && (route === '/graph/rollback' ? post : history !== null)) {
        const id = history?.[1] === undefined ? undefined : decodeURIComponent(history[1]);
        const rollingBack = history?.[2] !== undefined;
        try {
          if (route === '/graph/rollback') return reply(200, gf.rollback(actorOf(req)));
          if (id === undefined && !post) return reply(200, gf.history());
          if (id !== undefined && !post && !rollingBack) return reply(200, gf.version(id));
          if (id !== undefined && post && rollingBack)
            return reply(200, gf.rollbackTo(id, actorOf(req)));
        } catch (e) {
          if (e instanceof GraphFileError)
            return reply(e.status ?? 409, {
              error: e.message,
              ...(e.problems.length === 0 ? {} : { problems: e.problems }),
            });
          throw e;
        }
      }
      if (post && route === '/restart' && o.restart !== undefined) {
        const restart = o.restart;
        res.on('finish', () => restart());
        return reply(200, { restarting: true });
      }
      if (!post && route === '/instance') {
        const { off, plugins } = controls.status();
        const memory = process.memoryUsage();
        return reply(200, {
          off,
          ...o.build,
          uptimeS: Math.round(process.uptime()),
          node: process.version,
          memoryMb: {
            rss: Math.round(memory.rss / 2 ** 20),
            heap: Math.round(memory.heapUsed / 2 ** 20),
          },
          plugins: byState(plugins),
          accounts: byState(
            controls.accounts().map((a) => ({ state: a.connection?.state ?? a.state }))
          ),
        });
      }
      if (!post && route === '/accounts') return reply(200, controls.accounts());
      const surfaces = /^\/accounts\/([^/]+)\/surfaces$/u.exec(route);
      if (!post && surfaces !== null) {
        const search = url.searchParams.get('search');
        const query = {
          ...(search === null ? {} : { search }),
          limit: bounded(url.searchParams.get('limit'), 50, 500),
        };
        let view: unknown;
        try {
          view = await controls.surfaces(
            decodeURIComponent(surfaces[1] ?? ''),
            query,
            url.searchParams.get('peers') === '1'
          );
        } catch (e) {
          return reply(409, { error: e instanceof Error ? e.message : String(e) });
        }
        return view === undefined ? reply(404, { error: 'no such connector' }) : reply(200, view);
      }
      const people = /^\/accounts\/([^/]+)\/people$/u.exec(route);
      if (!post && people !== null) {
        const search = url.searchParams.get('search');
        const view = controls.people(decodeURIComponent(people[1] ?? ''), {
          ...(search === null ? {} : { search }),
          limit: bounded(url.searchParams.get('limit'), 200, 1000),
        });
        return view === undefined ? reply(404, { error: 'no such connector' }) : reply(200, view);
      }
      if (post && route === '/people/resolve') {
        let ids: string[];
        try {
          ids = idsOf(JSON.parse((await bytes(req)).toString('utf8') || 'null'));
        } catch (e) {
          return reply(400, { error: e instanceof Error ? e.message : String(e) });
        }
        return reply(200, { people: controls.resolvePeople(ids) });
      }
      if (!post && route === '/drift') return reply(200, controls.drift());
      if (!post && !put && route === '/files') return reply(200, controls.allFiles());
      if (!post && route === '/events' && o.records !== undefined) {
        const limit = bounded(url.searchParams.get('limit'), 100, 1000);
        const hours = bounded(url.searchParams.get('hours'), 24, 24 * 7);
        const type = url.searchParams.get('type') ?? '';
        const level = parseLevel(url.searchParams.get('level') ?? undefined) ?? 'debug';
        const now = (o.now ?? Date.now)();
        const records = o
          .records(now - hours * HOUR, now, (t) => t.startsWith(type))
          .filter((r) => atLeast(levelOfRecord(r), level));
        return reply(200, records.slice(-limit).reverse());
      }
      if (!post && route === '/graph' && o.graph !== undefined)
        return reply(200, o.graph() ?? null);
      if (!post && route === '/graph/view' && o.graph !== undefined) {
        const graph = o.graph();
        if (graph === undefined) return reply(200, null);
        return reply(200, {
          graph,
          portTypes: PORT_TYPE_INFO,
          nodes: describeNodes(controls.nodes(), graph),
          widgets: controls.widgetCatalog(),
        });
      }
      if (!post && route === '/available' && o.available !== undefined)
        return reply(200, o.available());
      if (!post && route === '/instances' && o.instances !== undefined)
        return reply(200, o.instances());
      const mods = o.modules;
      const lookup =
        mods?.lookup === undefined
          ? undefined
          : async () => {
              const url = field(await body(req), 'url');
              if (typeof url !== 'string')
                throw new ModuleError('give {"url": "<a repository\'s link>"}');
              return mods.lookup?.(url);
            };
      const moduleRoutes: Record<string, (() => Promise<unknown>) | undefined> = {
        'POST /modules': async () => mods?.install(await moduleSource(req)),
        'POST /modules/plan':
          mods?.plan === undefined
            ? undefined
            : async () => mods.plan?.(treeListing(await body(req))),
        'POST /modules/link': lookup,
        'POST /modules/github': lookup,
        'POST /modules/hosts':
          mods?.hosts === undefined
            ? undefined
            : async () => {
                const b = await body(req);
                const host = field(b, 'host');
                const token = field(b, 'token');
                if (typeof host !== 'string' || (token !== undefined && typeof token !== 'string'))
                  throw new ModuleError(
                    'give {"host": "git.example.lan", "token"?: "<its token>"}'
                  );
                return mods.hosts?.add({ host, ...(typeof token === 'string' ? { token } : {}) });
              },
        'POST /modules/github-token':
          mods?.hosts === undefined
            ? undefined
            : async () => {
                const token = field(await body(req), 'token');
                if (typeof token !== 'string')
                  throw new ModuleError('give {"token": "<a GitHub token>"}, or "" to forget it');
                return mods.hosts?.setGithubToken(token);
              },
        'POST /modules/updates':
          mods?.checkUpdates === undefined
            ? undefined
            : () => mods.checkUpdates?.() as Promise<unknown>,
      };
      const moduleRoute = post ? moduleRoutes[`POST ${route}`] : undefined;
      if (mods !== undefined && route === '/modules' && !post) return reply(200, mods.report());
      if (mods?.hosts !== undefined && route === '/modules/hosts' && req.method === 'GET')
        return reply(200, mods.hosts.list());
      const host = /^\/modules\/hosts\/([^/]+)$/u.exec(route);
      if (req.method === 'DELETE' && mods?.hosts !== undefined && host !== null) {
        try {
          return reply(200, mods.hosts.remove(decodeURIComponent(host[1] ?? '')));
        } catch (e) {
          if (e instanceof GitError) return reply(e.status, { error: e.message });
          throw e;
        }
      }
      if (mods !== undefined && moduleRoute !== undefined) {
        try {
          return reply(200, await moduleRoute());
        } catch (e) {
          if (e instanceof GitError) return reply(e.status, { error: e.message });
          if (e instanceof ModuleError) return reply(400, { error: e.message });
          throw e;
        }
      }
      const rollback = /^\/modules\/([^/]+)\/rollback$/u.exec(route);
      if (post && mods !== undefined && rollback !== null) {
        try {
          return reply(200, mods.rollback(decodeURIComponent(rollback[1] ?? '')));
        } catch (e) {
          if (e instanceof ModuleError) return reply(409, { error: e.message });
          throw e;
        }
      }
      const removing = /^\/modules\/([^/]+)$/u.exec(route);
      if (req.method === 'DELETE' && mods?.remove !== undefined && removing !== null) {
        try {
          return reply(200, mods.remove(decodeURIComponent(removing[1] ?? '')));
        } catch (e) {
          if (e instanceof ModuleInUse) return reply(409, { error: e.message });
          if (e instanceof ModuleError) return reply(404, { error: e.message });
          throw e;
        }
      }
      if (post && route === '/off') return reply(200, { off: true, result: controls.turnOff() });
      if (post && route === '/on') return reply(200, { off: false, result: controls.turnOn() });
      if (post && route === '/kill') return reply(200, { result: controls.kill().text });
      if (route === '/settings') {
        if (post) {
          const b = await body(req);
          const refused = settings.set(String(field(b, 'key')), field(b, 'value'));
          if (refused !== undefined) return reply(400, { error: refused });
        }
        return reply(200, settings.current());
      }
      const f = /^\/plugins\/([^/]+)\/files(?:\/([^/]+))?$/u.exec(route);
      if (f !== null && !post && !put) {
        const [, rawId = '', rawName] = f;
        const id = decodeURIComponent(rawId);
        if (rawName === undefined) {
          const r = controls.files(id);
          return r === undefined ? reply(404, { error: `no plugin ${id}` }) : reply(200, r);
        }
        const name = decodeURIComponent(rawName);
        const r = controls.file(id, name);
        if (r === undefined) return reply(404, { error: `${id} keeps no file ${name}` });
        const inline = INLINE.has(r.info.type);
        res.writeHead(200, {
          'content-type': r.info.type,
          'content-length': String(r.bytes.byteLength),
          // The name's characters are a document's: nothing to escape.
          'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${name}"`,
          'content-security-policy': "default-src 'none'; sandbox",
          'x-content-type-options': 'nosniff',
          'cache-control': 'no-store',
        });
        res.end(r.bytes);
        return;
      }
      const m =
        /^\/plugins\/([^/]+)\/(clear-stop|kill|state|actions|view|queue|login)(?:\/([^/]+))?$/u.exec(
          route
        );
      if (m !== null) {
        const [, rawId = '', what, rawName] = m;
        const id = decodeURIComponent(rawId);
        const name = rawName === undefined ? undefined : decodeURIComponent(rawName);
        if (post && what === 'clear-stop' && name === undefined) {
          const refused = controls.clearStop(id);
          return refused === undefined
            ? reply(200, { cleared: id })
            : reply(409, { error: refused });
        }
        if (post && what === 'kill' && name === undefined) {
          const r = controls.killNode(id);
          return 'result' in r ? reply(200, r) : reply(409, r);
        }
        if (!post && what === 'state' && name !== undefined) {
          // A read's input is its query's parameters, each a text (`?path=inventory.items`).
          const input = Object.fromEntries(url.searchParams);
          // Timed with its answer's serialization, and its bytes counted, in the node's cost (D172).
          const start = performance.now();
          const r = controls.read(id, name, input);
          const text = 'error' in r ? json(r) : json(r.value);
          controls.served(id, performance.now() - start, Buffer.byteLength(text));
          return send('error' in r ? 404 : 200, text);
        }
        if (!post && what === 'queue' && name === undefined) {
          const r = controls.queue(id);
          return r === undefined ? reply(404, { error: `${id} is no connector` }) : reply(200, r);
        }
        if (!post && what === 'view' && name === undefined) {
          const r = controls.view(id);
          if (r === undefined) return reply(404, { error: `${id} keeps no state to view` });
          return 'error' in r ? reply(409, r) : reply(200, r.value);
        }
        if (what === 'login' && name === undefined) {
          let r: Awaited<ReturnType<typeof controls.loginAct>>;
          if (post) {
            const answer = loginAnswer(await body(req));
            if ('error' in answer) return reply(400, answer);
            r = await controls.loginAct(id, answer.action, answer.values);
          } else r = controls.login(id);
          if (r === undefined) return reply(404, { error: `${id} offers no login` });
          return 'error' in r ? reply(409, r) : reply(200, r.value);
        }
        if (post && what === 'actions' && name !== undefined) {
          const r = await controls.act(id, name, await body(req));
          if ('output' in r) return reply(200, r.output ?? null);
          return reply(r.refused === true ? 409 : 400, { error: r.error });
        }
      }
      reply(404, { error: 'not found' });
    };
    handle().catch((err: unknown) => reply(400, { error: String(err) }));
  };
}

/** The control API on a server of its own: the wiring's, on the container's loopback. */
export function controlServer(o: ControlOptions): http.Server {
  return http.createServer(controlHandler(o));
}
