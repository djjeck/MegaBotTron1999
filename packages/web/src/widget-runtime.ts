/**
 * How a module's widget shares the page's React (docs/bot-os.md D200). A widget's bundle leaves
 * `react`, `react/jsx-runtime` and `react-dom` as bare imports (esbuild's `--external`); the page's
 * import map (`IMPORT_MAP`, the first script of `index.html`, which Vite's build puts there) maps
 * each to a small module of the built app (`widget-runtime/<file>`, `shimSource`), which hands out
 * what the app put on a global (`WIDGET_HOST`) before it imported any widget: the app's own React,
 * one instance, so that a widget's hooks and context are the page's. Shared by the build
 * (`vite.config.ts`), the app (`ui/view/ModuleWidget.tsx`) and the server, whose CSP allows that
 * one inline script by its hash (`web-server.ts`). Nothing here runs in Node or in the browser
 * only.
 */

/** The global (`Symbol.for` it) on which the app puts its React for the widgets. */
export const WIDGET_HOST = 'megabottron1999.widget-host';

/** The modules a widget shares with the page, each the file of the app that hands it out. */
export const SHARED: Readonly<Record<string, string>> = {
  react: 'widget-runtime/react.js',
  'react/jsx-runtime': 'widget-runtime/react-jsx-runtime.js',
  'react-dom': 'widget-runtime/react-dom.js',
};

/**
 * The page's import map, as `index.html` holds it: each shared module to its file, relative to the
 * page (a view's page is `/v/<path>/`, the app under it, D170).
 */
export const IMPORT_MAP = JSON.stringify({
  imports: Object.fromEntries(Object.entries(SHARED).map(([name, file]) => [name, `./${file}`])),
});

/** A name a module may export: an identifier, and not `default`. */
const EXPORTABLE = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

/**
 * The module that hands out a shared module (`specifier`) of the app's: its default export the
 * module itself, and each of its `names` (as `Object.keys` of it lists them at the build) a named
 * export. It throws when the app has not put it on the global, so that a widget loaded outside
 * a view's page fails with why rather than with a second React.
 */
export function shimSource(specifier: string, names: readonly string[]): string {
  const exported = [...new Set(names)].filter((n) => EXPORTABLE.test(n) && n !== 'default').sort();
  const lines = [
    `// The page's own ${specifier}, for a module's widget (docs/bot-os.md D200). Made by the build.`,
    `const host = globalThis[Symbol.for(${JSON.stringify(WIDGET_HOST)})];`,
    `const m = host === undefined ? undefined : host[${JSON.stringify(specifier)}];`,
    `if (m === undefined) throw new Error(${JSON.stringify(
      `${specifier} is shared with a widget by a view's page only`
    )});`,
    'export default m;',
  ];
  if (exported.length > 0) lines.push(`export const { ${exported.join(', ')} } = m;`);
  return `${lines.join('\n')}\n`;
}
