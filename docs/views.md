# Views: a cookbook

A **view** is a node whose page shows the nodes wired to it (bot-os.md D170): a dashboard at
`/v/<path>/`, behind the web UI's login. This page shows every element a view may hold, each with a
short, complete example, then a whole dashboard. The reference is bot-os-api.md §2 (Views); the
schema is `packages/core/src/widgets.ts`.

## How a view is made

A module ships a view as a plugin of kind `view` whose manifest declares `view`; the owner adds its
node in the editor and draws an edge from each node it shows to one of its inputs. The image's
generic `view` plugin takes the same `view` from its node's config, for the owner's own pages.

Every example below reads a made-up shop, a node of plugin `shop` whose interface offers these reads
and actions:

```ts
interface: {
  state: {
    summary: { help: 'Its counts', output: z.object({ ads: z.number(), queued: z.number(), donated: z.number(), since: z.string() }) },
    ads: { help: 'Its ads', output: z.array(z.object({ id: z.string(), item: z.string(), pictures: z.array(z.string()), cover: z.string(), category: z.string(), seller: z.string(), rev: z.number() })) },
    players: { help: 'Its players', output: z.array(z.object({ id: z.string(), name: z.string(), level: z.number(), triggers: z.array(z.string()), lastTurn: z.number() })) },
    player: { help: 'One player', input: z.object({ id: z.string() }), output: z.object({ drops: z.array(z.string()), pricing: z.object({ rate: z.number() }) }) },
    donations: { help: 'Its donations', output: z.array(z.object({ id: z.string(), from: z.string(), coins: z.number(), counted: z.boolean(), verdict: z.string(), at: z.string() })) },
  },
  actions: {
    advertise: { help: 'Writes an ad again', input: z.object({ item: z.string(), again: z.boolean().optional() }) },
    price: { help: 'Prices a donation', input: z.object({ id: z.string(), coins: z.number() }) },
  },
},
settings: z.object({ rate: z.number().default(1), minCoins: z.number().default(10) }),
```

The view's manifest names its input, then its page:

```ts
manifest: {
  id: 'shop-view',
  kinds: ['view'],
  description: "The shop's dashboard",
  inputs: { shop: { type: 'interface', plugin: 'shop', optional: true } },
  view: { title: 'Shop', sections: [/* the elements below */] },
},
```

**Two words to keep apart.** `show` names the kind of a section (`'table'`, `'tabs'`), and nothing
else. `format` says how a value is drawn (`'number'`, `'badge'`), on a column, a stat or a badge.
`from` names the input a section reads; a picture's `source` says where its file is (`'files'` or
`'media'`).

## The leaves

Each leaf is a card of its own. It names its input (`from`), its read, the read's `input` if it
takes one, a `path` into its output, a `label` (else the output's description there), and what it
says when empty (`empty`, else `Nothing yet`). While its read is asked it says so; a read that fails
breaks its card alone, naming the input and the read. **Its read is asked again as its node
changes** (bot-os.md D173): the view hears its nodes' changes as the core sees them (a write to the
node's store, an event it publishes, its state or settings, its `ctx.changed()`, or a change of a
node it reads through an interface edge, within about half a second), and asks again only the reads
of the nodes changed, in one batch. Nothing is asked while the page's browser tab is hidden; every
read is asked once when it shows again, and every two minutes while it is visible, whatever changed
(`SAFETY_REFRESH_MS`). A read whose answer depends on what the core cannot see (the time, a
connection) calls `ctx.changed()` when it would answer otherwise, or waits for that safety refresh.
A time shown as `in 5 minutes` ticks in the browser, with no request. The editor's **Costs** counts
the reads a view asks of each node (`reads`).

### stat: one value, large

```ts
{ show: 'stat', from: 'shop', read: 'summary', path: 'donated', label: 'Donated', format: 'number', unit: 'coins' }
```

A list or a map shows how many it holds. `of` adds a total (`of: 'ads'`, a path of the same read, or
a number); `tone` colours it (`neutral`, `info`, `success`, `warning`, `danger`), or `tones` by its
value (`tones: { open: 'success', closed: 'danger' }`).

### table: rows, searched, sorted and paged

```ts
{
  show: 'table', from: 'shop', read: 'players', label: 'Players',
  search: true, sort: true, defaultSort: { path: 'level', direction: 'desc' }, pageSize: 25,
  columns: ['name', { path: 'level', format: 'number' }, { path: 'triggers', format: 'tags' }, { path: 'lastTurn', label: 'Last turn', format: 'relative' }],
  empty: 'No player yet',
}
```

`search: true` searches every column; `search: ['name']`, those named. `sort: true` sorts by a click
on a header. A column is a path, or `{ path, label?, format?, unit?, tones?, source? }`.

### Formats

| `format`   | Draws                                                             |
| ---------- | ----------------------------------------------------------------- |
| `text`     | the value as text (the default)                                   |
| `number`   | a number, grouped, at most two decimals; `unit` after it          |
| `percent`  | a number out of 100, with `%`                                     |
| `datetime` | a time (ms or ISO) as a date and an hour                          |
| `relative` | a time as how long ago or until (`3m 20s ago`)                    |
| `badge`    | the value in a pill, coloured by `tones` (`'*'`: any other value) |
| `tags`     | a list of texts as chips                                          |
| `image`    | a picture: a file of the node's (`source: 'files'`) or a media    |
| `carousel` | a list of pictures, one at a time                                 |
| `person`   | a person, or a list of them, by name (`@alice`, D206, D235)       |

```ts
{ path: 'verdict', format: 'badge', tones: { accepted: 'success', pending: 'warning', refunded: 'danger', '*': 'neutral' } }
```

**People by name** (bot-os.md D206): a person is kept by their stable id, and a `person` column
draws it as `@username`, else their display name, from the graph's people (every running connector's
directory, the latest sighting winning), the id and the name on hover; an id no connector has seen
shows as the id, marked `(unknown)`. A person a module knows only by a username is kept as it
(bot-os.md D235): digits, a leading `-` for a chat, are an id; any other text a username, `@` or
not. A username some connector has seen is drawn as that person, as an id is; one none has seen, as
`@username`, marked `(unresolved)`. A table searches a person by their username, their name, their
id or the username kept, and sorts by the name shown, without case: the unknown and the unresolved
after the known, whichever the direction, by their text; a list by its first. A field whose read's
schema marks it as a person, `z.string().meta({ person: true })` (or a list of them), is drawn so
with no `format`:

```ts
members: { help: 'Its members', output: z.array(z.object({ id: z.string().meta({ person: true }), level: z.number() })) }
// …
{ show: 'table', from: 'club', read: 'members', columns: ['id', 'level', { path: 'invitedBy', format: 'person' }] }
```

A column written in phase 1 as `{ path, show: 'image', from: 'media' }` still reads, as
`{ path, format: 'image', source: 'media' }`.

### Row actions

```ts
{
  show: 'table', from: 'shop', read: 'donations', label: 'Donations',
  columns: ['from', { path: 'coins', format: 'number' }],
  actions: [{ label: 'Price', action: 'price', input: { id: '$row.id' }, confirm: 'Price it?' }],
}
```

`input` gives the action's keys: constants, `'$row.<path>'`, `'$selector'`; the owner fills the rest
in a small form, `current` presetting keys from the row. The button says it is busy, then its answer
or why it was refused, and the leaves of that node are read again.

### gallery: cards of pictures

```ts
{
  show: 'gallery', from: 'shop', read: 'ads', label: 'Ads',
  image: { path: 'pictures', carousel: true }, caption: 'item', search: ['item', 'seller'], pageSize: 24,
  badges: [{ path: 'category', format: 'badge', tones: { teleshopping: 'info', guru: 'success' } }],
  actions: [{ label: 'Write again', action: 'advertise', input: { item: '$row.item', again: true } }],
}
```

`image.source` is `'files'` (the default) or `'media'`; `carousel: true` for a list of pictures.

### A drawer: a row's detail, in the address

```ts
{
  show: 'table', from: 'shop', read: 'players', label: 'Players', key: 'id',
  columns: ['name', { path: 'level', format: 'number' }],
  detail: {
    title: 'name',
    fields: ['level', { path: 'triggers', format: 'tags' }],
    actions: [{ label: 'Write again', action: 'advertise', input: { item: '$row.name' } }],
    sections: [
      { show: 'list', from: 'shop', read: 'player', label: 'Drops', input: { id: '$row.id' }, path: 'drops' },
    ],
  },
}
```

A click on a row (or a gallery's card) opens its drawer at the side, the whole screen on a phone.
The open row is in the address, `?row=<key>`, its `key` path's value (`id` by default), so a link,
such as one in the owner's chat, opens it. Its `sections` are leaves read with the row's values
(`'$row.<path>'`); they open no drawer of their own. A tab (or the page outside the tabs) has one
leaf with a drawer at most.

### form: several fields at once

```ts
{
  show: 'form', from: 'shop', label: 'Price', action: 'price',
  input: { id: '$row.id' }, fields: ['coins'],
  current: { read: 'player', input: { id: '$row.id' }, path: 'pricing' },
  submit: 'Price', confirm: 'Price this donation?',
}
```

An action's form: the fields `input` does not give (only `fields`, if named), preset from `current`.
A form of the node's live settings instead:

```ts
{ show: 'form', from: 'shop', label: 'Pricing', settings: ['rate', 'minCoins'] }
```

Each sends on its button, says it is busy, then done or why not.

### config: the node's live config, edited in place

An owner changes some of a node's config often, from the page where they watch it: a category's
weight, whether it is on, a pause. Its plugin marks those paths live (bot-os.md D205), and a view
may then show and edit them, written to the graph and its history as the editor's changes are, and
in force at once with no restart:

```ts
// The plugin's manifest: these paths are read at the moment of use.
config: z.object({
  pauseOnGameHealth: z.boolean().default(false),
  ads: z.record(z.string(), z.object({
    state: z.enum(['off', 'manual', 'auto']).default('auto'),
    weight: z.number().min(0).default(1),
    perDay: z.number().int().min(0).default(3),
  })).default({}),
}),
configLive: ['pauseOnGameHealth', 'ads.*.state', 'ads.*.weight', 'ads.*.perDay'],
```

```ts
{
  show: 'table', from: 'shop', read: 'categories', label: 'Categories',
  columns: [
    'name',
    { config: 'ads.{$row.id}.state', label: 'State' },
    { config: 'ads.{$row.id}.weight', label: 'Weight' },
    { config: 'ads.{$row.id}.perDay', label: 'Per day' },
  ],
}
{ show: 'form', from: 'shop', label: 'Pausing', config: ['pauseOnGameHealth'] }
```

A config field is a table's column or a drawer's field: `config` is a dotted path of the node's
config, a part of it the row's value (`{$row.<path>}`) or the selector's (`{$selector}`). Its cell
shows the value the node runs with (its schema's default when none is set) as an input, by its
schema: a toggle (a yes or no), a choice (an enum), a number or a text; a toggle and a choice write
at once, a number or a text once the field is left or Enter is pressed, and a refusal says why in
the cell. A form of config writes each changed path at once on its button. The rows come from any
read (here, a read that lists the categories); the values come from the node's config.

**Only live paths.** The check refuses a field that may stand for a path the plugin does not mark
live, naming it, and the server refuses such a write whoever sends it:

```text
node home: view sections.0.columns.1.config: config ads.{$row.id}.perDay is not live: its plugin marks no live path that covers it (configLive), and a view edits live paths alone (from shop, bound to shop)
```

A part filled in on the page stands for any key, so only a `*` of a live path covers it. A path that
holds an object or a list is no value a view edits; a sensitive key is never live.

### keyValue, counter, list, progress, until

```ts
{ show: 'keyValue', from: 'shop', read: 'summary', fields: ['ads', { path: 'since', format: 'relative' }] }
{ show: 'counter', from: 'shop', read: 'donations', label: 'Donations' }
{ show: 'list', from: 'shop', read: 'players', item: 'name', max: 10 }
{ show: 'progress', from: 'shop', read: 'summary', path: 'queued', of: 50 }
{ show: 'until', from: 'shop', read: 'summary', path: 'since' }
```

### chart and timeseries: a picture of the rows

```ts
{
  show: 'timeseries', from: 'shop', read: 'donations', label: 'Donations per day',
  x: 'at', interval: 'day', timeZone: 'Europe/Rome',
  series: 'counted', seriesLabels: { true: 'Counted', false: 'Not counted' }, stack: true,
  y: { label: 'Donations' },
  value: { path: 'coins', label: 'Value', unit: '₭' },
}
```

A chart (bot-os.md D174), drawn by Observable Plot: the read's rows (a list's items, a map's values,
at `path`) gathered into points by `x`, and by series. This one counts the donations of each day
(`y` with no path counts its rows) in the shop's time zone, a bar per day, its two series stacked:
those counted and those not, by the row's `counted`, each named by `seriesLabels`. Hovering a bar
shows its series, its day, its count, and its second measure, `value`: the coins given that day, in
₭. A day with no donation shows as a gap.

- `show`: `chart`, whose `x` is a category (a bar each, in the order they come) or a number; or
  `timeseries`, whose `x` is a time (ms since the epoch, or an ISO string), gathered by `interval`
  (`minute`, `hour`, `day`, `week`, `month`; none, each time its own) in `timeZone` (an IANA zone,
  `UTC` by default).
- `mark`: `bar` (the default, but a time series of no interval is a `line`), `line`, `area`, `dot`.
- `y`: a measure, or several (up to 8), each then a series of its own:
  `y: ['coins', { path: 'coins', reduce: 'max', label: 'Largest' }]`. A measure is a path of a
  number, summed per point, or `{ path?, reduce?, label?, format?, unit? }`: `reduce` one of `sum`,
  `count`, `mean`, `min`, `max`; no path counts the rows. None at all: the rows counted.
- `series`: a row's value that names its series, renamed by `seriesLabels` (by the value as text:
  `true`, `false`); not with several `y`.
- `stack`: bars or areas of several series piled up; without it, bars stand side by side.
- `value`: a second measure, shown in each point's tooltip.
- `height`: its height in pixels (260 by default); its width is its card's.

Its colours are the view's (`--view-chart-1` to `--view-chart-8`, light and dark), its text the
page's, its tooltip's box the card's surface. Plot is loaded only on a view that has a chart. The
check refuses an `x`, a measure or a `series` its rows have not, a measure that is no number, and a
time series' `x` that is no time.

The same chart can go to the owner's chat as one picture: a plugin draws it with
`ctx.render.chart(spec, rows)`, the leaf without its `from` and `read`, its rows given
(bot-os-api.md §4.13).

### A time chart's controls: spans, a measure picked, series hidden

```ts
{
  show: 'timeseries', from: 'shop', read: 'donations', label: 'Donations per day',
  x: 'at', interval: 'day', timeZone: 'Europe/Rome',
  series: 'counted', seriesLabels: { true: 'Counted', false: 'Not counted' }, stack: true,
  y: [{ path: 'coins', label: 'Coins', unit: '₭' }, { label: 'Donations' }], pick: true,
  ranges: true, range: '1m',
}
```

A chart the owner explores (bot-os.md D219): above it, the span it shows and the measure it plots;
below it, its legend.

- `pick: true`: the measures of `y` are choices, one plotted at a time (the first at first, a select
  to change it), each point's tooltip giving the others: here the coins given each day, or the
  donations counted.
- `ranges`: the spans offered, counted back from now, the time axis that span: `true` for `1d`,
  `1w`, `1m` and `all`, or a list of `1d`, `1w`, `1m`, `3m`, `1y`, `all`; `range` the one shown at
  first (else the last offered). The y-axis fits the points shown.
- Several series have a **legend** below, each a button that hides or shows its series, the others
  keeping their colours.
- **Gaps** stay gaps: a line breaks where its points stop. With an `interval`, an interval with no
  row is 0 for a count or a sum (none were counted), and a break for a `mean`, `min` or `max`; with
  none, two points further apart than `gap` hours break it (`gap: 6`), else five times the series'
  usual step.
- With no `interval`, each point is a row, and its tooltip shows its row's plain fields, or those of
  `tip` (`tip: ['change', 'via']`).

A value of series rather than rows, such as a market that keeps each company's value at each update,
one list of points per company, is drawn one line each with `each`:

```ts
// market: { [company]: { name: string, points: { t: string, value: number, change: number, via: string }[] } }
{
  show: 'timeseries', from: 'shop', read: 'market', label: 'Market',
  x: 't', y: 'value', ranges: true, gap: 12,
  each: { points: 'points', label: 'name' },
}
```

`each` says that the value at `path` is a record (or a list) whose each entry is one series: its
points at `points` (the entry itself, for a record of lists), named by `label` (else by its key,
renamed by `seriesLabels`). Not with `series`, nor with several measures not picked.

A module's widget draws the same chart in its own place, given its rows:
`<props.Chart chart={…} value={rows} />` ([widgets.md](widgets.md)). And the state viewer draws one
for a state's value whose schema marks it as a series,
`.meta({ series: { time: 't', value: 'value' } })` (bot-os-api.md §5).

### widget: a module's own component

```ts
{ show: 'widget', from: 'shop', read: 'ads', path: '0', label: 'Latest ad', widget: 'shop/content', reads: ['player'], actions: ['advertise'] }
```

What no leaf draws, a module draws with a React component of its own, its **widget** (bot-os.md
D200), declared in its `module.json` and named here `<module>/<name>`. Besides a leaf of its own, a
widget may draw a table's column, a drawer's field or a gallery's badge, given the row's value at
its `path` or the row itself, and a gallery's card in the picture's place:

```ts
{ show: 'table', from: 'shop', read: 'ads', columns: ['item', { widget: 'shop/content', label: 'Ad', actions: ['advertise'] }] }
{ show: 'gallery', from: 'shop', read: 'ads', card: { widget: 'shop/content' }, caption: 'item' }
```

`reads` and `actions` are the members of its node it may use, checked as a row action's; `files`,
the inputs of the view whose nodes' files it may show besides its own node's (D220: a seller's face
kept by a cast node wired to the view's `cast` input, `files: ['cast']`); `options` are given to it
as written. It may open a dialog over the page. One that fails says why in its place. How a module
writes, builds and ships one: [widgets.md](widgets.md).

### A leaf of an optional member

A view that works with an older node too (a member added in a later version, one a provider may not
offer) marks that member optional in its input's contract (bot-os.md D214), and the leaves that read
it are drawn only while the node bound there offers it (D223):

```ts
inputs: {
  shop: {
    type: 'interface', plugin: 'shop', optional: true,
    contract: { 'state.history': { optional: true }, 'actions.restock': { optional: true } },
  },
},
// …
{ show: 'list', from: 'shop', read: 'history', label: 'What it sold' }
{ show: 'form', from: 'shop', action: 'restock', label: 'Restock' }
```

Bound to a shop that offers `history` and `restock`, both cards show; bound to one that does not,
the input still binds, neither card is drawn nor its read asked, and the graph's check passes them
by. A tab's `count` of such a read is shown likewise. A member not marked optional is needed, as
before: the edge refuses a node without it.

## The layouts

### grid: columns of cards

```ts
{ show: 'grid', columns: 4, sections: [/* stats, tables… */] }
```

`columns` from 1 to 6 (3 by default); one column on a phone.

### card: sections in one box

```ts
{ show: 'card', title: 'Pricing', sections: [{ show: 'form', from: 'shop', settings: ['rate'] }] }
```

### tabs: one panel at a time

```ts
{
  show: 'tabs',
  tabs: [
    { title: 'Catalogue', count: { from: 'shop', read: 'ads' }, sections: [/* … */] },
    { title: 'Players', sections: [/* … */] },
    { title: 'Bank', when: { bound: 'bank' }, sections: [/* … */] },
  ],
}
```

The open tab is in the address, `?tab=<slug>` (its title in lower case, words joined by dashes:
`Donations & refunds` is `donations-refunds`); only its reads are asked, with those outside the tabs
and the tabs' counts: a tab not on screen asks nothing else, and one switched to asks its reads at
once, then every five seconds with the rest. An open drawer (`?row=`) is its tab's. `count` puts a
number by its title: a number, or a list's or a map's size. A view has one level of tabs, and no two
of one slug.

`when: { bound: '<input>' }` (D215) shows a tab only while that interface input of the view is
bound: a module's view whose `bank` input is optional draws its **Bank** tab once the owner wires a
bank, rather than a tab of cards saying the input is not wired. Hidden, it asks nothing (its count
neither), and an address naming it opens the first tab shown; a tabs section whose tabs are all
hidden draws nothing. No `when`, the tab is always shown. The input must be one of the view's
interface inputs (`view.sections.0.tabs.2.when.bound: bank is not among its interface inputs`).

## The selector

One choice on the page, its options a list read; sections take its value as `'$selector'`, and the
address keeps it, `?s=<value>`:

```ts
view: {
  title: 'A player',
  selector: { from: 'shop', read: 'players', value: 'id', label: 'name', title: 'Player' },
  sections: [{ show: 'keyValue', from: 'shop', read: 'player', input: { id: '$selector' }, path: 'pricing' }],
}
```

## When the check refuses it

The manifest's check and the graph's name the path into the manifest and what is wrong, with the
input and the node it is bound to:

```text
view.sections.0.tabs.1.title: its address is tab 0's too (?tab=players): give it another title
node home: view sections.1.tabs.0.sections.0.columns.2: triggers is not a list of texts (from shop, bound to shop)
node home: view sections.1.tabs.0.sections.0.key: its rows have no id: a drawer needs a key that tells its rows apart (key)
expected show to be one of: keyValue, counter, list, table, progress, until, stat, gallery, chart, timeseries, widget, form, tabs, grid, card
```

## Its look

### theme: tokens, light and dark

```ts
theme: {
  light: { accent: '#0f766e', surface: '#f8fafc', chart: ['#0f766e', '#f59e0b'] },
  dark: { accent: '#5eead4', surface: '#111827', chart: ['#5eead4', '#fbbf24'] },
  density: 'compact',
  radius: 6,
  font: 'rounded',
}
```

Beside `title` and `sections` (bot-os.md D175). Every element of the view draws from its tokens: the
cards, tabs, stats, badges, tables, galleries, drawer, forms and charts, and the shell's own buttons
and fields within it. Colours are `background`, `surface` (a card's), `text`, `muted`, `line`,
`accent`, `info`, `success`, `warning`, `danger` and `chart` (its series' colours, up to 8), each
for the `light` scheme and the `dark` one, as the owner's browser shows; one left out is the
shell's, so a view with no theme looks as the editor does. `density` is `compact`, `comfortable` or
`spacious`; `radius` its corners, 0 to 24 pixels; `font` one of `system`, `sans`, `serif`,
`rounded`, `mono`. The generic `view` takes the same `theme` in its node's config.

### stylesheet: a module's own CSS

```ts
view: { title: 'Shop ads', sections: [/* … */], stylesheet: 'views/shop.css' }
```

```css
/* views/shop.css, in the module */
:scope {
  --view-accent: #b45309;
}
.stat-value {
  font-variant-numeric: oldstyle-nums;
  letter-spacing: -0.02em;
}
.leaf-gallery .card {
  background: url(paper.png) var(--view-surface);
}
@media (max-width: 640px) {
  .gallery {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
```

A view plugin of a module may ship one stylesheet, `views/<name>.css` beside its pictures; no
script. It is checked as the module loads, and the module is refused, saying why at each line,
unless it is safe:

- the shell scopes it to the view's body (`:scope` is that body), so it styles the view's sections
  and nothing of the page around them; the body clips what it holds;
- `@media`, `@supports` and `@container` only: no `@import`, no `@font-face`;
- only properties that arrange and colour (colours, backgrounds, borders, shadows, text, spacing,
  flex and grid, sizes, overflow), what shows or hides an element (`display: none`, `visibility`,
  `opacity`) and the pointer over it (`cursor`), since D222, and custom properties such as
  `--view-accent`: no `content`, `transform`, `filter`, `animation`, `pointer-events`; `position`
  but `fixed` (`sticky` stays within its box in the body, a table's head kept in sight); `z-index`
  from 0 to 10; no `!important`;
- `url()` only to a PNG, JPEG, GIF or WebP of the module's, beside the stylesheet;
- at most 64 KiB.

The page links it from the instance; nothing is inlined. A row action's confirm is the browser's
own, which no stylesheet reaches.

## A whole dashboard

```ts
view: {
  title: 'Shop ads',
  theme: { light: { accent: '#0f766e' }, dark: { accent: '#5eead4' }, density: 'comfortable', radius: 8 },
  sections: [
    {
      show: 'grid', columns: 4,
      sections: [
        { show: 'stat', from: 'shop', read: 'summary', path: 'ads', label: 'Ads', format: 'number' },
        { show: 'stat', from: 'shop', read: 'players', label: 'Players' },
        { show: 'stat', from: 'shop', read: 'summary', path: 'donated', label: 'Donated', format: 'number', unit: 'coins', tone: 'success' },
        { show: 'stat', from: 'shop', read: 'summary', path: 'queued', label: 'Queued', tone: 'warning' },
      ],
    },
    {
      show: 'tabs',
      tabs: [
        {
          title: 'Catalogue',
          count: { from: 'shop', read: 'ads' },
          sections: [
            {
              show: 'gallery', from: 'shop', read: 'ads', label: 'Ads',
              image: { path: 'pictures', carousel: true }, caption: 'item', search: ['item', 'seller'], pageSize: 24,
              badges: [{ path: 'category', format: 'badge', tones: { teleshopping: 'info', guru: 'success' } }],
              actions: [{ label: 'Write again', action: 'advertise', input: { item: '$row.item', again: true }, confirm: 'Write this ad again?' }],
              detail: { title: 'item', fields: ['seller', { path: 'rev', label: 'Revision', format: 'number' }] },
            },
          ],
        },
        {
          title: 'Players',
          count: { from: 'shop', read: 'players' },
          sections: [
            {
              show: 'table', from: 'shop', read: 'players', label: 'Players',
              search: true, sort: true, defaultSort: { path: 'level', direction: 'desc' }, pageSize: 25,
              columns: ['name', { path: 'level', format: 'number' }, { path: 'triggers', format: 'tags' }, { path: 'lastTurn', label: 'Last turn', format: 'relative' }],
              detail: {
                title: 'name',
                sections: [{ show: 'list', from: 'shop', read: 'player', label: 'Drops', input: { id: '$row.id' }, path: 'drops' }],
              },
            },
          ],
        },
        {
          title: 'Donations & refunds',
          sections: [
            {
              show: 'timeseries', from: 'shop', read: 'donations', label: 'Donations per day',
              x: 'at', interval: 'day', timeZone: 'Europe/Rome',
              series: 'counted', seriesLabels: { true: 'Counted', false: 'Not counted' }, stack: true,
              y: { label: 'Donations' }, value: { path: 'coins', label: 'Value', unit: '₭' },
            },
            {
              show: 'table', from: 'shop', read: 'donations', label: 'Donations',
              sort: true, defaultSort: { path: 'at', direction: 'desc' },
              columns: [
                'from',
                { path: 'coins', format: 'number' },
                { path: 'verdict', format: 'badge', tones: { accepted: 'success', pending: 'warning', refunded: 'danger' } },
                { path: 'at', label: 'When', format: 'datetime' },
              ],
              actions: [{ label: 'Price', action: 'price', input: { id: '$row.id' } }],
            },
            { show: 'card', title: 'Pricing', sections: [{ show: 'form', from: 'shop', settings: ['rate', 'minCoins'] }] },
          ],
        },
      ],
    },
  ],
},
```
