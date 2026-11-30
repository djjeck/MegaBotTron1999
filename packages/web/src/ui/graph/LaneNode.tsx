/**
 * A swimlane of the graph editor (docs/bot-os.md D69): a group's band, a tinted rounded box in the
 * group's colour (`lanes.ts`), its cards its children in React Flow, kept inside it. Its label, at
 * its top left, is a button: a click zooms to fit the lane, and resting the pointer (or the focus)
 * on it dims everything outside the lane but the edges and the connectors its cards reach. The
 * ungrouped nodes' lane has no label. At its top right, Collapse folds it into one card, a deck
 * (D181, `DeckNode.tsx`), and Open drills into it: its nodes, in this box still, and those outside
 * it that it uses, fitted to the screen (§8); drilled in, Open is Back to map.
 */
import type { Node, NodeProps } from '@xyflow/react';
import { useReactFlow } from '@xyflow/react';
import type { CSSProperties } from 'react';
import { useContext } from 'react';
import { CardActionsContext } from './card-actions.ts';
import { Icon } from './Icon.tsx';

export interface LaneNodeData extends Record<string, unknown> {
  /** Its group; none for the ungrouped nodes' lane. */
  name?: string | undefined;
  /** Its colour, `r g b`. */
  colour: string;
  /** It is the lane drilled into (§8): its box kept, Open is Back to map. */
  drilled?: true;
  /** Its label rested on (its id), or left (undefined). */
  hover: (lane: string | undefined) => void;
}

export type LaneNodeType = Node<LaneNodeData, 'lane'>;

export function LaneNode({ id, data }: NodeProps<LaneNodeType>) {
  const flow = useReactFlow();
  const actions = useContext(CardActionsContext);
  const { name } = data;
  return (
    <div
      className={`lane${name === undefined ? ' ungrouped' : ''}`}
      style={{ '--lane': data.colour } as CSSProperties}
      role="group"
      aria-label={name === undefined ? 'lane of the ungrouped nodes' : `lane ${name}`}
    >
      {name === undefined ? null : (
        <button
          type="button"
          className="lane-label nodrag nopan"
          title={`${name}: zoom to this lane`}
          onClick={() => void flow.fitView({ nodes: [{ id }], duration: 300, padding: 0.08 })}
          onMouseEnter={() => data.hover(id)}
          onMouseLeave={() => data.hover(undefined)}
          onFocus={() => data.hover(id)}
          onBlur={() => data.hover(undefined)}
        >
          <span className="lane-dot" aria-hidden="true" />
          {name}
        </button>
      )}
      {name === undefined ? null : (
        <span className="lane-buttons nodrag nopan">
          {data.drilled === true ? (
            <button
              type="button"
              className="deck-btn up"
              title="Back to the whole map (Esc)"
              aria-label={`Back to map from ${name}`}
              onClick={() => actions.lane(name, 'up')}
            >
              <Icon name="back" stroke={2.4} />
              Back to map
            </button>
          ) : (
            <button
              type="button"
              className="deck-btn"
              title={`Open ${name}: its nodes and those it uses, fitted to the screen`}
              aria-label={`Open ${name}`}
              onClick={() => actions.lane(name, 'drill')}
            >
              <Icon name="expand" stroke={2.4} />
            </button>
          )}
          <button
            type="button"
            className="deck-btn"
            title={`Collapse ${name} into one card`}
            aria-label={`Collapse ${name}`}
            onClick={() => actions.lane(name, 'collapse')}
          >
            <Icon name="minus" stroke={2.4} />
          </button>
        </span>
      )}
    </div>
  );
}
