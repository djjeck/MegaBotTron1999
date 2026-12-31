// @vitest-environment happy-dom
// The map's toolbar and legend collapsed (D256): on a phone until chosen otherwise, what the
// collapsed toolbar keeps, and the ✕ of each panel beside the map.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeCore } from '#test/fake-core.ts';
import { status, VIEW } from '#test/graph-view.ts';
import { stubPhone } from '#test/phone.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { GraphPage } from './GraphPage.tsx';

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  restore();
});

const slow = { timeout: 5000 };
const show = async (): Promise<HTMLElement> => {
  render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
  await screen.findByLabelText('node actor-a', {}, slow);
  return screen.getByRole('group', { name: 'toolbar' });
};
const names = (bar: HTMLElement): (string | null)[] =>
  within(bar)
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label') ?? b.textContent);

describe('the toolbar and the legend, collapsible', () => {
  it('start open on a desktop, and collapsed on a phone', async () => {
    fakeCore();
    stubPhone(false);
    const wide = await show();
    expect(within(wide).getByRole('button', { name: 'Kill all' })).toBeDefined();
    expect(screen.getByRole('group', { name: 'legend' })).toBeDefined();
    cleanup();
    stubPhone();
    const narrow = await show();
    expect(names(narrow)).toEqual(['Show the toolbar']);
    expect(await within(narrow).findByRole('img', { name: 'Instance on' })).toBeDefined();
    expect(within(narrow).queryByRole('combobox', { name: 'Find a node' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'legend' })).toBeNull();
    expect(screen.getByRole('button', { name: /^Legend/u })).toBeDefined();
    expect(localStorage.length).toBe(0);
  });

  it('are as last chosen in this browser, whatever its width', async () => {
    fakeCore({ status: status(false, true) });
    stubPhone();
    const bar = await show();
    fireEvent.click(within(bar).getByRole('button', { name: 'Show the toolbar' }));
    fireEvent.click(screen.getByRole('button', { name: /^Legend/u }));
    expect(await within(bar).findByRole('button', { name: 'Turn on' })).toBeDefined();
    cleanup();
    const again = await show();
    expect(await within(again).findByRole('button', { name: 'Turn on' })).toBeDefined();
    expect(screen.getByRole('group', { name: 'legend' })).toBeDefined();
    fireEvent.click(within(again).getByRole('button', { name: 'Hide the toolbar' }));
    expect(localStorage.getItem('mbt.graph.toolbar')).toBe('closed');
    cleanup();
    stubPhone(false);
    const wide = await show();
    expect(await within(wide).findByRole('img', { name: 'Instance off' })).toBeDefined();
    expect(names(wide)).toEqual(['Show the toolbar']);
  });

  it('keeps what needs the owner on the collapsed toolbar, and leaves the rest', async () => {
    fakeCore({
      file: {
        ...VIEW.graph,
        nodes: VIEW.graph.nodes.map((n) => (n.id === 'parser' ? { ...n, group: 'Game' } : n)),
      },
      refuse: (g) =>
        g.nodes.some((n) => n.disabled === true)
          ? [{ text: 'node actor-a: no', node: 'actor-a' }]
          : [],
      warn: () => [{ text: 'graph: something to know' }],
    });
    stubPhone();
    const bar = await show();
    fireEvent.click(screen.getByRole('switch', { name: 'actor-a enabled' }));
    const refusal = await within(bar).findByRole('button', { name: '1 refusal blocks Apply' });
    expect(refusal.textContent?.trim()).toBe('1');
    fireEvent.click(await screen.findByRole('button', { name: 'Open Game' }));
    // Drilled in, the map is drawn afresh, its toolbar still collapsed.
    fireEvent.click(await screen.findByRole('button', { name: 'Back to map' }));
    // A running node selected: its kill is on the open toolbar alone.
    fireEvent.click(await screen.findByLabelText('node chat · in', {}, slow));
    await screen.findByLabelText('details of chat');
    const now = screen.getByRole('group', { name: 'toolbar' });
    expect(names(now)).toEqual([
      'Show the toolbar',
      expect.stringMatching(/^Apply \d+ changes?$/u),
      '1 refusal blocks Apply',
      '1 warning',
    ]);
    fireEvent.click(within(now).getByRole('button', { name: 'Show the toolbar' }));
    for (const name of ['Kill all', 'Discard', 'Kill selected (1)'])
      expect(within(now).getByRole('button', { name })).toBeDefined();
    fireEvent.click(within(now).getByRole('button', { name: 'Hide the toolbar' }));
    fireEvent.click(within(now).getByRole('button', { name: '1 warning' }));
    const review = await screen.findByRole('dialog', { name: 'review changes' });
    fireEvent.click(within(review).getByRole('button', { name: 'Close, keeping the changes' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(within(now).getByRole('button', { name: /^Apply \d/u })).toBeDefined();
  }, 15_000);

  it('opens the toolbar on /, Find focused', async () => {
    fakeCore();
    stubPhone();
    const bar = await show();
    fireEvent.keyDown(window, { key: '/' });
    const find = await within(bar).findByRole('combobox', { name: 'Find a node' });
    expect(document.activeElement).toBe(find);
    // Opened by its button, nothing takes the focus.
    fireEvent.click(within(bar).getByRole('button', { name: 'Hide the toolbar' }));
    fireEvent.click(within(bar).getByRole('button', { name: 'Show the toolbar' }));
    expect(document.activeElement).not.toBe(
      within(bar).getByRole('combobox', { name: 'Find a node' })
    );
  });
});

describe('the ✕ of a panel beside the map', () => {
  const close = (panel: HTMLElement): void => {
    fireEvent.click(within(panel).getByRole('button', { name: 'close' }));
  };

  it('closes a node’s and an edge’s, deselecting it on the map, the draft kept', async () => {
    const core = fakeCore();
    const bar = await show();
    const card = screen.getByLabelText('node actor-a');
    const drawn = card.closest('.react-flow__node') as HTMLElement;
    fireEvent.click(within(card).getByRole('switch', { name: 'actor-a enabled' }));
    fireEvent.click(card);
    const node = await screen.findByLabelText('details of actor-a');
    await waitFor(() => expect(drawn.className).toContain('selected'));
    close(node);
    expect(screen.queryByLabelText('details of actor-a')).toBeNull();
    await waitFor(() => expect(drawn.className).not.toContain('selected'));
    expect(within(bar).getByRole('button', { name: /^Apply \d/u })).toBeDefined();
    expect(core.file).toEqual(VIEW.graph);
    // Clicked again, it opens again.
    fireEvent.click(card);
    close(await screen.findByLabelText('details of actor-a'));

    const wire = 'chat.chat → actor-a.chat';
    fireEvent.click(screen.getByRole('button', { name: `edge ${wire}` }));
    close(await screen.findByLabelText(`details of edge ${wire}`));
    expect(screen.queryByLabelText(`details of edge ${wire}`)).toBeNull();
    await waitFor(() => expect(document.querySelector('.react-flow__edge.selected')).toBeNull());
    expect(within(bar).getByRole('button', { name: /^Apply \d/u })).toBeDefined();
  });

  it('closes a node’s found inside a subgraph’s deck', async () => {
    fakeCore({
      file: {
        ...VIEW.graph,
        nodes: VIEW.graph.nodes.map((n) => (n.id === 'parser' ? { ...n, group: 'Game' } : n)),
      },
    });
    const bar = await show();
    const find = within(bar).getByRole('combobox', { name: 'Find a node' });
    fireEvent.change(find, { target: { value: 'parser' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    close(await screen.findByLabelText('details of parser'));
    expect(screen.queryByLabelText('details of parser')).toBeNull();
  });

  it('closes the form of a node to add, and the panel of one just added', async () => {
    fakeCore();
    await show();
    const pick = async (): Promise<HTMLElement> => {
      fireEvent.click(screen.getByRole('button', { name: 'Add a node' }));
      fireEvent.click(
        within(await screen.findByLabelText('plugins')).getByRole('button', { name: /^actor/u })
      );
      return screen.findByLabelText('add actor');
    };
    close(await pick());
    expect(screen.queryByLabelText('add actor')).toBeNull();
    expect(screen.queryByLabelText('plugins')).toBeNull();
    fireEvent.click(within(await pick()).getByRole('button', { name: 'Add actor' }));
    close(await screen.findByLabelText('details of actor'));
    // Drawn since, it is not selected.
    await screen.findByLabelText('node actor', {}, slow);
    expect(screen.queryByLabelText('details of actor')).toBeNull();
  });

  it.each([
    ['Text', 'the draft as text'],
    ['Costs', 'what each node costs'],
    ['Files', 'every node’s files'],
  ])('closes the %s sheet', async (tab, name) => {
    fakeCore();
    await show();
    fireEvent.click(screen.getByRole('button', { name: tab }));
    close(await screen.findByRole('complementary', { name }));
    expect(screen.getByRole('button', { name: tab }).getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('complementary', { name })).toBeNull();
  });
});
