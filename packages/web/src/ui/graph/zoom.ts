/**
 * The zoom tiers (docs/design/graph-editor.md §7, bot-os.md D181): text under about 9 px on screen is
 * noise, so a card draws less as the owner zooms out, keeping its size in the layout. From 0.6 up,
 * the full card; from 0.35, **compact**: its band's colour, its icon large and white, its name on a
 * footer, a live number as a chip, an exception as a corner badge; under 0.35, **its icon alone**,
 * the badge kept. Rings keep their meaning at every tier, ports stay on the edges.
 */
import type { IconName } from './Icon.tsx';
import type { CardState, Readout } from './readout.ts';

export type Tier = 'full' | 'compact' | 'icon';

/** The zoom from which the full card is drawn, and the one from which the compact card is. */
export const FULL_FROM = 0.6;
export const COMPACT_FROM = 0.35;

export const tierOf = (zoom: number): Tier =>
  zoom >= FULL_FROM ? 'full' : zoom >= COMPACT_FROM ? 'compact' : 'icon';

/** A corner badge: the worst a card has to say, in its tone, and in words for a screen reader. */
export interface Badge {
  tone: 'bad' | 'warn' | 'grey' | 'draft';
  icon: IconName;
  word: string;
}

/**
 * A card's badge (§7): red for a stop, a failure, the check's refusal or its files full; amber for
 * its warning, its files near their limit (D201) or a login; grey for one off; the draft's for a change the next Apply makes; none for one running.
 */
export function badgeOf(o: {
  state: CardState;
  refused: boolean;
  warned: boolean;
  login: boolean;
  /** Its files near their limit (D201): a warning, or an error. */
  files?: 'warning' | 'error' | undefined;
}): Badge | undefined {
  const { state } = o;
  if (state.look === 'halted')
    return {
      tone: 'bad',
      icon: state.lead ?? 'refused',
      word: state.name === 'stopped' ? 'stopped' : 'failed',
    };
  if (o.refused) return { tone: 'bad', icon: 'refused', word: 'the check refuses it' };
  if (o.warned) return { tone: 'warn', icon: 'warning', word: 'the check warns of it' };
  if (o.files === 'error') return { tone: 'bad', icon: 'refused', word: 'its files are full' };
  if (o.files === 'warning')
    return { tone: 'warn', icon: 'warning', word: 'its files near their limit' };
  if (o.login) return { tone: 'warn', icon: 'login', word: 'needs login' };
  if (state.look === 'grey') return { tone: 'grey', icon: 'power', word: state.word };
  if (state.tab !== undefined) return { tone: 'draft', icon: 'clock', word: state.tab };
  return undefined;
}

/** A compact card's chip: its readout's number or countdown, while it has one; never words. */
export const chipOf = (r: Readout | undefined): string | undefined =>
  r !== undefined && (r.as === 'number' || r.as === 'countdown') ? r.value : undefined;
