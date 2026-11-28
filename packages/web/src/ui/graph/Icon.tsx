/**
 * The graph's icons (docs/bot-os.md D179): one per kind a card is drawn as (`kinds.ts`), and the
 * card's other symbols (a warning, a refusal, a stop, a model's cost, a connector's in and out
 * cards), drawn inline as SVG on a 24-unit grid, in one stroke and weight, in the text's colour. An
 * icon with a label is an image of that name; one without is decoration, its meaning in the text
 * beside it.
 */
import type { CardKind } from './kinds.ts';

/** The symbols beside the kinds. */
export type CardSymbol = 'warning' | 'refused' | 'stopped' | 'model' | 'in' | 'out';

/** Each icon's paths, its strokes only. */
const PATHS: Record<CardKind | CardSymbol, string[]> = {
  // A speech bubble: the chats of an account.
  chat: ['M4 5h16v11H10l-6 4z'],
  // A plug: an account on a service, with no chat.
  service: ['M9 3v5', 'M15 3v5', 'M6 8h12v3a6 6 0 0 1-12 0z', 'M12 17v4'],
  // A funnel: messages read down to events.
  parser: ['M3 4h18l-7 9v6l-4 2v-8z'],
  // Play: it acts.
  actor: ['M6 4l13 8-13 8z'],
  // Bars: a state kept.
  stats: ['M3 20h18', 'M6 20v-8', 'M12 20V5', 'M18 20v-5'],
  // A spark: a decision.
  agent: ['M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z'],
  // A cube: a game played out.
  simulator: ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'],
  // An eye: a page to look at.
  view: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  // A head and shoulders: a person.
  attention: ['M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z', 'M4 21a8 8 0 0 1 16 0'],
  // A triangle: the check warns.
  warning: ['M12 3l10 18H2z', 'M12 10v4', 'M12 17.5v.01'],
  // A crossed circle: the check refuses.
  refused: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z', 'M9 9l6 6', 'M15 9l-6 6'],
  // An octagon: a stop, by exception.
  stopped: ['M8 3h8l5 5v8l-5 5H8l-5-5V8z', 'M12 8v4.5', 'M12 16v.01'],
  // A coin: each call costs money.
  model: [
    'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
    'M14.5 9.5c-.4-.9-1.3-1.5-2.5-1.5-1.4 0-2.5.8-2.5 1.9 0 2.6 5 1.4 5 4.2 0 1.1-1.1 1.9-2.5 1.9-1.2 0-2.1-.6-2.5-1.5',
    'M12 6.5V8',
    'M12 16v1.5',
  ],
  // A tray: the chats that come in.
  in: ['M3 13h5l1.5 3h5l1.5-3h5', 'M3 13l3-8h12l3 8v6H3z'],
  // A paper plane: the messages sent out.
  out: ['M21 3L10 14', 'M21 3l-6.5 18-4.5-7-7-4.5z'],
};

export function Icon(props: { name: CardKind | CardSymbol; label?: string | undefined }) {
  const { name, label } = props;
  return (
    <svg
      className={`icon icon-${name}`}
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      {...(label === undefined ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label })}
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}
