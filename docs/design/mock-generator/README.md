# The mock generator

The Python that drew the graph editor's mocks ([`../graph-editor.md`](../graph-editor.md), the
pictures in [`../img/`](../img/)). It is a reference for exact values, not code to port: the editor
is React (`packages/web/src/ui/graph/`), and these are static pages with inline styles.

- `color.py`: oklch to sRGB, and the WCAG contrast ratio.
- `lib.py`: the tokens (`LIGHT`, `DARK`, the kind families), the icons, the card, its compact form,
  the ports and the edges.
- `chrome.py`: the toolbar, the legend and filter, the lanes.
- `specs.py`: the sample nodes, one per shipping plugin and one per state.
- `boards.py`: the boards; `build.py` writes them: `python3 build.py <folder>`.

Python 3, no dependencies. The output is a Design canvas's artboards; each also opens as a plain
page in a browser (the fonts fall back to the system's).
