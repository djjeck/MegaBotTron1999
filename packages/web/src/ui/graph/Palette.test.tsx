// @vitest-environment happy-dom
/**
 * Add a node's list (#97): each plugin drawn in its card kind's colour with its icon and label, the
 * list filtered by typing, Enter adding the one left and Escape closing it.
 */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AvailablePlugin } from '#src/ui/api.ts';
import { filterPlugins, kindLabel, Palette } from './Palette.tsx';

afterEach(cleanup);

/** A made-up plugin, as `GET /available` describes one. */
const plugin = (
  id: string,
  kinds: string[],
  description: string,
  more: Partial<AvailablePlugin> = {}
): AvailablePlugin => ({
  id,
  plugin: id,
  description,
  kinds,
  inputs: {},
  outputs: {},
  interface: { reads: [], actions: [], commands: [] },
  secrets: [],
  configSecrets: [],
  events: [],
  ...more,
});

const CHAT = plugin('chatnet', ['connector'], 'An account on a made-up chat network', {
  outputs: { chat: { type: 'chat-in', label: 'chats in', optional: false } },
});
const MODEL = plugin('oracle', ['connector'], 'Asks a made-up model');
const TABLE = plugin('ledger', ['state'], 'Records, edited in its panel', { icon: 'table' });
const ODD = plugin('wanderer', ['agent'], 'Of a kind with no colour', { module: 'quest' });
const ALL = [CHAT, MODEL, TABLE, ODD];

describe('a plugin in the list', () => {
  it('is labelled by its card kind, a connector by whether it chats', () => {
    expect([CHAT, MODEL, TABLE, ODD].map(kindLabel)).toEqual([
      'chat connector',
      'AI service',
      'state',
      'agent',
    ]);
    expect(kindLabel(plugin('bare', [], 'Of no kind'))).toBe('no kind');
  });

  it('is found by each word of a query, in its id, kind, description or module', () => {
    expect(filterPlugins(ALL, '  ').map((p) => p.id)).toEqual([
      'chatnet',
      'oracle',
      'ledger',
      'wanderer',
    ]);
    expect(filterPlugins(ALL, 'AI').map((p) => p.id)).toEqual(['oracle']);
    expect(filterPlugins(ALL, 'chat connector').map((p) => p.id)).toEqual(['chatnet']);
    expect(filterPlugins(ALL, 'quest').map((p) => p.id)).toEqual(['wanderer']);
    expect(filterPlugins(ALL, 'records panel').map((p) => p.id)).toEqual(['ledger']);
    expect(filterPlugins(ALL, 'nothing like it')).toEqual([]);
  });
});

describe('the list', () => {
  it('draws each plugin in its kind’s colour, with its icon, or grey with its initial', () => {
    render(<Palette plugins={ALL} pick={vi.fn()} close={vi.fn()} />);
    const list = screen.getByLabelText('plugins');
    const button = (name: RegExp): HTMLElement => within(list).getByRole('button', { name });
    expect(button(/^chatnet chat connector/u).className).toBe('plugin kind-chat');
    expect(button(/^oracle AI service/u).className).toBe('plugin kind-ai');
    // Its own icon, in its kind's colour.
    const ledger = button(/^ledger state/u);
    expect(ledger.className).toBe('plugin kind-state');
    expect(ledger.querySelector('.plugin-tile svg')?.getAttribute('class')).toBe('icon icon-table');
    const odd = button(/^wanderer agent/u);
    expect(odd.className).toBe('plugin kind-none');
    expect(odd.querySelector('.plugin-tile')?.textContent).toBe('W');
    expect(odd.title).toBe('Of a kind with no colour');
  });

  it('is filtered as the owner types; Enter adds the one left, and Escape closes it', () => {
    const pick = vi.fn();
    const close = vi.fn();
    render(<Palette plugins={ALL} pick={pick} close={close} />);
    const search = screen.getByLabelText('filter plugins');
    expect(document.activeElement).toBe(search);
    fireEvent.change(search, { target: { value: 'connector' } });
    expect(screen.getAllByRole('button', { name: /connector|service/u })).toHaveLength(2);
    // Two left: Enter picks none.
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(pick).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: 'oracle' } });
    fireEvent.keyDown(search, { key: 'Enter' });
    expect(pick).toHaveBeenCalledWith(MODEL);
    fireEvent.change(search, { target: { value: 'zzz' } });
    expect(screen.getByText('No plugin matches “zzz”.')).toBeDefined();
    // Escape with a filter typed leaves it to the browser, which clears it; then it closes.
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(close).not.toHaveBeenCalled();
    fireEvent.change(search, { target: { value: '' } });
    fireEvent.keyDown(search, { key: 'Escape' });
    expect(close).toHaveBeenCalledOnce();
  });

  it('says so when the instance offers none', () => {
    render(<Palette plugins={[]} pick={vi.fn()} close={vi.fn()} />);
    expect(screen.getByText('This instance offers no plugin.')).toBeDefined();
    expect(screen.queryByLabelText('filter plugins')).toBeNull();
  });
});
