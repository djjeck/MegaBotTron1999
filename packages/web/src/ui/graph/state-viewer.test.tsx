// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JsonSchema, StateView } from '#src/ui/api.ts';
import { forgetPeople } from '#src/ui/people.tsx';
import { fakeApi } from '#test/fake-api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { status } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { GraphPage } from './GraphPage.tsx';
import {
  freshnessText,
  plainOf,
  schemaAt,
  seriesChart,
  seriesMark,
  StateViewer,
  text,
  valueAt,
} from './StateViewer.tsx';

const T = Date.parse('2026-11-10T12:00:00Z');

/** A made-up game's player state, as the core writes its zod schema. */
const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    inventory: {
      description: 'Inventory',
      type: 'object',
      properties: {
        items: {
          description: 'Items',
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string', description: 'Item' },
              count: { type: 'number', description: 'Count' },
            },
          },
        },
        gold: { type: 'number', description: 'Gold' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    },
    profile: {
      description: 'Profile',
      type: 'object',
      properties: {
        level: { type: 'number', description: 'Level' },
        title: { anyOf: [{ type: 'string' }, { type: 'null' }], description: 'Title' },
        skills: {
          description: 'Skills',
          type: 'object',
          additionalProperties: { type: 'number' },
        },
        guild: {
          type: 'object',
          properties: { name: { type: 'string' }, rank: { type: 'number' } },
        },
      },
    },
    notes: { type: 'array', items: { type: 'string' } },
  },
};

const VIEW: StateView = {
  schema: SCHEMA,
  state: {
    inventory: {
      items: [
        { name: 'rope', count: 2 },
        { name: 'lamp', count: 10 },
        { name: 'map', count: 1, worn: true },
      ],
      gold: 40,
      tags: ['heavy', 'old'],
    },
    profile: {
      level: 3,
      title: null,
      skills: { climbing: 4, swimming: 1, lore: { deep: 1 } },
      guild: { name: 'Lanterns', rank: 2 },
    },
    notes: [],
    extra: 'kept',
  },
  updatedAt: T,
  freshness: {
    inventory: {
      snapshot: { t: T - 60_000, event: 'quest.inventory' },
      deltas: 3,
      uncertain: 1,
      updated: { t: T, event: 'quest.loss' },
    },
    profile: { deltas: 1, uncertain: 0, updated: { t: T, event: 'quest.level' } },
  },
  pin: ['inventory.items', 'profile.level'],
};

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  restore();
});

const rows = (table: HTMLElement): string[][] =>
  within(table)
    .getAllByRole('row')
    .slice(1)
    .map((r) =>
      within(r)
        .getAllByRole('cell')
        .map((c) => c.textContent ?? '')
    );

describe('the state viewer (D72)', () => {
  it('draws any state from its schema: pins first, tables, maps, sections and lines', () => {
    render(<StateViewer view={VIEW} />);
    const pinned = screen.getByLabelText('pinned');
    // A list of objects: a table, its columns the schema's labels, then what the items add.
    const table = within(pinned).getByRole('table', { name: 'Items' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    ).toEqual(['Item', 'Count', 'worn']);
    expect(rows(table)).toEqual([
      ['rope', '2', '—'],
      ['lamp', '10', '—'],
      ['map', '1', 'true'],
    ]);
    // Sorted by a column, numbers as numbers; again, the other way.
    fireEvent.click(within(table).getByRole('button', { name: 'Count' }));
    expect(rows(table).map((r) => r[0])).toEqual(['map', 'rope', 'lamp']);
    fireEvent.click(within(table).getByRole('button', { name: /Count/u }));
    expect(rows(table).map((r) => r[0])).toEqual(['lamp', 'rope', 'map']);
    expect(within(table).getAllByRole('columnheader')[1]?.getAttribute('aria-sort')).toBe(
      'descending'
    );
    fireEvent.click(within(table).getByRole('button', { name: 'Item' }));
    expect(rows(table).map((r) => r[0])).toEqual(['lamp', 'map', 'rope']);
    // Searched across its cells.
    fireEvent.change(within(pinned).getByLabelText('search Items'), { target: { value: 'ro' } });
    expect(rows(table)).toEqual([['rope', '2', '—']]);
    fireEvent.change(within(pinned).getByLabelText('search Items'), { target: { value: 'zz' } });
    expect(within(pinned).getByText('nothing matches')).toBeTruthy();
    // A pinned value: a labelled line.
    expect(within(pinned).getByText('Level').parentElement?.textContent).toBe('Level 3');
    // The sections, each with its freshness.
    expect(screen.getByText(/snapshot 2026-11-10 11:59 \(quest.inventory\)/u).textContent).toBe(
      'snapshot 2026-11-10 11:59 (quest.inventory) · 3 changes since, 1 uncertain · updated 2026-11-10 12:00 (quest.loss)'
    );
    expect(screen.getByText(/no snapshot · 1 change · updated/u)).toBeTruthy();
    // A map: its keys and values; a nested value within, as its own table.
    const skills = screen.getByRole('table', { name: 'Skills' });
    expect(
      within(skills)
        .getAllByRole('rowheader')
        .map((h) => h.textContent)
    ).toEqual(['climbing', 'swimming', 'lore', 'deep']);
    // A nested object: a section that folds, its fields within, labelled by their keys.
    expect(screen.getByText('guild').closest('details')?.textContent).toBe(
      'guildname Lanternsrank 2'
    );
    // A list of plain values, an empty one, a null, and a key the schema does not name.
    expect(screen.getByText('heavy, old')).toBeTruthy();
    expect(screen.getAllByText('empty').length).toBeGreaterThan(0);
    expect(screen.getByText('Title').parentElement?.textContent).toBe('Title —');
    expect(screen.getByText('extra').parentElement?.textContent).toBe('extra kept');
    expect(screen.getByText('Updated 2026-11-10 12:00 UTC')).toBeTruthy();
  });

  it('draws a state with no pin, never changed, and an empty one', () => {
    render(<StateViewer view={{ schema: { type: 'object' }, state: 7 }} />);
    expect(screen.getByText('Never changed')).toBeTruthy();
    expect(screen.queryByLabelText('pinned')).toBeNull();
  });

  it('reads the schema and the values by path, and words the freshness', () => {
    expect(schemaAt(SCHEMA, 'inventory.items.0.name')).toEqual({
      type: 'string',
      description: 'Item',
    });
    expect(schemaAt(SCHEMA, 'profile.skills.climbing')).toEqual({ type: 'number' });
    expect(schemaAt(SCHEMA, 'profile.title')).toEqual({ type: 'string', description: 'Title' });
    expect(schemaAt(SCHEMA, 'nothing.here')).toBeUndefined();
    expect(valueAt(VIEW.state, 'inventory.items.1.name')).toBe('lamp');
    expect(valueAt(VIEW.state, 'inventory.gold.x')).toBeUndefined();
    expect(plainOf(undefined)).toEqual({});
    expect(plainOf({ anyOf: [{ type: 'string' }, { type: 'number' }] })).toHaveProperty('anyOf');
    expect(text({ a: 1 })).toBe('{"a":1}');
    expect(freshnessText(undefined)).toBeUndefined();
    expect(freshnessText({ deltas: 2, uncertain: 2 })).toBe('no snapshot · 2 changes, 2 uncertain');
    expect(freshnessText({ snapshot: { t: T, event: 'x.y' }, deltas: 1, uncertain: 0 })).toBe(
      'snapshot 2026-11-10 12:00 (x.y) · 1 change since'
    );
  });

  it('shows a running node’s state in its panel, and its line on its card', async () => {
    const st = status();
    const parser = st.plugins[1];
    if (parser !== undefined) parser.summary = '3 Items · Level: 3';
    let answer: [number, unknown] = [200, VIEW];
    fakeCore({ status: st, routes: { 'GET /plugins/parser/view': () => answer } });
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    const card = await screen.findByLabelText('node parser', {}, { timeout: 5000 });
    await waitFor(() => expect(within(card).getByText('3 Items · Level: 3')).toBeTruthy());
    fireEvent.click(card);
    const details = await screen.findByLabelText('details of parser');
    const state = await within(details).findByLabelText('state of parser');
    expect(within(state).getAllByRole('table', { name: 'Items' })).toHaveLength(2);
    // A node that keeps no state has no such section.
    fireEvent.click(await screen.findByLabelText('node actor-a'));
    const actor = await screen.findByLabelText('details of actor-a');
    await waitFor(() => expect(within(actor).queryByLabelText('state of actor-a')).toBeNull());
    // One that cannot say now says why.
    answer = [409, { error: 'parser is not running' }];
    fireEvent.click(await screen.findByLabelText('node parser'));
    await screen.findByText('parser is not running');
  });
});

describe('the state viewer’s people (D206)', () => {
  it('draws what its schema marks as a person’s id by name: a line, a list, a table, a map', async () => {
    forgetPeople();
    fakeApi({
      'POST /people/resolve': [
        200,
        {
          people: {
            '1001': { id: '1001', username: 'alice', seen: 5 },
            '1002': { id: '1002', name: 'Bob Stone', seen: 6 },
          },
        },
      ],
    });
    const person = { type: 'string', person: true };
    const view: StateView = {
      schema: {
        type: 'object',
        properties: {
          owner: { anyOf: [person, { type: 'null' }], description: 'Owner' },
          guests: { type: 'array', items: person, description: 'Guests' },
          seats: {
            type: 'array',
            description: 'Seats',
            items: {
              type: 'object',
              properties: { who: { ...person, description: 'Who' }, seat: { type: 'number' } },
            },
          },
          coins: {
            type: 'object',
            description: 'Coins',
            propertyNames: person,
            additionalProperties: { type: 'number' },
          },
          friends: {
            type: 'object',
            description: 'Friends',
            additionalProperties: { type: 'array', items: person },
          },
        },
      },
      state: {
        owner: '1001',
        guests: ['1002', '1009'],
        seats: [
          { who: '1001', seat: 1 },
          { who: '1002', seat: 2 },
        ],
        coins: { '1002': 40 },
        friends: { club: ['1001'] },
      },
    };
    render(<StateViewer view={view} />);
    await waitFor(() =>
      expect(screen.getByText('Owner').parentElement?.textContent).toBe('Owner @alice')
    );
    expect(screen.getByText('Guests').closest('details')?.textContent).toContain(
      'Bob Stone, 1009 (unknown)'
    );
    expect(rows(screen.getByRole('table', { name: 'Seats' }))).toEqual([
      ['@alice', '1'],
      ['Bob Stone', '2'],
    ]);
    fireEvent.change(screen.getByLabelText('search Seats'), { target: { value: 'stone' } });
    expect(rows(screen.getByRole('table', { name: 'Seats' }))).toEqual([['Bob Stone', '2']]);
    const coins = screen.getByRole('table', { name: 'Coins' });
    expect(within(coins).getByRole('rowheader').textContent).toBe('Bob Stone');
    expect(
      within(screen.getByRole('table', { name: 'Friends' })).getByText('@alice')
    ).toBeDefined();
  });

  it('draws a username as its person, or unresolved; sorts by the name shown, the known first (D235)', async () => {
    forgetPeople();
    const known: Record<string, unknown> = {
      '1002': { id: '1002', name: 'Bob Stone', seen: 6 },
      '@alice': { id: '1001', username: 'alice', seen: 5 },
    };
    fakeApi({
      'POST /people/resolve': (body) => [
        200,
        {
          people: Object.fromEntries(
            (body as { ids: string[] }).ids.flatMap((k) =>
              known[k] === undefined ? [] : [[k, known[k]]]
            )
          ),
        },
      ],
    });
    const person = { type: 'string', person: true };
    const view: StateView = {
      schema: {
        type: 'object',
        properties: {
          seats: {
            type: 'array',
            description: 'Seats',
            items: {
              type: 'object',
              properties: { who: { ...person, description: 'Who' }, seat: { type: 'number' } },
            },
          },
        },
      },
      state: {
        seats: [
          { who: 'ghost', seat: 1 },
          { who: '1002', seat: 2 },
          { who: '@alice', seat: 3 },
          { who: '1009', seat: 4 },
        ],
      },
    };
    render(<StateViewer view={view} />);
    const seats = () => rows(screen.getByRole('table', { name: 'Seats' }));
    await waitFor(() => expect(seats()[2]).toEqual(['@alice', '3']));
    expect(seats()).toEqual([
      ['@ghost (unresolved)', '1'],
      ['Bob Stone', '2'],
      ['@alice', '3'],
      ['1009 (unknown)', '4'],
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Who' }));
    expect(seats().map((r) => r[1])).toEqual(['3', '2', '4', '1']);
    // Descending: the known still first.
    fireEvent.click(screen.getByRole('button', { name: /Who/u }));
    expect(seats().map((r) => r[1])).toEqual(['2', '3', '1', '4']);
    fireEvent.change(screen.getByLabelText('search Seats'), { target: { value: 'ghost' } });
    expect(seats()).toEqual([['@ghost (unresolved)', '1']]);
  });
});

describe('a series through time in the state viewer (D219)', () => {
  const now = Date.now();
  const point = {
    type: 'object',
    properties: { t: { type: 'string' }, value: { type: 'number' }, via: { type: 'string' } },
  };
  // A made-up market: each company's value at each update, the schema marking it a series.
  const market: StateView = {
    schema: {
      type: 'object',
      properties: {
        market: {
          description: 'Market',
          type: 'object',
          additionalProperties: { type: 'array', items: point },
          series: { time: 't', value: ['value', { path: 'value', reduce: 'max', label: 'High' }] },
        },
        acme: {
          description: 'Acme',
          anyOf: [
            { type: 'array', items: point, series: { time: 't', value: 'value' } },
            { type: 'null' },
          ],
        },
      },
    },
    state: {
      market: {
        acme: [{ t: new Date(now - 7_200_000).toISOString(), value: 103, via: 'news' }],
        bolt: [{ t: new Date(now - 3_600_000).toISOString(), value: 7, via: 'quote' }],
      },
      acme: [{ t: new Date(now - 7_200_000).toISOString(), value: 103, via: 'news' }],
    },
  };

  it('draws a chart in place of its rows, its rows a click away', async () => {
    render(<StateViewer view={market} />);
    const chart = await screen.findByRole('figure', { name: 'Market' }, { timeout: 10_000 });
    expect(within(chart).getByRole('button', { name: 'All' })).toBeDefined();
    expect(within(chart).getByRole('combobox', { name: 'measure plotted' })).toBeDefined();
    expect(within(chart).getByRole('button', { name: 'bolt' })).toBeDefined();
    expect(await screen.findByRole('figure', { name: 'Acme' })).toBeDefined();
    const [rows] = screen.getAllByRole('button', { name: 'Show the rows' });
    fireEvent.click(rows as HTMLElement);
    expect(screen.queryByRole('figure', { name: 'Market' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the chart' }));
    expect(await screen.findByRole('figure', { name: 'Market' })).toBeDefined();
  }, 15_000);

  it('reads a mark that names a time and a value, and nothing else', () => {
    expect(seriesMark({ series: { time: 't', value: 'v', points: 'p', label: 'n' } })).toEqual({
      time: 't',
      value: 'v',
      points: 'p',
      label: 'n',
    });
    expect(seriesMark({ series: { time: 't' } })).toBeUndefined();
    expect(seriesMark({ series: { time: 't', value: [] } })).toBeUndefined();
    expect(seriesMark({ series: 'yes' })).toBeUndefined();
    expect(seriesMark(undefined)).toBeUndefined();
    expect(seriesChart({ time: 't', value: ['v'] }, [], 'Line')).toMatchObject({
      y: 'v',
      mark: 'line',
      ranges: true,
    });
    expect(
      seriesChart({ time: 't', value: 'v', points: 'p', label: 'n' }, {}, 'Lines')
    ).toMatchObject({
      each: { points: 'p', label: 'n' },
    });
  });
});
