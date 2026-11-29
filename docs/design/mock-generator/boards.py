from lib import *
from chrome import *
from specs import kinds_specs, states_specs, notice, MORE

KS = {s['title']: s for s in kinds_specs()}

def ops_lane(T, x, y):
    L = T['lane']['pink']
    S = [
        ('Needs you', [lane_row(T, 'view', 'page', 'a view with no input', act(T, 'view', 'Inspect', 'live2', 'chev-r'), 'warn', L)], None),
        ('Actions', [
            lane_row(T, 'actor/bell', 'notice', 'Send digest', act(T, 'actor', 'Send', 'live', 'run'), None, L),
            lane_row(T, 'view', 'llm-view', 'Open page', act(T, 'view', 'Open', 'live', 'open'), None, L),
            lane_row(T, 'state/code', 'calc', 'Run now', act(T, 'state', 'Run', 'live', 'run'), None, L),
        ], None),
    ]
    return lane_card(T, x, y, 'pink', 'Ops', '5 nodes · 1 system', [(3, 'run'), (1, 'warn'), (1, 'off')],
                     '3 running · 1 warning · 1 off', [('commands', 'commands', 1, 'chat'), ('connector', 'interface', 1, 'ai')],
                     [('chat', 'chat-out', 1, 'actor')], S, badge_html=badge(T, 'warn', 26))

def map_specs(T):
    mein = dict(title='me · in', plugin='telegram-user', kind='chat', side='in', pill=('Needs login', 'warn', 'login'),
                readout=dict(cap='Account', val='Not signed in', size=16, sub='session ended 17:02'),
                outputs=[('chat', 'chat-in'), ('interface', 'interface')],
                actions=[('Log in', 'live', {'ic': 'login', 'grow': True})], switch=(True, False))
    meout = dict(title='me · out', plugin='telegram-user', kind='chat', side='out', pill=('Needs login', 'warn', 'login'),
                 readout=dict(cap='Account', val='Not signed in', size=16, sub='shares me · in’s login'),
                 inputs=[('chat', 'chat-out')], actions=[('Log in', 'live', {'ic': 'login', 'grow': True})], switch=(True, False))
    person = dict(KS['person'], warning='attention bound to no player', portwarn=('attention', 'warn'),
                  readout=dict(cap='Next sitting in', val='4:54', size=28, bar=0.62))
    pview = dict(title='person-view', plugin='attention-view', kind='view', hover=('person', 'needs a person'),
                 readout=dict(cap='Page', val='Sittings', size=18, sub='1 table · 1 timer'),
                 inputs=[('person', 'interface')], outputs=[('interface', 'interface')],
                 actions=[('Open', 'live', {'ic': 'open'}), MORE], switch=(True, False))
    coll = dict(title='coll', plugin='collection', kind='state', icon='table',
                readout=dict(cap='Items', val='312', sub='+4 today'),
                outputs=[('events', 'events'), ('interface', 'interface')],
                actions=[('Run now', 'live', {'ic': 'run'}), MORE], switch=(True, False))
    return mein, meout, person, pview, coll

# ---------------- the map at 100 % ----------------

def map_board(T):
    Wd, Hd = 1600, 1000
    top = 56
    mein, meout, person, pview, coll = map_specs(T)
    P = {'tgin': (250, top + 80), 'mein': (250, top + 318), 'llm': (250, top + 534),
         'ops': (640, top + 80), 'tgout': (1180, top + 80), 'meout': (1180, top + 274),
         'quest': (600, top + 500)}
    qx, qy = P['quest']
    P['person'] = (qx + 24, qy + 52)
    P['pview'] = (qx + 24 + 312, qy + 52)
    P['coll'] = (qx + 24 + 624, qy + 52)
    ox, oy = P['ops']
    ly = oy + 58 + 44 + 8
    e = ''
    a = port_xy(*P['tgin'], 'out', 0)
    e += edge(T, a[0], a[1], ox, ly + 11, color=T['kind']['chat']['port'])
    a = port_xy(*P['llm'], 'out', 0)
    e += edge(T, a[0], a[1], ox, ly + 22 + 11, dashed=True, dry=True, color=T['kind']['ai']['port'])
    b = port_xy(*P['tgout'], 'in', 0)
    e += edge(T, ox + 400, ly + 11, b[0], b[1], color=T['kind']['actor']['port'])
    a = port_xy(*P['person'], 'out', 2)
    b = port_xy(*P['pview'], 'in', 0)
    e += edge(T, a[0], a[1], b[0], b[1], dashed=True, dry=True, color=T['kind']['attention']['port'])
    body = (f'<div style="position: absolute; inset: 0; {dots(T)}"></div>'
            + topbar(T, Wd)
            + lane_box(T, qx, qy, 936, 304, 'cyan', 'Quest', '3 nodes · 1 warning')
            + svg_layer(Wd, Hd, e)
            + card(T, KS['tg · in'], *P['tgin']) + card(T, mein, *P['mein']) + card(T, KS['llm'], *P['llm'])
            + ops_lane(T, ox, oy)
            + card(T, KS['tg · out'], *P['tgout']) + card(T, meout, *P['meout'])
            + card(T, person, *P['person']) + card(T, pview, *P['pview']) + card(T, coll, *P['coll'])
            + toolbar(T, 16, top + 14, 'pending')
            + legend(T, 16, 136, 222)
            + zoom(T, 16, 912)
            + side_tabs(T, Wd - 34, 330)
            + fab(T, 1520, 900)
            + statusbar(T, Wd, Hd))
    mk = ''
    if T['name'] == 'light':
        mk = (marker(T, 1, 22, top + 4) + marker(T, 2, 630, top + 66) + marker(T, 3, 1166, top + 262)
              + marker(T, 4, 590, top + 600) + marker(T, 5, 4, 130) + marker(T, 6, 1160, 592))
    return page(f'Graph map, {T["name"]}', Wd, Hd, body + mk, T)

# ---------------- the map zoomed out ----------------

S = 0.5
CW = round(W * S)

def cport(spec, x, y, side, i):
    return (x if side == 'in' else x + CW, y + round((HEAD + ROW * i + ROW / 2) * S))

def zoomed_board(T):
    Wd, Hd = 1600, 1000
    mein, meout, person, pview, coll = map_specs(T)
    tg2in = dict(KS['tg · in'], title='tg2 · in', outputs=[('chat', 'chat-in'), ('interface', 'interface')])
    tg2out = dict(KS['tg · out'], title='tg2 · out')
    parser, qstate, player, react = KS['quest-parser'], KS['quest-state'], KS['quest-player'], KS['reactor']
    N = {
        'tgin': (KS['tg · in'], 70, 170, None, None), 'mein': (mein, 70, 312, None, 'login'),
        'tg2in': (tg2in, 70, 442, None, None), 'llm': (KS['llm'], 70, 572, '$0.42', None),
        'parser': (parser, 300, 200, '0 unread', None), 'qstate': (qstate, 480, 200, '4 / 5', None),
        'react': (react, 480, 325, '7', None), 'player': (player, 650, 200, '18', None),
        'person': (person, 590, 540, '4:54', 'warn'), 'pview': (pview, 760, 540, None, None),
        'coll': (coll, 930, 540, '312', None),
        'tgout': (KS['tg · out'], 1330, 170, '148', None), 'meout': (meout, 1330, 290, None, 'login'),
        'tg2out': (tg2out, 1330, 410, None, None),
    }
    pos = lambda k: (N[k][1], N[k][2])
    e = ''
    def link(a, ai, b, bi, **kw):
        nonlocal e
        p = cport(N[a][0], *pos(a), 'out', ai)
        q = cport(N[b][0], *pos(b), 'in', bi)
        ot = N[a][0]['outputs'][ai][1]
        kw.setdefault('color', T['eventsC'] if ot == 'events' else T['kind'][N[a][0]['kind']]['port'])
        e += edge(T, p[0], p[1], q[0], q[1], **kw)
    link('tgin', 1, 'parser', 0)
    link('parser', 0, 'qstate', 0); link('parser', 0, 'react', 1)
    link('qstate', 0, 'player', 0); link('person', 0, 'player', 1)
    link('player', 0, 'tgout', 0); link('react', 0, 'tgout', 0)
    link('person', 2, 'pview', 0, dashed=True, dry=True)
    # collapsed lanes as tiles
    ops = (300, 510, 210, 150); home = (880, 160, 230, 170); arch = (1150, 560, 190, 140)
    p = cport(N['tgin'][0], *pos('tgin'), 'out', 0)
    e += edge(T, p[0], p[1], ops[0], ops[1] + 60, color=T['kind']['chat']['port'])
    q = cport(N['meout'][0], *pos('meout'), 'in', 0)
    e += edge(T, ops[0] + ops[2], ops[1] + 60, q[0], q[1], color=T['kind']['actor']['port'])
    p = cport(N['tg2in'][0], *pos('tg2in'), 'out', 0)
    e += edge(T, p[0], p[1], home[0], home[1] + 70, color=T['kind']['chat']['port'])
    q = cport(N['tg2out'][0], *pos('tg2out'), 'in', 0)
    e += edge(T, home[0] + home[2], home[1] + 70, q[0], q[1], color=T['kind']['actor']['port'])
    body = (f'<div style="position: absolute; inset: 0; {dots(T)}; background-size: 10px 10px"></div>'
            + topbar(T, Wd)
            + lane_box(T, 270, 140, 550, 300, 'violet', 'Dice', '4 nodes')
            + lane_box(T, 560, 480, 540, 200, 'cyan', 'Quest', '3 nodes · 1 warning')
            + svg_layer(Wd, Hd, e))
    for k, (spec, x, y, chip, st) in N.items():
        body += compact_card(T, spec, x, y, S, True, chip, st)
    body += (lane_compact(T, *ops[:2], 'pink', 'Ops', '5 nodes', [(3, 'run'), (1, 'warn'), (1, 'off')], ops[2], ops[3], badge(T, 'warn', 30))
             + lane_compact(T, *home[:2], 'green', 'Home', '38 nodes', [(31, 'run'), (2, 'warn'), (1, 'bad'), (4, 'off')], home[2], home[3], badge(T, 'bad', 30))
             + lane_compact(T, *arch[:2], 'amber', 'Archive', '4 nodes', [(2, 'run'), (2, 'off')], arch[2], arch[3], badge(T, 'off', 30)))
    body += (toolbar(T, 16, 70, 'pending')
             + zoom(T, 16, 916, '50%')
             + f'<button type="button" style="position: absolute; left: 176px; top: 916px; display: inline-flex; align-items: center; gap: 8px; height: 40px; padding: 0 12px; {panel_css(T, "0 12px")}; color: {T["fg"]}; font: 750 13px {FONT}; z-index: 3">{icon("parser", 16, T["fg"], 2.4)}Legend</button>'
              + fab(T, 1520, 900)
             + statusbar(T, Wd, Hd))
    mk = ''
    if T['name'] == 'light':
        mk = (marker(T, 1, 44, 166) + marker(T, 2, 214, 302) + marker(T, 3, 455, 322) + marker(T, 4, 274, 506) + marker(T, 5, 760, 440))
    return page(f'Graph map zoomed out, {T["name"]}', Wd, Hd, body + mk, T)

# ---------------- cards by kind ----------------

def kinds_board(T):
    specs = kinds_specs()
    Wd, Hd = 2420, 1000
    x0, y0, gx, gy = 56, 160, 312, 320
    out = board_title(T, f'Node cards by kind ({T["name"]})',
                      'The plugins that ship today, one card each, running. Colour is the kind’s; the icon is the kind’s unless the plugin names its own.')
    for i, s in enumerate(specs):
        cx = x0 + (i % 6) * gx
        cy = y0 + (i // 6) * gy
        side = ' · in card' if s.get('side') == 'in' else ' · out card' if s.get('side') == 'out' else ''
        out += caption(T, f'{KLABEL[s["kind"]]}{side} · <span style="font-weight: 500">{s["plugin"]}</span>', cx, cy, 300)
        out += card(T, s, cx, cy + 28)
    # the palette, in a row
    sw = ''
    plugins = {'attention': 'attention', 'chat': 'telegram-bot, telegram-user, irc', 'ai': 'anthropic',
               'parser': 'turn-parser, one per game bot', 'state': 'a game’s state, collection, script',
               'actor': 'reactor, player, owner-notice, script', 'view': 'view, and each module’s own'}
    for k in KORDER:
        P = T['kind'][k]
        sw += (f'<div style="display: flex; align-items: center; gap: 10px; padding: 8px 12px 8px 8px; border-radius: 12px; background: {P["body"]}; border: 1.5px solid {P["rim"]}; flex: 1 1 0; min-width: 0">'
               f'{mini_emblem(T, k, 40)}<div style="display: flex; flex-direction: column; min-width: 0"><strong style="font-size: 13.5px; font-weight: 800; color: {P["ink"]}">{KLABEL[k]}</strong>'
               f'<span style="font-size: 11.5px; color: {P["im"]}">{plugins[k]}</span></div></div>')
    out += caption(T, 'The kinds in use', x0, 830, 400)
    out += f'<div style="position: absolute; left: {x0}px; top: 858px; width: {6 * gx - 48}px; display: flex; gap: 10px">{sw}</div>'
    notes = [
        ('Attention: the eye, in the primary blue', 'A bot watching the state, not a person. It is the node you act on most (wake it when it is distracted), so it takes the same blue as Apply and its Wake now is the map’s main call to action.'),
        ('Chat connectors: teal', 'Moved off blue so that blue means “act here”. In and out cards as before.'),
        ('AI services: the sparkle, violet', 'Only anthropic today. Its view keeps the view’s look.'),
        ('Parser: a book, calm green', 'An interpreter: one per game bot, reading its messages into events.'),
        ('State: a disk, calm slate', 'The graph’s data: a game’s state, a collection (its own table icon), a script that only keeps a value (its own code icon).'),
        ('Actor: play, magenta', 'Nodes that send: reactor, player, a script with sends. Owner notice is drawn here with a bell: its manifest says stats, but it sends.'),
        ('View: a web page, muted stone', 'Not part of the bot: many optional inputs, a cross-cutting concern. Muted so it recedes; a shape of its own is still open.'),
        ('A plugin may name its icon', 'Colour comes from the kind, the icon from the kind unless the plugin names one (collection, script, owner notice).'),
        ('Agent and simulator', 'Declared in the manifest’s kinds, but no plugin uses them yet. The legend lists only kinds in use; a kind with no style falls back to grey.'),
    ]
    out += notes_panel(T, 'The proposal', [(i + 1, h, b) for i, (h, b) in enumerate(notes)], 1960, 160, 400)
    if T['name'] == 'light':
        r = lambda c, rr: (x0 + c * gx, y0 + rr * gy + 28)
        out += (marker(T, 1, r(3, 0)[0] - 28, r(3, 0)[1] + 4) + marker(T, 2, r(0, 0)[0] - 28, r(0, 0)[1] + 4)
                + marker(T, 3, r(2, 0)[0] - 28, r(2, 0)[1] + 4) + marker(T, 4, r(4, 0)[0] - 28, r(4, 0)[1] + 4)
                + marker(T, 5, r(5, 0)[0] - 28, r(5, 0)[1] + 4) + marker(T, 6, r(2, 1)[0] - 28, r(2, 1)[1] + 4)
                + marker(T, 7, r(5, 1)[0] - 28, r(5, 1)[1] + 4) + marker(T, 8, r(0, 1)[0] + 250, r(0, 1)[1] + 40)
                + marker(T, 9, x0 - 28, 862))
    return page(f'Cards by kind, {T["name"]}', Wd, Hd, out, T)

# ---------------- states ----------------

def states_board(T):
    sp = states_specs(T)
    Wd, Hd = 2060, 1180
    x0, y0, gx, gy = 56, 170, 312, 326
    out = board_title(T, f'States, checks and drafts ({T["name"]})',
                      'Solid means the live instance. Dashed means the draft: a change waiting for Apply, or the check’s verdict on it.')
    for i, (label, s) in enumerate(sp):
        cx = x0 + (i % 5) * gx
        cy = y0 + (i // 5) * gy
        out += caption(T, label, cx, cy)
        out += card(T, s, cx, cy + 36)
    notes = [
        ('Running carries no badge', 'Only exceptions are badged; the screen keeps moving.'),
        ('Solid is live, dashed is draft', 'A red band and border: the instance stopped or failed. A dashed ring with a tab: a change Apply will make. A dashed amber or red ring: the check warns of, or refuses, the draft.'),
        ('Needs login', 'An amber pill on the band; Log in in the card’s own colour, the card’s one action.'),
        ('Greyed means it does nothing', 'Disabled and inactive lose their colour, like a locked card: grey band, grey art, dashed border. Inactive names the node it waits on.'),
        ('Stopped turns the band red', 'Stop icon in place of the kind’s, red border, hatch in the screen so it does not rely on colour. The kind stays in the body and the art. Clear stop is a draft button.'),
        ('The draft tab says what Apply will do', 'Disables on Apply, Stop clears on Apply, New: starts on Apply. Undo drops it from the draft.'),
        ('The check names the port', 'Ringed in the problem’s colour and named in the screen. A refusal adds Blocks Apply, as the toolbar’s Apply goes grey.'),
        ('Selection', 'A solid accent ring, offset, thicker than any state ring.'),
    ]
    out += notes_panel(T, 'Notes', [(i + 1, h, b) for i, (h, b) in enumerate(notes)], 1640, 170, 370)
    if T['name'] == 'light':
        r = lambda c, rr: (x0 + c * gx, y0 + rr * gy + 36)
        out += (marker(T, 1, r(0, 0)[0] - 28, r(0, 0)[1]) + marker(T, 3, r(1, 0)[0] + 150, r(1, 0)[1] + 186)
                + marker(T, 4, r(2, 0)[0] - 28, r(2, 0)[1]) + marker(T, 6, r(3, 0)[0] + 170, r(3, 0)[1] - 28)
                + marker(T, 5, r(0, 1)[0] - 28, r(0, 1)[1] + 4) + marker(T, 2, r(1, 1)[0] + 250, r(1, 1)[1] - 16)
                + marker(T, 7, r(1, 2)[0] - 28, r(1, 2)[1] + 80) + marker(T, 8, r(2, 2)[0] + 250, r(2, 2)[1] - 16))
    return page(f'States, {T["name"]}', Wd, Hd, out, T)

# ---------------- anatomy ----------------

def bracket(T, x, y, h, label):
    return (f'<div style="position: absolute; left: {x}px; top: {y}px; height: {h}px; width: 10px; border: 2px solid {T["muted"]}; border-left: 0; border-radius: 0 4px 4px 0; box-sizing: border-box"></div>'
            f'<div style="position: absolute; left: {x + 18}px; top: {y + h / 2 - 9}px; font-size: 12.5px; color: {T["fg"]}; white-space: nowrap"><strong>{label[0]}</strong> <span style="color: {T["muted"]}">{label[1]}</span></div>')

def anatomy_board(T):
    Wd, Hd = 2060, 1120
    out = board_title(T, 'Card anatomy and zoom', 'How the fixed-height card is built, how it reads as you zoom out, and its button grammar.')
    per = dict(KS['person'])
    out += caption(T, 'Anatomy at 150 %', 56, 150, 400)
    out += f'<div style="position: absolute; left: 56px; top: 180px; transform: scale(1.5); transform-origin: 0 0">{card(T, per)}</div>'
    bx = 56 + 396 + 22
    out += (bracket(T, bx, 180, 48, ('Band', '32')) + bracket(T, bx, 228, 108, ('Stage', '72: screen + art')) +
            bracket(T, bx, 336, 99, ('Ports', '22 × n')) + bracket(T, bx, 435, 66, ('Actions', '44')))
    out += (f'<p style="position: absolute; left: 56px; top: 530px; width: 560px; margin: 0; font-size: 13px; color: {T["muted"]}; line-height: 1.5">'
            f'Height = 148 + 22 × max(inputs, outputs), whatever the state, so the map never moves. '
            f'Every part takes the kind’s hue: the band at full strength with white text, the body as a tint, the art two-tone, the screen almost white (almost black in dark).</p>')
    # zoom tiers
    out += caption(T, 'Zoom: what the card draws at each level', 700, 150, 600)
    mein, meout, _, _, _ = map_specs(T)
    no = notice()
    pw = dict(per, warning='attention bound to no player', portwarn=('attention', 'warn'), readout=dict(cap='Next sitting in', val='4:54', size=28, bar=.62))
    tiers_y = 180
    out += f'<div style="position: absolute; left: 700px; top: {tiers_y}px; font-size: 12.5px; font-weight: 700; color: {T["fg"]}">100 % and up: the full card</div>'
    out += f'<div style="position: absolute; left: 700px; top: {tiers_y + 26}px; transform: scale(.6); transform-origin: 0 0; width: 900px; height: 380px">' \
           f'{card(T, pw, 0, 14)}{card(T, mein, 300, 14)}{card(T, dict(no, state="stopped", pill=("Stopped", "bad", "stopped"), readout=dict(cap="Safety stop", val="5 sends / 10 s", size=17, sub="17:52 · by the core"), actions=[("Clear stop", "draft", {"ic": "undo", "tag": "on Apply"})]), 600, 14)}</div>'
    y2 = tiers_y + 210
    out += f'<div style="position: absolute; left: 700px; top: {y2}px; font-size: 12.5px; font-weight: 700; color: {T["fg"]}">60 % to 35 %: the icon is the card, with its name</div>'
    out += (compact_card(T, pw, 704, y2 + 34, .5, True, '4:54', 'warn') + compact_card(T, mein, 880, y2 + 34, .5, True, None, 'login')
            + compact_card(T, no, 1056, y2 + 34, .5, True, '7', 'bad'))
    y3 = y2 + 170
    out += f'<div style="position: absolute; left: 700px; top: {y3}px; font-size: 12.5px; font-weight: 700; color: {T["fg"]}">under 35 %: the icon alone, state on the corner</div>'
    out += (compact_card(T, pw, 704, y3 + 34, .25, False, None, 'warn') + compact_card(T, mein, 800, y3 + 34, .25, False, None, 'login')
            + compact_card(T, no, 896, y3 + 34, .25, False, None, 'bad'))
    out += (f'<p style="position: absolute; left: 1060px; top: {y3 + 30}px; width: 520px; margin: 0; font-size: 13px; color: {T["muted"]}; line-height: 1.5">'
            f'Text under about 9 px on screen is noise, so the card swaps what it draws instead of shrinking it. The compact card is filled with its band colour and its icon; '
            f'the title sits on a dark footer; a live number rides along as a chip; exceptions become a corner badge that stays legible at any zoom. Port shapes stay on the edges, so wiring still reads.</p>')
    # buttons
    yb = 760
    out += caption(T, 'Buttons take the card’s colour; their style says when it happens', 56, yb, 700)
    K = T['kind']
    row = [
        (btn(T, 'Wake now', 'live', ic='wake', P=K['attention']), 'Live', 'a person, now'),
        (btn(T, 'Open', 'live', ic='open', P=K['view']), 'Live, opens', 'a view’s page'),
        (btn(T, 'Log in', 'live', ic='login', P=K['chat']), 'Live, a flow', 'a connector’s login'),
        (btn(T, 'Send digest', 'live', ic='run', P=K['actor']), 'Live', 'an owner notice'),
        (btn(T, 'Browse', 'live2', ic='list', P=K['state']), 'Live, secondary', 'when a card has two'),
        (btn(T, 'Clear stop', 'draft', ic='undo', tag='on Apply', P=K['actor']), 'Draft', 'waits for Apply'),
        (f'<span style="display: inline-flex; gap: 10px; align-items: center">{switch(T, True, False, K["attention"])}{switch(T, False)}{switch(T, False, True, K["attention"])}</span>', 'Enabled', 'on, off, off on Apply'),
        (btn(T, 'Kill', 'danger', ic='kill'), 'Destructive', 'live, asks first'),
    ]
    for i, (b, h, sub) in enumerate(row):
        x = 56 + i * 190
        out += (f'<div style="position: absolute; left: {x}px; top: {yb + 30}px; width: 176px; display: flex; flex-direction: column; gap: 8px; align-items: flex-start">'
                f'<div style="height: 34px; display: flex; align-items: center">{b}</div><strong style="font-size: 13px">{h}</strong>'
                f'<span style="font-size: 12px; color: {T["muted"]}">{sub}</span></div>')
    dr = notice(readout=dict(cap='Notices sent', val='7'), actions=[('Undo', 'ghost', {'ic': 'undo'})], draft=True, tab=('Disables on Apply', 'draft'), switch=(False, True))
    out += f'<div style="position: absolute; left: 56px; top: {yb + 170}px; transform: scale(.7); transform-origin: 0 0">{card(T, dr)}</div>'
    out += (f'<p style="position: absolute; left: 290px; top: {yb + 190}px; width: 560px; margin: 0; font-size: 13px; color: {T["muted"]}; line-height: 1.5">'
            f'A draft action leaves its mark on the card: a dashed ring and a tab naming what Apply will do, counted on the toolbar’s Apply. '
            f'A live call leaves no mark beyond its result: a countdown reset, a new number on the screen.</p>')
    notes = [
        ('Band, 32', 'Kind icon, name, plugin, the in or out card, the model coin, and a pill for exceptions only. Red with a stop icon when the instance stops or fails.'),
        ('Stage, 72', 'Left, the screen: one readout, or the reason, or the check’s problem. Right, the art: the kind’s icon at 92 px.'),
        ('Ports, 22 × n', 'Unchanged rows, so edges, layout and tests keep their numbers. Discs: outputs in the node’s colour, inputs in the colour of the kind they need; names on hover, so the rows are free for the card’s colour.'),
        ('Actions, 44', 'Up to two buttons and the switch, in the card’s colour, the same height on every card.'),
        ('Zoom tiers', 'Full card; then the icon filling the card with its name; then the icon alone. State stays on the corner badge and the ring at every tier.'),
        ('Button grammar', 'Solid with a pressed edge: now. Dashed with “on Apply”: draft. Ghost: undo or go to. Red: destructive. The colour says whose; the style says when.'),
    ]
    out += notes_panel(T, 'Notes', [(i + 1, h, b) for i, (h, b) in enumerate(notes)], 1640, 150, 370)
    out += (marker(T, 1, 28, 186) + marker(T, 2, 28, 270) + marker(T, 3, 28, 370) + marker(T, 4, 28, 452)
            + marker(T, 5, 672, y2 - 4) + marker(T, 6, 28, yb + 64))
    return page('Card anatomy', Wd, Hd, out, T)

# ---------------- lanes ----------------

def system_card(T, x, y, name, n, segs, line, actn):
    L = T['lane']['green']
    return (f'<div role="group" aria-label="system {name}" style="position: absolute; left: {x}px; top: {y}px; width: 252px; height: 148px; box-sizing: border-box; border-radius: 14px; '
            f'background: {L["scr"]}; border: 2px solid {L["rim"]}; box-shadow: 0 3px 0 {L["edge"]}, 5px 6px 0 -2px {L["scr"]}, 5px 6px 0 0 {L["rim"]}; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px">'
            f'<div style="display: flex; align-items: center; gap: 8px">{icon("layers", 17, L["ink"], 2.2, duo=.2)}<strong style="font-size: 14px; font-weight: 800; color: {L["ink"]}">{name}</strong><span style="font-size: 12px; color: {L["im"]}">{n} nodes</span>'
            f'<span style="margin-left: auto">{btn(T, "Open " + name, "ghost", ic="expand", icon_only=True, h=28, P=L)}</span></div>'
            f'{health(T, segs, 224, L)}{line}{actn}</div>')

def lanes_board(T):
    Wd, Hd = 2060, 1120
    out = board_title(T, f'Lanes as collapsed nodes ({T["name"]})',
                      'A lane collapses into one node that shows what its nodes need and offer. A lane of many systems drills down: lane, system, node.')
    out += caption(T, 'Collapsed: the Ops lane', 56, 150, 400)
    out += ops_lane(T, 56, 180)
    out += caption(T, 'Zoomed out', 56, 690, 300)
    out += lane_compact(T, 56, 720, 'pink', 'Ops', '5 nodes', [(3, 'run'), (1, 'warn'), (1, 'off')], 210, 150, badge(T, 'warn', 30))
    out += lane_compact(T, 290, 720, 'green', 'Home', '38 nodes', [(31, 'run'), (2, 'warn'), (1, 'bad'), (4, 'off')], 210, 150, badge(T, 'bad', 30))
    L = T['lane']['green']
    out += caption(T, 'At scale: 38 nodes, 6 systems, still one card', 520, 150, 440)
    Sx = [
        ('Needs you', [
            lane_row(T, 'chat', 'tg2 · in', 'needs login', act(T, 'chat', 'Log in', 'live', 'login'), 'login', L),
            lane_row(T, 'actor', 'pricer', 'safety stop · 17:52', act(T, 'actor', 'Clear stop', 'draft', 'undo'), 'bad', L),
            lane_row(T, 'view', 'board', 'a view with no input', act(T, 'view', 'Inspect', 'live2', 'chev-r'), 'warn', L),
        ], '+1 more'),
        ('Up next', [
            lane_row(T, 'attention', 'person', 'sitting in 4:54', act(T, 'attention', 'Wake now', 'live', 'wake'), 'clock', L),
            lane_row(T, 'actor', 'digest', 'sends in 1 h 12 m', act(T, 'actor', 'Send now', 'live', 'run'), 'clock', L),
        ], None),
        ('Pinned', [
            lane_row(T, 'view', 'board', 'Open page', act(T, 'view', 'Open', 'live', 'open'), None, L),
            lane_row(T, 'state/code', 'calc', 'Run now', act(T, 'state', 'Run', 'live', 'run'), None, L),
        ], '+3 more'),
    ]
    sysl = [('Quest loop', 9, 'warn', '1 warning'), ('Dice', 6, None, ''), ('Digest', 5, None, ''),
            ('Pricing', 7, 'bad', '1 stopped'), ('Archive', 4, None, ''), ('Misc', 7, 'warn', '1 needs login')]
    out += lane_card(T, 520, 180, 'green', 'Home', '38 nodes · 6 systems', [(31, 'run'), (2, 'warn'), (1, 'bad'), (4, 'off')],
                     '31 running · 2 need you · 1 stopped · 4 off',
                     [('commands', 'commands', 3, 'chat'), ('chat', 'chat-in', 2, 'chat'), ('connector', 'interface', 1, 'ai')], [('chat', 'chat-out', 4, 'actor')],
                     Sx, w=450, systems=sysl, badge_html=badge(T, 'bad', 26))
    fx, fy, fw, fh = 1020, 180, 590, 800
    out += caption(T, 'Drilled in: Map › Home', fx, 150, 400)
    N = T['neutral']
    frame = (f'<div style="position: absolute; left: {fx}px; top: {fy}px; width: {fw}px; height: {fh}px; border-radius: 16px; overflow: hidden; border: 2px solid {L["band"]}; {dots(T)}">'
             f'<div style="position: absolute; inset: 0; background: {L["body"]}{"88" if T["name"] == "light" else "77"}"></div>'
             f'<div role="toolbar" aria-label="where you are" style="position: absolute; left: 12px; top: 12px; right: 12px; display: flex; align-items: center; gap: 8px; {panel_css(T)}; font-size: 13px">'
             f'{btn(T, "Back to map", "ghost", ic="back", h=30, P=N)}{sep(T)}<a href="#" style="color: {T["muted"]}; text-decoration: none; font-weight: 600">Map</a>{icon("chev-r", 13, T["muted"], 2.4)}<strong>Home</strong>'
             f'<span style="color: {T["muted"]}">38 nodes</span><span style="margin-left: auto">{apply_btn(T, 1)}</span></div>')
    stub = lambda y, label, pt, side, kd: (
        f'<div style="position: absolute; {"left: 0" if side == "in" else "right: 0"}; top: {y}px; display: flex; align-items: center; gap: 6px; height: 26px; padding: 0 9px; '
        f'background: {T["surface"]}; border: 2px dashed {L["rim"]}; border-{"left" if side == "in" else "right"}: 0; border-radius: {"0 9px 9px 0" if side == "in" else "9px 0 0 9px"}; font-size: 12px; font-weight: 650; color: {T["fg"]}">'
        + (f'{label}{port_shape(T, pt, False, 18, side="out", kind=kd)}' if side == 'in' else f'{port_shape(T, pt, False, 18, side="in", kind=kd)}{label}') + '</div>')
    frame += stub(96, 'from tg · in', 'commands', 'in', 'chat') + stub(128, 'from tg2 · in', 'chat-in', 'in', 'chat') + stub(96, 'to tg · out', 'chat-out', 'out', 'chat')
    sy = [
        ('Quest loop', 9, [(8, 'run'), (1, 'warn')], 'warn', 'person: attention bound to no player', act(T, 'attention', 'Inspect', 'live2', 'chev-r')),
        ('Dice', 6, [(6, 'run')], None, 'dice-state: 5 of 5 fresh', act(T, 'state', 'Browse', 'live2', 'list')),
        ('Digest', 5, [(4, 'run'), (1, 'off')], None, 'digest: sends in 1 h 12 m', act(T, 'actor', 'Send now', 'live', 'run')),
        ('Pricing', 7, [(6, 'run'), (1, 'bad')], 'bad', 'pricer: safety stop', act(T, 'actor', 'Clear stop', 'draft', 'undo', 'on Apply')),
        ('Archive', 4, [(2, 'run'), (2, 'off')], None, '2 off', None),
        ('Misc', 7, [(6, 'run'), (1, 'warn')], 'login', 'tg2 · in: needs login', act(T, 'chat', 'Log in', 'live', 'login')),
    ]
    for i, (n, c, segs, tone, line, a) in enumerate(sy):
        ic = {'warn': icon('warning', 13, T['warnInk'], 2.4), 'bad': icon('stopped', 13, T['bad'], 2.4), 'login': icon('login', 13, T['warnInk'], 2.4)}.get(tone, '')
        ln = f'<div style="display: flex; align-items: center; gap: 5px; font-size: 12px; color: {L["im"]}; white-space: nowrap; overflow: hidden">{ic}<span style="overflow: hidden; text-overflow: ellipsis">{line}</span></div>'
        frame += system_card(T, 34 + (i % 2) * 284, 186 + (i // 2) * 190, n, c, segs, ln, f'<div>{a}</div>' if a else '')
    frame += '</div>'
    out += frame
    notes = [
        ('A lane collapses into a deck', 'Its colour fills it: the band, the body, the art. The offset card behind it says “a stack of cards”.'),
        ('Its boundary ports', 'The edges that cross the lane, by port type, with how many. Chats still flow left to right through it.'),
        ('Health bar', 'One segment per state, sized by count. Running takes the lane’s colour; warnings, stops and off take theirs.'),
        ('Needs you, first', 'Exceptions with the same quick action the node’s own card has, in that node’s colour, so most fixes need no drill-in.'),
        ('Up next', 'Timed nodes, soonest first, with their countdown and action.'),
        ('Pinned', 'Plugin-declared actions the owner pins. Three rows a section at most, then “+N more”; the deck stops at about 640 px however big the lane.'),
        ('Systems', 'The connected parts of the lane, or its named sub-groups, as chips with a dot when one needs you.'),
        ('Drill in', 'Open goes one level down: systems as decks of their own, edges leaving the lane as labelled stubs at the edge. The breadcrumb joins the toolbar; Esc goes back up.'),
        ('Zoomed out', 'A tile in the lane’s colour: its icon, name, health and one corner badge for the worst it holds.'),
    ]
    out += notes_panel(T, 'Notes', [(i + 1, h, b) for i, (h, b) in enumerate(notes)], 1640, 150, 370)
    if T['name'] == 'light':
        out += (marker(T, 1, 28, 186) + marker(T, 2, 28, 300) + marker(T, 3, 28, 250) + marker(T, 4, 28, 380)
                + marker(T, 5, 492, 630) + marker(T, 6, 492, 740) + marker(T, 7, 492, 400) + marker(T, 8, 992, 186) + marker(T, 9, 28, 726))
    return page(f'Lanes, {T["name"]}', Wd, Hd, out, T)

# ---------------- chrome ----------------

def chrome_board(T):
    Wd, Hd = 2060, 1080
    out = board_title(T, f'The map’s chrome ({T["name"]})',
                      'Toolbar top left, legend and filter bottom left. Live controls and draft controls kept in separate groups.')
    vs = [('Clean draft', 'clean', None), ('Changes waiting, the check warns', 'pending', None),
          ('The check refuses: Apply blocked', 'refused', None), ('Instance off', 'off', None),
          ('Drilled into a system', 'pending', ['Map', 'Home', 'Quest loop'])]
    y = 160
    for label, v, cr in vs:
        out += caption(T, label, 56, y, 500)
        out += toolbar(T, 56, y + 24, v, cr)
        y += 118 if cr else 90
    out += caption(T, 'Legend and filter: connectors hidden, Needs you on', 1000, 160, 560)
    out += legend(T, 1000, 184, 590, off=('chat', 'ai'), active_state='needs')
    out += caption(T, 'Legend hidden', 1000, 490, 300)
    out += (f'<div style="position: absolute; left: 1000px; top: 514px; display: flex; gap: 8px; align-items: center">'
            f'{zoom(T, 0, 0).replace("position: absolute; left: 0px; top: 0px; ", "position: relative; ")}'
            f'<button type="button" style="display: inline-flex; align-items: center; gap: 8px; height: 42px; {panel_css(T, "0 12px")}; color: {T["fg"]}; font: 750 13px {FONT}">{icon("parser", 16, T["fg"], 2.4)}Legend'
            f'<span style="display: inline-flex; align-items: center; height: 22px; padding: 0 8px; border-radius: 11px; background: {T["ui"]["band"]}; color: #ffffff; font-size: 11.5px; font-weight: 800">3 filters</span></button></div>')
    out += caption(T, 'Kind legend (hover Kinds)', 56, 660, 500)
    info = {'chat': 'an account on a chat network: its chats in and out', 'ai': 'an AI service, a model to ask',
            'parser': 'reads a game bot’s messages into events', 'actor': 'acts, by sending', 'state': 'the graph’s data: a game’s state, a collection',
            'view': 'a web page of the nodes bound to it', 'attention': 'watches the state and starts sittings; wake it by hand'}
    rows = ''
    for k in KORDER:
        P = T['kind'][k]
        rows += (f'<div style="display: flex; align-items: center; gap: 12px; height: 52px; padding: 0 10px 0 6px; border-radius: 12px; background: {P["body"]}; border: 1.5px solid {P["rim"]}">'
                 f'{mini_emblem(T, k, 40)}'
                 f'<div style="display: flex; flex-direction: column; min-width: 0"><strong style="font-size: 13.5px; font-weight: 800; color: {P["ink"]}">{KLABEL[k]}</strong><span style="font-size: 12px; color: {P["im"]}">{info[k]}</span></div></div>')
    out += (f'<div role="dialog" aria-label="kinds" style="position: absolute; left: 56px; top: 684px; width: 1520px; {panel_css(T, "14px 16px")}; '
            f'display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 12px">{rows}</div>')
    out += caption(T, 'Filtered out: faded in place', 56, 910, 400)
    out += f'<div style="position: absolute; left: 56px; top: 938px; transform: scale(.5); transform-origin: 0 0">{card(T, KS["calc"])}</div>'
    out += f'<div style="position: absolute; left: 210px; top: 938px; transform: scale(.5); transform-origin: 0 0; opacity: .25">{card(T, KS["tg · out"])}</div>'
    out += (f'<p style="position: absolute; left: 380px; top: 944px; width: 560px; margin: 0; font-size: 13px; color: {T["muted"]}; line-height: 1.5">'
            f'A filter never moves or removes a node: what it hides fades to 25 % and stops taking clicks, its edges with it. Hidden nodes still count in the lanes’ health bars.</p>')
    notes = [
        ('Instance status is a menu', 'Green dot only when on, the one place green means something. Turn off stays a live control; Kill all is the bar’s one red button.'),
        ('The draft group', 'Apply carries the count of pending changes, the bar’s one blue button; Discard drops the draft. Nothing pending: Apply goes grey.'),
        ('The check sits beside Apply', 'Dashed, like everything about the draft. A refusal greys Apply and says why; a click lists the problems.'),
        ('Find a node', 'Press / to search by name, plugin or kind; Enter selects and pans.'),
        ('Drilled in', 'The breadcrumb row joins the toolbar.'),
        ('Kinds legend is the filter', 'Each chip is its kind’s colour with its icon and count. A hidden kind turns into a dashed, struck-through chip, so a filter left on is never invisible.'),
        ('State filter', 'Needs you, Stopped, Off, Pending: the shortest path to what to act on.'),
        ('Ports and wires', 'Discs: outputs in their node’s colour, inputs in the colour of the kind they need, grey for any, orange bolts for events. A wire takes its source’s colour, so both its ends share one.'),
        ('Hidden legend', 'One button that still says how many filters are on.'),
    ]
    out += notes_panel(T, 'Notes', [(i + 1, h, b) for i, (h, b) in enumerate(notes)], 1640, 150, 370)
    if T['name'] == 'light':
        out += (marker(T, 1, 28, 190) + marker(T, 2, 340, 270) + marker(T, 3, 660, 360) + marker(T, 4, 780, 190)
                + marker(T, 5, 28, 556) + marker(T, 6, 972, 214) + marker(T, 7, 972, 330) + marker(T, 8, 972, 410) + marker(T, 9, 972, 520))
    return page(f'Chrome, {T["name"]}', Wd, Hd, out, T)
