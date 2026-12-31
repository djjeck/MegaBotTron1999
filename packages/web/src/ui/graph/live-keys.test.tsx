// @vitest-environment happy-dom
/**
 * A node's live config keys in the editor (docs/bot-os.md D205, D217): marked in its config form,
 * and its panel saying when Apply puts what changed in force with no restart.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import type { GraphNode, JsonSchema, NodeView } from '#src/ui/api.ts';
import { configChangeKinds, configChanges, isLive, liveMark, liveUnder } from './live-keys.ts';
import { LiveNote, NodeDetails } from './NodeDetails.tsx';
import { SchemaForm } from './SchemaForm.tsx';

afterEach(cleanup);

/** A made-up drops plugin's config: a pause, its ads by category, a name, and its limits. */
const SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    paused: { type: 'boolean' },
    name: { type: 'string' },
    ads: {
      type: 'object',
      additionalProperties: {
        type: 'object',
        properties: { weight: { type: 'number' }, perDay: { type: 'number' } },
      },
    },
    limits: {
      type: 'object',
      properties: { cap: { type: 'number' }, parallel: { type: 'number' } },
    },
    tuning: {
      type: 'object',
      properties: { step: { type: 'number' } },
    },
  },
};
const LIVE = ['paused', 'ads.*.weight', 'limits.cap', 'tuning'];

describe('live keys (D217)', () => {
  it('tells how much of a field its live paths cover, and the paths under it', () => {
    expect(liveMark(LIVE, 'paused')).toBe('all');
    expect(liveMark(LIVE, 'ads')).toBe('some');
    expect(liveMark(LIVE, 'name')).toBeUndefined();
    expect(liveMark(['*'], 'any')).toBe('all');
    expect(liveUnder(LIVE, 'ads')).toEqual(['*.weight']);
    expect(liveUnder(LIVE, 'limits')).toEqual(['cap']);
    expect(liveUnder(LIVE, 'paused')).toEqual([]);
    expect(isLive(LIVE, ['ads', 'hats', 'weight'])).toBe(true);
    expect(isLive(LIVE, ['ads', 'hats', 'perDay'])).toBe(false);
    expect(isLive(LIVE, ['ads'])).toBe(false);
  });

  it('splits what changed of a config by whether it applies live', () => {
    const saved = { paused: false, name: 'shop', ads: { hats: { weight: 1, perDay: 2 } } };
    expect(configChanges(saved, saved)).toEqual([]);
    expect(
      configChangeKinds(
        saved,
        { ...saved, paused: true, ads: { hats: { weight: 3, perDay: 2 } } },
        LIVE
      )
    ).toEqual({ live: ['ads.hats.weight', 'paused'], restart: [] });
    // A category added whole is walked into: its weight live, its perDay not.
    expect(
      configChangeKinds(
        saved,
        { ...saved, ads: { ...saved.ads, boots: { weight: 1, perDay: 1 } } },
        LIVE
      )
    ).toEqual({ live: ['ads.boots.weight'], restart: ['ads.boots.perDay'] });
    // A list, or a value of another shape, compared whole.
    expect(configChanges({ tags: ['a'] }, { tags: ['b'] })).toEqual(['tags']);
    expect(configChanges({ ads: 1 }, { ads: { hats: {} } })).toEqual(['ads']);
    expect(configChanges({ ads: {} }, undefined)).toEqual(['ads']);
    expect(configChangeKinds(undefined, { name: 'x' }, LIVE)).toEqual({
      live: [],
      restart: ['name'],
    });
  });

  it('marks each field its live paths cover in the config form, and those partly covered', () => {
    render(
      <SchemaForm
        legend="config"
        schema={SCHEMA}
        value={{ ads: { hats: { weight: 1 } } }}
        onChange={() => {}}
        live={LIVE}
      />
    );
    const marks = screen.getAllByText(/live$/u);
    const named = (m: HTMLElement): string =>
      `${m.parentElement?.querySelector('code')?.textContent ?? ''}… ${m.textContent ?? ''}`;
    expect(marks.map(named)).toEqual([
      'paused… live',
      'ads… partly live',
      'cap… live',
      'step… live',
    ]);
    expect(screen.getByText('partly live').getAttribute('title')).toBe(
      'Partly applies with no restart: *.weight'
    );
    expect(screen.getAllByText('live', { selector: '.live-key' })).toHaveLength(3);
  });

  it('marks nothing without live paths', () => {
    render(<SchemaForm legend="config" schema={SCHEMA} value={{}} />);
    expect(screen.queryByText(/live$/u)).toBeNull();
  });

  it('says Apply needs no restart when only live keys changed, and which keys restart it', () => {
    const saved = { paused: false, name: 'shop' };
    const { rerender } = render(<LiveNote live={LIVE} saved={saved} draft={saved} />);
    expect(screen.queryByRole('note')).toBeNull();
    rerender(<LiveNote live={LIVE} saved={saved} draft={{ ...saved, paused: true }} />);
    expect(screen.getByRole('note').textContent).toBe(
      'Only live keys changed (paused): Apply puts them in force with no restart.'
    );
    rerender(<LiveNote live={LIVE} saved={saved} draft={{ paused: true, name: 'mall' }} />);
    expect(screen.getByRole('note').textContent).toBe(
      'Apply restarts the instance: name does not apply live.'
    );
    rerender(<LiveNote live={LIVE} saved={saved} draft={{ name: 'mall', tags: ['x'] }} />);
    expect(screen.getByRole('note').textContent).toBe(
      'Apply restarts the instance: name, tags do not apply live.'
    );
    // A plugin with no live key says nothing: every change restarts, as ever.
    rerender(<LiveNote live={[]} saved={saved} draft={{ name: 'mall' }} />);
    expect(screen.queryByRole('note')).toBeNull();
  });

  it('writes only what the owner changed: a first edit of a live key alone needs no restart', () => {
    // Its schema has defaults: a first edit used to write them all, which restarted it (D218).
    const schema: JsonSchema = {
      type: 'object',
      properties: {
        paused: { type: 'boolean', default: false },
        name: { type: 'string', default: 'shop' },
        limits: {
          type: 'object',
          default: {},
          properties: { cap: { type: 'number', default: 5 } },
        },
      },
    };
    const view: NodeView = {
      id: 'drops',
      plugin: 'drops',
      description: 'Drops',
      kinds: [],
      configSchema: schema,
      configLive: ['paused', 'limits.cap'],
      inputs: {},
      outputs: {},
      interface: { reads: [], actions: [], commands: [] },
      events: [],
    };
    const saved: GraphNode = { id: 'drops', plugin: 'drops', config: {} };
    const written: unknown[] = [];
    function Panel() {
      const [node, setNode] = useState(saved);
      return (
        <NodeDetails
          node={node}
          view={view}
          saved={saved}
          problems={[]}
          configErrors={{}}
          settingErrors={{}}
          groups={[]}
          change={(change) => {
            written.push(change.config);
            setNode((n) => ({ ...n, ...change }));
          }}
          remove={() => {}}
          close={() => {}}
          kill={() => {}}
          cleared={false}
          clearStop={() => {}}
        />
      );
    }
    render(<Panel />);
    // The defaults are shown, not written.
    expect((screen.getByLabelText('name') as HTMLInputElement).value).toBe('shop');
    fireEvent.click(screen.getByLabelText('paused'));
    expect(written.at(-1)).toEqual({ paused: true });
    expect(screen.getByRole('note').textContent).toBe(
      'Only live keys changed (paused): Apply puts them in force with no restart.'
    );
    fireEvent.change(screen.getByLabelText('cap'), { target: { value: '7' } });
    expect(written.at(-1)).toEqual({ paused: true, limits: { cap: 7 } });
    expect(screen.getByRole('note').textContent).toBe(
      'Only live keys changed (limits.cap, paused): Apply puts them in force with no restart.'
    );
    // A key the owner sets is written, and restarts it.
    fireEvent.change(screen.getByLabelText('name'), { target: { value: 'mall' } });
    expect(written.at(-1)).toEqual({ paused: true, limits: { cap: 7 }, name: 'mall' });
    expect(screen.getByRole('note').textContent).toBe(
      'Apply restarts the instance: name does not apply live.'
    );
    // Cleared, a field's key is taken out: its default applies again.
    fireEvent.change(screen.getByLabelText('name'), { target: { value: '' } });
    fireEvent.blur(screen.getByLabelText('name'));
    expect(written.at(-1)).toEqual({ paused: true, limits: { cap: 7 } });
  }, 15_000);
});
