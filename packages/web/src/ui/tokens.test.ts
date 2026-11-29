// The graph editor's tokens (styles.css, docs/design/tokens.css; bot-os.md D181) keep the contrast
// docs/design/graph-editor.md §10 measured, light and dark (WCAG 2.2): white on every band, a card's
// ink on its body, its muted ink on its screen, the warning's and the refusal's ink on a screen, and
// a port's disc on its card and on the canvas. The grey family (a node that does nothing) and the
// red one (stopped or failed) are held to WCAG's AA (4.5:1) where §10's figures, measured on the
// kinds, are higher: white on the grey band is 4.8:1 rounded, its muted ink on its screen 6.6:1.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = fs.readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8');

/** The custom properties of a block, by name: `#rrggbb` values only. */
function tokensOf(block: string): Map<string, string> {
  return new Map(
    [...block.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/giu)].map((m) => [m[1]!, m[2]!])
  );
}

const darkAt = css.indexOf('@media (prefers-color-scheme: dark)');
const THEMES = {
  light: tokensOf(css.slice(0, darkAt)),
  dark: tokensOf(css.slice(darkAt, css.indexOf('\n}\n', darkAt))),
};

/** WCAG's relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

/** WCAG's contrast ratio of two colours. */
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const KINDS = ['attention', 'chat', 'ai', 'parser', 'state', 'actor', 'view'];
const FAMILIES = [...KINDS.map((k) => `kind-${k}`), 'grey', 'red'];

describe('the graph editor’s tokens (D181, graph-editor.md §10)', () => {
  for (const [theme, t] of Object.entries(THEMES)) {
    const token = (name: string): string => {
      const v = t.get(name);
      if (v === undefined) throw new Error(`${theme}: no --${name}`);
      return v;
    };
    /** The lowest ratio of each pair, with the pair that has it, for a readable failure. */
    const lowest = (pairs: [string, string][]): [number, string] =>
      pairs
        .map(([a, b]): [number, string] => [contrast(token(a), token(b)), `${a} on ${b}`])
        .sort((x, y) => x[0] - y[0])[0]!;

    it(`holds in ${theme}`, () => {
      t.set('white', '#ffffff');
      // White on every band: a kind's, and the grey and red ones (AA).
      expect(lowest(KINDS.map((k) => ['white', `kind-${k}-band`]))[0]).toBeGreaterThanOrEqual(5.2);
      expect(lowest(FAMILIES.map((f) => ['white', `${f}-band`]))[0]).toBeGreaterThanOrEqual(4.5);
      // A card's text: its ink on its body, its muted ink on its screen.
      expect(lowest(FAMILIES.map((f) => [`${f}-ink`, `${f}-body`]))[0]).toBeGreaterThanOrEqual(8.3);
      expect(lowest(KINDS.map((k) => [`kind-${k}-im`, `kind-${k}-scr`]))[0]).toBeGreaterThanOrEqual(
        7.2
      );
      expect(lowest(FAMILIES.map((f) => [`${f}-im`, `${f}-scr`]))[0]).toBeGreaterThanOrEqual(4.5);
      // The check's warning and refusal, on any kind's screen.
      expect(
        lowest(
          KINDS.flatMap((k) => [
            ['warn-ink', `kind-${k}-scr`],
            ['bad', `kind-${k}-scr`],
          ])
        )[0]
      ).toBeGreaterThanOrEqual(5.6);
      // A port's disc (non-text, 3:1 needed): on its card's body, and on the canvas.
      expect(
        lowest(KINDS.map((k) => [`kind-${k}-port`, `kind-${k}-body`]))[0]
      ).toBeGreaterThanOrEqual(4.3);
      expect(lowest(KINDS.map((k) => [`kind-${k}-port`, 'canvas']))[0]).toBeGreaterThanOrEqual(3.5);
    });
  }
});
