# The graph editor's design (D181)

**Status: built, in its six phases (§12): the tokens and the card, the ports and wires, the actions
on the card, the zoom, the subgraphs, the chrome; what the code made of it is D181's.** This
document, its tokens and its pictures are the target the graph editor (`packages/web/src/ui/graph/`)
is to reach. It amends D60, D64, D69, D112, D133, D179 and D180 where it says so (§13). Where a
picture and this text disagree, the text wins; where the text and [`tokens.json`](tokens.json)
disagree on a value, the tokens win.

The editor's purpose stays D111's: _spot the architecture at a glance_. What changes is the look and
what a card offers. A node is drawn as a game piece: a card in its kind's colour, with its kind's
icon as art, one big number on a screen, and chunky buttons for what the owner does to it most. It
stays an operations tool: calm on the whole, loud only where something needs the owner.

## Contents

1. Principles
2. Kinds: colour and icon
3. The card
4. States
5. Buttons
6. Ports and wires
7. Zoom
8. Subgraphs
9. The map's chrome
10. Accessibility
11. The files
12. Phases
13. What this amends
14. Open questions

The pictures, light and dark (`img/`):

| Picture                                                                       | Shows                                                |
| ----------------------------------------------------------------------------- | ---------------------------------------------------- |
| [map-light](img/map-light.png), [map-dark](img/map-dark.png)                  | the map at 100 %, a subgraph open, a subgraph closed |
| [map-zoomed-light](img/map-zoomed-light.png), [dark](img/map-zoomed-dark.png) | the map at 50 %: the icon is the card                |
| [anatomy-light](img/anatomy-light.png)                                        | the card's parts, the zoom tiers, the buttons        |
| [kinds-light](img/kinds-light.png), [kinds-dark](img/kinds-dark.png)          | one card per plugin that ships, the palette          |
| [states-light](img/states-light.png), [states-dark](img/states-dark.png)      | every state, check and draft                         |
| [lanes-light](img/lanes-light.png), [lanes-dark](img/lanes-dark.png)          | a subgraph collapsed, at scale, drilled into         |
| [chrome-light](img/chrome-light.png), [chrome-dark](img/chrome-dark.png)      | the toolbar's variants, the legend and filter        |

## 1. Principles

- **The card is its kind's colour.** Band, body, art, port labels and buttons all come from one hue
  family, so kinds are told apart from across the map. The kind is the colour; nothing else is.
- **Colour says whose; style says when.** A solid button with a pressed edge calls the running
  instance now. A dashed one changes the draft, for the next Apply (D64). The same holds for marks
  on a card: a solid red band and border is the live instance stopped or failed; a dashed ring is
  about the draft (a pending change, or the check's warning or refusal, D89).
- **State colours only for exceptions.** Amber and red mean something is wrong or needs the owner;
  no kind uses them, and a running node carries no badge (D180).
- **Fixed geometry.** A card's height depends on its ports alone, never on its state, its widget or
  the zoom, so the map never moves (D112).
- **Zoom swaps what is drawn.** Text under about 9 px on screen is noise: as the owner zooms out,
  the card draws less, and at last only its kind's icon (§7).
- **Desktop first.** Port names show on hover; on a phone the map comes first, its chrome collapsed
  (§9), and the owner opens views and turns nodes on and off, from the node's panel.

## 2. Kinds: colour and icon

A card is drawn by its **card kind**, `kindOf` in `kinds.ts`: the node's first declared kind (D179),
a connector split by whether it chats. Seven are in use; each has a hue and a strength, from which
every colour of its family is computed (§11).

| Card kind | Label          | Drawn for                                                              | Icon        | Hue, strength | Why                                                                                                                |
| --------- | -------------- | ---------------------------------------------------------------------- | ----------- | ------------- | ------------------------------------------------------------------------------------------------------------------ |
| attention | attention      | `attention`                                                            | eye         | 262, 1.0      | A bot watching the state. The node the owner acts on most (wake it when distracted): the primary blue, as Apply's. |
| chat      | chat connector | `telegram-bot`, `telegram-user`, `irc`                                 | chat bubble | 195, 0.85     | Teal, off blue, so that blue means "act here".                                                                     |
| ai        | AI service     | `anthropic` (a connector with `chat: false`, D148)                     | sparkle     | 300, 1.0      | Every service connector today is an AI service.                                                                    |
| parser    | parser         | a game bot's parser (`turnParserPlugin`)                               | book        | 145, 0.55     | An interpreter. Calm.                                                                                              |
| state     | state          | a game's state (`statePlugin`), `collection`, a `script` with no sends | disk        | 240, 0.38     | The graph's data. Calm.                                                                                            |
| actor     | actor          | `reactor`, `player`, `script` with sends, `owner-notice`               | play        | 350, 1.0      | Nodes that send.                                                                                                   |
| view      | view           | `view`, `anthropic-view`, `attention-view`, `player-view`              | web window  | 70, 0.14      | Not part of the bot: a cross-cutting concern, like logging. Muted, so it recedes.                                  |

- **A plugin may name its own icon**, in its kind's colour: an optional manifest field `icon`, one
  of the editor's icon names (`icons.json`); an unknown name falls back to the kind's. Today:
  `collection` names `table`, `script` names `code`, `owner-notice` names `bell`.
- **A running node's status may name the icon its card draws** (D249), overriding its manifest's
  `icon` (or its kind's) while it says so: its `status` read's `icon`, one of the editor's names,
  read from what the editor already polls (`GET /status`); an unknown name falls back as the
  manifest's does. The card's band, its art and its zoomed-out emblem draw it, and its row in a
  collapsed subgraph; a node not running draws its manifest's or kind's. Today `attention` names
  `eye` while a sitting is alert and `eye-closed` otherwise: a closed eye, the open eye's lower lid
  as one curve with three lashes below it, stroke paths in the set's style, two-tone as every card's
  art.
- **`stats` becomes `state`** in the manifest's kinds (D179's list), with a load-time alias so that
  modules declaring `stats` keep loading. `owner-notice` declares `actor`: it only sends.
- **`service` becomes `ai`** as a card kind (`kinds.ts`). A service connector that is not an AI
  service will need a kind of its own when one exists.
- **`agent` and `simulator`** stay in the manifest's kinds, but no plugin declares them: they get no
  colour. A node of a kind with no style (or of no known kind) is drawn in the grey family, with no
  art. The legend lists only the kinds of the nodes present.

## 3. The card

Width 264. **Height = 104 + 22 × max(inputs, outputs, 1) + 44** (`nodeHeight`): the band (32), the
stage (72), the port rows (22 each, unchanged) and the actions (44). `HEAD_HEIGHT` becomes 104 and
`WIDGET_ROW` goes: the widget becomes the readout, which every card has room for. Radius 16; a 2 px
border in the family's `rim`; a 3D base, `0 4px 0 edge`, and a soft drop shadow.

**The band (32).** Background `band`, white text (5.3:1 or more on every band). From the left: the
kind's (or plugin's) icon at 18 px, two-tone; the node's name, 800 14 px; its plugin, 500 12 px, cut
short; then, at the right, the in or out card's icon (a connector's two cards, D60), the model coin
(D117), and a pill for an exception only (§4).

**The stage (72).**

- **The screen**, at left 9, top 38, 162 × 62, radius 10: background `scr`, a 1.5 px `rim` border, a
  faint inner shadow, like a recessed display. It holds **one readout**: a caption (11 px, `im`), a
  big number (800, 22 px; 16–24 for text; a countdown 28, or 24 when a line follows, 22 with a bar
  too), and one line of context (11.5 px, `im`). A progress bar, 5 px, is pinned to its foot. When
  the node has an exception, the reason takes the readout's place (§4); the check's problem takes
  its last line.
- **The art**, at left 172: the icon at 92 px, stroke 1.6, two-tone (fill at 20 %), in `art`. It is
  decoration (`aria-hidden`), clipped to the card.

**The readout comes from the widget** (D112), drawn by kind of section: `counter` → the number;
`until` → a countdown and a bar of the time elapsed since the last one; `progress` → the amount and
the bar; `keyValue` → its first field as the number, the second as the line; `list`, `table` → their
count. The caption is the section's label. With no widget, the node's `summary`; with neither, an
empty screen.

**The port rows (22 each).** No labels: each port's name shows on hover and focus, in a tooltip at
the port (`name · needs a state`), and is the port's accessible name. The rows show the body's
colour. §6 draws the ports.

**The actions (44).** A tray in `scr` (light) or `edge` at 55 % (dark), its top a 5 px fade with a
soft inner shadow, no line. Up to two buttons, then More (an icon button opening the rest), then the
**enabled switch** at the right. Which buttons, in order:

1. the state's own (§4): Log in, Clear stop, Go to the cause, Copy error;
2. a view's **Open** (its page, D170);
3. the plugin's **quick actions**: a new optional manifest field `quickActions`, naming up to two of
   its `interface.actions` that take no required input, called as the panel calls them
   (`POST /plugins/<id>/actions/<name>`, `NodeControls.tsx`). `attention` declares none today; it is
   to gain one that starts a sitting now, `sitNow`, labelled **Wake now**;
4. a secondary: the panel's most used section (Chats, Costs, Browse, Edit).

## 4. States

The states are D64's and D180's; only their drawing changes.

| State                        | Band              | Border, ring                                                    | Screen                            | Pill                      | Actions                       |
| ---------------------------- | ----------------- | --------------------------------------------------------------- | --------------------------------- | ------------------------- | ----------------------------- |
| running                      | kind              | `rim`                                                           | the readout                       | none                      | as §3                         |
| needs login (a connector)    | kind              | `rim`                                                           | "Account / Not signed in / why"   | amber, Needs login        | **Log in** (live), the switch |
| disabled (live)              | grey family       | 2 px dashed grey; no art colour (grey at 55 %)                  | "Off / Kept, not running"         | grey, Disabled            | the switch                    |
| disables on Apply (draft)    | kind              | ring 2.5 px dashed `draft`, offset 5; tab                       | the readout                       | none                      | Undo, the switch dashed       |
| inactive                     | grey family       | 2 px dashed grey                                                | "Waiting on / llm / why"          | grey, Inactive            | **Go to llm**                 |
| stopped                      | red, stop icon    | 2 px solid red                                                  | the reason, red hatch behind      | red, Stopped              | **Clear stop** (draft)        |
| stop clears on Apply (draft) | red, stop icon    | 2 px dashed red; ring `draft`; tab                              | the reason, hatch                 | red, Stopped              | Undo                          |
| failed, failed to load       | red, refused icon | 2 px solid red                                                  | the error, mono 14 px, red        | red, Failed               | Copy error, More, the switch  |
| loading                      | kind              | `rim`                                                           | a skeleton                        | grey, Loading (a spinner) | greyed                        |
| added, not applied (draft)   | kind              | ring `draft`; tab; a draft hatch over the card                  | "Not running / Added"             | none                      | Remove                        |
| the check warns (draft)      | kind              | ring 2.5 px dashed amber, offset 5; port ringed                 | its last line: the warning, amber | none                      | as running                    |
| the check refuses (draft)    | kind              | ring 2.5 px dashed red, offset 5; port ringed; tab Blocks Apply | its last line: the refusal, red   | none                      | as running                    |
| selected                     | —                 | ring 3 px solid `accent`, offset 5 (wins)                       | —                                 | —                         | —                             |

- **The tab** sits on the card's top edge at left 12: dashed, in `draft` (or red for Blocks Apply),
  naming what Apply will do: _Disables on Apply_, _Stop clears on Apply_, _New: starts on Apply_.
- **Drift** (P5) keeps its pill, amber, while it is recent or has tripped.
- **Files near their limit** (D201): from 85 % of the node's file space a pill, amber, with what
  they take (_241 / 256 MB_, its plugin's shared files counted in, D202), and the screen's last line
  in amber (unless the check has one to say); from 95 % both red. Zoomed out, the corner badge,
  after the check's.
- One ring at a time: selected, then refusal, then warning, then draft.

## 5. Buttons

| Style      | Look                                                                                         | Means                          |
| ---------- | -------------------------------------------------------------------------------------------- | ------------------------------ |
| live       | `band` fill, white text and a two-tone 17 px icon, 1.5 px `edge` border, a 3 px pressed edge | a call to the instance, now    |
| live2      | `scr` fill, `ink` text, 1.5 px `band` border, a 2.5 px pressed edge                          | the same, secondary            |
| draft      | transparent, 2 px dashed `ink`, with a muted "on Apply" tag                                  | a change of the draft          |
| ghost      | text and icon in `ink`                                                                       | undo a draft, go to, More      |
| danger     | the red family's live                                                                        | destructive and live (Kill)    |
| off        | grey family, flat                                                                            | not available now              |
| the switch | 36 × 22; on: `band` track; off: grey; pending: a dashed `ink` track                          | enabled, a change of the draft |

Height 32 (30 in subgraphs), radius 10, 750 13 px. A button takes **its card's family**; in a
subgraph's lists, the family of the node it acts on; in the toolbar, the UI's (the primary blue,
attention's).

## 6. Ports and wires

- **Every port is a disc**, 18 px, centred on the card's edge (left −9 or right −9), with a 2.5 px
  ring in the card's body colour and a small drop. Its side says whether it is an input or an
  output; nothing else does.
- **An output takes its node's colour** (`port` of its family; grey when the node is greyed).
- **An input takes the colour of the kind it needs:** `chat-in` and `commands` a chat connector's;
  `attention` attention's; an `interface` input that names its plugin (its `plugin`, bot-os-api.md
  §2.1) that plugin's kind, one that names the kind it needs (its `kind`, bot-os.md D183) that
  kind's; an `interface` input by contract alone (members only), and a connector's `chat-out` input,
  which take any sender, **grey**.
- **Events are orange**, `--events`, with a white bolt, on both sides.
- **An optional input** is hollow while no edge binds it: the body's colour, a 3–4 px dashed rim in
  its colour. Wired, it is drawn as any other, and its wire is solid; its tooltip says it is
  optional.
- **The check's mark on a port** (D89, D180): a 2.5 px ring in amber or red around its disc.
- **Wires** take their source's colour (its output's), 2.5 px, round caps, so both ends of an edge
  share a colour. A dry run keeps D64's drawing: dashed, a hollow rhombus at its middle.
- The core's `PortTypeInfo` shape and colour hints are no longer drawn; they can go later.

## 7. Zoom

Three tiers, by React Flow's zoom; the card keeps its size in the layout at every tier.

| Zoom       | Draws                                                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.6 and up | the full card                                                                                                                                                                                                                                                                               |
| 0.35–0.6   | **compact:** the card filled with its band colour (a light radial highlight), its icon white and two-tone at 62 % of the smaller side, its name on an `edge` footer; a live number as a chip at top left (then the icon at most 46 screen px, at the right); an exception as a corner badge |
| under 0.35 | **the icon alone**, at 80 %, the badge kept                                                                                                                                                                                                                                                 |

Sizes in the compact tiers are **screen** sizes: the footer is 24 px and its text 12.5 px on screen
whatever the zoom (divide by the zoom to get map units). The badge is a 24 px disc with a 2 px white
ring: amber for a warning or a login, red for a stop or a failure, grey for off, the draft's for a
pending change. Rings keep their meaning at every tier. Ports stay on the edges, as discs sized to
their rows.

## 8. Subgraphs

> **Amended by D193 (#101) and D195, built:** on the map a subgraph is always its collapsed card,
> never open, and is drilled into from it; subgraphs and cards are flowed by one layout, ELK's, with
> no bands, every edge in horizontal and vertical segments; a connector sits in its subgraph when it
> names one, and is pinned to no column; a subgraph's card carries its nodes' ports, each named with
> its node on hover, those going to the same place merged with a count. What follows is the design
> before them.

A subgraph is a group (D69). It can be **open** (as today, restyled) or **collapsed** into one node;
which is the editor's view, kept per browser, not in the graph file (as a connector's two cards are,
D60).

- **Open:** the band of D69, its body the subgraph family's `body` at 60 %, a 2.5 px `band` border;
  its label a chip in `band` with a white layers icon; a collapse button at its top right.
- **Collapsed:** a card, 400–450 wide, its height capped at 640, drawn as a deck (an offset card
  behind it), in the subgraph's family:
  - a header (58) in `band`: name, "n nodes · n systems", a corner badge for the worst it holds, an
    Open button; the layers icon as art;
  - a **health bar**: a segment per state, sized by count; running in the subgraph's `band`,
    warnings amber, stops red, off dashed; and its line, "31 running · 2 need you · 1 stopped · 4
    off";
  - **its boundary ports**: the edges that cross the subgraph, one disc per (port type, colour) with
    a "×n" count, inputs left, outputs right, so chats still flow left to right through it;
  - **Systems** (when there are two or more): chips, with a dot when one needs the owner;
  - **Needs you**: needs login, stopped, failed, inactive, the check's problems; each row the node's
    mini emblem, its name and why, and **the same action its card offers**, in its family;
  - **Up next**: the nodes whose readout is a countdown, soonest first;
  - **Pinned**: quick actions the owner pins (from the node's More), kept with the editor's view;
  - each list shows three rows, then "+n more".
- **Zoomed out**, a collapsed subgraph is a tile in its colour: the layers icon, its name and size,
  its health bar, the badge.
- **Drill in:** Open fits the subgraph to the screen with its nodes, still in its box, whose Open
  becomes **Back to map** (Collapse goes up to its deck); its systems drawn as collapsed decks of
  their own. The nodes outside it that it uses, transitively (what feeds its inputs, the connectors
  it sends through, then theirs), are drawn as full cards beside it, in a band with no name; the
  edges to a node that only uses the subgraph end in labelled stubs at the frame's edge (`to page`).
  The breadcrumb joins the toolbar (§9); Esc or either Back to map goes up.
- **A system** is a connected part of the subgraph's graph, its interface edges included; the owner
  can name sub-groups later (§14).

## 9. The map's chrome

- **The toolbar**, top left, one chunky panel (radius 14, 2 px `line2` border, a 3 px base):
  - the instance as a menu: a green dot only when on (the one place green means something), Turn off
    (live2) and **Kill all** (danger), or **Turn on**;
  - the draft: **Apply n** (live, the bar's one blue button, with the count of changes), Discard
    (ghost), and the check's pill (dashed amber, _2 warnings_; dashed red, _1 refusal blocks Apply_,
    which greys Apply). Nothing pending: _No changes_, grey;
  - **Find a node**, `/` to focus; Enter selects and pans to it;
  - drilled in: a second row, Back to map and the breadcrumb;
  - at its head, a chevron collapses it to one compact row with what needs the owner: the instance's
    dot, Apply n while something is pending, the refusals and the warnings as an icon and a count,
    and, drilled in, Back to map. `/` opens it with Find focused.
- **The legend is the filter**, a panel at the left, 222 wide, under the toolbar:
  - **Kinds**: a chip per kind present, in its family with its icon and count; a click hides that
    kind. A hidden kind shows a dashed, struck-through chip, so a filter left on is never invisible;
    Clear n filters;
  - **State**: Needs you, Stopped, Off, Pending, each with its count; a click shows only those;
  - **Ports and wires**: the rules of §6 in samples;
  - hidden, it is one button that says how many filters are on.
- **A filter never moves a node:** what it hides fades to 25 % and takes no clicks, its edges with
  it. Hidden nodes still count in the subgraphs' health bars.
- **Collapsed or open** (D256): the toolbar, the legend and the app's top bar (collapsed, the page's
  title and the button that opens it) are each as last chosen in this browser; never chosen, open,
  and collapsed on a phone (640 px wide or less).
- **On a phone** the toolbar may take the map's whole width, Find on its first row; the side sheets'
  tabs sit under it, and give way to the panel under the map while one is open; every button is
  about 40 px high.
- **Every panel has a ✕**, at the end of its head, which stays at its top as the rest scrolls: the
  panel of a node or an edge (closing it deselects it and keeps the draft), the list of plugins and
  the form of the one picked, the side sheets, the review. A click on the map closes a node's or an
  edge's too.
- **Side sheets** on the right edge, each opened by its tab: Text (the draft printed), Costs (the
  nodes by cost, D77) and Files (every node's files by size, D203), a node's name in them selecting
  it.
- **No minimap** (the owner's call): Fit the map and the subgraphs' labels take you anywhere.
- Zoom controls bottom left, with the zoom in percent; Add a node bottom right, in the primary blue.
- **Live config keys** (D217): in the node's panel, each config field its plugin takes live
  (`configLive`, D205) carries a pill after its name, `live` (or `partly live`), in `accent` on
  `accent-soft` with an `accent` border, its word saying it (no colour alone); under the form, a
  `note` when only live keys changed (Apply needs no restart), a `muted` line naming the keys that
  restart it otherwise.
- **Add a node** opens the list of plugins, in the panel beside the map (#97): a filter field first
  (by id, kind or description; Enter adds the one left, Escape closes), then the plugins by the
  image and each module, connectors first. Each is drawn as its cards are: a 40 px tile in its card
  kind's `band`, its `edge` border and base, with the card's icon in white, its id, its kind's label
  in `ink` on `body`, and its description on two lines; a kind with no colour gets a grey tile with
  its initial. The form for the plugin picked repeats the tile and the label, then the node's id and
  its instance, fresh or kept, as two choices (a fresh one named as an instance its plugin keeps
  replaces that old version, said on Add and in a warning line, D187); **Add** is live in the
  primary blue, Cancel a ghost back to the list. The empty graph's first step lists its connectors
  the same way.

## 10. Accessibility

Measured on the tokens, light and dark (WCAG 2.2):

- white on every band, grey and red included: 4.8:1 or more;
- `ink` on `body`: 8.3:1 or more; `im` on `scr`: 7.2:1 or more; amber and red text on a screen:
  5.6:1 or more;
- port discs on their card: 4.3:1 or more; on the canvas 3.5:1 or more (non-text, 3:1 needed);
- every icon with meaning is named (`role="img"`, `aria-label`); the art and the band's icon are
  decoration, the kind said in words in the card's accessible name;
- ports are focusable, their tooltip shown on focus; buttons are `<button>`, the switch
  `role="switch"`; no state is told by colour alone (pills say it, hatches and dashes show it).

## 11. The files

- [`tokens.css`](tokens.css): every colour as a custom property, light by default and dark under
  `prefers-color-scheme`, as `styles.css` does. A card sets `--k-*` to its kind's family
  (`.kind-attention { --k-band: var(--kind-attention-band); … }`) and draws with `--k-*` alone.
- [`tokens.json`](tokens.json): the same values, the oklch formula behind each family (one hue and a
  strength `c` per kind: band `oklch(0.50, 0.15c, h)`, body `oklch(0.93, 0.05c, h)`, …), sizes,
  radii, shadows, rings and type.
- [`icons.json`](icons.json): the icons to add to `Icon.tsx`, on its 24-unit grid, and each kind's.
  Two-tone means a fill of `currentColor` at 20–30 %.
- [`img/`](img/): the pictures.
- [`mock-generator/`](mock-generator/): the Python that drew the mocks (`python3 build.py`). Its
  `lib.py` holds every value as the pictures use it; read it, do not port it.

## 12. Phases

Each phase is one or more commits on `main`, by the repository's rules (CLAUDE.md): tests and docs
in the same commit, `npm run validate` passing, coverage kept. After phases 1 and 2 the owner looks
at their own instance, light and dark, at 100 % and 50 %, and decides whether to go on or to iterate
on the design first.

1. **Tokens and the card.** `tokens.css` into `styles.css`; the kind families; `kinds.ts`'s card
   kinds (`ai`, `state`), the manifest's `icon` and the `stats` → `state` alias, `owner-notice` an
   actor; the icons; the card's band, stage (screen, art), tray and states (§3, §4) with the new
   height; the readout from the widget. _Done when_ every state of `img/states-*.png` renders from a
   test fixture, the card's height is `nodeHeight`'s, and the contrast of §10 holds.
2. **Ports and wires.** Discs, the input colour rule, events, optional, the check's ring, tooltips,
   wires in their source's colour (§6). _Done when_ an input's colour comes from the kind it needs
   in a test per rule, and the legend shows the rules.
3. **Actions on the card.** The tray: state actions, a view's Open, `quickActions` in the manifest
   (checked at load: declared, no required input, at most two), More, the switch as a draft change
   (§3, §5). _Done when_ Wake now on an attention node calls its `sitNow` action, and the switch
   shows pending until Apply.
4. **Zoom.** The compact and icon tiers (§7), on React Flow's zoom, with the badge and the chip.
5. **Subgraphs.** Collapse and open, the collapsed card, the zoomed-out tile, drill-in with stubs
   and the breadcrumb (§8).
6. **Chrome.** The toolbar's groups, Find, the legend as the filter, the fading, the minimap gone
   (§9).

## 13. What this amends

- **D60:** a connector's in and out cards keep their icons, in the band, white.
- **D64:** the states' drawing (§4): a red band for a stop or a failure, dashed rings for the draft.
- **D69:** subgraphs can be collapsed and drilled into (§8); collapsing is the editor's view.
- **D112:** the widget's line becomes the card's readout, and every card has its room, so a card is
  no longer a line taller for a widget.
- **D133, D180:** ports are discs coloured by kind (§6), not shapes coloured by type.
- **D179:** `stats` becomes `state` (aliased); `owner-notice` is an actor; a manifest may name its
  icon.
- **D180:** the card's tint becomes its whole colour, its icon its art; only exceptions are badged,
  as before.

## 14. Open questions

- **Blue.** Chat connectors are teal and attention is blue, but `chat-in` and `commands` inputs are
  both a chat connector's colour, so two such inputs on a card are told apart only on hover.
- **A view's shape.** Views may get a silhouette of their own (a browser frame); not decided.
- **Systems.** Connected parts are a first cut; sub-groups named by the owner (a `Home/Quest` group
  path?) may be better.
- **Pinned actions** are kept with the editor's view, per browser; the graph file may be the better
  place.
- **Mobile:** the chrome collapses (§9); editing the graph's edges by touch is not designed yet.
