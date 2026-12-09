# @megabottron1999/turns

The base plugins for automation: three for a game bot played by a simulated person (its parser, the
person, the player), one reaction, a game's player state, the script node, a collection of records,
the node that tells the owner what needs attention, and a view, a page of the owner's own.

- `turnParserPlugin` (`src/turn-parser.ts`): a parser of one bot's answers on a Telegram user
  account (a chat-in input: it reads, never sends), from a grammar the game provides with its bot's
  vocabulary: its turn (`turnCommands`, its name then its aliases: a fact of the game, not a config,
  docs/bot-os.md D70, D140) and its other commands (`commands`, each with its `aliases` and, for one
  the bot announces, `announcedBy`, D132, D140). **It turns messages into events, nothing more**
  (D141): each send of the owner's it counts (`<id>.sent`, by hand or a player's), what it reads of
  each answer (`<id>.turn`, `<id>.answer`: the outcome, the wait the bot states, what the message
  announces unlocked and its announced effects, and whether it answers a send), and a message its
  grammar leaves that answers a send or announces an unlock (`<id>.reply`); it reports to drift what
  it cannot read. It pairs each send with its answer: a reply to it, or the message its spec's
  pairing gives (`pair`, D248: `'replies'`, or a function of the message and the chat's sends, such
  as `firstInPrivate`, the rule before it; required: a spec without it is refused at its load); a
  live message it pairs with no send is held a moment (`HOLD_MS`, 2 s, or `HOLD_MESSAGES`, 5 more of
  its chat) for a send told late, those behind it waiting, so that a chat's messages are read in
  order. It declares its events answers to every form of their command (D98), which hold nothing
  back in the outbox (D142): when a command may go again is the state's readiness, reduced from
  these events. A send a player tells it of (`actions.sent`, its one member: its own player's, or
  another's of the same account, D139, D140, through a readiness state) counts only if it reaches
  its bot: bare or addressed to it, in its bot's private chat or a chat its edge reads. It resumes
  from what it parsed, kept in its store, never by re-reading the chat (docs/bot-os.md D62).
- `attentionPlugin` (`src/attention.ts`): `attention`, a simulated person, of kind `attention`
  (D179), one node per person (docs/bot-os.md D134): when they sit down to play (`src/sittings.ts`:
  a gap drawn from a range, forgotten sittings, nights off in a time zone) and how fast they act
  within a sitting (a reaction scaled to the answer read). It starts sittings for the players its
  `attention` output binds (a port type of its own, D133), which share them, so that a person's bots
  are played in bursts; the owner's own play by hand, as the players' states read it, counts as a
  sitting and puts the next simulated one back. Two behaviours, each on its own (D138): `scheduled`
  (on by default), the sittings it plans from its schedule, hidden in the editor while off; and
  `followsMyPlay` (off by default), a sitting `followDelayS` (3 s) after any message of the owner's
  own in the chats it `listen`s to, through its `listen` chat-in from the owner's own account
  (network `telegram`: the check refuses a bot's; none during a sitting: its players look again
  instead), counted as the owner's own sitting. Both off, the check warns that it never plays. Each
  sitting stays alert for a window (`alertS`, `minS` to `maxS`, four minutes by default, D249), as a
  person keeps glancing at the chat: its players keep looking meanwhile, and each send, answer read,
  message of the owner's or Wake now keeps it open `minS` longer; the next sitting is still planned
  from its start. Its card shows its next sitting (`follows your play` when not scheduled), its icon
  an open eye while a sitting is alert and a closed one otherwise (its status's `icon`), and **Wake
  now**, its quick action (D181): its action `sitNow`, a sitting at once (in one already, its
  players look again), the next planned a gap after it; its view (`attentionViewPlugin`,
  `attention-view`, **Sittings**, its input `person` bound to it; its node page until 0.1.79,
  docs/bot-os.md D177) its behaviours, its last and next.
- `playerPlugin` (`src/player.ts`): the `player`, one node per bot, in place of the turn actor
  (D134): given a sitting, it plays each of its commands that its bot's readiness state (its `state`
  input, D141) says is ready (`state.ready`, D132) and its policy allows: its config's `commands`
  (each `{ command, whileHeld?, whenReady?, forms? }`), or, unset, every command its state declares
  (`state.commands`) but an interactive one, in its order (D137). The policy comes from the
  mechanics (a turn, whenever ready; a reset, only while what it clears is cooling down; any other,
  whenever ready), an entry's `whileHeld` or `whenReady` overriding it (`playsOf`). The editor draws
  its `commands` as a checklist of its state's (`configPlays`) and keeps its chat edge allowing
  them. Each goes after its person's reaction time, looking again after each answer (so an unlock
  announced, or a reset, is taken in the same sitting); with nothing left, it keeps looking every 5
  s while its person's alert window is open (D249), so that a command freed meanwhile (another
  player's boost, a rest ending) is played in that sitting, which ends once the window is over and
  nothing is in flight. In a sitting that follows the owner's play (D138), or in which another
  player of its account sent a command (D139, D140), it first waits for the answer to the last send
  its state has not read an answer to yet, then plays its whole checklist. No schedule of its own,
  and nothing but its state's readiness to wait on (D142: the outbox keeps no game's cooldown; its
  retry-loop guard backs off a node refused again and again). It only sends (docs/bot-os.md D99);
  its one chat is its edge's alone (D97): its bot's private chat or, as the owner prefers, a group
  its bot is in (D139). Each command goes as one of its forms (D140, `src/chat-group.ts`): any of
  its names, bare (`/play`, which every bot in the group that declares it takes) or addressed to its
  bot (`/play@QuestBot`), those its entry's `forms` allow. The players of one account sending to one
  chat are a group: a form reaches those whose bot takes it and who play that command (a player that
  does not play it is not counted), and is allowed only if every player it reaches would play it now
  (in a sitting, ticked, ready, the form allowed), and it sends the widest allowed, the first in
  order on a tie, after the group has settled (no answer awaited, nothing about to be ready within
  `settleS`, 10 s), claiming those it reaches in the same tick. Each command it sends live it tells
  its state, which hands it to its parser, and hands off to every other player of its account, each
  telling its own. Through a dry-run chat-out edge it logs each command and sends nothing; through a
  live one it waits for the account to be connected. Its card shows its next play; its view
  (`playerViewPlugin`, `player-view`, **Plays**, its input `player` bound to it; its node page until
  0.1.79, D177) its chat, commands, last and next play (D112). Its safety stop (the kill switch)
  stops its node (`ctx.stop`, docs/bot-os.md D64), until the owner clears the stop in the editor.
- `reactorPlugin` (`src/reactor.ts`): the `reactor`, one reaction (`react()` of the core) from its
  node's config: when an event of its `on` type is heard (on its events input, there only with `on`
  and then required: the check refuses a reactor on events that no edge binds), or a message on its
  chat-in input (there only with `match`) matches its `match`, and the payload's fields equal its
  `when`, it sends its `send` template to its `chat`, through its chat-out output's outbox; a fixed
  `chat` picked in the editor is written on its edge too (D97); `in`, the chats a message is read
  in, is a list (one chat as a string, as 0.1.20 saved it, is refused: D110). Its `status` read
  gives its last reaction and its reactions by outcome, kept in its store across restarts and shown
  in its node panel and card. One plugin, run as one instance per reaction.
- `statePlugin` (`src/state-plugin.ts`): a game's player state (an inventory, a profile), from a
  spec the game gives: the state's zod schema, its initial value, the event types it applies (a
  required events input per namespace, so that its parser stopped takes it down), a pure reducer,
  the freshness each event gives its sections, and named queries (docs/bot-os.md D72). The shell
  keeps it in its store with a cursor into the event log (the core's `foldLog`, D224; its
  `reducerVersion` bumped when its reducer changes meaning rebuilds it once from the whole log), so
  that each event is applied once across restarts, announces each change (`<id>.changed`) and, in
  the spec's own events (`events`, `announce`: an item gained), what each live event did, never what
  the catch-up or a played-back event did (D83), offers `get`, `freshness` and the queries (each run
  on the live state, its answer copied, D227: keep them cheap, and offer one for a set when callers
  need a set), and its view, which the web UI draws from the schema alone. It never sends. **With a
  `readiness`** (D141: its parser's id and vocabulary, and the game's mechanics, `cooldownMin`,
  `resetsAt`, `unlock`, `effects`, `interactive`), it also keeps each of the bot's commands'
  readiness in a section `readiness`, reduced from the parser's events by the reusable
  `ReadinessModel` (`src/readiness.ts`); its own reducer may fold more facts in (a ban: `hold`;
  `succeed`, `unlock`, `lock`), with no wrapper; it offers a player's contract (`state.ready`,
  `state.commands`, `state.bot`, `actions.sent`, handed to its parser through its `parser` input)
  and its commands and bot in its manifest (`botCommands`, `botUsername`) for the editor's
  checklist. `readinessPlugin` is such a state with nothing else, for a game with none.

- `ownerNoticePlugin` (`src/owner-notice.ts`): `owner-notice`, the one node that reports to a chat
  (docs/bot-os.md D94: the core tells none itself), which tells the owner what needs attention
  (docs/bot-os.md D91, #40): the notices the core and the plugins raise (refused events, coalesced
  sends, drift, cascades, failures, nodes the send-queue watchdog stopped (`stalled`, D93), the
  graph's warnings, and plugins' own kinds), each kind on or off, grouped and paced per kind
  (`pace`: a burst gathered for `gatherS`, at most one message every `everyMin`), in plain text
  naming nodes by id, to every chat its chat-out edges name (docs/bot-os.md D97: one edge per
  connector, a `telegram-bot` and `irc` at once; an edge naming none, its connector's owner's
  private chat), queued as any send, so a dry-run edge sends nothing. The plugins' messages
  (`ctx.notify`, a `told` notice) go at once, one each, with their buttons where the chat can run
  them (a `telegram-bot`'s owner's chat), text alone elsewhere. **By level** (docs/bot-os.md D171,
  #90): what is at or above `level` (`warning`) goes at once, what is at or above `digest.level`
  (`info`) waits for a digest, daily at `digest.at` in `digest.timeZone` (09:00 UTC) or every
  `digest.everyMin`, none when nothing qualifies, which also holds the summary lines the core and
  the plugins contribute at that level (docs/bot-os.md D92, #46); the rest is dropped. A saved
  `summaryEveryMin` is read into the digest (`digestOf`: 60 as unset, 0 as off, another as its
  cadence). A notice at each start (`startNotice`), `info`, or `error` when a node failed to start.
  Per node, `sources` in the config, or the owner's commands `/notices`,
  `/verbose <node> [level] [for <duration>]` and `/quiet <node>`, kept in its store (`overrides`); a
  node told below the digest's level gets its summary lines every `verboseEveryMin`. The state
  plugins, the turn parsers, `attention` and the `player` contribute their lines as activity
  (`debug`: events applied and refused, answers read, turns). Its view, in its node's panel, shows
  its levels and overrides, the recent notices of every level and what became of each, what waits to
  be told and when, its last tells, the digest's times, and the last message each chat refused
  (`notSent`, D95).
- `viewPlugin` (`src/view.ts`): the generic `view` (docs/bot-os.md D170), a page of the owner's own
  at `/v/<path>/`: its config's `inputs` (interface inputs, by `plugin` or by contract `members`,
  each optional, added by an edge dropped on its card), `title`, `selector` and `sections` (a
  view's: leaves, each naming the input it reads, `from`, and tabs, grids and cards of them, as
  docs/views.md shows), checked against the node wired to each input. It runs nothing; the web UI
  reads the bound nodes. A module ships its own view as a plugin whose manifest declares `view`
  instead.
- `collectionPlugin` (`src/collection.ts`): the `collection`, records of a schema its config gives
  (docs/bot-os.md D155): its `fields`, each a `text` (one line or `long`), `number`, `boolean`,
  `choice` of its `options`, `list` of texts or `media` (a `Media` within its `kinds`, `mimes` and
  `maxBytes`), `required` or `unique`, with its `help`; `title`, the field that names a record. Each
  record has a `rev`, one more at each update that changes it but a `minor` one (D199). Its node's
  manifest is its own (D74): the actions' inputs made from its fields, its event `<node>.changed` (a
  plugin hears it through an events input declared `namespace: { edge: true }`, D156: the edge from
  the collection's `events` output is enough). Its records are its store's document `records`, each
  a stable id (`r1`, …) and its place; a media's bytes its store's file `sha256-<hex>`, kept once,
  the record holding `{ id: "sha256:<hex>", mime, width?, height? }`, a file no record refers to
  deleted after each change and at the start. Reads `list`, `get`, `schema` and `media` (a
  `MediaResult`); actions `add`, `update`, `remove`, `reorder`, each checked against its schema. A
  schema changed keeps the records: a field gone is dropped, a value its field no longer takes kept
  but left out, the record `incomplete` with why, as one missing a required field; the node starts
  all the same. `collectionSeed(records)` makes its store's document and files for a dev kit's run.
- `scriptPlugin` (`src/script-plugin.ts`): the `script` node, TypeScript the owner types in the web
  UI (docs/bot-os.md D76), on the ports its config declares (events and interface inputs, chat-out
  outputs with their commands, events of its own; several of a kind, each its own name, D84), its
  node's manifest made from them (D74); its inputs are under `inputs` (`configInputs`), where the
  editor adds one for an edge dropped on the node (D80). Its code, its types stripped, runs in a
  `vm` context holding the script API alone (`src/script-runtime.ts`: `on`, `use`,
  `outbox`/`enqueue`, with the game's answer (D98), `held`, `publish`, `store`, `clock`, `log`, as
  the plugin context has them, and the timers `at` and `every`, armed on the node's clock in the
  main thread and dropped when it stops, D106), in a worker thread of its own
  (`src/script-worker.ts`) with a CPU limit and a memory limit; a script that hangs (its thread
  spending its limit on the CPU without answering the main thread's ping, in a handler's run or
  after an await; one stalled with its host is waited for, even mid-run, D81, D85; pinged only while
  the script is busy, D87), runs out of memory or crashes is killed and its node failed.
  `scriptPlugin({ isolation: 'in-process' })` runs it in the main thread instead, for the dev kit's
  deterministic runs on its virtual clock: there, with no worker to kill, each synchronous run is
  cut by vm's limit in real time.

Their chats run left to right (docs/bot-os.md D60): a parser has a chat-in input only, the reactor a
chat-out output (and a chat-in only with `match`), and the player a chat-out output only (D99).
Whether a send goes for real is its chat-out edge's: a `dryRun` edge logs it as sent and sends
nothing (D64).

The tests play a made-up @QuestBot (`test/quest.ts`), a clone of it that answers on the dev kit's
clock (`test/quest-clone.ts`: a turn, a daily command, a chest a turn's answer announces, a coffee
that resets the turn's rest), a person and a player on it (`test/sittings-run.ts`), and a made-up
game's inventory.
