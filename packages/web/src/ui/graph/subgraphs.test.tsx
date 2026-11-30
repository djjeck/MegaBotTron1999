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
  it('draws each group as a subgraph holding its cards, a connector in its own, and dims on hover', async () => {
    fakeCore({ file: grouped() });
    const { container } = render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const game = await screen.findByRole('group', { name: 'subgraph Game' }, slow);
    // No subgraph for the ungrouped nodes: they are flowed on the map (D193).
    expect(screen.queryByRole('group', { name: 'subgraph of the ungrouped nodes' })).toBeNull();
    // A connector that names a group is drawn in its subgraph, as any node.
    expect(screen.getByRole('group', { name: 'subgraph Ignored' })).toBeDefined();
    // The parser's card is placed relative to its subgraph: within it, past its label and padding.
    const [x = -1, y = -1] = (
      /translate\(([\d.]+)px, ?([\d.]+)px\)/u.exec(nodeOf('node parser').style.transform) ?? []
    )
      .slice(1)
      .map(Number);
    expect(x).toBeGreaterThanOrEqual(BOX_PAD);
    expect(y).toBeGreaterThanOrEqual(BOX_HEAD);
    // The subgraph's label zooms to it, and resting on it dims what is outside it.
    const label = within(game).getByRole('button', { name: 'Game' });
    fireEvent.click(label);
    fireEvent.mouseEnter(label);
    await waitFor(() => expect(nodeOf('node chat · in').className).toContain('dimmed'));
    expect(nodeOf('node parser').className).not.toContain('dimmed');
    // A card outside every subgraph that its edges reach stays lit: the actor the parser feeds.
    expect(nodeOf('node actor-a').className).not.toContain('dimmed');
    // The edges the subgraph's cards are at stay lit, their rhombi too.
    await waitFor(() =>
      expect(
        container
          .querySelector('[data-id="parser.events → actor-a.game-events"]')
          ?.classList.contains('dimmed')
      ).toBe(false)
    );
    expect(
      screen.getByRole('button', { name: 'edge chat.chat → actor-a.chat' }).className
    ).toContain('dimmed');
    fireEvent.mouseLeave(label);
    await waitFor(() => expect(nodeOf('node chat · in').className).not.toContain('dimmed'));
    // The keyboard's focus on the label dims as the pointer does.
    fireEvent.focus(label);
    await waitFor(() => expect(nodeOf('node chat · in').className).toContain('dimmed'));
    fireEvent.blur(label);
    await waitFor(() => expect(nodeOf('node chat · in').className).not.toContain('dimmed'));
    // A node hovered: its neighbours lit, the rest dimmed.
    fireEvent.mouseEnter(nodeOf('node chat · out'));
    await waitFor(() => expect(nodeOf('node parser').className).toContain('dimmed'));
    expect(nodeOf('node actor-a').className).not.toContain('dimmed');
    fireEvent.mouseLeave(nodeOf('node chat · out'));
    await waitFor(() => expect(nodeOf('node parser').className).not.toContain('dimmed'));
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
    expect(await screen.findByRole('group', { name: 'subgraph Players' }, slow)).toBeDefined();
    expect(screen.getByRole('button', { name: /^Apply \d+ changes?$/u })).toBeDefined();
    // Moved into the draft's other group, then the new group's Set button, then none.
    fireEvent.change(group, { target: { value: 'Game' } });
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes.find((n) => n.id === 'actor-a')?.group).toBe('Game')
    );
    await waitFor(() =>
      expect(screen.queryByRole('group', { name: 'subgraph Players' })).toBeNull()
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
    // A connector's panel says its group is ignored by the drawing.
    fireEvent.click(screen.getByLabelText('node chat · in'));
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
    expect(screen.getByLabelText('node actor-a')).toBeDefined();
    expect(screen.getByLabelText('node alice')).toBeDefined();
  }, 15000);

  it('draws a graph without groups as before, with no subgraph', async () => {
    fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node actor-a', {}, slow);
    expect(screen.queryByRole('group', { name: /^subgraph/u })).toBeNull();
  });
});
