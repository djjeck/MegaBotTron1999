/**
 * A port's colour (docs/design/graph-editor.md §6, bot-os.md D181): every port a disc, its side
 * saying whether it is an input or an output, its colour whose it is. An output takes its node's
 * kind (grey when the node is greyed, or of no kind with a colour); an input, the kind it needs: a
 * chat-in or a commands input a chat connector's, an attention input attention's, an interface input
 * that names its plugin that plugin's kind, one that names the kind it needs (D183) that kind's; an
 * interface input by contract alone, and a connector's chat-out input, which take any, grey. Events are orange both ways. A wire takes its source's
 * colour, its output's, so that both its ends share it. Pure, tested apart from React.
 */
import type { PortView } from '#src/ui/api.ts';
import type { CardKind } from './kinds.ts';
import { CARD_KINDS } from './kinds.ts';

/** A port's colour family: a kind's, grey for any, or the events' orange. */
export type PortTone = CardKind | 'grey' | 'events';

/** The colour an output takes: its node's kind's, grey for a greyed node or one of no kind. */
export function outputTone(
  port: Pick<PortView, 'type'>,
  kind: CardKind | undefined,
  greyed: boolean
): PortTone {
  if (port.type === 'events') return 'events';
  return greyed || kind === undefined ? 'grey' : kind;
}

/** The colour an input takes: the kind it needs, `kindOfPlugin` the kind of a plugin by its id. */
export function inputTone(
  port: Pick<PortView, 'type'> & { plugin?: string | undefined; kind?: string | undefined },
  kindOfPlugin: (plugin: string) => CardKind | undefined
): PortTone {
  switch (port.type) {
    case 'events':
      return 'events';
    case 'chat-in':
    case 'commands':
      return 'chat';
    case 'attention':
      return 'attention';
    case 'interface':
      if (port.plugin !== undefined) return kindOfPlugin(port.plugin) ?? 'grey';
      // The kind it needs (D183), when the editor draws it: a connector's is a chat one's or an AI
      // service's, which its kind alone does not say.
      return (CARD_KINDS as readonly string[]).includes(port.kind ?? '')
        ? (port.kind as CardKind)
        : 'grey';
    default:
      return 'grey';
  }
}

/** A tone as the colour CSS draws it, from the tokens of styles.css. */
export const toneColour = (tone: PortTone): string =>
  tone === 'events'
    ? 'var(--events)'
    : tone === 'grey'
      ? 'var(--grey-port)'
      : `var(--kind-${tone}-port)`;

/** What an input takes, for its tooltip and its name: `needs a state`, `takes any`, `reads events`. */
export function inputNeed(tone: PortTone, label: (k: CardKind) => string): string {
  if (tone === 'events') return 'reads events';
  if (tone === 'grey') return 'takes any';
  const what = label(tone);
  return `needs ${/^[aeiou]/iu.test(what) ? 'an' : 'a'} ${what}`;
}
