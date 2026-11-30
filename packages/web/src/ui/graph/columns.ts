/**
 * The columns of a view of the graph (docs/bot-os.md D196): the owner pins a node to a column by
 * dragging it there, and the rest are flowed around the pinned ones. A column is a number whose
 * order alone means anything; ELK places each node in its column's layer (`flow.ts`, interactive
 * layering), and a column left empty is not drawn. Pure, tested apart from React.
 *
 * - `assignColumns`: a pinned node in its column; a free one a column past what feeds it, and
 *   before any node it feeds that is pinned at or left of that (so a free node is never drawn in
 *   the column of what it feeds).
 * - `dropAt`: where a node dragged to `x` lands: on a column; in the gap between two, or just past
 *   the leftmost or the rightmost (a new column there); or further out (unpinned).
 * - `pinAt`: the pins after that drop.
 */

/** A view's pins: each drawn id's column. */
export type Pins = ReadonlyMap<string, number>;

/** Each id's column: pinned, or flowed (see the module's comment). */
export function assignColumns(
  ids: readonly string[],
  links: readonly { from: string; to: string }[],
  pins: Pins
): Map<string, number> {
  const known = new Set(ids);
  const next = new Map<string, string[]>(ids.map((id) => [id, []]));
  for (const l of links)
    if (l.from !== l.to && known.has(l.from) && known.has(l.to)) next.get(l.from)?.push(l.to);
  // The loops broken: walking forward from each node in the graph's order, an edge back to a node
  // still being walked is left out of the count.
  const feeds = new Map<string, string[]>(ids.map((id) => [id, []]));
  const fed = new Map<string, string[]>(ids.map((id) => [id, []]));
  const walking = new Set<string>();
  const walked = new Set<string>();
  const walk = (id: string): void => {
    walking.add(id);
    for (const to of next.get(id) ?? []) {
      if (walking.has(to)) continue;
      feeds.get(to)?.push(id);
      fed.get(id)?.push(to);
      if (!walked.has(to)) walk(to);
    }
    walking.delete(id);
    walked.add(id);
  };
  for (const id of ids) if (!walked.has(id)) walk(id);
  const column = new Map<string, number>();
  const columnOf = (id: string): number => {
    const pinned = pins.get(id);
    if (pinned !== undefined) return pinned;
    let c = column.get(id);
    if (c !== undefined) return c;
    c = Number.NEGATIVE_INFINITY;
    for (const f of feeds.get(id) ?? []) c = Math.max(c, columnOf(f) + 1);
    if (c === Number.NEGATIVE_INFINITY) c = 0;
    column.set(id, c);
    return c;
  };
  for (const id of ids) columnOf(id);
  // A free node at or past a pinned node it feeds moves before it; rightmost first, so that what
  // it feeds has settled.
  const free = ids.filter((id) => !pins.has(id));
  free.sort((a, b) => (column.get(b) ?? 0) - (column.get(a) ?? 0));
  const all = (id: string): number => pins.get(id) ?? column.get(id) ?? 0;
  for (const id of free) {
    const own = all(id);
    const limit = Math.min(...(fed.get(id) ?? []).map(all));
    if (Number.isFinite(limit) && limit <= own) column.set(id, limit - 1);
  }
  return new Map(ids.map((id) => [id, all(id)]));
}

/** A column as drawn: its number, and its left and right edges. */
export interface DrawnColumn {
  column: number;
  left: number;
  right: number;
}

/** Where a node dragged to `x` lands. */
export type Drop =
  | { kind: 'column'; column: number; left: number; right: number }
  | { kind: 'new'; after: number; before: number; left: number; right: number }
  | { kind: 'unpin'; side: 'left' | 'right'; left: number; right: number };

/**
 * How far the area of a new outer column reaches past the outer columns, as drawn, with no gap
 * between two columns to match (`edgeReach`); and the unpin area past it.
 */
export const EDGE_REACH = 100;
export const UNPIN_REACH = 240;

/** The columns as drawn, in order, from each id's column and its box (left, right). */
export function drawnColumns(
  columns: ReadonlyMap<string, number>,
  boxes: ReadonlyMap<string, { left: number; right: number }>
): DrawnColumn[] {
  const byColumn = new Map<number, DrawnColumn>();
  for (const [id, column] of columns) {
    const b = boxes.get(id);
    if (b === undefined) continue;
    const c = byColumn.get(column);
    if (c === undefined) byColumn.set(column, { column, left: b.left, right: b.right });
    else {
      c.left = Math.min(c.left, b.left);
      c.right = Math.max(c.right, b.right);
    }
  }
  return [...byColumn.values()].sort((a, b) => a.column - b.column);
}

/** Where a node dragged to `x` lands, among the columns drawn; none with no column. */
export function dropAt(x: number, columns: readonly DrawnColumn[]): Drop | undefined {
  const first = columns[0];
  const last = columns.at(-1);
  if (first === undefined || last === undefined) return undefined;
  // Past the outer columns: a new leftmost or rightmost column, then, further, unpinned.
  const reach = edgeReach(columns);
  const leftEdge = first.left - reach;
  const rightEdge = last.right + reach;
  if (x < leftEdge)
    return { kind: 'unpin', side: 'left', left: leftEdge - UNPIN_REACH, right: leftEdge };
  if (x > rightEdge)
    return { kind: 'unpin', side: 'right', left: rightEdge, right: rightEdge + UNPIN_REACH };
  if (x < first.left)
    return {
      kind: 'new',
      after: first.column - 2,
      before: first.column,
      left: leftEdge,
      right: first.left,
    };
  if (x > last.right)
    return {
      kind: 'new',
      after: last.column,
      before: last.column + 2,
      left: last.right,
      right: rightEdge,
    };
  // The first column whose right edge is past x: on it, or in the gap before it.
  const i = columns.findIndex((c) => x <= c.right);
  const c = columns[i] as DrawnColumn;
  if (x >= c.left) return { kind: 'column', column: c.column, left: c.left, right: c.right };
  const before = columns[i - 1] as DrawnColumn;
  return { kind: 'new', after: before.column, before: c.column, left: before.right, right: c.left };
}

/**
 * The pins after `id` is dropped: in a column, pinned to it; in a gap, pinned to a new column
 * between the two (the pins at or right of the one after it moved one column right when there is
 * no number free between them); unpinned at either end.
 */
export function pinAt(pins: Pins, id: string, drop: Drop): Map<string, number> {
  const out = new Map(pins);
  if (drop.kind === 'unpin') out.delete(id);
  else if (drop.kind === 'column') out.set(id, drop.column);
  else if (drop.before - drop.after >= 2) out.set(id, drop.after + 1);
  else {
    for (const [k, v] of out) if (v >= drop.before) out.set(k, v + 1);
    out.set(id, drop.before);
  }
  return out;
}

/** A view's columns as last laid out, for a drag to drop on. */
export interface DragModel {
  /** Its key in the layout: `map`, or `subgraph:<group>`. */
  view: string;
  pins: Pins;
  /** Its nodes a drag pins: on the map every card and deck; drilled in, the box's cards. */
  members: ReadonlySet<string>;
  columns: DrawnColumn[];
  /** Each member's box, in the drawing's coordinates. */
  extents: ReadonlyMap<string, { left: number; right: number; top: number; bottom: number }>;
  /** Where the members' positions are counted from: the corner of the box drilled into. */
  origin: { x: number; y: number };
  /** The box drilled into, as drawn, and its colour (`r g b`): none on the map. */
  box?: SubgraphBox | undefined;
}

/** A subgraph's box as drawn, and its colour. */
export interface SubgraphBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
  colour: string;
}

/** Where a member dragged to `position` (its own, as React Flow gives it) lands: by its middle. */
export function landing(
  model: DragModel,
  node: { id: string; position: { x: number; y: number } }
): Drop | undefined {
  const at = model.extents.get(node.id);
  if (at === undefined) return undefined;
  return dropAt(model.origin.x + node.position.x + (at.right - at.left) / 2, model.columns);
}

/** A layout: the pins of each view. */
export interface Layout {
  version: 1;
  views: Record<string, Record<string, number>>;
}

/**
 * The layout after a member is dropped, its view's pins of nodes gone left out; undefined when
 * nothing changes (a node not the view's, a drop on no column, or the pins as they were).
 */
export function layoutAfter<L extends Layout>(
  layout: L | undefined,
  model: DragModel,
  node: { id: string; position: { x: number; y: number } }
): L | undefined {
  if (!model.members.has(node.id)) return undefined;
  const drop = landing(model, node);
  if (drop === undefined) return undefined;
  const pins = Object.fromEntries(
    [...pinAt(model.pins, node.id, drop)].filter(([id]) => model.members.has(id))
  );
  const before = layout ?? ({ version: 1, views: {} } as Layout as L);
  if (JSON.stringify(pins) === JSON.stringify(before.views[model.view] ?? {})) return undefined;
  return { ...before, views: { ...before.views, [model.view]: pins } };
}

/**
 * The columns of a subgraph drilled into and of the nodes around it, as one row of columns (D196):
 * the box is laid out flat, so that ELK keeps every column of it, even of a node wired outside it.
 * The nodes outside, by their own columns around the box's (`outer`, the box itself one node,
 * `box`): those before it, then the box's own columns (`inner`), then those after it; one in the
 * box's own column goes before it when it feeds the box (`feeds`), after it else. Each column a
 * number, in that order.
 */
export function mergeColumns(
  outer: ReadonlyMap<string, number>,
  box: string,
  inner: ReadonlyMap<string, number>,
  feeds: (id: string) => boolean
): Map<string, number> {
  const at = outer.get(box) ?? 0;
  // Each its place: a side (0 before the box, 1 in it, 2 after), then its column there.
  const keyOf = new Map<string, [number, number]>();
  for (const [id, column] of outer) {
    if (id === box) continue;
    const side = column < at || (column === at && feeds(id)) ? 0 : 2;
    keyOf.set(id, [side, column]);
  }
  for (const [id, column] of inner) keyOf.set(id, [1, column]);
  const name = ([s, c]: [number, number]): string => `${s}:${c}`;
  const keys = [...new Map([...keyOf.values()].map((k) => [name(k), k])).values()].sort(
    (a, b) => a[0] - b[0] || a[1] - b[1]
  );
  const rank = new Map(keys.map((k, i) => [name(k), i]));
  return new Map([...keyOf].map(([id, k]) => [id, rank.get(name(k)) as number]));
}

/** The gap between two columns as drawn: the median of those drawn, or `fallback` with none. */
export function gapOf(columns: readonly DrawnColumn[], fallback = 100): number {
  const gaps = columns
    .slice(1)
    .map((c, i) => c.left - (columns[i] as DrawnColumn).right)
    .filter((g) => g > 0)
    .sort((a, b) => a - b);
  return gaps.length === 0 ? fallback : (gaps[Math.floor(gaps.length / 2)] as number);
}

/** How far the area of a new outer column reaches: as wide as a gap between two columns. */
export const edgeReach = (columns: readonly DrawnColumn[]): number => gapOf(columns, EDGE_REACH);
