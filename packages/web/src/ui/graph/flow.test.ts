/**
 * The layout (D195): ELK's layered algorithm, nodes left to right, edges routed in horizontal and
 * vertical segments around them, ports where their handles are, and a subgraph's box around its
 * nodes, positions in it its own.
 */
import { describe, expect, it } from 'vitest';
import type { FlowInput, FlowNode, Point } from './flow.ts';
import {
  aroundBoxes,
  BOX_HEAD,
  BOX_PAD,
  fallbackFlow,
  flow,
  flowGraph,
  readFlow,
  stackedRoute,
  withStacked,
} from './flow.ts';

const card = (id: string, ins: string[], outs: string[]): FlowNode => ({
  id,
  width: 264,
  height: 170,
  ins: ins.map((p, i) => ({ id: p, y: 115 + 22 * i })),
  outs: outs.map((p, i) => ({ id: p, y: 115 + 22 * i })),
});

/** A made-up drawing: a source, a box of two, and a sink wired from both. */
const DRAWING: FlowInput = {
  nodes: [
    // Each in its column (D196): a, then the box's b and c, then d.
    { ...card('a', [], ['o']), column: 0 },
    { ...card('b', ['i'], ['o']), column: 1 },
    { ...card('c', ['i'], []), column: 2 },
    { ...card('d', ['i', 'j'], []), column: 3 },
  ],
  boxes: [{ id: 'box', children: ['b', 'c'] }],
  edges: [
    { id: 'a→b', source: 'a', sourcePort: 'o', target: 'b', targetPort: 'i' },
    { id: 'b→c', source: 'b', sourcePort: 'o', target: 'c', targetPort: 'i' },
    { id: 'b→d', source: 'b', sourcePort: 'o', target: 'd', targetPort: 'j' },
    { id: 'a→d', source: 'a', sourcePort: 'o', target: 'd', targetPort: 'i' },
    // An end on a port the node has not: on the node itself; one on no node: left out.
    { id: 'a→c', source: 'a', sourcePort: 'gone', target: 'c', targetPort: 'i' },
    { id: 'x→c', source: 'x', target: 'c' },
  ],
};

/** Whether each segment is horizontal or vertical. */
const orthogonal = (points: Point[]): boolean =>
  points.slice(1).every((p, i) => p.x === points[i]?.x || p.y === points[i]?.y);

describe('the layout, by ELK', () => {
  it('puts each port where its handle is, and boxes around their nodes', () => {
    const g = flowGraph(DRAWING);
    // Flat: the box is drawn around its nodes once placed, not laid out by ELK.
    expect(g.children?.map((c) => c.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(g.children?.map((c) => c.x)).toEqual([0, 1000, 2000, 3000]);
    const d = g.children?.find((c) => c.id === 'd');
    expect(d?.ports?.map((p) => [p.x, p.y])).toEqual([
      [0, 115],
      [0, 137],
    ]);
    expect(g.edges?.map((e) => [e.id, e.sources[0], e.targets[0]])).toContainEqual([
      'a→c',
      'a',
      'c\u0000in\u0000i',
    ]);
    expect(g.edges?.some((e) => e.id === 'x→c')).toBe(false);
  });

  it('flows left to right, in straight segments, each route from its output to its input', async () => {
    const { placed, boxes, routes } = await flow(DRAWING);
    const ax = placed.get('a')?.x ?? 0;
    const box = boxes.get('box');
    expect(box).toBeDefined();
    expect((box?.x ?? 0) > ax).toBe(true);
    // A node in a box is placed relative to it, past its label and padding.
    expect(placed.get('b')?.x).toBeGreaterThanOrEqual(BOX_PAD);
    expect(placed.get('b')?.y).toBeGreaterThanOrEqual(BOX_HEAD);
    expect((placed.get('d')?.x ?? 0) > (box?.x ?? 0)).toBe(true);
    for (const id of ['a→b', 'b→c', 'b→d', 'a→d']) {
      const route = routes.get(id) ?? [];
      expect(route.length).toBeGreaterThanOrEqual(2);
      expect(orthogonal(route)).toBe(true);
    }
    // a→b ends on b's input, in the drawing's coordinates.
    const end = routes.get('a→b')?.at(-1);
    expect(end?.x).toBeCloseTo((box?.x ?? 0) + (placed.get('b')?.x ?? 0), 0);
    expect(end?.y).toBeCloseTo((box?.y ?? 0) + (placed.get('b')?.y ?? 0) + 115, 0);
  });

  it('reads an answer with no edge and no box', () => {
    expect(readFlow({ id: 'root', children: [{ id: 'n', x: 3, y: 4 }] })).toEqual({
      placed: new Map([['n', { x: 3, y: 4 }]]),
      boxes: new Map(),
      routes: new Map(),
    });
  });

  it('falls back to a row, a box stacked, with no route', () => {
    const { placed, boxes, routes } = fallbackFlow(DRAWING);
    expect(placed.get('a')).toEqual({ x: 0, y: 0 });
    expect(placed.get('b')).toEqual({ x: BOX_PAD, y: BOX_HEAD });
    expect(placed.get('c')).toEqual({ x: BOX_PAD, y: BOX_HEAD + 170 + 40 });
    expect(boxes.get('box')?.width).toBe(264 + 2 * BOX_PAD);
    expect(routes.size).toBe(0);
    expect(
      fallbackFlow({ nodes: [], boxes: [{ id: 'empty', children: ['gone'] }], edges: [] }).boxes
    ).toEqual(
      new Map([['empty', { x: 0, y: 0, width: 2 * BOX_PAD, height: BOX_HEAD - 40 + BOX_PAD }]])
    );
  });
});

describe('two nodes of one column (D196)', () => {
  it('stacks them, one above the other, the edge between them routed around', async () => {
    const input: FlowInput = {
      nodes: [
        { ...card('top', [], ['o']), column: 0 },
        { ...card('low', ['i'], []), column: 0 },
      ],
      boxes: [],
      edges: [],
      stacked: [{ id: 'top→low', source: 'top', sourcePort: 'o', target: 'low', targetPort: 'i' }],
    };
    const { placed, routes } = await flow(input);
    const top = placed.get('top');
    const low = placed.get('low');
    // One column: the same x, one above the other.
    expect(top?.x).toBe(low?.x);
    expect(top?.y).not.toBe(low?.y);
    const route = routes.get('top→low') ?? [];
    expect(route).toHaveLength(6);
    expect(orthogonal(route)).toBe(true);
  });

  it('goes out right, around the column, across next to its target, and in from the left', () => {
    const a = { left: 0, right: 264, top: 0, bottom: 170 };
    const b = { left: 0, right: 264, top: 210, bottom: 380 };
    expect(stackedRoute(a, 115, b, 325)).toEqual([
      { x: 264, y: 115 },
      { x: 284, y: 115 },
      { x: 284, y: 190 },
      { x: -20, y: 190 },
      { x: -20, y: 325 },
      { x: 0, y: 325 },
    ]);
    // Upwards: across below the target.
    expect(stackedRoute(b, 325, a, 115)[2]).toEqual({ x: 284, y: 190 });
  });

  it('routes a stacked edge from where its nodes are placed, and skips one whose node is not', () => {
    const input: FlowInput = {
      nodes: [card('p', [], ['o']), card('q', ['i'], [])],
      boxes: [],
      edges: [],
      stacked: [
        { id: 'p→q', source: 'p', sourcePort: 'o', target: 'q', targetPort: 'i' },
        { id: 'p→gone', source: 'p', target: 'gone' },
      ],
    };
    const result = withStacked(input, {
      placed: new Map([
        ['p', { x: 124, y: 58 }],
        ['q', { x: 124, y: 268 }],
      ]),
      boxes: new Map(),
      routes: new Map(),
    });
    expect(result.routes.get('p→q')?.[0]).toEqual({ x: 124 + 264, y: 58 + 115 });
    expect(result.routes.has('p→gone')).toBe(false);
    const none = { placed: new Map(), boxes: new Map(), routes: new Map() };
    expect(withStacked({ ...input, stacked: [] }, none)).toBe(none);
  });
});

describe('a box drawn around its nodes', () => {
  it('holds them with its label and padding, their positions its own; one with none is left out', () => {
    const input: FlowInput = {
      nodes: [card('p', [], []), card('q', [], []), card('out', [], [])],
      boxes: [
        { id: 'box', children: ['p', 'q'] },
        { id: 'empty', children: ['gone'] },
      ],
      edges: [],
    };
    const result = aroundBoxes(input, {
      placed: new Map([
        ['p', { x: 400, y: 100 }],
        ['q', { x: 800, y: 300 }],
        ['out', { x: 0, y: 0 }],
      ]),
      boxes: new Map(),
      routes: new Map(),
    });
    expect(result.boxes.get('box')).toEqual({
      x: 400 - BOX_PAD,
      y: 100 - BOX_HEAD,
      width: 800 + 264 - 400 + 2 * BOX_PAD,
      height: 300 + 170 - 100 + BOX_HEAD + BOX_PAD,
    });
    expect(result.placed.get('p')).toEqual({ x: BOX_PAD, y: BOX_HEAD });
    expect(result.placed.get('out')).toEqual({ x: 0, y: 0 });
    expect(result.boxes.has('empty')).toBe(false);
    const flat = { placed: new Map(), boxes: new Map(), routes: new Map() };
    expect(aroundBoxes({ ...input, boxes: [] }, flat)).toBe(flat);
  });
});

describe('columns across parts not wired together (D196)', () => {
  it('keeps each node in its column, the parts in one row of columns', async () => {
    const { placed } = await flow({
      nodes: [
        { ...card('a', [], []), column: 0 },
        { ...card('b', [], ['o']), column: 1 },
        { ...card('c', ['i'], []), column: 3 },
        { ...card('d', [], []), column: 2 },
      ],
      boxes: [],
      edges: [{ id: 'b→c', source: 'b', sourcePort: 'o', target: 'c', targetPort: 'i' }],
    });
    const x = (id: string): number => placed.get(id)?.x ?? 0;
    expect(x('a') < x('b') && x('b') < x('d') && x('d') < x('c')).toBe(true);
  });
});
