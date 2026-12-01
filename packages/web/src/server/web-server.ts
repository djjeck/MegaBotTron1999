/**
 * The web UI's server (docs/bot-os.md P16, D26, D40, D43): the React app that Vite built
 * (`dist/`), and the core's control API (`controlHandler`, docs/bot-os-api.md §4.11) under `/api/`,
 * only behind the owner's login. It knows no game and no plugin: the pages are made from what the
 * control API says.
 *
 * - `GET /api/session`: whether the request is logged in, and the process's `boot` id, a random one
 *   per start, by which the page sees that a restart has happened (its session outlives it).
 * - `POST /api/login {"password": "…"}`: a session cookie, or 401; 429 with `Retry-After` past the
 *   limit of failed logins (`auth.ts`).
 * - `POST /api/logout`: the session ended, the cookie cleared.
 * - `/api/<route>`: the control API's `/<route>`, logged in only (401 otherwise).
 * - `/v/<path>/…` (docs/bot-os.md D170): a view's page, the app and the API as at the root, so that
 *   the app's addresses, all relative, hold under it; `/v/<path>` is sent on to `/v/<path>/`.
 * - Anything else: a file of the built app, `index.html` for a path it does not have; 503 while
 *   the app is not built.
 *
 * Fail closed: without the `web_ui_password` secret, or with one too short, there is no server at
 * all (`startWebUi`), and the instance runs as without a UI. A POST, a PUT or a DELETE must come from
 * the UI's own origin and carry JSON or no body at all, so that no other site's page can make one
 * (beside SameSite=Strict; a form always sends a body, and a type that is not JSON). The
 * cookie is `Secure` when the request came over HTTPS (TLS here, or `X-Forwarded-Proto: https`
 * from the proxy in front).
 */
import { ACTOR_HEADER } from '@megabottron1999/core';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { IMPORT_MAP } from '#src/widget-runtime.ts';
import {
  LoginLimiter,
  MIN_PASSWORD,
  samePassword,
  SESSION_COOKIE,
  SESSION_MS,
  Sessions,
  type SessionStore,
} from './auth.ts';

/** The Docker secret that holds the owner's password. */
export const WEB_SECRET = 'web_ui_password';
/** The app as Vite builds it (`npm run build`). */
export const DIST = path.resolve(import.meta.dirname, '../../dist');

type Handler = (req: http.IncomingMessage, res: http.ServerResponse) => void;

export interface WebOptions {
  password: string;
  /** The control API (`controlHandler`), reached under `/api/`. */
  api: Handler;
  /** The built app; `DIST` by default. */
  dist?: string;
  now?: () => number;
  /** A session's length (`SESSION_MS`). */
  sessionMs?: number;
  /** Where the sessions are kept across restarts (the core's own store); memory only without. */
  store?: SessionStore;
  /** Failed logins allowed per client within `windowMs`. */
  maxFailures?: number;
  windowMs?: number;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.map': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
};

/**
 * The page's one inline script, its import map (docs/bot-os.md D200, `widget-runtime.ts`), allowed by
 * its hash: a module's widget imports the page's React through it.
 */
export const IMPORT_MAP_HASH = `'sha256-${crypto.createHash('sha256').update(IMPORT_MAP).digest('base64')}'`;

const SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy':
    `default-src 'self'; script-src 'self' ${IMPORT_MAP_HASH}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; ` +
    "connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
};

/** A view's page (D170): `/v/<path>`, then what it serves under it, the app or the API. */
export const VIEW_ROUTE = /^\/v\/([a-z][a-z0-9]*(?:-[a-z0-9]+)*)(\/.*)?$/u;

/** The largest body a login may have. */
const MAX_LOGIN = 4096;

function cookies(req: http.IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const eq = part.indexOf('=');
    if (eq > 0) out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}

/** Whether the request came over HTTPS, here or at the proxy in front. */
function overHttps(req: http.IncomingMessage): boolean {
  const proto = req.headers['x-forwarded-proto'];
  const first = (Array.isArray(proto) ? proto[0] : proto)?.split(',')[0]?.trim();
  return (req.socket as { encrypted?: boolean }).encrypted === true || first === 'https';
}

/** Whether a request carries no body: no length, or a zero one, and no chunked one. */
function bodiless(req: http.IncomingMessage): boolean {
  const length = req.headers['content-length'];
  return req.headers['transfer-encoding'] === undefined && (length === undefined || length === '0');
}

/**
 * Why a POST, a PUT or a DELETE is not the UI's own, or undefined when it is: a body must be JSON
 * (an empty one needs no type: a bare `POST /restart`), and the request from the page's origin when
 * the browser says where from (`Origin`, or `Sec-Fetch-Site`).
 */
function notOwn(req: http.IncomingMessage): string | undefined {
  const type = req.headers['content-type'];
  if (type === undefined ? !bodiless(req) : !/^application\/json\b/iu.test(type))
    return 'not from this page: a body must be sent as content-type: application/json';
  const origin = req.headers.origin;
  const foreign = 'not from this page: sent from another origin';
  if (origin !== undefined) {
    const host = req.headers.host ?? '';
    return origin === `http://${host}` || origin === `https://${host}` ? undefined : foreign;
  }
  const site = req.headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none' ? undefined : foreign;
}

async function readBody(req: http.IncomingMessage, max: number): Promise<string | undefined> {
  let text = '';
  for await (const chunk of req) {
    text += String(chunk);
    if (text.length > max) return undefined;
  }
  return text;
}

/** The web UI as a request handler. */
export function webHandler(o: WebOptions): Handler {
  const now = o.now ?? Date.now;
  const dist = o.dist ?? DIST;
  const sessions = new Sessions({
    now,
    password: o.password,
    ...(o.sessionMs === undefined ? {} : { ttlMs: o.sessionMs }),
    ...(o.store === undefined ? {} : { store: o.store }),
  });
  const boot = crypto.randomBytes(8).toString('hex');
  const limiter = new LoginLimiter({
    now,
    ...(o.maxFailures === undefined ? {} : { max: o.maxFailures }),
    ...(o.windowMs === undefined ? {} : { windowMs: o.windowMs }),
  });

  const json = (res: http.ServerResponse, status: number, value: unknown, headers = {}): void => {
    res.writeHead(status, {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      ...headers,
    });
    res.end(`${JSON.stringify(value)}\n`);
  };

  const cookie = (req: http.IncomingMessage, value: string, maxAgeS: number): string =>
    [
      `${SESSION_COOKIE}=${value}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAgeS}`,
      ...(overHttps(req) ? ['Secure'] : []),
    ].join('; ');

  const login = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    const client = req.socket.remoteAddress ?? '';
    const wait = limiter.retryIn(client);
    if (wait > 0) {
      const s = Math.ceil(wait / 1000);
      return json(
        res,
        429,
        { error: 'too many failed logins', retryAfterS: s },
        { 'retry-after': String(s) }
      );
    }
    const text = await readBody(req, MAX_LOGIN);
    let given: unknown;
    try {
      given =
        text === undefined ? undefined : (JSON.parse(text) as { password?: unknown }).password;
    } catch {
      given = undefined;
    }
    if (typeof given !== 'string' || !samePassword(given, o.password)) {
      limiter.failed(client);
      return json(res, 401, { error: 'wrong password' });
    }
    limiter.succeeded(client);
    const token = sessions.create();
    const maxAgeS = Math.floor((o.sessionMs ?? SESSION_MS) / 1000);
    json(res, 200, { authenticated: true }, { 'set-cookie': cookie(req, token, maxAgeS) });
  };

  const serveFile = (req: http.IncomingMessage, res: http.ServerResponse, route: string): void => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { allow: 'GET, HEAD' });
      res.end();
      return;
    }
    const index = path.join(dist, 'index.html');
    if (!fs.existsSync(index)) {
      res.writeHead(503, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('The web UI is not built: npm run build\n');
      return;
    }
    let file = path.resolve(dist, `.${decodeURIComponent(route)}`);
    const inside = file.startsWith(`${path.resolve(dist)}${path.sep}`);
    if (!inside || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = index;
    const hashed = path.basename(path.dirname(file)) === 'assets';
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
    });
    if (req.method === 'HEAD') res.end();
    else fs.createReadStream(file).pipe(res);
  };

  return (req, res) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    // Only this server says who asks (D75): never the browser.
    delete req.headers[ACTOR_HEADER];
    const handle = async (): Promise<void> => {
      const url = new URL(req.url ?? '/', 'http://web');
      // A view's page (D170): the app under /v/<path>/, as at the root.
      const view = VIEW_ROUTE.exec(url.pathname);
      if (view !== null && view[2] === undefined) {
        res.writeHead(308, { location: `${view[1] ?? ''}/${url.search}` });
        res.end();
        return;
      }
      const route = view === null ? url.pathname : (view[2] as string);
      if (route !== '/api' && !route.startsWith('/api/')) return serveFile(req, res, route);
      const post = req.method === 'POST';
      // Every request that changes something (a POST, the graph's PUT, a module's DELETE) is the
      // page's own.
      const change = req.method !== 'GET' && req.method !== 'HEAD';
      const refused = change ? notOwn(req) : undefined;
      if (refused !== undefined) return json(res, 403, { error: refused });
      const token = cookies(req)[SESSION_COOKIE];
      if (route === '/api/session')
        return json(res, 200, { authenticated: sessions.valid(token), boot });
      if (post && route === '/api/login') return login(req, res);
      if (post && route === '/api/logout') {
        sessions.end(token);
        return json(res, 200, { authenticated: false }, { 'set-cookie': cookie(req, '', 0) });
      }
      if (!sessions.valid(token)) return json(res, 401, { error: 'log in first' });
      req.url = `${route.slice('/api'.length) || '/'}${url.search}`;
      // Who asks, for the records of what the owner changes (bot-os.md D75): this session, by the
      // start of its token's hash (the store keeps the hash, never the token).
      const hash = crypto
        .createHash('sha256')
        .update(token ?? '')
        .digest('hex');
      req.headers[ACTOR_HEADER] = `the web UI (session ${hash.slice(0, 8)})`;
      o.api(req, res);
    };
    handle().catch((err: unknown) => {
      if (!res.headersSent) json(res, 400, { error: String(err) });
      else res.end();
    });
  };
}

/** Why the password cannot open the UI, or undefined. */
export function passwordRefusal(password: string | undefined): string | undefined {
  if (password === undefined || password === '')
    return `no ${WEB_SECRET} secret, nor WEB_UI_PASSWORD`;
  if (password.length < MIN_PASSWORD)
    return `the ${WEB_SECRET} secret is shorter than ${MIN_PASSWORD} characters`;
  return undefined;
}

/**
 * The web UI's server, listening on `port` (all interfaces, for the proxy on the container's
 * network), when the owner's password is provided; none otherwise, with why (fail closed).
 */
export function startWebUi(o: {
  secrets: { read(name: string): string | undefined };
  api: Handler;
  port: number;
  host?: string;
  dist?: string;
  /** Where the sessions are kept across restarts: the core's own store. */
  store?: SessionStore;
  now?: () => number;
  print: (line: string) => void;
}): http.Server | undefined {
  const password = o.secrets.read(WEB_SECRET);
  const refused = passwordRefusal(password);
  if (refused !== undefined || password === undefined) {
    o.print(`web UI: off (${refused ?? ''})`);
    return undefined;
  }
  const server = http.createServer(
    webHandler({
      password,
      api: o.api,
      ...(o.dist === undefined ? {} : { dist: o.dist }),
      ...(o.store === undefined ? {} : { store: o.store }),
      ...(o.now === undefined ? {} : { now: o.now }),
    })
  );
  server.listen(o.port, o.host ?? '0.0.0.0');
  o.print(`web UI: on port ${o.port}`);
  return server;
}
