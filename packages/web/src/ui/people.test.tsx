// @vitest-environment happy-dom
/**
 * People shown by name, never by id (docs/bot-os.md D206): the page's directory, its lookups batched
 * and kept, and a person drawn by name, as unknown, or as the id while there is no answer. The
 * people are made up.
 */
import { describeNodes, parseManifest } from '@megabottron1999/core';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { GraphViewData } from '#src/ui/api.ts';
import { ViewPage } from '#src/ui/pages/ViewPage.tsx';
import { formatted, sortKey } from '#src/ui/view/cells.tsx';
import { fakeApi } from '#test/fake-api.ts';
import { PORT_TYPES } from '#test/graph-view.ts';
import {
  forgetPeople,
  idsIn,
  labelOf,
  PEOPLE_KEPT_MS,
  peopleSearchText,
  peopleText,
  PersonName,
  requestPeople,
  resolvePeople,
} from './people.tsx';

const ALICE = { id: '1001', username: 'alice', name: 'Alice Example', seen: 5 };
const BOB = { id: '1002', name: 'Bob Stone', seen: 6 };
const QUEST = { id: '1003', username: 'QuestBot', bot: true, seen: 7 };
const KNOWN: Record<string, unknown> = { '1001': ALICE, '1002': BOB, '1003': QUEST };

/** The instance's people, as `POST /people/resolve` answers: those it knows of the ids asked. */
function serve(more: Parameters<typeof fakeApi>[0] = {}) {
  return fakeApi({
    'POST /people/resolve': (body) => [
      200,
      {
        people: Object.fromEntries(
          (body as { ids: string[] }).ids.flatMap((id) =>
            KNOWN[id] === undefined ? [] : [[id, KNOWN[id]]]
          )
        ),
      },
    ],
    ...more,
  });
}

const asks = (api: { calls: string[] }) => api.calls.filter((c) => c.startsWith('POST /people'));

beforeEach(() => forgetPeople());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

describe('a person drawn by name (D206)', () => {
  it('draws @username, else the name, the id on hover; an unseen id marked unknown', async () => {
    const api = serve();
    render(
      <>
        <p data-testid="a">
          <PersonName value="1001" />
        </p>
        <p data-testid="b">
          <PersonName value={1002} />
        </p>
        <p data-testid="list">
          <PersonName value={['1003', '1009']} />
        </p>
        <p data-testid="none">
          <PersonName value={null} />
        </p>
        <p data-testid="empty">
          <PersonName value={[]} />
        </p>
        <p data-testid="other">
          <PersonName value={{ not: 'an id' }} />
        </p>
      </>
    );
    // The id alone until answered.
    expect(screen.getByTestId('a').textContent).toBe('1001');
    await waitFor(() => expect(screen.getByTestId('a').textContent).toBe('@alice'));
    expect(screen.getByTestId('a').querySelector('.person')?.getAttribute('title')).toBe(
      'Alice Example · @alice · id 1001'
    );
    expect(screen.getByTestId('b').textContent).toBe('Bob Stone');
    expect(screen.getByTestId('list').textContent).toBe('@QuestBot, 1009 (unknown)');
    const unknown = screen.getByTestId('list').querySelector('.person.unknown');
    expect(unknown?.getAttribute('title')).toBe('Unknown: no connector has seen 1009');
    expect(screen.getByTestId('list').querySelector('.person')?.getAttribute('title')).toBe(
      '@QuestBot · id 1003 · bot'
    );
    expect(screen.getByTestId('none').textContent).toBe('—');
    expect(screen.getByTestId('empty').textContent).toBe('—');
    expect(screen.getByTestId('other').textContent).toBe('{"not":"an id"}');
    // Every id drawn at once, in one ask.
    expect(asks(api)).toEqual(['POST /people/resolve {"ids":["1001","1002","1003","1009"]}']);
  });

  it('draws the id alone, not unknown, when the instance cannot tell', async () => {
    const api = fakeApi({});
    render(<PersonName value="1001" />);
    await waitFor(() => expect(asks(api)).toHaveLength(1));
    await act(() => Promise.resolve());
    const p = document.querySelector('.person');
    expect(p?.textContent).toBe('1001');
    expect(p?.className).toBe('person muted');
    expect(p?.getAttribute('title')).toBe('id 1001');
  });

  it('keeps an answer a minute, then asks again', async () => {
    const api = serve();
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    await requestPeople(['1001']);
    await requestPeople(['1001']);
    expect(asks(api)).toHaveLength(1);
    now += PEOPLE_KEPT_MS;
    // Asked twice at once: one ask, both waiting for it.
    await Promise.all([requestPeople(['1001']), requestPeople(['1001'])]);
    expect(asks(api)).toHaveLength(2);
  });

  it('gives a widget the people of its ids, in order, a thousand at most per ask', async () => {
    const api = serve();
    expect(await resolvePeople([1001, '1009', '1003'])).toEqual([
      { id: '1001', known: true, username: 'alice', name: 'Alice Example', label: '@alice' },
      { id: '1009', known: false, label: '1009' },
      { id: '1003', known: true, username: 'QuestBot', bot: true, label: '@QuestBot' },
    ]);
    const many = Array.from({ length: 1001 }, (_, i) => String(5000 + i));
    expect((await resolvePeople(many)).every((p) => !p.known)).toBe(true);
    expect(asks(api)).toHaveLength(3);
  });

  it('says a person in text: a cell’s, a sort’s and a search’s', async () => {
    serve();
    await requestPeople(['1001', '1002']);
    expect(peopleText(['1001', '1002', '1009'])).toBe('@alice, Bob Stone, 1009');
    expect(peopleText({ x: 1 })).toBe('{"x":1}');
    expect(peopleSearchText('1001')).toBe('@alice Alice Example 1001');
    expect(formatted('1002', 'person')).toBe('Bob Stone');
    expect(sortKey('1001', 'person')).toBe('alice');
    expect(sortKey(1002, 'person')).toBe('bob stone');
    expect(idsIn([1, '', 'x', 1.5, null])).toEqual(['1', 'x']);
    expect(labelOf('7', { username: '', name: '' })).toBe('7');
  });
});

const club = parseManifest({
  id: 'club',
  kinds: ['state'],
  description: 'a made-up club',
  interface: {
    state: {
      members: {
        help: 'Its members',
        output: z.array(
          z.object({
            id: z.string().meta({ person: true }).describe('Member'),
            level: z.number(),
            invited: z.array(z.string()),
          })
        ),
      },
      summary: { help: 'Who leads', output: z.object({ leader: z.string() }) },
    },
  },
});

const clubView = parseManifest({
  id: 'club-view',
  kinds: ['view'],
  description: 'the club',
  inputs: { club: { type: 'interface', plugin: 'club', optional: true } },
  view: {
    title: 'Club',
    sections: [
      {
        show: 'stat',
        from: 'club',
        read: 'summary',
        path: 'leader',
        label: 'Leader',
        format: 'person',
      },
      {
        show: 'table',
        from: 'club',
        read: 'members',
        label: 'Members',
        search: true,
        sort: true,
        columns: ['id', 'level', { path: 'invited', label: 'Invited', format: 'person' }],
      },
    ],
  },
});

const graph: GraphViewData['graph'] = {
  version: 2,
  nodes: [
    { id: 'club', plugin: 'club' },
    { id: 'home', plugin: 'club-view', path: 'club' },
  ],
  edges: [{ from: 'club.interface', to: 'home.club', type: 'interface' }],
};

describe('a view’s people (D206)', () => {
  it('draws a column marked by its schema, or formatted person, by name, and searches by name', async () => {
    const VIEW = JSON.parse(
      JSON.stringify({
        graph,
        portTypes: PORT_TYPES,
        nodes: describeNodes(
          [
            { id: 'club', manifest: club },
            { id: 'home', manifest: clubView },
          ],
          graph
        ),
      })
    ) as GraphViewData;
    serve({
      'GET /graph/view': [200, VIEW],
      'GET /plugins/club/state/summary': [200, { leader: '1002' }],
      'GET /plugins/club/state/members': [
        200,
        [
          { id: '1001', level: 3, invited: ['1002', '1009'] },
          { id: '1009', level: 1, invited: [] },
        ],
      ],
    });
    render(<ViewPage loggedOut={() => {}} section="club" />);
    const table = await screen.findByRole('table', { name: 'Members' });
    await waitFor(() => expect(within(table).getByText('@alice')).toBeDefined());
    expect(within(table).getByText('Bob Stone')).toBeDefined();
    expect(within(table).getAllByText('(unknown)')).toHaveLength(2);
    await waitFor(() =>
      expect(screen.getByText('Leader').parentElement?.textContent).toContain('Bob Stone')
    );
    fireEvent.change(screen.getByLabelText('search Members'), { target: { value: 'Example' } });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('@alice')).toBeDefined();
  });
});
