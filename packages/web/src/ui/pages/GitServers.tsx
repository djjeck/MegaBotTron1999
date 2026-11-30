/**
 * The self-hosted Git servers the shell may fetch modules from (bot-os.md D102, D190, bot-os-api.md
 * §7.4), on the Modules page: each added, with whether it has a token (never the token), **Replace
 * the token** and **Remove**; a form to add one, its host and its token typed unseen; and GitHub's
 * token, optional, to raise its API's limit. The shell adds a server once it answers as a
 * Gitea-compatible API, and keeps a GitHub token once GitHub takes it, and says why not otherwise (a
 * certificate not trusted, a token refused). The tokens are kept sealed in the core's store, no
 * Docker secret; a server whose token was a Docker secret before 0.1.91 says so, and asks for it.
 * GitHub is always allowed.
 */
import type { FormEvent } from 'react';
import { useState } from 'react';
import type { GitServersReport } from '#src/ui/api.ts';
import { api, seg } from '#src/ui/api.ts';
import { useLoad } from '#src/ui/hooks.ts';

const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export function GitServers({ loggedOut }: { loggedOut: (note?: string) => void }) {
  const report = useLoad(
    () => api<GitServersReport>('/modules/hosts'),
    () => loggedOut(),
    60_000
  );
  const [host, setHost] = useState('');
  const [token, setToken] = useState('');
  const [github, setGithub] = useState('');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string>();

  const add = (e: FormEvent): void => {
    e.preventDefault();
    const name = host.trim();
    if (name === '') return;
    setBusy(true);
    setSaid(undefined);
    api<GitServersReport>('/modules/hosts', {
      host: name,
      ...(token.trim() === '' ? {} : { token: token.trim() }),
    })
      .then(
        () => {
          setSaid(`${name} added: paste a link on it above`);
          setHost('');
          setToken('');
        },
        (err: unknown) => setSaid(`${name}: not added: ${message(err)}`)
      )
      .finally(() => {
        setBusy(false);
        report.reload();
      });
  };

  const keepGithub = (e: FormEvent | undefined, text: string): void => {
    e?.preventDefault();
    setBusy(true);
    setSaid(undefined);
    api<GitServersReport>('/modules/github-token', { token: text.trim() })
      .then(
        () => {
          setSaid(text.trim() === '' ? 'GitHub’s token forgotten' : 'GitHub’s token kept');
          setGithub('');
        },
        (err: unknown) => setSaid(`GitHub’s token: not kept: ${message(err)}`)
      )
      .finally(() => {
        setBusy(false);
        report.reload();
      });
  };

  const remove = (name: string): void => {
    if (!window.confirm(`Remove ${name}? Nothing is fetched from it any more, its modules stay.`))
      return;
    api(`/modules/hosts/${seg(name)}`, undefined, 'DELETE')
      .then(
        () => setSaid(`${name} removed`),
        (err: unknown) => setSaid(`${name}: ${message(err)}`)
      )
      .finally(report.reload);
  };

  const r = report.data;
  return (
    <details open={r !== undefined && (r.servers.length > 0 || r.github.token)}>
      <summary>Git servers</summary>
      <p className="muted small">
        Besides GitHub, the shell fetches modules only from the self-hosted Git servers added here
        (with a Gitea-compatible API). A private repository needs a token that can read it: type it
        with the server. It is kept sealed in the instance’s data, and never shown again. A server
        whose certificate is from a private CA needs that CA mounted and{' '}
        <code>NODE_EXTRA_CA_CERTS</code> set.
      </p>
      {report.error === undefined ? null : <p className="error small">{report.error}</p>}
      {said === undefined ? null : <p role="status">{said}</p>}
      {r === undefined || r.servers.length === 0 ? null : (
        <ul aria-label="Git servers">
          {r.servers.map((s) => (
            <li key={s.host}>
              <strong>{s.host}</strong>{' '}
              <span className={s.secret === undefined ? 'muted small' : 'error small'}>
                {s.token ? (
                  'with a token'
                ) : s.secret === undefined ? (
                  'no token: public repositories only'
                ) : (
                  <>
                    its token was the Docker secret <code>{s.secret}</code>, no longer read: add it
                    again with the token
                  </>
                )}
              </span>{' '}
              <button
                type="button"
                onClick={() => {
                  setHost(s.host);
                  setToken('');
                }}
              >
                Replace the token
              </button>{' '}
              <button type="button" onClick={() => remove(s.host)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="inline">
        <input
          type="text"
          aria-label="Git server"
          placeholder="git.example.lan"
          value={host}
          onChange={(e) => setHost(e.target.value)}
        />
        <input
          type="password"
          aria-label="its token"
          placeholder="token (none: public repositories only)"
          autoComplete="off"
          value={token}
          onChange={(e) => setToken(e.target.value)}
        />
        <button type="submit" disabled={busy || host.trim() === ''}>
          {busy ? 'Checking…' : 'Add server'}
        </button>
      </form>
      <form onSubmit={(e) => keepGithub(e, github)} className="inline">
        <span className="muted small">
          GitHub: {r?.github.token === true ? 'with a token' : 'no token (60 requests an hour)'}
        </span>{' '}
        <input
          type="password"
          aria-label="GitHub token"
          placeholder="a GitHub token, to raise its limit"
          autoComplete="off"
          value={github}
          onChange={(e) => setGithub(e.target.value)}
        />
        <button type="submit" disabled={busy || github.trim() === ''}>
          Keep the token
        </button>
        {r?.github.token === true ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (window.confirm('Forget GitHub’s token? Its API allows 60 requests an hour then.'))
                keepGithub(undefined, '');
            }}
          >
            Forget it
          </button>
        ) : null}
      </form>
    </details>
  );
}
