// @vitest-environment happy-dom
/**
 * A view's leaf shown only while its node offers the optional member it reads (docs/bot-os.md
 * D223): a made-up shop's view, whose input marks `state.history` and `actions.restock` optional
 * (D214), bound to a shop that offers them and to an older one that does not.
 */
import { describeNodes, parseManifest } from '@megabottron1999/core';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { GraphViewData, NodeView } from '#src/ui/api.ts';
import { fakeApi } from '#test/fake-api.ts';
import { PORT_TYPES } from '#test/graph-view.ts';
import { asksOf, offeredOf, ViewPage } from './ViewPage.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const shop = (newer: boolean) =>
  parseManifest({
    id: newer ? 'shop' : 'shop-old',
    kinds: ['state'],
    description: 'a shop',
    interface: {
      state: {
        items: { help: 'Its items', output: z.array(z.string()) },
        ...(newer ? { history: { help: 'What it sold', output: z.array(z.string()) } } : {}),
      },
      ...(newer
        ? { actions: { restock: { help: 'Restocks it', input: z.object({ n: z.number() }) } } }
        : {}),
    },
  });

const view = parseManifest({
  id: 'shop-view',
  kinds: ['view'],
  description: 'the shop',
  inputs: {
    shop: {
      type: 'interface',
      members: ['state.items'],
      contract: { 'state.history': { optional: true }, 'actions.restock': { optional: true } },
      optional: true,
    },
  },
  view: {
    title: 'Shop',
    sections: [
      {
        show: 'tabs',
        tabs: [
          {
            title: 'Shop',
            count: { from: 'shop', read: 'history' },
            sections: [
              { show: 'list', from: 'shop', read: 'items', label: 'Items' },
              { show: 'list', from: 'shop', read: 'history', label: 'History' },
              { show: 'form', from: 'shop', action: 'restock', label: 'Restock' },
            ],
          },
        ],
      },
    ],
  },
});

function served(newer: boolean): GraphViewData {
  const plugin = newer ? 'shop' : 'shop-old';
  const graph: GraphViewData['graph'] = {
    version: 2,
    nodes: [
      { id: 'shop', plugin },
      { id: 'home', plugin: 'shop-view', path: 'shop' },
    ],
    edges: [{ from: 'shop.interface', to: 'home.shop', type: 'interface' }],
  };
  return JSON.parse(
    JSON.stringify({
      graph,
      portTypes: PORT_TYPES,
      nodes: describeNodes(
        [
          { id: 'shop', manifest: shop(newer) },
          { id: 'home', manifest: view },
        ],
        graph
      ),
    })
  ) as GraphViewData;
}

const nodesOf = (d: GraphViewData) => new Map(d.nodes.map((n) => [n.id, n] as const));

describe('a view’s leaf of an optional member (D223)', () => {
  it('is offered unless its input marks it optional and its node has it not', () => {
    const older = served(false);
    const home = older.nodes.find((n) => n.id === 'home') as NodeView;
    const offered = offeredOf(home, { shop: 'shop' }, nodesOf(older));
    expect(offered('shop', 'state.items')).toBe(true);
    expect(offered('shop', 'state.history')).toBe(false);
    expect(offered('shop', 'actions.restock')).toBe(false);
    const newer = served(true);
    const both = offeredOf(home, { shop: 'shop' }, nodesOf(newer));
    expect(both('shop', 'state.history')).toBe(true);
    expect(both('shop', 'actions.restock')).toBe(true);
    // Unwired: an optional member is not offered; any other is, the leaf saying it is unwired.
    expect(offeredOf(home, {}, nodesOf(older))('shop', 'state.history')).toBe(false);
    expect(offeredOf(undefined, {}, nodesOf(older))('shop', 'state.history')).toBe(true);
    const sections = view.view?.sections ?? [];
    const asks = (o: typeof offered) =>
      asksOf(sections, { bound: { shop: 'shop' }, answers: {}, address: {}, offered: o }, undefined)
        .map((a) => a.read)
        .sort();
    expect(asks(offered)).toEqual(['items']);
    expect(asks(both)).toEqual(['history', 'items']);
  });

  it('draws no leaf, nor count, its node does not offer', async () => {
    fakeApi({
      'GET /graph/view': [200, served(false)],
      'GET /plugins/shop/state/items': [200, ['lantern']],
    });
    render(<ViewPage loggedOut={() => {}} section="shop" />);
    await screen.findByText('lantern');
    expect(screen.queryByRole('region', { name: 'History' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Restock' })).toBeNull();
    expect(screen.getByRole('tab').textContent).toBe('Shop');
    cleanup();
    fakeApi({
      'GET /graph/view': [200, served(true)],
      'GET /plugins/shop/state/items': [200, ['lantern']],
      'GET /plugins/shop/state/history': [200, ['sold a lamp']],
    });
    render(<ViewPage loggedOut={() => {}} section="shop" />);
    await screen.findByText('sold a lamp');
    await waitFor(() => expect(screen.getByRole('tab').textContent).toBe('Shop1'));
    expect(screen.getByRole('region', { name: 'Restock' })).toBeDefined();
  });
});
