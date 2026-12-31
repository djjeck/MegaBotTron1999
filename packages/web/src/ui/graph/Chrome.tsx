/**
 * The map's chrome (docs/design/graph-editor.md §9, bot-os.md D181), drawn inside React Flow: the
 * zoom controls with the zoom in percent, **Find a node** (`/` to focus it, Enter selects the first
 * match and pans to it; the toolbar collapsed, `/` opens it first, D256), and the legend as the
 * filter: a chip per kind present, a click hiding it (a
 * hidden kind's chip dashed and struck through, so that a filter left on is never invisible), the
 * states shown alone, and the rules of the ports and wires in samples. Hidden, the legend is one
 * button that says how many filters are on.
 */
import { useReactFlow, useStore } from '@xyflow/react';
import type { CSSProperties } from 'react';
import { useEffect, useId, useRef, useState } from 'react';
import type { Filter, FilterKind, StateFilter } from './filter.ts';
import { filterCount, NO_FILTER, STATE_FILTERS, STATE_LABEL, toggled } from './filter.ts';
import type { IconName } from './Icon.tsx';
import { Icon } from './Icon.tsx';
import { CARD_KINDS, KIND_INFO } from './kinds.ts';
import type { PortTone } from './ports.ts';
import { toneColour } from './ports.ts';

/** Zoom in and out, fit the map, and the zoom in percent. */
export function ZoomControls() {
  const flow = useReactFlow();
  const zoom = useStore((s) => s.transform[2]);
  return (
    <div className="zoom-controls" role="group" aria-label="zoom">
      <button
        type="button"
        aria-label="Zoom in"
        onClick={() => void flow.zoomIn({ duration: 200 })}
      >
        <Icon name="plus" stroke={2.4} />
      </button>
      <button
        type="button"
        aria-label="Zoom out"
        onClick={() => void flow.zoomOut({ duration: 200 })}
      >
        <Icon name="minus" stroke={2.4} />
      </button>
      <button
        type="button"
        aria-label="Fit the map"
        onClick={() => void flow.fitView({ duration: 300, maxZoom: 1 })}
      >
        <Icon name="fit" stroke={2.4} />
      </button>
      <span className="zoom" aria-label="zoom">
        {Math.round(zoom * 100)}%
      </span>
    </div>
  );
}

/** A node to find: its id, its plugin and its kind's label. */
export interface Findable {
  id: string;
  plugin: string;
  kind: string;
}

/** The nodes that match `query`: by id first, then by plugin or kind, each once. */
export function findMatches(nodes: readonly Findable[], query: string): Findable[] {
  const q = query.trim().toLowerCase();
  if (q === '') return [];
  const rank = (n: Findable): number =>
    n.id.toLowerCase().startsWith(q)
      ? 0
      : n.id.toLowerCase().includes(q)
        ? 1
        : n.plugin.toLowerCase().includes(q) || n.kind.toLowerCase().includes(q)
          ? 2
          : 3;
  return nodes
    .map((n) => [rank(n), n] as const)
    .filter(([r]) => r < 3)
    .sort((a, b) => a[0] - b[0])
    .map(([, n]) => n);
}

/**
 * Find a node, by its name, plugin or kind: `/` focuses it from anywhere but a field, showing it
 * first (`show`) while the toolbar is collapsed and it is not drawn (`open`); Enter selects the
 * first match (`find`, which says where it is drawn) and pans to it.
 */
export function FindNode(props: {
  nodes: readonly Findable[];
  find: (node: string) => string | undefined;
  open: boolean;
  show: () => void;
}) {
  const { open, show } = props;
  const flow = useReactFlow();
  const field = useRef<HTMLInputElement>(null);
  const list = useId();
  const [query, setQuery] = useState('');
  const [said, setSaid] = useState<string>();
  /** `/` was pressed while it was not drawn: focused once it is. */
  const awaited = useRef(false);
  useEffect(() => {
    if (open && awaited.current) field.current?.focus();
    awaited.current = false;
  }, [open]);
  useEffect(() => {
    const focus = (e: KeyboardEvent): void => {
      const t = e.target;
      if (
        e.key !== '/' ||
        (t instanceof Element && t.closest('input, textarea, select, [contenteditable]') !== null)
      )
        return;
      e.preventDefault();
      if (open) field.current?.focus();
      else {
        awaited.current = true;
        show();
      }
    };
    window.addEventListener('keydown', focus);
    return () => window.removeEventListener('keydown', focus);
  }, [open, show]);
  if (!open) return null;
  const matches = findMatches(props.nodes, query);
  const go = (): void => {
    const first = matches[0];
    if (first === undefined) {
      setSaid(query.trim() === '' ? undefined : 'no node matches');
      return;
    }
    setSaid(undefined);
    const drawn = props.find(first.id);
    if (drawn !== undefined)
      void flow.fitView({ nodes: [{ id: drawn }], duration: 300, maxZoom: 1, padding: 0.6 });
  };
  return (
    <span className="find" role="search">
      <Icon name="search" stroke={2.4} />
      <input
        ref={field}
        aria-label="Find a node"
        placeholder="Find a node"
        list={list}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setSaid(undefined);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') go();
          if (e.key === 'Escape') {
            setQuery('');
            field.current?.blur();
          }
        }}
      />
      <kbd aria-hidden="true">/</kbd>
      <datalist id={list}>
        {matches.slice(0, 8).map((n) => (
          <option key={n.id} value={n.id}>
            {n.plugin}, {n.kind}
          </option>
        ))}
      </datalist>
      {said === undefined ? null : (
        <span className="find-said" role="status">
          {said}
        </span>
      )}
    </span>
  );
}

/** A port's sample in the legend: a disc in its tone's colour. */
export function Sample(props: { tone: PortTone; optional?: boolean }) {
  return (
    <span
      className={`port-sample${props.optional === true ? ' optional' : ''}`}
      style={{ '--port': toneColour(props.tone) } as CSSProperties}
      aria-hidden="true"
    >
      {props.tone === 'events' ? <Icon name="p-events" duo={1} stroke={2.6} /> : null}
    </span>
  );
}

const STATE_ICON: Record<StateFilter, IconName> = {
  needs: 'warning',
  stopped: 'stopped',
  off: 'power',
  pending: 'clock',
};

/**
 * The legend as the filter: its kinds present, each with its count, a click hiding it; the states,
 * a click showing those alone; the ports and wires in samples. Closed, a button with the filters on.
 */
export function Legend(props: {
  kinds: ReadonlyMap<FilterKind, number>;
  states: Readonly<Record<StateFilter, number>>;
  filter: Filter;
  setFilter: (f: Filter) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  const { filter, setFilter } = props;
  const on = filterCount(filter);
  if (!props.open)
    return (
      <button
        type="button"
        className="legend-button"
        aria-expanded={false}
        onClick={() => props.setOpen(true)}
      >
        <Icon name="list" stroke={2.4} /> Legend
        {on === 0 ? null : (
          <span className="count">
            {on} filter{on === 1 ? '' : 's'}
          </span>
        )}
      </button>
    );
  const kinds = [...CARD_KINDS, 'none' as const].filter((k) => props.kinds.has(k));
  return (
    <div className="legend" role="group" aria-label="legend">
      <div className="legend-head">
        <h4>Kinds</h4>
        {on === 0 ? null : (
          <button type="button" className="link" onClick={() => setFilter(NO_FILTER)}>
            Clear {on} filter{on === 1 ? '' : 's'}
          </button>
        )}
        <button
          type="button"
          className="close"
          aria-label="Hide the legend"
          aria-expanded={true}
          onClick={() => props.setOpen(false)}
        >
          <Icon name="x" stroke={2.4} />
        </button>
      </div>
      <div className="chips">
        {kinds.map((k) => {
          const hidden = filter.kinds.has(k);
          const label = k === 'none' ? 'other' : KIND_INFO[k].label;
          return (
            <button
              key={k}
              type="button"
              className={`chip kind-${k}${hidden ? ' hidden' : ''}`}
              aria-pressed={!hidden}
              title={`${k === 'none' ? 'a node of no kind the editor colours' : KIND_INFO[k].help}: ${hidden ? 'hidden, a click shows it' : 'a click hides it'}`}
              onClick={() => setFilter(toggled(filter, 'kinds', k))}
            >
              <Icon
                name={hidden ? 'eye-off' : k === 'none' ? 'run' : KIND_INFO[k].icon}
                stroke={2.2}
              />
              {label} <span className="n">{props.kinds.get(k)}</span>
            </button>
          );
        })}
      </div>
      <h4>State</h4>
      <div className="chips">
        {STATE_FILTERS.map((s) => (
          <button
            key={s}
            type="button"
            className={`chip state-${s}${filter.states.has(s) ? ' on' : ''}`}
            aria-pressed={filter.states.has(s)}
            title={`${filter.states.has(s) ? 'shown alone' : 'a click shows these alone'}`}
            onClick={() => setFilter(toggled(filter, 'states', s))}
          >
            <Icon name={STATE_ICON[s]} stroke={2.2} />
            {STATE_LABEL[s]} <span className="n">{props.states[s]}</span>
          </button>
        ))}
      </div>
      <h4>Ports and wires</h4>
      {/* The rules of the ports and wires (D181, graph-editor.md §6), in samples. */}
      <span className="legend-item" title="an output, and its wires, in its node's colour">
        <Sample tone="actor" />
        <Sample tone="state" /> output: its node’s colour
      </span>
      <span className="legend-item" title="an input in the colour of the kind it needs">
        <Sample tone="chat" />
        <Sample tone="attention" /> input: the kind it needs
      </span>
      <span className="legend-item" title="an input that takes any node of its type">
        <Sample tone="grey" /> takes any
      </span>
      <span className="legend-item" title="events, both ways">
        <Sample tone="events" /> events
      </span>
      <span className="legend-item" title="an optional input no edge binds yet: hollow">
        <Sample tone="chat" optional /> optional, unwired
      </span>
      <span
        className="legend-item"
        title="a chat-out edge that logs what it would send, or a commands edge what it would answer, and sends nothing"
      >
        <span className="rhombus-sample hollow" /> dry run
      </span>
    </div>
  );
}
