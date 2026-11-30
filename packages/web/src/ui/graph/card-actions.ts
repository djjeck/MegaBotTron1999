/**
 * What a card's buttons do (docs/design/graph-editor.md §3, §8, bot-os.md D181), carried out by the
 * editor's page, which knows the draft and the running instance: given to every card and subgraph
 * through a context, so that a card's data stays what it draws.
 */
import { createContext } from 'react';
import type { TrayDo } from './tray.ts';

export interface CardActions {
  /** Carries out what a button of `node`'s card does; `label` names it in what is said after. */
  run(node: string, what: TrayDo, label: string): void;
  /** A subgraph (by its group): collapsed into a deck, opened on the map again, drilled into, or left. */
  subgraph(name: string, what: 'collapse' | 'expand' | 'drill' | 'up'): void;
}

/** None outside the editor's page (a card drawn alone, in a test): its buttons do nothing. */
export const CardActionsContext = createContext<CardActions>({
  run: () => undefined,
  subgraph: () => undefined,
});
