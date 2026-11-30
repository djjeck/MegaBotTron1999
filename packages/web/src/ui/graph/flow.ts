/**
 * The graph editor's layout (docs/bot-os.md D195, D193): ELK's layered algorithm (elkjs), which places
 * the nodes left to right and routes the edges orthogonally, in horizontal and vertical segments,
 * around the nodes and on tracks of their own, as a circuit board's. It orders each layer to cut
 * the crossings, aligns a node with what it is wired to, and takes nodes of any size: a card, a
 * subgraph's deck, a stub. A subgraph drawn open is a box, an ELK node holding its cards, flowed
 * like any other node; an edge may cross into it.
 *
 * Every port is where its handle is drawn (`elk.portConstraints: FIXED_POS`): a card's inputs on
 * its left and outputs on its right, a row each under its head, so that a route ends on its disc.
 * Each node and box is in a column (`columns.ts`, D196): ELK takes its layer from the columns'
 * order (interactive layering and cycle breaking, at the top and in a box), so that a node the
 * owner pinned stays in its column, even when that turns an edge backwards.
 *
 * `flowGraph` builds ELK's input and `readFlow` reads its answer, both pure; `flow` runs it.
 */
import type {
  ELK,
  ELKConstructorArguments,
  ElkExtendedEdge,
  ElkNode,
  ElkPort,
} from 'elkjs/lib/elk.bundled.js';
import elkModule from 'elkjs/lib/elk.bundled.js';

/** ELK's class: a CommonJS module, its default export as Vite and Node give it, or itself. */
const Elk = ((elkModule as unknown as { default?: unknown }).default ?? elkModule) as new (
  args?: ELKConstructorArguments
) => ELK;

/** A point of the drawing. */
export interface Point {
  x: number;
  y: number;
}

/** A node to place: its size, and where its ports are on it (its inputs on its left edge). */
export interface FlowNode {
  id: string;
  width: number;
  height: number;
  /** Its input ports, by handle id, at their height on its left edge. */
  ins: { id: string; y: number }[];
  /** Its output ports, at their height on its right edge. */
  outs: { id: string; y: number }[];
  /** Its column (`columns.ts`): only their order counts. */
  column?: number | undefined;
}

/** A subgraph drawn open: a box holding its nodes. */
export interface FlowBox {
  id: string;
  children: string[];
  /** Its column, among the nodes outside it. */
  column?: number | undefined;
}

/** An edge: its ends' nodes, and their ports' handle ids when they have one. */
export interface FlowEdge {
  id: string;
  source: string;
  sourcePort?: string | undefined;
  target: string;
  targetPort?: string | undefined;
}

export interface FlowInput {
  nodes: FlowNode[];
  boxes: FlowBox[];
  edges: FlowEdge[];
  /**
   * The edges between two nodes of one column (D196): not given to ELK, which would put the two in
   * separate layers, but routed around them once placed (`stackedRoute`).
   */
  stacked?: FlowEdge[];
}

export interface FlowResult {
  /** Each node's position: its box's own when it is in one (as React Flow's `parentId` wants). */
  placed: Map<string, Point>;
  /** Each box, where it is and its size. */
  boxes: Map<string, Point & { width: number; height: number }>;
  /** Each edge's route, from its output to its input, in the drawing's coordinates. */
  routes: Map<string, Point[]>;
}

/** The room a box leaves for its label at its top, and around its nodes. */
export const BOX_HEAD = 48;
export const BOX_PAD = 24;

const OPTIONS: Record<string, string> = {
  'elk.algorithm': 'layered',
  'elk.direction': 'RIGHT',
  'elk.edgeRouting': 'ORTHOGONAL',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  // The graph's order breaks ties, so that a small edit moves little.
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
  'elk.spacing.nodeNode': '40',
  'elk.layered.spacing.nodeNodeBetweenLayers': '90',
  'elk.spacing.edgeEdge': '14',
  'elk.spacing.edgeNode': '20',
  'elk.layered.spacing.edgeNodeBetweenLayers': '24',
  'elk.layered.spacing.edgeEdgeBetweenLayers': '14',
  'elk.layered.nodePlacement.bk.fixedAlignment': 'BALANCED',
};

/** Each node's layer from its column (D196): at the top, and in each box. */
const BY_COLUMN: Record<string, string> = {
  'elk.layered.layering.strategy': 'INTERACTIVE',
  'elk.layered.cycleBreaking.strategy': 'INTERACTIVE',
};

/** A column's x, as ELK reads it: only the columns' order counts. */
const COLUMN_STEP = 1000;
const xOf = (column: number | undefined): number => (column ?? 0) * COLUMN_STEP;

/** A port's id in ELK: unique across the graph. */
const portId = (node: string, side: 'in' | 'out', port: string): string =>
  `${node}\u0000${side}\u0000${port}`;

/** ELK's input for a drawing. */
export function flowGraph(input: FlowInput): ElkNode {
  const inBox = new Map<string, string>();
  for (const b of input.boxes) for (const c of b.children) inBox.set(c, b.id);
  const known = new Map(input.nodes.map((n) => [n.id, n]));
  const elkNode = (n: FlowNode): ElkNode => ({
    id: n.id,
    x: xOf(n.column),
    y: 0,
    width: n.width,
    height: n.height,
    layoutOptions: { 'elk.portConstraints': 'FIXED_POS' },
    ports: [
      ...n.ins.map((p): ElkPort => ({
        id: portId(n.id, 'in', p.id),
        x: 0,
        y: p.y,
        width: 0,
        height: 0,
        layoutOptions: { 'elk.port.side': 'WEST' },
      })),
      ...n.outs.map((p): ElkPort => ({
        id: portId(n.id, 'out', p.id),
        x: n.width,
        y: p.y,
        width: 0,
        height: 0,
        layoutOptions: { 'elk.port.side': 'EAST' },
      })),
    ],
  });
  const boxes = input.boxes
    .filter((b) => b.children.some((c) => known.has(c)))
    .map((b): ElkNode => ({
      id: b.id,
      x: xOf(b.column),
      y: 0,
      layoutOptions: {
        ...BY_COLUMN,
        'elk.padding': `[top=${BOX_HEAD},left=${BOX_PAD},bottom=${BOX_PAD},right=${BOX_PAD}]`,
      },
      children: b.children.flatMap((c) => {
        const n = known.get(c);
        return n === undefined ? [] : [elkNode(n)];
      }),
    }));
  // Each end on its port when the node has it, else on the node itself.
  const end = (node: string, side: 'in' | 'out', port: string | undefined): string | undefined => {
    const n = known.get(node);
    if (n === undefined) return undefined;
    const has = (side === 'in' ? n.ins : n.outs).some((p) => p.id === port);
    return has && port !== undefined ? portId(node, side, port) : node;
  };
  const edges = input.edges.flatMap((e): ElkExtendedEdge[] => {
    const s = end(e.source, 'out', e.sourcePort);
    const t = end(e.target, 'in', e.targetPort);
    return s === undefined || t === undefined ? [] : [{ id: e.id, sources: [s], targets: [t] }];
  });
  return {
    id: 'root',
    layoutOptions: { ...OPTIONS, ...BY_COLUMN },
    children: [...input.nodes.filter((n) => !inBox.has(n.id)).map(elkNode), ...boxes],
    edges,
  };
}

/** ELK's answer, read: the positions, the boxes, and each edge's route in absolute coordinates. */
export function readFlow(laid: ElkNode): FlowResult {
  const placed = new Map<string, Point>();
  const boxes = new Map<string, Point & { width: number; height: number }>();
  // Where each node is, absolutely: an edge's route is given in its container's coordinates.
  const origin = new Map<string, Point>([['root', { x: 0, y: 0 }]]);
  const routes = new Map<string, Point[]>();
  const edgesOf = (n: ElkNode): void => {
    for (const e of n.edges ?? []) {
      const container = e.container ?? n.id;
      const o = origin.get(container) ?? { x: 0, y: 0 };
      const points = (e.sections ?? []).flatMap((s) => [
        s.startPoint,
        ...(s.bendPoints ?? []),
        s.endPoint,
      ]);
      if (points.length > 0)
        routes.set(
          e.id,
          points.map((p) => ({ x: p.x + o.x, y: p.y + o.y }))
        );
    }
  };
  const walk = (n: ElkNode, at: Point): void => {
    for (const c of n.children ?? []) {
      const x = c.x ?? 0;
      const y = c.y ?? 0;
      origin.set(c.id, { x: at.x + x, y: at.y + y });
      if (c.children === undefined || c.children.length === 0) placed.set(c.id, { x, y });
      else {
        boxes.set(c.id, { x, y, width: c.width ?? 0, height: c.height ?? 0 });
        walk(c, { x: at.x + x, y: at.y + y });
      }
    }
  };
  walk(laid, { x: 0, y: 0 });
  // Its edges, once every container's origin is known.
  const all = (n: ElkNode): void => {
    edgesOf(n);
    for (const c of n.children ?? []) all(c);
  };
  all(laid);
  return { placed, boxes, routes };
}

let elk: ELK | undefined;

/** The drawing laid out by ELK. */
export async function flow(input: FlowInput): Promise<FlowResult> {
  elk ??= new Elk();
  return withStacked(input, readFlow(await elk.layout(flowGraph(input))));
}

/** A node as placed: its box in the drawing's coordinates. */
interface Placed {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** How far a route goes around a column, and how far from a node it crosses it. */
const AROUND = 20;

/**
 * An edge between two nodes stacked in one column (D196): out of its output on the right, along
 * the column's right side to the gap next to its target (above it when the source is above, below
 * it else), across the column, along its left side, and into its input.
 */
export function stackedRoute(
  source: Placed,
  sourceY: number,
  target: Placed,
  targetY: number
): Point[] {
  const right = Math.max(source.right, target.right) + AROUND;
  const left = Math.min(source.left, target.left) - AROUND;
  const across = source.top <= target.top ? target.top - AROUND : target.bottom + AROUND;
  return [
    { x: source.right, y: sourceY },
    { x: right, y: sourceY },
    { x: right, y: across },
    { x: left, y: across },
    { x: left, y: targetY },
    { x: target.left, y: targetY },
  ];
}

/** The result with each stacked edge's route, from where its two nodes were placed. */
export function withStacked(input: FlowInput, result: FlowResult): FlowResult {
  if (input.stacked === undefined || input.stacked.length === 0) return result;
  const inBox = new Map<string, string>();
  for (const b of input.boxes) for (const c of b.children) inBox.set(c, b.id);
  const nodes = new Map(input.nodes.map((n) => [n.id, n]));
  const placedOf = (id: string): Placed | undefined => {
    const n = nodes.get(id);
    const at = result.placed.get(id);
    if (n === undefined || at === undefined) return undefined;
    const box = inBox.get(id);
    const o = box === undefined ? undefined : result.boxes.get(box);
    const left = at.x + (o?.x ?? 0);
    const top = at.y + (o?.y ?? 0);
    return { left, right: left + n.width, top, bottom: top + n.height };
  };
  const portY = (
    id: string,
    side: 'ins' | 'outs',
    port: string | undefined
  ): number | undefined => {
    const n = nodes.get(id);
    const p = n?.[side].find((q) => q.id === port) ?? n?.[side][0];
    return p?.y ?? (n === undefined ? undefined : n.height / 2);
  };
  const routes = new Map(result.routes);
  for (const e of input.stacked) {
    const s = placedOf(e.source);
    const t = placedOf(e.target);
    const sy = portY(e.source, 'outs', e.sourcePort);
    const ty = portY(e.target, 'ins', e.targetPort);
    if (s === undefined || t === undefined || sy === undefined || ty === undefined) continue;
    routes.set(e.id, stackedRoute(s, s.top + sy, t, t.top + ty));
  }
  return { ...result, routes };
}

/**
 * A drawing laid out without ELK, should it fail: each node and box left to right, a box's nodes
 * stacked in it, and no route (each edge then drawn as a step, `route.ts`).
 */
export function fallbackFlow(input: FlowInput): FlowResult {
  const placed = new Map<string, Point>();
  const boxes = new Map<string, Point & { width: number; height: number }>();
  const inBox = new Set(input.boxes.flatMap((b) => b.children));
  const size = new Map(input.nodes.map((n) => [n.id, n]));
  let x = 0;
  for (const n of input.nodes.filter((n) => !inBox.has(n.id))) {
    placed.set(n.id, { x, y: 0 });
    x += n.width + 90;
  }
  for (const b of input.boxes) {
    let y = BOX_HEAD;
    let width = 0;
    for (const c of b.children) {
      const n = size.get(c);
      if (n === undefined) continue;
      placed.set(c, { x: BOX_PAD, y });
      y += n.height + 40;
      width = Math.max(width, n.width);
    }
    boxes.set(b.id, { x, y: 0, width: width + 2 * BOX_PAD, height: y - 40 + BOX_PAD });
    x += width + 2 * BOX_PAD + 90;
  }
  return { placed, boxes, routes: new Map() };
}
