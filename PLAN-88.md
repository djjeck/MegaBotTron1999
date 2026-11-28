# Node kinds on the graph - Development Plan

## Project Vision

Issue #88: a node's kind is declared in its manifest, drawn on its card by an icon and a tint, and
the common actions are on the card, so the graph shows its architecture at a glance (D111). It is
the first step of the UI's design overhaul, done one surface at a time: each part is redesigned as
it is touched, with no up-front pass. Lanes drawn as nodes of their own are #92, not this plan.

---

## Phase 1: Kinds in the data

**Status**: ⬜ Not Started

**Goal**: The manifest's kinds cover every node the graph draws, and the check holds them to their
ports.

### 1.1 The `attention` kind, confirmed by ports, and its warnings ⬜

**Goal**: `attention` joins the kinds; a kind's ports confirm it; a view with no input bound and an
attention with no player are warned of.

**Tasks**:

- ⬜ `attention` among the kinds; the turns package's `attention` node declares it
- ⬜ The manifest check: an `attention` kind has an `attention` output
- ⬜ The graph's check warns of a view with no input bound and of an attention with no player
- ⬜ D178 (amends D111, D112); `docs/bot-os-api.md` §2 lists the kinds; README's list of kinds

**Acceptance Criteria**:

- A manifest of kind `attention` without an `attention` output is refused at load, by its field
- The two warnings show in the check and refuse nothing (D89)
- `npm run validate` passes

---

## Phase 2: Kinds drawn

**Status**: ⬜ Not Started

**Goal**: Each card shows its kind by an icon and a tint, with a legend and a filter on the map.

### 2.1 A card's kind, drawn ⬜

**Goal**: An SVG icon set of the kinds (and the card's other symbols), a tint per kind, D64's states
over it, the card's head redesigned within its fixed height.

**Tasks**:

- ⬜ `kindOf(view)`: its first kind, a connector a chat or a service one (`chat: false`)
- ⬜ An inline SVG icon per kind, one stroke and weight; `⚠`, `✗` and `$` move to the set
- ⬜ A tint per kind, low in chroma beside the ports' colours, in light and dark
- ⬜ The connector's in and out cards told apart without a side bar
- ⬜ Greyed and stopped cards keep their reason readable (4.5:1); stopped and refused look apart
- ⬜ Only exceptions badged: a running node carries no badge

**Acceptance Criteria**:

- Every kind reads apart in a colour-blind simulation, by its icon alone too
- Checked in a running instance, light and dark
- `npm run validate` passes

### 2.2 The legend and the filter ⬜

**Goal**: A legend of the kinds, toggled on the map, and a filter by kind.

**Tasks**:

- ⬜ The legend, beside the ports' legend
- ⬜ A filter by kind: the other cards dimmed

**Acceptance Criteria**:

- `npm run validate` passes

---

## Phase 3: Quick actions on the card

**Status**: ⬜ Not Started

**Goal**: The common actions are on the card, from core controls and declared `quick` actions.

### 3.1 The core's actions on the card ⬜

**Goal**: Enable or disable and Clear stop on every node, and each kind's own: a view's Open and
link, a connector's login or "as", a parser's drift, an actor's dry runs, a service connector's
cost.

**Tasks**:

- ⬜ A row of actions on the card, within its fixed height
- ⬜ A draft change (applied by Apply) and a live call drawn apart

**Acceptance Criteria**:

- `npm run validate` passes

### 3.2 Declared `quick` actions ⬜

**Goal**: A plugin names up to two of its `interface.actions` `quick`; `attention` gets Wake now and
Skip the next sitting.

**Tasks**:

- ⬜ `quick` on an action; the manifest check refuses a third
- ⬜ `attention`'s two actions, and `quick` on them
- ⬜ The decision, `docs/bot-os-api.md`

**Acceptance Criteria**:

- `npm run validate` passes

---
