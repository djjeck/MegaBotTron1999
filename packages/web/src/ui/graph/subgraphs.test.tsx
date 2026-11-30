// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Graph, PluginView } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { AVAILABLE, VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { BOX_HEAD, BOX_PAD } from './flow.ts';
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

/** The made-up instance's graph with groups: the parser in Game, the connector's group ignored. */
const grouped = (): Graph => ({
  ...VIEW.graph,
  nodes: VIEW.graph.nodes.map((n) =>
    n.id === 'parser' ? { ...n, group: 'Game' } : n.id === 'chat' ? { ...n, group: 'Ignored' } : n
  ),
});

/**
 * A person (D138): its listen chat-in there only while its switch is on (`when`), its chats the
 * config key `listen` (`configChats`), and its output feeding the subgraph's actor alone.
 */
const PERSON: PluginView = {
  plugin: 'person',
  description: 'a simulated person',
  kinds: ['actor'],
  inputs: { listen: { type: 'chat-in', label: 'chat-in', optional: false, when: 'follows' } },
  outputs: {
    events: { type: 'events', namespace: 'game', label: 'events of game', optional: false },
  },
  interface: { reads: [], actions: [], commands: [] },
  events: [],
  configChats: [{ key: 'listen', input: 'listen' }],
};

/** The grouped graph with a person feeding the subgraph's actor, its switch on (and read) or off. */
const personGraph = (follows: boolean): Graph => ({
  ...grouped(),
  nodes: [
    ...grouped().nodes.map((n) => (n.id === 'actor-a' ? { ...n, group: 'Game' } : n)),
    follows
      ? { id: 'alice', plugin: 'person', config: { follows: true, listen: ['#a'] } }
      : { id: 'alice', plugin: 'person', config: { follows: false } },
  ],
  edges: [
    ...grouped().edges.filter((e) => e.to !== 'actor-a.game-events'),
    { from: 'alice.events', to: 'actor-a.game-events', type: 'events' },
    ...(follows
      ? [{ from: 'chat.chat', to: 'alice.listen', type: 'chat-in' as const, reads: ['#a'] }]
      : []),
  ],
});

const personCore = (graph: Graph): ReturnType<typeof fakeCore> =>
  fakeCore({
    file: graph,
    available: [...AVAILABLE, { ...PERSON, id: 'person', module: 'game' }],
    routes: {
      'GET /graph/view': [
        200,
        { ...VIEW, graph, nodes: [...VIEW.nodes, { ...PERSON, id: 'alice' }] },
      ],
    },
  });

const nodeOf = (label: string): HTMLElement =>
  screen.getByLabelText(label).closest('.react-flow__node') as HTMLElement;

describe('the graph editor’s subgraphs', () => {
  it('draws each group as its deck on the map, a connector in its own, and its box drilled into', async () => {
    fakeCore({ file: grouped() });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const deck = await screen.findByRole('group', { name: /^subgraph Game, collapsed/u }, slow);
    // A connector that names a group is in its subgraph, as any node (D193).
    expect(screen.getByRole('group', { name: /^subgraph Ignored, collapsed/u })).toBeDefined();
    // No box on the map, and no card of a node in a subgraph: its deck stands for it.
    expect(screen.queryByRole('group', { name: 'subgraph Game' })).toBeNull();
    expect(screen.queryByLabelText('node parser')).toBeNull();
    expect(screen.getByLabelText('node actor-a')).toBeDefined();
    // A node hovered: its neighbours lit, the rest dimmed.
    fireEvent.mouseEnter(nodeOf('node actor-a'));
    await waitFor(() => expect(nodeOf('node actor-a').className).not.toContain('dimmed'));
    fireEvent.mouseLeave(nodeOf('node actor-a'));
    // Drilled into: its box, around its card, past its label and padding.
    fireEvent.click(within(deck).getByRole('button', { name: 'Open Game' }));
    const game = await screen.findByRole('group', { name: 'subgraph Game' });
    // React Flow draws each at its absolute place: the card's, less the box's.
    const at = (e: Element | null): number[] =>
      (
        /translate\((-?[\d.]+)px, ?(-?[\d.]+)px\)/u.exec(
          e?.closest<HTMLElement>('.react-flow__node')?.style.transform ?? ''
        ) ?? []
      )
        .slice(1)
        .map(Number);
    const [cx = 0, cy = 0] = at(await screen.findByLabelText('node parser'));
    const [bx = 0, by = 0] = at(game);
    expect(cx - bx).toBeGreaterThanOrEqual(BOX_PAD);
    expect(cy - by).toBeGreaterThanOrEqual(BOX_HEAD);
    // Its label zooms to it, and resting on it, or the focus, leaves it lit.
    const label = within(game).getByRole('button', { name: 'Game' });
    fireEvent.click(label);
    fireEvent.mouseEnter(label);
    fireEvent.focus(label);
    await waitFor(() => expect(nodeOf('node parser').className).not.toContain('dimmed'));
    fireEvent.mouseLeave(label);
    fireEvent.blur(label);
  });

  it('sets a node’s group from its panel: a new one, one of the draft’s, or none', async () => {
    const core = fakeCore({ file: grouped() });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node actor-a', {}, slow));
    const details = await screen.findByLabelText('details of actor-a');
    const group = within(details).getByLabelText('group') as HTMLSelectElement;
    expect(group.value).toBe('');
    expect([...group.options].map((o) => o.textContent)).toEqual([
      'none',
      'Ignored',
      'Game',
      'new group…',
    ]);
    // A new group, named and set (trimmed); Set waits for a name.
    fireEvent.change(group, { target: { value: group.options[3]?.value } });
    const name = within(details).getByLabelText('new group');
    const set = within(details).getByRole('button', { name: 'Set' }) as HTMLButtonElement;
    expect(set.disabled).toBe(true);
    fireEvent.keyDown(name, { key: 'Enter' });
    fireEvent.change(name, { target: { value: '  Players ' } });
    fireEvent.keyDown(name, { key: 'a' });
    fireEvent.keyDown(name, { key: 'Enter' });
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes.find((n) => n.id === 'actor-a')?.group).toBe('Players')
    );
    expect(
      await screen.findByRole('group', { name: /^subgraph Players, collapsed/u }, slow)
    ).toBeDefined();
    expect(screen.getByRole('button', { name: /^Apply \d+ changes?$/u })).toBeDefined();
    // Moved into the draft's other group, then the new group's Set button, then none.
    fireEvent.change(group, { target: { value: 'Game' } });
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes.find((n) => n.id === 'actor-a')?.group).toBe('Game')
    );
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: /^subgraph Players, collapsed/u })).toBeNull()
    );
    fireEvent.change(group, { target: { value: group.options[group.options.length - 1]?.value } });
    fireEvent.change(within(details).getByLabelText('new group'), { target: { value: 'Solo' } });
    fireEvent.click(within(details).getByRole('button', { name: 'Set' }));
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes.find((n) => n.id === 'actor-a')?.group).toBe('Solo')
    );
    fireEvent.change(group, { target: { value: '' } });
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes.find((n) => n.id === 'actor-a')).not.toHaveProperty('group')
    );
    // Back to the saved graph: nothing to apply.
    expect(screen.queryByRole('button', { name: /^Apply \d+ changes?$/u })).toBeNull();
    // A connector's panel says it is drawn in its subgraph; it is found, folded into its deck.
    const find = screen.getByRole('combobox', { name: 'Find a node' });
    fireEvent.change(find, { target: { value: 'chat' } });
    fireEvent.keyDown(find, { key: 'Enter' });
    const chat = await screen.findByLabelText('details of chat');
    expect((within(chat).getByLabelText('group') as HTMLSelectElement).value).toBe('Ignored');
    expect(within(chat).getByText(/The subgraph its in and out cards are drawn in/u)).toBeDefined();
  });

  it('keeps a node whose gated chat-in edge is removed, and its sender whose chat-out edge is', async () => {
    const graph = personGraph(true);
    const core = personCore(graph);
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node alice', {}, slow);
    const remove = async (edge: string): Promise<void> => {
      fireEvent.click(screen.getByRole('button', { name: `edge ${edge}` }));
      const panel = await screen.findByLabelText(`details of edge ${edge}`);
      fireEvent.click(within(panel).getByRole('button', { name: 'Remove edge' }));
      await waitFor(() =>
        expect(core.checked.at(-1)?.edges.map((e) => `${e.from} → ${e.to}`)).not.toContain(edge)
      );
    };
    await remove('chat.chat → alice.listen');
    // The node stays, its config too (the switch on and its chats, for the check to say what
    // they lack).
    expect(core.checked.at(-1)?.nodes.find((n) => n.id === 'alice')).toEqual({
      id: 'alice',
      plugin: 'person',
      config: { follows: true, listen: ['#a'] },
    });
    expect(screen.getByLabelText('node alice')).toBeDefined();
    // A chat-out edge removed takes no node either.
    await remove('actor-a.chat → chat.chat');
    expect(core.checked.at(-1)?.nodes.map((n) => n.id)).toEqual([
      'chat',
      'parser',
      'actor-a',
      'alice',
    ]);
    expect(screen.getByRole('group', { name: /^subgraph Game, collapsed/u })).toBeDefined();
    expect(screen.getByLabelText('node alice')).toBeDefined();
  }, 15000);

  it('draws a graph without groups as before, with no subgraph', async () => {
    fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node actor-a', {}, slow);
    expect(screen.queryByRole('group', { name: /^subgraph/u })).toBeNull();
  });
});
