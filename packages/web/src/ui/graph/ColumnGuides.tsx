/**
 * The columns of a view on the map (docs/bot-os.md D196), drawn behind the nodes in the map's own
 * coordinates (React Flow's `ViewportPortal`).
 *
 * - `ColumnGuides`, as a node is dragged: each column a band; the gap between two, and the area
 *   just past the leftmost and the rightmost, a `+` (a new column there); further out, an unpin
 *   area. Where the node would land is lit.
 * Decoration: what a drop does is seen in the drawing, and a pinned node carries its pin.
 */
import { ViewportPortal } from '@xyflow/react';
import type { CSSProperties } from 'react';
import type { DrawnColumn, Drop, SubgraphBox } from './columns.ts';
import { edgeReach, UNPIN_REACH } from './columns.ts';
import { Icon } from './Icon.tsx';

/** How far the guides reach above and below the view's nodes. */
const MARGIN = 60;

export function ColumnGuides(props: {
  columns: readonly DrawnColumn[];
  drop: Drop | undefined;
  /** The view's nodes' top and bottom. */
  top: number;
  bottom: number;
  /** The box drilled into: drawn wider while a drop would make a new outer column of it. */
  box?: SubgraphBox | undefined;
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
  const reach = edgeReach(columns);
  const leftEdge = first.left - reach;
  const rightEdge = last.right + reach;
  // A new outer column of the box drilled into: the box drawn out to it, in its colour.
  const box = props.box;
  const outward =
    box !== undefined && drop?.kind === 'new'
      ? drop.right === first.left
        ? { left: drop.left, right: box.left }
        : drop.left === last.right
          ? { left: box.right, right: drop.right }
          : undefined
      : undefined;
  return (
    <ViewportPortal>
      <div className="column-guides" aria-hidden="true">
        {box === undefined || outward === undefined ? null : (
          <div
            className="box-extension"
            style={
              {
                '--subgraph': box.colour,
                transform: `translate(${outward.left}px, ${box.top}px)`,
                width: outward.right - outward.left,
                height: box.bottom - box.top,
              } as CSSProperties
            }
          />
        )}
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
