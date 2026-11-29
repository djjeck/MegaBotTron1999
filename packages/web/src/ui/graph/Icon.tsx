/**
 * The graph's icons (docs/design/graph-editor.md, D181; the set in docs/design/icons.json): each
 * kind's (`kinds.ts`), those a plugin may name for its nodes (`table`, `code`, `bell`), and the card's
 * other symbols (a warning, a refusal, a stop, a model's cost, a connector's in and out cards, a
 * login, an event's bolt), drawn inline as SVG on a 24-unit grid, in one stroke, in the text's
 * colour. Two-tone (`duo`) fills its shapes with that colour, faintly: a card's art and its band's
 * icon. An icon with a label is an image of that name; one without is decoration, its meaning in the
 * text beside it.
 */

/** Each icon's paths, its strokes only. */
const PATHS = {
  // A kind's (kinds.ts).
  eye: ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
  chat: ['M4 5h16v11H10l-6 4z'],
  sparkle: ['M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z'],
  book: [
    'M4 19.5A2.5 2.5 0 0 1 6.5 17H20',
    'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z',
    'M9 7h7',
    'M9 11h5',
  ],
  disk: [
    'M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3z',
    'M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5',
    'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  ],
  run: ['M7 4l12 8-12 8z'],
  web: ['M3 5h18v14H3z', 'M3 9h18', 'M6 7h.01', 'M9 7h.01', 'M12 7h.01'],
  // A plugin's own (its manifest's `icon`).
  table: ['M3 4h18v16H3z', 'M3 10h18', 'M3 15h18', 'M10 4v16'],
  code: ['M16 18l6-6-6-6', 'M8 6l-6 6 6 6', 'M14 4l-4 16'],
  bell: ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.9 1.9 0 0 0 3.4 0'],
  // A connector's in card (a tray) and out card (a paper plane, D60).
  in: ['M3 13h5l1.5 3h5l1.5-3h5', 'M3 13l3-8h12l3 8v6H3z'],
  out: ['M21 3L10 14', 'M21 3l-6.5 18-4.5-7-7-4.5z'],
  // A coin: each call costs money (D117).
  model: [
    'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
    'M14.5 9.5c-.4-.9-1.3-1.5-2.5-1.5-1.4 0-2.5.8-2.5 1.9 0 2.6 5 1.4 5 4.2 0 1.1-1.1 1.9-2.5 1.9-1.2 0-2.1-.6-2.5-1.5',
    'M12 6.5V8',
    'M12 16v1.5',
  ],
  // The check warns (a triangle), refuses (a crossed circle); a stop (an octagon).
  warning: ['M12 3l10 18H2z', 'M12 10v4', 'M12 17.5v.01'],
  refused: ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z', 'M9 9l6 6', 'M15 9l-6 6'],
  stopped: ['M8 3h8l5 5v8l-5 5H8l-5-5V8z', 'M12 8v4.5', 'M12 16v.01'],
  // An event's bolt, filled, on an events port.
  'p-events': ['M13 2L4 14h7l-1 8 9-12h-7z'],
  login: ['M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4', 'M10 17l5-5-5-5', 'M15 12H3'],
  power: ['M12 2v10', 'M18.4 6.6a9 9 0 1 1-12.8 0'],
  clock: ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
  spin: ['M21 12a9 9 0 1 1-9-9'],
  link: [
    'M10 14l-1 1a4 4 0 0 1-5.7-5.7l3-3a4 4 0 0 1 5.7 0',
    'M14 10l1-1a4 4 0 0 1 5.7 5.7l-3 3a4 4 0 0 1-5.7 0',
  ],
} as const satisfies Record<string, readonly string[]>;

export type IconName = keyof typeof PATHS;

/** Whether a name is one of the editor's icons: a manifest's `icon` may name one it does not know. */
export const isIconName = (name: string): name is IconName => Object.hasOwn(PATHS, name);

export function Icon(props: {
  name: IconName;
  label?: string | undefined;
  /** Its shapes filled with its colour at this opacity: two-tone. */
  duo?: number;
  /** Its stroke, on the 24-unit grid: 2 by default, finer for art. */
  stroke?: number;
}) {
  const { name, label, duo, stroke = 2 } = props;
  return (
    <svg
      className={`icon icon-${name}`}
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill={duo === undefined ? 'none' : 'currentColor'}
      fillOpacity={duo}
      stroke="currentColor"
      strokeWidth={stroke}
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
