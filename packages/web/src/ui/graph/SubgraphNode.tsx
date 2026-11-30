/**
 * A subgraph drilled into (docs/bot-os.md D69, D181, D193): a tinted rounded box in the group's
 * colour (`subgraphs.ts`) around its cards, its children in React Flow, kept inside it; on the map
 * a subgraph is its deck alone (`DeckNode.tsx`). Its label, at its top left, is a button: a click
 * zooms to fit it, and resting the pointer (or the focus) on it dims everything outside it but its
 * edges and the cards outside it they reach. At its top right, **Back to map** goes up.
 */
import type { Node, NodeProps } from '@xyflow/react';
import { useReactFlow } from '@xyflow/react';
import type { CSSProperties } from 'react';
import { useContext } from 'react';
import { CardActionsContext } from './card-actions.ts';
import { Icon } from './Icon.tsx';

export interface SubgraphNodeData extends Record<string, unknown> {
  /** Its group. */
  name: string;
  /** Its colour, `r g b`. */
  colour: string;
  /** Its label rested on (its id), or left (undefined). */
  hover: (subgraph: string | undefined) => void;
}

export type SubgraphNodeType = Node<SubgraphNodeData, 'subgraph'>;

export function SubgraphNode({ id, data }: NodeProps<SubgraphNodeType>) {
  const flow = useReactFlow();
  const actions = useContext(CardActionsContext);
  const { name } = data;
  return (
    <div
      className="subgraph"
      style={{ '--subgraph': data.colour } as CSSProperties}
      role="group"
      aria-label={`subgraph ${name}`}
    >
      <button
        type="button"
        className="subgraph-label nodrag nopan"
        title={`${name}: zoom to this subgraph`}
        onClick={() => void flow.fitView({ nodes: [{ id }], duration: 300, padding: 0.08 })}
        onMouseEnter={() => data.hover(id)}
        onMouseLeave={() => data.hover(undefined)}
        onFocus={() => data.hover(id)}
        onBlur={() => data.hover(undefined)}
      >
        <span className="subgraph-dot" aria-hidden="true" />
        {name}
      </button>
      <span className="subgraph-buttons nodrag nopan">
        <button
          type="button"
          className="deck-btn up"
          title="Back to the whole map (Esc)"
          aria-label={`Back to map from ${name}`}
          onClick={() => actions.subgraph(name, 'up')}
        >
          <Icon name="back" stroke={2.4} />
          Back to map
        </button>
      </span>
    </div>
  );
}
