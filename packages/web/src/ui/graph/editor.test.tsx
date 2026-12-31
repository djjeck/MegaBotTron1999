// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Graph, PluginView } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { AVAILABLE, status, VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { GraphPage } from './GraphPage.tsx';
import { groupPlugins } from './Palette.tsx';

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
const EMPTY: Graph = { version: 2, nodes: [], edges: [] };

describe('the graph editor', () => {
  it('builds a graph from nothing: a connector added, reviewed, and applied (saved and restarted)', async () => {
    const core = fakeCore({ file: undefined, status: { off: false, plugins: [] } });
    core.running = EMPTY;
    const loggedOut = vi.fn();
    render(<GraphPage loggedOut={loggedOut} checkAfterMs={0} />);
    // The first step: the connectors first.
    const first = await screen.findByRole('region', { name: 'first step' }, slow);
    expect(within(first).getByRole('heading', { name: 'Add your first node' })).toBeDefined();
    expect(
      within(first)
        .getAllByRole('button')
        .map((b) => b.textContent)
    ).toEqual(['chat chat connectora chat network', 'Every plugin']);
    // Drawn as its cards will be: in its kind's colour, with its icon (#97).
    expect(within(first).getByRole('button', { name: /^chat/u }).className).toBe(
      'plugin kind-chat'
    );
    fireEvent.click(within(first).getByRole('button', { name: /^chat/u }));
    const add = await screen.findByLabelText('add chat');
    expect((within(add).getByLabelText('node id') as HTMLInputElement).value).toBe('chat');
    expect((within(add).getByLabelText('fresh instance') as HTMLInputElement).value).toBe('chat');
    fireEvent.change(within(add).getByLabelText('node id'), { target: { value: 'irc-main' } });
    expect((within(add).getByLabelText('fresh instance') as HTMLInputElement).value).toBe(
      'irc-main'
    );
    fireEvent.click(within(add).getByRole('button', { name: 'Add irc-main' }));
    // A connector: its in card, and its out card.
    expect(await screen.findByLabelText('node irc-main · in', {}, slow)).toBeDefined();
    expect(screen.getByLabelText('node irc-main · out')).toBeDefined();
    // It starts disabled (D64), drawn greyed.
    expect(screen.getByRole('status').textContent).toContain(
      'irc-main added, disabled, on the instance irc-main'
    );
    expect(screen.getByLabelText('node irc-main · in').className).toContain('state-disabled');
    // It takes the selection: its panel opens on it.
    expect(await screen.findByLabelText('details of irc-main')).toBeDefined();
    expect(screen.getByLabelText('node irc-main · in').className).toContain('selected');
    expect(screen.queryByRole('region', { name: 'first step' })).toBeNull();
    // Reviewed: the diff the core gives, then applied: saved, and restarted at once.
    expect(screen.getByRole('button', { name: /^Apply \d+ changes?$/u })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }));
    const review = await screen.findByRole('dialog', { name: 'review changes' });
    await waitFor(() => expect(within(review).getByText('irc-main')).toBeDefined());
    expect(within(review).getByRole('heading', { name: 'Nodes added' })).toBeDefined();
    // Two actions only, and the close button; no separate Save.
    expect(
      within(review)
        .getAllByRole('button')
        .map((b) => b.getAttribute('aria-label') ?? b.textContent)
    ).toEqual(['Close, keeping the changes', 'Apply', 'Revert']);
    await waitFor(() =>
      expect(
        (within(review).getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled
      ).toBe(false)
    );
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(await screen.findByRole('dialog', { name: 'restarting' })).toBeDefined();
    expect(screen.queryByRole('dialog', { name: 'review changes' })).toBeNull();
    // Its config started filled with its defaults, written as if typed.
    const graph = {
      version: 2,
      nodes: [
        {
          id: 'irc-main',
          plugin: 'chat',
          disabled: true,
          config: { port: 6667, tls: true, channels: ['#a'] },
        },
      ],
      edges: [],
    };
    expect(core.file).toEqual(graph);
    const put = core.api.calls.indexOf(`PUT /graph/file ${JSON.stringify(graph)}`);
    expect(put).toBeGreaterThan(-1);
    await waitFor(() => expect(core.api.calls.indexOf('POST /restart {}')).toBeGreaterThan(put));
    // The session outlives the restart: back to the page, logged in still.
    expect(
      await screen.findByText(
        'The instance restarted: it runs the saved graph and the modules installed.',
        {},
        slow
      )
    ).toBeDefined();
    expect(screen.queryByRole('dialog', { name: 'restarting' })).toBeNull();
    expect(loggedOut).not.toHaveBeenCalled();
    expect(core.restarted).toBe(true);
  }, 20_000);

  it('keeps the focus in a config field while the owner types, each keystroke checked', async () => {
    const core = fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node chat · in', {}, slow));
    const chat = await screen.findByLabelText('details of chat');
    const host = within(chat).getByLabelText('host') as HTMLInputElement;
    const card = screen.getByLabelText('node chat · in');
    host.focus();
    for (const ch of '.example') {
      const checks = core.checked.length;
      fireEvent.change(host, { target: { value: host.value + ch } });
      // The check comes back between two keystrokes, and redraws nothing that takes the focus.
      await waitFor(() => expect(core.checked.length).toBeGreaterThan(checks));
      expect(document.activeElement).toBe(host);
      expect(host.isConnected).toBe(true);
    }
    expect(host.value).toBe('example.test.example');
    expect(screen.getByLabelText('node chat · in')).toBe(card);
    expect(core.checked.at(-1)?.nodes[0]?.config?.['host']).toBe('example.test.example');
  }, 20_000);

  it('keeps a text’s line break from the panel to the saved graph (D245)', async () => {
    const core = fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node chat · in', {}, slow));
    const chat = await screen.findByLabelText('details of chat');
    const host = within(chat).getByLabelText('host') as HTMLInputElement;
    host.focus();
    host.setSelectionRange(host.value.length, host.value.length);
    // Shift+Enter: the line becomes a box of several lines, the focus in it.
    fireEvent.keyDown(host, { key: 'Enter', shiftKey: true });
    const box = within(chat).getByLabelText('host') as HTMLTextAreaElement;
    expect(box.tagName).toBe('TEXTAREA');
    expect(document.activeElement).toBe(box);
    fireEvent.change(box, { target: { value: 'example.test\nexample.net' } });
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes[0]?.config?.['host']).toBe('example.test\nexample.net')
    );
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }));
    const review = await screen.findByRole('dialog', { name: 'review changes' });
    await waitFor(() =>
      expect(
        (within(review).getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled
      ).toBe(false)
    );
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    await waitFor(() =>
      expect(core.file?.nodes[0]?.config?.['host']).toBe('example.test\nexample.net')
    );
  }, 20_000);

  it('adds a node on an instance kept, or a fresh one, and says what it cannot', async () => {
    const core = fakeCore({
      instances: [
        { id: 'actor-a', plugin: 'actor', created: 1, referenced: 2, node: 'actor-a', used: true },
        {
          id: 'old-actor',
          plugin: 'actor',
          created: 1,
          referenced: Date.UTC(2026, 9, 1),
          used: false,
        },
        { id: 'tally', plugin: 'other', created: 1, used: false },
      ],
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node actor-a', {}, slow);
    fireEvent.click(screen.getByRole('button', { name: 'Add a node' }));
    const palette = await screen.findByLabelText('plugins');
    expect(
      within(palette)
        .getAllByRole('heading', { level: 3 })
        .map((h) => h.textContent)
    ).toEqual(['The image', 'Module game']);
    fireEvent.click(within(palette).getByRole('button', { name: /^actor/u }));
    const add = await screen.findByLabelText('add actor');
    expect((within(add).getByLabelText('node id') as HTMLInputElement).value).toBe('actor');
    // A fresh instance cannot take a name another plugin keeps.
    fireEvent.change(within(add).getByLabelText('fresh instance'), { target: { value: 'tally' } });
    expect(
      within(add).getByText('an instance tally is kept already, of other: name another')
    ).toBeDefined();
    fireEvent.change(within(add).getByLabelText('fresh instance'), {
      target: { value: 'actor-a' },
    });
    expect(within(add).getByText('another node runs on the instance actor-a')).toBeDefined();
    fireEvent.change(within(add).getByLabelText('node id'), { target: { value: 'Bad' } });
    expect(
      within(add).getByText('node id: lower-case words and dashes, such as dice-roller')
    ).toBeDefined();
    fireEvent.change(within(add).getByLabelText('node id'), { target: { value: 'actor-b' } });
    // One kept: the one in use by another node of the draft is offered but cannot be chosen.
    fireEvent.click(within(add).getByRole('radio', { name: /One kept of actor/u }));
    const kept = within(add).getByLabelText('existing instance') as HTMLSelectElement;
    expect(kept.value).toBe('old-actor');
    expect([...kept.options].map((o) => [o.textContent, o.disabled])).toEqual([
      ['', false],
      ['actor-a: used by actor-a, last referenced 1970-01-01 00:00', true],
      ['old-actor: unused, last referenced 2026-10-01 00:00', false],
    ]);
    fireEvent.click(within(add).getByRole('button', { name: 'Add actor-b' }));
    await screen.findByLabelText('node actor-b', {}, slow);
    expect(await screen.findByLabelText('details of actor-b')).toBeDefined();
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes.at(-1)).toEqual({
        id: 'actor-b',
        plugin: 'actor',
        instance: 'old-actor',
        disabled: true,
      })
    );
    // Its ports, each served by one port of the draft alone, start wired (D135, D182), its
    // optional game-events too: its chat-out edge a dry run.
    expect(core.checked.at(-1)?.edges.filter((e) => e.to.startsWith('actor-b.'))).toEqual([
      { from: 'chat.chat', to: 'actor-b.chat', type: 'chat-in' },
      { from: 'parser.interface', to: 'actor-b.parser', type: 'interface' },
      { from: 'parser.events', to: 'actor-b.game-events', type: 'events' },
    ]);
    expect(core.checked.at(-1)?.edges.filter((e) => e.from === 'actor-b.chat')).toEqual([
      { from: 'actor-b.chat', to: 'chat.chat', type: 'chat-out', dryRun: true },
    ]);
    expect(screen.getByRole('status').textContent).toContain(
      'wired chat.chat → actor-b.chat, parser.interface → actor-b.parser, parser.events → actor-b.game-events, actor-b.chat → chat.chat (a dry run), wire the rest'
    );
    // A fresh one, named as the node by default.
    fireEvent.click(screen.getByRole('button', { name: 'Add a node' }));
    fireEvent.click(
      within(await screen.findByLabelText('plugins')).getByRole('button', { name: /^actor/u })
    );
    const again = await screen.findByLabelText('add actor');
    expect((within(again).getByLabelText('fresh instance') as HTMLInputElement).value).toBe(
      'actor'
    );
    fireEvent.click(within(again).getByRole('button', { name: 'Add actor' }));
    await screen.findByLabelText('node actor', {}, slow);
    // The new node takes the selection from the one before, and its panel.
    expect(await screen.findByLabelText('details of actor')).toBeDefined();
    expect(screen.getByLabelText('node actor').className).toContain('selected');
    expect(screen.getByLabelText('node actor-b').className).not.toContain('selected');
    await waitFor(() =>
      // Its instance named as it, so left out.
      expect(core.checked.at(-1)?.nodes.at(-1)).toEqual({
        id: 'actor',
        plugin: 'actor',
        disabled: true,
      })
    );
    // Cancelled, back to the plugins.
    fireEvent.click(screen.getByRole('button', { name: 'Add a node' }));
    fireEvent.click(
      within(await screen.findByLabelText('plugins')).getByRole('button', { name: /^actor/u })
    );
    const third = await screen.findByLabelText('add actor');
    fireEvent.click(within(third).getByRole('button', { name: 'Cancel' }));
    expect(await screen.findByLabelText('plugins')).toBeDefined();
    fireEvent.click(
      within(screen.getByLabelText('plugins')).getByRole('button', { name: 'close' })
    );
    expect(screen.queryByLabelText('plugins')).toBeNull();
  }, 20_000);

  it('says when a plugin has no instance kept', async () => {
    fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node actor-a', {}, slow);
    fireEvent.click(screen.getByRole('button', { name: 'Add a node' }));
    fireEvent.click(
      within(await screen.findByLabelText('plugins')).getByRole('button', { name: /^parser/u })
    );
    const add = await screen.findByLabelText('add parser');
    expect(
      (within(add).getByRole('radio', { name: /One kept of parser/u }) as HTMLInputElement).disabled
    ).toBe(true);
  });

  it('marks what the check refuses where it is, and edits a node and an edge', async () => {
    const core = fakeCore({
      refuse: (g) => [
        ...(g.edges.some((e) => e.to === 'actor-a.chat' && (e.reads ?? []).includes('#a'))
          ? [
              {
                text: 'node actor-a: reads #a, which is not its chat',
                edge: { from: 'chat.chat', to: 'actor-a.chat' },
              },
            ]
          : []),
        { text: 'plugin chat: config host: too short', node: 'chat', config: 'host' },
        {
          text: 'node actor-a: input port parser (interface of parser) is not bound',
          node: 'actor-a',
          port: 'parser',
        },
        { text: 'node parser: something', node: 'parser' },
        { text: 'graph: version: expected 1' },
      ],
    });
    vi.stubGlobal('confirm', () => true);
    const { container } = render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const actor = await screen.findByLabelText('node actor-a', {}, slow);
    // On the port, the node, the edge, the field; the rest in a list.
    await waitFor(() =>
      expect(within(actor).getByTestId('port in parser').className).toContain('refused')
    );
    expect(within(actor).getByTestId('port in parser').textContent).toContain(
      'refused: node actor-a: input port parser (interface of parser) is not bound'
    );
    expect(screen.getByLabelText('node parser').className).toContain('refused');
    expect(screen.getByText(/^5 refusals block Apply$/u)).toBeDefined();
    expect(
      within(screen.getByLabelText('other problems')).getByText('graph: version: expected 1')
    ).toBeDefined();
    await waitFor(() =>
      expect(container.querySelector('.react-flow__edge.refused')).not.toBeNull()
    );
    fireEvent.click(screen.getByLabelText('node chat · in'));
    const chat = await screen.findByLabelText('details of chat');
    expect(within(chat).getByText('plugin chat: config host: too short')).toBeDefined();
    // Its config, a field typed, written alone (D218); its account is nothing to type (D119).
    fireEvent.change(within(chat).getByLabelText('token'), { target: { value: 'token_b' } });
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes[0]).toEqual({
        id: 'chat',
        plugin: 'chat',
        config: {
          host: 'example.test',
          token: 'token_b',
        },
      })
    );
    // A node disabled and enabled again (D64), and its settings.
    fireEvent.click(screen.getByLabelText('node actor-a'));
    const details = await screen.findByLabelText('details of actor-a');
    expect(
      within(details).getByText(
        'node actor-a: input port parser (interface of parser) is not bound'
      )
    ).toBeDefined();
    const enabled = within(details).getByRole('switch', { name: 'enabled' }) as HTMLInputElement;
    expect(enabled.checked).toBe(true);
    fireEvent.click(enabled);
    fireEvent.click(within(details).getByLabelText('loud'));
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes[2]).toMatchObject({
        disabled: true,
        settings: { loud: true },
      })
    );
    const node = screen.getByLabelText('node actor-a');
    // Running still: it stops at the next Apply, which its tab says.
    await waitFor(() => expect(node.className).toContain('state-disabling'));
    expect(within(node).getByText('Disables on Apply')).toBeDefined();
    fireEvent.click(within(details).getByRole('switch', { name: 'enabled' }));
    await waitFor(() => expect(core.checked.at(-1)?.nodes[2]).not.toHaveProperty('disabled'));
    // An edge selected by the rhombus at its midpoint: what it carries.
    const rhombus = screen.getByRole('button', { name: 'edge chat.chat → actor-a.chat' });
    expect(rhombus.className).toContain('refused');
    expect(rhombus.getAttribute('title')).toContain('✗ node actor-a: reads #a');
    expect(screen.getByText('✗ node actor-a: reads #a, which is not its chat')).toBeDefined();
    expect(rhombus.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(rhombus);
    const panel = await screen.findByLabelText('details of edge chat.chat → actor-a.chat');
    const pressed = (): HTMLElement =>
      screen.getByRole('button', { name: 'edge chat.chat → actor-a.chat' });
    await waitFor(() => expect(pressed().getAttribute('aria-pressed')).toBe('true'));
    expect(pressed().className).toContain('selected');
    // Its connector does not run here: no list to pick from, its chats as picked, to apply first
    // (D96: never typed).
    expect(await within(panel).findByText('Apply first to list its chats.')).toBeDefined();
    const readsPicked = within(panel).getByRole('list', { name: 'reads chats picked' });
    const a = within(readsPicked).getByLabelText('#a') as HTMLInputElement;
    expect(a.checked).toBe(true);
    expect(within(panel).queryByLabelText('new reads chats')).toBeNull();
    expect(within(panel).getByText('node actor-a: reads #a, which is not its chat')).toBeDefined();
    // A chat-in edge carries its reads and senders alone.
    expect(within(panel).queryByLabelText('sends')).toBeNull();
    expect(within(panel).queryByLabelText('commands')).toBeNull();
    fireEvent.click(a);
    fireEvent.click(within(panel).getByLabelText('only these'));
    await waitFor(() =>
      expect(core.checked.at(-1)?.edges[0]).toEqual({
        from: 'chat.chat',
        to: 'actor-a.chat',
        type: 'chat-in',
        reads: [],
        senders: ['me'],
      })
    );
    await waitFor(() => expect(container.querySelector('.react-flow__edge.refused')).toBeNull());
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove edge' }));
    await waitFor(() => expect(core.checked.at(-1)?.edges).toHaveLength(3));
    // A chat-out edge carries its sends and commands, and no reads.
    fireEvent.click(screen.getByRole('button', { name: 'edge actor-a.chat → chat.chat' }));
    const sends = await screen.findByLabelText('details of edge actor-a.chat → chat.chat');
    expect(within(sends).queryByLabelText('reads')).toBeNull();
    expect(
      within(within(sends).getByRole('list', { name: 'sends chats picked' })).getByLabelText('#a')
    ).toBeDefined();
    fireEvent.change(within(sends).getByLabelText('new commands'), {
      target: { value: '/play' },
    });
    fireEvent.keyDown(within(sends).getByLabelText('new commands'), { key: 'Enter' });
    await waitFor(() =>
      expect(core.checked.at(-1)?.edges[0]).toEqual({
        from: 'actor-a.chat',
        to: 'chat.chat',
        type: 'chat-out',
        sends: ['#a'],
        commands: ['/play'],
      })
    );
    // Live, drawn whole; a dry run (D64): its rhombus hollow, its part to the connector greyed.
    const how = within(sends).getByRole('radiogroup', { name: 'how it sends' });
    expect(
      within(how).getByRole('radio', { name: 'Send for real' }).getAttribute('aria-checked')
    ).toBe('true');
    const handle = (): HTMLElement =>
      screen.getByRole('button', { name: 'edge actor-a.chat → chat.chat' });
    expect(handle().className).not.toContain('dry-run');
    fireEvent.click(within(how).getByRole('radio', { name: 'Dry-run' }));
    await waitFor(() => expect(core.checked.at(-1)?.edges[0]).toMatchObject({ dryRun: true }));
    await waitFor(() => expect(handle().className).toContain('dry-run'));
    expect(handle().getAttribute('title')).toContain('a dry run: nothing goes out');
    expect(screen.getByTestId('dry run actor-a.chat → chat.chat')).toBeDefined();
    expect(within(sends).getByText(/logged as sent, and nothing goes out/u)).toBeDefined();
    fireEvent.click(within(how).getByRole('radio', { name: 'Send for real' }));
    await waitFor(() => expect(core.checked.at(-1)?.edges[0]).not.toHaveProperty('dryRun'));
    // An edge that carries nothing to set.
    fireEvent.click(
      container.querySelector('[data-id="parser.interface → actor-a.parser"]') as Element
    );
    const iface = await screen.findByLabelText('details of edge parser.interface → actor-a.parser');
    expect(
      within(iface).getByText('It carries nothing to set: the binding is the permission.')
    ).toBeDefined();
  }, 20_000);

  it('removes a node, keeping its instance; reverts, keeps the draft on close, and rolls back', async () => {
    const core = fakeCore({
      refuse: (g) => (g.nodes.length === 1 ? [{ text: 'node chat: alone', node: 'chat' }] : []),
    });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node actor-a', {}, slow));
    const details = await screen.findByLabelText('details of actor-a');
    fireEvent.click(within(details).getByRole('button', { name: 'Remove actor-a' }));
    expect(confirm).toHaveBeenCalledWith(
      'Remove actor-a? Its instance actor-a is kept, with its state, and deleted after 7 days if no node uses it.'
    );
    expect(screen.getByLabelText('node actor-a')).toBeDefined();
    confirm.mockReturnValue(true);
    fireEvent.click(within(details).getByRole('button', { name: 'Remove actor-a' }));
    await waitFor(() => expect(screen.queryByLabelText('node actor-a')).toBeNull());
    await waitFor(() => expect(core.checked.at(-1)?.edges).toEqual([]));
    // Reverted, once confirmed: the saved graph back. Closing the review keeps the draft.
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }));
    let review = await screen.findByRole('dialog', { name: 'review changes' });
    fireEvent.click(within(review).getByRole('button', { name: 'Close, keeping the changes' }));
    expect(screen.queryByRole('dialog', { name: 'review changes' })).toBeNull();
    expect(screen.queryByLabelText('node actor-a')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }));
    review = await screen.findByRole('dialog', { name: 'review changes' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'review changes' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }));
    review = await screen.findByRole('dialog', { name: 'review changes' });
    confirm.mockReturnValue(false);
    fireEvent.click(within(review).getByRole('button', { name: 'Revert' }));
    expect(confirm).toHaveBeenLastCalledWith(
      'Revert: drop every change made here, back to the graph saved?'
    );
    expect(screen.queryByLabelText('node actor-a')).toBeNull();
    confirm.mockReturnValue(true);
    fireEvent.click(within(review).getByRole('button', { name: 'Revert' }));
    expect(await screen.findByLabelText('node actor-a', {}, slow)).toBeDefined();
    expect(screen.getByText('Reverted to the graph saved.')).toBeDefined();
    expect(screen.queryByRole('button', { name: /^Apply \d+ changes?$/u })).toBeNull();
    // No rollback here: it is the admin page's, with the history.
    expect(screen.queryByRole('button', { name: 'Roll back' })).toBeNull();
  });

  it('shows the draft as text, read-only, to copy', async () => {
    fakeCore();
    const copied: string[] = [];
    let copies = true;
    vi.stubGlobal('navigator', {
      ...navigator,
      clipboard: {
        writeText: (t: string) => {
          copied.push(t);
          return copies ? Promise.resolve() : Promise.reject(new Error('denied'));
        },
      },
    });
    vi.stubGlobal('confirm', () => true);
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node actor-a', {}, slow);
    const toggle = screen.getByRole('button', { name: 'Text' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    const panel = await screen.findByRole('complementary', { name: 'the draft as text' });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const text = within(panel).getByLabelText('the draft as text');
    await waitFor(() => expect(text.textContent).toContain('  actor-a (actor)'));
    expect(within(panel).queryByText(/changes not applied included/u)).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Copy' }));
    expect(await within(panel).findByText('Copied.')).toBeDefined();
    expect(copied).toEqual([text.textContent]);
    copies = false;
    fireEvent.click(within(panel).getByRole('button', { name: 'Copy' }));
    expect(
      await within(panel).findByText('Not copied: select the text and copy it.')
    ).toBeDefined();
    // The draft changed: the text follows it.
    fireEvent.click(within(panel).getByRole('button', { name: 'close' }));
    expect(screen.queryByRole('complementary', { name: 'the draft as text' })).toBeNull();
    fireEvent.click(screen.getByLabelText('node actor-a'));
    fireEvent.click(
      within(await screen.findByLabelText('details of actor-a')).getByRole('button', {
        name: 'Remove actor-a',
      })
    );
    fireEvent.click(screen.getByRole('button', { name: 'Text' }));
    const again = await screen.findByRole('complementary', { name: 'the draft as text' });
    expect(within(again).getByText(/changes not applied included/u)).toBeDefined();
    await waitFor(() =>
      expect(within(again).getByLabelText('the draft as text').textContent).not.toContain('actor-a')
    );
    fireEvent.click(screen.getByRole('button', { name: 'Text' }));
    expect(screen.queryByRole('complementary', { name: 'the draft as text' })).toBeNull();
  });

  it('shows what the check warns of in its own style, and applies the graph all the same (D89)', async () => {
    const text =
      'node actor-a: input port chat reads #b, which chat does not monitor (its chats: #a) (edge chat.chat → actor-a.chat)';
    const core = fakeCore({
      warn: () => [
        { text, node: 'actor-a', port: 'chat', edge: { from: 'chat.chat', to: 'actor-a.chat' } },
        { text: 'graph: something to know' },
      ],
    });
    vi.stubGlobal('confirm', () => true);
    const { container } = render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const actor = await screen.findByLabelText('node actor-a', {}, slow);
    // Its node, its port and its edge in the warning's style, never the refusal's.
    await waitFor(() => expect(actor.className).toContain('warned'));
    expect(actor.className).not.toContain('refused');
    expect(within(actor).getByText(text).className).toBe('warning');
    expect(within(actor).getByTestId('port in chat').className).toContain('warned');
    expect(within(actor).getByTestId('port in chat').textContent).toContain(`warning: ${text}`);
    expect(screen.getByText('2 warnings')).toBeDefined();
    expect(screen.queryByText(/problems?$/u)).toBeNull();
    expect(
      within(screen.getByLabelText('other warnings')).getByText('graph: something to know')
    ).toBeDefined();
    await waitFor(() => expect(container.querySelector('.react-flow__edge.warned')).not.toBeNull());
    const rhombus = screen.getByRole('button', { name: 'edge chat.chat → actor-a.chat' });
    expect(rhombus.className).toContain('warned');
    expect(rhombus.getAttribute('title')).toContain(`⚠ ${text}`);
    // The panels list them.
    fireEvent.click(rhombus);
    const edge = await screen.findByLabelText('details of edge chat.chat → actor-a.chat');
    expect(
      within(within(edge).getByLabelText('warnings of the edge')).getByText(text)
    ).toBeDefined();
    fireEvent.click(screen.getByLabelText('node actor-a'));
    const details = await screen.findByLabelText('details of actor-a');
    expect(
      within(within(details).getByLabelText('warnings of actor-a')).getByText(text)
    ).toBeDefined();
    // A change reviewed: the warnings said, and Apply offered; the save takes it.
    fireEvent.click(within(details).getByRole('switch', { name: 'enabled' }));
    fireEvent.click(await screen.findByRole('button', { name: /^Apply \d+ changes?$/u }));
    const review = await screen.findByRole('dialog', { name: 'review changes' });
    expect(within(review).getByText('Warnings: it applies all the same')).toBeDefined();
    expect(within(within(review).getByLabelText('warnings')).getByText(text)).toBeDefined();
    core.api.routes['PUT /graph/file'] = [
      200,
      // Put in force with no restart, as the core says (D217).
      { saved: true, restart: false, live: { parser: ['config.weight'] }, warnings: [{ text }] },
    ];
    await waitFor(() =>
      expect(
        (within(review).getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled
      ).toBe(false)
    );
    fireEvent.click(within(review).getByRole('button', { name: 'Apply' }));
    expect(
      await screen.findByText('Saved and in force with no restart, live: parser (config.weight).')
    ).toBeDefined();
  }, 20_000);

  it('applies a draft the saved graph matches what runs without a restart, and says why an Apply is refused', async () => {
    const core = fakeCore({
      refuse: (g) => (g.nodes.length === 1 ? [{ text: 'node chat: alone', node: 'chat' }] : []),
    });
    vi.stubGlobal('confirm', () => true);
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const remove = async (id: string): Promise<void> => {
      fireEvent.click(await screen.findByLabelText(`node ${id}`, {}, slow));
      fireEvent.click(
        within(await screen.findByLabelText(`details of ${id}`)).getByRole('button', {
          name: `Remove ${id}`,
        })
      );
      await waitFor(() => expect(screen.queryByLabelText(`node ${id}`)).toBeNull());
    };
    // The check refuses the draft: Apply is not offered, and the review says why.
    await remove('parser');
    await remove('actor-a');
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }));
    const review = await screen.findByRole('dialog', { name: 'review changes' });
    await waitFor(() => expect(within(review).getByText('node chat: alone')).toBeDefined());
    expect(
      (within(review).getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled
    ).toBe(true);
    // A refusal at the save (the check passed, the save did not): said, and no restart.
    core.api.routes['POST /graph/check'] = [
      200,
      {
        ok: true,
        problems: [],
        diff: {
          nodes: { added: [], removed: ['parser', 'actor-a'], changed: [] },
          edges: { added: [], removed: [], changed: [] },
        },
      },
    ];
    fireEvent.click(within(review).getByRole('button', { name: 'Revert' }));
    await remove('parser');
    fireEvent.click(screen.getByRole('button', { name: /^Apply \d+ changes?$/u }));
    const again = await screen.findByRole('dialog', { name: 'review changes' });
    core.api.routes['PUT /graph/file'] = [
      400,
      { error: 'the graph is refused', problems: [{ text: 'node actor-a: parser is not bound' }] },
    ];
    await waitFor(() =>
      expect(
        (within(again).getByRole('button', { name: 'Apply' }) as HTMLButtonElement).disabled
      ).toBe(false)
    );
    fireEvent.click(within(again).getByRole('button', { name: 'Apply' }));
    const alert = await within(again).findByRole('alert');
    expect(alert.textContent).toContain('Not applied: the graph is refused.');
    expect(within(alert).getByText('node actor-a: parser is not bound')).toBeDefined();
    expect(core.api.calls).not.toContain('POST /restart {}');
    // What runs already: saved, no restart needed.
    core.api.routes['PUT /graph/file'] = [200, { saved: true, restart: false }];
    fireEvent.click(within(again).getByRole('button', { name: 'Apply' }));
    expect(
      await screen.findByText('Saved: it is what runs already, so no restart is needed.')
    ).toBeDefined();
    expect(screen.queryByRole('dialog', { name: 'review changes' })).toBeNull();
    expect(core.api.calls).not.toContain('POST /restart {}');
  });

  it('refuses an edge dragged onto a port of another type, and says why (#4)', async () => {
    const core = fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const parser = await screen.findByLabelText('node parser', {}, slow);
    const actor = screen.getByLabelText('node actor-a');
    await waitFor(() => expect(core.checked.length).toBeGreaterThan(0));
    const before = core.checked.length;
    // The parser's events output dropped on the actor's interface input.
    const target = within(actor).getByTestId('port in parser');
    const at = { clientX: 400, clientY: 300 };
    vi.spyOn(document, 'elementFromPoint').mockReturnValue(target);
    fireEvent.mouseDown(within(parser).getByTestId('port out events'), {
      button: 0,
      clientX: 10,
      clientY: 10,
    });
    fireEvent.mouseMove(document, at);
    fireEvent.mouseUp(document, at);
    expect((await screen.findByRole('status')).textContent).toMatch(
      /^Not connected: events of \S+ cannot bind interface/u
    );
    expect(core.checked.length).toBe(before);
  });

  it('draws a node’s inputs as the check resolves them (#6)', async () => {
    const core = fakeCore();
    const check = core.api.routes['POST /graph/check'] as (b: unknown) => [number, unknown];
    // The core resolves a port the plugin's own declaration leaves to the config (a default).
    core.api.routes['POST /graph/check'] = (body) => {
      const [code, answer] = check(body);
      return [
        code,
        {
          ...(answer as object),
          inputs: {
            'actor-a': {
              heard: { type: 'events', namespace: 'dice', label: 'events of dice', optional: true },
            },
          },
        },
      ];
    };
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const actor = await screen.findByLabelText('node actor-a', {}, slow);
    await waitFor(() => expect(within(actor).getByTestId('port in heard')).toBeDefined(), slow);
    expect(within(actor).queryByTestId('port in parser')).toBeNull();
  });

  it('draws a player’s commands as a checklist of its parser’s, its chat edge following (D137)', async () => {
    const plays = <V extends PluginView>(v: V): V =>
      v.plugin === 'parser'
        ? {
            ...v,
            botCommands: [
              { command: '/play', turn: true as const },
              { command: '/daily', cooldownMin: 1440 },
              { command: '/shop', interactive: true as const },
            ],
          }
        : v.plugin === 'actor'
          ? {
              ...v,
              configSchema: {
                type: 'object',
                properties: { commands: { type: 'array', items: { type: 'object' } } },
              },
              configPlays: { key: 'commands', input: 'parser', output: 'chat' },
            }
          : v;

    const core = fakeCore({ available: AVAILABLE.map(plays) });
    core.api.routes['GET /graph/view'] = [200, { ...VIEW, nodes: VIEW.nodes.map(plays) }];
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node actor-a', {}, slow));
    const details = await screen.findByLabelText('details of actor-a');
    expect(within(details).getByLabelText('what it does with /shop').textContent).toBe(
      'needs you to answer: not played by default'
    );
    fireEvent.click(within(details).getByLabelText('play /daily'));
    await waitFor(() => {
      const g = core.checked.at(-1);
      expect(g?.nodes.find((n) => n.id === 'actor-a')?.config).toEqual({
        commands: [{ command: '/play' }],
      });
      expect(g?.edges.find((e) => e.from === 'actor-a.chat')?.commands).toEqual(['/play']);
    }, slow);
    // Its edge's panel says so, rather than offer a list of its own.
    fireEvent.click(screen.getByRole('button', { name: 'edge actor-a.chat → chat.chat' }));
    const edge = await screen.findByLabelText('details of edge actor-a.chat → chat.chat');
    expect(within(edge).getByLabelText('commands it sends').textContent).toContain(
      'Those actor-a plays'
    );
  }, 20_000);

  it('shows an opened node’s defaults filled in, and leaves it unchanged until edited', async () => {
    const core = fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node chat · in', {}, slow));
    const details = await screen.findByLabelText('details of chat');
    expect((within(details).getByLabelText('port') as HTMLInputElement).value).toBe('6667');
    expect((within(details).getByLabelText('tls') as HTMLInputElement).checked).toBe(true);
    expect(within(details).queryByText('default')).toBeNull();
    // Opened only: nothing to review.
    await waitFor(() => expect(core.checked.length).toBeGreaterThan(0));
    expect(screen.queryByRole('button', { name: /^Apply \d+ changes?$/u })).toBeNull();
    expect(core.checked.at(-1)?.nodes[0]?.config).toEqual(core.file?.nodes[0]?.config);
  });

  it('says what a check and a restart refuse, and when the instance does not come back', async () => {
    const core = fakeCore({ routes: { 'POST /graph/check': [500, { error: 'check broke' }] } });
    vi.stubGlobal('confirm', () => true);
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    expect(await screen.findByText('check: check broke', {}, slow)).toBeDefined();
    // The saved graph differs from what runs: apply it.
    core.running = { version: 2, nodes: [], edges: [] };
    cleanup();
    core.api.routes['POST /graph/check'] = [
      200,
      {
        ok: true,
        problems: [],
        diff: {
          nodes: { added: [], removed: [], changed: [] },
          edges: { added: [], removed: [], changed: [] },
        },
      },
    ];
    core.api.routes['POST /restart'] = [500, { error: 'no restart here' }];
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Apply (restart)' }, slow));
    expect(await screen.findByText('restart: no restart here')).toBeDefined();
    cleanup();
    // A restart the UI waits through: down, then never back.
    let calls = 0;
    core.api.routes['POST /restart'] = [200, { restarting: true }];
    core.api.routes['GET /session'] = () => {
      calls++;
      return calls === 1 ? [200, { authenticated: true }] : [502, {}];
    };
    const { Restart } = await import('#src/ui/Restart.tsx');
    render(
      <Restart done={vi.fn()} loggedOut={vi.fn()} failed={vi.fn()} everyMs={5} giveUpMs={200} />
    );
    expect(
      await screen.findByText('Starting again: waiting for the instance to answer…')
    ).toBeDefined();
    expect(await screen.findByText(/The instance has not come back/u, {}, slow)).toBeDefined();
  });

  it('groups the plugins: the image first, then each module, connectors first', () => {
    const groups = groupPlugins([
      ...AVAILABLE,
      { ...(AVAILABLE[1] as (typeof AVAILABLE)[number]), id: 'aaa', module: 'aaa' },
      { ...(AVAILABLE[0] as (typeof AVAILABLE)[number]), id: 'zz', module: 'game' },
    ]);
    expect(groups.map(([g, ps]) => [g, ps.map((p) => p.id)])).toEqual([
      ['The image', ['chat']],
      ['Module aaa', ['aaa']],
      ['Module game', ['zz', 'actor', 'parser']],
    ]);
    expect(status().plugins).toHaveLength(3);
  });
});
