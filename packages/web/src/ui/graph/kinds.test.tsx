// @vitest-environment happy-dom
// A card's kind (D179): its icon and tint, a connector told chat or service by its ports, and only
// the exceptions of its state badged.
import { cleanup, render, screen } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeView, PluginControl } from '#src/ui/api.ts';
import { VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { cardsOf } from './cards.ts';
import { CARD_KINDS, KIND_INFO, kindOf } from './kinds.ts';
import type { PluginNodeData } from './PluginNode.tsx';
import { PluginNode } from './PluginNode.tsx';

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  restore();
});

const [CHAT, PARSER, ACTOR] = VIEW.nodes as [NodeView, NodeView, NodeView];

/** A card, as the map draws it. */
function card(view: NodeView, data: Partial<PluginNodeData> = {}): HTMLElement {
  const props = {
    id: view.id,
    data: { view, portTypes: VIEW.portTypes, ...data },
    selected: false,
  } as unknown as Parameters<typeof PluginNode>[0];
  render(
    <ReactFlowProvider>
      <PluginNode {...props} />
    </ReactFlowProvider>
  );
  return screen.getAllByLabelText(/^node /u).at(-1)!;
}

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

describe('a card’s kind (D179)', () => {
  it('is its first kind; a connector a chat one by its chat ports, else a service one', () => {
    expect(kindOf(ACTOR)).toBe('actor');
    expect(kindOf({ ...ACTOR, kinds: ['state', 'actor'] })).toBe('state');
    expect(kindOf(CHAT)).toBe('chat');
    // Each of a chat connector's two cards, though each has one of its chat ports.
    expect(cardsOf(CHAT).map((c) => kindOf(c.view))).toEqual(['chat', 'chat']);
    expect(kindOf({ ...CHAT, inputs: {}, outputs: {} })).toBe('service');
    expect(kindOf({ ...ACTOR, kinds: [] })).toBeUndefined();
    expect(kindOf({ ...ACTOR, kinds: ['unknown'] })).toBeUndefined();
    // Every kind has its label and its help.
    for (const k of CARD_KINDS) expect(KIND_INFO[k].label.length).toBeGreaterThan(0);
  });

  it('draws its icon and its tint; a connector’s cards each with its side’s icon', () => {
    const actor = card(ACTOR);
    expect(actor.className).toContain('kind-actor');
    expect(screen.getByRole('img', { name: 'actor' })).toBeDefined();
    cleanup();
    const [inCard, outCard] = cardsOf(CHAT);
    card(inCard!.view, { side: 'in' });
    expect(screen.getByRole('img', { name: 'chat connector' })).toBeDefined();
    expect(screen.getByRole('img', { name: 'its chats in' })).toBeDefined();
    cleanup();
    card(outCard!.view, { side: 'out' });
    expect(screen.getByRole('img', { name: 'its messages out' })).toBeDefined();
    cleanup();
    // A plugin of no kind the editor knows: no icon, no tint.
    const none = card({ ...PARSER, kinds: [] });
    expect(none.className).not.toContain('kind-');
    expect(screen.queryByRole('img')).toBeNull();
  });

  it('badges only the exceptions: a running node and a connected account say so to a reader alone', () => {
    const running = card(ACTOR, {
      live: live('running'),
      connection: { state: 'connected', phase: 'connected' },
      drift: { parser: 'parser', read: 9, recent: 0, unread: 3, tripped: false },
    });
    expect(screen.getByText('running').className).toBe('visually-hidden');
    expect(screen.getByText('connected').className).toBe('visually-hidden');
    expect(running.querySelector('.badge')).toBeNull();
    cleanup();
    card(ACTOR, {
      live: live('paused'),
      connection: { state: 'connecting', phase: 'connecting' },
      drift: { parser: 'parser', read: 9, recent: 1, unread: 3, tripped: false },
    });
    expect(screen.getByText('paused').className).toBe('badge paused');
    expect(screen.getByText('connecting').className).toBe('badge connecting');
    expect(screen.getByText('drift 1/3').className).toBe('badge drift');
  });

  it('greys a disabled card’s kind, and keeps its reason; a refused card is ringed, not stopped', () => {
    const off = card(ACTOR, { live: live('running'), disabled: true });
    expect(off.className).toContain('state-disabled');
    expect(screen.getByText('from the next Apply').className).toBe('state-why');
    cleanup();
    const refused = card(ACTOR, { live: live('running'), problems: ['node actor-a: no'] });
    expect(refused.className).toContain('refused');
    expect(refused.className).not.toContain('state-stopped');
    expect(screen.getByText('node actor-a: no').className).toBe('error');
  });
});
