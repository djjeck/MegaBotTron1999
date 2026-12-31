// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GraphEdge, Surface } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { EdgeDetails } from './EdgeDetails.tsx';
import { GraphPage } from './GraphPage.tsx';
import { edgesToUpdate, sameChats, unlistedNote } from './Surfaces.tsx';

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
const LOBBY: Surface = { id: '#a', title: 'The Lobby', kind: 'group', lastActive: 2000 };
const QUEST: Surface = { id: '@QuestBot', title: 'Quest Bot', kind: 'bot', lastActive: 1000 };
const ATTIC: Surface = { id: '#attic', title: 'The Attic', kind: 'group' };
const listed = (surfaces: Surface[]) => [200, { running: true, listed: true, surfaces }] as const;

describe('chats picked from lists', () => {
  it('ticks the chats a connector monitors from its surfaces, every chat while none is set', async () => {
    const core = fakeCore({
      routes: {
        'GET /accounts/chat/surfaces': [...listed([LOBBY, QUEST])],
        'GET /accounts/chat/surfaces?peers=1': [...listed([LOBBY, QUEST])],
        'GET /accounts/chat/surfaces?search=attic&peers=1': [...listed([ATTIC])],
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node chat · in', {}, slow));
    const details = await screen.findByLabelText('details of chat');
    const picker = within(details).getByRole('group', { name: 'chats it monitors' });
    // Every chat, by default: no list to pick from.
    const every = within(picker).getByLabelText('every chat') as HTMLInputElement;
    expect(every.checked).toBe(true);
    expect(within(picker).queryByLabelText('The Lobby')).toBeNull();
    // Unticked, a list of its latest chats, each picked; unticking one leaves the others.
    await waitFor(() => expect(core.api.calls).toContain('GET /accounts/chat/surfaces'));
    fireEvent.click(every);
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes[0]?.config).toMatchObject({ chats: ['#a', '@QuestBot'] })
    );
    const lobby = (await within(picker).findByLabelText('The Lobby')) as HTMLInputElement;
    expect(lobby.checked).toBe(true);
    fireEvent.click(lobby);
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes[0]?.config).toMatchObject({ chats: ['@QuestBot'] })
    );
    // A search finds one beyond the latest; ticked, it joins the list.
    fireEvent.change(within(picker).getByLabelText('search monitored chats'), {
      target: { value: 'attic' },
    });
    fireEvent.click(await within(picker).findByLabelText('The Attic'));
    await waitFor(() =>
      expect(core.checked.at(-1)?.nodes[0]?.config).toMatchObject({
        chats: ['@QuestBot', '#attic'],
      })
    );
    // Back to every chat.
    fireEvent.click(within(picker).getByLabelText('every chat'));
    await waitFor(() => expect(core.checked.at(-1)?.nodes[0]?.config?.['chats']).toBeUndefined());
  });

  it('names a chat picked from a search, and after a reload, not by its id', async () => {
    const graph = structuredClone(VIEW.graph);
    const chat = graph.nodes.find((n) => n.id === 'chat');
    if (chat !== undefined) chat.config = { ...chat.config, chats: ['@QuestBot'] };
    fakeCore({
      file: graph,
      routes: {
        'GET /accounts/chat/surfaces?peers=1': [...listed([LOBBY, QUEST])],
        'GET /accounts/chat/surfaces?search=attic&peers=1': [...listed([ATTIC])],
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node chat · in', {}, slow));
    const details = await screen.findByLabelText('details of chat');
    const picker = within(details).getByRole('group', { name: 'chats it monitors' });
    await within(picker).findByLabelText('The Lobby');
    fireEvent.change(within(picker).getByLabelText('search monitored chats'), {
      target: { value: 'attic' },
    });
    fireEvent.click(await within(picker).findByLabelText('The Attic'));
    // The search cleared: the picked chat stays, by its name, at the top.
    fireEvent.change(within(picker).getByLabelText('search monitored chats'), {
      target: { value: '' },
    });
    const list = await within(picker).findByRole('list', { name: 'monitored chats chats' });
    await waitFor(() =>
      expect(
        within(list)
          .getAllByRole('checkbox')
          .map((x) => [x.getAttribute('aria-label'), (x as HTMLInputElement).checked])
      ).toEqual([
        ['Quest Bot', true],
        ['The Attic', true],
        ['The Lobby', false],
      ])
    );
    cleanup();

    // Saved, then loaded again: the latest chats do not have it, so it is looked up by its id.
    if (chat !== undefined)
      chat.config = { ...chat.config, chats: ['@QuestBot', '#attic', '#gone'] };
    fakeCore({
      file: graph,
      routes: {
        'GET /accounts/chat/surfaces?peers=1': [...listed([LOBBY, QUEST])],
        'GET /accounts/chat/surfaces?search=%23attic&limit=500': [...listed([ATTIC])],
        'GET /accounts/chat/surfaces?search=%23gone&limit=500': [...listed([])],
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node chat · in', {}, slow));
    const again = await screen.findByLabelText('details of chat');
    const picker2 = within(again).getByRole('group', { name: 'chats it monitors' });
    expect(((await within(picker2).findByLabelText('The Attic')) as HTMLInputElement).checked).toBe(
      true
    );
    // One that no search finds is shown as it was saved, with why.
    expect((within(picker2).getByLabelText('#gone') as HTMLInputElement).checked).toBe(true);
    expect(
      await within(picker2).findByText('chat does not know this chat: pick another')
    ).toBeDefined();
  });

  it('picks an edge’s reads and senders from the connector’s monitored chats', async () => {
    const core = fakeCore({
      routes: {
        'GET /accounts/chat/surfaces': [...listed([LOBBY, QUEST])],
        'GET /accounts/chat/surfaces?peers=1': [...listed([LOBBY, QUEST])],
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node chat · in', {}, slow);
    fireEvent.click(screen.getByRole('button', { name: 'edge chat.chat → actor-a.chat' }));
    const panel = await screen.findByLabelText('details of edge chat.chat → actor-a.chat');
    const reads = within(panel).getByRole('group', { name: 'reads' });
    expect(((await within(reads).findByLabelText('The Lobby')) as HTMLInputElement).checked).toBe(
      true
    );
    fireEvent.click(within(reads).getByLabelText('Quest Bot'));
    await waitFor(() =>
      expect(core.checked.at(-1)?.edges[0]).toMatchObject({ reads: ['#a', '@QuestBot'] })
    );
    // All of them, from anyone: allowed, and flagged as broad.
    fireEvent.click(within(reads).getByLabelText('all the chats it monitors'));
    expect(await within(panel).findByRole('note')).toBeDefined();
    await waitFor(() => expect(core.checked.at(-1)?.edges[0]).toMatchObject({ reads: '*' }));
    // Senders: me, and a bot by its @username.
    fireEvent.click(within(panel).getByLabelText('only these'));
    const senders = within(panel).getByRole('group', { name: 'senders list' });
    fireEvent.change(within(senders).getByLabelText('new senders list'), {
      target: { value: '@QuestBot' },
    });
    fireEvent.click(within(senders).getByRole('button', { name: 'Add' }));
    await waitFor(() =>
      expect(core.checked.at(-1)?.edges[0]).toMatchObject({ senders: ['me', '@QuestBot'] })
    );
    expect(within(panel).queryByRole('note')).toBeNull();
    fireEvent.click(within(panel).getByLabelText('me'));
    await waitFor(() =>
      expect(core.checked.at(-1)?.edges[0]).toMatchObject({ senders: ['@QuestBot'] })
    );
    fireEvent.click(within(panel).getByLabelText('me'));
    fireEvent.click(within(senders).getByRole('button', { name: 'remove @QuestBot' }));
    fireEvent.click(within(panel).getByLabelText('anyone'));
    await waitFor(() => expect(core.checked.at(-1)?.edges[0]?.senders).toBeUndefined());
    // Back from all to a list: the monitored chats, each ticked.
    fireEvent.click(within(reads).getByLabelText('all the chats it monitors'));
    await waitFor(() =>
      expect(core.checked.at(-1)?.edges[0]).toMatchObject({ reads: ['#a', '@QuestBot'] })
    );
    // A chat-out edge: its sends ticked from the same list.
    fireEvent.click(screen.getByRole('button', { name: 'edge actor-a.chat → chat.chat' }));
    const out = await screen.findByLabelText('details of edge actor-a.chat → chat.chat');
    const sends = within(out).getByRole('group', { name: 'sends' });
    fireEvent.click(await within(sends).findByLabelText('The Lobby'));
    await waitFor(() => expect(core.checked.at(-1)?.edges[1]).toMatchObject({ sends: [] }));
  });

  it('keeps a person among an edge’s senders by id, shown by name; a bot by @username (D167)', async () => {
    const core = fakeCore({
      routes: {
        'GET /accounts/chat/surfaces': [...listed([LOBBY, QUEST])],
        'GET /accounts/chat/surfaces?peers=1': [...listed([LOBBY, QUEST])],
        'GET /accounts/chat/people?limit=500': [
          200,
          {
            running: true,
            people: [
              { id: '1001', username: 'alice', name: 'Alice Liddell', seen: 3 },
              { id: '1002', name: 'Bob Stone', seen: 2 },
              { id: '900', username: 'QuestBot', bot: true, seen: 1 },
            ],
          },
        ],
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node chat · in', {}, slow);
    fireEvent.click(screen.getByRole('button', { name: 'edge chat.chat → actor-a.chat' }));
    const panel = await screen.findByLabelText('details of edge chat.chat → actor-a.chat');
    fireEvent.click(within(panel).getByLabelText('only these'));
    const senders = within(panel).getByRole('group', { name: 'senders list' });
    await waitFor(() => expect(core.api.calls).toContain('GET /accounts/chat/people?limit=500'));
    const add = (value: string): void => {
      fireEvent.change(within(senders).getByLabelText('new senders list'), { target: { value } });
      fireEvent.click(within(senders).getByRole('button', { name: 'Add' }));
    };
    // A person's username, typed, is kept as their id; a bot's stays; an id never seen stays too.
    add('@Alice');
    add('@QuestBot');
    add('1009');
    await waitFor(() =>
      expect(core.checked.at(-1)?.edges[0]).toMatchObject({
        senders: ['me', '1001', '@QuestBot', '1009'],
      })
    );
    expect(within(senders).getByText('@alice · Alice Liddell')).toBeDefined();
    expect(within(senders).getByText('not seen yet')).toBeDefined();
    // The people suggested by id, with their names; the bots by @username.
    const options = [...senders.querySelectorAll('option')].map((o) =>
      `${o.getAttribute('value')} ${o.getAttribute('label') ?? ''}`.trim()
    );
    expect(options).toEqual(['@QuestBot', '1001 @alice · Alice Liddell', '1002 Bob Stone']);
  });

  it('reminds the owner of the edges to update once the draft changes the chats', async () => {
    const core = fakeCore({
      routes: {
        'GET /accounts/chat/surfaces': [...listed([LOBBY, QUEST])],
        'GET /accounts/chat/surfaces?peers=1': [...listed([LOBBY, QUEST])],
      },
    });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    fireEvent.click(await screen.findByLabelText('node chat · in', {}, slow));
    const details = await screen.findByLabelText('details of chat');
    const picker = within(details).getByRole('group', { name: 'chats it monitors' });
    // As saved: no reminder.
    expect(within(picker).queryByRole('note', { name: 'edges to update' })).toBeNull();
    // From every chat to a list, the Lobby dropped: the edge that still reads it is named, and
    // opens its panel.
    await waitFor(() => expect(core.api.calls).toContain('GET /accounts/chat/surfaces'));
    fireEvent.click(within(picker).getByLabelText('every chat'));
    fireEvent.click(await within(picker).findByLabelText('The Lobby'));
    const note = await within(picker).findByRole('note', { name: 'edges to update' });
    expect(note.textContent).toContain('update the edges that should read them too');
    fireEvent.click(within(note).getByRole('button', { name: 'chat.chat → actor-a.chat' }));
    const edge = await screen.findByLabelText('details of edge chat.chat → actor-a.chat');
    expect(within(edge).getByRole('group', { name: 'reads' })).toBeDefined();
    expect(screen.queryByLabelText('details of chat')).toBeNull();
    // Back to the node, back to every chat, as saved: the reminder goes.
    fireEvent.click(screen.getByLabelText('node chat · in'));
    const again = await screen.findByLabelText('details of chat');
    const picker2 = within(again).getByRole('group', { name: 'chats it monitors' });
    expect(within(picker2).getByRole('note', { name: 'edges to update' })).toBeDefined();
    fireEvent.click(within(picker2).getByLabelText('every chat'));
    await waitFor(() =>
      expect(within(picker2).queryByRole('note', { name: 'edges to update' })).toBeNull()
    );
  });

  it('names the chat-in edges with a list that a change of the chats leaves behind', () => {
    const edges: GraphEdge[] = [
      { from: 'chat.chat', to: 'a.chat', type: 'chat-in', reads: ['#a'] },
      { from: 'chat.chat', to: 'b.chat', type: 'chat-in', reads: ['#a', '#B'] },
      { from: 'chat.chat', to: 'c.chat', type: 'chat-in', reads: '*' },
      { from: 'other.chat', to: 'd.chat', type: 'chat-in', reads: ['#a'] },
      { from: 'a.chat', to: 'chat.chat', type: 'chat-out', sends: ['#a'] },
    ];
    const to = (saved: string[] | undefined, draft: string[] | undefined) =>
      edgesToUpdate('chat', saved, draft, edges).map((e) => e.to);
    // A chat added: the lists without it.
    expect(to(['#a'], ['#a', '#b'])).toEqual(['a.chat']);
    // A chat removed: the lists that still read it.
    expect(to(['#a', '#b'], ['#b'])).toEqual(['a.chat', 'b.chat']);
    // Every chat now: every list; from every chat to a list, those reading beyond it.
    expect(to(['#a'], undefined)).toEqual(['a.chat', 'b.chat']);
    expect(to(undefined, ['#a'])).toEqual(['b.chat']);
    expect(sameChats(['#a', '#B'], ['#b', '#A'])).toBe(true);
    expect(sameChats(['#a'], ['#a', '#b'])).toBe(false);
    expect(sameChats(undefined, [])).toBe(false);
    expect(sameChats(undefined, undefined)).toBe(true);
  });

  it('says why there is no list', () => {
    expect(unlistedNote({ state: 'loading' })).toBe('Listing its chats…');
    expect(unlistedNote({ state: 'unlisted' })).toBe(
      'This connector cannot list its chats: type them.'
    );
    expect(unlistedNote({ state: 'error', error: 'not connected' })).toBe(
      'Its chats cannot be listed now: not connected'
    );
  });
});

describe('an edge whose chats are its node’s only setting (D97)', () => {
  const port = (type: 'chat-in' | 'chat-out', more = {}) => ({
    type,
    label: type,
    optional: false,
    ...more,
  });

  it('says an edge naming no chat tells the owner, and names the owner on a click', async () => {
    fakeCore({ routes: { 'GET /accounts/bot/surfaces?peers=1': [...listed([])] } });
    const change = vi.fn();
    const edge: GraphEdge = { from: 'notice.chat', to: 'bot.chat', type: 'chat-out' };
    const { rerender } = render(
      <EdgeDetails
        edge={edge}
        problems={[]}
        connector={{ id: 'bot', plugin: 'bot' }}
        output={port('chat-out', { owner: true, many: true })}
        owner="1000000002"
        change={change}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    const note = await screen.findByRole('note', { name: 'sends to the owner' });
    expect(note.textContent).toContain('it sends to the private chat of bot’s owner');
    fireEvent.click(within(note).getByRole('button', { name: 'Name it here' }));
    expect(change).toHaveBeenCalledWith({ sends: ['1000000002'] });
    // A connector with no owner: a chat to name.
    rerender(
      <EdgeDetails
        edge={edge}
        problems={[]}
        connector={{ id: 'bot', plugin: 'bot' }}
        output={port('chat-out', { owner: true })}
        change={change}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    expect(screen.getByRole('note', { name: 'sends to the owner' }).textContent).toContain(
      'has none set: name a chat above'
    );
    // A chat named: no note.
    rerender(
      <EdgeDetails
        edge={{ ...edge, sends: ['#a'] }}
        problems={[]}
        connector={{ id: 'bot', plugin: 'bot' }}
        output={port('chat-out', { owner: true })}
        change={change}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    expect(screen.queryByRole('note', { name: 'sends to the owner' })).toBeNull();
  });

  it('says an output of one chat, and an input that reads it, need that one chat', () => {
    fakeCore({ routes: { 'GET /accounts/user/surfaces?peers=1': [...listed([])] } });
    render(
      <EdgeDetails
        edge={{ from: 'turns.chat', to: 'user.chat', type: 'chat-out' }}
        problems={[]}
        connector={{ id: 'user', plugin: 'user' }}
        output={port('chat-out', { single: { expected: "its bot's @username" } })}
        change={vi.fn()}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    expect(screen.getByText(/It sends to exactly one chat, its bot's @username/u)).toBeDefined();
    cleanup();
    render(
      <EdgeDetails
        edge={{ from: 'user.chat', to: 'turns.chat', type: 'chat-in' }}
        problems={[]}
        connector={{ id: 'user', plugin: 'user' }}
        input={port('chat-in', { sameAs: 'chat' })}
        change={vi.fn()}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    expect(screen.getByText(/It reads the one chat its/u).textContent).toContain('chat output');
  });

  it('lets a chat-in edge allow replies, ticked by default, and take them away (D233)', () => {
    fakeCore({ routes: { 'GET /accounts/bot/surfaces?peers=1': [...listed([LOBBY])] } });
    const change = vi.fn();
    const edge: GraphEdge = { from: 'bot.chat', to: 'claims.chat', type: 'chat-in', reads: '*' };
    const { rerender } = render(
      <EdgeDetails
        edge={edge}
        problems={[]}
        connector={{ id: 'bot', plugin: 'bot' }}
        change={change}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    const replies = screen.getByLabelText('replies') as HTMLInputElement;
    expect(replies.checked).toBe(true);
    fireEvent.click(replies);
    expect(change).toHaveBeenLastCalledWith({ replies: false });
    rerender(
      <EdgeDetails
        edge={{ ...edge, replies: false }}
        problems={[]}
        connector={{ id: 'bot', plugin: 'bot' }}
        change={change}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    expect((screen.getByLabelText('replies') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByLabelText('replies'));
    expect(change).toHaveBeenLastCalledWith({ replies: undefined });
  });

  it('sets a commands edge: its commands, its chats, every private chat, who may ask (D109)', async () => {
    fakeCore({ routes: { 'GET /accounts/bot/surfaces?peers=1': [...listed([LOBBY])] } });
    const change = vi.fn();
    const edge: GraphEdge = {
      from: 'bot.commands',
      to: 'map.commands',
      type: 'commands',
      chats: [],
      dryRun: true,
    };
    const input = {
      type: 'commands' as const,
      commands: ['map', 'ban'],
      label: 'commands',
      optional: true,
    };
    const { rerender } = render(
      <EdgeDetails
        edge={edge}
        problems={[]}
        connector={{ id: 'bot', plugin: 'bot' }}
        input={input}
        change={change}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    expect(screen.getByRole('note').textContent).toContain('it answers nowhere');
    // Every command, by default: one unticked leaves the others.
    const map = screen.getByLabelText('answers /map') as HTMLInputElement;
    expect(map.checked).toBe(true);
    fireEvent.click(map);
    expect(change).toHaveBeenLastCalledWith({ serves: ['ban'] });
    fireEvent.click(screen.getByLabelText('every private chat'));
    expect(change).toHaveBeenLastCalledWith({ privateChats: true });
    fireEvent.click(screen.getByLabelText('only these'));
    expect(change).toHaveBeenLastCalledWith({ senders: ['owner'] });
    fireEvent.click(
      within(screen.getByRole('radiogroup', { name: 'how it answers' })).getByText('Send for real')
    );
    expect(change).toHaveBeenLastCalledWith({ dryRun: undefined });
    // Ticked back to all of them: every command, unset.
    rerender(
      <EdgeDetails
        edge={{ ...edge, serves: ['ban'], privateChats: true, senders: ['owner'] }}
        problems={[]}
        connector={{ id: 'bot', plugin: 'bot' }}
        input={input}
        change={change}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    expect(screen.queryByRole('note')).toBeNull();
    expect((screen.getByLabelText('owner') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(screen.getByLabelText('answers /map'));
    expect(change).toHaveBeenLastCalledWith({ serves: undefined });
    fireEvent.click(screen.getByLabelText('every private chat'));
    expect(change).toHaveBeenLastCalledWith({ privateChats: undefined });
  });

  it('sets a commands edge’s throttles: empty the default, 0 none (D252)', () => {
    fakeCore({ routes: { 'GET /accounts/bot/surfaces?peers=1': [...listed([LOBBY])] } });
    const change = vi.fn();
    const edge: GraphEdge = {
      from: 'bot.commands',
      to: 'map.commands',
      type: 'commands',
      chats: ['#lobby'],
    };
    const { rerender } = render(
      <EdgeDetails
        edge={edge}
        problems={[]}
        connector={{ id: 'bot', plugin: 'bot' }}
        change={change}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    const user = screen.getByLabelText('seconds between two answers to one person');
    const chat = screen.getByLabelText('seconds between two answers in one group');
    expect((user as HTMLInputElement).value).toBe('');
    expect((user as HTMLInputElement).placeholder).toBe('2');
    expect((chat as HTMLInputElement).placeholder).toBe('1');
    expect(screen.getByRole('group', { name: 'throttles' }).textContent).toContain(
      '0: no throttle'
    );
    fireEvent.change(user, { target: { value: '0' } });
    expect(change).toHaveBeenLastCalledWith({ userIntervalS: 0 });
    fireEvent.change(chat, { target: { value: '2.5' } });
    expect(change).toHaveBeenLastCalledWith({ chatIntervalS: 2.5 });
    fireEvent.change(chat, { target: { value: '-1' } });
    expect(change).toHaveBeenLastCalledWith({ chatIntervalS: undefined });
    rerender(
      <EdgeDetails
        edge={{ ...edge, userIntervalS: 0, chatIntervalS: 3 }}
        problems={[]}
        connector={{ id: 'bot', plugin: 'bot' }}
        change={change}
        remove={vi.fn()}
        close={vi.fn()}
      />
    );
    expect(
      (screen.getByLabelText('seconds between two answers to one person') as HTMLInputElement).value
    ).toBe('0');
    fireEvent.change(screen.getByLabelText('seconds between two answers in one group'), {
      target: { value: '' },
    });
    expect(change).toHaveBeenLastCalledWith({ chatIntervalS: undefined });
  });
});
