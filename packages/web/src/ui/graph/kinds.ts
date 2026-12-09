/**
 * The kind a card is drawn as (docs/bot-os.md D179, D181; docs/design/graph-editor.md §2): its
 * node's first declared kind, a connector told apart as a chat one or an AI service by its ports, as
 * the core confirms a kind by them. A chat connector carries a chat-in output (its in card) or a
 * chat-out input (its out card); a service connector, whose account has no chat (`chat: false`,
 * D148), neither: today every one is an AI service. Seven kinds have a colour family and an icon; a
 * node of another (`agent`, `simulator`, which no plugin declares yet) or of none is drawn grey, with
 * no art. A plugin may name its own icon (its manifest's `icon`), drawn in its kind's colour, and
 * its running node's status one in its place (its `icon`, an attention's closed eye, D249). Pure,
 * tested apart from React.
 */
import type { NodeView } from '#src/ui/api.ts';
import type { IconName } from './Icon.tsx';
import { isIconName } from './Icon.tsx';

/** The kinds a card is drawn as, in the legend's order. */
export const CARD_KINDS = ['attention', 'chat', 'ai', 'parser', 'state', 'actor', 'view'] as const;
export type CardKind = (typeof CARD_KINDS)[number];

/** What each kind is called on its card and in the legend, what it does, and its icon. */
export const KIND_INFO: Record<CardKind, { label: string; help: string; icon: IconName }> = {
  attention: {
    label: 'attention',
    help: 'a simulated person, whose sittings its players share',
    icon: 'eye',
  },
  chat: {
    label: 'chat connector',
    help: 'an account on a chat network: its chats in and out',
    icon: 'chat',
  },
  ai: { label: 'AI service', help: 'an account on an AI service, with no chat', icon: 'sparkle' },
  parser: { label: 'parser', help: "reads a bot's messages into events", icon: 'book' },
  state: {
    label: 'state',
    help: "the graph's data: a game's state, a collection, a script that sends nothing",
    icon: 'disk',
  },
  actor: { label: 'actor', help: 'acts, by sending', icon: 'run' },
  view: { label: 'view', help: 'a page, of the nodes bound to it', icon: 'web' },
};

const isKind = (k: string): k is CardKind => (CARD_KINDS as readonly string[]).includes(k);

/** The kind a card is drawn as; none for a plugin that declares no kind with a colour. */
export function kindOf(view: Pick<NodeView, 'kinds' | 'inputs' | 'outputs'>): CardKind | undefined {
  const first = view.kinds[0];
  if (first === 'connector') {
    const chats =
      Object.values(view.outputs).some((p) => p.type === 'chat-in') ||
      Object.values(view.inputs).some((p) => p.type === 'chat-out');
    return chats ? 'chat' : 'ai';
  }
  return first !== undefined && isKind(first) ? first : undefined;
}

/** The icon a node's live status names (D249): its `icon`, a string, if it has one. */
function statusIcon(status: unknown): string | undefined {
  if (typeof status !== 'object' || status === null) return undefined;
  const icon = (status as { icon?: unknown }).icon;
  return typeof icon === 'string' ? icon : undefined;
}

/**
 * The icon a card is drawn with: the one its running node's status names (D249), else its plugin's
 * own, each if the editor knows it, else its kind's.
 */
export function iconOf(
  view: Pick<NodeView, 'kinds' | 'inputs' | 'outputs' | 'icon'>,
  status?: unknown
): IconName | undefined {
  const kind = kindOf(view);
  if (kind === undefined) return undefined;
  const named = [statusIcon(status), view.icon].find((n) => n !== undefined && isIconName(n));
  return named === undefined ? KIND_INFO[kind].icon : (named as IconName);
}
