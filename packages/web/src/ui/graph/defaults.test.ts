import { describe, expect, it } from 'vitest';
import { ownerChanges, withDefaults } from './defaults.ts';

const SCHEMA = {
  type: 'object',
  properties: {
    host: { type: 'string' },
    port: { type: 'integer', default: 6667 },
    tags: { type: 'array', items: { type: 'string' }, default: ['/play'] },
    when: { type: 'object', additionalProperties: {}, default: {} },
    pace: {
      type: 'object',
      default: {},
      properties: { gap: { type: 'number', default: 17 }, night: { type: 'string' } },
    },
    full: {
      type: 'object',
      default: { gap: 20 },
      properties: {
        gap: { type: 'number', default: 17 },
        wake: { type: 'string', default: '08:30' },
      },
    },
    extra: { type: 'object', properties: { a: { type: 'number', default: 1 } } },
    needed: { type: 'object', properties: { b: { type: 'number', default: 2 } } },
    maybe: { anyOf: [{ type: 'string', default: 'x' }, { type: 'null' }] },
  },
  required: ['host', 'needed'],
};

describe('withDefaults', () => {
  it('fills each unset field from its default, nested objects within, as if typed', () => {
    expect(withDefaults(SCHEMA, undefined)).toEqual({
      port: 6667,
      tags: ['/play'],
      when: {},
      pace: { gap: 17 },
      full: { gap: 20, wake: '08:30' },
      needed: { b: 2 },
      maybe: 'x',
    });
  });

  it('never changes a value given, nor makes an optional object with no default', () => {
    const given = {
      host: 'example.net',
      port: 7000,
      pace: { night: '01:00' },
      full: 'not an object',
      tags: [],
    };
    expect(withDefaults(SCHEMA, given)).toEqual({
      host: 'example.net',
      port: 7000,
      tags: [],
      when: {},
      pace: { gap: 17, night: '01:00' },
      full: 'not an object',
      needed: { b: 2 },
      maybe: 'x',
    });
    expect(given.pace).toEqual({ night: '01:00' });
  });

  it('copies the defaults, and leaves a value alone without a schema', () => {
    const a = withDefaults(SCHEMA, undefined);
    (a['tags'] as string[]).push('/more');
    expect(withDefaults(SCHEMA, undefined)['tags']).toEqual(['/play']);
    expect(withDefaults(undefined, { a: 1 })).toEqual({ a: 1 });
    expect(withDefaults({ type: 'object' }, undefined)).toEqual({});
  });
});

describe('ownerChanges (D218)', () => {
  const change = (
    given: Record<string, unknown> | undefined,
    edit: (shown: Record<string, unknown>) => Record<string, unknown>
  ): Record<string, unknown> => {
    const shown = withDefaults(SCHEMA, given);
    return ownerChanges(given, shown, edit(structuredClone(shown)));
  };

  it('writes the key changed alone, the defaults left implicit', () => {
    expect(change({ host: 'example.net' }, (s) => ({ ...s, port: 7000 }))).toEqual({
      host: 'example.net',
      port: 7000,
    });
    expect(change(undefined, (s) => ({ ...s, host: 'example.net' }))).toEqual({
      host: 'example.net',
    });
  });

  it('walks into an object: one key changed under it writes that key alone', () => {
    expect(
      change({ host: 'h' }, (s) => ({ ...s, full: { ...(s['full'] as object), wake: '09:00' } }))
    ).toEqual({ host: 'h', full: { wake: '09:00' } });
    expect(
      change({ host: 'h', pace: { night: '01:00' } }, (s) => ({
        ...s,
        pace: { ...(s['pace'] as object), gap: 5 },
      }))
    ).toEqual({ host: 'h', pace: { night: '01:00', gap: 5 } });
  });

  it('writes a key set to its default, and takes out a key cleared', () => {
    expect(change({ host: 'h', port: 7000 }, (s) => ({ ...s, port: 6667 }))).toEqual({
      host: 'h',
      port: 6667,
    });
    expect(
      change({ host: 'h', port: 7000 }, (s) => {
        const next = { ...s };
        delete next['port'];
        return next;
      })
    ).toEqual({ host: 'h' });
  });

  it('writes a list or a value whole, and a value replacing what was not an object', () => {
    expect(change({ host: 'h' }, (s) => ({ ...s, tags: ['/play', '/go'] }))).toEqual({
      host: 'h',
      tags: ['/play', '/go'],
    });
    expect(change({ host: 'h', full: 'odd' }, (s) => ({ ...s, full: { gap: 1 } }))).toEqual({
      host: 'h',
      full: { gap: 1 },
    });
  });
});
