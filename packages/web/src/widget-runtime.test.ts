/**
 * How a module's widget shares the page's React (bot-os.md D200): the import map, and the modules
 * it maps to, which hand out what the app put on its global.
 */
import { describe, expect, it } from 'vitest';
import { IMPORT_MAP, SHARED, shimSource, WIDGET_HOST } from './widget-runtime.ts';

describe('the widgets’ runtime (D200)', () => {
  it('maps each shared module to its file, relative to the page', () => {
    expect(JSON.parse(IMPORT_MAP)).toEqual({
      imports: {
        react: './widget-runtime/react.js',
        'react/jsx-runtime': './widget-runtime/react-jsx-runtime.js',
        'react-dom': './widget-runtime/react-dom.js',
      },
    });
    expect(Object.keys(SHARED)).toEqual(['react', 'react/jsx-runtime', 'react-dom']);
  });

  it('hands out the app’s module, each name its build lists, but default and no identifier', () => {
    const src = shimSource('react', [
      'useState',
      'Children',
      'default',
      '__x',
      'not-a-name',
      'useState',
    ]);
    expect(src).toContain(`globalThis[Symbol.for(${JSON.stringify(WIDGET_HOST)})]`);
    expect(src).toContain('host["react"]');
    expect(src).toContain('export default m;');
    expect(src).toContain('export const { Children, __x, useState } = m;');
    expect(src).toContain("react is shared with a widget by a view's page only");
    expect(src.endsWith('\n')).toBe(true);
    expect(shimSource('react-dom', [])).not.toContain('export const');
  });
});
