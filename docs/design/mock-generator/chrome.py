"""The map's chrome: top bar, toolbar, legend and filter, zoom, minimap; and the collapsed lane."""
from lib import *

def topbar(T, w):
    tabs = ''.join(
        f'<a href="#" style="display: inline-flex; align-items: center; height: 56px; box-sizing: border-box; padding: 0 12px; font-size: 14px; text-decoration: none; '
        + (f'color: {T["fg"]}; font-weight: 650; border-bottom: 2px solid {T["fg"]}"' if t == 'Graph' else f'color: {T["muted"]}; border-bottom: 2px solid transparent"')
        + (' aria-current="page"' if t == 'Graph' else '') + f'>{t}</a>'
        for t in ['Graph', 'Modules', 'History', 'Drift', 'Events'])
    return (f'<header style="position: absolute; left: 0; top: 0; width: {w}px; height: 56px; box-sizing: border-box; padding: 0 20px; display: flex; align-items: center; gap: 24px; '
            f'background: {T["surface"]}; border-bottom: 1px solid {T["line"]}; z-index: 4">'
            f'<strong style="font-size: 15px; font-weight: 700; letter-spacing: -0.01em">MegaBotTron1999</strong>'
            f'<nav aria-label="pages" style="display: flex; gap: 2px; flex: 1">{tabs}</nav>'
            f'{btn(T, "Log out", "ghost")}</header>')

def statusbar(T, w, h):
    return (f'<footer style="position: absolute; left: 0; top: {h - 28}px; width: {w}px; height: 28px; box-sizing: border-box; padding: 0 20px; display: flex; align-items: center; gap: 16px; '
            f'background: {T["surface"]}; border-top: 1px solid {T["line"]}; font-size: 12px; color: {T["muted"]}; z-index: 4">'
            f'<span>v0.1.83</span><span>up 51 m 38 s</span><span>109 MB</span></footer>')

def sep(T):
    return f'<span aria-hidden="true" style="width: 1px; height: 24px; background: {T["line"]}; flex: none"></span>'

def search(T, w=200):
    return (f'<label style="display: inline-flex; align-items: center; gap: 6px; height: 30px; box-sizing: border-box; width: {w}px; padding: 0 8px; border-radius: 8px; '
            f'border: 1px solid {T["line2"]}; background: {T["surface"]}; color: {T["muted"]}; font-size: 12.5px; flex: none">{icon("search", 14, T["muted"])}'
            f'<input aria-label="Find a node" placeholder="Find a node" style="border: 0; outline: 0; background: transparent; font: 12.5px {FONT}; color: {T["fg"]}; flex: 1; min-width: 0">'
            f'<kbd style="font: 500 11px {MONO}; color: {T["muted"]}; border: 1px solid {T["line2"]}; border-radius: 4px; padding: 0 4px">/</kbd></label>')

def panel_css(T, pad='6px'):
    return (f'padding: {pad}; box-sizing: border-box; border-radius: 14px; background: {T["surface"]}; border: 2px solid {T["line2"]}; '
            f'box-shadow: 0 3px 0 {T["line2"]}, 0 8px 18px rgba(0,0,0,.12)')

def instance_btn(T, on=True):
    G = T['go'] if on else T['grey']
    return (f'<button type="button" style="display: inline-flex; align-items: center; gap: 8px; height: 32px; padding: 0 10px; border-radius: 10px; border: 1.5px solid {G["band"]}; '
            f'background: {G["scr"]}; color: {G["ink"]}; font: 750 13px {FONT}; flex: none; box-shadow: inset 0 -2.5px 0 {G["body"]}">'
            f'<span aria-hidden="true" style="width: 10px; height: 10px; border-radius: 5px; background: {T["ok"] if on else T["muted"]}; box-shadow: 0 0 0 3px {G["body"]}"></span>'
            f'{"Instance on" if on else "Instance off"}{icon("chev-d", 15, G["ink"], 2.4)}</button>')

def apply_btn(T, n=0, blocked=False):
    if blocked or n == 0:
        G = T['grey']
        lab = 'Apply' if blocked else 'No changes'
        cnt = f'<span style="font-size: 12px">{n}</span>' if blocked else ''
        return (f'<button type="button" disabled style="display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 11px; border-radius: 10px; '
                f'border: 1.5px solid {G["rim"]}; background: {G["body"]}; color: {G["im"]}; font: 750 13px {FONT}; flex: none">{icon("apply" if blocked else "check", 16, G["im"], 2.4)}{lab}{cnt}</button>')
    P = T['ui']
    return (f'<button type="button" style="display: inline-flex; align-items: center; gap: 7px; height: 32px; padding: 0 6px 3px 11px; box-sizing: border-box; border-radius: 10px; '
            f'border: 1.5px solid {P["edge"]}; background: {P["band"]}; color: #ffffff; box-shadow: inset 0 -3px 0 {P["edge"]}, inset 0 1.5px 0 rgba(255,255,255,.28); font: 800 13px {FONT}; flex: none">'
            f'{icon("apply", 17, "#ffffff", 2.4, duo=.3)}Apply'
            f'<span style="display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0 5px; box-sizing: border-box; border-radius: 10px; background: #ffffff; color: {P["edge"]}; font-size: 12px; font-weight: 800">{n}</span></button>')

def toolbar(T, x, y, variant='pending', crumbs=None):
    on = variant != 'off'
    N = T['neutral']
    parts = [instance_btn(T, on)]
    if on:
        parts += [btn(T, 'Turn off', 'live2', ic='power', P=N), btn(T, 'Kill all', 'danger', ic='kill')]
    else:
        parts += [btn(T, 'Turn on', 'live', ic='power', P=T['go'])]
    parts.append(sep(T))
    if variant in ('clean', 'off'):
        parts.append(apply_btn(T, 0))
    elif variant == 'refused':
        parts += [apply_btn(T, 3, blocked=True), btn(T, 'Discard', 'ghost', ic='undo', P=N),
                  f'<button type="button" style="all: unset; cursor: pointer">{pill(T, "1 refusal blocks Apply", "bad", "refused", dashed=True)}</button>']
    else:
        parts += [apply_btn(T, 3), btn(T, 'Discard', 'ghost', ic='undo', P=N),
                  f'<button type="button" style="all: unset; cursor: pointer">{pill(T, "2 warnings", "warn", "warning", dashed=True)}</button>']
    parts.append(sep(T))
    parts.append(search(T))
    crumb = ''
    if crumbs:
        segs = []
        for i, c in enumerate(crumbs):
            last = i == len(crumbs) - 1
            segs.append(f'<strong style="color: {T["fg"]}">{c}</strong>' if last else f'<a href="#" style="color: {T["muted"]}; text-decoration: none; font-weight: 600">{c}</a>')
            if not last:
                segs.append(icon('chev-r', 13, T['muted'], 2.4))
        crumb = (f'<div style="display: flex; align-items: center; gap: 6px; padding: 6px 4px 2px; border-top: 1.5px solid {T["line"]}; margin-top: 6px; font-size: 13px">'
                 f'{btn(T, "Back to map", "ghost", ic="back", h=28, P=N)}{sep(T)}{"".join(segs)}</div>')
    return (f'<div role="toolbar" aria-label="instance and draft" style="position: absolute; left: {x}px; top: {y}px; {panel_css(T)}; z-index: 3">'
            f'<div style="display: flex; align-items: center; gap: 6px">{"".join(parts)}</div>{crumb}</div>')

def kind_chip(T, k, count, on=True):
    P = T['kind'][k]
    if not on:
        G = T['grey']
        return (f'<button type="button" aria-pressed="false" style="display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 9px 0 7px; border-radius: 9px; '
                f'border: 2px dashed {G["rim"]}; background: transparent; color: {T["muted"]}; font: 650 12px {FONT}; flex: none">{icon("eye-off", 15, T["muted"], 2.2)}'
                f'<span style="text-decoration: line-through">{KLABEL[k]}</span><span>{count}</span></button>')
    dim = ' opacity: .7;' if count == 0 else ''
    return (f'<button type="button" aria-pressed="true" style="display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 5px 2px 7px; box-sizing: border-box; border-radius: 9px; '
            f'border: 1.5px solid {P["edge"]}; background: {P["band"]}; color: #ffffff; font: 750 12px {FONT}; flex: none; box-shadow: inset 0 -2.5px 0 {P["edge"]}, inset 0 1px 0 rgba(255,255,255,.25);{dim}">'
            f'{icon(KICON[k], 16, "#ffffff", 2.2, duo=.3)}{KLABEL[k]}<span style="display: inline-flex; align-items: center; justify-content: center; min-width: 18px; height: 18px; padding: 0 4px; box-sizing: border-box; border-radius: 9px; background: rgba(0,0,0,.3); font-size: 11.5px">{count}</span></button>')

def state_chip(T, label, count, tone, active=False):
    c = {'warn': T['warnInk'], 'bad': T['bad'], 'neutral': T['muted'], 'draft': T['draft']}[tone]
    ic = {'warn': 'warning', 'bad': 'stopped', 'neutral': 'power', 'draft': 'clock'}[tone]
    bg = T['accentSoft'] if active else T['surface']
    br = f'2px solid {T["accent"]}' if active else f'1.5px solid {T["line2"]}'
    return (f'<button type="button" aria-pressed="{"true" if active else "false"}" style="display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 9px; border-radius: 9px; '
            f'border: {br}; background: {bg}; color: {T["fg"]}; font: 650 12px {FONT}; flex: none; box-shadow: inset 0 -2px 0 {T["line"]}">{icon(ic, 15, c, 2.4)}{label}<span style="color: {T["muted"]}">{count}</span></button>')

KCOUNT = {'attention': 1, 'chat': 4, 'ai': 1, 'parser': 0, 'state': 2, 'actor': 1, 'view': 3}

def legend(T, x, y, w=520, off=(), active_state=None, counts=None):
    counts = counts or KCOUNT
    chips = ''.join(kind_chip(T, k, counts[k], k not in off) for k in KORDER)
    sts = ''.join([state_chip(T, 'Needs you', 2, 'warn', active_state == 'needs'), state_chip(T, 'Stopped', 0, 'bad'),
                   state_chip(T, 'Off', 1, 'neutral'), state_chip(T, 'Pending', 3, 'draft', active_state == 'pending')])
    it = lambda inner, lab: f'<span style="display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 650; color: {T["fg"]}">{inner}{lab}</span>'
    ports = (it(port_shape(T, 'interface', side='out', kind='chat') + port_shape(T, 'interface', side='out', kind='state'), 'output: its node’s colour, on the right')
             + it(port_shape(T, 'interface', side='in', kind='ai') + port_shape(T, 'attention', side='in', kind='attention'), 'input: the kind it needs, on the left')
             + it(port_shape(T, 'chat-out', side='in', kind=None), 'takes any')
             + it(port_shape(T, 'events', side='out'), 'events')
             + it(port_shape(T, 'interface', True, side='in', kind='ai'), 'optional')
             + it(f'<svg aria-hidden="true" width="30" height="12" viewBox="0 0 30 12"><path d="M0 6h30" stroke="{T["edge"]}" stroke-width="2.5" stroke-dasharray="4 4"></path>'
                  f'<rect x="10" y="1" width="10" height="10" transform="rotate(45 15 6)" fill="{T["surface"]}" stroke="{T["edge"]}" stroke-width="2"></rect></svg>', 'dry run'))
    nf = len(off) + (1 if active_state else 0)
    clear = (f'<a href="#" style="margin-left: auto; font-size: 12px; font-weight: 700">Clear {nf} filters</a>'
             if nf else f'<span style="margin-left: auto; font-size: 12px; color: {T["muted"]}">Click a chip to filter</span>')
    h4 = f'font-size: 12px; font-weight: 800; color: {T["muted"]}; margin: 0; text-transform: uppercase; letter-spacing: .06em'
    return (f'<section aria-label="legend and filter" style="position: absolute; left: {x}px; top: {y}px; width: {w}px; {panel_css(T, "10px 12px 12px")}; display: flex; flex-direction: column; gap: 8px; z-index: 3">'
            f'<div style="display: flex; align-items: center; gap: 8px"><h4 style="{h4}">Kinds</h4>{clear}'
            f'{btn(T, "Hide legend", "ghost", ic="x", icon_only=True, h=26, P=T["neutral"])}</div>'
            f'<div style="display: flex; flex-wrap: wrap; gap: 6px">{chips}</div>'
            f'<h4 style="{h4}">State</h4><div style="display: flex; flex-wrap: wrap; gap: 6px">{sts}</div>'
            f'<h4 style="{h4}">Ports and wires</h4><div style="display: flex; flex-wrap: wrap; gap: 6px 14px">{ports}</div></section>')

def zoom(T, x, y, pct='100%'):
    b = lambda n, ic: (f'<button type="button" aria-label="{n}" style="width: 34px; height: 34px; display: flex; align-items: center; justify-content: center; border: 0; background: transparent">{icon(ic, 18, T["fg"], 2.4)}</button>')
    return (f'<div role="group" aria-label="zoom" style="position: absolute; left: {x}px; top: {y}px; display: flex; align-items: center; {panel_css(T, "2px")}; z-index: 3">{b("Zoom in", "plus")}{b("Zoom out", "minus")}{b("Fit the map", "fit")}'
            f'<span style="font-size: 12.5px; font-weight: 750; color: {T["fg"]}; padding: 0 10px 0 4px">{pct}</span></div>')

def minimap(T, x, y, w=200, h=120):
    lp, lc = T['lane']['pink']['band'], T['lane']['cyan']['band']
    g = T['line2']
    blocks = (f'<div style="position: absolute; left: 20px; top: 14px; width: 26px; height: 24px; background: {T["kind"]["chat"]["band"]}; border-radius: 3px"></div>'
              f'<div style="position: absolute; left: 20px; top: 44px; width: 26px; height: 22px; background: {T["kind"]["chat"]["band"]}; border-radius: 3px"></div>'
              f'<div style="position: absolute; left: 20px; top: 72px; width: 26px; height: 20px; background: {T["kind"]["ai"]["band"]}; border-radius: 3px"></div>'
              f'<div style="position: absolute; left: 66px; top: 14px; width: 50px; height: 44px; background: {lp}; border-radius: 4px"></div>'
              f'<div style="position: absolute; left: 62px; top: 66px; width: 116px; height: 38px; background: {lc}; opacity: .7; border-radius: 4px"></div>'
              f'<div style="position: absolute; left: 140px; top: 14px; width: 26px; height: 20px; background: {T["kind"]["chat"]["band"]}; border-radius: 3px"></div>'
              f'<div style="position: absolute; left: 140px; top: 40px; width: 26px; height: 20px; background: {T["kind"]["chat"]["band"]}; border-radius: 3px"></div>'
              f'<div style="position: absolute; left: 10px; top: 8px; width: 176px; height: 100px; border: 2px solid {T["accent"]}; border-radius: 4px"></div>')
    return (f'<div aria-label="minimap" role="img" style="position: absolute; left: {x}px; top: {y}px; width: {w}px; height: {h}px; overflow: hidden; {panel_css(T, "0")}; z-index: 3">{blocks}</div>')

def side_tabs(T, x, y):
    t = lambda s, yy: (f'<button type="button" style="position: absolute; left: {x}px; top: {y + yy}px; width: 34px; height: 80px; border: 2px solid {T["line2"]}; border-right: 0; '
                       f'border-radius: 10px 0 0 10px; background: {T["surface"]}; color: {T["fg"]}; font: 750 12.5px {FONT}; writing-mode: vertical-rl; transform: rotate(180deg); z-index: 3">{s}</button>')
    return t('Costs', 0) + t('Text', 90)

def fab(T, x, y):
    P = T['ui']
    return (f'<button type="button" aria-label="Add a node" style="position: absolute; left: {x}px; top: {y}px; width: 56px; height: 56px; border-radius: 16px; border: 2px solid {P["edge"]}; '
            f'background: {P["band"]}; box-shadow: inset 0 -4px 0 {P["edge"]}, inset 0 2px 0 rgba(255,255,255,.3), 0 6px 14px rgba(0,0,0,.2); display: flex; align-items: center; justify-content: center; z-index: 3">{icon("plus", 26, "#ffffff", 3)}</button>')

# ---------- lanes ----------

def health(T, segs, w, P=None):
    P = P or T['neutral']
    tot = sum(n for n, _ in segs)
    cols = {'run': P['band'], 'warn': T['warn'], 'bad': T['red']['band'], 'off': 'transparent', 'draft': T['draft']}
    out = ''
    for n, tone in segs:
        if n == 0:
            continue
        bw = max(10, round((w - 3 * (len(segs) - 1)) * n / tot))
        extra = f'border: 1.5px dashed {T["muted"]}; box-sizing: border-box; ' if tone == 'off' else 'box-shadow: inset 0 -2px 0 rgba(0,0,0,.2); '
        out += f'<span style="width: {bw}px; height: 10px; border-radius: 4px; background: {cols[tone]}; {extra}flex: none"></span>'
    return f'<div aria-hidden="true" style="display: flex; gap: 3px; width: {w}px; overflow: hidden">{out}</div>'

def mini_emblem(T, k, s=28):
    ic = kicon(k)
    k = k.split('/')[0]
    P = T['kind'][k]
    return (f'<span aria-hidden="true" style="width: {s}px; height: {s}px; border-radius: 8px; background: {P["band"]}; display: flex; align-items: center; justify-content: center; flex: none; '
            f'border: 1.5px solid {P["edge"]}; box-sizing: border-box; box-shadow: inset 0 -2px 0 {P["edge"]}">{icon(ic, round(s * 0.6), "#ffffff", 2.2, duo=.3)}</span>')

def lane_row(T, k, node, text, act, tone=None, L=None):
    L = L or T['neutral']
    ic = ''
    if tone == 'warn':
        ic = icon('warning', 13, T['warnInk'], 2.4)
    elif tone == 'bad':
        ic = icon('stopped', 13, T['bad'], 2.4)
    elif tone == 'login':
        ic = icon('login', 13, T['warnInk'], 2.4)
    elif tone == 'clock':
        ic = icon('clock', 13, L['im'], 2.4)
    return (f'<div style="display: flex; align-items: center; gap: 9px; height: 40px">{mini_emblem(T, k)}'
            f'<div style="display: flex; flex-direction: column; min-width: 0; flex: 1"><span style="font-size: 13px; font-weight: 750; color: {L["ink"]}; white-space: nowrap">{node}</span>'
            f'<span style="display: flex; align-items: center; gap: 4px; font-size: 11.5px; color: {L["im"]}; white-space: nowrap; overflow: hidden">{ic}<span style="overflow: hidden; text-overflow: ellipsis">{text}</span></span></div>'
            f'{act}</div>')

def act(T, k, label, style='live', ic='run', tag=None):
    return btn(T, label, style, ic=ic, tag=tag, h=30, P=T['kind'][k.split('/')[0]])

def lane_card(T, x, y, lane, name, sub, segs, segtext, ins, outs, sections, w=400, h=None, systems=None, badge_html=None):
    L = T['lane'][lane]
    hdr = (f'<div style="position: relative; height: 58px; box-sizing: border-box; padding: 0 10px 0 14px; display: flex; align-items: center; gap: 10px; background: {L["band"]}; border-radius: 15px 15px 0 0; '
           f'box-shadow: inset 0 -3px 0 rgba(0,0,0,.18), inset 0 1.5px 0 rgba(255,255,255,.22); overflow: hidden">'
           f'<div aria-hidden="true" style="position: absolute; right: 52px; top: -14px; opacity: .9">{icon("layers", 84, "#ffffff", 1.6, duo=.18)}</div>'
           f'<div style="display: flex; flex-direction: column; flex: 1; min-width: 0; position: relative"><strong style="font-size: 18px; font-weight: 850; color: #ffffff; letter-spacing: -0.01em">{name}</strong>'
           f'<span style="font-size: 12px; font-weight: 600; color: #ffffff">{sub}</span></div>'
           f'<span style="position: relative; display: inline-flex; gap: 6px; align-items: center">{badge_html or ""}{btn(T, "Open lane " + name, "live2", ic="expand", icon_only=True, P=L)}</span></div>')
    hl = (f'<div style="padding: 10px 14px 0; display: flex; flex-direction: column; gap: 6px">{health(T, segs, w - 32, L)}'
          f'<span style="font-size: 11.5px; font-weight: 600; color: {L["im"]}">{segtext}</span></div>')
    n = max(len(ins), len(outs))
    prow = ''
    for i, (pn, pt, c, kd) in enumerate(ins):
        prow += (f'<div title="{pn}" style="position: absolute; left: -9px; top: {i * ROW}px; height: {ROW}px; display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 650; color: {L["im"]}">'
                 f'{port_shape(T, pt, False, 18, ring_bg=L["body"], side="in", kind=kd, label=pn + " input")}<span>×{c}</span></div>')
    for i, (pn, pt, c, kd) in enumerate(outs):
        prow += (f'<div title="{pn}" style="position: absolute; right: -9px; top: {i * ROW}px; height: {ROW}px; display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 650; color: {L["im"]}">'
                 f'<span>×{c}</span>{port_shape(T, pt, False, 18, ring_bg=L["body"], side="out", kind=kd, label=pn + " output")}</div>')
    ports = f'<div style="position: relative; height: {n * ROW}px; margin-top: 8px">{prow}</div>'
    sy = ''
    if systems:
        chips = ''.join(
            f'<button type="button" style="display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 9px 2px; box-sizing: border-box; border-radius: 8px; border: 1.5px solid {L["band"]}; '
            f'background: {L["scr"]}; color: {L["ink"]}; font: 700 12px {FONT}; box-shadow: inset 0 -2px 0 {L["body"]}">{icon("layers", 13, L["ink"], 2.2)}{s}<span style="color: {L["im"]}">{c}</span>'
            + (f'<span role="img" aria-label="{lab}" style="width: 9px; height: 9px; border-radius: 5px; background: {T["warn"] if t == "warn" else T["red"]["band"]}; box-shadow: 0 0 0 2px {L["scr"]}"></span>' if t else '')
            + '</button>' for s, c, t, lab in systems)
        sy = (f'<div style="padding: 4px 14px 0"><div style="font-size: 11.5px; font-weight: 800; color: {L["im"]}; height: 28px; display: flex; align-items: center; text-transform: uppercase; letter-spacing: .06em">Systems</div>'
              f'<div style="display: flex; flex-wrap: wrap; gap: 6px">{chips}</div></div>')
    secs = ''
    for title, rows, more in sections:
        m = f'<a href="#" style="margin-left: auto; font-size: 12px; font-weight: 750; text-transform: none; letter-spacing: 0; color: {L["ink"]}">{more}</a>' if more else ''
        secs += (f'<div style="padding: 0 14px"><div style="display: flex; align-items: center; height: 30px; font-size: 11.5px; font-weight: 800; color: {L["im"]}; text-transform: uppercase; letter-spacing: .06em">{title}{m}</div>'
                 f'<div style="display: flex; flex-direction: column; gap: 2px; padding: 4px 8px; border-radius: 10px; background: {L["scr"]}; border: 1.5px solid {L["rim"]}">{"".join(rows)}</div></div>')
    hh = f'height: {h}px; ' if h else ''
    return (f'<div role="group" aria-label="lane {name}, collapsed" style="position: absolute; left: {x}px; top: {y}px; width: {w}px; {hh}box-sizing: border-box; border-radius: 17px; '
            f'background: {L["body"]}; border: 2px solid {L["rim"]}; box-shadow: 0 4px 0 {L["edge"]}, 7px 9px 0 -2px {L["body"]}, 7px 9px 0 0 {L["rim"]}, 0 10px 22px rgba(0,0,0,.18); font-family: {FONT}; padding-bottom: 12px">'
            f'{hdr}{hl}{ports}{sy}{secs}</div>')

def lane_box(T, x, y, w, h, lane, name, sub):
    L = T['lane'][lane]
    return (f'<div role="group" aria-label="lane {name}" style="position: absolute; left: {x}px; top: {y}px; width: {w}px; height: {h}px; box-sizing: border-box; border-radius: 20px; '
            f'background: {L["body"]}{"99" if T["name"] == "light" else "88"}; border: 2.5px solid {L["band"]}">'
            f'<div style="position: absolute; left: 12px; top: 10px; display: flex; align-items: center; gap: 8px">'
            f'<button type="button" style="display: inline-flex; align-items: center; gap: 7px; height: 30px; padding: 0 12px 2px 9px; box-sizing: border-box; border-radius: 9px; border: 1.5px solid {L["edge"]}; '
            f'background: {L["band"]}; color: #ffffff; font: 800 14px {FONT}; box-shadow: inset 0 -3px 0 {L["edge"]}">{icon("layers", 16, "#ffffff", 2.2, duo=.3)}{name}</button>'
            f'<span style="font-size: 12.5px; font-weight: 650; color: {L["ink"]}">{sub}</span></div>'
            f'<div style="position: absolute; right: 10px; top: 8px">{btn(T, "Collapse lane", "live2", ic="minus", icon_only=True, h=30, P=L)}</div></div>')

def lane_compact(T, x, y, lane, name, sub, segs, w=210, h=150, badge_html=None):
    L = T['lane'][lane]
    return (f'<div role="group" aria-label="lane {name}, zoomed out" style="position: absolute; left: {x}px; top: {y}px; width: {w}px; height: {h}px; box-sizing: border-box; border-radius: 16px; '
            f'background: radial-gradient(120% 90% at 30% 20%, {L["band"]} 0%, {L["band"]} 55%, {L["edge"]} 140%); border: 2px solid {L["edge"]}; '
            f'box-shadow: 0 4px 0 {L["edge"]}, 6px 8px 0 -2px {L["band"]}, 6px 8px 0 0 {L["edge"]}, inset 0 1.5px 0 rgba(255,255,255,.25); font-family: {FONT}; overflow: visible">'
            f'<div aria-hidden="true" style="position: absolute; left: 0; right: 0; top: 10px; display: flex; justify-content: center">{icon("layers", round(h * .5), "#ffffff", 1.8, duo=.25)}</div>'
            f'<div style="position: absolute; left: 10px; right: 10px; bottom: 10px; display: flex; flex-direction: column; gap: 6px">'
            f'<div style="display: flex; align-items: baseline; gap: 6px; color: #ffffff"><strong style="font-size: 16px; font-weight: 850">{name}</strong><span style="font-size: 12px; font-weight: 650">{sub}</span></div>'
            f'{health(T, segs, w - 24, dict(L, band="#ffffff"))}</div>'
            + (f'<span style="position: absolute; right: -10px; top: -10px">{badge_html}</span>' if badge_html else '')
            + '</div>')
