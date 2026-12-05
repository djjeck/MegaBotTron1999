/**
 * A value as a view shows it (docs/bot-os.md D170): by its column's `format`, a text, a number (its
 * `unit` after it), a percent, a time (`datetime`, or how long ago or until, `relative`), a badge
 * coloured by its value (`tones`), a list of tags, or a picture, or a list of them one at a time
 * (`image`, `carousel`, from the node's files or a media, D157, D163), or a person, an id or a
 * username, by name (`person`, D206, D235; a field its schema marks `person: true` without a format
 * of its own). Text is
 * drawn as text, never as HTML: an item's name or a caption is a player's.
 */
import type { ReactNode } from 'react';
import type {
  Format,
  MemberView,
  Tone,
  Widget,
  WidgetField,
  WidgetPlacement,
} from '#src/ui/api.ts';
import type { CarouselAt } from '#src/ui/graph/TableRow.tsx';
import { CarouselCell, PictureCell, pictureSrc } from '#src/ui/graph/TableRow.tsx';
import { at, fieldsOf, relative, timeOf, utc, words } from '#src/ui/graph/widget-text.ts';
import { peopleOrder, peopleText, PersonName } from '#src/ui/people.tsx';
import { ConfigCell } from './ConfigField.tsx';
import { ModuleWidget } from './ModuleWidget.tsx';

/** A column as drawn: its path, its label, and how it is formatted. */
export interface Col {
  path: string;
  label: string;
  format: Format;
  unit?: string | undefined;
  tones?: Readonly<Record<string, Tone>> | undefined;
  source: 'files' | 'media';
  /** A module's widget that draws it (D200), in a view; its path `''` for the row itself. */
  widget?: WidgetPlacement | undefined;
  /** A path of its node's config it edits (D205), in a view: `ads.{$row.id}.weight`. */
  config?: string | undefined;
}

/** The columns as drawn: each its label (its own, else its schema's) and its format. */
export function colsOf(
  w: Widget,
  reads: readonly MemberView[],
  value: unknown,
  list: readonly WidgetField[] | undefined,
  within?: string
): Col[] {
  return fieldsOf(w, reads, value, list, within).map((f, i) => {
    const spec = list?.[i];
    const o = typeof spec === 'object' ? spec : undefined;
    return {
      path: f.path,
      label: f.label,
      format: o?.format ?? (f.person === true ? 'person' : 'text'),
      unit: o?.unit,
      tones: o?.tones,
      source: o?.source ?? 'files',
      ...(o?.widget === undefined ? {} : { widget: o as WidgetPlacement }),
      ...(o?.config === undefined ? {} : { config: o.config }),
    };
  });
}

/** A value's tone, by its text: its own, else `'*'`'s, else neutral. */
export function toneOf(value: unknown, tones: Readonly<Record<string, Tone>> | undefined): Tone {
  const key = words(value);
  return tones?.[key] ?? tones?.['*'] ?? 'neutral';
}

/** A number as people read it: grouped, at most two decimals. */
const numberText = (n: number): string => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** A value as text, by its format: what a search reads and a cell says when it is plain. */
export function formatted(value: unknown, format: Format, unit?: string, now = Date.now()): string {
  if (value === undefined || value === null) return '—';
  switch (format) {
    case 'number':
      return typeof value === 'number'
        ? `${numberText(value)}${unit === undefined ? '' : ` ${unit}`}`
        : words(value);
    case 'percent':
      return typeof value === 'number' ? `${numberText(value)}%` : words(value);
    case 'datetime': {
      const t = timeOf(value);
      return t === undefined
        ? words(value)
        : new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    }
    case 'relative': {
      const t = timeOf(value);
      return t === undefined ? words(value) : relative(t, now);
    }
    case 'tags':
      return Array.isArray(value) ? value.map((v) => words(v)).join(', ') : words(value);
    case 'person':
      return peopleText(value);
    default:
      return words(value);
  }
}

/**
 * What a column sorts by: a number for numbers and times, else its text without case; a person by
 * the name shown (D235), after `sortRank`.
 */
export function sortKey(value: unknown, format: Format): number | string {
  if (format === 'person') return peopleOrder(value).text;
  if (typeof value === 'number') return value;
  if (format === 'datetime' || format === 'relative') return timeOf(value) ?? words(value);
  return words(value).toLowerCase();
}

/**
 * What a column sorts by first, whichever its direction: a person known (0), before one unknown,
 * unresolved or not answered yet (1), before no person (2), D235; 0 for any other format.
 */
export function sortRank(value: unknown, format: Format): number {
  return format === 'person' ? peopleOrder(value).rank : 0;
}

/** The addresses of a carousel's pictures (D163): those of its list that are one. */
export function pictures(node: string, source: 'files' | 'media', value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((p: unknown) => pictureSrc(node, source, p) ?? []);
}

/** A value in a cell, by its column's format. */
export function Cell(props: {
  col: Col;
  row: unknown;
  /** The node whose files a picture is; none, no picture. */
  node: string | undefined;
  /** The row's name, for a picture's label: `Picture of harbour`. */
  name: string;
  now?: number;
  carousels?: Map<string, CarouselAt> | undefined;
}): ReactNode {
  const { col: c, row, node, name } = props;
  const v = c.path === '' ? row : at(row, c.path);
  if (c.widget !== undefined) return <ModuleWidget placement={c.widget} value={v} row={row} />;
  if (c.config !== undefined) return <ConfigCell refText={c.config} row={row} node={node} />;
  switch (c.format) {
    case 'image':
      return node === undefined ? null : (
        <PictureCell src={pictureSrc(node, c.source, v)} alt={`${c.label} of ${name}`} />
      );
    case 'carousel':
      return node === undefined ? null : (
        <CarouselCell
          srcs={pictures(node, c.source, v)}
          alt={`${c.label} of ${name}`}
          memory={props.carousels}
          memoryKey={`${c.path}\n${name}`}
        />
      );
    case 'badge':
      return v === undefined || v === null ? (
        <span className="muted">—</span>
      ) : (
        <span className={`badge tone-${toneOf(v, c.tones)}`}>{words(v)}</span>
      );
    case 'tags':
      return Array.isArray(v) && v.length > 0 ? (
        <span className="tags">
          {v.map((t, i) => (
            <span key={i} className="tag">
              {words(t)}
            </span>
          ))}
        </span>
      ) : (
        <span className="muted">—</span>
      );
    case 'relative': {
      const t = timeOf(v);
      return t === undefined ? (
        formatted(v, 'text')
      ) : (
        <time dateTime={new Date(t).toISOString()} title={utc(t)}>
          {relative(t, props.now ?? Date.now())}
        </time>
      );
    }
    case 'person':
      return <PersonName value={v} />;
    case 'number':
    case 'percent':
      return <span className="num">{formatted(v, c.format, c.unit)}</span>;
    default:
      return formatted(v, c.format, c.unit);
  }
}
