/**
 * The columns of a view on the map (docs/bot-os.md D196), drawn behind the nodes in the map's own
 * coordinates (React Flow's `ViewportPortal`).
 *
 * - `ColumnGuides`, as a node is dragged: each column a band; the gap between two, and the area
 *   just past the leftmost and the rightmost, a `+` (a new column there); further out, an unpin
 *   area. Where the node would land is lit.
 * - `PinnedColumns`, the rest of the time: each column that holds a pinned node, a faint band with
 *   a pin at its top, so that what a reflow keeps in place is seen.
 *
 * Decoration: a pin is also said on each pinned card, and a drop's effect in the drawing.
 */
import { ViewportPortal } from '@xyflow/react';
import type { DrawnColumn, Drop } from './columns.ts';
import { EDGE_REACH, UNPIN_REACH } from './columns.ts';
import { Icon } from './Icon.tsx';

/** How far the guides reach above and below the view's nodes. */
const MARGIN = 60;

export function ColumnGuides(props: {
  columns: readonly DrawnColumn[];
  drop: Drop | undefined;
  /** The view's nodes' top and bottom. */
  top: number;
  bottom: number;
}) {
  const { columns, drop } = props;
  const first = columns[0];
  const last = columns.at(-1);
  if (first === undefined || last === undefined) return null;
  const y = props.top - MARGIN;
  const height = props.bottom - props.top + 2 * MARGIN;
  const isOn = (kind: Drop['kind'], at: number): boolean => drop?.kind === kind && drop.left === at;
  const band = (
    key: string,
    kind: 'column' | 'new' | 'unpin',
    left: number,
    right: number,
    icon?: 'plus' | 'unpin'
  ) => (
    <div
      key={key}
      className={`column-guide ${kind}${isOn(kind, left) ? ' on' : ''}`}
      style={{ transform: `translate(${left}px, ${y}px)`, width: right - left, height }}
    >
      {icon === undefined ? null : <Icon name={icon} stroke={2.4} />}
    </div>
  );
  const leftEdge = first.left - EDGE_REACH;
  const rightEdge = last.right + EDGE_REACH;
  return (
    <ViewportPortal>
      <div className="column-guides" aria-hidden="true">
        {band('unpin-left', 'unpin', leftEdge - UNPIN_REACH, leftEdge, 'unpin')}
        {band('new-left', 'new', leftEdge, first.left, 'plus')}
        {columns.map((c, i) => {
          const next = columns[i + 1];
          return [
            band(`c${c.column}`, 'column', c.left, c.right),
            next === undefined ? null : band(`g${c.column}`, 'new', c.right, next.left, 'plus'),
          ];
        })}
        {band('new-right', 'new', last.right, rightEdge, 'plus')}
        {band('unpin-right', 'unpin', rightEdge, rightEdge + UNPIN_REACH, 'unpin')}
      </div>
    </ViewportPortal>
  );
}

/** A column that holds a pinned node: where it is drawn, and how many it holds pinned. */
export interface PinnedColumn {
  column: number;
  left: number;
  right: number;
  top: number;
  bottom: number;
  pinned: number;
}

export function PinnedColumns({ columns }: { columns: readonly PinnedColumn[] }) {
  if (columns.length === 0) return null;
  return (
    <ViewportPortal>
      <div className="column-guides" aria-hidden="true">
        {columns.map((c) => (
          <div
            key={c.column}
            className="pinned-column"
            style={{
              transform: `translate(${c.left - 12}px, ${c.top - MARGIN}px)`,
              width: c.right - c.left + 24,
              height: c.bottom - c.top + MARGIN + 24,
            }}
          >
            <span className="pin-tag">
              <Icon name="pin" stroke={2.4} />
              {c.pinned}
            </span>
          </div>
        ))}
      </div>
    </ViewportPortal>
  );
}
