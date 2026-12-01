/**
 * A node's files (bot-os.md D149), in its node's panel: those its plugin keeps in its instance's
 * store (`ctx.store.files`), from `GET /plugins/<id>/files`, read once as the panel opens: each
 * with its size, type and when it was written, a link to download it, and a raster image shown.
 * What they take together, against the instance's limit. Read only: deleting one stays the
 * plugin's. A node that keeps none shows nothing.
 *
 * And its own limit (D201): the field that sets it, in its panel, and the alert its card shows as
 * its files near it, its plugin's shared files counted in (D202). And every node's files, in the
 * editor's Files side sheet (`FilesTable`, D203), to find the large ones.
 */
import { useEffect, useState } from 'react';
import type { FileStoreView, FilesUsage, FilesView } from '#src/ui/api.ts';
import { api, seg } from '#src/ui/api.ts';

/** The types the control API serves inline (raster images), shown here. */
const SHOWN = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);

/** A size in words: `1.5 MB`, `300 B`. */
export function sizeText(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 2 ** 20) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 2 ** 20).toFixed(1)} MB`;
}

const when = (t: number): string => new Date(t).toISOString().slice(0, 16).replace('T', ' ');

const MB = 2 ** 20;

/** From this share of its limit, a node's card warns of its files (D201); from the next, an error. */
export const FILES_WARN = 0.85;
export const FILES_FULL = 0.95;

/** Megabytes in words, whole past ten (`241`), else to a tenth (`2.5`). */
const mb = (n: number): string => {
  const v = n / MB;
  return v >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
};

/**
 * Its files near their limit (D201), for its card: a warning from 85 %, an error from 95 %, with
 * what they take (`241 / 256 MB`); none below, or with nothing known.
 */
export function filesAlert(
  usage: FilesUsage | undefined
): { tone: 'warning' | 'error'; text: string; title: string } | undefined {
  if (usage === undefined || usage.limit <= 0) return undefined;
  const share = usage.used / usage.limit;
  if (share < FILES_WARN) return undefined;
  const text = `${mb(usage.used)} / ${mb(usage.limit)} MB`;
  const shared =
    usage.shared === undefined ? '' : `, ${mb(usage.shared)} MB of them its plugin's shared files`;
  return {
    tone: share >= FILES_FULL ? 'error' : 'warning',
    text,
    title: `Its files take ${text} (${Math.round(share * 100)} %${shared}): past the limit, its plugin can keep no more. Raise it in its panel.`,
  };
}

/**
 * How much its files may take together, in MB (D201), in its panel: empty, the deployment's. Set
 * with Set (or Enter); a value that is not a whole number above zero is not set, and says so. A save
 * puts it in force with no restart.
 */
export function FilesLimitField(props: {
  /** The node's own, in MB. */
  value: number | undefined;
  /** What its files take now, and the deployment's total, when it keeps some. */
  usage: FilesUsage | undefined;
  set: (mb: number | undefined) => void;
}) {
  const shown = props.value === undefined ? '' : String(props.value);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const typed = text.trim();
  const n = Number(typed);
  const bad = typed !== '' && !(Number.isInteger(n) && n > 0 && n <= 2 ** 30);
  const set = (): void => {
    if (!bad) props.set(typed === '' ? undefined : n);
  };
  const fallback = props.usage?.default;
  return (
    <div className="field files-field">
      <label>
        File space (MB){' '}
        <input
          aria-label="file space in MB"
          inputMode="numeric"
          value={text}
          placeholder={fallback === undefined ? 'default' : mb(fallback)}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') set();
          }}
        />
      </label>{' '}
      <button type="button" disabled={bad || typed === shown} onClick={set}>
        Set
      </button>
      <small className={bad ? 'error' : 'muted'}>
        {bad
          ? 'A whole number of MB, above zero.'
          : `What its files may take together; empty, the deployment's${fallback === undefined ? '' : ` ${mb(fallback)} MB`}.${props.usage === undefined ? '' : ` They take ${mb(props.usage.used)} MB now.`} Applied with Apply, with no restart.`}
      </small>
    </div>
  );
}

/** A file in the Files sheet (D203): its store's, with the nodes it is of. */
export interface FileRow {
  /** Its store: an instance's id, or `shared:<plugin>`. */
  store: string;
  shared: boolean;
  plugin?: string;
  nodes: string[];
  name: string;
  size: number;
  type: string;
  written: number;
}

/** Every store's files, a row each (D203). */
export function fileRows(stores: readonly FileStoreView[]): FileRow[] {
  return stores.flatMap((s) =>
    s.files.map((f) => ({
      store: s.store,
      shared: s.shared,
      ...(s.plugin === undefined ? {} : { plugin: s.plugin }),
      nodes: s.nodes,
      name: f.name,
      size: f.size,
      type: f.type,
      written: f.written,
    }))
  );
}

type FileKey = 'node' | 'name' | 'size' | 'written';
const FILE_COLUMNS: { key: FileKey; title: string; help: string }[] = [
  {
    key: 'node',
    title: 'Node',
    help: 'The node whose file it is, or the plugin whose nodes share it',
  },
  { key: 'name', title: 'File', help: 'Its name, and its media type' },
  { key: 'size', title: 'Size', help: 'What it takes' },
  { key: 'written', title: 'Written', help: 'When it was last written, in UTC' },
];

/** What a row's Node column sorts by: its first node, else its store. */
const nodeKey = (r: FileRow): string =>
  r.shared ? `shared:${r.plugin ?? ''}` : (r.nodes[0] ?? r.store);

/**
 * Every node's files (D203), in the editor's Files side sheet: its own and its plugin's shared
 * ones (D202), and an instance's no node uses now, from `GET /files`, read each time the sheet
 * opens; a row a file, sorted by size, largest first, or by any column with a click; a node's
 * name selecting it, and a node's own file a download.
 */
export function FilesTable(props: { open: boolean; select: (id: string) => void }) {
  const [stores, setStores] = useState<FileStoreView[]>();
  const [error, setError] = useState<string>();
  const [sort, setSort] = useState<{ key: FileKey; down: boolean }>({ key: 'size', down: true });
  useEffect(() => {
    if (!props.open) return undefined;
    let live = true;
    api<FileStoreView[]>('/files').then(
      (r) => {
        if (live) {
          setStores(Array.isArray(r) ? r : []);
          setError(undefined);
        }
      },
      (e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      }
    );
    return () => {
      live = false;
    };
  }, [props.open]);
  if (error !== undefined) return <p className="error">{error}</p>;
  if (stores === undefined) return <p className="muted">Loading…</p>;
  const rows = fileRows(stores);
  if (rows.length === 0) return <p className="muted">No node keeps a file.</p>;
  const total = rows.reduce((t, r) => t + r.size, 0);
  rows.sort((a, b) => {
    const order =
      sort.key === 'size' || sort.key === 'written'
        ? a[sort.key] - b[sort.key]
        : (sort.key === 'node' ? nodeKey(a) : a.name).localeCompare(
            sort.key === 'node' ? nodeKey(b) : b.name
          );
    return sort.down ? -order : order;
  });
  return (
    <div className="resources">
      <p className="muted small">
        {rows.length} {rows.length === 1 ? 'file' : 'files'}, {sizeText(total)} in all. A plugin’s
        shared files count against each of its nodes’ file space.
      </p>
      <div className="table-scroll">
        <table aria-label="every node’s files">
          <thead>
            <tr>
              {FILE_COLUMNS.map((c) => {
                const on = sort.key === c.key;
                return (
                  <th
                    key={c.key}
                    scope="col"
                    title={c.help}
                    aria-sort={on ? (sort.down ? 'descending' : 'ascending') : 'none'}
                  >
                    <button
                      type="button"
                      className="link"
                      onClick={() =>
                        setSort({
                          key: c.key,
                          down: on ? !sort.down : c.key === 'size' || c.key === 'written',
                        })
                      }
                    >
                      {c.title}
                      {on ? (sort.down ? ' ▾' : ' ▴') : ''}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const own = !r.shared && r.nodes.length > 0 ? r.nodes[0] : undefined;
              return (
                <tr key={`${r.store}/${r.name}`}>
                  <td>
                    {r.shared ? <span className="muted small">shared by {r.plugin}: </span> : null}
                    {r.nodes.length === 0 ? (
                      <span className="muted small">
                        <code>{r.store}</code> (no node)
                      </span>
                    ) : (
                      r.nodes.map((n, i) => (
                        <span key={n}>
                          {i === 0 ? '' : ', '}
                          <button
                            type="button"
                            className="link"
                            title={`Select ${n}`}
                            onClick={() => props.select(n)}
                          >
                            <code>{n}</code>
                          </button>
                        </span>
                      ))
                    )}
                  </td>
                  <td>
                    {own === undefined ? (
                      <code>{r.name}</code>
                    ) : (
                      <a href={`api/plugins/${seg(own)}/files/${seg(r.name)}`} download={r.name}>
                        <code>{r.name}</code>
                      </a>
                    )}{' '}
                    <span className="muted small">{r.type}</span>
                  </td>
                  <td>{sizeText(r.size)}</td>
                  <td>{when(r.written)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function NodeFiles(props: { id: string }) {
  const [view, setView] = useState<FilesView>();
  useEffect(() => {
    let live = true;
    setView(undefined);
    api<FilesView>(`/plugins/${seg(props.id)}/files`).then(
      (r) => {
        // An answer with no list (another route's, a server before files): nothing to show.
        if (live && Array.isArray(r.files)) setView(r);
      },
      () => {
        // No node, or not now: nothing to show.
      }
    );
    return () => {
      live = false;
    };
  }, [props.id]);
  if (view === undefined || (view.files.length === 0 && view.shared === undefined)) return null;
  const href = (name: string): string => `api/plugins/${seg(props.id)}/files/${seg(name)}`;
  return (
    <section aria-label={`files of ${props.id}`}>
      <h3>Files</h3>
      <p className="muted small">
        {view.files.length} {view.files.length === 1 ? 'file' : 'files'}, {sizeText(view.used)}
        {view.shared === undefined
          ? ''
          : ` and its plugin's shared files ${sizeText(view.shared)}`}{' '}
        of the {sizeText(view.limits.total)} it may keep.
      </p>
      <ul className="files">
        {view.files.map((f) => (
          <li key={f.name}>
            <a href={href(f.name)} download={f.name}>
              <code>{f.name}</code>
            </a>{' '}
            <span className="muted small">
              {sizeText(f.size)} · {f.type} · {when(f.written)} UTC
            </span>
            {SHOWN.has(f.type) ? (
              <div>
                <img src={href(f.name)} alt={f.name} loading="lazy" />
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
