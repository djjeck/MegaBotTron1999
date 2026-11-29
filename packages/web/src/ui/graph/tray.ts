/**
 * A card's tray (docs/design/graph-editor.md §3, §5, bot-os.md D181): the buttons it offers for what
 * the owner does to its node most, chosen from its state, then More (its panel, with the rest), then
 * its enabled switch. Which buttons, in order, two at most:
 *
 * 1. its state's own: **Log in** for a connector that needs one, **Clear stop** (or **Undo** once
 *    cleared) for one stopped, **Go to** the node an inactive one waits on, **Copy error** for one
 *    that failed, **Remove** for one added and not applied, **Undo** for one disabled in the draft
 *    while it runs;
 * 2. a view's **Open**, its page (D170), while it runs;
 * 3. its plugin's quick actions (its manifest's `quickActions`), each a call to the running node.
 *
 * Each button's style says when it acts (§5): `live` and `live2` call the running instance now;
 * `draft` changes the draft, for the next Apply; `ghost` undoes the draft or goes somewhere; `off` is
 * not available now (a node loading). This module chooses; `PluginNode.tsx` draws and calls.
 */
import type { NodeView, PluginControl } from '#src/ui/api.ts';
import type { IconName } from './Icon.tsx';
import { isIconName } from './Icon.tsx';
import type { CardState } from './readout.ts';

/** What a button does, which the editor's page carries out (`CardActions`). */
export type TrayDo =
  /** Opens its node's panel: its login, or the rest (More). */
  | { open: true }
  /** Clears its stop in the draft, or keeps it again. */
  | { clearStop: boolean }
  /** Selects another node: the one it waits on. */
  | { goTo: string }
  /** Copies its error to the clipboard. */
  | { copy: string }
  /** Removes it from the draft. */
  | { remove: true }
  /** Enables or disables it in the draft: its switch, or Undo. */
  | { enable: boolean }
  /** A view's page (D170), opened in a new tab. */
  | { href: string }
  /** Calls one of its actions on the running node. */
  | { call: string };

export interface TrayButton {
  label: string;
  icon: IconName;
  style: 'live' | 'live2' | 'draft' | 'ghost' | 'off';
  do: TrayDo;
  /** More, on hover: what it does, when the label does not say it all. */
  title?: string;
}

/** A tray: its buttons, two at most, and its switch. */
export interface Tray {
  buttons: TrayButton[];
  /** Enabled in the draft; `pending` when the next Apply changes it. */
  enabled: boolean;
  pending: boolean;
}

/** The node an inactive one waits on, from its reason (`needs tg (disabled)`). */
export const waitsOn = (live: PluginControl | undefined): string | undefined =>
  live?.state === 'inactive' ? /^needs (\S+) \(/u.exec(live.reason ?? '')?.[1] : undefined;

/** Its error, as Copy error copies it: the reason, then what failed to load. */
const errorText = (live: PluginControl | undefined): string =>
  [
    live?.reason ?? 'no reason given',
    ...(live?.failures ?? []).map((f) => `${f.source}: ${f.error}`),
  ].join('\n');

/** The buttons of its state (1. above). */
function stateButtons(
  state: CardState,
  live: PluginControl | undefined,
  login: boolean
): TrayButton[] {
  switch (state.name) {
    case 'stopped':
      return state.cleared === true
        ? [
            {
              label: 'Undo',
              icon: 'undo',
              style: 'ghost',
              do: { clearStop: false },
              title: 'Keep it stopped',
            },
          ]
        : [
            {
              label: 'Clear stop',
              icon: 'undo',
              style: 'draft',
              do: { clearStop: true },
              title: 'Its stop cleared at the next Apply',
            },
          ];
    case 'inactive': {
      const on = waitsOn(live);
      return on === undefined
        ? []
        : [{ label: `Go to ${on}`, icon: 'chev-r', style: 'ghost', do: { goTo: on } }];
    }
    case 'failed':
      return [{ label: 'Copy error', icon: 'copy', style: 'ghost', do: { copy: errorText(live) } }];
    case 'added':
      return [{ label: 'Remove', icon: 'x', style: 'ghost', do: { remove: true } }];
    case 'disabling':
      return [
        {
          label: 'Undo',
          icon: 'undo',
          style: 'ghost',
          do: { enable: true },
          title: 'Keep it enabled',
        },
      ];
    default:
      return login
        ? [
            {
              label: 'Log in',
              icon: 'login',
              style: 'live',
              do: { open: true },
              title: 'Its login, in its panel',
            },
          ]
        : [];
  }
}

/**
 * A card's tray, from its node's view, its state, whether its connector needs a login, and whether
 * it is disabled in the draft and in the saved graph (undefined: new in the draft).
 */
export function trayOf(o: {
  view: Pick<NodeView, 'served' | 'quickActions' | 'interface'>;
  state: CardState;
  live: PluginControl | undefined;
  login: boolean;
  disabled: boolean;
  savedDisabled: boolean | undefined;
}): Tray {
  const { view, state, live } = o;
  const running = live?.state === 'running';
  const grey = state.look === 'grey';
  const buttons = [
    ...stateButtons(state, live, o.login),
    // A view's page, while it is served.
    ...(view.served !== undefined && running && !grey
      ? [
          {
            label: 'Open',
            icon: 'open' as const,
            style: 'live' as const,
            do: { href: `v/${view.served.path}/` },
            title: `Its page, /v/${view.served.path}/`,
          },
        ]
      : []),
    // Its quick actions, on a node that runs; greyed while it loads.
    ...(running || state.loading === true
      ? (view.quickActions ?? []).flatMap((q): TrayButton[] => {
          const action = view.interface.actions.find((a) => a.name === q.action);
          return action === undefined
            ? []
            : [
                {
                  label: q.label,
                  icon: q.icon !== undefined && isIconName(q.icon) ? q.icon : 'run',
                  style: running ? 'live' : 'off',
                  do: { call: q.action },
                  title: action.help,
                },
              ];
        })
      : []),
  ];
  // The first is the main one; a second is drawn secondary (`live2`), as §5 draws it.
  const two = buttons
    .slice(0, 2)
    .map((b, i) => (i === 1 && b.style === 'live' ? { ...b, style: 'live2' as const } : b));
  const enabled = !o.disabled;
  return {
    buttons: two,
    enabled,
    pending: o.savedDisabled === undefined ? enabled : o.savedDisabled !== o.disabled,
  };
}
