/**
 * One edge of the graph editor (D55): a line from an output to an input in its source's colour
 * (solid, but for a dry run), and at its midpoint a rhombus in the same colour, the edge's handle.
 * The line is straight segments, horizontal and vertical, along the route ELK gave it (D195,
 * `route.ts`), or a step of its own once a card is moved by hand. An edge carries configuration (a
 * chat-in edge's reads, a chat-out edge's sends and commands) that a line does not show; the rhombus
 * says there is something to open. It is a button: a click, or Enter or Space once focused, selects
 * the edge (as a click on its line does) and so opens its panel; it grows under the pointer and is
 * ringed while its edge is selected. Drawn with React Flow's custom-edge API: `BaseEdge` for the
 * line, `EdgeLabelRenderer` for the rhombus, an HTML element above the canvas.
 *
 * A dry-run chat-out edge (D64) reads as disconnected: its rhombus is hollow, and its right-hand
 * part, from the rhombus to the connector, is greyed and dashed (the line split at its midpoint).
 */
import type { Edge, EdgeProps } from '@xyflow/react';
import { BaseEdge, EdgeLabelRenderer, useStoreApi } from '@xyflow/react';
import type { CSSProperties } from 'react';
import type { Point } from './flow.ts';
import { halves, pathOf, routeOf } from './route.ts';

export interface PortEdgeData extends Record<string, unknown> {
  /** The edge's name, `from → to`. */
  name: string;
  /** Its port type's colour, or the refusal's. */
  colour: string;
  /** Its port type, when known. */
  type?: string | undefined;
  /** The first of the check's problems with it, if it has one. */
  problem?: string | undefined;
  /** The first of the check's warnings on it (D89), if it has one and no problem. */
  warning?: string | undefined;
  /** A chat-out edge that is a dry run (D64): nothing it sends goes out. */
  dryRun?: boolean | undefined;
  /** An events edge's: its event types and their payloads, a line each (#3). */
  carries?: string | undefined;
  /** Its route, as ELK laid it out (D195), in the drawing's coordinates. */
  route?: Point[] | undefined;
  /** Dimmed by a hover elsewhere (D69): its rhombus too. */
  dimmed?: boolean | undefined;
}

/** The grey of a dry run's disconnected part. */
export const DRY_RUN_GREY = '#9ca3af';

export type PortEdgeType = Edge<PortEdgeData, 'port'>;

export function PortEdge(props: EdgeProps<PortEdgeType>) {
  const { id, data, selected = false } = props;
  const store = useStoreApi();
  const line = routeOf(
    data?.route,
    { x: props.sourceX, y: props.sourceY },
    { x: props.targetX, y: props.targetY }
  );
  const split = halves(line);
  const path = pathOf(line);
  const { x, y } = split.mid;
  const name = data?.name ?? id;
  const colour = data?.colour ?? 'gray';
  const problem = data?.problem;
  const warning = problem === undefined ? data?.warning : undefined;
  const dryRun = data?.dryRun === true;
  const parts = dryRun ? [pathOf(split.first), pathOf(split.second)] : undefined;
  const select = (): void => {
    const { addSelectedEdges } = store.getState();
    store.setState({ nodesSelectionActive: false });
    addSelectedEdges([id]);
  };
  const at = `translate(-50%, -50%) translate(${x}px, ${y}px)`;
  return (
    <>
      <BaseEdge
        id={id}
        path={parts?.[0] ?? path}
        {...(props.style === undefined ? {} : { style: props.style })}
        {...(props.interactionWidth === undefined
          ? {}
          : { interactionWidth: props.interactionWidth })}
      />
      {parts === undefined ? null : (
        <>
          <path
            d={parts[1]}
            className="react-flow__edge-path dry-run-tail"
            data-testid={`dry run ${name}`}
            fill="none"
            style={{ stroke: DRY_RUN_GREY, strokeWidth: 2, strokeDasharray: '4 4' }}
          />
          <path
            d={parts[1]}
            className="react-flow__edge-interaction"
            fill="none"
            strokeOpacity={0}
            strokeWidth={props.interactionWidth ?? 20}
          />
        </>
      )}
      <EdgeLabelRenderer>
        <button
          type="button"
          className={`edge-handle nodrag nopan${selected ? ' selected' : ''}${problem === undefined ? '' : ' refused'}${warning === undefined ? '' : ' warned'}${dryRun ? ' dry-run' : ''}${data?.dimmed === true ? ' dimmed' : ''}`}
          style={{ transform: at, '--edge-colour': colour } as CSSProperties}
          aria-label={`edge ${name}`}
          aria-pressed={selected}
          title={`${name}${data?.type === undefined ? '' : ` (${data.type})`}${dryRun ? ', a dry run: nothing goes out' : ''}: open its settings${data?.carries === undefined ? '' : `\n${data.carries}`}${problem === undefined ? '' : `\n✗ ${problem}`}${warning === undefined ? '' : `\n⚠ ${warning}`}`}
          onClick={select}
        >
          <span className="rhombus" aria-hidden="true" />
        </button>
        {problem === undefined ? null : (
          <div
            className="edge-problem"
            style={{ transform: `translate(-50%, 0) translate(${x}px, ${y + 12}px)` }}
          >
            ✗ {problem}
          </div>
        )}
        {warning === undefined ? null : (
          <div
            className="edge-warning"
            style={{ transform: `translate(-50%, 0) translate(${x}px, ${y + 12}px)` }}
          >
            ⚠ {warning}
          </div>
        )}
      </EdgeLabelRenderer>
    </>
  );
}
