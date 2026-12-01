// @vitest-environment happy-dom
// The zoom tiers (docs/design/graph-editor.md §7, D181): the full card from 0.6, compact from 0.35
// (its icon, its name on a footer, a live number as a chip, an exception as a corner badge), its
// icon alone under it; the map's zoom as --zoom, for what is sized on screen.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { ReactFlowProvider, useStoreApi } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NodeView, PluginControl } from '#src/ui/api.ts';
import { fakeCore } from '#test/fake-core.ts';
import { STOP, VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { GraphPage } from './GraphPage.tsx';
import type { PluginNodeData } from './PluginNode.tsx';
import { nodeHeight, PluginNode } from './PluginNode.tsx';
import { cardState } from './readout.ts';
import { badgeOf, chipOf, tierOf } from './zoom.ts';
import { ZoomScale } from './ZoomScale.tsx';

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  restore();
});

const ACTOR = VIEW.nodes[2] as NodeView;

const live = (state: PluginControl['state'], more: Partial<PluginControl> = {}): PluginControl => ({
  id: ACTOR.id,
  plugin: ACTOR.plugin,
  description: '',
  kinds: ACTOR.kinds,
  state,
  settings: {},
  reads: [],
  actions: [],
  ...more,
});

describe('the tiers', () => {
  it('draws the full card from 0.6, compact from 0.35, its icon alone under it', () => {
    expect([1, 0.6, 0.59, 0.35, 0.34, 0.2].map(tierOf)).toEqual([
      'full',
      'full',
      'compact',
      'compact',
      'icon',
      'icon',
    ]);
  });

  it('badges the worst a card has to say, and a running one not at all', () => {
    const badge = (
      l: PluginControl | undefined,
      o: {
        disabled?: boolean;
        refused?: boolean;
        warned?: boolean;
        login?: boolean;
        files?: 'warning' | 'error';
      } = {}
    ) =>
      badgeOf({
        state: cardState(l, o.disabled === true),
        refused: o.refused === true,
        warned: o.warned === true,
        login: o.login === true,
        files: o.files,
      });
    expect(badge(live('running'))).toBeUndefined();
    expect(badge(live('stopped', { stop: STOP }), { warned: true })).toEqual({
      tone: 'bad',
      icon: 'stopped',
      word: 'stopped',
    });
    expect(badge(live('failed'))).toEqual({ tone: 'bad', icon: 'refused', word: 'failed' });
    expect(badge(live('running'), { refused: true, login: true })).toMatchObject({
      tone: 'bad',
      word: 'the check refuses it',
    });
    expect(badge(live('running'), { warned: true, login: true })).toMatchObject({
      tone: 'warn',
      icon: 'warning',
    });
    // Its files near their limit (D201), before a login.
    expect(badge(live('running'), { files: 'error', login: true })).toEqual({
      tone: 'bad',
      icon: 'refused',
      word: 'its files are full',
    });
    expect(badge(live('running'), { files: 'warning' })).toMatchObject({ tone: 'warn' });
    expect(badge(live('running'), { login: true })).toEqual({
      tone: 'warn',
      icon: 'login',
      word: 'needs login',
    });
    expect(badge(live('disabled'), { disabled: true })).toEqual({
      tone: 'grey',
      icon: 'power',
      word: 'disabled',
    });
    expect(badge(live('running'), { disabled: true })).toEqual({
      tone: 'draft',
      icon: 'clock',
      word: 'Disables on Apply',
    });
  });

  it('chips a number or a countdown, never words', () => {
    expect(chipOf({ value: '4:54', as: 'countdown' })).toBe('4:54');
    expect(chipOf({ value: '312', as: 'number' })).toBe('312');
    expect(chipOf({ value: 'Logged in', as: 'text' })).toBeUndefined();
    expect(chipOf(undefined)).toBeUndefined();
  });
});

/** Sets the map's zoom, from inside its provider. */
let zoomTo: (z: number) => void = () => undefined;
function Zoom() {
  const store = useStoreApi();
  zoomTo = (z) => store.setState({ transform: [0, 0, z] });
  return null;
}

/** A card, as the map draws it at `zoom`. */
function card(view: NodeView, data: Partial<PluginNodeData>, zoom: number): HTMLElement {
  const props = { id: view.id, data: { view, ...data }, selected: false } as unknown as Parameters<
    typeof PluginNode
  >[0];
  render(
    <ReactFlowProvider>
      <Zoom />
      <ZoomScale />
      <PluginNode {...props} />
    </ReactFlowProvider>
  );
  act(() => zoomTo(zoom));
  return screen.getByLabelText(`node ${view.id}`);
}

describe('a card zoomed out', () => {
  const counted = {
    ...ACTOR,
    widget: { show: 'counter' as const, read: 'status', path: 'count', label: 'Turns' },
  };

  it('is compact at 0.5: its icon, its name on a footer, its number as a chip, at its size', () => {
    const c = card(counted, { live: live('running', { widget: { count: 312 } }) }, 0.5);
    expect(c.className).toContain('tier-compact');
    expect(c.className).toContain('with-chip');
    expect(c.style.height).toBe(`${nodeHeight(ACTOR)}px`);
    expect(c.querySelector('.footer')?.textContent).toBe('actor-a');
    expect(within(c).getByTitle('Turns').textContent).toBe('312');
    expect(c.querySelector('.emblem')).not.toBeNull();
    expect(c.querySelector('.corner')).toBeNull();
    // Neither band, screen nor tray; its ports stay, its state in words for a screen reader.
    expect(c.querySelector('.band')).toBeNull();
    expect(c.querySelector('.tray')).toBeNull();
    expect(within(c).getByTestId('port in chat')).toBeDefined();
    expect(c.querySelector('.visually-hidden')?.textContent).toBe('actor, running');
  });

  it('badges an exception on its corner, and draws its icon alone under 0.35', () => {
    const c = card(ACTOR, { live: live('stopped', { stop: STOP }) }, 0.3);
    expect(c.className).toContain('tier-icon');
    expect(c.className).not.toContain('with-chip');
    expect(c.querySelector('.footer')).toBeNull();
    expect(c.querySelector('.corner')?.className).toBe('corner tone-bad');
    expect(c.querySelector('.emblem .icon-stopped')).not.toBeNull();
    expect(c.querySelector('.visually-hidden')?.textContent).toBe('actor, stopped');
  });

  it('is the full card again from 0.6', () => {
    const c = card(ACTOR, { live: live('running') }, 0.6);
    expect(c.className).not.toContain('tier-');
    expect(c.querySelector('.band')).not.toBeNull();
  });
});

describe('the map', () => {
  it('keeps its zoom as --zoom on its element, for what is sized on screen', async () => {
    fakeCore();
    render(<GraphPage loggedOut={vi.fn()} checkAfterMs={0} />);
    await screen.findByLabelText('node actor-a', {}, { timeout: 5000 });
    const map = document.querySelector<HTMLElement>('.react-flow');
    await waitFor(() => expect(Number(map?.style.getPropertyValue('--zoom'))).toBeGreaterThan(0));
  });
});
