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
import { stubReactFlow } from '#test/react-flow.ts';
import { ColumnGuides, PinnedColumns } from './ColumnGuides.tsx';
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

  it('marks the columns that hold a pinned node, and nothing with none', () => {
    const { container } = render(
      <ReactFlowProvider>
        <div style={{ width: 800, height: 600 }}>
          <ReactFlow nodes={[]} edges={[]}>
            <PinnedColumns
              columns={[{ column: 2, left: 400, right: 664, top: 0, bottom: 300, pinned: 3 }]}
            />
          </ReactFlow>
        </div>
      </ReactFlowProvider>
    );
    expect(container.querySelector('.pinned-column .pin-tag')?.textContent).toBe('3');
    cleanup();
    const none = render(
      <ReactFlowProvider>
        <PinnedColumns columns={[]} />
      </ReactFlowProvider>
    );
    expect(none.container.querySelector('.pinned-column')).toBeNull();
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
    // Its column is marked on the map, with how many it holds pinned.
    await waitFor(() =>
      expect(document.querySelector('.pinned-column .pin-tag')?.textContent).toBe('1')
    );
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
