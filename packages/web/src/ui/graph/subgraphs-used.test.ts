/**
 * What a subgraph drilled into uses (docs/design/graph-editor.md §8): the nodes outside it drawn as full
 * cards beside its box.
 */
import { describe, expect, it } from 'vitest';
import { usedBy } from './subgraphs.ts';

describe('usedBy, what a subgraph drilled into uses (§8)', () => {
  const sends = (e: { from: string; to: string }): boolean => e.from.endsWith('.chat');
  it('reaches what feeds its inputs, and the connectors it sends through, transitively', () => {
    const edges = [
      // A feeds the subgraph; B feeds A; the subgraph sends through C; D only reads from the subgraph.
      { from: 'a.out', to: 'l1.in' },
      { from: 'b.out', to: 'a.in' },
      { from: 'l2.chat', to: 'c.chat' },
      { from: 'l1.out', to: 'd.in' },
      // Another sender to C: C's user, not the subgraph's.
      { from: 'e.chat', to: 'c.chat' },
      // Within the subgraph.
      { from: 'l1.out', to: 'l2.in' },
    ];
    expect([...usedBy(new Set(['l1', 'l2']), edges, sends)].sort()).toEqual(['a', 'b', 'c']);
    expect(usedBy(new Set(['d']), [], sends).size).toBe(0);
  });
});
