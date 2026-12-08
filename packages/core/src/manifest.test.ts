import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MENU_DESCRIPTION_MAX, MENU_NAME_MAX } from './commands.ts';
import { ManifestError, parseManifest } from './manifest.ts';

const base = { id: 'test-plugin', kinds: ['state'], description: 'a test' };

describe('parseManifest', () => {
  it('fills in the defaults', () => {
    expect(parseManifest(base)).toEqual({
      ...base,
      archived: false,
      inputs: {},
      outputs: {
        interface: { type: 'interface', plugin: 'test-plugin', kinds: ['state'], members: [] },
      },
      games: { registers: [] },
      events: {},
      levels: {},
      answers: [],
      configSensitive: [],
      configLive: [],
      login: false,
      model: false,
      chat: true,
      configChats: [],
      notices: false,
      summary: false,
      audit: [],
      state: { migrations: [] },
      interface: {},
    });
  });

  it('accepts a version, deprecated, and drops it (D166)', () => {
    expect(parseManifest({ ...base, version: '1.2.3' })).toEqual(parseManifest(base));
    expect(parseManifest({ ...base, version: 'one' })).not.toHaveProperty('version');
  });

  it('reads the shorthand as input ports, in the order of requires, and derives the outputs', () => {
    const m = parseManifest({
      ...base,
      kinds: ['connector', 'actor'],
      account: 'irc:alice',
      requires: ['game', 'irc', 'extra'],
      uses: { game: ['state.game'], loose: ['actions.go'], irc: ['state.status'] },
      games: { registers: ['one', 'two'], consumes: ['game'] },
      interface: {
        state: { s: { help: 'a read', output: z.number() } },
        actions: { a: { help: 'an action', input: z.number() } },
      },
      inputs: {
        // Declared ports keep their names; the shorthand's take the next free one.
        extra: { type: 'events', namespace: 'other', optional: true },
        own: { type: 'interface', plugin: 'test-plugin', bind: { node: 'base' } },
      },
    });
    expect(m.inputs).toEqual({
      game: { type: 'interface', plugin: 'game', members: ['state.game'], optional: false },
      irc: { type: 'interface', plugin: 'irc', members: ['state.status'], optional: false },
      'extra-2': { type: 'interface', plugin: 'extra', members: [], optional: false },
      loose: { type: 'interface', plugin: 'loose', members: ['actions.go'], optional: false },
      'game-events': { type: 'events', namespace: 'game', optional: true },
      extra: { type: 'events', namespace: 'other', optional: true },
      own: {
        type: 'interface',
        plugin: 'test-plugin',
        members: [],
        optional: false,
        bind: { node: 'base' },
      },
      // A connector's own: what the plugins send through its account.
      chat: {
        type: 'chat-out',
        network: 'irc',
        optional: true,
        help: 'What the plugins send through its account',
      },
    });
    expect(m.outputs).toEqual({
      chat: { type: 'chat-in', network: 'irc' },
      'one-events': { type: 'events', namespace: 'one', types: [] },
      'two-events': { type: 'events', namespace: 'two', types: [] },
      interface: {
        type: 'interface',
        plugin: 'test-plugin',
        kinds: ['connector', 'actor'],
        members: ['state.s', 'actions.a'],
        // Its members' schemas, for a contract (D183).
        schemas: { 'state.s': expect.any(Object), 'actions.a': expect.any(Object) },
      },
    });
    expect(() =>
      parseManifest({ ...base, inputs: { self: { type: 'interface', plugin: 'test-plugin' } } })
    ).toThrow(/inputs\.self: an input of its own interface needs a bind/u);
    expect(() =>
      parseManifest({ ...base, inputs: { Bad: { type: 'events', namespace: 'x' } } })
    ).toThrow(/inputs\.Bad/u);
    // Module API 1's chat shorthand is gone (bot-os.md D110): a chat is its ports.
    expect(() =>
      parseManifest({ ...base, requires: ['irc'], reach: [{ connector: 'irc', reads: ['#a'] }] })
    ).toThrow(/reach/u);
  });

  it('reads chat-in inputs and chat-out outputs, but no old chat input', () => {
    const m = parseManifest({
      ...base,
      config: z.object({ match: z.string().optional() }),
      inputs: {
        heard: { type: 'chat-in', network: 'irc', when: { config: 'match' } },
        // An input and an output may share a name: the two ends of one account.
        both: { type: 'chat-in', network: 'irc', bind: { node: 'irc', reads: ['#a'] } },
      },
      outputs: {
        said: { type: 'chat-out', bind: { node: 'irc', sends: ['#a'] } },
        both: { type: 'chat-out', network: 'irc', optional: true },
      },
    });
    expect(m.inputs).toEqual({
      heard: { type: 'chat-in', network: 'irc', when: { config: 'match' }, optional: false },
      both: {
        type: 'chat-in',
        network: 'irc',
        optional: false,
        bind: { node: 'irc', reads: ['#a'] },
      },
    });
    expect(m.outputs).toMatchObject({
      said: { type: 'chat-out', optional: false, bind: { node: 'irc', sends: ['#a'] } },
      both: { type: 'chat-out', network: 'irc', optional: true },
    });
    // Module API 1's chat input is gone (bot-os.md D110).
    expect(() =>
      parseManifest({
        ...base,
        inputs: { old: { type: 'chat', bind: { node: 'irc', reads: [], sends: ['#b'] } } },
      })
    ).toThrow(/inputs\.old/u);
    expect(() =>
      parseManifest({ ...base, inputs: { x: { type: 'chat-in', when: { config: 'nope' } } } })
    ).toThrow(/inputs\.x\.when: its config has no key nope/u);
    expect(() => parseManifest({ ...base, outputs: { interface: { type: 'chat-out' } } })).toThrow(
      /outputs\.interface: the output interface is derived/u
    );
    expect(() => parseManifest({ ...base, outputs: { x: { type: 'events' } } })).toThrow(
      /outputs\.x/u
    );
  });

  it('takes a full manifest', () => {
    const m = parseManifest({
      ...base,
      kinds: ['connector', 'parser'],
      account: 'irc:alice',
      requires: ['other'],
      games: { registers: ['dice'], consumes: ['dice'] },
      events: { 'dice.message': z.object({ text: z.string() }) },
      settings: z.object({ on: z.boolean().default(false) }),
      interface: {
        commands: { status: { help: 'the status' } },
        actions: { setOn: { help: 'switch it', input: z.boolean() } },
        state: { summary: { help: 'a line', output: z.string() } },
      },
    });
    expect(m.account).toBe('irc:alice');
    expect(Object.keys(m.events)).toEqual(['dice.message']);
  });

  it('takes a command’s aliases in any alphabet, its first letter lower-case (D162)', () => {
    const aliased = (aliases: string[]) =>
      parseManifest({ ...base, interface: { commands: { roll: { help: 'roll', aliases } } } })
        .interface.commands?.['roll']?.aliases;
    expect(aliased(['dice', 'rollAll', 'tiratə', 'perché', 'кубик', 'd_20'])).toEqual([
      'dice',
      'rollAll',
      'tiratə',
      'perché',
      'кубик',
      'd_20',
    ]);
    for (const bad of ['Roll', 'É', '2d', '/roll', 'roll dice', 'roll@ExampleBot', ''])
      expect(() => aliased([bad])).toThrow('expected a name such as fooBar');
    // The command's own name is still Telegram's: it goes in the menus.
    expect(() =>
      parseManifest({ ...base, interface: { commands: { tiratə: { help: 'roll' } } } })
    ).toThrow('interface.commands.tiratə: Invalid key in record');
  });

  it('takes a command’s menu for private chats alone, with a menu only (D242)', () => {
    const command = (c: object) =>
      parseManifest({ ...base, interface: { commands: { start: { help: 'start', ...c } } } })
        .interface.commands?.['start'];
    expect(command({ menu: 'inizia', menuIn: 'private' })?.menuIn).toBe('private');
    expect(command({ menu: 'inizia' })?.menuIn).toBeUndefined();
    expect(() => command({ menuIn: 'private' })).toThrow(
      'interface.commands.start.menuIn: menuIn places its menu entry: it needs a menu (D242)'
    );
    expect(() => command({ menu: 'inizia', menuIn: 'groups' })).toThrow(
      'interface.commands.start.menuIn'
    );
  });

  it('refuses a command listed in a menu that breaks a menu entry’s limits (D244)', () => {
    const declare = (name: string, c: object) => () =>
      parseManifest({ ...base, interface: { commands: { [name]: { help: 'quest', ...c } } } });
    const long = 'x'.repeat(MENU_DESCRIPTION_MAX + 1);
    expect(declare('quest', { help: 'x'.repeat(MENU_DESCRIPTION_MAX) })).not.toThrow();
    expect(declare('quest', { help: long })).toThrow(
      `plugin test-plugin: bad manifest: interface.commands.quest.help: its help is its entry in the owner's menu, and its description is ${MENU_DESCRIPTION_MAX + 1} characters, over the ${MENU_DESCRIPTION_MAX} a menu entry's may have; shorten it, or make the command hidden (D244)`
    );
    expect(declare('quest', { help: '' })).toThrow(
      "interface.commands.quest.help: its help is its entry in the owner's menu, and its description is empty"
    );
    expect(declare('quest', { menu: long })).toThrow(
      `interface.commands.quest.menu: its menu is its entry in the players' menus, and its description is ${MENU_DESCRIPTION_MAX + 1} characters, over the ${MENU_DESCRIPTION_MAX} a menu entry's may have; shorten it (D244)`
    );
    expect(declare('questLog', {})).toThrow(
      "interface.commands.questLog: its name questLog is not all lower-case Latin letters, digits and _, as a menu's command is: a command listed in a menu is named so; rename it, or make the command hidden (D244)"
    );
    expect(declare('q'.repeat(MENU_NAME_MAX + 1), {})).toThrow(
      `its name is ${MENU_NAME_MAX + 1} characters, over the ${MENU_NAME_MAX} a menu's command may have`
    );
    expect(declare('q'.repeat(MENU_NAME_MAX), {})).not.toThrow();
    // A hidden one is in no menu: a button's action, typed by hand.
    expect(declare('questLog', { hidden: true, help: long, menu: long })).not.toThrow();
  });

  it('takes the attention kind of a person whose output confirms it (D179)', () => {
    const outputs = { attention: { type: 'attention' as const } };
    expect(parseManifest({ ...base, kinds: ['attention'], outputs }).kinds).toEqual(['attention']);
    expect(() => parseManifest({ ...base, kinds: ['attention'] })).toThrow(
      'outputs: an attention declares an attention output (D179)'
    );
  });

  it('reads the old kind stats as state (D181), each kind once', () => {
    expect(parseManifest({ ...base, kinds: ['stats'] }).kinds).toEqual(['state']);
    expect(parseManifest({ ...base, kinds: ['actor', 'stats', 'state'] }).kinds).toEqual([
      'actor',
      'state',
    ]);
  });

  it('names the icon its nodes are drawn with, as the editor names one (D181)', () => {
    expect(parseManifest({ ...base, icon: 'table' }).icon).toBe('table');
    expect(parseManifest(base)).not.toHaveProperty('icon');
    expect(() => parseManifest({ ...base, icon: 'A table' })).toThrow(
      'icon: expected an icon name, as table'
    );
  });

  it('takes up to two quick actions, each an action of its own with no required input (D181)', () => {
    const actions = {
      wake: { help: 'Wakes it', input: z.object({ at: z.number().optional() }) },
      add: { help: 'Adds one', input: z.object({ value: z.string() }) },
      undo: { help: 'Undoes it', input: z.object({}) },
    };
    const m = (names: string[]) =>
      parseManifest({
        ...base,
        interface: { actions },
        quickActions: names.map((action) => ({ action, label: `Do ${action}` })),
      });
    expect(m(['wake', 'undo']).quickActions).toEqual([
      { action: 'wake', label: 'Do wake' },
      { action: 'undo', label: 'Do undo' },
    ]);
    expect(parseManifest(base)).not.toHaveProperty('quickActions');
    expect(() => m(['sleep'])).toThrow('quickActions.0: sleep is not among its actions');
    expect(() => m(['wake', 'add'])).toThrow(
      'quickActions.1: add takes a required input: a quick action takes none'
    );
    expect(() => m(['wake', 'undo', 'wake'])).toThrow('quickActions: at most two quick actions');
  });

  it('names the plugin and every field wrong', () => {
    expect(() => parseManifest({ ...base, kinds: ['robot'] })).toThrow(
      /^plugin test-plugin: bad manifest: kinds\.0: /u
    );
    expect(() => parseManifest({ description: 'x' })).toThrow(/^plugin \(no id\): bad manifest/u);
    expect(() => parseManifest(null)).toThrow(ManifestError);
    expect(() => parseManifest({ ...base, extra: 1 })).toThrow(/extra/u);
  });

  it('lets a connector say which chats it monitors, from a key of its config (D89)', () => {
    const tg = {
      id: 'tg',
      kinds: ['connector'],
      description: 'tg',
      account: 'telegram:alice',
    };
    const config = z.object({ chats: z.array(z.string()).optional() });
    expect(parseManifest({ ...tg, config, monitors: { config: 'chats' } }).monitors).toEqual({
      config: 'chats',
    });
    expect(parseManifest({ ...tg, monitors: 'all' }).monitors).toBe('all');
    expect(parseManifest(tg).monitors).toBeUndefined();
    expect(() => parseManifest({ ...tg, config, monitors: { config: 'channel' } })).toThrow(
      'its config has no key channel'
    );
    expect(() =>
      parseManifest({ ...tg, kinds: ['parser'], account: undefined, monitors: 'all' })
    ).toThrow('only a connector monitors chats');
    expect(() => parseManifest({ ...tg, monitors: 'some' })).toThrow();
  });

  it('names the keys of its config that hold a chat, and the edge to their connector (D96)', () => {
    const config = z.object({ owner: z.number().optional(), chat: z.string().optional() });
    const tg = {
      id: 'tg',
      kinds: ['connector'],
      description: 'tg',
      account: 'telegram:alice',
      config,
    };
    expect(
      parseManifest({ ...tg, configChats: [{ key: 'owner', kinds: ['private'] }] }).configChats
    ).toEqual([{ key: 'owner', kinds: ['private'] }]);
    expect(() => parseManifest({ ...tg, configChats: [{ key: 'nope' }] })).toThrow(
      'its config has no key nope'
    );
    expect(() =>
      parseManifest({ ...tg, configChats: [{ key: 'chat', output: 'a', input: 'b' }] })
    ).toThrow('an output or an input, not both');
    const teller = {
      ...base,
      config,
      outputs: { out: { type: 'chat-out' } },
      inputs: { in: { type: 'chat-in' } },
    };
    expect(
      parseManifest({
        ...teller,
        configChats: [
          { key: 'chat', output: 'out', template: true },
          { key: 'owner', input: 'in' },
        ],
      }).configChats
    ).toHaveLength(2);
    expect(() => parseManifest({ ...teller, configChats: [{ key: 'chat' }] })).toThrow(
      'only a connector names its own chats'
    );
    expect(() =>
      parseManifest({ ...teller, configChats: [{ key: 'chat', output: 'in' }] })
    ).toThrow('it has no chat-out output in');
    expect(() =>
      parseManifest({ ...teller, configChats: [{ key: 'chat', input: 'out' }] })
    ).toThrow('it has no chat-in input out');
    // A connector's owner key (D97), its own alone.
    expect(
      parseManifest({ ...tg, configChats: [{ key: 'owner', owner: true }] }).configChats
    ).toEqual([{ key: 'owner', owner: true }]);
    expect(() =>
      parseManifest({ ...teller, configChats: [{ key: 'chat', output: 'out', owner: true }] })
    ).toThrow("only a connector's own key names its owner's chat");
  });

  it("declares a parser's bot commands, and a player's checklist over them (D137)", () => {
    const parser = {
      ...base,
      kinds: ['parser'],
      botCommands: [
        { command: '/play', turn: true },
        { command: '/reset', effects: [{ command: '/play', clear: true }] },
        { command: '/chest', unlock: { pattern: 'A chest', forMin: 30 }, interactive: true },
      ],
    };
    expect(parseManifest(parser).botCommands).toEqual(parser.botCommands);
    // Its bot's username, for a command addressed to it (D139): a name, without @.
    expect(parseManifest({ ...parser, botUsername: 'QuestBot' }).botUsername).toBe('QuestBot');
    expect(() => parseManifest({ ...parser, botUsername: '@QuestBot' })).toThrow(
      'expected a username, without @'
    );
    expect(() =>
      parseManifest({ ...parser, botCommands: [{ command: '/a' }, { command: '/A' }] })
    ).toThrow('/A is declared twice');
    // A command's aliases (D140): each names it alone.
    const aliased = [
      { command: '/play', turn: true as const, aliases: ['/quest'] },
      { command: '/boost', aliases: ['/b'] },
    ];
    expect(parseManifest({ ...parser, botCommands: aliased }).botCommands).toEqual(aliased);
    expect(() =>
      parseManifest({
        ...parser,
        botCommands: [
          { command: '/play', aliases: ['/b'] },
          { command: '/boost', aliases: ['/B'] },
        ],
      })
    ).toThrow('/B is declared twice');
    expect(() =>
      parseManifest({ ...parser, botCommands: [{ command: '/play', aliases: ['/play@Bot'] }] })
    ).toThrow('expected a command, as /play');
    expect(() => parseManifest({ ...parser, botCommands: [{ command: 'play' }] })).toThrow(
      'expected a command, as /play'
    );
    const player = {
      ...base,
      kinds: ['actor'],
      config: z.object({ commands: z.array(z.string()).optional() }),
      inputs: { parser: { type: 'interface', members: ['state.ready'] } },
      outputs: { chat: { type: 'chat-out' } },
    };
    const plays = { key: 'commands', input: 'parser', output: 'chat' };
    expect(parseManifest({ ...player, configPlays: plays }).configPlays).toEqual(plays);
    expect(() => parseManifest({ ...player, configPlays: { ...plays, key: 'nope' } })).toThrow(
      'its config has no key nope'
    );
    expect(() => parseManifest({ ...player, configPlays: { ...plays, input: 'chat' } })).toThrow(
      'it has no interface input chat'
    );
    expect(() => parseManifest({ ...player, configPlays: { ...plays, output: 'parser' } })).toThrow(
      'it has no chat-out output parser'
    );
  });

  it('declares the ports of one chat and of many edges (D97)', () => {
    const teller = {
      ...base,
      outputs: { out: { type: 'chat-out', single: { pattern: '^@', expected: 'a bot' } } },
      inputs: { in: { type: 'chat-in', sameAs: 'out' } },
    };
    expect(() =>
      parseManifest({
        ...teller,
        config: z.object({ chat: z.string() }),
        configChats: [{ key: 'chat', output: 'in' }],
      })
    ).toThrow('it has no chat-out output in');
    expect(() =>
      parseManifest({ ...teller, inputs: { in: { type: 'chat-in', sameAs: 'nope' } } })
    ).toThrow('it has no chat-out output nope of one chat (single)');
    expect(() =>
      parseManifest({
        ...teller,
        outputs: { out: { type: 'chat-out', many: true, single: {} } },
      })
    ).toThrow('an output of one chat (single) has one edge, not many');
    expect(() =>
      parseManifest({ ...teller, outputs: { out: { type: 'chat-out', single: { pattern: '(' } } } })
    ).toThrow('expected a regular expression');
  });

  it('keeps accounts for connectors', () => {
    expect(() => parseManifest({ ...base, kinds: ['connector'] })).toThrow(
      /account: a connector names its account/u
    );
    expect(() => parseManifest({ ...base, account: 'irc:alice' })).toThrow(
      /account: only a connector has an account/u
    );
  });

  it('names the members it removed, each with what replaces it, on its interface output (D210)', () => {
    const removed = { 'actions.ask': 'submit a job (actions.submit)' };
    const m = parseManifest({
      ...base,
      interface: {
        actions: { submit: { help: 'submits', input: z.object({}) } },
        removed,
      },
    });
    expect(m.outputs['interface']).toMatchObject({ members: ['actions.submit'], removed });
    expect(parseManifest(base).outputs['interface']).not.toHaveProperty('removed');
    expect(() =>
      parseManifest({
        ...base,
        interface: {
          actions: { ask: { help: 'asks', input: z.object({}) } },
          removed: { 'actions.ask': 'gone', 'state.old': 'read new' },
        },
      })
    ).toThrow(/actions\.ask is offered: a member removed is not declared too/u);
    expect(() => parseManifest({ ...base, interface: { removed: { ask: 'gone' } } })).toThrow(
      /interface.removed/u
    );
  });

  it('marks a model connector (D117), and only a connector', () => {
    expect(() => parseManifest({ ...base, model: true })).toThrow(
      /model: only a connector reaches a model/u
    );
    const m = parseManifest({ ...base, kinds: ['connector'], account: 'llm:api', model: true });
    expect(m.model).toBe(true);
  });

  it('derives no chat ports for a service connector, with no chat (D148), and only a connector', () => {
    const chatty = parseManifest({ ...base, kinds: ['connector'], account: 'irc:alice' });
    expect(chatty.chat).toBe(true);
    expect(chatty.inputs['chat']).toMatchObject({ type: 'chat-out', network: 'irc' });
    expect(chatty.outputs['chat']).toEqual({ type: 'chat-in', network: 'irc' });
    const service = parseManifest({
      ...base,
      kinds: ['connector'],
      account: 'llm:api',
      chat: false,
      interface: { actions: { ask: { help: 'asks', input: z.object({}) } } },
    });
    expect(service.inputs).toEqual({});
    expect(Object.keys(service.outputs)).toEqual(['interface']);
    // With no chat derived, an output of its own may take the name.
    expect(
      parseManifest({
        ...base,
        kinds: ['connector'],
        account: 'llm:api',
        chat: false,
        outputs: { chat: { type: 'chat-out' } },
      }).outputs['chat']
    ).toMatchObject({ type: 'chat-out' });
    expect(() => parseManifest({ ...base, chat: false })).toThrow(
      /chat: only a connector has a chat to drop/u
    );
    const service2 = { ...base, kinds: ['connector'], account: 'llm:api', chat: false } as const;
    expect(() => parseManifest({ ...service2, monitors: 'all' })).toThrow(
      /monitors: a connector with no chat monitors none/u
    );
    expect(() =>
      parseManifest({ ...service2, outputs: { commands: { type: 'commands' } } })
    ).toThrow(/outputs: a connector with no chat serves no chat commands/u);
  });

  it('refuses the core id, a self requirement and events outside the namespaces registered', () => {
    expect(() => parseManifest({ ...base, id: 'core' })).toThrow(/reserved/u);
    expect(() => parseManifest({ ...base, requires: ['test-plugin'] })).toThrow(/itself/u);
    expect(() => parseManifest({ ...base, events: { 'dice.message': z.object({}) } })).toThrow(
      /events\.dice\.message: namespace dice is not among games\.registers/u
    );
    expect(() => parseManifest({ ...base, games: { registers: ['core'] } })).toThrow(/core/u);
    expect(() => parseManifest({ ...base, events: { 'no-dot': z.object({}) } })).toThrow(
      /events\.no-dot: Invalid key/u
    );
    expect(() => parseManifest({ ...base, settings: { on: true } })).toThrow(/zod object/u);
  });
});
