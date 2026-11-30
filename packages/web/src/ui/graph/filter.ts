/**
 * The legend as the filter (docs/design/graph-editor.md §9, bot-os.md D181): kinds hidden, and
 * states shown alone (Needs you, Stopped, Off, Pending). A filter never moves a node: what it hides
 * is faded and takes no clicks, its edges with it; a subgraph's deck still counts it.
 */
import type { CardKind } from './kinds.ts';

/** A state the filter shows alone, one of a deck's health buckets but running. */
export type StateFilter = 'needs' | 'stopped' | 'off' | 'pending';
export const STATE_FILTERS: readonly StateFilter[] = ['needs', 'stopped', 'off', 'pending'];
export const STATE_LABEL: Record<StateFilter, string> = {
  needs: 'Needs you',
  stopped: 'Stopped',
  off: 'Off',
  pending: 'Pending',
};

/** A node's kind as the filter knows it: its card kind, `none` for a node drawn grey. */
export type FilterKind = CardKind | 'none';

export interface Filter {
  /** The kinds hidden. */
  kinds: ReadonlySet<FilterKind>;
  /** The states shown alone; none, every state. */
  states: ReadonlySet<StateFilter>;
}

export const NO_FILTER: Filter = { kinds: new Set(), states: new Set() };

/** How many filters are on: each kind hidden, each state shown alone. */
export const filterCount = (f: Filter): number => f.kinds.size + f.states.size;

/** Whether a node of `kind`, in the health bucket `state`, is hidden by the filter. */
export const hiddenBy = (f: Filter, kind: FilterKind, state: string): boolean =>
  f.kinds.has(kind) || (f.states.size > 0 && !f.states.has(state as StateFilter));

/** The filter with `value` toggled in its `part`. */
export function toggled<K extends keyof Filter>(
  f: Filter,
  part: K,
  value: Filter[K] extends ReadonlySet<infer V> ? V : never
): Filter {
  const next = new Set(f[part] as ReadonlySet<typeof value>);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return { ...f, [part]: next };
}
