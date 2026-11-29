/**
 * Whether one schema's values fit another (bot-os.md D183), as JSON Schemas: refused only where
 * they surely do not, and what cannot be judged fits.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { memberUnfit, schemaOf, unfit } from './schema-fit.ts';

/** Why `a`'s values may not fit `b`, both zod schemas: `a` as it gives, `b` as it takes. */
const why = (a: z.ZodType, b: z.ZodType): string | undefined =>
  unfit(schemaOf(a, 'output'), schemaOf(b, 'input'));

describe('a value fitting a schema', () => {
  it('fits a type in it, a number an integer, and anything into any', () => {
    expect(why(z.string(), z.string())).toBeUndefined();
    expect(why(z.number().int(), z.number())).toBeUndefined();
    expect(why(z.string(), z.unknown())).toBeUndefined();
    expect(why(z.number(), z.string())).toBe('it is a number, not string');
    expect(why(z.array(z.string()), z.object({}))).toBe('it is an array, not object');
    expect(unfit(true, false)).toBe('it takes nothing');
    expect(unfit(false, { type: 'string' })).toBeUndefined();
  });

  it('cannot tell of a value of any kind, a reference or an intersection: they fit', () => {
    expect(why(z.unknown(), z.number())).toBeUndefined();
    expect(unfit({ $ref: '#/x' }, { type: 'number' })).toBeUndefined();
    expect(unfit({ type: 'number' }, { $ref: '#/x' })).toBeUndefined();
    expect(unfit({ allOf: [{ type: 'string' }] }, { type: 'number' })).toBeUndefined();
    expect(unfit({ not: { type: 'string' } }, { type: 'number' })).toBeUndefined();
    expect(unfit({ type: 'string' }, { not: { type: 'string' } })).toBeUndefined();
    expect(unfit([] as never, { type: 'string' })).toBeUndefined();
  });

  it('fits a literal or an enum into its type, or into one that names it', () => {
    expect(why(z.literal('a'), z.string())).toBeUndefined();
    expect(why(z.enum(['a', 'b']), z.enum(['a', 'b', 'c']))).toBeUndefined();
    expect(why(z.enum(['a', 'd']), z.enum(['a', 'b']))).toBe('it may be "d", not one of "a", "b"');
    expect(why(z.string(), z.literal('a'))).toBe('it may be any string, not only "a"');
    expect(unfit({}, { const: 1 })).toBeUndefined();
    expect(unfit({ description: 'x', title: 'y' }, { enum: [1] })).toBeUndefined();
    expect(unfit({ minimum: 1 }, { enum: [1] })).toBe('it may be any value, not only 1');
    expect(why(z.literal(1), z.string())).toBe('it is a number, not string');
    expect(unfit({ type: ['string', 'null'] }, { type: ['string', 'null'] })).toBeUndefined();
    expect(unfit({ enum: [null, [1]] }, { type: ['null', 'array'] })).toBeUndefined();
  });

  it('fits each branch of a union, into one of the other’s', () => {
    expect(why(z.union([z.string(), z.number()]), z.union([z.number(), z.string()]))).toBe(
      undefined
    );
    expect(why(z.union([z.string(), z.boolean()]), z.string())).toBe('it is a boolean, not string');
    expect(why(z.string().nullable(), z.string())).toBe('it is a null, not string');
    expect(unfit({ anyOf: [{ type: 'string' }, { type: 'number' }] }, { type: 'string' })).toBe(
      'it is a number, not string'
    );
    expect(
      why(
        z.union([z.object({ a: z.string() }), z.object({ a: z.number() })]),
        z.object({ a: z.string() })
      )
    ).toBe('it.a is a number, not string');
    // zod writes a union of types as its list of them.
    expect(why(z.boolean(), z.union([z.string(), z.number()]))).toBe(
      'it is a boolean, not string or number'
    );
    expect(unfit({ type: 'boolean' }, { anyOf: [{ type: 'string' }, { type: 'number' }] })).toBe(
      'it is a boolean, not string'
    );
    expect(unfit({ type: 'string' }, { allOf: [{ type: 'string' }, { type: 'number' }] })).toBe(
      'it is a string, not number'
    );
  });

  it('fits an object with each key it requires, and each property fitting, at its path', () => {
    const expected = z.object({ chat: z.string(), at: z.object({ t: z.number() }) });
    expect(
      why(
        z.object({ chat: z.string(), at: z.object({ t: z.number() }), more: z.boolean() }),
        expected
      )
    ).toBeUndefined();
    expect(why(z.object({ at: z.object({ t: z.number() }) }), expected)).toBe('it.chat is missing');
    expect(
      why(z.object({ chat: z.string().optional(), at: z.object({ t: z.number() }) }), expected)
    ).toBe('it.chat may be missing');
    expect(why(z.object({ chat: z.string(), at: z.object({ t: z.string() }) }), expected)).toBe(
      'it.at.t is a string, not number'
    );
    // An object said of nothing (any object): what it holds is not known.
    expect(unfit({ type: 'object' }, schemaOf(expected, 'input'))).toBeUndefined();
  });

  it('fits a record’s values, and an object’s properties into one', () => {
    const counts = z.record(z.string(), z.number());
    expect(why(z.record(z.string(), z.number().int()), counts)).toBeUndefined();
    expect(why(z.record(z.string(), z.string()), counts)).toBe('it[*] is a string, not number');
    expect(why(z.object({ a: z.number(), b: z.string() }), counts)).toBe(
      'it.b is a string, not number'
    );
    // A record into an object: each property it has from the record's values.
    expect(why(counts, z.object({ n: z.string().optional() }))).toBe(
      'it.n is a number, not string'
    );
  });

  it('fits an array’s items', () => {
    expect(why(z.array(z.number()), z.array(z.number()))).toBeUndefined();
    expect(why(z.array(z.string()), z.array(z.number()))).toBe('it[] is a string, not number');
    expect(unfit({ type: 'array' }, { type: 'array', items: { type: 'number' } })).toBeUndefined();
  });

  it('keeps each schema written once', () => {
    const s = z.object({ a: z.string() });
    expect(schemaOf(s, 'output')).toBe(schemaOf(s, 'output'));
    expect(schemaOf(s, 'input')).not.toBe(schemaOf(s, 'output'));
  });
});

describe('a member as a contract expects it (D183)', () => {
  const sent = z.object({ chat: z.string(), t: z.number() });

  it('takes what the contract sends, and gives what it expects', () => {
    // What the contract sends must be taken: the member may want less, never more.
    expect(
      memberUnfit('actions.sent', { input: z.object({ chat: z.string() }) }, { input: sent })
    ).toBeUndefined();
    expect(
      memberUnfit(
        'actions.sent',
        { input: z.object({ chat: z.string(), id: z.string() }) },
        { input: sent }
      )
    ).toBe('actions.sent: its input.id is missing');
    // What the member gives must fit what the contract expects back.
    expect(memberUnfit('state.bot', { output: z.number() }, { output: z.string() })).toBe(
      'state.bot: its output is a number, not string'
    );
    expect(memberUnfit('state.bot', { output: z.string() }, { output: z.string() })).toBe(
      undefined
    );
    // A side either leaves unsaid fits.
    expect(memberUnfit('state.bot', {}, { output: z.string(), input: sent })).toBeUndefined();
  });
});
