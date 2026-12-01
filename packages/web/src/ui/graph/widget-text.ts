/**
 * A node's widget and a view's leaves in words (docs/bot-os.md D112, D170): the value a section
 * shows, from its read's output, and its labels, from what the section says or else its read's
 * schema. Pure, so that the card (`readout.ts`), the page and the tests share it; the web UI draws
 * what the plugin declares and knows nothing of what it is (D49).
 */
import type { JsonSchema, MemberView, Widget, WidgetField } from '#src/ui/api.ts';
import { duration } from '#src/ui/hooks.ts';

/** The value at a dotted path (`bag.0.item`); the whole value for none. */
export function at(value: unknown, path: string | undefined): unknown {
  if (path === undefined) return value;
  let v = value;
  for (const key of path.split('.')) {
    if (typeof v !== 'object' || v === null) return undefined;
    v = (v as Record<string, unknown>)[key];
  }
  return v;
}

/** Two paths joined; either may be none. */
const join = (a: string | undefined, b: string | undefined): string | undefined =>
  a === undefined ? b : b === undefined ? a : `${a}.${b}`;

/** A value in words: a scalar as it reads, nothing as a dash, anything else as short JSON. */
export function words(v: unknown): string {
  if (v === undefined || v === null) return '—';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  return JSON.stringify(v);
}

/** A list's items: an array's, or a map's values; undefined for anything else. */
export function itemsOf(v: unknown): unknown[] | undefined {
  if (Array.isArray(v)) return v;
  if (typeof v === 'object' && v !== null) return Object.values(v);
  return undefined;
}

/** How many: a number as it is, or how many items a list or a map holds. */
export function countOf(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  return itemsOf(v)?.length;
}

/** A time as ms since the epoch: a number as it is, a string as a date; undefined if neither. */
export function timeOf(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return undefined;
  const t = Date.parse(v);
  return Number.isNaN(t) ? undefined : t;
}

/** How long until a time, or since it: `in 12m 5s`, `3h 2m ago`. */
export function relative(t: number, now: number): string {
  const s = Math.round((t - now) / 1000);
  return s >= 0 ? `in ${duration(s)}` : `${duration(-s)} ago`;
}

/** A time as UTC, to the minute: `2026-11-16 14:05 UTC`. */
export const utc = (t: number): string =>
  `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** The JSON Schema at a dotted path, through properties, items and maps; undefined for none. */
function schemaAtPath(
  schema: JsonSchema | undefined,
  path: string | undefined
): JsonSchema | undefined {
  let s = plain(schema);
  for (const key of path === undefined ? [] : path.split('.')) {
    const props = s['properties'] as Record<string, JsonSchema> | undefined;
    if (props !== undefined && Object.hasOwn(props, key)) s = plain(props[key]);
    else if (s['type'] === 'array') s = plain(s['items'] as JsonSchema | undefined);
    else if (typeof s['additionalProperties'] === 'object')
      s = plain(s['additionalProperties'] as JsonSchema);
    else return undefined;
  }
  return s;
}

/** The description of a JSON Schema at a dotted path. */
function describedAt(schema: JsonSchema | undefined, path: string | undefined): string | undefined {
  const d = schemaAtPath(schema, path)?.['description'];
  return typeof d === 'string' && d !== '' ? d : undefined;
}

/** Whether the schema at a dotted path marks a person's id (bot-os.md D206: `person: true`). */
function personAt(schema: JsonSchema | undefined, path: string | undefined): boolean {
  const s = schemaAtPath(schema, path);
  return s?.['person'] === true || plain(s?.['items'] as JsonSchema | undefined)['person'] === true;
}

/** A schema without the `anyOf` of an optional or nullable value. */
function plain(schema: JsonSchema | undefined): JsonSchema {
  if (schema === undefined) return {};
  const choices = schema['anyOf'];
  if (!Array.isArray(choices)) return schema;
  const real = (choices as JsonSchema[]).filter((c) => c['type'] !== 'null');
  return real.length === 1
    ? {
        ...plain(real[0]),
        ...('description' in schema ? { description: schema['description'] } : {}),
        ...('person' in schema ? { person: schema['person'] } : {}),
      }
    : schema;
}

/** The output schema of the read a section shows. */
const outputOf = (w: Widget, reads: readonly MemberView[]): JsonSchema | undefined =>
  reads.find((r) => r.name === w.read)?.output;

/** A path's label: its schema's description, else its last key. */
const labelAt = (w: Widget, reads: readonly MemberView[], path: string): string =>
  describedAt(outputOf(w, reads), path) ?? path.split('.').at(-1) ?? path;

/** A section's label: its own, else its schema's at its path, else its path's last key. */
export function sectionLabel(w: Widget, reads: readonly MemberView[]): string | undefined {
  if (w.label !== undefined) return w.label;
  return w.path === undefined ? undefined : labelAt(w, reads, w.path);
}

/** A field or a column, with its label: its own, else its schema's, else its last key. */
export interface Field {
  path: string;
  label: string;
  /** Its schema marks a person's id, or a list of them (D206). */
  person?: true;
}

/**
 * A key/value section's fields: those it names, else every key of its value; or a table's columns,
 * within each of its rows (`within`).
 */
export function fieldsOf(
  w: Widget,
  reads: readonly MemberView[],
  value: unknown,
  list: readonly WidgetField[] | undefined,
  within?: string
): Field[] {
  const named =
    list ??
    (typeof value === 'object' && value !== null && !Array.isArray(value)
      ? Object.keys(value)
      : []);
  return named.map((f) => {
    const path = typeof f === 'string' ? f : (f.path ?? '');
    const own = typeof f === 'string' ? undefined : f.label;
    // A module widget's column of the row itself (D200): named after its widget.
    // A config field (D205): named after its path's last key.
    if (path === '' && typeof f === 'object')
      return {
        path,
        label:
          own ??
          f.widget?.split('/').at(-1) ??
          f.config?.split('.').at(-1)?.replace(/[{}$]/gu, '') ??
          '',
      };
    const full = join(join(w.path, within), path) ?? path;
    return {
      path,
      label: own ?? labelAt(w, reads, full),
      ...(personAt(outputOf(w, reads), full) ? { person: true as const } : {}),
    };
  });
}

/** The total a progress section counts towards: its number, or the value at its path. */
export function totalOf(w: Widget & { show: 'progress' }, output: unknown): number | undefined {
  if (typeof w.of === 'number') return w.of;
  const v = at(output, w.of);
  return typeof v === 'number' ? v : undefined;
}
