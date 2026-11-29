// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ConnectionLineComponentProps } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeCore } from '#test/fake-core.ts';
import { status, STOP, VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { DraggedEdge } from './DraggedEdge.tsx';
import { GraphPage } from './GraphPage.tsx';
import { layout } from './layout.ts';
import { SchemaForm } from './SchemaForm.tsx';

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  restore();
});

const loggedOut = vi.fn();
/** Each wait with room: the whole suite runs at once, and React Flow draws a render late. */
const slow = { timeout: 5000 };

describe('GraphPage', () => {
  it('draws each node with its ports and live state, and each binding as an edge', async () => {
    fakeCore();
    const { container } = render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const actor = await screen.findByLabelText('node actor-a', {}, slow);
    // Its plugin named, and its kind drawn in its colour, said in words (D179, D181).
    expect(actor.querySelector('.plugin')?.textContent).toBe('actor');
    expect(actor.className).toContain('kind-actor');
    expect(
      within(actor)
        .getAllByText('actor')
        .map((e) => e.className)
    ).toContain('visually-hidden');
    // Running: no pill, said to a screen reader alone (D180).
    await waitFor(() => expect(within(actor).getByText('running')).toBeDefined(), slow);
    expect(actor.className).toContain('state-running');
    expect(actor.querySelector('.pill')).toBeNull();
    const parser = screen.getByLabelText('node parser');
    expect(within(parser).getByText('drift 1/2')).toBeDefined();
    // Each port a disc (D181), inputs left and outputs right, named in a tooltip: events orange,
    // an optional input wired drawn as any other, its tooltip saying it is optional.
    const events = within(actor).getByTestId('port in game-events');
    expect(events.className).toContain('tone-events');
    expect(events.className).not.toContain('optional');
    expect(events.className).toContain('react-flow__handle-left');
    expect(events.getAttribute('aria-label')).toBe('game-events: reads events');
    expect(within(events).getByRole('tooltip').textContent).toBe(
      'game-events · reads eventsevents of game, optionalwhat happens'
    );
    // The connector is two cards (D60): its in card, whose chat-in output feeds the readers, and
    // its out card, whose chat-out input takes the senders' edges.
    const out = within(screen.getByLabelText('node chat · in')).getByTestId('port out chat');
    // An output in its node's colour: a chat connector's.
    expect(out.className).toContain('tone-chat');
    expect(out.className).toContain('react-flow__handle-right');
    expect(out.style.getPropertyValue('--port')).toBe('var(--kind-chat-port)');
    const outCard = screen.getByLabelText('node chat · out');
    expect(within(outCard).getByText('chat · out')).toBeDefined();
    expect(within(outCard).queryByTestId('port out chat')).toBeNull();
    const into = within(outCard).getByTestId('port in chat');
    expect(into.className).toContain('react-flow__handle-left');
    // Its chat-out input takes any sender: grey.
    expect(into.className).toContain('tone-grey');
    expect(
      within(screen.getByLabelText('node chat · in')).queryByTestId('port in chat')
    ).toBeNull();
    // The actor reads on its left and sends on its right.
    expect(within(actor).getByTestId('port in chat').className).toContain('handle-left');
    expect(within(actor).getByTestId('port out chat').className).toContain('handle-right');
    // A rhombus at each edge's midpoint, in its port type's colour, named after the edge.
    const rhombi = await screen.findAllByRole('button', { name: /^edge / });
    expect(rhombi.map((r) => r.getAttribute('aria-label'))).toEqual([
      'edge chat.chat → actor-a.chat',
      'edge actor-a.chat → chat.chat',
      'edge parser.events → actor-a.game-events',
      'edge parser.interface → actor-a.parser',
    ]);
    // Each wire in its source's colour, its output's (D181): the chat connector's, the actor's,
    // the events' orange, the parser's.
    expect(rhombi.map((r) => r.style.getPropertyValue('--edge-colour'))).toEqual([
      'var(--kind-chat-port)',
      'var(--kind-actor-port)',
      'var(--events)',
      'var(--kind-parser-port)',
    ]);
    // An interface input in the kind of the plugin it names, which the editor knows from the
    // plugins offered.
    expect(within(actor).getByTestId('port in parser').className).toContain('tone-parser');
    expect(rhombi[0]?.getAttribute('title')).toBe(
      'chat.chat → actor-a.chat (chat-in): open its settings'
    );
    // The edges: one per binding.
    await waitFor(() => expect(container.querySelectorAll('.react-flow__edge')).toHaveLength(4));
    // Left to right: the in card, the actor, the out card, past every other.
    const x = (label: string): number =>
      Number(
        /translate\(([\d.-]+)px/u.exec(
          (screen.getByLabelText(label).closest('.react-flow__node') as HTMLElement).style.transform
        )?.[1]
      );
    expect(x('node chat · in')).toBeLessThan(x('node actor-a'));
    expect(x('node actor-a')).toBeLessThan(x('node chat · out'));
    // No wire is dashed for its input being optional: a dash means a dry run alone.
    const wire = container.querySelector(
      '[data-id="parser.events → actor-a.game-events"] path'
    ) as SVGElement | null;
    expect(wire?.style.strokeDasharray).toBe('');
    expect(container.querySelector('.react-flow__edge.optional')).toBeNull();
    // The legend shows the rules of the ports and wires (D181), in samples.
    const legend = screen.getByRole('group', { name: 'legend' });
    expect([...legend.querySelectorAll('.legend-item')].map((i) => i.textContent?.trim())).toEqual([
      'output: its node’s colour',
      'input: the kind it needs',
      'takes any',
      'events',
      'optional, unwired',
      'dry run',
    ]);
    expect(legend.querySelectorAll('.port-sample.optional')).toHaveLength(1);
  });

  it('draws an optional input hollow while no edge binds it', async () => {
    fakeCore({
      file: {
        ...VIEW.graph,
        edges: VIEW.graph.edges.filter((e) => e.to !== 'actor-a.game-events'),
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const actor = await screen.findByLabelText('node actor-a', {}, slow);
    const events = within(actor).getByTestId('port in game-events');
    expect(events.className).toContain('optional');
    // A required input unbound is drawn whole: the check refuses it instead.
    expect(within(actor).getByTestId('port in chat').className).not.toContain('optional');
  });

  it('draws a stopped node red, an inactive one and a disabled one greyed, and a dry-run edge hollow', async () => {
    const dry = {
      ...VIEW.graph,
      edges: VIEW.graph.edges.map((e) => (e.type === 'chat-out' ? { ...e, dryRun: true } : e)),
    };
    const stopped = { reason: 'drift on parser', time: STOP.time, source: 'drift' as const };
    fakeCore({
      file: dry,
      status: {
        off: false,
        plugins: status().plugins.map((p) =>
          p.id === 'parser'
            ? { ...p, state: 'stopped', reason: stopped.reason, stop: stopped }
            : p.id === 'actor-a'
              ? { ...p, state: 'inactive', reason: 'needs parser (stopped)' }
              : p
        ),
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const parser = await screen.findByLabelText('node parser', {}, slow);
    await waitFor(() => expect(parser.className).toContain('state-stopped'), slow);
    expect(parser.className).toContain('look-halted');
    expect(within(parser).getByText('Stopped').className).toBe('pill tone-bad');
    expect(within(parser).getByText('Drift stop')).toBeDefined();
    expect(within(parser).getByText('drift on parser')).toBeDefined();
    const actor = screen.getByLabelText('node actor-a');
    expect(actor.className).toContain('state-inactive');
    expect(actor.className).toContain('look-grey');
    expect(actor.getAttribute('aria-disabled')).toBe('true');
    // The node it waits on, and why.
    expect(within(actor).getByText('Waiting on').nextElementSibling?.textContent).toBe('parser');
    expect(within(actor).getByText('parser is stopped')).toBeDefined();
    const edge = screen.getByRole('button', { name: 'edge actor-a.chat → chat.chat' });
    expect(edge.className).toContain('dry-run');
    expect(screen.getByTestId('dry run actor-a.chat → chat.chat')).toBeDefined();
    expect(screen.getByText('dry run')).toBeDefined();
    cleanup();
    // Disabled in the saved graph, as the core says it is.
    fakeCore({
      file: {
        ...VIEW.graph,
        nodes: VIEW.graph.nodes.map((n) => (n.id === 'actor-a' ? { ...n, disabled: true } : n)),
      },
      status: {
        off: false,
        plugins: status().plugins.map((p) =>
          p.id === 'actor-a' ? { ...p, state: 'disabled' } : p
        ),
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const off = await screen.findByLabelText('node actor-a', {}, slow);
    await waitFor(() => expect(off.className).toContain('state-disabled'), slow);
    expect(within(off).getByText('Disabled')).toBeDefined();
    expect(off.querySelector('.tab')).toBeNull();
    // Enabled in the draft: so drawn, until the Apply.
    fireEvent.click(off);
    const details = await screen.findByLabelText('details of actor-a');
    fireEvent.click(within(details).getByRole('switch', { name: 'enabled' }));
    await waitFor(() => expect(off.className).toContain('state-enabling'));
    expect(within(off).getByText('Enables on Apply')).toBeDefined();
  });

  it('shows an events edge’s payloads: on its rhombus, in its panel and its node’s (#3)', async () => {
    fakeCore();
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const rhombus = await screen.findByRole(
      'button',
      { name: 'edge parser.events → actor-a.game-events' },
      slow
    );
    expect(rhombus.getAttribute('title')).toContain(
      'game.message { text: string, outcome: { kind: "gain" | "loss", item?: string } }\ngame.win (payload not described)'
    );
    fireEvent.click(rhombus);
    const edge = await screen.findByLabelText(
      'details of edge parser.events → actor-a.game-events'
    );
    const carried = within(edge).getByRole('list', { name: 'payload of game.message' });
    expect(
      within(carried)
        .getAllByRole('listitem')
        .map((l) => l.textContent)
    ).toEqual(['text: string', 'outcome.kind: "gain" | "loss"', 'outcome.item?: string']);
    expect(within(edge).getByText('(payload not described)')).toBeDefined();
    // The node it enters: what its input hears.
    fireEvent.click(screen.getByLabelText('node actor-a'));
    const actor = await screen.findByLabelText('details of actor-a');
    expect(within(actor).getByText('What it hears')).toBeDefined();
    expect(within(actor).getByRole('list', { name: 'payload of game.message' })).toBeDefined();
  });

  it('lists what a node’s outputs carry: its event types, and its members folded', async () => {
    fakeCore();
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node parser', {}, slow));
    const details = await screen.findByLabelText('details of parser');
    // The port's type is the graph's to show: the panel says what is published.
    expect(within(details).queryByText('events of game')).toBeNull();
    expect(within(details).queryByText('interface of parser')).toBeNull();
    const types = within(details).getByRole('list', { name: 'event types' });
    expect(types.textContent).toBe('game.message — a line of the gamegame.win');
    const members = within(details).getByText('state.board, actions.reset');
    const folded = members.closest('details');
    expect(folded?.open).toBe(false);
    fireEvent.click(members);
    expect(folded?.open).toBe(true);
    expect(within(details).getByText('state.board() → string[]')).toBeDefined();
    expect(within(details).getByText('actions.reset({ to?: string })')).toBeDefined();
    expect(within(details).getByText('— starts over')).toBeDefined();
    // The connector's chat-in output is still said in words.
    fireEvent.click(screen.getByLabelText('node chat · in'));
    const chat = await screen.findByLabelText('details of chat');
    expect(within(chat).getByText('chat-in of chat')).toBeDefined();
  });

  it('shows a node’s details: its instance, forms, and interface', async () => {
    fakeCore({
      instances: [
        { id: 'chat', plugin: 'chat', created: 1, referenced: Date.UTC(2026, 10, 1), used: true },
      ],
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node actor-a', {}, slow));
    const details = await screen.findByLabelText('details of actor-a');
    expect(within(details).getByText('plays the game')).toBeDefined();
    expect(
      (within(details).getByRole('switch', { name: 'enabled' }) as HTMLInputElement).checked
    ).toBe(true);
    expect(within(details).getByText('Enabled')).toBeDefined();
    expect(within(details).getByText('no config')).toBeDefined();
    expect(within(details).getByText('(fresh: made at its first start)')).toBeDefined();
    expect((within(details).getByLabelText('loud') as HTMLInputElement).checked).toBe(false);
    expect(within(details).getByText('interface of parser')).toBeDefined();
    expect(within(details).getByText('poke <who>')).toBeDefined();
    expect(within(details).getByText('(owner’s)')).toBeDefined();
    expect(within(details).getByRole('group', { name: 'bump input' })).toBeDefined();
    expect(within(details).queryByRole('group', { name: 'stay input' })).toBeNull();

    // Either card of the connector opens its one node.
    fireEvent.click(screen.getByLabelText('node chat · out'));
    const chat = await screen.findByLabelText('details of chat');
    await waitFor(() =>
      expect(screen.getByLabelText('node chat · in').className).toContain('selected')
    );
    expect(within(chat).getByText('(kept; last referenced 2026-11-01 00:00)')).toBeDefined();
    // Its account, read-only under Advanced: its node's id, its network left out (D119).
    expect(within(chat).getByLabelText('account').textContent).toBe('chat');
    expect(within(chat).getByText('(its node’s id)')).toBeDefined();
    expect(within(chat).queryByRole('textbox', { name: 'account' })).toBeNull();
    expect(within(chat).getByText('no settings')).toBeDefined();
    expect(within(chat).getByRole('region', { name: 'its secrets' }).textContent).toContain(
      'chat_password'
    );
    expect((within(chat).getByLabelText('host') as HTMLInputElement).value).toBe('example.test');
    // Removing it, from either card, removes both: the confirmation names them.
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    fireEvent.click(within(chat).getByRole('button', { name: 'Remove chat' }));
    expect(confirm).toHaveBeenCalledWith(
      'Remove chat? Both its cards go, chat · in and chat · out: they are one node. Its instance chat is kept, with its state, and deleted after 7 days if no node uses it.'
    );
    expect(screen.getByLabelText('node chat · out')).toBeDefined();

    fireEvent.click(screen.getByLabelText('node parser'));
    const parser = await screen.findByLabelText('details of parser');
    expect(within(parser).getByText('10 read, 2 unread (1 recent)')).toBeDefined();
  });

  it('says in its details that the send-queue watchdog stopped a node (D93)', async () => {
    const reason = 'stalled: 10 sends of /inventory to #lobby went unanswered';
    const stop = { reason, time: STOP.time, source: 'stalled' as const };
    fakeCore({
      status: {
        off: false,
        plugins: status().plugins.map((p) =>
          p.id === 'actor-a' ? { ...p, state: 'stopped', reason, stop } : p
        ),
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const actor = await screen.findByLabelText('node actor-a', {}, slow);
    await waitFor(() => expect(actor.className).toContain('state-stopped'), slow);
    fireEvent.click(actor);
    const details = await screen.findByLabelText('details of actor-a');
    expect(
      within(details).getByText(/by the send-queue watchdog at 2026-11-12 10:00 UTC: stalled: 10/u)
    ).toBeDefined();
  });

  it('kills the nodes selected, once confirmed, draws a stopped one red, and clears its stop at Apply', async () => {
    let stopped = false;
    const core = fakeCore({
      routes: {
        'GET /status': () => [200, status(stopped)],
        'GET /drift': [200, []],
        'POST /plugins/actor-a/kill': () => {
          stopped = true;
          return [200, { result: 'actor-a killed: actor-a: stopped' }];
        },
        'POST /plugins/parser/kill': [409, { error: 'parser is not running' }],
        'POST /plugins/actor-a/clear-stop': [200, { cleared: 'actor-a' }],
      },
    });
    const { api } = core;
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node actor-a', {}, slow));
    await waitFor(() =>
      expect(within(screen.getByLabelText('node actor-a')).getByText('running')).toBeDefined()
    );
    // Cmd held: a second node joins the selection.
    fireEvent.keyDown(document, { key: 'Meta' });
    fireEvent.click(screen.getByLabelText('node parser'), { metaKey: true });
    fireEvent.keyUp(document, { key: 'Meta' });
    const kill = await screen.findByRole('button', { name: 'Kill selected (2)' });
    expect(screen.queryByLabelText(/^details of/u)).toBeNull();
    fireEvent.click(kill);
    expect(confirm).toHaveBeenCalledWith(
      "Kill parser, actor-a: run each one's safety stop, then stop it until its stop is cleared here?"
    );
    expect(api.calls.filter((c) => c.includes('/kill'))).toEqual([]);
    confirm.mockReturnValue(true);
    fireEvent.click(kill);
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toBe(
        'parser: parser is not running; actor-a killed: actor-a: stopped'
      )
    );
    // Drawn stopped: red tones, a warning icon, and why.
    const actor = screen.getByLabelText('node actor-a');
    await waitFor(() => expect(actor.className).toContain('state-stopped'));
    expect(within(actor).getByText('Stopped')).toBeDefined();
    expect(within(actor).getByText('Stopped by the owner')).toBeDefined();
    expect(within(actor).getByText('killed by the owner')).toBeDefined();
    expect(screen.getByRole('button', { name: 'Kill selected (1)' })).toBeDefined();
    // Its stop cleared in its details: a change of the draft, reviewed, then applied.
    fireEvent.keyDown(document, { key: 'Meta' });
    fireEvent.click(screen.getByLabelText('node parser'), { metaKey: true });
    fireEvent.keyUp(document, { key: 'Meta' });
    const details = await screen.findByLabelText('details of actor-a');
    expect(within(details).getByText(/by the owner at 2026-11-12 10:00 UTC/u)).toBeDefined();
    expect(within(details).queryByRole('button', { name: 'Kill actor-a' })).toBeNull();
    fireEvent.click(within(details).getByRole('button', { name: 'Clear stop' }));
    expect(within(details).getByText(/cleared at the next Apply/u)).toBeDefined();
    await waitFor(() => expect(actor.className).toContain('state-cleared'));
    fireEvent.click(within(details).getByRole('button', { name: 'Keep it stopped' }));
    fireEvent.click(within(details).getByRole('button', { name: 'Clear stop' }));
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }));
    const review = await screen.findByRole('dialog', { name: 'review changes' });
    expect(within(review).getByText('actor-a')).toBeDefined();
    expect(within(review).getByText('Stops cleared (started again)')).toBeDefined();
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await waitFor(() => expect(core.restarted).toBe(true));
    const put = api.calls.findIndex((c) => c.startsWith('PUT /graph/file'));
    const clear = api.calls.indexOf('POST /plugins/actor-a/clear-stop {}');
    expect(put).toBeGreaterThanOrEqual(0);
    expect(clear).toBeGreaterThan(put);
    expect(api.calls.indexOf('POST /restart {}')).toBeGreaterThan(clear);
  });

  it('kills one node from its details, and keeps a stopped node’s config editable', async () => {
    let stopped = false;
    const { checked } = fakeCore({
      routes: {
        'GET /status': () => [
          200,
          {
            off: true,
            plugins: status().plugins.map((p) =>
              p.id === 'chat' && stopped
                ? { ...p, state: 'stopped', reason: STOP.reason, stop: STOP }
                : p
            ),
          },
        ],
        'POST /plugins/chat/kill': () => {
          stopped = true;
          return [200, { result: 'chat killed' }];
        },
      },
    });
    vi.stubGlobal('confirm', () => true);
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    expect(await screen.findByText('Instance off', {}, slow)).toBeDefined();
    fireEvent.click(await screen.findByLabelText('node chat · in', {}, slow));
    const details = await screen.findByLabelText('details of chat');
    await waitFor(() => expect(within(details).getByRole('button', { name: 'Kill chat' })));
    fireEvent.click(within(details).getByRole('button', { name: 'Kill chat' }));
    expect(await within(details).findByRole('button', { name: 'Clear stop' }, slow)).toBeDefined();
    const host = within(details).getByLabelText('host') as HTMLInputElement;
    fireEvent.change(host, { target: { value: 'other.test' } });
    // Its defaults, shown filled in, are written with the first change.
    await waitFor(() =>
      expect(checked.at(-1)?.nodes[0]?.config).toEqual({
        host: 'other.test',
        port: 6667,
        tls: true,
        channels: ['#a'],
      })
    );
  });

  it('says when the saved graph cannot be read, or does not read', async () => {
    fakeCore({ routes: { 'GET /graph/file': [500, { error: 'the disk is gone' }] } });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    expect(await screen.findByText('the disk is gone', {}, slow)).toBeDefined();
    cleanup();
    fakeCore({
      routes: {
        'GET /graph/file': [
          200,
          { exists: true, error: 'graph.json is not JSON: x', differs: true },
        ],
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    expect(
      await screen.findByText(
        'graph.json is not JSON: x. Applying a graph here replaces it.',
        {},
        slow
      )
    ).toBeDefined();
  });

  it('says why the status cannot be read', async () => {
    fakeCore({ routes: { 'GET /status': [500, { error: 'broken' }], 'GET /drift': [200, []] } });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    // The alert can come before React Flow has measured and drawn the nodes, and both take longer
    // than the default second when the whole suite runs: each is awaited, with room.
    expect(await screen.findByRole('alert', {}, slow)).toHaveProperty('textContent', 'broken');
    const actor = await screen.findByLabelText('node actor-a', {}, slow);
    expect(within(actor).getByText('not running')).toBeDefined();
  });

  it('shows first that the saved graph was refused at start', async () => {
    fakeCore({
      status: {
        ...status(),
        graph: { refused: [{ text: 'plugin gone: not offered', node: 'gone' }] },
      },
    });
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    const alert = await screen.findByRole('alert', {}, slow);
    await waitFor(() => expect(alert.textContent).toContain('refused at the last start'));
    expect(within(alert).getByText('plugin gone: not offered')).toBeDefined();
  });
});

describe('SchemaForm', () => {
  it('makes a field of each property, its value or its default, read-only', () => {
    const chat = VIEW.nodes[0];
    render(<SchemaForm legend="config" schema={chat?.configSchema ?? {}} value={chat?.config} />);
    const host = screen.getByLabelText('host') as HTMLInputElement;
    expect([host.value, host.readOnly, host.type]).toEqual(['example.test', true, 'text']);
    expect(screen.getByText('the server')).toBeDefined();
    expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('6667');
    expect((screen.getByLabelText('tls') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('flavour') as HTMLSelectElement).value).toBe('');
    // A list as rows, read-only: no quotes, no buttons.
    const channel = screen.getByLabelText('channels 1') as HTMLInputElement;
    expect([channel.value, channel.readOnly]).toEqual(['#a', true]);
    expect(screen.queryByLabelText('add to channels')).toBeNull();
    expect((screen.getByLabelText('note') as HTMLInputElement).type).toBe('text');
    expect((screen.getByLabelText('burst') as HTMLInputElement).value).toBe('3');
    expect(screen.getByRole('group', { name: 'limits' })).toBeDefined();
    expect(screen.getByText('how fast it sends')).toBeDefined();
    // A default is shown as a value, unmarked.
    expect(screen.queryByText('default')).toBeNull();
    expect(screen.getAllByText('(optional)')).toHaveLength(8);
  });

  it('edits each field: a value set, emptied (its default back), a secret named, JSON typed', () => {
    const chat = VIEW.nodes[0];
    let value: Record<string, unknown> = { host: 'example.test', token: 'old_secret' };
    const changed = vi.fn((v: Record<string, unknown>) => {
      value = v;
    });
    const form = () => (
      <SchemaForm
        legend="config"
        schema={chat?.configSchema ?? {}}
        value={value}
        onChange={changed}
        secretKeys={['token']}
        secretNames={['token_a']}
        errors={{ host: ['expected a host'] }}
      />
    );
    const { rerender } = render(form());
    expect(screen.getByText('expected a host')).toBeDefined();
    fireEvent.change(screen.getByLabelText('port'), { target: { value: '7000' } });
    expect(value).toMatchObject({ port: 7000 });
    rerender(form());
    // Emptied: empty while typed, and taken away once left, its default back.
    fireEvent.change(screen.getByLabelText('port'), { target: { value: '' } });
    expect(value).toMatchObject({ port: 7000 });
    rerender(form());
    expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('');
    fireEvent.blur(screen.getByLabelText('port'));
    expect(value).not.toHaveProperty('port');
    rerender(form());
    expect((screen.getByLabelText('port') as HTMLInputElement).value).toBe('6667');
    fireEvent.blur(screen.getByLabelText('port'));
    rerender(form());
    fireEvent.click(screen.getByLabelText('tls'));
    expect(value).toMatchObject({ tls: false });
    rerender(form());
    fireEvent.change(screen.getByLabelText('flavour'), { target: { value: 'fancy' } });
    expect(value).toMatchObject({ flavour: 'fancy' });
    rerender(form());
    fireEvent.change(screen.getByLabelText('flavour'), { target: { value: '' } });
    expect(value).not.toHaveProperty('flavour');
    rerender(form());
    // A secret: a choice of the names provided, the one it names now kept among them.
    const token = screen.getByLabelText('token') as HTMLSelectElement;
    expect([...token.options].map((o) => o.value)).toEqual(['', 'token_a', 'old_secret']);
    fireEvent.change(token, { target: { value: 'token_a' } });
    expect(value).toMatchObject({ token: 'token_a' });
    rerender(form());
    fireEvent.change(screen.getByLabelText('token'), { target: { value: '' } });
    expect(value).not.toHaveProperty('token');
    rerender(form());
    // A list as rows: one added, typed, removed; emptied, its default back.
    fireEvent.click(screen.getByLabelText('add to channels'));
    expect(value).not.toHaveProperty('channels');
    fireEvent.change(screen.getByLabelText('channels 2'), { target: { value: '#b' } });
    expect(value).toMatchObject({ channels: ['#a', '#b'] });
    rerender(form());
    fireEvent.click(screen.getByLabelText('remove channels 1'));
    expect(value).toMatchObject({ channels: ['#b'] });
    rerender(form());
    expect((screen.getByLabelText('channels 1') as HTMLInputElement).value).toBe('#b');
    fireEvent.click(screen.getByLabelText('remove channels 1'));
    // Its default is not empty: kept empty, rather than taken away for the default to come back.
    expect(value).toMatchObject({ channels: [] });
    rerender(form());
    // A nested object.
    fireEvent.change(screen.getByLabelText('burst'), { target: { value: '5' } });
    expect(value).toMatchObject({ limits: { burst: 5 } });
    rerender(form());
    fireEvent.change(screen.getByLabelText('host'), { target: { value: 'b.test' } });
    expect(value).toMatchObject({ host: 'b.test' });
  });

  it('edits a value it cannot draw as JSON, kept as typed until it reads', () => {
    let value: Record<string, unknown> = {};
    const schema = {
      type: 'object',
      properties: { rules: { type: 'array', items: { type: 'object' } } },
    };
    const form = () => (
      <SchemaForm legend="config" schema={schema} value={value} onChange={(v) => (value = v)} />
    );
    const { rerender } = render(form());
    const rules = screen.getByLabelText('rules') as HTMLTextAreaElement;
    fireEvent.change(rules, { target: { value: '[{}' } });
    fireEvent.blur(rules);
    expect(screen.getByText('not JSON: unchanged')).toBeDefined();
    fireEvent.change(rules, { target: { value: '[{"a":1}]' } });
    fireEvent.blur(rules);
    expect(value).toEqual({ rules: [{ a: 1 }] });
    rerender(form());
    fireEvent.blur(screen.getByLabelText('rules'));
    fireEvent.change(screen.getByLabelText('rules'), { target: { value: ' ' } });
    fireEvent.blur(screen.getByLabelText('rules'));
    expect(value).toEqual({});
  });

  it('says when there is nothing to set', () => {
    render(<SchemaForm legend="empty" schema={{ type: 'object' }} />);
    expect(screen.getByText('nothing to set')).toBeDefined();
  });
});

describe('layout', () => {
  it('puts each node a column past what feeds it, leaving loops out', () => {
    const placed = layout(
      ['a', 'b', 'c', 'd'],
      [
        { from: 'a.out', to: 'b.in' },
        { from: 'b.out', to: 'c.in' },
        { from: 'a.out', to: 'c.other' },
        { from: 'c.out', to: 'b.back' },
        { from: 'gone.out', to: 'd.in' },
        { from: 'd.out', to: 'd.self' },
      ],
      () => 100
    );
    expect(Object.fromEntries(placed)).toEqual({
      a: { x: 0, y: 0 },
      b: { x: 320, y: 0 },
      c: { x: 640, y: 0 },
      d: { x: 0, y: 140 },
    });
  });
});

describe('DraggedEdge', () => {
  it('draws the line dragged, red and dashed over a port that cannot take it', () => {
    const props = {
      fromX: 0,
      fromY: 0,
      toX: 100,
      toY: 50,
      fromPosition: Position.Right,
      toPosition: Position.Left,
    } as unknown as ConnectionLineComponentProps;
    const { container, rerender } = render(
      <svg>
        <DraggedEdge {...props} connectionStatus="valid" />
      </svg>
    );
    const path = () => container.querySelector('path.dragged-edge') as SVGPathElement;
    expect(path().getAttribute('stroke-dasharray')).toBeNull();
    rerender(
      <svg>
        <DraggedEdge {...props} connectionStatus="invalid" />
      </svg>
    );
    expect(path().getAttribute('class')).toContain('refused');
    expect(path().getAttribute('stroke')).toBe('#b91c1c');
  });
});
