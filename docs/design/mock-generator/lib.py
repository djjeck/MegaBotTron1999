"""Shared pieces for the MegaBotTron1999 graph-editor mocks: tokens, icons, the node card, chrome."""
from color import oklch

# The kinds in use (a manifest's kinds, a connector split by whether it chats), each a hue and a strength:
# attention takes the primary blue (it is the node you act on most); parser and state are calm; view is muted.
KHUE = {'attention': (262, 1.0), 'ai': (300, 1.0), 'chat': (195, 0.85), 'parser': (145, 0.55),
        'state': (240, 0.38), 'actor': (350, 1.0), 'view': (70, 0.14)}
KLABEL = {'chat': 'chat connector', 'ai': 'AI service', 'parser': 'parser', 'state': 'state',
          'attention': 'attention', 'actor': 'actor', 'view': 'view'}
KORDER = ['attention', 'chat', 'ai', 'parser', 'state', 'actor', 'view']
KICON = {'chat': 'chat', 'ai': 'sparkle', 'parser': 'book', 'state': 'disk', 'attention': 'eye', 'actor': 'run', 'view': 'web'}

def pal(h, dark, c=1.0):
    """One colour family: the card's body, its band, its 3D edge, its ink, muted ink, its screen, its art."""
    if dark:
        p = dict(body=oklch(0.30, 0.06 * c, h), band=oklch(0.48, 0.13 * c, h), edge=oklch(0.20, 0.05 * c, h),
                 ink=oklch(0.86, 0.09 * c, h), im=oklch(0.76, 0.06 * c, h), scr=oklch(0.22, 0.035 * c, h))
        p['rim'] = p['band']; p['art'] = p['ink']; p['port'] = oklch(0.72, 0.13 * c, h)
    else:
        p = dict(body=oklch(0.93, 0.05 * c, h), band=oklch(0.50, 0.15 * c, h), edge=oklch(0.40, 0.12 * c, h),
                 ink=oklch(0.36, 0.10 * c, h), im=oklch(0.44, 0.07 * c, h), scr=oklch(0.985, 0.012 * c, h))
        p['rim'] = p['edge']; p['art'] = p['band']; p['port'] = p['band']
    return p

def kinds(dark):
    return {k: pal(h, dark, c) for k, (h, c) in KHUE.items()}

def grey(dark):
    if dark:
        return dict(body='#262422', band='#57534e', edge='#141312', ink='#d6d3d1', im='#a8a29e', scr='#1c1a19', rim='#57534e', art='#a8a29e', port='#a8a29e')
    return dict(body='#efedea', band='#78716c', edge='#57534e', ink='#44403c', im='#5f5954', scr='#faf9f7', rim='#a8a29e', art='#a8a29e', port='#78716c')

LIGHT = dict(name='light', canvas='#f4f3f1', dot='#d6d1cb', surface='#ffffff', surface2='#f3f2ef',
             line='#e4e0db', line2='#cdc7c0', fg='#1c1917', muted='#6b6560', accent='#2563eb',
             accentFg='#ffffff', accentSoft='#e8effd', warn='#b45309', warnInk='#8a5a00', warnSoft='#fff4e5',
             bad='#b91c1c', badSoft='#fdecec', ok='#15803d', draft='#475569', draftSoft='#eef1f5',
             shadow='0 1px 0 rgba(28,25,23,.06), 0 2px 8px rgba(28,25,23,.06)', shade='rgba(0,0,0,.22)',
             ann='#1c1917', annFg='#ffffff', edge='#8f8780', wm='0.06',
             ports={'chat-in': '#2f7ed8', 'chat-out': '#8a4fd1', 'events': '#bd5f14', 'interface': '#2b8a4e',
                    'commands': '#c2407a', 'attention': '#946c00'},
             lanes={'pink': ('rgba(236,72,153,.06)', 'rgba(236,72,153,.40)', '#fce7f1', '#9d174d'),
                    'cyan': ('rgba(6,182,212,.06)', 'rgba(6,182,212,.45)', '#dff6fa', '#0e6377'),
                    'green': ('rgba(34,197,94,.06)', 'rgba(34,197,94,.45)', '#e3f6e9', '#166534'),
                    'violet': ('rgba(139,92,246,.06)', 'rgba(139,92,246,.40)', '#efeafe', '#5b21b6'),
                    'amber': ('rgba(245,158,11,.06)', 'rgba(245,158,11,.45)', '#fdf1dc', '#7c4a03')},
             socket='#1c1917', hole='#2b2724', eventsC='#d35f00', portGlyph={'chat-in': '#6aa8f0', 'chat-out': '#b994f0', 'events': '#f0a057', 'interface': '#5fc986', 'commands': '#f07fb0', 'attention': '#e3b947'},
             kind=kinds(False), grey=grey(False), ui=pal(262, False), go=pal(150, False), red=pal(25, False), neutral=pal(60, False, 0.08),
             lane={'pink': pal(350, False), 'cyan': pal(215, False), 'green': pal(150, False), 'violet': pal(295, False), 'amber': pal(75, False)})
DARK = dict(name='dark', canvas='#121110', dot='#2e2b28', surface='#1f1d1b', surface2='#282624',
            line='#34312e', line2='#4a4541', fg='#f2f0ed', muted='#a39d97', accent='#6ea8fe',
            accentFg='#0b1220', accentSoft='#1c2a42', warn='#f0b43c', warnInk='#f0b43c', warnSoft='#3a2c12',
            bad='#f47171', badSoft='#3d1f1f', ok='#4ade80', draft='#94a3b8', draftSoft='#252a31',
            shadow='0 1px 0 rgba(0,0,0,.4), 0 2px 10px rgba(0,0,0,.35)', shade='rgba(0,0,0,.35)',
            ann='#f2f0ed', annFg='#121110', edge='#7a736c', wm='0.07',
            ports={'chat-in': '#4f95ea', 'chat-out': '#a982ea', 'events': '#e08a3c', 'interface': '#48b06e',
                   'commands': '#e3699f', 'attention': '#d1a22a'},
            lanes={'pink': ('rgba(236,72,153,.08)', 'rgba(236,72,153,.45)', '#3b1d2c', '#f9a8d4'),
                   'cyan': ('rgba(6,182,212,.08)', 'rgba(6,182,212,.45)', '#11313a', '#67e8f9'),
                   'green': ('rgba(34,197,94,.08)', 'rgba(34,197,94,.45)', '#14301f', '#86efac'),
                   'violet': ('rgba(139,92,246,.08)', 'rgba(139,92,246,.45)', '#2a2145', '#c4b5fd'),
                   'amber': ('rgba(245,158,11,.08)', 'rgba(245,158,11,.45)', '#34280f', '#fcd34d')},
            socket='#f2f0ed', hole='#0e0d0c', eventsC='#f67f2f', portGlyph={'chat-in': '#2f6fc8', 'chat-out': '#7c3fc4', 'events': '#b0560f', 'interface': '#237a43', 'commands': '#b3366f', 'attention': '#7f5c00'},
            kind=kinds(True), grey=grey(True), ui=pal(262, True), go=pal(150, True), red=pal(25, True), neutral=pal(60, True, 0.08),
            lane={'pink': pal(350, True), 'cyan': pal(215, True), 'green': pal(150, True), 'violet': pal(295, True), 'amber': pal(75, True)})

PORT_SHAPE = {'chat-in': 'circle', 'chat-out': 'circle', 'events': 'diamond', 'interface': 'square',
              'commands': 'diamond', 'attention': 'square'}

PORT_GLYPH = {'chat-in': 'p-chatin', 'chat-out': 'p-chatout', 'events': 'p-events', 'interface': 'p-iface',
              'commands': 'p-cmd', 'attention': 'p-attn'}
PORT_LABEL = {'chat-in': 'chats in', 'chat-out': 'chats out', 'events': 'events', 'interface': 'interface',
              'commands': 'commands', 'attention': 'attention'}

ICONS = {
    'sparkle': ['M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z'],
    'book': ['M4 19.5A2.5 2.5 0 0 1 6.5 17H20', 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z', 'M9 7h7', 'M9 11h5'],
    'disk': ['M12 8c4.4 0 8-1.3 8-3s-3.6-3-8-3-8 1.3-8 3 3.6 3 8 3z', 'M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5', 'M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'],
    'eye': ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
    'web': ['M3 5h18v14H3z', 'M3 9h18', 'M6 7h.01', 'M9 7h.01', 'M12 7h.01'],
    'table': ['M3 4h18v16H3z', 'M3 10h18', 'M3 15h18', 'M10 4v16'],
    'bell': ['M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9', 'M10.3 21a1.9 1.9 0 0 0 3.4 0'],
    'code': ['M16 18l6-6-6-6', 'M8 6l-6 6 6 6', 'M14 4l-4 16'],
    'p-chatin': ['M4 5h16v11H10l-6 4z'],
    'p-chatout': ['M21 3L10 14', 'M21 3l-6.5 18-4.5-7-7-4.5z'],
    'p-events': ['M13 2L4 14h7l-1 8 9-12h-7z'],
    'p-iface': ['M8 4c-2 0-3 1-3 3v2c0 1.5-1 2.5-2 3 1 .5 2 1.5 2 3v2c0 2 1 3 3 3', 'M16 4c2 0 3 1 3 3v2c0 1.5 1 2.5 2 3-1 .5-2 1.5-2 3v2c0 2-1 3-3 3'],
    'p-cmd': ['M4 17l6-6-6-6', 'M12 19h8'],
    'p-attn': ['M6 3h12', 'M6 21h12', 'M8 3v2a4 4 0 0 0 8 0V3', 'M8 21v-2a4 4 0 0 1 8 0v2'],
    'chat': ['M4 5h16v11H10l-6 4z'],
    'service': ['M9 3v5', 'M15 3v5', 'M6 8h12v3a6 6 0 0 1-12 0z', 'M12 17v4'],
    'parser': ['M3 4h18l-7 9v6l-4 2v-8z'],
    'actor': ['M6 4l13 8-13 8z'],
    'stats': ['M3 20h18', 'M6 20v-8', 'M12 20V5', 'M18 20v-5'],
    'agent': ['M12 3l2.2 6.8L21 12l-6.8 2.2L12 21l-2.2-6.8L3 12l6.8-2.2z'],
    'simulator': ['M12 3l8 4.5v9L12 21l-8-4.5v-9z', 'M4 7.5l8 4.5 8-4.5', 'M12 12v9'],
    'view': ['M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z', 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
    'attention': ['M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z', 'M4 21a8 8 0 0 1 16 0'],
    'warning': ['M12 3l10 18H2z', 'M12 10v4', 'M12 17.5v.01'],
    'refused': ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z', 'M9 9l6 6', 'M15 9l-6 6'],
    'stopped': ['M8 3h8l5 5v8l-5 5H8l-5-5V8z', 'M12 8v4.5', 'M12 16v.01'],
    'model': ['M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
              'M14.5 9.5c-.4-.9-1.3-1.5-2.5-1.5-1.4 0-2.5.8-2.5 1.9 0 2.6 5 1.4 5 4.2 0 1.1-1.1 1.9-2.5 1.9-1.2 0-2.1-.6-2.5-1.5',
              'M12 6.5V8', 'M12 16v1.5'],
    'in': ['M3 13h5l1.5 3h5l1.5-3h5', 'M3 13l3-8h12l3 8v6H3z'],
    'out': ['M21 3L10 14', 'M21 3l-6.5 18-4.5-7-7-4.5z'],
    'login': ['M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4', 'M10 17l5-5-5-5', 'M15 12H3'],
    'open': ['M14 4h6v6', 'M20 4l-9 9', 'M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5'],
    'wake': ['M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16z', 'M12 9v4l2 2', 'M5 3L2 6', 'M22 6l-3-3'],
    'undo': ['M9 14L4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
    'power': ['M12 2v10', 'M18.4 6.6a9 9 0 1 1-12.8 0'],
    'kill': ['M6 6h12v12H6z'],
    'more': ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
    'search': ['M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z', 'M21 21l-4.3-4.3'],
    'check': ['M5 12l5 5L20 7'],
    'chev-d': ['M6 9l6 6 6-6'],
    'chev-r': ['M9 6l6 6-6 6'],
    'expand': ['M15 3h6v6', 'M9 21H3v-6', 'M21 3l-7 7', 'M3 21l7-7'],
    'apply': ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M8 12l3 3 5-6'],
    'clock': ['M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z', 'M12 7v5l3 2'],
    'copy': ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
    'link': ['M10 14l-1 1a4 4 0 0 1-5.7-5.7l3-3a4 4 0 0 1 5.7 0', 'M14 10l1-1a4 4 0 0 1 5.7 5.7l-3 3a4 4 0 0 1-5.7 0'],
    'pin': ['M12 17v5', 'M9 3h6l-1 6 3 3v2H7v-2l3-3z'],
    'plus': ['M12 5v14', 'M5 12h14'],
    'minus': ['M5 12h14'],
    'fit': ['M4 9V4h5', 'M20 9V4h-5', 'M4 15v5h5', 'M20 15v5h-5'],
    'spin': ['M21 12a9 9 0 1 1-9-9'],
    'layers': ['M12 3l9 5-9 5-9-5z', 'M3 13l9 5 9-5'],
    'x': ['M6 6l12 12', 'M18 6L6 18'],
    'run': ['M7 4l12 8-12 8z'],
    'list': ['M8 6h13', 'M8 12h13', 'M8 18h13', 'M3 6h.01', 'M3 12h.01', 'M3 18h.01'],
    'back': ['M15 6l-6 6 6 6'],
    'eye-off': ['M3 3l18 18', 'M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4', 'M6.6 6.6A17 17 0 0 0 2 12s3.6 7 10 7a9.8 9.8 0 0 0 5.4-1.6', 'M9.9 9.9a3 3 0 0 0 4.2 4.2'],
}

def kicon(spec_or_kind):
    """The icon a card draws: its plugin's own, else its kind's."""
    if isinstance(spec_or_kind, dict):
        return spec_or_kind.get('icon') or KICON[spec_or_kind['kind']]
    k, _, ic = spec_or_kind.partition('/')
    return ic or KICON[k]

def icon(name, size=16, color='currentColor', sw=2, extra='', duo=0):
    w = 3 if name == 'more' else sw
    paths = ''.join(f'<path d="{d}"></path>' for d in ICONS[name])
    fill = f'fill="{color}" fill-opacity="{duo}"' if duo else 'fill="none"'
    return (f'<svg aria-hidden="true" viewBox="0 0 24 24" width="{size}" height="{size}" {fill} '
            f'stroke="{color}" stroke-width="{w}" stroke-linecap="round" stroke-linejoin="round" '
            f'style="flex: none; display: block{extra}">{paths}</svg>')

FONT = 'Inter, system-ui, sans-serif'
MONO = "'JetBrains Mono', ui-monospace, monospace"

def page(title, w, h, body, T):
    return f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
<script src="./support.js"></script>
</head>
<body>
<x-dc>
<helmet>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&amp;family=JetBrains+Mono:wght@400;500&amp;display=swap">
<style>
body{{margin:0}}
a{{color:{T['accent']}}}a:hover{{color:{T['fg']}}}
</style>
</helmet>
<div style="width: {w}px; height: {h}px; box-sizing: border-box; position: relative; overflow: hidden; background: {T['canvas']}; color: {T['fg']}; font-family: {FONT}; font-size: 13px; line-height: 1.35; font-feature-settings: 'tnum' 1, 'cv11' 1">
{body}
</div>
</x-dc>
<script type="text/x-dc" data-dc-script data-props='{{"$preview":{{"width":{w},"height":{h}}}}}'>
class Component extends DCLogic {{
renderVals() {{
return {{}};
}}
}}
</script>
</body>
</html>
'''

def dots(T):
    return f'background-color: {T["canvas"]}; background-image: radial-gradient({T["dot"]} 1px, transparent 1.2px); background-size: 20px 20px'

# ---------- small atoms ----------

def pill(T, text, tone='neutral', ic=None, dashed=False, solid=False):
    c = {'neutral': (T['surface2'], T['muted'], T['line2']), 'warn': (T['warnSoft'], T['warnInk'], T['warn']),
         'bad': (T['badSoft'], T['bad'], T['bad']), 'draft': (T['draftSoft'], T['draft'], T['draft']),
         'accent': (T['accentSoft'], T['accent'], T['accent'])}[tone]
    bs = 'dashed' if dashed else 'solid'
    i = icon(ic, 13, c[1], 2.4) if ic else ''
    return (f'<span style="display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; '
            f'border-radius: 11px; background: {c[0]}; color: {c[1]}; border: 1.5px {bs} {c[2]}; font-size: 11.5px; '
            f'font-weight: 750; white-space: nowrap; flex: none; box-shadow: 0 1px 0 rgba(0,0,0,.15)">{i}{text}</span>')

def btn(T, label, style='live', ic=None, tag=None, grow=False, icon_only=False, h=32, P=None):
    """A button in a colour family P (the card's, by default the UI's blue)."""
    P = P or T['ui']
    base = (f'display: inline-flex; align-items: center; justify-content: center; gap: 6px; height: {h}px; '
            f'box-sizing: border-box; padding: 0 {7 if icon_only else 11}px; border-radius: 10px; font: 750 13px/1 {FONT}; '
            f'white-space: nowrap; cursor: pointer; {"flex: 1 1 0; min-width: 0" if grow else "flex: none"}; ')
    if style == 'live':
        s = (f'background: {P["band"]}; color: #ffffff; border: 1.5px solid {P["edge"]}; padding-bottom: 3px; '
             f'box-shadow: inset 0 -3px 0 {P["edge"]}, inset 0 1.5px 0 rgba(255,255,255,.28), 0 1px 2px rgba(0,0,0,.2)')
        col, duo = '#ffffff', 0.3
    elif style == 'live2':
        s = (f'background: {P["scr"]}; color: {P["ink"]}; border: 1.5px solid {P["band"]}; padding-bottom: 2px; '
             f'box-shadow: inset 0 -2.5px 0 {P["body"]}')
        col, duo = P['ink'], 0.18
    elif style == 'draft':
        s = f'background: transparent; color: {P["ink"]}; border: 2px dashed {P["ink"]}'
        col, duo = P['ink'], 0
    elif style == 'danger':
        R = T['red']
        s = (f'background: {R["band"]}; color: #ffffff; border: 1.5px solid {R["edge"]}; padding-bottom: 3px; '
             f'box-shadow: inset 0 -3px 0 {R["edge"]}, inset 0 1.5px 0 rgba(255,255,255,.28)')
        col, duo = '#ffffff', 0.3
    elif style == 'ghost':
        s = f'background: transparent; color: {P["ink"]}; border: 1.5px solid transparent'
        col, duo = P['ink'], 0
    elif style == 'off':
        G = T['grey']
        s = f'background: {G["body"]}; color: {G["im"]}; border: 1.5px solid {G["rim"]}'
        col, duo = G['im'], 0
    i = icon(ic, 17 if not icon_only else 18, col, 2.4, duo=duo) if ic else ''
    t = (f'<span style="font-weight: 600; font-size: 11px; color: {P["im"]}">{tag}</span>' if tag else '')
    lab = '' if icon_only else f'<span style="overflow: hidden; text-overflow: ellipsis">{label}</span>'
    aria = f' aria-label="{label}"' if icon_only else ''
    return f'<button type="button"{aria} style="{base}{s}">{i}{lab}{t}</button>'

def switch(T, on=True, pending=False, P=None):
    P = P or T['ui']
    if pending:
        track = f'background: transparent; border: 2px dashed {P["ink"]}'
        knob = P['ink']
    elif on:
        track = f'background: {P["band"]}; border: 2px solid {P["edge"]}'
        knob = '#ffffff'
    else:
        G = T['grey']
        track = f'background: {G["body"]}; border: 2px solid {G["rim"]}'
        knob = G['band']
    left = 16 if on else 2
    return (f'<span role="switch" aria-checked="{"true" if on else "false"}" aria-label="enabled" style="position: relative; display: inline-block; '
            f'width: 36px; height: 22px; box-sizing: border-box; border-radius: 11px; flex: none; {track}">'
            f'<span style="position: absolute; top: 2px; left: {left - 1}px; width: 14px; height: 14px; border-radius: 7px; background: {knob}; box-shadow: 0 1px 1px rgba(0,0,0,.3)"></span></span>')

# An input's colour is the kind it needs: what its type implies, or the plugin its interface names.
IN_KIND = {'chat-in': 'chat', 'commands': 'chat', 'attention': 'attention', 'chat-out': None, 'interface': None}
NAMED = {'model': 'ai', 'connector': 'ai', 'llm': 'ai', 'person': 'attention', 'state': 'state', 'quest-state': 'state', 'cast': 'state'}

def port_colour(T, ptype, kind):
    if ptype == 'events':
        return T['eventsC']
    if kind is None:
        return T['grey']['port']
    return T['kind'][kind]['port'] if kind in T['kind'] else kind

def in_kind(name, ptype):
    if ptype == 'interface':
        return NAMED.get(name)
    return IN_KIND.get(ptype)

def port_shape(T, ptype, optional=False, size=18, ringc=None, ring_bg=None, side='out', kind=None, label=None):
    """A port is a disc. An output takes its node's colour; an input, the colour of the kind it needs (grey: it
    takes any). Events are orange, with a bolt, both ways. An optional input is hollow, its rim dashed."""
    rb = ring_bg or T['surface']
    c = port_colour(T, ptype, kind)
    ev = ptype == 'events'
    sh = f'0 0 0 2.5px {ringc}, ' if ringc else ''
    lab = label or f'{ptype} {"output" if side == "out" else "input"}'
    if side == 'out':
        inner = icon('p-events', round(size * .66), '#ffffff', 2.6, duo=1) if ev else ''
        return (f'<span role="img" aria-label="{lab}" style="display: inline-flex; align-items: center; justify-content: center; width: {size}px; height: {size}px; box-sizing: border-box; '
                f'background: {c}; border: 2.5px solid {rb}; border-radius: 50%; box-shadow: {sh}0 1.5px 0 rgba(0,0,0,.3); flex: none">{inner}</span>')
    # An input is drawn as an output is: its side says which it is. Optional: the same disc, hollow.
    if not optional:
        inner = icon('p-events', round(size * .66), '#ffffff', 2.6, duo=1) if ev else ''
        return (f'<span role="img" aria-label="{lab}" style="display: inline-flex; align-items: center; justify-content: center; width: {size}px; height: {size}px; box-sizing: border-box; '
                f'background: {c}; border: 2.5px solid {rb}; border-radius: 50%; box-shadow: {sh}0 1.5px 0 rgba(0,0,0,.3); flex: none">{inner}</span>')
    inner = icon('p-events', round(size * .6), c, 2.6, duo=1) if ev else ''
    bw = max(3, round(size * .2))
    return (f'<span role="img" aria-label="{lab} (optional)" style="display: inline-flex; align-items: center; justify-content: center; width: {size}px; height: {size}px; box-sizing: border-box; '
            f'background: {rb}; border: {bw}px dashed {c}; border-radius: 50%; box-shadow: {sh}0 0 0 1.5px {rb}; flex: none">{inner}</span>')

def tooltip(T, text, sub=None, side='in'):
    pos = 'left: 22px' if side == 'in' else 'right: 22px'
    s = f'<span style="color: rgba(255,255,255,.75); font-weight: 500"> · {sub}</span>' if sub else ''
    return (f'<span role="tooltip" style="position: absolute; {pos}; top: -3px; height: 24px; padding: 0 9px; display: inline-flex; align-items: center; border-radius: 7px; '
            f'background: #1c1917; color: #ffffff; font: 750 12px {FONT}; white-space: nowrap; box-shadow: 0 4px 10px rgba(0,0,0,.3); z-index: 4">{text}{s}</span>')

def marker(T, n, x, y):
    return (f'<span aria-hidden="true" style="position: absolute; left: {x}px; top: {y}px; width: 24px; height: 24px; border-radius: 12px; '
            f'background: {T["ann"]}; color: {T["annFg"]}; font: 800 12px/24px {FONT}; text-align: center; z-index: 6; '
            f'box-shadow: 0 0 0 3px {T["canvas"]}">{n}</span>')

def notes_panel(T, title, items, x, y, w, sub=None):
    li = ''.join(
        f'<li style="display: flex; gap: 10px; align-items: flex-start"><span aria-hidden="true" style="flex: none; width: 24px; height: 24px; border-radius: 12px; background: {T["ann"]}; color: {T["annFg"]}; font: 800 12px/24px {FONT}; text-align: center">{n}</span>'
        f'<span style="display: flex; flex-direction: column; gap: 2px"><strong style="font-size: 13.5px">{h}</strong><span style="color: {T["muted"]}; font-size: 12.5px; line-height: 1.45">{b}</span></span></li>'
        for n, h, b in items)
    s = f'<p style="margin: 0; color: {T["muted"]}; font-size: 13px; line-height: 1.5">{sub}</p>' if sub else ''
    return (f'<aside style="position: absolute; left: {x}px; top: {y}px; width: {w}px; display: flex; flex-direction: column; gap: 14px">'
            f'<h2 style="margin: 0; font-size: 18px; font-weight: 800">{title}</h2>{s}'
            f'<ol style="margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 14px">{li}</ol></aside>')

def board_title(T, title, sub, x=48, y=40):
    return (f'<header style="position: absolute; left: {x}px; top: {y}px; display: flex; flex-direction: column; gap: 6px">'
            f'<h1 style="margin: 0; font-size: 28px; font-weight: 800; letter-spacing: -0.015em">{title}</h1>'
            f'<p style="margin: 0; color: {T["muted"]}; font-size: 14px">{sub}</p></header>')

def caption(T, text, x, y, w=264):
    return (f'<div style="position: absolute; left: {x}px; top: {y}px; width: {w}px; font-size: 12.5px; font-weight: 700; '
            f'color: {T["muted"]}">{text}</div>')

# ---------- the card ----------

W = 264
TITLE_H = 32
STAGE_H = 72
HEAD = TITLE_H + STAGE_H
ROW = 22
FOOT = 44

def card_h(spec):
    n = max(len(spec.get('inputs', [])), len(spec.get('outputs', [])), 1)
    return HEAD + ROW * n + FOOT

def palette_of(T, spec):
    st = spec.get('state', 'running')
    return T['grey'] if st in ('disabled', 'inactive') else T['kind'][spec['kind']]

def rings(T, spec):
    if spec.get('selected'):
        return f'outline: 3px solid {T["accent"]}; outline-offset: 5px; '
    if spec.get('refused'):
        return f'outline: 2.5px dashed {T["bad"]}; outline-offset: 5px; '
    if spec.get('warning'):
        return f'outline: 2.5px dashed {T["warn"]}; outline-offset: 5px; '
    if spec.get('draft'):
        return f'outline: 2.5px dashed {T["draft"]}; outline-offset: 5px; '
    return ''

def card(T, spec, x=None, y=None, wm=True):
    k = spec['kind']
    st = spec.get('state', 'running')
    P = palette_of(T, spec)
    K = T['kind'][k]
    H = card_h(spec)
    grey = st in ('disabled', 'inactive')
    halted = st in ('stopped', 'failed', 'stopped-cleared')
    R = T['red']
    band = R['band'] if halted else P['band']
    border = f'2px solid {R["edge"] if halted else P["rim"]}'
    if st == 'stopped-cleared':
        border = f'2px dashed {R["edge"]}'
    if grey:
        border = f'2px dashed {P["rim"]}'
    base = R['edge'] if halted else P['edge']
    pos = f'position: absolute; left: {x}px; top: {y}px; ' if x is not None else 'position: relative; '

    # title band
    right = ''
    if spec.get('side'):
        right += f'<span title="{"its chats in" if spec["side"] == "in" else "its messages out"}">{icon(spec["side"], 15, "#ffffff", 2.25)}</span>'
    if spec.get('model'):
        right += f'<span title="a model: each call costs money">{icon("model", 15, "#ffffff", 2.25)}</span>'
    p = spec.get('pill')
    if p:
        right += pill(T, *p) if isinstance(p, tuple) else p
    lead = icon('stopped' if st == 'stopped' or st == 'stopped-cleared' else 'refused' if st == 'failed' else kicon(spec), 18, '#ffffff', 2.25, duo=0.3)
    tr = (f'<div style="position: absolute; left: 0; right: 0; top: 0; height: {TITLE_H}px; padding: 0 8px 0 10px; display: flex; align-items: center; gap: 7px; '
          f'background: {band}; border-radius: 13px 13px 0 0; box-shadow: inset 0 -2px 0 rgba(0,0,0,.18), inset 0 1.5px 0 rgba(255,255,255,.22)">'
          f'{lead}<strong style="font-size: 14px; font-weight: 800; color: #ffffff; white-space: nowrap; letter-spacing: -0.005em">{spec["title"]}</strong>'
          f'<span style="font-size: 12px; font-weight: 500; color: #ffffff; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 1 1 auto">{spec.get("plugin", "")}</span>'
          f'{right}</div>')

    # stage: the screen and the art
    r = spec.get('readout', {})
    cap, val, sub = r.get('cap', ''), r.get('val', ''), r.get('sub', '')
    vsize = r.get('size', 22)
    vfont = MONO if r.get('mono') else FONT
    vcol = r.get('color', P['ink'] if not T['name'] == 'light' else ('#1c1917' if not grey else P['im']))
    vw = r.get('weight', 800)
    probl = ''
    if spec.get('warning'):
        probl = f'<div style="display: flex; gap: 4px; align-items: center; line-height: 1.2; color: {T["warnInk"]}; font-size: 11.5px; font-weight: 700; white-space: nowrap; overflow: hidden">{icon("warning", 13, T["warnInk"], 2.4)}<span style="overflow: hidden; text-overflow: ellipsis">{spec["warning"]}</span></div>'
    if spec.get('refused'):
        probl = f'<div style="display: flex; gap: 4px; align-items: center; line-height: 1.2; color: {T["bad"]}; font-size: 11.5px; font-weight: 700; white-space: nowrap; overflow: hidden">{icon("refused", 13, T["bad"], 2.4)}<span style="overflow: hidden; text-overflow: ellipsis">{spec["refused"]}</span></div>'
    subline = probl or (f'<div style="font-size: 11.5px; line-height: 1.2; color: {P["im"]}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{sub}</div>' if sub else '')
    bar = ''
    if 'bar' in r:
        bar = (f'<div aria-hidden="true" style="position: absolute; left: 9px; right: 9px; bottom: 5px; height: 5px; border-radius: 3px; background: {P["body"]}; box-shadow: inset 0 1px 1px rgba(0,0,0,.2)">'
               f'<div style="width: {int(r["bar"] * 100)}%; height: 5px; border-radius: 3px; background: {P["band"]}"></div></div>')
    hatch = ''
    if halted:
        hatch = f'background-image: repeating-linear-gradient(135deg, {T["badSoft"]} 0 6px, transparent 6px 12px); '
    if subline and vsize > 24:
        vsize = 24
    if subline and 'bar' in r:
        vsize = min(vsize, 22)
    screen = (f'<div style="position: absolute; left: 9px; top: {TITLE_H + 6}px; width: 162px; height: {STAGE_H - 10}px; box-sizing: border-box; padding: 3px 9px {11 if bar else 4}px; border-radius: 10px; '
              f'background: {P["scr"]}; {hatch}border: 1.5px solid {R["band"] if halted else P["rim"]}; box-shadow: inset 0 2px 0 rgba(0,0,0,.07); display: flex; flex-direction: column; justify-content: center; gap: 0; overflow: hidden">'
              + (f'<div style="font-size: 11px; line-height: 1.2; font-weight: 600; color: {P["im"]}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis">{cap}</div>' if cap else '')
              + (f'<div style="font: {vw} {vsize}px/1.08 {vfont}; color: {vcol}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; letter-spacing: -0.015em">{val}</div>' if val else '')
              + r.get('html', '') + subline + bar + '</div>')
    art = ''
    if wm:
        art_c = P['art'] if not halted else R['art']
        op = '0.55' if grey else '1'
        art = (f'<div aria-hidden="true" style="position: absolute; inset: 0; overflow: hidden; border-radius: 14px; pointer-events: none">'
               f'<div style="position: absolute; left: 172px; top: {TITLE_H + 2}px; opacity: {op}">{icon(kicon(spec), 92, art_c, 1.6, duo=0.2)}</div></div>')
    new = ''
    if st == 'new':
        new = (f'<div aria-hidden="true" style="position: absolute; inset: 0; border-radius: 14px; '
               f'background: repeating-linear-gradient(135deg, {T["draftSoft"]} 0 7px, transparent 7px 14px); opacity: .8"></div>')

    # ports: plugs out, sockets in; their names on hover
    rows = ''
    pw = spec.get('portwarn')
    hv = spec.get('hover')
    for side, plist in (('in', spec.get('inputs', [])), ('out', spec.get('outputs', []))):
        for i, pt in enumerate(plist):
            name, ptype = pt[0], pt[1]
            opt = len(pt) > 2 and pt[2]
            top = HEAD + i * ROW
            ringc = None
            if pw and pw[0] == name:
                ringc = T['warn'] if pw[1] == 'warn' else T['bad']
            if side == 'out':
                kd = 'grey' if grey else k
                col_kind = None if grey else k
            else:
                col_kind = pt[3] if len(pt) > 3 else in_kind(name, ptype)
            shape = port_shape(T, ptype, opt, 18, ringc=ringc, ring_bg=P['body'], side=side, kind=col_kind, label=f'{name}: {ptype} {"input" if side == "in" else "output"}')
            tip = ''
            if hv and hv[0] == name:
                tip = tooltip(T, name, hv[1], side)
            p = 'left: -9px' if side == 'in' else 'right: -9px'
            rows += (f'<div title="{name}" style="position: absolute; {p}; top: {top + 2}px; width: 18px; height: 18px">{shape}{tip}</div>')
    n = max(len(spec.get('inputs', [])), len(spec.get('outputs', [])), 1)
    tray = (f'<div aria-hidden="true" style="position: absolute; left: 0; right: 0; bottom: 0; height: {FOOT}px; border-radius: 0 0 14px 14px; '
            f'background: linear-gradient(to bottom, transparent, {P["edge"] if T["name"] == "dark" else P["scr"]} 5px); box-shadow: inset 0 3px 3px -3px rgba(0,0,0,{".5" if T["name"] == "dark" else ".16"}); opacity: {".55" if T["name"] == "dark" else "1"}"></div>')

    # footer actions, in the card's own colour
    acts = ''
    for a in spec.get('actions', []):
        kw = dict(a[2]) if len(a) > 2 else {}
        kw.setdefault('P', P)
        acts += btn(T, a[0], a[1], **kw)
    sw = ''
    if 'switch' in spec:
        on, pend = spec['switch']
        sw = f'<span style="margin-left: auto; display: inline-flex; align-items: center">{switch(T, on, pend, P)}</span>'
    foot = (f'<div style="position: absolute; left: 0; right: 0; bottom: 0; height: {FOOT}px; padding: 0 9px; display: flex; align-items: center; gap: 6px">'
            f'{acts}{sw}</div>')

    tab = ''
    if spec.get('tab'):
        tt, tone = spec['tab']
        c = {'draft': (T['draftSoft'], T['draft']), 'bad': (T['badSoft'], T['bad']), 'warn': (T['warnSoft'], T['warnInk'])}[tone]
        tab = (f'<span style="position: absolute; left: 12px; top: -14px; height: 22px; padding: 0 9px; display: inline-flex; align-items: center; gap: 5px; '
               f'border-radius: 7px; background: {c[0]}; color: {c[1]}; border: 1.5px dashed {c[1]}; font-size: 11.5px; font-weight: 750; white-space: nowrap; z-index: 2; box-shadow: 0 1px 0 rgba(0,0,0,.15)">'
               f'{icon("clock" if tone == "draft" else "refused" if tone == "bad" else "warning", 13, c[1], 2.4)}{tt}</span>')

    return (f'<div role="group" aria-label="node {spec["title"]}" style="{pos}width: {W}px; height: {H}px; box-sizing: border-box; border: {border}; border-radius: 16px; '
            f'background: {P["body"]}; box-shadow: 0 4px 0 {base}, 0 8px 18px rgba(0,0,0,.16); {rings(T, spec)}font-family: {FONT}">'
            f'{new}{art}{tr}{screen}{tray}{rows}{foot}{tab}</div>')

# ---------- the card zoomed out: the icon is the card ----------

BADGE = {'warn': ('warning', 'warn'), 'login': ('login', 'warn'), 'bad': ('stopped', 'bad'), 'failed': ('refused', 'bad'),
         'off': ('power', 'grey'), 'refused': ('refused', 'bad'), 'draft': ('clock', 'draft')}

def badge(T, kind, size=26):
    ic, tone = BADGE[kind]
    bg, fg = {'warn': (T['warn'], '#ffffff' if T['name'] == 'light' else '#1c1917'), 'bad': (T['red']['band'], '#ffffff'), 'grey': (T['grey']['band'], '#ffffff'),
              'draft': (T['draftSoft'], T['draft'])}[tone]
    return (f'<span aria-label="{kind}" role="img" style="width: {size}px; height: {size}px; border-radius: 50%; background: {bg}; display: inline-flex; align-items: center; justify-content: center; '
            f'border: 2px solid #ffffff; box-shadow: 0 2px 0 rgba(0,0,0,.25); flex: none">{icon(ic, round(size * .55), fg, 2.6)}</span>')

def compact_card(T, spec, x, y, s=0.5, title=True, chip=None, state=None, ports=True):
    """The card at low zoom, drawn at its on-screen size: the kind's colour, its icon filling the card."""
    k = spec['kind']
    st = state or spec.get('state', 'running')
    P = T['grey'] if st == 'off' else T['kind'][k]
    w = round(W * s)
    h = round(card_h(spec) * s)
    ring = ''
    if st in ('warn', 'refused', 'draft'):
        c = {'warn': T['warn'], 'refused': T['bad'], 'draft': T['draft']}[st]
        ring = f'outline: 2.5px dashed {c}; outline-offset: 3px; '
    border = f'2px solid {T["red"]["band"] if st in ("bad", "failed") else P["edge"]}'
    if st in ('bad', 'failed'):
        border = f'3px solid {T["red"]["band"]}'
    isz = round(min(w * .62, h * (.62 if title else .8)))
    ic_top = round((h - (18 if title else 0) - isz) / 2) - 2
    ic_just = 'center'
    if chip:
        isz = min(isz, 46)
        ic_top = round((h - 24 - isz) / 2) + 1
        ic_just = 'flex-end; padding-right: 8px'
    t = ''
    if title:
        t = (f'<div style="position: absolute; left: 0; right: 0; bottom: 0; height: 24px; padding: 0 8px; display: flex; align-items: center; border-radius: 0 0 11px 11px; '
             f'background: {P["edge"]}; color: #ffffff; font: 800 12.5px/1 {FONT}; white-space: nowrap; overflow: hidden">{spec["title"]}</div>')
    ch = ''
    if chip:
        ch = (f'<span style="position: absolute; left: 6px; top: 6px; height: 20px; padding: 0 6px; border-radius: 6px; background: rgba(0,0,0,.32); color: #ffffff; '
              f'font: 800 12px/20px {FONT}; font-feature-settings: \'tnum\' 1">{chip}</span>')
    b = ''
    bk = {'warn': 'warn', 'login': 'login', 'bad': 'bad', 'failed': 'failed', 'off': 'off', 'refused': 'refused', 'draft': 'draft'}.get(st)
    if bk:
        b = f'<span style="position: absolute; right: -9px; top: -9px">{badge(T, bk, 24)}</span>'
    pr = ''
    if ports:
        for side, plist in (('in', spec.get('inputs', [])), ('out', spec.get('outputs', []))):
            for i, pt in enumerate(plist):
                psz = max(7, round(ROW * s) - 1)
                py = round((HEAD + ROW * i + ROW / 2) * s - psz / 2)
                pos = f'left: -{psz // 2}px' if side == 'in' else f'right: -{psz // 2}px'
                ck = (None if st == 'off' else k) if side == 'out' else (pt[3] if len(pt) > 3 else in_kind(pt[0], pt[1]))
                pr += f'<span style="position: absolute; {pos}; top: {py}px; display: flex">{port_shape(T, pt[1], len(pt) > 2 and pt[2], psz, ring_bg=P["edge"], side=side, kind=ck)}</span>'
    return (f'<div role="img" aria-label="{spec["title"]}, {KLABEL[k]}" style="position: absolute; left: {x}px; top: {y}px; width: {w}px; height: {h}px; box-sizing: border-box; '
            f'border-radius: 13px; border: {border}; background: radial-gradient(120% 90% at 30% 20%, {P["band"]} 0%, {P["band"]} 55%, {P["edge"]} 140%); '
            f'box-shadow: 0 3px 0 {P["edge"]}, 0 6px 12px rgba(0,0,0,.18), inset 0 1.5px 0 rgba(255,255,255,.25); {ring}font-family: {FONT}">'
            f'<div aria-hidden="true" style="position: absolute; left: 0; right: 0; top: {ic_top}px; display: flex; justify-content: {ic_just}">{icon(kicon(spec), isz, "#ffffff", 1.9, duo=0.28)}</div>'
            f'{t}{ch}{b}{pr}</div>')

# ---------- edges ----------

def edge(T, x1, y1, x2, y2, dashed=False, dry=False, color=None):
    c = color or T['edge']
    dx = max(40, abs(x2 - x1) * 0.5)
    d = f'M{x1} {y1} C{x1 + dx} {y1} {x2 - dx} {y2} {x2} {y2}'
    da = ' stroke-dasharray="5 5"' if dashed else ''
    s = f'<path d="{d}" fill="none" stroke="{c}" stroke-width="2.5" stroke-linecap="round"{da}></path>'
    if dry:
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2
        s += f'<rect x="{mx - 6}" y="{my - 6}" width="12" height="12" transform="rotate(45 {mx} {my})" fill="{T["surface"]}" stroke="{c}" stroke-width="1.75"></rect>'
    return s

def svg_layer(w, h, inner, x=0, y=0):
    return (f'<svg aria-hidden="true" width="{w}" height="{h}" viewBox="0 0 {w} {h}" '
            f'style="position: absolute; left: {x}px; top: {y}px; overflow: visible; pointer-events: none">{inner}</svg>')

def port_xy(cx, cy, side, i, w=W):
    return (cx if side == 'in' else cx + w, cy + HEAD + ROW * i + ROW / 2)
