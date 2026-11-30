/**
 * An edge's line (D195): ELK's route while its ends are where ELK put them, a step of its own once
 * a card is moved, its midpoint and its halves.
 */
import { describe, expect, it } from 'vitest';
import { halves, pathOf, routeOf, step } from './route.ts';

describe('an edge’s line', () => {
  const route = [
    { x: 100, y: 50 },
    { x: 150, y: 50 },
    { x: 150, y: 200 },
    { x: 300, y: 200 },
  ];

  it('follows its route, its ends moved onto the handles and their segments kept level', () => {
    expect(routeOf(route, { x: 106, y: 51 }, { x: 294, y: 199 })).toEqual([
      { x: 106, y: 51 },
      { x: 150, y: 51 },
      { x: 150, y: 199 },
      { x: 294, y: 199 },
    ]);
    // The route is not mutated.
    expect(route[0]).toEqual({ x: 100, y: 50 });
  });

  it('steps on its own once an end is moved, or with no route', () => {
    expect(routeOf(route, { x: 100, y: 90 }, { x: 300, y: 200 })).toEqual(
      step({ x: 100, y: 90 }, { x: 300, y: 200 })
    );
    expect(routeOf(undefined, { x: 0, y: 0 }, { x: 100, y: 0 })).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
    ]);
    expect(step({ x: 0, y: 0 }, { x: 100, y: 40 })).toEqual([
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 40 },
      { x: 100, y: 40 },
    ]);
    // Backwards: out, to the middle height, back past the input, and in.
    expect(step({ x: 100, y: 0 }, { x: 50, y: 40 })).toEqual([
      { x: 100, y: 0 },
      { x: 118, y: 0 },
      { x: 118, y: 20 },
      { x: 32, y: 20 },
      { x: 32, y: 40 },
      { x: 50, y: 40 },
    ]);
  });

  it('is a path of straight segments, split at half its length', () => {
    expect(pathOf(route)).toBe('M100,50 L150,50 L150,200 L300,200');
    const { mid, first, second } = halves(route);
    expect(mid).toEqual({ x: 150, y: 175 });
    expect(first.at(-1)).toEqual(mid);
    expect(second[0]).toEqual(mid);
    expect(second.at(-1)).toEqual({ x: 300, y: 200 });
    expect(halves([{ x: 1, y: 1 }]).mid).toEqual({ x: 1, y: 1 });
  });
});
