/**
 * What a card's screen shows (docs/design/graph-editor.md §3, §4; bot-os.md D112, D181): one readout,
 * a caption, a big value and a line of context, made from its node's widget while it runs, else its
 * summary, else whom a connector is logged in as; and, when the node has an exception, its state in
 * its place (`cardState`): why it is off, stopped, failed or waiting, and the pill and the draft's
 * tab that go with it. Pure, so that the card and the tests share it; nothing here knows a plugin.
 */
import type { MemberView, PluginControl, Widget } from '#src/ui/api.ts';
import { duration } from '#src/ui/hooks.ts';
import {
  at,
  countOf,
  fieldsOf,
  itemsOf,
  sectionLabel,
  timeOf,
  totalOf,
  words,
} from './widget-text.ts';

/** One readout: a caption, a value and a line, each optional. */
export interface Readout {
  caption?: string;
  value?: string;
  /** How its value is drawn: a number (large), words (smaller), a countdown (larger), an error. */
  as?: 'number' | 'text' | 'countdown' | 'error';
  line?: string;
  /** How far along, from 0 to 1: a bar at the screen's foot. */
  bar?: number;
}

/** A value as the screen shows it: a number with its thousands marked, anything else in words. */
const shown = (v: unknown): string =>
  typeof v === 'number' ? v.toLocaleString('en-US', { maximumFractionDigits: 2 }) : words(v);

/** Whether a value reads as a number on the screen, or as words. */
const asOf = (v: unknown): 'number' | 'text' =>
  typeof v === 'number' || (typeof v === 'string' && v.length <= 8) ? 'number' : 'text';

/** How long until a time, as a clock counts down: `4:54`, `1:02:03`. */
export function countdown(t: number, now: number): string {
  const s = Math.max(0, Math.round((t - now) / 1000));
  const two = (n: number) => String(n).padStart(2, '0');
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

/** A time of day, in UTC as the editor says every time: `14:05 UTC`. */
export const clock = (t: number): string => `${new Date(t).toISOString().slice(11, 16)} UTC`;

/** When a countdown widget's time is (`until`), from its read's output; none for another widget. */
export const untilAt = (w: Widget, output: unknown): number | undefined =>
  w.show === 'until' ? timeOf(at(output, w.path)) : undefined;

/** The readout of a node's widget, from its read's output, at `now` (D112). */
export function widgetReadout(
  w: Widget,
  reads: readonly MemberView[],
  output: unknown,
  now: number
): Readout {
  const label = sectionLabel(w, reads);
  const caption = label === undefined ? {} : { caption: label };
  const v = at(output, w.path);
  if (v === undefined || v === null)
    return { ...caption, value: (w as { empty?: string }).empty ?? 'Nothing yet', as: 'text' };
  switch (w.show) {
    case 'counter': {
      const n = countOf(v);
      return { ...caption, value: shown(n), as: 'number' };
    }
    case 'until': {
      const t = timeOf(v);
      // A word in place of a time (an `attention` that plans none, D138) is shown as it is.
      if (t === undefined) return { ...caption, value: words(v), as: 'text' };
      if (t < now)
        return {
          ...caption,
          value: `${duration(Math.round((now - t) / 1000))} ago`,
          as: 'text',
          line: clock(t),
        };
      return { ...caption, value: countdown(t, now), as: 'countdown', line: clock(t) };
    }
    case 'progress': {
      const total = totalOf(w, output);
      return {
        ...caption,
        value: `${shown(v)} / ${shown(total)}`,
        as: 'number',
        ...(typeof v === 'number' && total !== undefined && total > 0
          ? { bar: Math.min(Math.max(v / total, 0), 1) }
          : {}),
      };
    }
    case 'keyValue': {
      const [first, ...rest] = fieldsOf(w, reads, v, w.fields);
      if (first === undefined) return { ...caption, value: words(v), as: asOf(v) };
      const value = at(v, first.path);
      const line = rest
        .slice(0, 2)
        .map((f) => `${f.label} ${words(at(v, f.path))}`)
        .join(' · ');
      return {
        caption: first.label,
        value: shown(value),
        as: asOf(value),
        ...(line === '' ? {} : { line }),
      };
    }
    case 'list': {
      const items = itemsOf(v) ?? [];
      const names = items.slice(0, 3).map((i) => words(at(i, w.item)));
      return {
        ...caption,
        value: shown(items.length),
        as: 'number',
        ...(names.length === 0 ? {} : { line: names.join(', ') }),
      };
    }
    case 'table':
      return { caption: label ?? 'Rows', value: shown(itemsOf(v)?.length ?? 0), as: 'number' };
  }
}

/** The tone of a pill, or a tab: neutral, a warning, or bad. */
export type Tone = 'neutral' | 'warn' | 'bad' | 'draft';

/** How a card is drawn for its node's state (D64, D180, D181). */
export interface CardState {
  /** Which of D64's states, as the card's class says it (`state-stopped`). */
  name:
    | 'running'
    | 'disabled'
    | 'disabling'
    | 'enabling'
    | 'added'
    | 'stopped'
    | 'inactive'
    | 'loading'
    | 'failed'
    | 'other';
  /**
   * Its family and its border: its kind's (`kind`), grey for a node that does nothing (`grey`:
   * disabled, inactive), red for one stopped or failed (`halted`).
   */
  look: 'kind' | 'grey' | 'halted';
  /** Its band's icon in place of its kind's: a stop, or a failure. */
  lead?: 'stopped' | 'refused';
  /** Its one pill on the band, for an exception. */
  pill?: { text: string; tone: Tone; icon?: 'power' | 'link' | 'stopped' | 'refused' | 'spin' };
  /** What the next Apply will do to it: the tab on its top edge, and the draft's ring. */
  tab?: string;
  /** Its screen, in place of its readout: why it does not run as it should. */
  screen?: Readout;
  /** Its screen as a skeleton, while its plugin loads. */
  loading?: boolean;
  /** A node added, not applied yet: the draft's hatch over the card. */
  added?: boolean;
  /** Its stop cleared in the draft: its border dashed. */
  cleared?: boolean;
  /** The state as a word, for a screen reader: `running`, `stopped`, … */
  word: string;
}

const STOPS: Record<string, string> = {
  safety: 'Safety stop',
  drift: 'Drift stop',
  stalled: 'Stalled',
  owner: 'Stopped by the owner',
};

/** When a stop came, and from what: `17:52 UTC · by the core`. */
function stopLine(stop: NonNullable<PluginControl['stop']>): string {
  const t = Date.parse(stop.time);
  const who = stop.source === 'owner' ? 'by the owner' : 'by the core';
  return Number.isNaN(t) ? who : `${clock(t)} · ${who}`;
}

const OFF: Readout = {
  caption: 'Off',
  value: 'Kept, not running',
  as: 'text',
  line: 'its config and edges kept',
};

/**
 * How a node's card is drawn for its state (D64): `live` its running instance's state (none: added,
 * not applied), `disabled` and `cleared` the draft's. Only an exception has a pill (D180); a change
 * the next Apply makes has a tab.
 */
export function cardState(
  live: PluginControl | undefined,
  disabled: boolean,
  cleared = false
): CardState {
  if (disabled) {
    // Running, it stops at the next Apply; else it is off already.
    if (live !== undefined && live.state !== 'disabled' && live.state !== 'unloaded')
      return {
        name: 'disabling',
        look: 'kind',
        tab: 'Disables on Apply',
        word: 'disables on Apply',
      };
    return {
      name: 'disabled',
      look: 'grey',
      pill: { text: 'Disabled', tone: 'neutral', icon: 'power' },
      screen: OFF,
      word: 'disabled',
    };
  }
  if (live === undefined)
    return {
      name: 'added',
      look: 'kind',
      tab: 'New: starts on Apply',
      added: true,
      screen: { caption: 'Not running', value: 'Added', as: 'text', line: 'starts on Apply' },
      word: 'not running',
    };
  if (live.state === 'stopped' && live.stop !== undefined) {
    const screen: Readout = {
      caption: STOPS[live.stop.source] ?? 'Stopped',
      value: live.reason ?? live.stop.reason,
      as: 'text',
      line: stopLine(live.stop),
    };
    return {
      name: 'stopped',
      look: 'halted',
      lead: 'stopped',
      pill: { text: 'Stopped', tone: 'bad', icon: 'stopped' },
      screen,
      ...(cleared ? { tab: 'Stop clears on Apply', cleared: true } : {}),
      word: cleared ? 'stopped, its stop cleared on Apply' : 'stopped',
    };
  }
  if (live.state === 'inactive') {
    // `needs tg (disabled)`: the node it waits on, and why.
    const needs = /^needs (\S+) \(([^)]+)\)$/u.exec(live.reason ?? '');
    return {
      name: 'inactive',
      look: 'grey',
      pill: { text: 'Inactive', tone: 'neutral', icon: 'link' },
      screen:
        needs === null
          ? {
              caption: 'Waiting on',
              value: 'a node it needs',
              as: 'text',
              ...(live.reason === undefined ? {} : { line: live.reason }),
            }
          : {
              caption: 'Waiting on',
              value: needs[1] ?? '',
              as: 'text',
              line: `${needs[1] ?? ''} is ${needs[2] ?? ''}`,
            },
      word: 'inactive',
    };
  }
  if (live.state === 'disabled')
    return {
      name: 'enabling',
      look: 'grey',
      pill: { text: 'Disabled', tone: 'neutral', icon: 'power' },
      tab: 'Enables on Apply',
      screen: OFF,
      word: 'disabled, enabled on Apply',
    };
  if (live.state === 'loading')
    return {
      name: 'loading',
      look: 'kind',
      pill: { text: 'Loading', tone: 'neutral', icon: 'spin' },
      loading: true,
      word: 'loading',
    };
  // Its plugin not loaded at all (D143), or failed: the package or module, or the error, named.
  if (live.state === 'unloaded' || live.state === 'failed')
    return {
      name: 'failed',
      look: 'halted',
      lead: 'refused',
      pill: { text: 'Failed', tone: 'bad', icon: 'refused' },
      screen: {
        caption: live.state === 'unloaded' ? 'Failed to load' : 'Error',
        value: live.reason ?? 'no reason given',
        as: 'error',
      },
      word: live.state === 'unloaded' ? 'failed to load' : 'failed',
    };
  if (live.state === 'running') return { name: 'running', look: 'kind', word: 'running' };
  // On its way, or paused: said, its readout kept.
  return {
    name: 'other',
    look: 'kind',
    pill: { text: live.state, tone: 'neutral' },
    word: live.state,
  };
}
