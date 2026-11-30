/**
 * An edge's line as drawn (D195): straight segments, horizontal and vertical, from its output to its
 * input. The route ELK gave (`flow.ts`) while both ends are where ELK put them; once a card is moved
 * by hand, a step of its own: right out of the output, down or up to the input's height, into the
 * input (around, when the input is left of the output). Its midpoint holds the edge's rhombus, and a
 * dry run is split there. Pure, tested apart from React.
 */
import type { Point } from './flow.ts';

/** How far an end may be from the route's and still be its end: a handle's half width, and some. */
const SLACK_X = 16;
const SLACK_Y = 3;
/** How far a step goes out of an output, or into an input, before it turns. */
const STUB = 18;

/** The points of an edge's line, from `from` (its output) to `to` (its input). */
export function routeOf(route: readonly Point[] | undefined, from: Point, to: Point): Point[] {
  const first = route?.[0];
  const last = route?.at(-1);
  if (
    route !== undefined &&
    route.length >= 2 &&
    first !== undefined &&
    last !== undefined &&
    Math.abs(first.x - from.x) <= SLACK_X &&
    Math.abs(first.y - from.y) <= SLACK_Y &&
    Math.abs(last.x - to.x) <= SLACK_X &&
    Math.abs(last.y - to.y) <= SLACK_Y
  ) {
    // Its ends where the handles are; the segments that meet them kept level.
    const points = route.map((p) => ({ ...p }));
    const level = (end: Point, next: Point | undefined, at: Point): void => {
      if (next !== undefined && next.y === end.y) next.y = at.y;
      end.x = at.x;
      end.y = at.y;
    };
    level(points[0] as Point, points[1], from);
    level(points[points.length - 1] as Point, points[points.length - 2], to);
    return points;
  }
  return step(from, to);
}

/** A step from an output to an input, in straight segments. */
export function step(from: Point, to: Point): Point[] {
  if (from.y === to.y && to.x >= from.x) return [from, to];
  if (to.x - from.x >= 2 * STUB) {
    const x = (from.x + to.x) / 2;
    return [from, { x, y: from.y }, { x, y: to.y }, to];
  }
  // Backwards: out, to the middle height, back past the input, and in.
  const y = (from.y + to.y) / 2;
  return [
    from,
    { x: from.x + STUB, y: from.y },
    { x: from.x + STUB, y },
    { x: to.x - STUB, y },
    { x: to.x - STUB, y: to.y },
    to,
  ];
}

/** An SVG path through the points. */
export const pathOf = (points: readonly Point[]): string =>
  points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');

const length = (a: Point, b: Point): number => Math.abs(b.x - a.x) + Math.abs(b.y - a.y);

/** The line split at half its length: its two halves, and the point where they meet. */
export function halves(points: readonly Point[]): {
  mid: Point;
  first: Point[];
  second: Point[];
} {
  const total = points.slice(1).reduce((t, p, i) => t + length(points[i] as Point, p), 0);
  let left = total / 2;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    const d = length(a, b);
    if (d >= left && d > 0) {
      const k = left / d;
      const mid = { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
      return { mid, first: [...points.slice(0, i), mid], second: [mid, ...points.slice(i)] };
    }
    left -= d;
  }
  const only = points[0] ?? { x: 0, y: 0 };
  return { mid: only, first: [...points], second: [...points] };
}
