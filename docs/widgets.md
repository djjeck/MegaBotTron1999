# Module widgets: writing, building and shipping one

A **module widget** is a React component a module ships, which a view draws in a table's column, a
gallery's card or a section of its own (bot-os.md D200). The shell provides only the mechanism: the
widget, its look and its libraries are the module's, and something is moved into the shell only once
several modules share it. A widget runs in the page, with the shell's own React, so it can be a
cell, a card or a section, and open a dialog over the page: the owner trusts their modules' authors
as they trust their plugins (P1). The reference is bot-os-api.md §2 (Views) and §7.1; the props are
`WidgetProps` in `packages/core/src/module-widget.ts`; the example this repository builds and tests
is `packages/web/test/widget-module/`.

Everything else in a module is plain `.ts` that Node runs as it is (§7). A widget is the one part
with a build step: JSX, bundled into an ES module, its **bundle**, which is checked in beside its
sources, so that installing a module never builds anything.

## Declaring it

The module's `module.json` lists its widgets by name, each its bundle and the widget API it was
built against (`WIDGET_API`, today `"3"`; the shell still draws a widget built for `"1"` or `"2"`,
whose props each later one only adds to):

```json
{
  "id": "shop",
  "version": "1.4.0",
  "api": "1",
  "provides": "@example/shop",
  "plugins": ["src/plugins.ts"],
  "widgets": {
    "content": { "bundle": "widgets/content.js", "api": "3" }
  }
}
```

The core checks each as the module loads. A widget whose `api` is none the shell draws, or whose
bundle is not in the module, is refused alone (the start prints why), and its place in a view says
why; the module and its plugins load. If `files` limits what an install keeps, it must keep the
bundle.

## Placing it

A view names a widget as `<module id>/<name>`, with the reads and actions of its node it may use,
the inputs of the view whose nodes' files it may show (`files`), and the options it is given:

```ts
// A section of its own: its value the read's at `path`.
{ show: 'widget', from: 'shop', read: 'summary', path: 'latest', label: 'Latest',
  widget: 'shop/content', reads: ['ad'], actions: ['rewrite', 'reroll'], files: ['cast'],
  options: { size: 'large' } }

// A table's column (a drawer's field, a gallery's badge too): its value the row's at `path`, or
// the row itself without one. It is neither sorted nor searched.
{ show: 'table', from: 'shop', read: 'ads', columns: ['seller', { widget: 'shop/content', label: 'Ad', actions: ['rewrite'] }] }

// A gallery's card, in the picture's place (`card` or `image`, one of them).
{ show: 'gallery', from: 'shop', read: 'ads', card: { widget: 'shop/content' }, caption: 'item' }
```

`reads` and `actions` are checked against the node bound to the leaf's input, as a row action's are,
and added to that input's members, so that its edge binds only to a node that offers them. A widget
may use no other: `read` and `act` refuse a name its placement does not give. `files` names
interface inputs of the view (the manifest's check refuses another), whose nodes' files the widget
may show besides its own node's (bot-os.md D220): wire the node that keeps them (a cast that keeps
the sellers' faces) to an input of the view, rather than copying its files. A module's widget is
drawn in a view only, never on a node's card in the editor.

## What it is given

Its bundle's default export is a function component of `WidgetProps`:

| Prop         | What it is                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------ |
| `api`        | The widget API the page draws, `"3"`                                                                         |
| `value`      | Its bound value: a section's read at its `path`; a column's or a card's, the row's at its `path`, or the row |
| `row`        | The row it is drawn for, in a table, a drawer or a gallery; `undefined` in a section                         |
| `options`    | Its placement's `options`, as written; `{}` without                                                          |
| `node`       | The node it reads and acts on: the one bound to its leaf's input                                             |
| `revision`   | One more each time the view hears its node change (D173), or an action ran on it: read again when it moves   |
| `read`       | `read(name, input?)`: one of the node's reads its placement names, as the view asks it; its value            |
| `act`        | `act(name, input?)`: one of its actions its placement names; its output. The view's leaves are read again    |
| `openDialog` | `openDialog(close => content, { title?, wide? })`: the page's dialog over the page; returns `close`          |
| `people`     | `people(ids)` (API `"2"`): the people these ids name, in order (below)                                       |
| `Chart`      | (API `"3"`) The shell's chart, a component: `<props.Chart chart={…} value={rows} />` (below)                 |
| `fileUrl`    | `fileUrl(name, from?)` (API `"3"`): a file's address, its node's or a `files` input's node's (below)         |
| `tokens`     | The view's theme tokens as CSS values: `tokens.accent` is `var(--view-accent)`, light or dark as the page is |

A widget that throws, or whose bundle does not load or exports no component, shows why in its place;
the rest of the page goes on. The dialog is the browser's modal `<dialog>`, in the view's body (its
tokens and its module's stylesheet hold there), at most the screen's height: its body scrolls, its
title bar and ✕ staying in sight (bot-os.md D221), so a long form needs no height of its own; it
stays open while the widget's row changes or goes, and closes with its button, Escape, or `close`.
Its content is drawn by the page, so a dialog that changes (a busy button, an answer) is a component
with its own state, given what it needs from the widget's props.

```tsx
import type { WidgetProps } from '@megabottron1999/core';
import { useEffect, useState } from 'react';

interface Ad {
  id: string;
  text: string;
}

export default function Content(props: WidgetProps<Ad>) {
  const [prompt, setPrompt] = useState<string>();
  useEffect(() => {
    void props
      .read<{ prompt: string }>('ad', { id: props.value.id })
      .then((a) => setPrompt(a.prompt));
  }, [props.value.id, props.revision]);
  return (
    <button
      type="button"
      style={{ borderColor: props.tokens.line }}
      onClick={() =>
        props.openDialog(
          (close) => (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void props.act('rewrite', { id: props.value.id }).then(close);
              }}
            >
              <p>{prompt}</p>
              <button>Rewrite</button>
            </form>
          ),
          { title: 'Ad', wide: true }
        )
      }
    >
      {props.value.text}
    </button>
  );
}
```

### People by name

A widget that shows people (who an ad was made for, who it is active for) keeps them by their stable
id, and asks the shell for their names (bot-os.md D206): `people(ids)` answers, in the order asked,
each a `WidgetPerson`: `{ id, known, username?, name?, bot?, label }`, `label` how the shell shows a
person (`@alice`, else their display name, else the id), `known` false for an id no running
connector has seen (show it as unknown, as the shell's cells do). A person it knows only by a
username is asked by it (bot-os.md D235: digits, a leading `-` for a chat, are an id; any other text
a username, `@` or not): a username some connector has seen answers as that person, and `id` is what
was asked, `@username`; one none has seen is `known` false, its `label` `@username` (the shell's
cells mark it `(unresolved)`). The page asks the instance once for every person drawn at the same
moment, and keeps each answer a minute; it rejects only when the instance gives no answer. Declare
`"api": "2"` for a widget that uses it, so that an older shell refuses it with why rather than
drawing it without `people`.

```tsx
import type { WidgetPerson, WidgetProps } from '@megabottron1999/core';
import { useEffect, useState } from 'react';

export default function Audience(props: WidgetProps<{ for: string[] }>) {
  const [people, setPeople] = useState<WidgetPerson[]>([]);
  const ids = props.value.for.join(',');
  useEffect(() => {
    void props.people(props.value.for).then(setPeople);
  }, [ids, props.revision]);
  return people.map((p) => (
    <span
      key={p.id}
      title={`id ${p.id}`}
      style={{ color: p.known ? undefined : props.tokens.muted }}
    >
      {p.known ? p.label : `${p.id} (${p.id.startsWith('@') ? 'unresolved' : 'unknown'})`}{' '}
    </span>
  ));
}
```

### The shell's chart

A widget that plots something draws the view's own chart (bot-os.md D219) rather than bundling a
library: `props.Chart` is a component, given a `chart` (a view's `chart` or `timeseries` leaf
without its read, as [views.md](views.md) says it) and the `value` it draws (its rows; or its
series, with `each`). It is drawn by Observable Plot, loaded once for the page, in the view's
colours, light or dark, as wide as its place, at a phone's width too; a time series' spans
(`ranges`), a measure picked of several (`pick`), a legend whose buttons hide a series, each point's
tooltip, its line broken where its points stop; and again each time its value changes, as the widget
reads anew at each `revision`. Declare `"api": "3"` for a widget that uses it.

```tsx
import type { WidgetProps } from '@megabottron1999/core';
import { useEffect, useState } from 'react';

interface Donation {
  at: string;
  verdict: 'counted' | 'not counted';
  coins: number;
}

export default function Donations(props: WidgetProps) {
  const [rows, setRows] = useState<Donation[]>([]);
  useEffect(() => {
    void props.read<{ donations: Donation[] }>('daily').then((d) => setRows(d.donations));
  }, [props.revision]);
  return (
    <props.Chart
      chart={{
        show: 'timeseries',
        label: 'Donations per day',
        x: 'at',
        interval: 'day',
        timeZone: 'Europe/Rome',
        series: 'verdict',
        stack: true,
        // The amount first, the count of items the other choice: one plotted at a time.
        y: [{ path: 'coins', label: 'Amount', unit: '₭' }, { label: 'Items' }],
        pick: true,
        ranges: true,
      }}
      value={rows}
      empty="No donation yet"
    />
  );
}
```

To choose the measure itself rather than offer the choice, a widget gives `y` the one it wants and
no `pick`.

### Files

`fileUrl(name)` is the address of a file its node keeps, for an `<img src>` or a link
(`GET /plugins/<node>/files/<name>`, from the page's address, behind the UI's login: a raster
picture inline, any other file as a download, never run in the page): no address built by hand.
`fileUrl(name, from)` is a file of the node bound to the view's input `from`, one its placement
names in `files` (bot-os.md D220); it throws for an input not named, and answers `undefined` while
that input is not wired, so that the widget shows a placeholder. Files are only read this way.

```tsx
const face = props.fileUrl(`face-${seller.id}.png`, 'cast');
return face === undefined ? <span>No cast wired</span> : <img src={face} alt={seller.name} />;
```

Its types come from `@megabottron1999/core`, which a module repository vendors already
(bot-os-api.md §7.5); they name no React type, so they bind the widget to no React version. **Import
them with `import type`**: esbuild drops that statement whole, where an inline
`import { type WidgetProps }` leaves an import of the core behind, which it would then bundle.

## One React

The page's import map maps `react`, `react/jsx-runtime` and `react-dom` to the shell's own: the
bundle keeps them as bare imports (`--external`), and gets, at run time, the very React the page
runs, so that its hooks work and its components are the page's. Bundle anything else it uses (a
library of its own is the module's to carry), and nothing of the shell's but these three.
`react-dom` gives `createPortal`, for a hover menu that a table's card would clip: portal it into
the view's body (`closest('[data-view-body]')`), where the view's tokens and stylesheet still hold.

## Building it

Keep the sources in the module (`widgets/src/content.tsx`) and the bundle beside them
(`widgets/content.js`), and check the bundle in. The module repository's own `package.json` (not the
module's: a module has no npm dependencies, §7.1) holds the tools, pinned to exact versions:

```json
{
  "devDependencies": {
    "esbuild": "0.28.2",
    "@types/react": "19.3.0"
  },
  "scripts": {
    "build:widgets": "esbuild \"modules/shop/widgets/src/*.tsx\" --bundle --format=esm --jsx=automatic --external:react --external:react-dom --external:react/jsx-runtime --target=es2022 --charset=utf8 --legal-comments=none --log-level=warning --outdir=modules/shop/widgets",
    "check:widgets": "npm run build:widgets && git diff --exit-code -- modules/shop/widgets/*.js",
    "ci": "npm run format:check && npm run lint && npm run typecheck && npm run check:widgets && npm run test:coverage"
  }
}
```

- **esbuild, pinned to an exact version**, as this repository pins its own (`npm run build:widgets`
  here builds the example). Its output is deterministic: the same sources and version give the same
  bytes, with no time and no absolute path in them (run it from the repository's root, so that the
  comments naming the sources are the same everywhere). Upgrading esbuild is a commit of its own,
  with the bundles it rebuilds.
- **Target the shell's browsers** (`--target=es2022`), not Node; the JSX is React's automatic
  runtime (`--jsx=automatic`), whose `react/jsx-runtime` is the page's.
- **`check:widgets` is part of `ci`**: it rebuilds the bundles and fails if they differ from those
  checked in (`git diff --exit-code`), so that a local run catches a bundle out of date as CI does.
  A bundle not yet added to git is not compared: add it in the commit that adds its sources.
- **Line endings:** mark the bundles as kept byte for byte, so that a Windows checkout
  (`core.autocrlf`) does not rewrite them and the check holds there too. In the repository's
  `.gitattributes`:

  ```gitattributes
  modules/*/widgets/*.js -text
  ```

- **Lint and format the sources, not the bundles:** add the bundles to `.prettierignore` and to
  ESLint's `ignores`. Type-check the sources with a `tsconfig.json` that has `"jsx": "react-jsx"`
  and the DOM's `lib` (the vendored shell's base, extended), and keep `import type` for types
  (ESLint's `@typescript-eslint/consistent-type-imports` with `fixStyle: 'separate-type-imports'`).
- **No version to bump for the browser:** the page loads a bundle by its content's hash (`?v=`) and
  keeps it for good, so a changed bundle loads anew even under the same module version (a module
  installed from a branch keeps its version across commits). Bump the version as a release of the
  module asks, not for the cache.
- **The widget API:** `api` in `module.json` says which `WidgetProps` the bundle was built against:
  `"1"`, `"2"` (`people`, D206) or `"3"` (`Chart` and `fileUrl`, D219, D220), the shell drawing all
  three. When the shell's moves on (bot-os.md P13: until launch it may change, with its modules),
  rebuild against the new types and change `api` with it.

## Checking it in CI

A step for GitHub Actions or Forgejo Actions, after the dependencies are installed (`npm ci`), that
fails when a bundle is not what its sources build:

```yaml
- name: Check the widgets' bundles against their sources
  run: |
    npm run build:widgets
    git diff --exit-code -- 'modules/*/widgets/*.js' || {
      echo "::error::A widget's bundle differs from what its sources build: run npm run build:widgets and commit it."
      exit 1
    }
```

It is what `check:widgets` does, with the error written for the run's page; a workflow that runs
`npm run ci` has it already.

## Trying it

Install the module (its folder, or its repository's link) and restart; add the view's node and wire
its input. The view loads the bundle from the instance (`GET /widgets/<module>/<name>.js?v=<hash>`,
behind the UI's login) the first time a widget of it is drawn. `npm run dev` here runs an instance
from the working tree, its modules in `.dev/data/modules/`.
