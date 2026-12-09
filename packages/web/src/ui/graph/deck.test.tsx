// @vitest-environment happy-dom
// Subgraphs collapsed into decks and drilled into (docs/design/graph-editor.md §8, D181): what a deck
// holds and its height, kept per browser; on the map, collapse, expand, drill in and back up.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ReactFlowProvider, useStoreApi } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Graph, NodeView, PluginControl } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { status, STOP, VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { CardActionsContext } from './card-actions.ts';
import type { DeckMember, MemberPort } from './deck.ts';
import {
  DECK_MAX,
  deckHeight,
  deckOf,
  healthLine,
  memberKey,
  memberOf,
  portOfHandle,
  portsOfDeck,
  systemsOf,
} from './deck.ts';
import { DeckNode } from './DeckNode.tsx';
import { GraphPage } from './GraphPage.tsx';
import { cardState } from './readout.ts';
import { deckId, isFrameId, stubId } from './subgraphs.ts';
import type { TrayButton } from './tray.ts';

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

const control = (state: PluginControl['state'], more: Partial<PluginControl> = {}) =>
  ({
    id: 'x',
    plugin: 'x',
    description: '',
    kinds: [],
    state,
    settings: {},
    reads: [],
    actions: [],
    ...more,
  }) as PluginControl;

const WAKE: TrayButton = { label: 'Wake now', icon: 'wake', style: 'live', do: { call: 'wake' } };
const OPEN: TrayButton = { label: 'Open', icon: 'open', style: 'live', do: { href: 'v/p/' } };

const member = (id: string, o: Partial<DeckMember> = {}): DeckMember => ({
  id,
  kind: 'kind-actor',
  icon: 'run',
  state: cardState(control('running'), false),
  reason: undefined,
  login: false,
  problems: [],
  warnings: [],
  tray: { buttons: [], enabled: true, pending: false },
  ...o,
});

describe('a deck', () => {
  it('counts its nodes’ health, and names the worst it holds', () => {
    const d = deckOf(
      'Ops',
      [
        member('a'),
        member('b', { warnings: ['a view with no input'] }),
        member('c', { state: cardState(control('stopped', { stop: STOP }), false) }),
        member('d', { state: cardState(control('disabled'), true) }),
        member('e', { state: cardState(control('running'), true) }),
      ],
      [],
      []
    );
    expect(d.health).toEqual({ running: 1, needs: 1, stopped: 1, off: 1, pending: 1 });
    expect(healthLine(d.health)).toBe('1 running · 1 needs you · 1 stopped · 1 off · 1 pending');
    expect(healthLine({ running: 0, needs: 2, stopped: 0, off: 0, pending: 0 })).toBe('2 need you');
    expect(d.worst).toBe('bad');
    const worst = (ms: DeckMember[]) => deckOf('L', ms, [], []).worst;
    expect(worst([member('a', { login: true })])).toBe('warn');
    expect(worst([member('a', { state: cardState(control('disabled'), true) })])).toBe('grey');
    expect(worst([member('a', { state: cardState(control('running'), true) })])).toBe('draft');
    expect(worst([member('a')])).toBeUndefined();
  });

  it('lists what needs the owner with its card’s own action, Inspect for the check’s problem', () => {
    const clear: TrayButton = {
      label: 'Clear stop',
      icon: 'undo',
      style: 'draft',
      do: { clearStop: true },
    };
    const d = deckOf(
      'Ops',
      [
        member('stopped', {
          state: cardState(control('stopped', { stop: STOP }), false),
          reason: 'killed',
          tray: { buttons: [clear], enabled: true, pending: false },
        }),
        member('failed', { state: cardState(control('failed'), false) }),
        member('refused', {
          problems: ['unbound'],
          tray: { buttons: [WAKE], enabled: true, pending: false },
        }),
        member('login', { login: true }),
        member('waits', { state: cardState(control('inactive'), false) }),
        member('warned', { warnings: ['no player'] }),
        member('fine'),
      ],
      [],
      []
    );
    expect(d.needs.map((r) => `${r.node}: ${r.why} (${r.tone}) ${r.button?.label ?? '-'}`)).toEqual(
      [
        'stopped: killed (bad) Clear stop',
        'failed: failed (bad) -',
        'refused: unbound (bad) Inspect',
        'login: needs login (warn) -',
        'waits: waiting on a node it needs (grey) -',
        'warned: no player (warn) Inspect',
      ]
    );
    const cleared = cardState(control('stopped', { stop: STOP }), false, true);
    expect(deckOf('L', [member('s', { state: cleared })], [], []).needs[0]).toMatchObject({
      why: 'stopped',
      tone: 'draft',
    });
  });

  it('lists what comes next, soonest first, and its nodes’ quick actions but those Up next offers', () => {
    const d = deckOf(
      'Quest',
      [
        member('late', { next: 2000, tray: { buttons: [WAKE], enabled: true, pending: false } }),
        member('soon', { next: 1000 }),
        member('page', { tray: { buttons: [OPEN], enabled: true, pending: false } }),
        member('off', { next: 500, state: cardState(control('disabled'), true) }),
      ],
      [],
      []
    );
    expect(d.next.map((r) => [r.node, r.at])).toEqual([
      ['soon', 1000],
      ['late', 2000],
    ]);
    expect(d.actions.map((r) => `${r.node} ${r.button?.label ?? ''}`)).toEqual(['page Open']);
  });

  it('carries its nodes’ ports, those going to the same place merged, none wired inside alone (D193)', () => {
    const port = (
      node: string,
      p: string,
      side: 'in' | 'out',
      outside: string[],
      inside = false
    ): MemberPort => ({
      card: node,
      node,
      port: p,
      side,
      type: side === 'in' ? 'chat-in' : 'chat-out',
      tone: side === 'in' ? 'chat' : 'actor',
      outside,
      inside,
    });
    const { ports, handles } = portsOfDeck([
      // Two readers of one chat: one port, with how many.
      port('a', 'chat', 'in', ['tg.chat']),
      port('b', 'chat', 'in', ['tg.chat']),
      // Wired inside alone: not on the card; unwired: on it, to be wired.
      port('a', 'events', 'in', [], true),
      port('b', 'extra', 'in', []),
      port('a', 'chat', 'out', ['tg.chat']),
      port('b', 'chat', 'out', ['irc.chat']),
    ]);
    expect(ports.map((p) => [p.side, p.text, p.label, p.count, p.connectable])).toEqual([
      ['in', '×2', 'a.chat, b.chat ← tg.chat', 2, false],
      ['in', 'extra', 'b.extra, unwired', 1, true],
      ['out', 'chat', 'a.chat → tg.chat', 1, true],
      ['out', 'chat', 'b.chat → irc.chat', 1, true],
    ]);
    // Each member port's handle: the merged one's, or its own, which stands for it.
    expect(handles.get(memberKey('a', 'in', 'chat'))).toBe(
      handles.get(memberKey('b', 'in', 'chat'))
    );
    expect(handles.has(memberKey('a', 'in', 'events'))).toBe(false);
    expect(portOfHandle(handles.get(memberKey('b', 'in', 'extra')))).toEqual({
      card: 'b',
      port: 'extra',
    });
    expect(portOfHandle(handles.get(memberKey('a', 'in', 'chat')))).toBeUndefined();
    expect(portOfHandle(null)).toBeUndefined();
  });

  it('names its systems, its connected parts, when it has two or more', () => {
    expect(
      systemsOf(
        ['a', 'b', 'c', 'd'],
        [
          { from: 'a', to: 'b' },
          { from: 'c', to: 'x' },
        ]
      )
    ).toEqual([['a', 'b'], ['c'], ['d']]);
    const d = deckOf(
      'L',
      [member('a'), member('b', { login: true }), member('c')],
      [{ from: 'a', to: 'b' }],
      []
    );
    expect(d.systems).toEqual([
      { name: 'a +1', nodes: ['a', 'b'], needs: true },
      { name: 'c', nodes: ['c'], needs: false },
    ]);
    expect(deckOf('L', [member('a')], [], []).systems).toEqual([]);
  });

  it('is as tall as what it lists, three rows a list, capped', () => {
    const small = deckOf('L', [member('a')], [], []);
    expect(deckHeight(small)).toBe(58 + 42 + 22 + 14);
    const many = deckOf(
      'L',
      Array.from({ length: 20 }, (_, i) => member(`n${i}`, { warnings: ['w'], next: i })),
      [],
      []
    );
    expect(deckHeight(many)).toBe(DECK_MAX);
  });

  it('reads a member from what its card draws', () => {
    const view = {
      ...(VIEW.nodes[2] as NodeView),
      quickActions: [{ action: 'stay', label: 'Stay now' }],
      widget: { show: 'until' as const, read: 'status', path: 'next' },
    };
    const m = memberOf(view, {
      view,
      live: control('running', { widget: { next: 5000 } }),
      connection: { state: 'closed', phase: 'needs login' },
    });
    expect(m).toMatchObject({ id: 'actor-a', kind: 'kind-actor', login: true, next: 5000 });
    expect(m.tray.buttons.map((b) => b.label)).toEqual(['Log in', 'Stay now']);
    expect(memberOf({ ...view, kinds: [] }, { view }).kind).toBe('kind-none');
    // The icon its running node's status names, as its card draws it (D249).
    const resting = control('running', { status: { icon: 'eye-closed' } });
    expect(memberOf(view, { view, live: resting }).icon).toBe('eye-closed');
    expect(memberOf(view, { view, live: { ...resting, state: 'stopped' } }).icon).toBe('run');
  });
});

describe('the ids drawn', () => {
  it('names a deck and a stub, the editor’s own nodes', () => {
    expect(deckId('Ops')).toBe('::deck:Ops');
    expect(stubId('in', 'tg')).toBe('::stub:in:tg');
    expect(
      [deckId('Ops'), stubId('out', 'x'), '::subgraph', 'node', 'tg::out'].map(isFrameId)
    ).toEqual([true, true, true, false, false]);
  });
});

/** The parser and the actor in one subgraph, Game; the chat outside it, both ways. */
const game = (): Graph => ({
  ...VIEW.graph,
  nodes: VIEW.graph.nodes.map((n) =>
    n.id === 'parser' || n.id === 'actor-a' ? { ...n, group: 'Game' } : n
  ),
});

describe('a subgraph on the map', () => {
  it('is its deck on the map, its nodes’ ports on it, and takes an edge on one as on its port (D193)', async () => {
    fakeCore({ file: game(), status: status(true) });
    const { container } = render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const deck = await screen.findByRole(
      'group',
      { name: 'subgraph Game, collapsed: 2 nodes' },
      slow
    );
    expect(screen.queryByRole('group', { name: 'subgraph Game' })).toBeNull();
    // Dragged to a column, as a card (D196).
    expect(deck.closest('.react-flow__node')?.className).toContain('draggable');
    expect(screen.queryByLabelText('node parser')).toBeNull();
    // Its health, and what needs the owner: the actor's stop, with its card's own Clear stop.
    expect(within(deck).getByText('1 running · 1 stopped')).toBeDefined();
    const needs = within(deck).getByRole('region', { name: 'Needs you' });
    expect(within(needs).getByText('actor-a')).toBeDefined();
    expect(within(needs).getByRole('button', { name: /^Clear stop/u })).toBeDefined();
    expect(
      within(deck).getByRole('img', { name: 'something is stopped or refused' })
    ).toBeDefined();
    // The chat's edges reach its ports; the parser's, within it, are not drawn.
    await waitFor(() =>
      expect(container.querySelector('[data-id="chat.chat → actor-a.chat"]')).not.toBeNull()
    );
    expect(container.querySelector('[data-id="parser.events → actor-a.game-events"]')).toBeNull();
    expect(within(deck).getByLabelText('actor-a.chat ← chat.chat')).toBeDefined();
    expect(within(deck).getByLabelText('actor-a.chat → chat.chat')).toBeDefined();
    // No Expand: a subgraph is never open on the map.
    expect(within(deck).queryByRole('button', { name: 'Expand Game' })).toBeNull();
    // A double click on it drills in, but on one of its buttons.
    const where = () => screen.queryByRole('navigation', { name: 'where you are' });
    fireEvent.doubleClick(within(deck).getByRole('button', { name: 'Open Game' }));
    expect(where()).toBeNull();
    // A card's double click drills nowhere.
    fireEvent.doubleClick(screen.getByLabelText('node chat · in'));
    expect(where()).toBeNull();
    fireEvent.doubleClick(within(deck).getByText('1 running · 1 stopped'));
    expect(await screen.findByRole('navigation', { name: 'where you are' })).toBeDefined();
    // Drilled in, a double click in its box stays; one on the map outside it goes up.
    fireEvent.doubleClick(await screen.findByRole('group', { name: 'subgraph Game' }));
    expect(where()).not.toBeNull();
    fireEvent.doubleClick(await screen.findByLabelText('node parser'));
    expect(where()).not.toBeNull();
    fireEvent.doubleClick(container.querySelector('.react-flow__pane') as Element);
    await waitFor(() => expect(where()).toBeNull());
  });

  it('is drawn collapsed as this browser left it, and drilled into: its box, what it uses, stubs, the way back', async () => {
    // Another actor reads the parser's events: it uses the subgraph, the subgraph does not use it.
    const file = game();
    fakeCore({
      file: {
        ...file,
        nodes: [...file.nodes, { id: 'actor-b', plugin: 'actor' }],
        edges: [
          ...file.edges,
          { from: 'parser.events', to: 'actor-b.game-events', type: 'events' },
        ],
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const deck = await screen.findByRole('group', { name: /^subgraph Game, collapsed/u }, slow);
    fireEvent.click(within(deck).getByRole('button', { name: 'Open Game' }));
    // Its nodes in its box, which keeps its buttons (§8).
    const subgraph = await screen.findByRole('group', { name: 'subgraph Game' });
    expect(within(subgraph).getByRole('button', { name: 'Back to map from Game' })).toBeDefined();
    expect(await screen.findByLabelText('node parser')).toBeDefined();
    // The connector it reads and sends through, as full cards; the node that only reads it, a stub.
    expect(screen.getByLabelText('node chat · in')).toBeDefined();
    expect(screen.getByLabelText('node chat · out')).toBeDefined();
    expect(screen.queryByText('from chat · in')).toBeNull();
    expect(screen.queryByLabelText('node actor-b')).toBeNull();
    expect(screen.getByText('to actor-b')).toBeDefined();
    const crumbs = screen.getByRole('navigation', { name: 'where you are' });
    expect(crumbs.textContent).toContain('Game2 nodes');
    // The subgraph's own button goes up too.
    fireEvent.click(within(subgraph).getByRole('button', { name: 'Back to map from Game' }));
    await waitFor(() =>
      expect(screen.queryByRole('navigation', { name: 'where you are' })).toBeNull()
    );
    fireEvent.click(
      within(await screen.findByRole('group', { name: /^subgraph Game, collapsed/u })).getByRole(
        'button',
        { name: 'Open Game' }
      )
    );
    await screen.findByRole('navigation', { name: 'where you are' });
    // Esc goes up; a key typed in a field does not.
    const field = document.createElement('input');
    document.body.append(field);
    fireEvent.keyDown(field, { key: 'Escape' });
    expect(screen.getByRole('navigation', { name: 'where you are' })).toBeDefined();
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByRole('navigation', { name: 'where you are' })).toBeNull()
    );
    field.remove();
    // From the deck again, and back with its button.
    fireEvent.click(
      within(await screen.findByRole('group', { name: /^subgraph Game, collapsed/u })).getByRole(
        'button',
        { name: 'Open Game' }
      )
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Back to map' }));
    expect(await screen.findByRole('group', { name: /^subgraph Game, collapsed/u })).toBeDefined();
  });

  it('drills in from its deck, and cuts a long list at three rows, the rest a drill away', async () => {
    const many: Graph = {
      version: 2,
      nodes: ['a', 'b', 'c', 'd'].map((id) => ({ id, plugin: 'parser', group: 'Big' })),
      edges: [],
    };
    fakeCore({
      file: many,
      status: { off: false, plugins: [] },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const deck = await screen.findByRole('group', { name: /^subgraph Big, collapsed/u }, slow);
    // None runs yet: each is added, a change the next Apply makes, as its health says.
    expect(within(deck).getByText('4 pending')).toBeDefined();
    fireEvent.click(within(deck).getByRole('button', { name: 'Open Big' }));
    expect(await screen.findByRole('navigation', { name: 'where you are' })).toBeDefined();
  });
});

/** Sets the map's zoom, from inside its provider. */
let zoomTo: (z: number) => void = () => undefined;
function Zoom() {
  const store = useStoreApi();
  zoomTo = (z) => store.setState({ transform: [0, 0, z] });
  return null;
}

describe('a deck drawn', () => {
  const draw = (deck: ReturnType<typeof deckOf>, zoom = 1) => {
    const subgraph = vi.fn();
    const props = {
      id: deckId(deck.name),
      data: { deck, colour: '1 2 3', height: deckHeight(deck) },
    } as unknown as Parameters<typeof DeckNode>[0];
    render(
      <ReactFlowProvider>
        <CardActionsContext value={{ run: vi.fn(), subgraph }}>
          <Zoom />
          <DeckNode {...props} />
        </CardActionsContext>
      </ReactFlowProvider>
    );
    act(() => zoomTo(zoom));
    return { subgraph, deck: screen.getByRole('group', { name: /^subgraph / }) };
  };

  it('cuts a list at three rows, the rest a drill away, and counts down what comes next', () => {
    const d = deckOf(
      'Big',
      ['a', 'b', 'c', 'd'].map((id) => member(id, { login: true, next: Date.now() + 65_000 })),
      [],
      [
        {
          id: 'p',
          side: 'in',
          type: 'events',
          tone: 'events',
          count: 1,
          text: 'events',
          label: 'a.events ← game.events',
          connectable: true,
        },
      ]
    );
    const { subgraph, deck } = draw(d);
    const needs = within(deck).getByRole('region', { name: 'Needs you' });
    expect(within(needs).getAllByRole('listitem')).toHaveLength(3);
    fireEvent.click(within(needs).getByRole('button', { name: '+1 more' }));
    expect(subgraph).toHaveBeenCalledWith('Big', 'drill');
    expect(within(deck).getByRole('img', { name: 'something needs you' })).toBeDefined();
    const next = within(deck).getByRole('region', { name: 'Up next' });
    expect(within(next).getAllByText(/^in 1:0[0-9]$/u)).toHaveLength(3);
    expect(
      within(deck).getByLabelText('a.events ← game.events').querySelector('.icon-p-events')
    ).not.toBeNull();
  });

  it('is a tile zoomed out: its icon, its name and size, its health; its icon alone further out', () => {
    const d = deckOf(
      'Ops',
      [member('a'), member('b', { state: cardState(control('disabled'), true) })],
      [],
      []
    );
    const { deck } = draw(d, 0.5);
    expect(deck.className).toBe('deck tile tier-compact');
    expect(deck.querySelector('.footer')?.textContent).toBe('Ops2 nodes');
    expect(deck.querySelector('.health-bar .off')).not.toBeNull();
    cleanup();
    const far = draw(
      deckOf('Ops', [member('a', { state: cardState(control('running'), true) })], [], []),
      0.3
    );
    expect(far.deck.className).toBe('deck tile tier-icon');
    expect(far.deck.querySelector('.footer')).toBeNull();
    expect(within(far.deck).getByRole('img', { name: 'changes pending' })).toBeDefined();
  });
});
