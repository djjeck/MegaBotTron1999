/**
 * The columns of a view (D196): pinned nodes in theirs, the rest flowed around them; where a drag
 * lands, and the pins after it.
 */
import { describe, expect, it } from 'vitest';
import type { DragModel, Drop } from './columns.ts';
import {
  assignColumns,
  drawnColumns,
  dropAt,
  gapOf,
  layoutAfter,
  mergeColumns,
  pinAt,
  UNPIN_REACH,
} from './columns.ts';

const links = (...pairs: [string, string][]) => pairs.map(([from, to]) => ({ from, to }));

describe('the columns of a view', () => {
  it('flows the free nodes a column past what feeds them, loops left out', () => {
    const cols = assignColumns(
      ['a', 'b', 'c', 'd'],
      links(['a', 'b'], ['b', 'c'], ['c', 'b'], ['a', 'c'], ['x', 'd'], ['d', 'd']),
      new Map()
    );
    expect(Object.fromEntries(cols)).toEqual({ a: 0, b: 1, c: 2, d: 0 });
  });

  it('keeps a pinned node in its column, a free one past it, and before a pinned one it feeds', () => {
    const cols = assignColumns(
      ['src', 'mid', 'end', 'out'],
      links(['src', 'mid'], ['mid', 'end'], ['end', 'out']),
      new Map([
        ['mid', 5],
        ['out', 1],
      ])
    );
    // src feeds mid (5): column 0; end follows mid: 6; end feeds out, pinned at 1, left of it: 0.
    expect(Object.fromEntries(cols)).toEqual({ src: 0, mid: 5, end: 0, out: 1 });
  });

  it('draws each column from its nodes, in order', () => {
    const cols = drawnColumns(
      new Map([
        ['a', 2],
        ['b', 0],
        ['c', 2],
        ['gone', 1],
      ]),
      new Map([
        ['a', { left: 400, right: 664 }],
        ['b', { left: 0, right: 264 }],
        ['c', { left: 420, right: 700 }],
      ])
    );
    expect(cols).toEqual([
      { column: 0, left: 0, right: 264 },
      { column: 2, left: 400, right: 700 },
    ]);
  });

  it('lands a drag on a column, in a gap, or past either end', () => {
    const cols = [
      { column: 0, left: 0, right: 264 },
      { column: 3, left: 400, right: 664 },
    ];
    expect(dropAt(100, [])).toBeUndefined();
    // The new outer columns' areas as wide as the gap between two: here, 136.
    const gap = 136;
    // Just past an outer column: a new one there; further out, unpinned.
    expect(dropAt(-5, cols)).toEqual({
      kind: 'new',
      after: -2,
      before: 0,
      left: -gap,
      right: 0,
    });
    expect(dropAt(700, cols)).toEqual({
      kind: 'new',
      after: 3,
      before: 5,
      left: 664,
      right: 664 + gap,
    });
    expect(dropAt(-gap - 5, cols)).toEqual({
      kind: 'unpin',
      side: 'left',
      left: -gap - UNPIN_REACH,
      right: -gap,
    });
    expect(dropAt(664 + gap + 5, cols)).toEqual({
      kind: 'unpin',
      side: 'right',
      left: 664 + gap,
      right: 664 + gap + UNPIN_REACH,
    });
    // A new outer column is the one next to it.
    expect(pinAt(new Map(), 'n', dropAt(-5, cols) as Drop).get('n')).toBe(-1);
    expect(pinAt(new Map(), 'n', dropAt(700, cols) as Drop).get('n')).toBe(4);
    expect(dropAt(500, cols)).toEqual({ kind: 'column', column: 3, left: 400, right: 664 });
    expect(dropAt(300, cols)).toEqual({ kind: 'new', after: 0, before: 3, left: 264, right: 400 });
  });

  it('pins to a column, to a new one between two, renumbering when none is free, or unpins', () => {
    const pins = new Map([
      ['a', 0],
      ['b', 1],
      ['c', 4],
    ]);
    const at = (left: number, right: number) => ({ left, right });
    expect(
      Object.fromEntries(pinAt(pins, 'n', { kind: 'column', column: 4, ...at(0, 1) }))
    ).toEqual({
      a: 0,
      b: 1,
      c: 4,
      n: 4,
    });
    // Room between 1 and 4: 2.
    expect(pinAt(pins, 'n', { kind: 'new', after: 1, before: 4, ...at(0, 1) }).get('n')).toBe(2);
    // None between 0 and 1: what is at or past 1 moves right.
    expect(
      Object.fromEntries(pinAt(pins, 'n', { kind: 'new', after: 0, before: 1, ...at(0, 1) }))
    ).toEqual({
      a: 0,
      b: 2,
      c: 5,
      n: 1,
    });
    expect(pinAt(pins, 'b', { kind: 'unpin', side: 'left', ...at(0, 1) }).has('b')).toBe(false);
  });
});

describe('a drop, kept in the layout', () => {
  const model: DragModel = {
    view: 'subgraph:Ops',
    pins: new Map([
      ['a', 0],
      ['gone', 3],
    ]),
    members: new Set(['a', 'b']),
    columns: [
      { column: 0, left: 100, right: 364 },
      { column: 1, left: 500, right: 764 },
    ],
    extents: new Map([
      ['a', { left: 100, right: 364, top: 0, bottom: 100 }],
      ['b', { left: 500, right: 764, top: 0, bottom: 100 }],
    ]),
    // A box drilled into, at (100, 50): its cards' positions are its own.
    origin: { x: 100, y: 50 },
  };
  const layout = { version: 1 as const, views: { map: { x: 2 } } };

  it('pins a card dropped on a column, its view’s pins of nodes gone left out', () => {
    // b's middle, at its own 400 + 132 + the box's 100: column 1.
    expect(layoutAfter(layout, model, { id: 'b', position: { x: 400, y: 0 } })).toEqual({
      version: 1,
      views: { map: { x: 2 }, 'subgraph:Ops': { a: 0, b: 1 } },
    });
    // Past the leftmost: a unpinned.
    const pinned = { version: 1 as const, views: { 'subgraph:Ops': { a: 0, gone: 3 } } };
    expect(layoutAfter(pinned, model, { id: 'a', position: { x: -400, y: 0 } })).toEqual({
      version: 1,
      views: { 'subgraph:Ops': {} },
    });
  });

  it('changes nothing for a node not the view’s, or pins as they were', () => {
    expect(layoutAfter(layout, model, { id: 'outside', position: { x: 0, y: 0 } })).toBeUndefined();
    const same = { version: 1 as const, views: { 'subgraph:Ops': { a: 0 } } };
    expect(layoutAfter(same, model, { id: 'a', position: { x: 0, y: 0 } })).toBeUndefined();
    expect(
      layoutAfter(layout, { ...model, columns: [] }, { id: 'a', position: { x: 0, y: 0 } })
    ).toBeUndefined();
  });
});

describe('a subgraph drilled into, in one row of columns with what is around it', () => {
  it('puts what feeds the box before its columns, the rest after, the box’s in their order', () => {
    const merged = mergeColumns(
      new Map([
        ['src', 0],
        ['box', 1],
        ['beside', 1],
        ['after', 2],
        ['reader', 1],
      ]),
      'box',
      new Map([
        ['p', -1],
        ['q', 4],
      ]),
      (id) => id === 'beside'
    );
    expect(Object.fromEntries(merged)).toEqual({
      src: 0,
      beside: 1,
      p: 2,
      q: 3,
      reader: 4,
      after: 5,
    });
  });

  it('makes a new outer column as wide as the gap between two', () => {
    const cols = [
      { column: 0, left: 0, right: 264 },
      { column: 1, left: 354, right: 618 },
      { column: 2, left: 718, right: 982 },
    ];
    expect(gapOf(cols)).toBe(100);
    expect(gapOf([], 7)).toBe(7);
    expect(dropAt(-50, cols)).toMatchObject({ kind: 'new', left: -100, right: 0 });
  });
});
