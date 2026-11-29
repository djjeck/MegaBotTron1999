/**
 * The kind a card is drawn as (docs/bot-os.md D179): its node's first declared kind, a connector told
 * apart as a chat one or a service one by its ports, as the core confirms a kind by them. A chat
 * connector carries a chat-in output (its in card) or a chat-out input (its out card); a service
 * connector, whose account has no chat (`chat: false`, D148), neither. Pure, tested apart from React.
 */
import type { NodeView } from '#src/ui/api.ts';

/** The kinds a card is drawn as: the manifest's, its connectors split in two. */
export const CARD_KINDS = [
  'chat',
  'service',
  'parser',
  'actor',
  'state',
  'agent',
  'simulator',
  'view',
  'attention',
] as const;
export type CardKind = (typeof CARD_KINDS)[number];

/** What each kind is called on its card and in the legend, and what it does. */
export const KIND_INFO: Record<CardKind, { label: string; help: string }> = {
  chat: { label: 'chat connector', help: 'an account on a chat network: its chats in and out' },
  service: { label: 'service connector', help: 'an account on a service, with no chat' },
  parser: { label: 'parser', help: "reads a bot's messages into events" },
  actor: { label: 'actor', help: 'acts, by sending' },
  state: {
    label: 'state',
    help: "the graph's data: a game's state, a collection, a script that sends nothing",
  },
  agent: { label: 'agent', help: 'decides, from what it reads' },
  simulator: { label: 'simulator', help: 'plays a game out, for its odds' },
  view: { label: 'view', help: 'a page, of the nodes bound to it' },
  attention: { label: 'person', help: 'a simulated person, whose sittings its players share' },
};

const isKind = (k: string): k is CardKind => (CARD_KINDS as readonly string[]).includes(k);

/** The kind a card is drawn as; none for a plugin that declares no kind the editor knows. */
export function kindOf(view: Pick<NodeView, 'kinds' | 'inputs' | 'outputs'>): CardKind | undefined {
  const first = view.kinds[0];
  if (first === 'connector') {
    const chats =
      Object.values(view.outputs).some((p) => p.type === 'chat-in') ||
      Object.values(view.inputs).some((p) => p.type === 'chat-out');
    return chats ? 'chat' : 'service';
  }
  return first !== undefined && isKind(first) ? first : undefined;
}
