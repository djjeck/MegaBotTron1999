/**
 * The event log's latest records (§4.4), newest first, those of a type that starts with the filter
 * (`core.`, `core.drift`, a game's namespace) and at a level or above (bot-os.md D204). Records are
 * shown as the log holds them, secrets already redacted by the core, each with its level but
 * `info`; records in a row of the same type, node and shape (their numbers aside) are one line, with
 * their count, so that a node repeating itself cannot bury the rest.
 */
import type { FormEvent } from 'react';
import { useState } from 'react';
import type { LogEntry } from '#src/ui/api.ts';
import { api } from '#src/ui/api.ts';
import type { PageProps } from '#src/ui/App.tsx';
import { useLoad } from '#src/ui/hooks.ts';

/** The levels a record may have (D204), lowest first; `debug` lists them all. */
const LEVELS = ['debug', 'info', 'warning', 'error'] as const;

/** Where the log keeps a record's level when it is not `info`. */
const LEVEL_KEY = '@level';

/** A record's level: its `@level`, else `info`. */
export function levelOf(r: LogEntry): string {
  const l = r[LEVEL_KEY];
  return typeof l === 'string' ? l : 'info';
}

/** A record's fields but its type, time and level, in one line. */
function fields(r: LogEntry): string {
  const { type: _type, t: _t, [LEVEL_KEY]: _level, ...rest } = r;
  const text = JSON.stringify(rest);
  return text === '{}' ? '' : text;
}

/** Records in a row of one type, node and shape, folded into one line: the newest, and how many. */
export interface Folded {
  record: LogEntry;
  count: number;
  /** The oldest of them. */
  since: number;
}

/** The same record but for its numbers: its type, its node, its level and its fields' shape. */
const shapeOf = (r: LogEntry): string =>
  [r.type, levelOf(r), fields(r).replace(/\d+/gu, '#')].join('\u0000');

/** Consecutive records of the same shape, folded (newest first, as listed). */
export function fold(list: readonly LogEntry[]): Folded[] {
  const out: Folded[] = [];
  let shape: string | undefined;
  for (const r of list) {
    const s = shapeOf(r);
    const last = out.at(-1);
    if (last !== undefined && s === shape) {
      last.count++;
      last.since = r.t;
    } else out.push({ record: r, count: 1, since: r.t });
    shape = s;
  }
  return out;
}

function Records(props: PageProps & { type: string; limit: number; level: string }) {
  const { type, limit, level, loggedOut } = props;
  const events = useLoad(
    () =>
      api<LogEntry[]>(
        `/events?limit=${limit}&type=${encodeURIComponent(type)}&level=${encodeURIComponent(level)}`
      ),
    loggedOut
  );
  const list = events.data;
  if (list === undefined) return <p className="muted">{events.error ?? 'Loading…'}</p>;
  if (list.length === 0) return <p className="muted">No record in the last 24 hours.</p>;
  return (
    <ul className="log">
      {fold(list).map(({ record: r, count, since }, i) => {
        const l = levelOf(r);
        return (
          <li key={`${r.t}-${i}`} className={l === 'info' ? undefined : `level-${l}`}>
            <time>{new Date(r.t).toLocaleString()}</time> <strong>{r.type}</strong>{' '}
            {l === 'info' ? null : <em className="level">{l}</em>} <code>{fields(r)}</code>
            {count > 1 ? (
              <span className="muted">
                {' '}
                ×{count} since {new Date(since).toLocaleTimeString()}
              </span>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function EventsPage({ loggedOut }: PageProps) {
  const [draft, setDraft] = useState('');
  const [type, setType] = useState('');
  const [limit, setLimit] = useState(100);
  const [level, setLevel] = useState<string>('debug');
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    setType(draft.trim());
  };
  return (
    <>
      <form className="inline" onSubmit={submit}>
        <label>
          Type starts with
          <input value={draft} placeholder="core." onChange={(e) => setDraft(e.target.value)} />
        </label>
        <label>
          Level
          <select value={level} onChange={(e) => setLevel(e.target.value)}>
            {LEVELS.map((l) => (
              <option key={l} value={l}>
                {l === 'debug' ? 'all' : `${l} and above`}
              </option>
            ))}
          </select>
        </label>
        <label>
          Show
          <select value={limit} onChange={(e) => setLimit(Number(e.target.value))}>
            {[50, 100, 500].map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Filter</button>
      </form>
      {/* A new filter is a new list, loaded afresh. */}
      <Records
        key={`${type}|${limit}|${level}`}
        type={type}
        limit={limit}
        level={level}
        loggedOut={loggedOut}
      />
    </>
  );
}
