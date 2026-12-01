/**
 * The web UI's build (docs/bot-os.md D43): Vite bundles the React app of `src/ui/` into `dist/`,
 * which the UI's server (`src/server/web-server.ts`) serves. The repository's only build step:
 * `npm run build`, in CI and in MegaBotTron1999's image.
 *
 * It adds what a module's widget needs to share the app's React (D200, `src/widget-runtime.ts`):
 * the import map, first in `index.html`'s head, and the modules it maps to
 * (`dist/widget-runtime/*.js`), each exporting what the app's copy of its module exports.
 */
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import { IMPORT_MAP, SHARED, shimSource } from './src/widget-runtime.ts';

const require = createRequire(import.meta.url);

/** The import map and the shared modules' files (D200). */
function widgetRuntime(): Plugin {
  return {
    name: 'megabottron1999-widget-runtime',
    transformIndexHtml: () => [
      {
        tag: 'script',
        attrs: { type: 'importmap' },
        children: IMPORT_MAP,
        injectTo: 'head-prepend',
      },
    ],
    generateBundle() {
      for (const [specifier, file] of Object.entries(SHARED))
        this.emitFile({
          type: 'asset',
          fileName: file,
          source: shimSource(specifier, Object.keys(require(specifier) as object)),
        });
    },
  };
}

export default defineConfig({
  root: import.meta.dirname,
  // Relative asset paths, so that the app works under any path the proxy gives it.
  base: './',
  plugins: [widgetRuntime()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Monaco's chunks (the script editor, docs/bot-os.md D78) are large, and loaded only when a
    // script is opened; the app's own stays small.
    chunkSizeWarningLimit: 8000,
    rolldownOptions: {
      // React Flow marks its modules "use client", for React's server components, which this app
      // does not use: the directive means nothing in a client bundle.
      onwarn(warning, warn) {
        if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
      },
    },
  },
});
