// @vitest-environment happy-dom
/**
 * A node pinned to a column by a drag (D196): the columns shown as it moves, the layout saved when
 * it is dropped, and a pinned card marked.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReactFlow, ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GraphLayout } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { ColumnGuides } from './ColumnGuides.tsx';
import type { Drop } from './columns.ts';
import { GraphPage } from './GraphPage.tsx';

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  restore();
});

const slow = { timeout: 5000 };

describe('the columns guides', () => {
  it('draws each column, the gaps and the unpin areas, the landing lit', () => {
    const { container } = render(
      <ReactFlowProvider>
        <div style={{ width: 800, height: 600 }}>
          <ReactFlow nodes={[]} edges={[]}>
            <ColumnGuides
              columns={[
                { column: 0, left: 0, right: 264 },
                { column: 2, left: 400, right: 664 },
              ]}
              drop={{ kind: 'new', after: 0, before: 2, left: 264, right: 400 }}
              top={0}
              bottom={300}
            />
          </ReactFlow>
        </div>
      </ReactFlowProvider>
    );
    const guides = [...container.querySelectorAll('.column-guide')].map((g) => g.className);
    expect(guides).toEqual([
      'column-guide unpin',
      'column-guide new',
      'column-guide column',
      'column-guide new on',
      'column-guide column',
      'column-guide new',
      'column-guide unpin',
    ]);
  });

  it('draws the box drilled into out to a new outer column, on either side, but not for a gap', () => {
    const box = { left: -30, right: 700, top: -50, bottom: 400, colour: '1 2 3' };
    const columns = [
      { column: 0, left: 0, right: 264 },
      { column: 2, left: 400, right: 664 },
    ];
    const draw = (drop: Drop) =>
      render(
        <ReactFlowProvider>
          <div style={{ width: 800, height: 600 }}>
            <ReactFlow nodes={[]} edges={[]}>
              <ColumnGuides columns={columns} drop={drop} top={0} bottom={300} box={box} />
            </ReactFlow>
          </div>
        </ReactFlowProvider>
      ).container.querySelector<HTMLElement>('.box-extension');
    const left = draw({ kind: 'new', after: -2, before: 0, left: -136, right: 0 });
    expect(left?.style.transform).toBe('translate(-136px, -50px)');
    expect(left?.style.width).toBe('106px');
    cleanup();
    const right = draw({ kind: 'new', after: 2, before: 4, left: 664, right: 800 });
    expect(right?.style.transform).toBe('translate(700px, -50px)');
    cleanup();
    expect(draw({ kind: 'new', after: 0, before: 2, left: 264, right: 400 })).toBeNull();
  });

  it('draws nothing with no column', () => {
    const { container } = render(
      <ReactFlowProvider>
        <ColumnGuides columns={[]} drop={undefined} top={0} bottom={0} />
      </ReactFlowProvider>
    );
    expect(container.querySelector('.column-guide')).toBeNull();
  });
});

describe('a node pinned by a drag', () => {
  it('marks a pinned card, and saves the layout when one is dropped', async () => {
    let saved: GraphLayout = { version: 1, views: { map: { 'actor-a': 0 } } };
    const core = fakeCore({
      routes: {
        'GET /graph/layout': () => [200, saved],
        'PUT /graph/layout': (body) => {
          saved = body as GraphLayout;
          return [200, saved];
        },
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node actor-a', {}, slow);
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'pinned to its column' })).toBeDefined()
    );
    // The pin is the card's: a pushpin at its top.
    expect(card.querySelector('.pin-badge')).not.toBeNull();
    // Dragged far to the left, past the leftmost column: unpinned, and the layout saved.
    const node = card.closest('.react-flow__node') as HTMLElement;
    fireEvent.mouseDown(node, { button: 0, clientX: 500, clientY: 300, view: window });
    fireEvent.mouseMove(document, { clientX: 400, clientY: 300, view: window });
    fireEvent.mouseMove(document, { clientX: -3000, clientY: 300, view: window });
    fireEvent.mouseUp(document, { clientX: -3000, clientY: 300, view: window });
    await waitFor(() =>
      expect(core.api.calls.some((c) => c.startsWith('PUT /graph/layout'))).toBe(true)
    );
    expect(saved.views['map']).toEqual({});
  }, 15000);
});

describe('an edge dragged from a port', () => {
  it('draws larger every port that would take it, until the drag ends', async () => {
    fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const parser = await screen.findByLabelText('node parser', {}, slow);
    const from = parser.querySelector('[data-testid="port out events"]') as HTMLElement;
    fireEvent.mouseDown(from, { button: 0, clientX: 300, clientY: 300, view: window });
    fireEvent.mouseMove(document, { clientX: 320, clientY: 310, view: window });
    // The actor's events input takes the parser's events; nothing of the parser itself is marked.
    await waitFor(() =>
      expect(
        screen.getByLabelText('node actor-a').querySelector('[data-testid="port in game-events"]')
          ?.className
      ).toContain('candidate')
    );
    expect(parser.querySelector('.port.candidate')).toBeNull();
    fireEvent.mouseUp(document, { clientX: 300, clientY: 300, view: window });
    await waitFor(() => expect(document.querySelector('.port.candidate')).toBeNull());
  }, 15000);
});

describe('an edge dragged back from an input', () => {
  it('draws larger the outputs that would feed it', async () => {
    fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const actor = await screen.findByLabelText('node actor-a', {}, slow);
    const from = actor.querySelector('[data-testid="port in game-events"]') as HTMLElement;
    fireEvent.mouseDown(from, { button: 0, clientX: 300, clientY: 300, view: window });
    fireEvent.mouseMove(document, { clientX: 280, clientY: 310, view: window });
    await waitFor(() =>
      expect(
        screen.getByLabelText('node parser').querySelector('[data-testid="port out events"]')
          ?.className
      ).toContain('candidate')
    );
    fireEvent.mouseUp(document, { clientX: 280, clientY: 310, view: window });
    await waitFor(() => expect(document.querySelector('.port.candidate')).toBeNull());
  }, 15000);

  it('marks a subgraph’s card’s port that stands for one, as its node’s', async () => {
    fakeCore({
      file: {
        ...VIEW.graph,
        nodes: VIEW.graph.nodes.map((n) => (n.id === 'actor-a' ? { ...n, group: 'Game' } : n)),
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const deck = await screen.findByRole('group', { name: /^subgraph Game, collapsed/u }, slow);
    const parser = screen.getByLabelText('node parser');
    const from = parser.querySelector('[data-testid="port out events"]') as HTMLElement;
    fireEvent.mouseDown(from, { button: 0, clientX: 300, clientY: 300, view: window });
    fireEvent.mouseMove(document, { clientX: 320, clientY: 310, view: window });
    await waitFor(() =>
      expect(deck.closest('.react-flow__node')?.querySelector('.port.candidate')).not.toBeNull()
    );
    fireEvent.mouseUp(document, { clientX: 320, clientY: 310, view: window });
  }, 15000);
});
