/**
 * A swimlane of the graph editor (docs/bot-os.md D69): a group's band, a tinted rounded box in the
 * group's colour (`subgraphs.ts`), its cards its children in React Flow, kept inside it. Its label, at
 * its top left, is a button: a click zooms to fit the subgraph, and resting the pointer (or the focus)
 * on it dims everything outside the subgraph but the edges and the connectors its cards reach. The
 * ungrouped nodes' subgraph has no label. At its top right, Collapse folds it into one card, a deck
 * (D181, `DeckNode.tsx`), and Open drills into it: its nodes, in this box still, and those outside
 * it that it uses, fitted to the screen (§8); drilled in, Open is Back to map.
 */
import type { Node, NodeProps } from '@xyflow/react';
import { useReactFlow } from '@xyflow/react';
import type { CSSProperties } from 'react';
import { useContext } from 'react';
import { CardActionsContext } from './card-actions.ts';
import { Icon } from './Icon.tsx';

export interface SubgraphNodeData extends Record<string, unknown> {
  /** Its group; none for the ungrouped nodes' subgraph. */
  name?: string | undefined;
  /** Its colour, `r g b`. */
  colour: string;
  /** It is the subgraph drilled into (§8): its box kept, Open is Back to map. */
  drilled?: true;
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
      className={`subgraph${name === undefined ? ' ungrouped' : ''}`}
      style={{ '--subgraph': data.colour } as CSSProperties}
      role="group"
      aria-label={name === undefined ? 'subgraph of the ungrouped nodes' : `subgraph ${name}`}
    >
      {name === undefined ? null : (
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
      )}
      {name === undefined ? null : (
        <span className="subgraph-buttons nodrag nopan">
          {data.drilled === true ? (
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
          ) : (
            <button
              type="button"
              className="deck-btn"
              title={`Open ${name}: its nodes and those it uses, fitted to the screen`}
              aria-label={`Open ${name}`}
              onClick={() => actions.subgraph(name, 'drill')}
            >
              <Icon name="expand" stroke={2.4} />
            </button>
          )}
          <button
            type="button"
            className="deck-btn"
            title={`Collapse ${name} into one card`}
            aria-label={`Collapse ${name}`}
            onClick={() => actions.subgraph(name, 'collapse')}
          >
            <Icon name="minus" stroke={2.4} />
          </button>
        </span>
      )}
    </div>
  );
}
