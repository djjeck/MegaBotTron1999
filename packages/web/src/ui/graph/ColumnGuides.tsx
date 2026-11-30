/**
 * The columns of the view as a node is dragged (docs/bot-os.md D196), drawn on the map in its own
 * coordinates (React Flow's `ViewportPortal`): each column a band, the gap between two a narrow band
 * with a `+` (a new column there), and past the leftmost and the rightmost an unpin area. Where the
 * node would land is lit. Decoration: what it shows is said when the node is dropped.
 */
import { ViewportPortal } from '@xyflow/react';
import type { DrawnColumn, Drop } from './columns.ts';
import { UNPIN_REACH } from './columns.ts';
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
  const band = (
    key: string,
    kind: 'column' | 'new' | 'unpin',
    left: number,
    right: number,
    on: boolean,
    icon?: 'plus' | 'unpin'
  ) => (
    <div
      key={key}
      className={`column-guide ${kind}${on ? ' on' : ''}`}
      style={{ transform: `translate(${left}px, ${y}px)`, width: right - left, height }}
    >
      {icon === undefined ? null : <Icon name={icon} stroke={2.4} />}
    </div>
  );
  const isOn = (kind: Drop['kind'], at: number): boolean => drop?.kind === kind && drop.left === at;
  return (
    <ViewportPortal>
      <div className="column-guides" aria-hidden="true">
        {band(
          'unpin-left',
          'unpin',
          first.left - UNPIN_REACH,
          first.left,
          isOn('unpin', first.left - UNPIN_REACH),
          'unpin'
        )}
        {columns.map((c, i) => {
          const next = columns[i + 1];
          return [
            band(`c${c.column}`, 'column', c.left, c.right, isOn('column', c.left)),
            next === undefined
              ? null
              : band(`g${c.column}`, 'new', c.right, next.left, isOn('new', c.right), 'plus'),
          ];
        })}
        {band(
          'unpin-right',
          'unpin',
          last.right,
          last.right + UNPIN_REACH,
          isOn('unpin', last.right),
          'unpin'
        )}
      </div>
    </ViewportPortal>
  );
}
