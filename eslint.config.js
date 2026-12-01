import js from '@eslint/js';
import importPlugin from 'eslint-plugin-import';
import simpleImportSort from 'eslint-plugin-simple-import-sort';
import unusedImports from 'eslint-plugin-unused-imports';
import tseslint from 'typescript-eslint';

const PARENT_IMPORTS = {
  group: ['../*', '../**'],
  message:
    "Use the package's #src/* alias, or another package's name, for cross-directory imports. Keep ./foo for same-directory imports.",
};

/** Production code never depends on test code, so it can be shipped without it. */
const TEST_IMPORTS = {
  regex: '^(#test/|@[\\w-]+/[\\w-]+/test/)',
  message: 'Only tests may import the test helpers.',
};

const TESTS = ['**/*.test.ts', '**/*.test.tsx'];

/** The rule with the given patterns, `../` always among them. */
const restrict = (...patterns) => ({
  'no-restricted-imports': ['error', { patterns: [PARENT_IMPORTS, ...patterns] }],
});

export default tseslint.config(
  // Coverage reports and the web UI's build, git-ignored: the flat config does not read
  // .gitignore.
  // A module widget's bundle, as esbuild builds it (docs/widgets.md), is checked by
  // `check:widgets`, not linted.
  { ignores: ['coverage/', '**/dist/', 'packages/web/test/widget-module/widgets/*.js'] },
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    plugins: {
      import: importPlugin,
      'simple-import-sort': simpleImportSort,
      'unused-imports': unusedImports,
    },
    rules: {
      // Only dead imports are removed automatically; other unused code is left to review.
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        {
          prefer: 'type-imports',
          fixStyle: 'inline-type-imports',
          disallowTypeAnnotations: false,
        },
      ],
      'import/consistent-type-specifier-style': ['error', 'prefer-inline'],
      'import/no-duplicates': ['error', { 'prefer-inline': true }],
      'unused-imports/no-unused-imports': 'error',
      ...restrict(),
      // One group, so autofix never inserts blank lines between categories: packages, then
      // the #src and #test aliases, then relative imports, then side-effect imports.
      'simple-import-sort/imports': [
        'error',
        { groups: [['^@?\\w', '^#src(?:/.*|$)', '^#test(?:/.*|$)', '^\\.', '^\\u0000']] },
      ],
      'simple-import-sort/exports': 'error',
    },
  },
  // Production code (the entry point, each package's sources and tools): no test helpers.
  {
    files: ['src/**/*.ts', 'packages/*/src/**/*.{ts,tsx}', 'packages/*/tools/**/*.ts'],
    ignores: TESTS,
    rules: restrict(TEST_IMPORTS),
  },
  {
    // The shell's core knows nothing of any game, nor of the other packages (docs/bot-os-api.md
    // §6): only itself, the charts' package (D174), zod, resvg (the render service), Plot and
    // linkedom (a chart's picture) and Node.
    files: ['packages/core/src/**/*.ts'],
    ignores: TESTS,
    rules: restrict(TEST_IMPORTS, {
      regex: '^@megabottron1999/(?!chart/)',
      message: 'The core imports only itself, and the charts’ package.',
    }),
  },
  {
    // The web UI's app (docs/bot-os.md D43) imports the core's types only, in `import type`
    // statements, which the bundler always drops: an inline `type` specifier would leave
    // `import {} from …` behind, and pull the core's Node modules into the browser's bundle.
    files: ['packages/web/src/ui/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
      ],
      'import/consistent-type-specifier-style': ['error', 'prefer-top-level'],
      'import/no-duplicates': ['error', { 'prefer-inline': false }],
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              // But the charts' package (bot-os.md D174), made to be shared with the server's
              // picture: it imports nothing of the shell (the rule below).
              regex: '^@megabottron1999/(?!chart/)',
              allowTypeImports: true,
              message: 'The app imports only the shell’s types (`import type … from`).',
            },
          ],
        },
      ],
    },
  },
  {
    // The charts' package (bot-os.md D174) is the core's and the app's alike: it imports nothing
    // of the shell, so that the app's bundle takes none of the core's Node modules with it.
    files: ['packages/chart/src/**/*.ts'],
    ignores: TESTS,
    rules: restrict(TEST_IMPORTS, {
      regex: '^@megabottron1999/',
      message: 'The charts’ package imports nothing of the shell.',
    }),
  },
  {
    // A module's widget (docs/widgets.md), as its tests' example: esbuild bundles it, so its types
    // come in `import type` statements, which it drops whole (an inline `type` specifier would
    // leave the import behind, and bundle the core).
    files: ['packages/web/test/widget-module/widgets/src/**/*.tsx'],
    rules: {
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'separate-type-imports' },
      ],
      'import/consistent-type-specifier-style': ['error', 'prefer-top-level'],
    },
  },
  {
    // The app's tests are not bundled: one may run what the app makes against the shell itself (a
    // script's export, on the dev kit).
    files: ['packages/web/src/ui/**/*.test.{ts,tsx}'],
    rules: { '@typescript-eslint/no-restricted-imports': 'off' },
  }
);
