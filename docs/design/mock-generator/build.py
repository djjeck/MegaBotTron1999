"""Draws the graph-editor mocks as Design-canvas artboards (.dc.html), into the folder given."""
import sys
from pathlib import Path

from boards import (anatomy_board, chrome_board, kinds_board, lanes_board, map_board, states_board,
                    zoomed_board)
from lib import DARK, LIGHT

out = Path(sys.argv[1] if len(sys.argv) > 1 else 'out')
out.mkdir(parents=True, exist_ok=True)
BOARDS = {
    'Main.dc.html': map_board(LIGHT), 'Map-dark.dc.html': map_board(DARK),
    'Zoomed-light.dc.html': zoomed_board(LIGHT), 'Zoomed-dark.dc.html': zoomed_board(DARK),
    'Anatomy.dc.html': anatomy_board(LIGHT),
    'Cards-light.dc.html': kinds_board(LIGHT), 'Cards-dark.dc.html': kinds_board(DARK),
    'States-light.dc.html': states_board(LIGHT), 'States-dark.dc.html': states_board(DARK),
    'Lanes-light.dc.html': lanes_board(LIGHT), 'Lanes-dark.dc.html': lanes_board(DARK),
    'Chrome-light.dc.html': chrome_board(LIGHT), 'Chrome-dark.dc.html': chrome_board(DARK),
}
for name, html in BOARDS.items():
    (out / name).write_text(html)
    print(name)
