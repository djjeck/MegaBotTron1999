// @vitest-environment happy-dom
/**
 * Add a node's form (#97): the plugin's tile and kind, its module, and the instance, fresh or kept,
 * with how many are kept and free.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvailablePlugin } from '#src/ui/api.ts';
import { AddNode } from './AddNode.tsx';

afterEach(cleanup);

const WANDERER: AvailablePlugin = {
  id: 'wanderer',
  plugin: 'wanderer',
  description: 'Walks a made-up map',
  kinds: ['actor'],
  module: 'quest',
  inputs: {},
  outputs: {},
  interface: { reads: [], actions: [], commands: [] },
  secrets: [],
  configSecrets: [],
  events: [],
};

const form = (instances: { id: string; plugin: string; used: boolean }[], used: string[] = []) => {
  const add = vi.fn();
  render(
    <AddNode
      plugin={WANDERER}
      nodes={new Set()}
      usedInstances={new Set(used)}
      instances={instances.map((i) => ({ ...i, created: 0 }))}
      add={add}
      cancel={vi.fn()}
    />
  );
  return add;
};

describe('the form of a node added', () => {
  it('draws its plugin’s tile, kind and module, and offers no kept instance when none is', () => {
    form([]);
    const head = screen.getByRole('heading', { name: 'Add wanderer' }).closest('.panel-head');
    expect(head?.className).toBe('panel-head kind-actor');
    expect(head?.textContent).toContain('actor from module quest');
    const kept = screen.getByRole('radio', { name: /One kept of wanderer/u }) as HTMLInputElement;
    expect(kept.disabled).toBe(true);
    expect(screen.getByText('none kept')).toBeDefined();
  });

  it('takes up a kept one, picked, and goes back to a fresh one', () => {
    const add = form(
      [
        { id: 'w1', plugin: 'wanderer', used: true },
        { id: 'w2', plugin: 'wanderer', used: false },
        { id: 'w3', plugin: 'wanderer', used: false },
      ],
      ['w1']
    );
    expect(screen.getByText('3 kept, 2 free')).toBeDefined();
    fireEvent.click(screen.getByRole('radio', { name: /One kept of wanderer/u }));
    const select = screen.getByLabelText('existing instance') as HTMLSelectElement;
    expect(select.value).toBe('w2');
    fireEvent.change(select, { target: { value: 'w3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add wanderer' }));
    expect(add).toHaveBeenLastCalledWith({ id: 'wanderer', plugin: 'wanderer', instance: 'w3' });
    fireEvent.click(screen.getByRole('radio', { name: /A fresh one/u }));
    fireEvent.click(screen.getByRole('button', { name: 'Add wanderer' }));
    expect(add).toHaveBeenLastCalledWith({
      id: 'wanderer',
      plugin: 'wanderer',
      instance: 'wanderer',
    });
  });

  it('adds one named as a kept instance of its plugin, replacing its old version (D187)', () => {
    const add = form([
      { id: 'wanderer', plugin: 'wanderer', used: false },
      { id: 'roamer', plugin: 'scout', used: false },
    ]);
    // Its id names an instance its plugin kept: it is live, and says it takes that one's place.
    const button = screen.getByRole('button', {
      name: 'Add wanderer, replacing its old version',
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    const note = document.querySelector('.add-problem') as HTMLElement;
    expect(note.className).toBe('add-problem replaces');
    expect(note.textContent).toContain('wanderer replaces that old version of itself');
    fireEvent.click(button);
    expect(add).toHaveBeenLastCalledWith({
      id: 'wanderer',
      plugin: 'wanderer',
      instance: 'wanderer',
    });
    // One of another plugin is still refused: the load would refuse it.
    fireEvent.change(screen.getByLabelText('fresh instance'), { target: { value: 'roamer' } });
    expect(
      screen.getByText('an instance roamer is kept already, of scout: name another')
    ).toBeDefined();
    expect(
      (screen.getByRole('button', { name: 'Add wanderer' }) as HTMLButtonElement).disabled
    ).toBe(true);
  });

  it('says when every one kept is in use', () => {
    form([{ id: 'w1', plugin: 'wanderer', used: true }], ['w1']);
    expect(screen.getByText('1 kept, none free')).toBeDefined();
  });
});
