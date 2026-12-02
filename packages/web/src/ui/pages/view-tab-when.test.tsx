// @vitest-environment happy-dom
/**
 * A view's tab shown only while an input of the view is bound (docs/bot-os.md D215): a made-up
 * shop's view, whose `Bank` tab waits for its optional `bank` input.
 */
import { describeNodes, parseManifest } from '@megabottron1999/core';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import type { GraphViewData } from '#src/ui/api.ts';
import { fakeApi } from '#test/fake-api.ts';
import { PORT_TYPES } from '#test/graph-view.ts';
import { asksOf, shownTabs, ViewPage } from './ViewPage.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const reader = (id: string) =>
  parseManifest({
    id,
    kinds: ['state'],
    description: id,
    interface: { state: { items: { help: 'Its items', output: z.array(z.string()) } } },
  });

const view = parseManifest({
  id: 'shop-view',
  kinds: ['view'],
  description: 'the shop',
  inputs: {
    shop: { type: 'interface', plugin: 'shop', optional: true },
    bank: { type: 'interface', plugin: 'bank', optional: true },
  },
  view: {
    title: 'Shop',
    sections: [
      {
        show: 'tabs',
        tabs: [
          { title: 'Shop', sections: [{ show: 'list', from: 'shop', read: 'items' }] },
          {
            title: 'Bank',
            when: { bound: 'bank' },
            count: { from: 'bank', read: 'items' },
            sections: [{ show: 'list', from: 'bank', read: 'items' }],
          },
        ],
      },
      {
        show: 'tabs',
        tabs: [
          {
            title: 'Vault',
            when: { bound: 'bank' },
            sections: [{ show: 'list', from: 'bank', read: 'items' }],
          },
        ],
      },
    ],
  },
});

const sections = view.view?.sections ?? [];
const tabsOf = (i: number) => sections[i] as Extract<(typeof sections)[number], { show: 'tabs' }>;

function served(bank: boolean): GraphViewData {
  const graph: GraphViewData['graph'] = {
    version: 2,
    nodes: [
      { id: 'shop', plugin: 'shop' },
      ...(bank ? [{ id: 'bank', plugin: 'bank' }] : []),
      { id: 'home', plugin: 'shop-view', path: 'shop' },
    ],
    edges: [
      { from: 'shop.interface', to: 'home.shop', type: 'interface' },
      ...(bank ? [{ from: 'bank.interface', to: 'home.bank', type: 'interface' as const }] : []),
    ],
  };
  return JSON.parse(
    JSON.stringify({
      graph,
      portTypes: PORT_TYPES,
      nodes: describeNodes(
        [
          { id: 'shop', manifest: reader('shop') },
          ...(bank ? [{ id: 'bank', manifest: reader('bank') }] : []),
          { id: 'home', manifest: view },
        ],
        graph
      ),
    })
  ) as GraphViewData;
}

describe('a view’s tab shown while an input is bound (D215)', () => {
  it('shows a tab, and asks its reads, only while its input is bound', () => {
    expect(shownTabs(tabsOf(0), { shop: 'shop' }).map((t) => t.title)).toEqual(['Shop']);
    expect(shownTabs(tabsOf(0), { shop: 'shop', bank: 'bank' }).map((t) => t.title)).toEqual([
      'Shop',
      'Bank',
    ]);
    // The address names a hidden tab: the first shown is open, and the hidden one's count is not asked.
    const unbound = asksOf(
      sections,
      { bound: { shop: 'shop' }, answers: {}, address: { tab: 'bank' } },
      undefined
    );
    expect(unbound.map((a) => `${a.node}.${a.read}`)).toEqual(['shop.items']);
    const bound = asksOf(
      sections,
      { bound: { shop: 'shop', bank: 'bank' }, answers: {}, address: { tab: 'bank' } },
      undefined
    );
    expect(bound.map((a) => `${a.node}.${a.read}`)).toEqual(['bank.items']);
  });

  it('draws no tab whose input is unwired, and no tabs section whose tabs all wait', async () => {
    fakeApi({
      'GET /graph/view': [200, served(false)],
      'GET /plugins/shop/state/items': [200, ['lantern']],
    });
    render(<ViewPage loggedOut={() => {}} section="shop" />);
    await waitFor(() => expect(screen.getAllByRole('tab')).toHaveLength(1));
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual(['Shop']);
    expect(screen.getAllByRole('tablist')).toHaveLength(1);
    cleanup();
    fakeApi({
      'GET /graph/view': [200, served(true)],
      'GET /plugins/shop/state/items': [200, ['lantern']],
      'GET /plugins/bank/state/items': [200, ['coin']],
    });
    render(<ViewPage loggedOut={() => {}} section="shop" />);
    await waitFor(() => expect(screen.getAllByRole('tablist')).toHaveLength(2));
    expect(screen.getAllByRole('tab').map((t) => t.textContent)).toEqual([
      'Shop',
      expect.stringMatching(/^Bank/u) as unknown as string,
      'Vault',
    ]);
  });
});
