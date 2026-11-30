/**
 * The hosts the shell fetches modules from (docs/bot-os-api.md §7.4, bot-os.md D102, D190, #48):
 * GitHub, always, and the self-hosted Git servers the owner has added, each with its token, or none
 * for its public repositories. Nothing is fetched from any other host.
 *
 * The owner adds a server on the Modules page (`POST /modules/hosts`): its host (`git.example.lan`,
 * with a port if it has one) and its token, typed there. It is added once it answers as a
 * Gitea-compatible API (`GET /api/v1/version`), with the token if one is given. A GitHub token,
 * which raises its API's limit of 60 requests an hour, is typed there too
 * (`POST /modules/github-token`), checked with GitHub. The list and the tokens are kept in the core's store
 * (`<data>/core/git-servers.json`), sealed under `bot_os_key` (a `SealedStore`, D123): no Docker
 * secret (D190). A token is marked secret as it is read or typed (`remember`), so that it is
 * redacted from everything logged; it is never answered back, only whether a host has one, and is
 * sent to its host only (module-gitea.ts). A server added before 0.1.91 named the Docker secret its
 * token was in (`secret`): that name is no longer read, and is reported so that the page asks for
 * the token itself.
 */
import {
  GitError,
  type GitHost,
  GITHUB_HOST,
  type HostControls,
  HostNotAllowed,
} from './module-git.ts';
import { Gitea } from './module-gitea.ts';

/** A self-hosted Git server allowed, as kept: its host, its API's kind, and its token if any. */
export interface GitServer {
  host: string;
  api: 'gitea';
  /** Its token; none for public repositories only. */
  token?: string;
  /** The Docker secret its token was in, before 0.1.91 (D190): no longer read. */
  secret?: string;
}

/** A server as the control API reports it: whether it has a token, never the token. */
export interface GitServerView {
  host: string;
  api: 'gitea';
  token: boolean;
  /** The Docker secret its token was in, no longer read (D190): its token is to be typed. */
  secret?: string;
}

/** The servers allowed, and whether GitHub is given a token. */
export interface GitServersReport {
  servers: GitServerView[];
  github: { token: boolean };
}

export interface GitHostListOptions {
  /** Where the list and its tokens are kept: the core's store, sealed (`SealedStore`). */
  store: { read(name: string): unknown; write(name: string, value: unknown): void };
  /** GitHub, always allowed; `verify` checks a token before it is kept. */
  github: GitHost & { verify(token: string): Promise<void> };
  /** Marks a token secret, to be redacted (`Secrets.remember`). */
  remember: (value: string) => void;
  fetch?: typeof globalThis.fetch;
}

/** The core store's document of the servers allowed, and of GitHub's token. */
export const SERVERS_DOC = 'git-servers';

interface ServersDoc {
  servers?: unknown;
  github?: { token?: unknown };
}

/**
 * A host as the owner types it, normalised as links name it: `git.example.lan`, `GIT.example.lan:3000`,
 * `https://git.example.lan/` are taken; a path, `http://` or credentials are refused.
 */
export function hostName(text: string): string {
  const t = text.trim().replace(/\/+$/u, '');
  if (/^[a-z][a-z0-9+.-]*:\/\//iu.test(t) && !/^https:\/\//iu.test(t))
    throw new GitError(`${text}: a Git server is reached over https only`, 400);
  let url: URL;
  try {
    url = new URL(/^https:\/\//iu.test(t) ? t : `https://${t}`);
  } catch {
    throw new GitError(`${text} is not a host: give it as git.example.lan`, 400);
  }
  if (
    url.pathname !== '/' ||
    url.username !== '' ||
    url.search !== '' ||
    url.hash !== '' ||
    t === ''
  )
    throw new GitError(
      `${text} is not a host: give it as git.example.lan (a server under a path is not supported)`,
      400
    );
  if (url.host === GITHUB_HOST || url.host === `www.${GITHUB_HOST}`)
    throw new GitError('GitHub is always allowed: no need to add it', 400);
  return url.host;
}

/** The hosts allowed: GitHub's, and the servers the owner added. */
export class GitHostList implements HostControls {
  private readonly o: GitHostListOptions;
  private readonly hosts = new Map<string, Gitea>();

  constructor(o: GitHostListOptions) {
    this.o = o;
  }

  private doc(): ServersDoc {
    return (this.o.store.read(SERVERS_DOC) as ServersDoc | undefined) ?? {};
  }

  /** The servers allowed, as kept, their tokens marked secret. */
  servers(): GitServer[] {
    const kept = this.doc().servers;
    const servers = (Array.isArray(kept) ? (kept as GitServer[]) : []).filter(
      (s) => typeof s.host === 'string' && s.api === 'gitea'
    );
    for (const s of servers) if (typeof s.token === 'string') this.o.remember(s.token);
    return servers;
  }

  /** GitHub's token, if one is kept, marked secret: read by GitHub's client as it asks. */
  githubToken(): string | undefined {
    const token = this.doc().github?.token;
    if (typeof token !== 'string') return undefined;
    this.o.remember(token);
    return token;
  }

  list(): GitServersReport {
    return {
      servers: this.servers().map((s) => ({
        host: s.host,
        api: s.api,
        token: typeof s.token === 'string',
        ...(typeof s.token !== 'string' && s.secret !== undefined ? { secret: s.secret } : {}),
      })),
      github: { token: this.githubToken() !== undefined },
    };
  }

  private gitea(s: GitServer): Gitea {
    const token = s.token;
    return new Gitea({
      host: s.host,
      ...(typeof token === 'string' ? { token: () => token } : {}),
      ...(this.o.fetch === undefined ? {} : { fetch: this.o.fetch }),
    });
  }

  /** The host a link or a source names, if it is allowed. */
  readonly get = (host: string): GitHost => {
    const name = host.toLowerCase();
    if (name === GITHUB_HOST) return this.o.github;
    const kept = this.hosts.get(name);
    if (kept !== undefined) return kept;
    const server = this.servers().find((s) => s.host === name);
    if (server === undefined) throw new HostNotAllowed(name);
    const made = this.gitea(server);
    this.hosts.set(name, made);
    return made;
  };

  /**
   * Adds a server, or replaces its token: once it answers as a Gitea-compatible API, with the token
   * if one is given (none: its public repositories only).
   */
  async add(entry: { host: string; token?: string }): Promise<GitServersReport> {
    const host = hostName(entry.host);
    const token = entry.token?.trim() === '' ? undefined : entry.token?.trim();
    if (token !== undefined) this.o.remember(token);
    const server: GitServer = { host, api: 'gitea', ...(token === undefined ? {} : { token }) };
    await this.gitea(server).version();
    this.save({ servers: [...this.servers().filter((s) => s.host !== host), server] });
    return this.list();
  }

  /** Keeps GitHub's token, once GitHub takes it; an empty one forgets it. */
  async setGithubToken(text: string): Promise<GitServersReport> {
    const token = text.trim();
    if (token !== '') {
      this.o.remember(token);
      await this.o.github.verify(token);
    }
    this.save({ github: token === '' ? undefined : { token } });
    return this.list();
  }

  /** Forgets a server: nothing is fetched from it any more, its modules' updates not checked. */
  remove(host: string): GitServersReport {
    const name = host.toLowerCase();
    if (!this.servers().some((s) => s.host === name))
      throw new GitError(`${host} is not a Git server added`, 404);
    this.save({ servers: this.servers().filter((s) => s.host !== name) });
    return this.list();
  }

  private save(change: { servers?: GitServer[]; github?: { token: string } | undefined }): void {
    this.hosts.clear();
    const doc = this.doc();
    const servers = change.servers ?? this.servers();
    const github = 'github' in change ? change.github : doc.github;
    this.o.store.write(SERVERS_DOC, {
      servers: [...servers].sort((a, b) => a.host.localeCompare(b.host)),
      ...(github === undefined ? {} : { github }),
    });
  }
}
