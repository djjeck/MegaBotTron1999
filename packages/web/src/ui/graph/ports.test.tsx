// @vitest-environment happy-dom
// A port's colour (D181, docs/design/graph-editor.md §6): an output its node's, an input the kind it
// needs, a test per rule; events orange; an optional input hollow; the check's ring on a port; its
// name in a tooltip, shown on hover and focus, and its accessible name.
import { cleanup, render, screen, within } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NodeView, PluginControl } from '#src/ui/api.ts';
import { VIEW } from '#test/graph-view.ts';
import { stubReactFlow } from '#test/react-flow.ts';
import type { CardKind } from './kinds.ts';
import type { PluginNodeData } from './PluginNode.tsx';
import { PluginNode } from './PluginNode.tsx';
import { inputNeed, inputTone, outputTone, toneColour } from './ports.ts';

let restore: () => void;
beforeEach(() => {
  restore = stubReactFlow();
});
afterEach(() => {
  cleanup();
  restore();
});

/** The kinds of the plugins offered, by id. */
const KINDS: Record<string, CardKind> = { llm: 'ai', person: 'attention', ledger: 'state' };
const kindOfPlugin = (id: string): CardKind | undefined => KINDS[id];

describe('an input’s colour: the kind it needs', () => {
  it('a chat-in input, a chat connector’s', () => {
    expect(inputTone({ type: 'chat-in' }, kindOfPlugin)).toBe('chat');
  });

  it('a commands input, a chat connector’s', () => {
    expect(inputTone({ type: 'commands' }, kindOfPlugin)).toBe('chat');
  });

  it('an attention input, attention’s', () => {
    expect(inputTone({ type: 'attention' }, kindOfPlugin)).toBe('attention');
  });

  it('an interface input that names the kind it needs, that kind’s (D183)', () => {
    expect(inputTone({ type: 'interface', kind: 'state' }, kindOfPlugin)).toBe('state');
    // A connector's is a chat one's or an AI service's: its kind alone does not say which.
    expect(inputTone({ type: 'interface', kind: 'connector' }, kindOfPlugin)).toBe('grey');
    // Its plugin, named, wins.
    expect(inputTone({ type: 'interface', plugin: 'llm', kind: 'state' }, kindOfPlugin)).toBe('ai');
  });

  it('an interface input that names its plugin, that plugin’s kind', () => {
    expect(inputTone({ type: 'interface', plugin: 'llm' }, kindOfPlugin)).toBe('ai');
    expect(inputTone({ type: 'interface', plugin: 'ledger' }, kindOfPlugin)).toBe('state');
    // A plugin the editor does not know, or of no kind with a colour: any, grey.
    expect(inputTone({ type: 'interface', plugin: 'unknown' }, kindOfPlugin)).toBe('grey');
  });

  it('an interface input by contract, and a connector’s chat-out input, which take any: grey', () => {
    expect(inputTone({ type: 'interface' }, kindOfPlugin)).toBe('grey');
    expect(inputTone({ type: 'chat-out' }, kindOfPlugin)).toBe('grey');
  });

  it('an events input, orange', () => {
    expect(inputTone({ type: 'events' }, kindOfPlugin)).toBe('events');
  });

  it('is said in words: what it needs', () => {
    const label = (k: CardKind) => ({ ai: 'AI service', state: 'state' })[k as 'ai'] ?? k;
    expect(inputNeed('ai', label)).toBe('needs an AI service');
    expect(inputNeed('state', label)).toBe('needs a state');
    expect(inputNeed('grey', label)).toBe('takes any');
    expect(inputNeed('events', label)).toBe('reads events');
  });
});

describe('an output’s colour: its node’s', () => {
  it('its kind’s, grey for a greyed node or one of no kind, events orange', () => {
    expect(outputTone({ type: 'interface' }, 'actor', false)).toBe('actor');
    expect(outputTone({ type: 'chat-out' }, 'actor', true)).toBe('grey');
    expect(outputTone({ type: 'interface' }, undefined, false)).toBe('grey');
    expect(outputTone({ type: 'events' }, 'parser', false)).toBe('events');
    expect(toneColour('actor')).toBe('var(--kind-actor-port)');
    expect(toneColour('grey')).toBe('var(--grey-port)');
    expect(toneColour('events')).toBe('var(--events)');
  });
});

const [, PARSER, ACTOR] = VIEW.nodes as [NodeView, NodeView, NodeView];

function card(view: NodeView, data: Partial<PluginNodeData> = {}): HTMLElement {
  const props = {
    id: view.id,
    data: { view, ...data },
    selected: false,
  } as unknown as Parameters<typeof PluginNode>[0];
  render(
    <ReactFlowProvider>
      <PluginNode {...props} />
    </ReactFlowProvider>
  );
  return screen.getAllByLabelText(/^node /u).at(-1)!;
}

const live = (state: PluginControl['state']): PluginControl => ({
  id: ACTOR.id,
  plugin: ACTOR.plugin,
  description: '',
  kinds: ACTOR.kinds,
  state,
  settings: {},
  reads: [],
  actions: [],
});

describe('a port on its card', () => {
  it('is a disc in its colour, named in a tooltip and to a reader, focusable', () => {
    const c = card(ACTOR, { live: live('running'), inputTones: { parser: 'parser' } });
    const parser = within(c).getByTestId('port in parser');
    expect(parser.className).toContain('tone-parser');
    expect(parser.style.getPropertyValue('--port')).toBe('var(--kind-parser-port)');
    expect(parser.getAttribute('tabindex')).toBe('0');
    expect(parser.getAttribute('aria-label')).toBe('parser: needs a parser');
    const tip = within(parser).getByRole('tooltip');
    expect(parser.getAttribute('aria-describedby')).toBe(tip.id);
    expect(tip.querySelector('.first')?.textContent).toBe('parser · needs a parser');
    // Its outputs in its own kind's colour; events orange, with their bolt.
    const out = within(c).getByTestId('port out chat');
    expect(out.className).toContain('tone-actor');
    expect(out.getAttribute('aria-label')).toBe(`chat: ${ACTOR.outputs['chat']?.label}`);
    const events = within(c).getByTestId('port in game-events');
    expect(events.className).toContain('tone-events');
    expect(events.querySelector('.icon-p-events')).not.toBeNull();
    // Without the plugins' kinds, an interface input is any's.
    cleanup();
    expect(within(card(ACTOR)).getByTestId('port in parser').className).toContain('tone-grey');
  });

  it('an optional input hollow; a greyed node’s outputs grey; the check’s ring on a port', () => {
    const c = card(ACTOR, {
      live: live('inactive'),
      portProblems: { parser: ['not bound'] },
      portWarnings: { chat: ['reads no chat'] },
    });
    expect(within(c).getByTestId('port in game-events').className).toContain('optional');
    expect(within(c).getByTestId('port out chat').className).toContain('tone-grey');
    const refused = within(c).getByTestId('port in parser');
    expect(refused.className).toContain('refused');
    expect(within(refused).getByRole('tooltip').textContent).toContain('refused: not bound');
    expect(within(c).getByTestId('port in chat').className).toContain('warned');
    cleanup();
    // A parser's outputs: its events orange, its interface the parser's.
    const p = card(PARSER, { live: live('running') });
    expect(within(p).getByTestId('port out events').className).toContain('tone-events');
  });
});
