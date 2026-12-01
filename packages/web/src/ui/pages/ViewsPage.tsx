/**
 * The views of the graph (docs/bot-os.md D170, D197): each view node, a page served behind the
 * login at `/v/<path>/`, listed by its title, with what it is, how it is, the nodes it shows and the
 * way to it in the editor. A view that does not run serves no page: its title is no link, and its
 * state says why (`GET /status`), as its card's Open button is offered only while it runs. The
 * views are the graph's as it runs (`GET /graph/view`): one only in the draft is listed once
 * applied.
 */
import type { GraphViewData, NodeView, PluginControl, Status } from '#src/ui/api.ts';
import { api } from '#src/ui/api.ts';
import type { PageProps } from '#src/ui/App.tsx';
import { Icon } from '#src/ui/graph/Icon.tsx';
import { useLoad } from '#src/ui/hooks.ts';

/** A view node as the page lists it. */
export interface ViewRow {
  id: string;
  plugin: string;
  title: string;
  path: string;
  /** The nodes bound to its inputs, by input. */
  shows: { input: string; node: string }[];
  state: string;
  reason?: string | undefined;
}

/** The view nodes of a graph, by title, each with its state. */
export function viewRows(nodes: readonly NodeView[], plugins: readonly PluginControl[]): ViewRow[] {
  const live = new Map(plugins.map((p) => [p.id, p]));
  return nodes
    .flatMap((n): ViewRow[] => {
      if (n.served === undefined) return [];
      const p = live.get(n.id);
      return [
        {
          id: n.id,
          plugin: n.plugin,
          title: n.view?.title ?? n.id,
          path: n.served.path,
          shows: Object.entries(n.served.bound).map(([input, node]) => ({ input, node })),
          state: p?.state ?? 'not running',
          reason: p?.reason,
        },
      ];
    })
    .sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
}

/** A node in the editor, from the root's routes. */
const inEditor = (id: string): string => `#/graph/${encodeURIComponent(id)}`;

export function ViewsPage({ loggedOut }: PageProps) {
  const view = useLoad(() => api<GraphViewData>('/graph/view'), loggedOut, 30_000);
  const status = useLoad(() => api<Status>('/status'), loggedOut, 10_000);
  if (view.error !== undefined) return <p className="error">{view.error}</p>;
  if (view.data === undefined) return <p className="muted">Loading…</p>;
  const rows = viewRows(view.data.nodes, status.data?.plugins ?? []);
  return (
    <section className="views-page" aria-label="views">
      <p className="muted">
        The pages the graph serves, behind the login: one for each view node. A view is added, and
        its sections set, in the editor.
      </p>
      {rows.length === 0 ? (
        <p className="empty">
          The graph has no view yet. <a href="#/graph">Add one in the editor</a>: a{' '}
          <code>view</code> node, or a module&apos;s.
        </p>
      ) : (
        <ul className="views-list">
          {rows.map((r) => {
            const running = r.state === 'running';
            return (
              <li key={r.id} className="view-row">
                <span className="plugin-tile kind-view" aria-hidden="true">
                  <Icon name="web" duo={0.3} stroke={1.8} />
                </span>
                <span className="view-text">
                  <span className="view-name">
                    {running ? (
                      <a href={`v/${r.path}/`}>
                        <strong>{r.title}</strong>
                      </a>
                    ) : (
                      <strong>{r.title}</strong>
                    )}
                    <code className="muted">/v/{r.path}/</code>
                  </span>
                  <small className="muted">
                    {r.id}
                    {r.plugin === r.id ? '' : ` · ${r.plugin}`}
                    {r.shows.length === 0
                      ? ' · shows no node yet'
                      : ` · shows ${r.shows.map((s) => s.node).join(', ')}`}
                  </small>
                </span>
                <span
                  className={`badge ${r.state.replaceAll(' ', '-')}`}
                  {...(r.reason === undefined ? {} : { title: r.reason })}
                >
                  {r.state}
                </span>
                <a className="view-edit" href={inEditor(r.id)}>
                  In the editor
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
