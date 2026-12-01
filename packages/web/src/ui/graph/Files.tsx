/**
 * A node's files (bot-os.md D149), in its node's panel: those its plugin keeps in its instance's
 * store (`ctx.store.files`), from `GET /plugins/<id>/files`, read once as the panel opens: each
 * with its size, type and when it was written, a link to download it, and a raster image shown.
 * What they take together, against the instance's limit. Read only: deleting one stays the
 * plugin's. A node that keeps none shows nothing.
 *
 * And its own limit (D201): the field that sets it, in its panel, and the alert its card shows as
 * its files near it.
 */
import { useEffect, useState } from 'react';
import type { FilesUsage, FilesView } from '#src/ui/api.ts';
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
