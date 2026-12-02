/**
 * A config filled with its schema's defaults (D55): each property left unset that has a `default`
 * takes it, as if the owner had typed it, so that a form shows every value in force and the graph
 * says it. An object property is filled within, from its own default (`{}` included) and its
 * children's: when it is given, has a default, or is required; an optional object with no default
 * is left out, not made. A value given is never changed.
 */
import type { JsonSchema } from '#src/ui/api.ts';
import { mediaLimits } from './MediaField.tsx';

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const copy = <T>(v: T): T => structuredClone(v);

/** The schema of a value that may be null: its other branch. */
export function plain(schema: JsonSchema): JsonSchema {
  const options = (schema['anyOf'] ?? schema['oneOf']) as JsonSchema[] | undefined;
  return options?.find((o) => o['type'] !== 'null') ?? schema;
}

/** `value` with the defaults of `schema` (an object's) filled in where it leaves them unset. */
export function withDefaults(
  schema: JsonSchema | undefined,
  value: Readonly<Record<string, unknown>> | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...value };
  if (schema === undefined) return out;
  const object = plain(schema);
  const properties = (object['properties'] ?? {}) as Record<string, JsonSchema>;
  const required = (object['required'] ?? []) as string[];
  for (const [key, property] of Object.entries(properties)) {
    const given = out[key];
    const fallback = property['default'] ?? plain(property)['default'];
    const inner = plain(property);
    // A media (D155) is a file the owner picks: never one made of defaults.
    if (
      inner['type'] === 'object' &&
      inner['properties'] !== undefined &&
      mediaLimits(property) === undefined
    ) {
      if (given !== undefined && !isRecord(given)) continue;
      const base = given ?? (isRecord(fallback) ? fallback : undefined);
      if (base === undefined && !required.includes(key)) continue;
      out[key] = withDefaults(inner, base === undefined ? undefined : copy(base));
    } else if (given === undefined && fallback !== undefined) out[key] = copy(fallback);
  }
  return out;
}

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * A config after a change in its form (D218): `given`, the config as written, with only what the
 * owner changed applied, where `shown` (`given` with its defaults filled in) and `next` (the form's
 * value after the change) differ. A default the owner left alone stays implicit, not written; a key
 * set, to its default too, is written; a key taken out (a field cleared, or one that no longer
 * applies) is taken out, its default then in force. An object is walked into, so that one key
 * changed under it writes that key alone.
 */
export function ownerChanges(
  given: Readonly<Record<string, unknown>> | undefined,
  shown: Readonly<Record<string, unknown>>,
  next: Readonly<Record<string, unknown>>
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...given };
  for (const key of new Set([...Object.keys(shown), ...Object.keys(next)])) {
    const before = shown[key];
    const after = next[key];
    if (same(before, after)) continue;
    const kept = out[key];
    if (after === undefined) delete out[key];
    else if (isRecord(before) && isRecord(after) && (kept === undefined || isRecord(kept)))
      out[key] = ownerChanges(kept, before, after);
    else out[key] = after;
  }
  return out;
}
