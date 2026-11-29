"""The sample nodes the mocks draw: one per kind, and one per state."""
from lib import icon

MORE = ('More', 'ghost', {'ic': 'more', 'icon_only': True})

def kinds_specs():
    """The plugins that ship today, one card each (packages/connectors, packages/turns)."""
    return [
        dict(title='tg · in', plugin='telegram-bot', kind='chat', side='in',
             readout=dict(cap='Logged in as', val='@MegaBot', size=18, sub='12 chats · 3 msgs / min'),
             outputs=[('commands', 'commands'), ('chat', 'chat-in'), ('interface', 'interface')],
             actions=[('Chats', 'live2', {'ic': 'list'}), MORE], switch=(True, False)),
        dict(title='tg · out', plugin='telegram-bot', kind='chat', side='out',
             readout=dict(cap='Sent today', val='148', sub='last 17:54 · to 4 chats'),
             inputs=[('chat', 'chat-out')],
             actions=[MORE], switch=(True, False)),
        dict(title='llm', plugin='anthropic', kind='ai', model=True,
             readout=dict(cap='Last 24 h', val='$0.42', sub='37 calls · 0 errors'),
             outputs=[('interface', 'interface')],
             actions=[('Costs', 'live2', {'ic': 'model'}), MORE], switch=(True, False)),
        dict(title='person', plugin='attention', kind='attention',
             readout=dict(cap='Next sitting in', val='4:54', size=28, bar=0.62, sub='2 players · pace 1.4×'),
             inputs=[('follows', 'chat-in', True)],
             outputs=[('attention', 'attention'), ('events', 'events'), ('interface', 'interface')],
             actions=[('Wake now', 'live', {'ic': 'wake'}), MORE], switch=(True, False)),
        dict(title='quest-parser', plugin='turn-parser', kind='parser',
             readout=dict(cap='Read · unread', val='1,902 · 0', sub='reads @QuestBot'),
             inputs=[('chat', 'chat-in')], outputs=[('events', 'events'), ('interface', 'interface')],
             actions=[MORE], switch=(True, False)),
        dict(title='quest-state', plugin='quest-state', kind='state',
             readout=dict(cap='Sections fresh', val='4 / 5', sub='inventory: 12 min old'),
             inputs=[('events', 'events')], outputs=[('interface', 'interface')],
             actions=[('Browse', 'live2', {'ic': 'list'}), MORE], switch=(True, False)),
        dict(title='cast', plugin='collection', kind='state', icon='table',
             readout=dict(cap='Records', val='312', sub='+4 today'),
             outputs=[('events', 'events'), ('interface', 'interface')],
             actions=[('Edit', 'live2', {'ic': 'list'}), MORE], switch=(True, False)),
        dict(title='calc', plugin='script', kind='state', icon='code',
             readout=dict(cap='Rows', val='1,284', sub='updated 2 min ago'),
             outputs=[('interface', 'interface')],
             actions=[('Run now', 'live', {'ic': 'run'}), MORE], switch=(True, False)),
        dict(title='quest-player', plugin='player', kind='actor',
             readout=dict(cap='Played today', val='18', sub='next: /quest, next sitting'),
             inputs=[('state', 'interface'), ('attention', 'attention')], outputs=[('chat', 'chat-out')],
             actions=[('Plays', 'live2', {'ic': 'list'}), MORE], switch=(True, False)),
        dict(title='reactor', plugin='reactor', kind='actor',
             readout=dict(cap='Reactions today', val='7', sub='on quest.loot'),
             inputs=[('chat', 'chat-in'), ('events', 'events')], outputs=[('chat', 'chat-out')],
             actions=[MORE], switch=(True, False)),
        dict(title='notice', plugin='owner-notice', kind='actor', icon='bell',
             readout=dict(cap='Notices sent', val='7', sub='last 17:31'),
             inputs=[('commands', 'commands')], outputs=[('chat', 'chat-out')],
             actions=[('Send digest', 'live', {'ic': 'run'}), MORE], switch=(True, False)),
        dict(title='board', plugin='view', kind='view', hover=('cast', 'needs a state'),
             readout=dict(cap='Page', val='/v/board', size=18, sub='4 sections'),
             inputs=[('quest-state', 'interface', True), ('cast', 'interface', True), ('person', 'interface', True), ('llm', 'interface', True)],
             actions=[('Open', 'live', {'ic': 'open'}), MORE], switch=(True, False)),
    ]

def notice(**kw):
    d = dict(title='notice', plugin='owner-notice', kind='actor', icon='bell',
             readout=dict(cap='Notices sent', val='7', sub='last 17:31'),
             inputs=[('commands', 'commands')], outputs=[('chat', 'chat-out'), ('interface', 'interface')],
             actions=[('Send digest', 'live', {'ic': 'run'}), MORE], switch=(True, False))
    d.update(kw)
    return d

def states_specs(T):
    skel = (f'<div style="display: flex; flex-direction: column; gap: 6px; padding-top: 2px">'
            f'<div style="width: 70px; height: 9px; border-radius: 4px; background: {T["line"]}"></div>'
            f'<div style="width: 120px; height: 16px; border-radius: 5px; background: {T["line"]}"></div>'
            f'<div style="width: 96px; height: 9px; border-radius: 4px; background: {T["line"]}"></div></div>')
    return [
        ('Running: no badge', notice()),
        ('Needs login (live)', dict(title='me · in', plugin='telegram-user', kind='chat', side='in',
              pill=('Needs login', 'warn', 'login'),
              readout=dict(cap='Account', val='Not signed in', size=16, color=T['muted'], sub='session ended 17:02'),
              outputs=[('chat', 'chat-in'), ('interface', 'interface')],
              actions=[('Log in', 'live', {'ic': 'login', 'grow': True})], switch=(True, False))),
        ('Disabled (live)', notice(state='disabled', pill=('Disabled', 'neutral', 'power'),
              readout=dict(cap='Off', val='Kept, not running', size=15, sub='its config and edges kept'),
              actions=[], switch=(False, False))),
        ('Disables on Apply (draft)', notice(draft=True, tab=('Disables on Apply', 'draft'),
              actions=[('Undo', 'ghost', {'ic': 'undo'})], switch=(False, True))),
        ('Inactive: a node it needs is down', notice(state='inactive', pill=('Inactive', 'neutral', 'link'),
              readout=dict(cap='Waiting on', val='llm', size=18, sub='llm is stopped'),
              actions=[('Go to llm', 'live2', {'ic': 'chev-r'})], switch=(True, False))),
        ('Stopped (live)', notice(state='stopped', pill=('Stopped', 'bad', 'stopped'),
              readout=dict(cap='Safety stop', val='5 sends / 10 s', size=17, sub='17:52 · by the core'),
              actions=[('Clear stop', 'draft', {'ic': 'undo', 'tag': 'on Apply'})])),
        ('Stop clears on Apply (draft)', notice(state='stopped-cleared', draft=True, tab=('Stop clears on Apply', 'draft'),
              pill=('Stopped', 'bad', 'stopped'),
              readout=dict(cap='Safety stop', val='5 sends / 10 s', size=17, sub='17:52 · by the core'),
              actions=[('Undo', 'ghost', {'ic': 'undo'})])),
        ('Failed (live)', notice(state='failed', pill=('Failed', 'bad', 'refused'),
              readout=dict(cap='Error', val='TypeError: no id', size=14, mono=True, weight=500, color=T['bad'], sub='17:40 · 3rd time today'),
              actions=[('Copy error', 'live2', {'ic': 'copy'}), MORE], switch=(True, False))),
        ('Loading its plugin', notice(pill=('Loading', 'neutral', 'spin'),
              readout=dict(html=skel),
              actions=[('Send digest', 'off', {'ic': 'run'})], switch=(True, False))),
        ('Added, starts on Apply (draft)', notice(state='new', draft=True, tab=('New: starts on Apply', 'draft'),
              readout=dict(cap='Not running', val='Added', size=16, sub='applies with 2 other changes'),
              actions=[('Remove', 'ghost', {'ic': 'x'})], switch=(True, False))),
        ('Check warns (draft)', dict(title='person', plugin='attention', kind='attention', inputs=[('follows', 'chat-in', True)],
              warning='attention is bound to no player', portwarn=('attention', 'warn'),
              readout=dict(cap='Next sitting in', val='4:54', size=28, bar=0.62),
              outputs=[('attention', 'attention'), ('events', 'events'), ('interface', 'interface')],
              actions=[('Wake now', 'live', {'ic': 'wake'}), MORE], switch=(True, False))),
        ('Check refuses (draft)', notice(refused='chat sends to no connector', portwarn=('chat', 'bad'),
              tab=('Blocks Apply', 'bad'))),
        ('Selected', notice(selected=True)),
    ]
