// @vitest-environment happy-dom
// A card drawn by its kind (D179, D181): its colour family and its icon, a connector told chat or AI
// service by its ports, a plugin's own icon; and every state of docs/design/img/states-*.png, each
// from a fixture: its look, its pill (for an exception only, D180), its screen, its tab and its ring.
import { cleanup, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeView, PluginControl } from '#src/ui/api.ts';
import { VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import { cardsOf } from './cards.ts';
import { CARD_KINDS, iconOf, KIND_INFO, kindOf } from './kinds.ts';
import type { PluginNodeData } from './PluginNode.tsx';
import { nodeHeight, PluginNode } from './PluginNode.tsx';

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
function card(view: NodeView, data: Partial<PluginNodeData> = {}, selected = false): HTMLElement {
  const props = {
    id: view.id,
    data: { view, portTypes: VIEW.portTypes, ...data },
    selected,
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

/** A card's screen, its text in order. */
const screenOf = (c: HTMLElement): string =>
  within(c).getByRole('group', { name: 'its screen' }).textContent ?? '';

const pillOf = (c: HTMLElement): string | undefined =>
  c.querySelector('.pill')?.textContent ?? undefined;

const tabOf = (c: HTMLElement): string | undefined =>
  c.querySelector('.tab')?.textContent ?? undefined;

describe('a card’s kind (D179, D181)', () => {
  it('is its first kind; a connector a chat one by its chat ports, else an AI service', () => {
    expect(kindOf(ACTOR)).toBe('actor');
    expect(kindOf({ ...ACTOR, kinds: ['state', 'actor'] })).toBe('state');
    expect(kindOf(CHAT)).toBe('chat');
    // Each of a chat connector's two cards, though each has one of its chat ports.
    expect(cardsOf(CHAT).map((c) => kindOf(c.view))).toEqual(['chat', 'chat']);
    expect(kindOf({ ...CHAT, inputs: {}, outputs: {} })).toBe('ai');
    // A kind no plugin declares yet has no colour, as none has.
    expect(kindOf({ ...ACTOR, kinds: ['agent'] })).toBeUndefined();
    expect(kindOf({ ...ACTOR, kinds: [] })).toBeUndefined();
    for (const k of CARD_KINDS) expect(KIND_INFO[k].label.length).toBeGreaterThan(0);
  });

  it('is drawn with its plugin’s icon if the editor knows it, else its kind’s', () => {
    expect(iconOf(ACTOR)).toBe('run');
    expect(iconOf({ ...ACTOR, icon: 'bell' })).toBe('bell');
    expect(iconOf({ ...ACTOR, icon: 'no-such-icon' })).toBe('run');
    expect(iconOf({ ...ACTOR, kinds: ['state'], icon: 'table' })).toBe('table');
    expect(iconOf({ ...ACTOR, kinds: [], icon: 'table' })).toBeUndefined();
  });

  it('is drawn with the icon its running node’s status names, which falls back as its plugin’s does (D249)', () => {
    const person = { ...ACTOR, kinds: ['attention'] };
    expect(iconOf(person)).toBe('eye');
    expect(iconOf(person, { icon: 'eye-closed' })).toBe('eye-closed');
    expect(iconOf({ ...person, icon: 'bell' }, { icon: 'eye-closed' })).toBe('eye-closed');
    // A name it does not know, or none: its plugin's own, else its kind's.
    expect(iconOf({ ...person, icon: 'bell' }, { icon: 'no-such-icon' })).toBe('bell');
    expect(iconOf(person, { icon: 'no-such-icon' })).toBe('eye');
    for (const status of [{ icon: 7 }, {}, 'eye-closed', null, undefined])
      expect(iconOf(person, status)).toBe('eye');
    // On its card, its band and its art: a closed eye while no sitting is alert, an open one while
    // one is; not running, its kind's.
    const closed = card(person, { live: live('running', { status: { icon: 'eye-closed' } }) });
    expect(closed.querySelector('.band .icon-eye-closed')).not.toBeNull();
    expect(closed.querySelector('.art .icon-eye-closed')).not.toBeNull();
    expect(closed.querySelector('.icon-eye')).toBeNull();
    cleanup();
    const open = card(person, { live: live('running', { status: { icon: 'eye' } }) });
    expect(open.querySelector('.band .icon-eye')).not.toBeNull();
    expect(open.querySelector('.art .icon-eye')).not.toBeNull();
    cleanup();
    const off = card(person, {
      live: live('disabled', { status: { icon: 'eye-closed' } }),
      disabled: true,
    });
    expect(off.querySelector('.art .icon-eye')).not.toBeNull();
    expect(off.querySelector('.icon-eye-closed')).toBeNull();
  });

  it('draws its colour, its icon on its band and as art; a connector’s cards each with its side', () => {
    const actor = card({ ...ACTOR, icon: 'bell' });
    expect(actor.className).toContain('kind-actor');
    expect(actor.querySelector('.band .icon-bell')).not.toBeNull();
    expect(actor.querySelector('.art .icon-bell')).not.toBeNull();
    expect(actor.querySelector('.art')?.getAttribute('aria-hidden')).toBe('true');
    // The kind said in words, the icons being decoration.
    expect(within(actor).getByText('actor', { selector: '.visually-hidden' })).toBeDefined();
    cleanup();
    const [inCard, outCard] = cardsOf(CHAT);
    card(inCard!.view, { side: 'in' });
    expect(screen.getByText('chat connector', { selector: '.visually-hidden' })).toBeDefined();
    expect(screen.getByRole('img', { name: 'its chats in' })).toBeDefined();
    cleanup();
    card(outCard!.view, { side: 'out' });
    expect(screen.getByRole('img', { name: 'its messages out' })).toBeDefined();
    cleanup();
    // A plugin of no kind with a colour: grey, no art.
    const none = card({ ...PARSER, kinds: [] });
    expect(none.className).toContain('kind-none');
    expect(none.querySelector('.art')).toBeNull();
  });

  it('is as tall in every state: its head, a row per port on its fuller side, its tray', () => {
    const rows = Math.max(Object.keys(ACTOR.inputs).length, Object.keys(ACTOR.outputs).length);
    const height = 104 + 22 * rows + 44;
    expect(nodeHeight(ACTOR)).toBe(height);
    for (const data of [{}, { live: live('running') }, { disabled: true }, { problems: ['no'] }]) {
      expect(card(ACTOR, data).style.height).toBe(`${height}px`);
      cleanup();
    }
  });
});

describe('a card’s states (D64, D180, D181; docs/design/img/states-light.png)', () => {
  it('running: no pill, its readout, said to a reader alone', () => {
    const c = card(ACTOR, {
      live: live('running', { summary: '7 notices sent' }),
      connection: { state: 'connected', phase: 'connected' },
    });
    expect(c.className).toContain('look-kind');
    expect(pillOf(c)).toBeUndefined();
    expect(tabOf(c)).toBeUndefined();
    expect(within(c).getByText('running, connected').className).toBe('visually-hidden');
    expect(screenOf(c)).toBe('7 notices sent');
  });

  it('needs login: an amber pill, the account not signed in', () => {
    const c = card(CHAT, {
      live: live('running'),
      connection: { state: 'connected', phase: 'needs login', detail: 'session ended' },
    });
    expect(pillOf(c)).toBe('Needs login');
    expect(c.querySelector('.pill')?.className).toBe('pill tone-warn');
    expect(screenOf(c)).toBe('AccountNot signed insession ended');
  });

  it('disabled: grey, dashed, off; disables on Apply: its readout, the draft’s ring and tab', () => {
    const off = card(ACTOR, { live: live('disabled'), disabled: true });
    expect(off.className).toContain('look-grey');
    expect(off.className).toContain('state-disabled');
    expect(off.getAttribute('aria-disabled')).toBe('true');
    expect(pillOf(off)).toBe('Disabled');
    expect(screenOf(off)).toBe('OffKept, not runningits config and edges kept');
    cleanup();
    const going = card(ACTOR, { live: live('running', { summary: '7' }), disabled: true });
    expect(going.className).toContain('look-kind');
    expect(going.className).toContain('draft');
    expect(tabOf(going)).toBe('Disables on Apply');
    expect(pillOf(going)).toBeUndefined();
    expect(screenOf(going)).toBe('7');
    cleanup();
    // Disabled while running, enabled in the draft: off now, on at the next Apply.
    const back = card(ACTOR, { live: live('disabled') });
    expect(back.className).toContain('look-grey');
    expect(tabOf(back)).toBe('Enables on Apply');
  });

  it('inactive: grey, waiting on the node it needs', () => {
    const c = card(ACTOR, { live: live('inactive', { reason: 'needs llm (stopped)' }) });
    expect(c.className).toContain('look-grey');
    expect(pillOf(c)).toBe('Inactive');
    expect(screenOf(c)).toBe('Waiting onllmllm is stopped');
    cleanup();
    const odd = card(ACTOR, { live: live('inactive', { reason: 'something else' }) });
    expect(screenOf(odd)).toBe('Waiting ona node it needssomething else');
  });

  it('stopped: a red band and border, its stop on its screen; its stop cleared: dashed, ringed', () => {
    const stop = {
      reason: '5 sends / 10 s',
      time: '2026-11-16T17:52:00Z',
      source: 'safety' as const,
    };
    const c = card(ACTOR, { live: live('stopped', { stop }) });
    expect(c.className).toContain('look-halted');
    expect(c.querySelector('.band .icon-stopped')).not.toBeNull();
    expect(pillOf(c)).toBe('Stopped');
    expect(c.querySelector('.pill')?.className).toBe('pill tone-bad');
    expect(screenOf(c)).toBe('Safety stop5 sends / 10 s17:52 UTC · by the core');
    cleanup();
    const cleared = card(ACTOR, { live: live('stopped', { stop }), cleared: true });
    expect(cleared.className).toContain('state-cleared');
    expect(cleared.className).toContain('draft');
    expect(tabOf(cleared)).toBe('Stop clears on Apply');
    cleanup();
    const owner = card(ACTOR, {
      live: live('stopped', { stop: { ...stop, source: 'owner', time: 'whenever' } }),
    });
    expect(screenOf(owner)).toBe('Stopped by the owner5 sends / 10 sby the owner');
  });

  it('failed, or failed to load: red, its error on its screen', () => {
    const c = card(ACTOR, { live: live('failed', { reason: 'TypeError: no id' }) });
    expect(c.className).toContain('look-halted');
    expect(c.querySelector('.band .icon-refused')).not.toBeNull();
    expect(pillOf(c)).toBe('Failed');
    expect(within(c).getByText('TypeError: no id').className).toBe('value error');
    expect(screenOf(c)).toBe('ErrorTypeError: no id');
  });

  it('loading: its pill, a skeleton on its screen', () => {
    const c = card(ACTOR, { live: live('loading') });
    expect(pillOf(c)).toBe('Loading');
    expect(c.querySelectorAll('.screen .skeleton')).toHaveLength(3);
  });

  it('added, not applied: the draft’s hatch, ring and tab', () => {
    const c = card(ACTOR);
    expect(c.className).toContain('added');
    expect(c.className).toContain('draft');
    expect(tabOf(c)).toBe('New: starts on Apply');
    expect(screenOf(c)).toBe('Not runningAddedstarts on Apply');
  });

  it('the check’s warning and refusal: a ring and its screen’s last line; a refusal blocks Apply', () => {
    const warned = card(ACTOR, {
      live: live('running', { summary: '4:54' }),
      warnings: ['attention is bound to no player'],
    });
    expect(warned.className).toContain('warned');
    expect(within(warned).getByText('attention is bound to no player').className).toBe('warning');
    expect(tabOf(warned)).toBeUndefined();
    cleanup();
    const refused = card(ACTOR, {
      live: live('running'),
      problems: ['chat sends to no connector', 'and more'],
      warnings: ['a warning too'],
    });
    expect(refused.className).toContain('refused');
    expect(refused.className).not.toContain('warned');
    expect(refused.className).not.toContain('state-stopped');
    expect(within(refused).getByText('chat sends to no connector').getAttribute('title')).toBe(
      'chat sends to no connector\nand more'
    );
    expect(tabOf(refused)).toBe('Blocks Apply');
    expect(refused.querySelector('.tab')?.className).toBe('tab tone-bad');
  });

  it('selected: a solid ring, which wins over every other', () => {
    const c = card(ACTOR, { problems: ['no'] }, true);
    expect(c.className).toContain('selected');
    expect(c.className).not.toContain(' refused');
    cleanup();
    const twin = card(ACTOR, { twinSelected: true });
    expect(twin.className).toContain('selected');
    expect(twin.className).not.toContain('draft');
  });

  it('on its way, or paused: says so, its readout kept; drift, while recent, in its pill', () => {
    const c = card(ACTOR, {
      live: live('paused', { summary: 'held' }),
      drift: { parser: 'parser', read: 9, recent: 1, unread: 3, tripped: false },
    });
    expect(pillOf(c)).toBe('paused');
    expect(screenOf(c)).toBe('held');
    cleanup();
    const drifting = card(PARSER, {
      live: live('running'),
      drift: { parser: 'parser', read: 9, recent: 1, unread: 3, tripped: false },
    });
    expect(pillOf(drifting)).toBe('drift 1/3');
    cleanup();
    const quiet = card(PARSER, {
      live: live('running'),
      drift: { parser: 'parser', read: 9, recent: 0, unread: 3, tripped: false },
    });
    expect(pillOf(quiet)).toBeUndefined();
    cleanup();
    const connecting = card(CHAT, {
      live: live('running'),
      connection: { state: 'connecting', phase: 'connecting' },
    });
    expect(pillOf(connecting)).toBe('connecting');
    expect(connecting.querySelector('.pill')?.className).toBe('pill tone-neutral');
  });

  it('its files near their limit (D201): amber from 85 %, red from 95 %, with what they take', () => {
    const MB = 2 ** 20;
    const files = (used: number, limit = 256 * MB) => ({ used, limit, default: 256 * MB });
    const line = (c: HTMLElement) => c.querySelector('.screen .warning, .screen .error');
    const low = card(ACTOR, { live: live('running', { files: files(200 * MB) }) });
    expect(pillOf(low)).toBeUndefined();
    cleanup();
    const near = card(ACTOR, { live: live('running', { files: files(241 * MB) }) });
    expect(pillOf(near)).toBe('241 / 256 MB');
    expect(near.querySelector('.pill')?.className).toBe('pill tone-warn');
    expect(line(near)?.className).toBe('warning');
    expect(line(near)?.textContent).toContain('files 241 / 256 MB');
    cleanup();
    const full = card(ACTOR, { live: live('running', { files: files(9.7 * MB, 10 * MB) }) });
    expect(pillOf(full)).toBe('9.7 / 10 MB');
    expect(full.querySelector('.pill')?.className).toBe('pill tone-bad');
    expect(line(full)?.className).toBe('error');
    cleanup();
    // The check's warning keeps the screen's line; the pill still says it.
    const warned = card(ACTOR, {
      live: live('running', { files: files(250 * MB) }),
      warnings: ['a warning'],
    });
    expect(line(warned)?.textContent).toContain('a warning');
    expect(pillOf(warned)).toBe('250 / 256 MB');
  });
});
