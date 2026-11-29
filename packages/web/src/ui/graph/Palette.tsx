/**
 * The plugins the instance offers (`GET /available`), as the editor adds them (D55; #97): grouped by
 * where they come from, the image first and then each module, the connectors first in each group
 * (a graph starts from its accounts). Each is drawn as its cards would be (graph-editor.md §2): a
 * tile in its card kind's colour with its icon (its own, if its manifest names one), its kind's
 * label and its description. Typing filters them, by id, kind or description; Enter adds the one
 * left.
 */
import type { KeyboardEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import type { AvailablePlugin } from '#src/ui/api.ts';
import { Icon } from './Icon.tsx';
import { iconOf, KIND_INFO, kindOf } from './kinds.ts';

/** The plugins by group, in the order shown: the image's, then each module's. */
export function groupPlugins(plugins: readonly AvailablePlugin[]): [string, AvailablePlugin[]][] {
  const groups = new Map<string, AvailablePlugin[]>();
  for (const p of plugins) {
    const key = p.module === undefined ? 'The image' : `Module ${p.module}`;
    groups.set(key, [...(groups.get(key) ?? []), p]);
  }
  const connector = (p: AvailablePlugin): number => (p.kinds.includes('connector') ? 0 : 1);
  return [...groups]
    .sort(([a], [b]) => (a === 'The image' ? -1 : b === 'The image' ? 1 : a.localeCompare(b)))
    .map(([k, ps]) => [
      k,
      [...ps].sort((a, b) => connector(a) - connector(b) || a.id.localeCompare(b.id)),
    ]);
}

/** What a plugin's nodes are drawn as: its card kind's label, or its first declared kind. */
export function kindLabel(plugin: AvailablePlugin): string {
  const kind = kindOf(plugin);
  return kind === undefined ? (plugin.kinds[0] ?? 'no kind') : KIND_INFO[kind].label;
}

/** The plugins a query matches: each of its words in the id, the kind, the description or the module. */
export function filterPlugins(
  plugins: readonly AvailablePlugin[],
  query: string
): AvailablePlugin[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return [...plugins];
  return plugins.filter((p) => {
    const text = [p.id, kindLabel(p), ...p.kinds, p.description, p.module ?? '']
      .join(' ')
      .toLowerCase();
    return words.every((w) => text.includes(w));
  });
}

/** A plugin's tile: its card kind's colour and icon; grey with its initial for a kind with none. */
export function PluginTile({ plugin }: { plugin: AvailablePlugin }) {
  const kind = kindOf(plugin);
  const icon = iconOf(plugin);
  return (
    <span className={`plugin-tile kind-${kind ?? 'none'}`} aria-hidden="true">
      {icon === undefined ? (
        <span className="initial">{plugin.id.slice(0, 1).toUpperCase()}</span>
      ) : (
        <Icon name={icon} duo={0.3} stroke={1.8} />
      )}
    </span>
  );
}

/** A plugin to pick: its tile, its id, its kind and its description. */
export function PluginButton(props: { plugin: AvailablePlugin; pick: () => void }) {
  const { plugin } = props;
  const kind = kindOf(plugin);
  return (
    <button
      type="button"
      className={`plugin kind-${kind ?? 'none'}`}
      title={plugin.description}
      onClick={props.pick}
    >
      <PluginTile plugin={plugin} />
      <span className="plugin-text">
        <span className="plugin-name">
          <strong>{plugin.id}</strong> <span className="kind-tag">{kindLabel(plugin)}</span>
        </span>
        <small>{plugin.description}</small>
      </span>
    </button>
  );
}

export function Palette(props: {
  plugins: readonly AvailablePlugin[];
  pick: (plugin: AvailablePlugin) => void;
  close: () => void;
}) {
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => search.current?.focus(), []);
  const shown = filterPlugins(props.plugins, query);
  const groups = groupPlugins(shown);
  const enter = (e: KeyboardEvent): void => {
    // Escape clears the filter first (the browser's own), then closes the list.
    if (e.key === 'Escape' && query === '') props.close();
    const only = shown.length === 1 ? shown[0] : undefined;
    if (e.key === 'Enter' && only !== undefined) props.pick(only);
  };
  return (
    <aside className="details palette" aria-label="plugins">
      <div className="panel-head">
        <h2>Add a node</h2>
        <button type="button" className="close" aria-label="close" onClick={props.close}>
          <Icon name="x" />
        </button>
      </div>
      {props.plugins.length === 0 ? (
        <p className="muted">This instance offers no plugin.</p>
      ) : (
        <>
          <label className="palette-search">
            <Icon name="search" />
            <input
              ref={search}
              type="search"
              aria-label="filter plugins"
              placeholder="Filter by name, kind or what it does"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={enter}
            />
          </label>
          {groups.length === 0 ? (
            <p className="muted">No plugin matches “{query.trim()}”.</p>
          ) : (
            groups.map(([group, plugins]) => (
              <section key={group}>
                <h3>{group}</h3>
                <ul className="plugins">
                  {plugins.map((p) => (
                    <li key={p.id}>
                      <PluginButton plugin={p} pick={() => props.pick(p)} />
                    </li>
                  ))}
                </ul>
              </section>
            ))
          )}
        </>
      )}
    </aside>
  );
}
