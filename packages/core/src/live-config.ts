/**
 * A node's live config (docs/bot-os.md D205): the keys of its config its plugin marks live
 * (`configLive`), which a save of the graph puts in force without a restart and a view may edit.
 *
 * - **A live path** is dotted, each part a key or `*`, any one key (a map's, as a category's):
 *   `pauseOnGameHealth`, `ads.*.weight`. It covers its key and all that is under it.
 * - **A view's config field** names a path whose parts may be its row's values (`{$row.<path>}`)
 *   or its selector's (`{$selector}`), filled in on the page: `ads.{$row.id}.weight`. The check
 *   takes each such part as any key, which only a `*` of a live path covers.
 * - **Put in force** by grafting: the live parts of the config saved are copied onto the config
 *   the node runs with, and nothing else; the core compares the result with the config saved to
 *   tell whether a restart is still needed. Grafting walks objects and maps only: a list on the way
 *   is left as it runs (its change then needs a restart).
 *
 * Nothing in here knows of any game.
 */
import { z } from 'zod';

/** A JSON Schema, as zod writes it. */
type JsonSchema = Record<string, unknown>;

/** A config's schema as a JSON Schema, as written (its input); open where zod cannot write it. */
export function configJson(schema: z.ZodType): JsonSchema {
  try {
    return z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }) as JsonSchema;
  } catch {
    return {};
  }
}

/** A schema without its optional wrapper: the one of an `anyOf` that is not null. */
function plainSchema(s: JsonSchema | undefined): JsonSchema {
  const choices = s?.['anyOf'];
  if (Array.isArray(choices)) {
    const real = (choices as JsonSchema[]).filter((c) => c['type'] !== 'null');
    if (real.length === 1) return plainSchema(real[0]);
  }
  return s ?? {};
}

/** A key of a config path: letters, digits, `_`, `$` and `-`. */
const KEY = '[A-Za-z0-9_$-]+';
/** A live path, as a manifest's `configLive` says it: dotted keys, `*` for any one. */
export const LIVE_PATH = new RegExp(`^(?:${KEY}|\\*)(?:\\.(?:${KEY}|\\*))*$`, 'u');
/** A part of a view's config field filled in on the page: a row's value, or the selector's. */
const REF = `\\{\\$(?:row(?:\\.${KEY})*|selector)\\}`;
/** A view's config field: dotted keys, each may be `{$row.<path>}` or `{$selector}`. */
export const CONFIG_REF = new RegExp(`^(?:${KEY}|${REF})(?:\\.(?:${KEY}|${REF}))*$`, 'u');

/** A config field's part: a key, or a value filled in on the page (a row's path, the selector). */
export type RefPart = { key: string } | { row: string } | { selector: true };

/** A view's config field, part by part (`ads.{$row.id}.weight`). */
export function refParts(ref: string): RefPart[] {
  return (ref.match(/\{[^}]*\}|[^.{}]+/gu) ?? []).map((p): RefPart => {
    if (p === '{$selector}') return { selector: true };
    if (p.startsWith('{$row')) return { row: p.slice('{$row'.length, -1).replace(/^\./u, '') };
    return { key: p };
  });
}

const record = (v: unknown): Record<string, unknown> | undefined =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : undefined;

/** Whether a path of keys is live: some live path is its start, `*` matching any one key. */
export function isLive(live: readonly string[], path: readonly string[]): boolean {
  return live.some((p) => {
    const parts = p.split('.');
    return parts.length <= path.length && parts.every((k, i) => k === '*' || k === path[i]);
  });
}

/**
 * Whether every path a config field may stand for is live: its parts filled in on the page
 * (`undefined`) are any key, which only a live path's `*` covers.
 */
export function coversAll(live: readonly string[], path: readonly (string | undefined)[]): boolean {
  return live.some((p) => {
    const parts = p.split('.');
    return (
      parts.length <= path.length &&
      parts.every((k, i) => k === '*' || (path[i] !== undefined && k === path[i]))
    );
  });
}

const stable = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) =>
    record(x) === undefined
      ? x
      : Object.fromEntries(
          Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : 1))
        )
  ) ?? 'undefined';

/** The live parts of `from` copied onto `onto` along one live path; `onto` left as it is. */
function graftAlong(onto: unknown, from: unknown, parts: readonly string[]): unknown {
  if (parts.length === 0) return from === undefined ? undefined : structuredClone(from);
  const o = record(onto);
  const f = record(from);
  // Only objects and maps are walked: anything else on the way is left as it runs.
  if ((onto !== undefined && o === undefined) || (from !== undefined && f === undefined))
    return onto;
  const [k = '', ...rest] = parts;
  const keys = k === '*' ? new Set([...Object.keys(o ?? {}), ...Object.keys(f ?? {})]) : [k];
  const out: Record<string, unknown> = { ...o };
  for (const key of keys) {
    const next = graftAlong(o?.[key], f?.[key], rest);
    if (next === undefined) delete out[key];
    else out[key] = next;
  }
  return o === undefined && Object.keys(out).length === 0 ? undefined : out;
}

/**
 * A running config with the live parts of a saved one copied onto it (D205): what the node runs
 * with once a save is put in force without a restart. The configs are as written in the graph.
 */
export function graftLive(
  running: Record<string, unknown> | undefined,
  saved: Record<string, unknown> | undefined,
  live: readonly string[]
): Record<string, unknown> | undefined {
  let out: unknown = running;
  for (const p of live) out = graftAlong(out ?? {}, saved ?? {}, p.split('.'));
  const r = record(out);
  return r === undefined || (running === undefined && Object.keys(r).length === 0) ? running : r;
}

/** The paths, dotted, under the live paths where two configs differ: what a live save changed. */
export function liveChanges(
  a: Record<string, unknown> | undefined,
  b: Record<string, unknown> | undefined,
  live: readonly string[]
): string[] {
  const out = new Set<string>();
  const walk = (x: unknown, y: unknown, parts: readonly string[], at: string[]): void => {
    // Walked on while each side is an object or absent (a category added or taken out).
    const walked = (v: unknown): boolean => v === undefined || record(v) !== undefined;
    if (parts.length === 0 || !walked(x) || !walked(y) || (x === undefined && y === undefined)) {
      if (stable(x) !== stable(y)) out.add(at.join('.'));
      return;
    }
    const [k = '', ...rest] = parts;
    const [rx, ry] = [record(x) ?? {}, record(y) ?? {}];
    const keys = k === '*' ? new Set([...Object.keys(rx), ...Object.keys(ry)]) : [k];
    for (const key of keys) walk(rx[key], ry[key], rest, [...at, key]);
  };
  for (const p of live) walk(a ?? {}, b ?? {}, p.split('.'), []);
  return [...out].filter((p) => p !== '');
}

/** The value at a path of keys, or undefined. */
export function configValueAt(v: unknown, path: readonly string[]): unknown {
  let at = v;
  for (const k of path) at = record(at)?.[k];
  return at;
}

/**
 * A config with the value at a path of keys set (`undefined`: the key taken out, its default
 * holding), its objects made on the way; a copy, the one given left as it is.
 */
export function setAt(
  config: Record<string, unknown> | undefined,
  path: readonly string[],
  value: unknown
): Record<string, unknown> {
  const out = structuredClone(config ?? {});
  let at: Record<string, unknown> = out;
  for (const k of path.slice(0, -1)) {
    const next = record(at[k]);
    const made = next ?? {};
    at[k] = made;
    at = made;
  }
  const last = path.at(-1) ?? '';
  if (value === undefined) delete at[last];
  else at[last] = structuredClone(value);
  return out;
}

/**
 * The schema of a config at a path, through objects' properties and maps' values; a part
 * `undefined` (a `*`, or one filled in on the page) is any key: a map's value, or `'open'` for an
 * object of named keys. `'open'` where the schema says nothing; undefined where it has no such path.
 */
export function configSchemaAt(
  schema: JsonSchema,
  path: readonly (string | undefined)[]
): JsonSchema | 'open' | undefined {
  let s = plainSchema(schema);
  for (const k of path) {
    if (s['type'] === undefined && s['properties'] === undefined) return 'open';
    const props = s['properties'] as Record<string, JsonSchema> | undefined;
    const more = s['additionalProperties'];
    if (k !== undefined && props !== undefined && Object.hasOwn(props, k))
      s = plainSchema(props[k]);
    else if (typeof more === 'object' && more !== null) s = plainSchema(more as JsonSchema);
    else if (k === undefined && props !== undefined) return 'open';
    else return undefined;
  }
  return s;
}

/** What a view edits of a config (D205): a yes or no, a number, a text, or one of a choice. */
export function editableKind(
  s: JsonSchema | 'open'
): 'boolean' | 'number' | 'text' | 'choice' | undefined {
  if (s === 'open') return undefined;
  if (Array.isArray(s['enum'])) return 'choice';
  const t = s['type'];
  if (t === 'boolean') return 'boolean';
  if (t === 'number' || t === 'integer') return 'number';
  if (t === 'string') return 'text';
  return undefined;
}
