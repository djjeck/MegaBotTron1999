// @vitest-environment happy-dom
/**
 * A node's config edited from a view (docs/bot-os.md D205): a table's column of config fields, a
 * form of them, each showing the value the node runs with and writing a change through the graph.
 */
import { describeNodes, parseManifest } from '@megabottron1999/core';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { GraphViewData } from '#src/ui/api.ts';
import { configInputs, ViewPage } from '#src/ui/pages/ViewPage.tsx';
import { fakeApi } from '#test/fake-api.ts';
import { PORT_TYPES } from '#test/graph-view.ts';
import { configPath, configSchemaOf, configValue } from './ConfigField.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const drops = parseManifest({
  id: 'drops',
  kinds: ['stats'],
  description: 'drops things by category',
  config: z.object({
    pause: z.boolean().default(false),
    // A text of several lines, as a module marks one (D245).
    note: z.string().meta({ long: true }).optional(),
    ads: z
      .record(
        z.string(),
        z.object({
          state: z.enum(['off', 'auto']).default('auto'),
          weight: z.number().default(1),
          caption: z.string().optional(),
        })
      )
      .default({}),
  }),
  configLive: ['pause', 'note', 'ads.*.state', 'ads.*.weight', 'ads.*.caption'],
  interface: {
    state: {
      categories: { help: 'its categories', output: z.array(z.object({ id: z.string() })) },
    },
  },
});

const view = parseManifest({
  id: 'drops-view',
  kinds: ['view'],
  description: 'the drops',
  inputs: { drops: { type: 'interface', plugin: 'drops', optional: true } },
  view: {
    title: 'Drops',
    sections: [
      {
        show: 'table',
        from: 'drops',
        read: 'categories',
        label: 'Categories',
        columns: [
          'id',
          { config: 'ads.{$row.id}.weight', label: 'Weight' },
          { config: 'ads.{$row.id}.state' },
          { config: 'ads.{$row.id}.caption', label: 'Caption' },
        ],
      },
      { show: 'form', from: 'drops', label: 'Pausing', config: ['pause', 'note'] },
    ],
  },
});

const graph: GraphViewData['graph'] = {
  version: 2,
  nodes: [
    { id: 'drops', plugin: 'drops' },
    { id: 'home', plugin: 'drops-view', path: 'drops' },
  ],
  edges: [{ from: 'drops.interface', to: 'home.drops', type: 'interface' }],
};
const VIEW = JSON.parse(
  JSON.stringify({
    graph,
    portTypes: PORT_TYPES,
    nodes: describeNodes(
      [
        { id: 'drops', manifest: drops },
        { id: 'home', manifest: view },
      ],
      graph
    ),
  })
) as GraphViewData;

function serve(write: (body: unknown) => [number, unknown] = () => [200, { saved: true }]) {
  let config: Record<string, unknown> = { ads: { hats: { weight: 2, caption: 'Hats\nfor all' } } };
  return fakeApi({
    'GET /graph/view': [200, VIEW],
    'GET /plugins/drops/state/categories': [200, [{ id: 'hats' }, { id: 'boots' }]],
    'GET /plugins/drops/config': () => [200, { config }],
    'POST /plugins/drops/config': (body) => {
      const answer = write(body);
      // Written as the core writes it: each path set.
      if (answer[0] === 200)
        for (const { path, value } of (body as { set: { path: string[]; value: unknown }[] }).set) {
          config = structuredClone(config);
          let at = config;
          for (const k of path.slice(0, -1)) at = (at[k] ??= {}) as Record<string, unknown>;
          at[path.at(-1) ?? ''] = value;
        }
      return answer;
    },
  });
}

const posts = (calls: string[]) => calls.filter((c) => c.startsWith('POST /plugins/drops/config'));

describe('a view’s config fields (D205)', () => {
  it('shows each row’s value as the node runs it, and writes a change through the graph', async () => {
    const api = serve();
    render(<ViewPage loggedOut={() => {}} section="drops" />);
    const table = await screen.findByRole('table', { name: 'Categories' });
    const hats = (await within(table).findByLabelText('ads.hats.weight')) as HTMLInputElement;
    await waitFor(() => expect(hats.value).toBe('2'));
    // A row its config does not name yet: its schema's default.
    expect((within(table).getByLabelText('ads.boots.weight') as HTMLInputElement).value).toBe('1');
    expect(within(table).getByRole('columnheader', { name: 'Weight' })).toBeDefined();
    expect(within(table).getByRole('columnheader', { name: 'state' })).toBeDefined();
    fireEvent.change(hats, { target: { value: '5' } });
    fireEvent.keyDown(hats, { key: 'Enter' });
    await waitFor(() =>
      expect(posts(api.calls)).toEqual([
        'POST /plugins/drops/config {"view":"home","set":[{"path":["ads","hats","weight"],"value":5}]}',
      ])
    );
    // Its value read again once written.
    await waitFor(() =>
      expect(api.calls.filter((c) => c === 'GET /plugins/drops/config').length).toBe(2)
    );
    // Unchanged, or no number: nothing written.
    fireEvent.blur(hats);
    const boots = within(table).getByLabelText('ads.boots.weight');
    fireEvent.change(boots, { target: { value: 'x' } });
    fireEvent.blur(boots);
    expect(await within(table).findByText('expected a number')).toBeDefined();
    // A choice writes at once.
    fireEvent.change(within(table).getByLabelText('ads.boots.state'), {
      target: { value: 'off' },
    });
    await waitFor(() => expect(posts(api.calls)).toHaveLength(2));
    expect(posts(api.calls)[1]).toContain('"path":["ads","boots","state"],"value":"off"');
  });

  it('keeps what the owner types in a cell while its write is out and read back', async () => {
    const api = serve();
    render(<ViewPage loggedOut={() => {}} section="drops" />);
    const table = await screen.findByRole('table', { name: 'Categories' });
    const hats = (await within(table).findByLabelText('ads.hats.weight')) as HTMLInputElement;
    await waitFor(() => expect(hats.value).toBe('2'));
    fireEvent.change(hats, { target: { value: '5' } });
    fireEvent.keyDown(hats, { key: 'Enter' });
    expect(hats.disabled).toBe(true);
    // Typed while the write is out and its config read back: kept, not put back to the node's.
    fireEvent.change(hats, { target: { value: '7' } });
    await waitFor(() => expect(hats.disabled).toBe(false));
    expect(api.calls.filter((c) => c === 'GET /plugins/drops/config')).toHaveLength(2);
    expect(hats.value).toBe('7');
    fireEvent.keyDown(hats, { key: 'Enter' });
    await waitFor(() => expect(posts(api.calls)).toHaveLength(2));
    expect(posts(api.calls)[1]).toContain('"path":["ads","hats","weight"],"value":7');
    // Saved and read back: the field follows the node again.
    await waitFor(() => expect(hats.disabled).toBe(false));
    expect(hats.value).toBe('7');
  });

  it('writes a form’s changed paths at once, and says why a write is refused', async () => {
    const api = serve((body) =>
      JSON.stringify(body).includes('note')
        ? [403, { error: 'config note of drops is not live' }]
        : [200, { saved: true }]
    );
    render(<ViewPage loggedOut={() => {}} section="drops" />);
    const form = await screen.findByRole('form', { name: 'Pausing' });
    const save = within(form).getByRole('button', { name: 'Save' });
    fireEvent.click(save);
    expect(await within(form).findByText('Nothing changed.')).toBeDefined();
    fireEvent.click(within(form).getByRole('checkbox'));
    fireEvent.click(save);
    // Typed while the write is out and its config read back: kept, not put back to the node's.
    const note = within(form).getByRole('textbox') as HTMLInputElement;
    fireEvent.change(note, { target: { value: 'hi' } });
    expect(await within(form).findByText('Saved pause.')).toBeDefined();
    expect(posts(api.calls)).toEqual([
      'POST /plugins/drops/config {"view":"home","set":[{"path":["pause"],"value":true}]}',
    ]);
    expect(note.value).toBe('hi');
    expect((within(form).getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    fireEvent.click(save);
    expect(await within(form).findByText('config note of drops is not live')).toBeDefined();
  });

  it('shows a text of several lines whole, and writes its breaks as typed (D245)', async () => {
    const api = serve();
    render(<ViewPage loggedOut={() => {}} section="drops" />);
    const table = await screen.findByRole('table', { name: 'Categories' });
    const hats = (await within(table).findByLabelText('ads.hats.caption')) as HTMLTextAreaElement;
    await waitFor(() => expect(hats.value).toBe('Hats\nfor all'));
    expect(hats.tagName).toBe('TEXTAREA');
    // Enter is a break, and leaves nothing written; Ctrl+Enter writes.
    fireEvent.change(hats, { target: { value: 'Hats\nfor all\n<b>new</b>' } });
    fireEvent.keyDown(hats, { key: 'Enter' });
    expect(posts(api.calls)).toEqual([]);
    fireEvent.keyDown(hats, { key: 'Enter', ctrlKey: true });
    await waitFor(() =>
      expect(posts(api.calls)).toEqual([
        'POST /plugins/drops/config {"view":"home","set":[{"path":["ads","hats","caption"],"value":"Hats\\nfor all\\n<b>new</b>"}]}',
      ])
    );
    // A text its schema calls long (`.meta({ long: true })`): a box of several lines in a form.
    const form = screen.getByRole('form', { name: 'Pausing' });
    const note = within(form).getByLabelText('note') as HTMLTextAreaElement;
    expect(note.tagName).toBe('TEXTAREA');
    expect(note.className).toBe('long');
    fireEvent.change(note, { target: { value: 'line one\n\nline two' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posts(api.calls)).toHaveLength(2));
    expect(posts(api.calls)[1]).toBe(
      'POST /plugins/drops/config {"view":"home","set":[{"path":["note"],"value":"line one\\n\\nline two"}]}'
    );
  });

  it('reads the node’s config again as it hears the node change', async () => {
    const api = serve();
    render(<ViewPage loggedOut={() => {}} section="drops" />);
    await screen.findByRole('table', { name: 'Categories' });
    const reads = () => api.calls.filter((c) => c === 'GET /plugins/drops/config').length;
    await waitFor(() => expect(reads()).toBe(1));
    api.streams[0]?.change(['drops']);
    await waitFor(() => expect(reads()).toBe(2));
  });
});

describe('a config field’s helpers (D205)', () => {
  it('fills in its parts, or waits for one', () => {
    expect(configPath('ads.{$row.id}.weight', { id: 'hats' }, undefined)).toEqual([
      'ads',
      'hats',
      'weight',
    ]);
    expect(configPath('ads.{$selector}', undefined, 'boots')).toEqual(['ads', 'boots']);
    expect(configPath('ads.{$selector}', undefined, undefined)).toBeUndefined();
    expect(configPath('n.{$row}', 3, undefined)).toEqual(['n', '3']);
  });

  it('finds a path’s schema and value, a default where none is set', () => {
    const schema = {
      anyOf: [
        { type: 'null' },
        { type: 'object', properties: { a: { type: 'number', default: 4 } } },
      ],
    };
    expect(configSchemaOf(schema, ['a'])).toEqual({ type: 'number', default: 4 });
    expect(configSchemaOf(schema, ['b'])).toBeUndefined();
    expect(configValue(undefined, schema, ['a'])).toBe(4);
    expect(configValue({ a: [1] }, schema, ['a', 'b'])).toBeUndefined();
  });

  it('names the inputs whose config a view edits, on every tab and drawer', () => {
    expect([
      ...configInputs([
        {
          show: 'tabs',
          tabs: [
            {
              title: 'A',
              sections: [
                {
                  show: 'grid',
                  sections: [
                    {
                      show: 'table',
                      from: 'a',
                      read: 'r',
                      columns: ['x'],
                      detail: {
                        fields: [{ config: 'x' }],
                        sections: [{ show: 'form', from: 'b', config: ['y'] }],
                      },
                    },
                  ],
                },
              ],
            },
          ],
        },
        { show: 'form', from: 'c', action: 'go' },
      ] as never),
    ]).toEqual(['a', 'b']);
  });
});
