/**
 * Whether one schema's values fit another (bot-os.md D183): the check of an interface input's
 * contract against the members a node offers. A read's or an action's output must fit what the
 * contract expects of it, and what the contract sends, its input, what the member takes.
 *
 * The two are compared as JSON Schemas (zod's, `z.toJSONSchema`), structurally: their types, their
 * literals and enums, an object's required keys and its properties, an array's items, a record's
 * values, and the branches of a union. **It refuses only what surely does not fit**: what it cannot
 * judge (a reference, an intersection, a schema of any value) fits, so that the check never stops
 * a graph for what it does not understand. Pure.
 */
import { z } from 'zod';

/** A JSON Schema, as zod writes one: an object, or `true` / `false`. */
type Schema = Record<string, unknown> | boolean;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** A schema that says nothing: any value. */
const isAny = (s: Schema): boolean =>
  s === true ||
  (isRecord(s) &&
    Object.keys(s).every((k) => k === '$schema' || k === 'description' || k === 'title'));

/** The values a schema allows, when it names them (`const`, `enum`); undefined: not named. */
function valuesOf(s: Record<string, unknown>): unknown[] | undefined {
  if ('const' in s) return [s['const']];
  return Array.isArray(s['enum']) ? s['enum'] : undefined;
}

const typeOfValue = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v;

/** The JSON types a schema allows; undefined: not said. */
function typesOf(s: Record<string, unknown>): string[] | undefined {
  const t = s['type'];
  if (typeof t === 'string') return [t];
  if (Array.isArray(t)) return t.filter((x): x is string => typeof x === 'string');
  const values = valuesOf(s);
  return values === undefined ? undefined : [...new Set(values.map(typeOfValue))];
}

const allows = (types: readonly string[], t: string): boolean =>
  types.includes(t) || (t === 'integer' && types.includes('number'));

const show = (v: unknown): string => JSON.stringify(v);
const article = (t: string): string => (/^[aeiou]/u.test(t) ? `an ${t}` : `a ${t}`);
const branches = (s: Record<string, unknown>): Schema[] | undefined => {
  const b = s['anyOf'] ?? s['oneOf'];
  return Array.isArray(b) ? (b as Schema[]) : undefined;
};

/**
 * Why a value `a` allows may not be one `b` allows, at `at` (`.chats[]`); undefined when every one
 * fits, or when it cannot tell.
 */
export function unfit(a: Schema, b: Schema, at = 'it'): string | undefined {
  if (a === false) return undefined;
  if (b === false) return `${at} takes nothing`;
  if (isAny(b) || isAny(a)) return undefined;
  if (!isRecord(a) || !isRecord(b)) return undefined;
  // What it cannot judge fits.
  if ('$ref' in a || '$ref' in b || 'allOf' in a || 'not' in a || 'not' in b) return undefined;
  // A union: each of its branches must fit; into one, a value must fit one of its branches.
  const fromBranches = branches(a);
  if (fromBranches !== undefined) {
    for (const branch of fromBranches) {
      const why = unfit(branch, b, at);
      if (why !== undefined) return why;
    }
    return undefined;
  }
  const intoBranches = branches(b);
  if (intoBranches !== undefined) {
    const whys = intoBranches.map((branch) => unfit(a, branch, at));
    return whys.some((w) => w === undefined) ? undefined : whys[0];
  }
  if (Array.isArray(b['allOf']))
    for (const part of b['allOf'] as Schema[]) {
      const why = unfit(a, part, at);
      if (why !== undefined) return why;
    }
  const bValues = valuesOf(b);
  const aValues = valuesOf(a);
  if (bValues !== undefined) {
    if (aValues === undefined) {
      const t = typesOf(a);
      return `${at} may be any ${t === undefined ? 'value' : t.join(' or ')}, not only ${bValues.map(show).join(', ')}`;
    }
    const other = aValues.find((v) => !bValues.some((w) => show(w) === show(v)));
    return other === undefined
      ? undefined
      : `${at} may be ${show(other)}, not one of ${bValues.map(show).join(', ')}`;
  }
  const aTypes = typesOf(a);
  const bTypes = typesOf(b);
  if (aTypes !== undefined && bTypes !== undefined) {
    const other = aTypes.find((t) => !allows(bTypes, t));
    if (other !== undefined) return `${at} is ${article(other)}, not ${bTypes.join(' or ')}`;
  }
  // The literals it names fit the type expected: nothing more of them to compare.
  if (aValues !== undefined) return undefined;
  return objectUnfit(a, b, at) ?? arrayUnfit(a, b, at);
}

/** An object's: the keys `b` requires, required by `a`, and each property of both, fitting. */
function objectUnfit(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  at: string
): string | undefined {
  const aProps = isRecord(a['properties']) ? (a['properties'] as Record<string, Schema>) : {};
  const bProps = isRecord(b['properties']) ? (b['properties'] as Record<string, Schema>) : {};
  const aRequired = Array.isArray(a['required']) ? (a['required'] as string[]) : [];
  const bRequired = Array.isArray(b['required']) ? (b['required'] as string[]) : [];
  const aMore = a['additionalProperties'];
  const bMore = b['additionalProperties'];
  // An object `a` says nothing of (no properties, no record): what it holds is not known.
  const known = isRecord(a['properties']) || isRecord(aMore);
  for (const key of bRequired)
    if (known && !aRequired.includes(key))
      return key in aProps ? `${at}.${key} may be missing` : `${at}.${key} is missing`;
  for (const [key, sb] of Object.entries(bProps)) {
    const sa = aProps[key] ?? (isRecord(aMore) ? (aMore as Schema) : undefined);
    if (sa === undefined) continue;
    const why = unfit(sa, sb, `${at}.${key}`);
    if (why !== undefined) return why;
  }
  // A record's values, into a record: each of `a`'s, as one of its values.
  if (isRecord(bMore)) {
    for (const [key, sa] of Object.entries(aProps)) {
      if (key in bProps) continue;
      const why = unfit(sa, bMore as Schema, `${at}.${key}`);
      if (why !== undefined) return why;
    }
    if (isRecord(aMore)) return unfit(aMore as Schema, bMore as Schema, `${at}[*]`);
  }
  return undefined;
}

/** An array's items. */
function arrayUnfit(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  at: string
): string | undefined {
  const ai = a['items'];
  const bi = b['items'];
  return (isRecord(ai) || typeof ai === 'boolean') && (isRecord(bi) || typeof bi === 'boolean')
    ? unfit(ai, bi, `${at}[]`)
    : undefined;
}

const written = {
  input: new WeakMap<z.ZodType, Schema>(),
  output: new WeakMap<z.ZodType, Schema>(),
};

/** A zod schema as a JSON Schema, of what it takes (`input`) or gives (`output`); kept once made. */
export function schemaOf(schema: z.ZodType, io: 'input' | 'output'): Schema {
  const kept = written[io].get(schema);
  if (kept !== undefined) return kept;
  const made = z.toJSONSchema(schema, { io, unrepresentable: 'any' }) as Schema;
  written[io].set(schema, made);
  return made;
}

/** What a member of an interface takes and gives, as zod schemas: a read's, or an action's. */
export interface MemberSchemas {
  input?: z.ZodType | undefined;
  output?: z.ZodType | undefined;
}

/**
 * Why a member offered (`offered`) does not fit what a contract expects of it (`expected`), or
 * undefined: what the contract sends (its input) must be taken by the member, and what the member
 * gives (its output) must fit what the contract expects. A side either leaves unsaid fits.
 */
export function memberUnfit(
  member: string,
  offered: MemberSchemas,
  expected: MemberSchemas
): string | undefined {
  if (expected.input !== undefined && offered.input !== undefined) {
    const why = unfit(
      schemaOf(expected.input, 'output'),
      schemaOf(offered.input, 'input'),
      'its input'
    );
    if (why !== undefined) return `${member}: ${why}`;
  }
  if (expected.output !== undefined && offered.output !== undefined) {
    const why = unfit(
      schemaOf(offered.output, 'output'),
      schemaOf(expected.output, 'input'),
      'its output'
    );
    if (why !== undefined) return `${member}: ${why}`;
  }
  return undefined;
}
