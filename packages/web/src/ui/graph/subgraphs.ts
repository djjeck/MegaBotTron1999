/**
 * The editor's swimlanes (docs/bot-os.md D69), apart from React: each group of the draft drawn as
 * a subgraph, its React Flow id, its colour, and what a hover leaves lit. Pure functions, tested on
 * their own; `layout.ts` places the subgraphs, `SubgraphNode.tsx` draws one.
 */
import type { GraphNode } from '#src/ui/api.ts';

/** A subgraph's id in the drawing: `::subgraph:<group>`, `::subgraph` for the ungrouped nodes' (a node's id has no colon). */
export const SUBGRAPH_ID = '::subgraph';
export const subgraphId = (group: string | undefined): string =>
  group === undefined ? SUBGRAPH_ID : `${SUBGRAPH_ID}:${group}`;
export const isSubgraphId = (id: string): boolean =>
  id === SUBGRAPH_ID || id.startsWith(`${SUBGRAPH_ID}:`);

/**
 * A collapsed subgraph's deck (D181, §8), `::deck:<group>`, and a stub of a subgraph drilled into,
 * `::stub:in:<card>` (an edge from that card) or `::stub:out:<card>` (an edge to it).
 */
export const DECK = '::deck:';
export const STUB = '::stub:';
export const deckId = (group: string): string => `${DECK}${group}`;
export const stubId = (side: 'in' | 'out', card: string): string => `${STUB}${side}:${card}`;
/** A stub's height and width in the drawing (`.stub`, its label cut to fit). */
export const STUB_HEIGHT = 30;
export const STUB_WIDTH = 180;

/** Whether a drawn node is the editor's own (a subgraph, a deck, a stub), not a node of the graph. */
export const isFrameId = (id: string): boolean => id.startsWith('::');

/** Where the subgraphs collapsed are kept: the editor's view, per browser (D181, §8). */
const COLLAPSED_KEY = 'mbt.graph.collapsed';

/** The subgraphs collapsed in this browser, by group. */
export function readCollapsed(): Set<string> {
  try {
    const v: unknown = JSON.parse(globalThis.localStorage?.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Keeps the subgraphs collapsed in this browser. */
export function writeCollapsed(groups: ReadonlySet<string>): void {
  try {
    globalThis.localStorage?.setItem(COLLAPSED_KEY, JSON.stringify([...groups].sort()));
  } catch {
    // A browser that keeps nothing (private mode): collapsed for this visit only.
  }
}

/** The groups of a draft's nodes, each once, in the order of the first node of each. */
export function groupsOf(nodes: readonly GraphNode[]): string[] {
  return [...new Set(nodes.flatMap((n) => (n.group === undefined ? [] : [n.group])))];
}

/**
 * The subgraphs' colours, as `r g b` for CSS's `rgb()`, each drawn translucent (a tint, a border, the
 * minimap's fill) so that it reads on the light theme's background and on the dark one's: mid
 * tones of distinct hues, none of them the grey of the ungrouped nodes' subgraph.
 */
export const SUBGRAPH_PALETTE: readonly string[] = [
  '59 130 246', // blue
  '34 197 94', // green
  '245 158 11', // amber
  '236 72 153', // pink
  '139 92 246', // violet
  '6 182 212', // cyan
  '249 115 22', // orange
  '132 204 22', // lime
];
/** The ungrouped nodes' subgraph: a neutral grey. */
export const UNGROUPED_COLOUR = '120 113 108';

/** A string's 32-bit FNV-1a hash: stable across runs, browsers and releases. */
export function hashName(s: string): number {
  let h = 0x811c9dc5;
  for (const ch of s) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/**
 * Each group's colour: the palette's entry its name hashes to; when a subgraph before it (in the
 * subgraphs' order) has that entry already, the next free one, so that no two subgraphs share one while
 * the palette lasts; past it, the next entry that is not the subgraph above's.
 */
export function subgraphColours(groups: readonly string[]): Map<string, string> {
  const n = SUBGRAPH_PALETTE.length;
  const taken = new Set<number>();
  const out = new Map<string, string>();
  let above: number | undefined;
  for (const g of groups) {
    const want = hashName(g) % n;
    let i = want;
    if (taken.size < n) while (taken.has(i)) i = (i + 1) % n;
    else if (i === above) i = (i + 1) % n;
    taken.add(i);
    above = i;
    out.set(g, SUBGRAPH_PALETTE[i] as string);
  }
  return out;
}

/** What the pointer rests on: a node (any of its cards), or a subgraph's label. */
export type Hover = { node: string } | { subgraph: string } | undefined;

/** A card or a subgraph as the hover sees it: its id, its node (none for a subgraph), its subgraph. */
export interface Drawn {
  id: string;
  node?: string | undefined;
  parentId?: string | undefined;
}

/**
 * What a hover leaves lit, every other card, subgraph and edge dimmed; undefined: nothing is dimmed.
 * A node: its cards, its edges, the cards at their other ends, and their subgraphs. A subgraph's label:
 * the subgraph, its cards, their edges, and the cards outside every subgraph (the connectors') those edges
 * reach.
 */
export function lit(
  hover: Hover,
  drawn: readonly Drawn[],
  edges: readonly { id: string; source: string; target: string }[]
): { nodes: Set<string>; edges: Set<string> } | undefined {
  if (hover === undefined) return undefined;
  const byId = new Map(drawn.map((d) => [d.id, d]));
  const own = new Set(
    drawn
      .filter((d) => ('node' in hover ? d.node === hover.node : d.parentId === hover.subgraph))
      .map((d) => d.id)
  );
  const nodes = new Set(own);
  if ('subgraph' in hover) nodes.add(hover.subgraph);
  const litEdges = new Set<string>();
  for (const e of edges) {
    if (!own.has(e.source) && !own.has(e.target)) continue;
    litEdges.add(e.id);
    for (const end of [e.source, e.target]) {
      const d = byId.get(end);
      if (d === undefined || nodes.has(end)) continue;
      if ('node' in hover || d.parentId === undefined) nodes.add(end);
    }
  }
  if ('node' in hover)
    for (const id of [...nodes]) {
      const parent = byId.get(id)?.parentId;
      if (parent !== undefined) nodes.add(parent);
    }
  return { nodes, edges: litEdges };
}

/**
 * The nodes outside a subgraph drilled into that it uses, transitively (§8): those whose outputs feed
 * its nodes' inputs (a chat in, an interface, events, commands), and the connectors its nodes send
 * through (a chat-out edge, drawn from the sender to the connector's out card, is the connector's
 * service all the same); then theirs, in turn. What only reads from the subgraph is not among them: its
 * edges end in stubs. `sends` says whether an edge is a chat-out one.
 */
export function usedBy(
  subgraph: ReadonlySet<string>,
  edges: readonly { from: string; to: string }[],
  sends: (edge: { from: string; to: string }) => boolean
): Set<string> {
  const node = (end: string): string => end.split('.')[0] ?? end;
  const reached = new Set(subgraph);
  const used = new Set<string>();
  for (let grew = true; grew;) {
    grew = false;
    for (const e of edges) {
      const [user, served] = sends(e) ? [node(e.from), node(e.to)] : [node(e.to), node(e.from)];
      if (reached.has(user) && !reached.has(served)) {
        reached.add(served);
        used.add(served);
        grew = true;
      }
    }
  }
  return used;
}
