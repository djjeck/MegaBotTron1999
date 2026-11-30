/**
 * A subgraph collapsed into one card, a deck (docs/design/graph-editor.md §8, bot-os.md D181), and what
 * it holds: its nodes' health, the edges that cross it as boundary ports, its systems, what needs
 * the owner, what comes next and its nodes' quick actions, each a row with the action its node's own
 * card offers. This module chooses and sizes; `DeckNode.tsx` draws. A deck's height comes from what
 * it lists, its lists cut at three rows, and is capped, so that the map does not move as its nodes'
 * states change within a list's three rows.
 */
import type { NodeView } from '#src/ui/api.ts';
import { iconOf, kindOf } from './kinds.ts';
import type { PluginNodeData } from './PluginNode.tsx';
import type { PortTone } from './ports.ts';
import type { CardState } from './readout.ts';
import { cardState, untilAt } from './readout.ts';
import type { Tray, TrayButton } from './tray.ts';
import { trayOf } from './tray.ts';

/** A deck's width, its cap on height, and the parts its height is made of. */
export const DECK_WIDTH = 420;
export const DECK_MAX = 640;
export const DECK_HEAD = 58;
export const DECK_HEALTH = 42;
export const DECK_PORT_ROW = 22;
export const DECK_SECTION = 26;
export const DECK_ROW = 44;
export const DECK_CHIPS_ROW = 30;
export const DECK_PAD = 14;
/** How many rows a list shows, then "+n more". */
export const DECK_ROWS = 3;

/** One node of a collapsed subgraph, as its card would draw it. */
export interface DeckMember {
  id: string;
  /** Its card kind's class (`kind-attention`), for its row's emblem and its button's colour. */
  kind: string;
  icon: string | undefined;
  state: CardState;
  /** Why it is not running as it should, in a few words (its pill's, its reason). */
  reason: string | undefined;
  login: boolean;
  problems: readonly string[];
  warnings: readonly string[];
  tray: Tray;
  /** When its countdown ends, a widget's `until` (its next sitting). */
  next?: number | undefined;
}

/** A node of a collapsed subgraph, from what its card would draw (`PluginNodeData`). */
export function memberOf(view: NodeView, d: PluginNodeData): DeckMember {
  const state = cardState(d.live, d.disabled === true, d.cleared === true);
  const login = d.connection?.phase === 'needs login';
  const kind = kindOf(view);
  const running = d.live?.state === 'running';
  return {
    id: view.id,
    kind: kind === undefined ? 'kind-none' : `kind-${kind}`,
    icon: iconOf(view),
    state,
    reason: d.live?.reason ?? state.pill?.text,
    login,
    problems: d.problems ?? [],
    warnings: d.warnings ?? [],
    tray: trayOf({
      view,
      state,
      live: d.live,
      login,
      disabled: d.disabled === true,
      savedDisabled: d.savedDisabled,
    }),
    next:
      running && view.widget !== undefined && d.live?.widget !== undefined
        ? untilAt(view.widget, d.live.widget)
        : undefined,
  };
}

/** A list's row: a node, why it is listed, and the action its own card offers. */
export interface DeckRow {
  node: string;
  kind: string;
  icon: string | undefined;
  why: string;
  tone: 'bad' | 'warn' | 'grey' | 'draft' | 'kind';
  button: TrayButton | undefined;
  /** Up next's: when its countdown ends. */
  at?: number;
}

/** A boundary port: the edges that cross the subgraph on one side, of one port type and one colour. */
export interface DeckPort {
  id: string;
  side: 'in' | 'out';
  type: string;
  tone: PortTone;
  count: number;
}

/** One connected part of the subgraph's graph: its nodes, and whether one needs the owner. */
export interface DeckSystem {
  name: string;
  nodes: string[];
  needs: boolean;
}

export interface Deck {
  name: string;
  count: number;
  /** Its health: how many of its nodes are in each state, in the bar's order. */
  health: { running: number; needs: number; stopped: number; off: number; pending: number };
  ports: DeckPort[];
  systems: DeckSystem[];
  needs: DeckRow[];
  next: DeckRow[];
  actions: DeckRow[];
  /** The worst it holds, as its corner badge says. */
  worst: 'bad' | 'warn' | 'grey' | 'draft' | undefined;
}

/** A boundary port's handle id: its side, its type, its colour. */
export const deckPortId = (side: 'in' | 'out', type: string, tone: PortTone): string =>
  `${side}:${type}:${tone}`;

/** Inspect: its panel, where the check's problem is said in full. */
const INSPECT: TrayButton = {
  label: 'Inspect',
  icon: 'chev-r',
  style: 'ghost',
  do: { open: true },
  title: 'Its panel',
};

/**
 * Why a member needs the owner, with its tone and the button for it: its card's own for its state
 * (Clear stop, Log in, Go to), Inspect for the check's problem; none when it needs nothing.
 */
function needOf(
  m: DeckMember
): { why: string; tone: DeckRow['tone']; button: TrayButton | undefined } | undefined {
  const own = m.tray.buttons[0];
  if (m.state.name === 'stopped')
    return {
      why: m.reason ?? 'stopped',
      tone: m.state.cleared === true ? 'draft' : 'bad',
      button: own,
    };
  if (m.state.name === 'failed') return { why: m.reason ?? 'failed', tone: 'bad', button: own };
  if (m.problems.length > 0) return { why: m.problems[0] ?? '', tone: 'bad', button: INSPECT };
  if (m.login) return { why: 'needs login', tone: 'warn', button: own };
  if (m.state.name === 'inactive')
    return { why: m.reason ?? 'waiting on a node it needs', tone: 'grey', button: own };
  if (m.warnings.length > 0) return { why: m.warnings[0] ?? '', tone: 'warn', button: INSPECT };
  return undefined;
}

/**
 * Its health's bucket: running, needs the owner, stopped (or failed), off, or a pending change; the
 * legend's state filter reads it too.
 */
export function bucketOf(m: DeckMember): keyof Deck['health'] {
  if (m.state.look === 'halted') return 'stopped';
  if (m.state.look === 'grey') return 'off';
  if (m.problems.length > 0 || m.warnings.length > 0 || m.login) return 'needs';
  if (m.state.tab !== undefined) return 'pending';
  return 'running';
}

/** The connected parts of the subgraph, by the edges between its nodes, each named by its first. */
export function systemsOf(
  ids: readonly string[],
  links: readonly { from: string; to: string }[]
): string[][] {
  const parent = new Map(ids.map((id) => [id, id]));
  const root = (id: string): string => {
    let r = id;
    while (parent.get(r) !== r) r = parent.get(r) ?? r;
    return r;
  };
  for (const { from, to } of links)
    if (parent.has(from) && parent.has(to)) parent.set(root(from), root(to));
  const parts = new Map<string, string[]>();
  for (const id of ids) {
    const r = root(id);
    parts.set(r, [...(parts.get(r) ?? []), id]);
  }
  return [...parts.values()];
}

/**
 * A collapsed subgraph's deck, from its members (in the graph's order), the edges between them, and
 * the edges that cross it (each with its side, port type and colour).
 */
export function deckOf(
  name: string,
  members: readonly DeckMember[],
  inner: readonly { from: string; to: string }[],
  crossing: readonly { side: 'in' | 'out'; type: string; tone: PortTone }[]
): Deck {
  const health = { running: 0, needs: 0, stopped: 0, off: 0, pending: 0 };
  for (const m of members) health[bucketOf(m)]++;
  const row = (m: DeckMember, why: string, tone: DeckRow['tone'], at?: number): DeckRow => ({
    node: m.id,
    kind: m.kind,
    icon: m.icon,
    why,
    tone,
    button: m.tray.buttons[0],
    ...(at === undefined ? {} : { at }),
  });
  const needs = members.flatMap((m) => {
    const n = needOf(m);
    return n === undefined ? [] : [{ ...row(m, n.why, n.tone), button: n.button }];
  });
  const next = members
    .filter((m) => m.next !== undefined && m.state.name === 'running')
    .sort((a, b) => (a.next ?? 0) - (b.next ?? 0))
    .map((m) => row(m, 'next', 'kind', m.next));
  // Its nodes' quick actions and views' pages, each a row of its own, but the one Up next offers.
  const offered = new Set(next.map((r) => `${r.node} ${r.button?.label ?? ''}`));
  const actions = members.flatMap((m) =>
    m.tray.buttons
      .filter((b) => ('call' in b.do || 'href' in b.do) && !offered.has(`${m.id} ${b.label}`))
      .map((b): DeckRow => ({ ...row(m, b.title ?? b.label, 'kind'), button: b }))
  );
  const ports = new Map<string, DeckPort>();
  for (const c of crossing) {
    const id = deckPortId(c.side, c.type, c.tone);
    const p = ports.get(id);
    if (p === undefined) ports.set(id, { id, side: c.side, type: c.type, tone: c.tone, count: 1 });
    else p.count++;
  }
  const needing = new Set(needs.map((r) => r.node));
  const systems = systemsOf(
    members.map((m) => m.id),
    inner
  ).map((nodes) => ({
    name: nodes.length === 1 ? (nodes[0] ?? '') : `${nodes[0] ?? ''} +${nodes.length - 1}`,
    nodes,
    needs: nodes.some((n) => needing.has(n)),
  }));
  const worst =
    health.stopped > 0 || needs.some((r) => r.tone === 'bad')
      ? 'bad'
      : health.needs > 0
        ? 'warn'
        : health.off > 0 && health.off === members.length
          ? 'grey'
          : health.pending > 0
            ? 'draft'
            : undefined;
  return {
    name,
    count: members.length,
    health,
    ports: [...ports.values()],
    systems: systems.length >= 2 ? systems : [],
    needs,
    next,
    actions,
    worst,
  };
}

/** A list's height: its heading and up to three rows; none when empty. */
const listHeight = (rows: readonly unknown[]): number =>
  rows.length === 0 ? 0 : DECK_SECTION + DECK_ROW * Math.min(rows.length, DECK_ROWS);

/** A deck's height, from what it lists: the map moves only when a list gains or loses a row. */
export function deckHeight(d: Deck): number {
  const ins = d.ports.filter((p) => p.side === 'in').length;
  const outs = d.ports.length - ins;
  const h =
    DECK_HEAD +
    DECK_HEALTH +
    DECK_PORT_ROW * Math.max(ins, outs, 1) +
    (d.systems.length === 0 ? 0 : DECK_SECTION + DECK_CHIPS_ROW * Math.ceil(d.systems.length / 3)) +
    listHeight(d.needs) +
    listHeight(d.next) +
    listHeight(d.actions) +
    DECK_PAD;
  return Math.min(h, DECK_MAX);
}

/** Its health in words: `31 running · 2 need you · 1 stopped · 4 off`. */
export function healthLine(h: Deck['health']): string {
  return [
    h.running > 0 ? `${h.running} running` : '',
    h.needs > 0 ? `${h.needs} need${h.needs === 1 ? 's' : ''} you` : '',
    h.stopped > 0 ? `${h.stopped} stopped` : '',
    h.off > 0 ? `${h.off} off` : '',
    h.pending > 0 ? `${h.pending} pending` : '',
  ]
    .filter((x) => x !== '')
    .join(' · ');
}
