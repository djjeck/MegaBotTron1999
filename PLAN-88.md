# Node kinds on the graph - Development Plan

## Project Vision

Issue #88: a node's kind is declared in its manifest, drawn on its card, and the common actions are
on the card, so the graph shows its architecture at a glance (D111). It is the first step of the
UI's design overhaul. Since D181, the target is docs/design/graph-editor.md, built in its six phases
(its §12, each phase's "done when" its acceptance); the owner reviews after its second phase and
decides whether to go on or to iterate on the design first. Its phases 5 (lanes) and 6 (the chrome:
the legend as the filter) cover #92's lanes and this plan's old legend and filter.

---

## Phase 1: Kinds in the data ✅

The `attention` kind, confirmed by its output, and the warnings of a view with no input bound and a
person with no player (D179).

---

## Phase 2: Kinds drawn ✅

An icon and a tint per kind, only exceptions badged (D180); then D181's design phases 1 and 2: the
card in its kind's colour with a screen and its art, `stats` renamed `state`, a manifest's `icon`;
ports as discs coloured by kind, wires in their source's colour.

---

## Phase 3: D181's remaining phases

**Status**: ⬜ Not Started, waiting for the owner's review of phases 1 and 2

**Goal**: The rest of docs/design/graph-editor.md §12, a phase at a time.

### 3.1 Actions on the card (D181 phase 3) ⬜

**Tasks**:

- ⬜ The tray: the state's actions, a view's Open, More, the switch as a draft change
- ⬜ `quickActions` in the manifest, checked at load (declared, no required input, at most two)
- ⬜ `attention`'s `sitNow` action, Wake now on its card

**Acceptance Criteria**: Wake now on an attention node calls its `sitNow` action, and the switch
shows pending until Apply; `npm run validate` passes.

### 3.2 Zoom (D181 phase 4) ⬜

**Acceptance Criteria**: the compact and icon tiers drawn on React Flow's zoom, with the badge and
the chip; `npm run validate` passes.

### 3.3 Lanes (D181 phase 5, #92) ⬜

**Acceptance Criteria**: collapse and open, the collapsed card, the zoomed-out tile, drill-in with
stubs and the breadcrumb; `npm run validate` passes.

### 3.4 Chrome (D181 phase 6) ⬜

**Acceptance Criteria**: the toolbar's groups, Find, the legend as the filter, the fading, the
minimap gone; `npm run validate` passes.

---
