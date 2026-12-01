// @vitest-environment happy-dom
/**
 * The views of the graph (D197): each view node listed by its title, a link to its page while it
 * runs, what it shows, its state, and the way to it in the editor.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NodeView, PluginControl } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { status, VIEW } from '#test/graph-view.ts';
import { viewRows, ViewsPage } from './ViewsPage.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** A made-up view node, from a node of the fixture. */
const viewNode = (id: string, title: string, path: string, bound: Record<string, string>) =>
  ({
    ...(VIEW.nodes[0] as NodeView),
    id,
    plugin: 'view',
    kinds: ['view'],
    view: { title, sections: [] },
    served: { path, bound },
  }) as NodeView;

const NODES = [
  ...VIEW.nodes,
  viewNode('home', 'The cast', 'cast', { cast: 'parser' }),
  viewNode('spend', 'Spend', 'spend', {}),
];

describe('the views listed', () => {
  it('lists each view node by its title, with its state from the running nodes', () => {
    const rows = viewRows(NODES, [
      { ...(status().plugins[0] as PluginControl), id: 'home', state: 'running' },
      { ...(status().plugins[0] as PluginControl), id: 'spend', state: 'disabled', reason: 'off' },
    ]);
    expect(rows.map((r) => [r.title, r.path, r.state, r.shows.map((s) => s.node)])).toEqual([
      ['Spend', 'spend', 'disabled', []],
      ['The cast', 'cast', 'running', ['parser']],
    ]);
    expect(viewRows(NODES, [])[0]?.state).toBe('not running');
  });

  it('links a running view to its page, and every view to its node in the editor', async () => {
    const plugins = [
      ...status().plugins,
      { ...(status().plugins[0] as PluginControl), id: 'home', plugin: 'view', state: 'running' },
      { ...(status().plugins[0] as PluginControl), id: 'spend', plugin: 'view', state: 'disabled' },
    ];
    fakeCore({
      status: { off: false, plugins },
      routes: { 'GET /graph/view': [200, { ...VIEW, nodes: NODES }] },
    });
    render(<ViewsPage loggedOut={vi.fn()} />);
    const list = await screen.findByRole('list');
    const [spend, cast] = within(list).getAllByRole('listitem');
    expect(
      within(cast as HTMLElement)
        .getByRole('link', { name: 'The cast' })
        .getAttribute('href')
    ).toBe('v/cast/');
    expect(within(cast as HTMLElement).getByText(/shows parser/u)).toBeDefined();
    // Disabled: no page to open, its state said.
    expect(within(spend as HTMLElement).queryByRole('link', { name: 'Spend' })).toBeNull();
    expect(within(spend as HTMLElement).getByText('disabled')).toBeDefined();
    expect(
      within(spend as HTMLElement)
        .getByRole('link', { name: 'In the editor' })
        .getAttribute('href')
    ).toBe('#/graph/spend');
  });

  it('says when the graph has no view, and when it cannot be read', async () => {
    fakeCore();
    render(<ViewsPage loggedOut={vi.fn()} />);
    expect(await screen.findByText(/The graph has no view yet/u)).toBeDefined();
    cleanup();
    fakeCore({ routes: { 'GET /graph/view': [500, { error: 'it broke' }] } });
    render(<ViewsPage loggedOut={vi.fn()} />);
    expect(await screen.findByText(/it broke/u)).toBeDefined();
  });
});
