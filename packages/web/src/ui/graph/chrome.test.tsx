// @vitest-environment happy-dom
// The map's chrome (docs/design/graph-editor.md §9, D181): the toolbar's groups, Find, the legend
// as the filter (what it hides faded in place), the zoom in percent, and no minimap.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Graph } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { status, VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { findMatches } from './Chrome.tsx';
import { filterCount, hiddenBy, NO_FILTER, toggled } from './filter.ts';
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
const nodeOf = (label: string): HTMLElement =>
  screen.getByLabelText(label).closest('.react-flow__node') as HTMLElement;

describe('the filter', () => {
  it('hides the kinds hidden, and shows the states shown alone', () => {
    const f = toggled(toggled(NO_FILTER, 'kinds', 'chat'), 'states', 'stopped');
    expect(filterCount(f)).toBe(2);
    expect(hiddenBy(f, 'chat', 'stopped')).toBe(true);
    expect(hiddenBy(f, 'actor', 'stopped')).toBe(false);
    expect(hiddenBy(f, 'actor', 'running')).toBe(true);
    expect(hiddenBy(NO_FILTER, 'actor', 'running')).toBe(false);
    expect(filterCount(toggled(f, 'kinds', 'chat'))).toBe(1);
  });

  it('finds a node by its id first, then by its plugin or kind', () => {
    const nodes = [
      { id: 'quest-parser', plugin: 'turn-parser', kind: 'parser' },
      { id: 'parser', plugin: 'turn-parser', kind: 'parser' },
      { id: 'tg', plugin: 'telegram-bot', kind: 'chat connector' },
    ];
    expect(findMatches(nodes, 'pars').map((n) => n.id)).toEqual(['parser', 'quest-parser']);
    expect(findMatches(nodes, 'telegram').map((n) => n.id)).toEqual(['tg']);
    expect(findMatches(nodes, 'chat').map((n) => n.id)).toEqual(['tg']);
    expect(findMatches(nodes, ' ')).toEqual([]);
    expect(findMatches(nodes, 'nothing')).toEqual([]);
  });
});

describe('the toolbar', () => {
  it('says the draft has no changes, then counts them on Apply, which Discard drops', async () => {
    vi.stubGlobal(
      'confirm',
      vi.fn(() => true)
    );
    const core = fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node actor-a', {}, slow);
    const draft = screen.getByRole('group', { name: 'the draft' });
    expect(within(draft).getByText('No changes')).toBeDefined();
    fireEvent.click(within(card).getByRole('switch', { name: 'actor-a enabled' }));
    const apply = await within(draft).findByRole('button', { name: 'Apply 1 change' });
    expect(apply.textContent).toBe(' Apply1');
    fireEvent.click(within(draft).getByRole('button', { name: /Discard/u }));
    expect(await within(draft).findByText('No changes')).toBeDefined();
    expect(core.file).toEqual(VIEW.graph);
  });

  it('greys Apply while a refusal blocks it, its pill opening the review', async () => {
    fakeCore({
      refuse: (g) =>
        g.nodes.some((n) => n.disabled === true)
          ? [{ text: 'node actor-a: no', node: 'actor-a' }]
          : [],
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node actor-a', {}, slow);
    fireEvent.click(within(card).getByRole('switch', { name: 'actor-a enabled' }));
    const pill = await screen.findByRole('button', { name: /1 refusal blocks Apply/u });
    expect(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }).className).toBe(
      'apply blocked'
    );
    fireEvent.click(pill);
    expect(await screen.findByRole('dialog', { name: 'review changes' })).toBeDefined();
  });

  it('shows the instance off with Turn on, and draws no minimap', async () => {
    fakeCore({ status: status(false, true) });
    const { container } = render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const instance = await screen.findByRole('group', { name: 'the instance' }, slow);
    expect(within(instance).getByText('Instance off')).toBeDefined();
    expect(within(instance).getByRole('button', { name: 'Turn on' })).toBeDefined();
    expect(container.querySelector('.react-flow__minimap')).toBeNull();
  });

  it('finds a node: / focuses the field, Enter selects the first match', async () => {
    fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node actor-a', {}, slow);
    const find = screen.getByRole('combobox', { name: 'Find a node' });
    fireEvent.keyDown(window, { key: '/' });
    expect(document.activeElement).toBe(find);
    fireEvent.change(find, { target: { value: 'nothing' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    expect(screen.getByText('no node matches')).toBeDefined();
    fireEvent.change(find, { target: { value: 'act' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    expect(await screen.findByLabelText('details of actor-a')).toBeDefined();
    // Typed in a field, / is a character; Escape empties the field.
    fireEvent.keyDown(find, { key: '/' });
    fireEvent.keyDown(find, { key: 'Escape' });
    expect((find as HTMLInputElement).value).toBe('');
    fireEvent.keyDown(find, { key: 'Enter' });
    expect(screen.queryByText('no node matches')).toBeNull();
  });

  it('finds a node folded into a deck, and one outside the subgraph drilled into', async () => {
    const game: Graph = {
      ...VIEW.graph,
      // A node the subgraph does not use: hidden while it is drilled into.
      nodes: [...VIEW.graph.nodes, { id: 'loner', plugin: 'parser' }].map((n) =>
        n.id === 'parser' || n.id === 'actor-a' ? { ...n, group: 'Game' } : n
      ),
    };
    localStorage.setItem('mbt.graph.collapsed', '["Game"]');
    fakeCore({ file: game });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const deck = await screen.findByRole('group', { name: /^subgraph Game, collapsed/u }, slow);
    const find = screen.getByRole('combobox', { name: 'Find a node' });
    fireEvent.change(find, { target: { value: 'parser' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    expect(await screen.findByLabelText('details of parser')).toBeDefined();
    fireEvent.click(within(deck).getByRole('button', { name: 'Open Game' }));
    await screen.findByRole('navigation', { name: 'where you are' });
    const again = screen.getByRole('combobox', { name: 'Find a node' });
    fireEvent.change(again, { target: { value: 'loner' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    await waitFor(() =>
      expect(screen.queryByRole('navigation', { name: 'where you are' })).toBeNull()
    );
  });

  it('zooms in and out, fits the map, and says its zoom in percent', async () => {
    fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const zoom = await screen.findByRole('group', { name: 'zoom' }, slow);
    expect(within(zoom).getByText('100%')).toBeDefined();
    fireEvent.click(within(zoom).getByRole('button', { name: 'Zoom out' }));
    fireEvent.click(within(zoom).getByRole('button', { name: 'Zoom in' }));
    fireEvent.click(within(zoom).getByRole('button', { name: 'Fit the map' }));
    expect(within(zoom).getByText(/^\d+%$/u)).toBeDefined();
  });
});

describe('the legend as the filter', () => {
  it('fades a kind hidden, in place; shows states alone; clears; hides itself with its count', async () => {
    fakeCore({ status: status(true) });
    const { container } = render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    // The legend draws before the cards: both waited for.
    await screen.findByLabelText('node chat · in', {}, slow);
    const legend = screen.getByRole('group', { name: 'legend' });
    const chat = await within(legend).findByRole('button', { name: /^chat connector/u });
    expect(chat.getAttribute('aria-pressed')).toBe('true');
    const before = nodeOf('node chat · in').style.transform;
    fireEvent.click(chat);
    await waitFor(() => expect(nodeOf('node chat · in').className).toContain('filtered'));
    expect(nodeOf('node chat · in').style.transform).toBe(before);
    expect(nodeOf('node actor-a').className).not.toContain('filtered');
    expect(chat.className).toContain('hidden');
    await waitFor(() =>
      expect(
        container
          .querySelector('[data-id="chat.chat → actor-a.chat"]')
          ?.classList.contains('filtered')
      ).toBe(true)
    );
    // Stopped alone: the running parser fades too; the stopped actor stays.
    fireEvent.click(within(legend).getByRole('button', { name: /^Stopped/u }));
    await waitFor(() => expect(nodeOf('node parser').className).toContain('filtered'));
    expect(nodeOf('node actor-a').className).not.toContain('filtered');
    fireEvent.click(within(legend).getByRole('button', { name: 'Clear 2 filters' }));
    await waitFor(() => expect(nodeOf('node parser').className).not.toContain('filtered'));
    // Hidden, it is one button that counts the filters on.
    fireEvent.click(within(legend).getByRole('button', { name: /^parser/u }));
    fireEvent.click(within(legend).getByRole('button', { name: 'Hide the legend' }));
    const button = await screen.findByRole('button', { name: /^Legend/u });
    expect(button.textContent).toContain('1 filter');
    expect(localStorage.getItem('mbt.graph.legend')).toBe('closed');
    fireEvent.click(button);
    expect(await screen.findByRole('group', { name: 'legend' })).toBeDefined();
    expect(localStorage.getItem('mbt.graph.legend')).toBe('open');
  });
});
