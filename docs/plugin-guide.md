# Writing a plugin: the rules

The first document to read before writing a plugin or a module for MegaBotTron1999. Each rule is one
sentence, why, and where it was decided: [bot-os.md](bot-os.md) holds the decisions (Dn) and
principles (Pn), [bot-os-api.md](bot-os-api.md) the API (§n). When a rule and your plugin disagree,
the rule wins, or a new decision changes it, with its reason.

## Contents

1. [State and the event log](#1-state-and-the-event-log)
2. [Reads, actions and the main thread](#2-reads-actions-and-the-main-thread)
3. [What survives a restart](#3-what-survives-a-restart)
4. [Sending and acting](#4-sending-and-acting)
5. [Secrets](#5-secrets)
6. [The shell and its modules](#6-the-shell-and-its-modules)
7. [Config and its form](#7-config-and-its-form)

## 1. State and the event log

**1.1 State derived from the log is a fold kept in your store, caught up from its cursor.** Reading
the log is reading its files, the whole log without `since`: on a live instance that held the main
thread for hundreds of milliseconds a read ([D224](bot-os.md), [D72](bot-os.md), §4.4). Use
`foldLog` from `@megabottron1999/core`: it keeps `{ version, state, cursor, updatedAt }` in one
document, reads only what was written after its cursor at start, and hears the rest live.

```ts
// Do: a fold, created with the node, started and stopped with it.
create: (ctx) => {
  const wins = foldLog<Record<string, number>>(ctx, {
    doc: 'wins',
    types: ['quest.won'],
    init: () => ({}),
    apply: (s, e) => ({ ...s, [e['player'] as string]: (s[e['player'] as string] ?? 0) + 1 }),
  });
  return {
    start: () => wins.start(),
    stop: () => wins.stop(),
    interface: { state: { wins: () => wins.state } },
  };
};

// Don't: the whole log read again at every read.
const wins = () => count(ctx.events.read({ type: 'quest.won' }));
```

**1.2 `apply` is pure: `(state, event) => state`, changing neither, returning `state` itself when
nothing changed.** The fold replays it from the log after a restart or a rebuild, so it must give
the same state from the same events, and `updatedAt` moves only when it returns a new one
([D224](bot-os.md), §4.4).

**1.3 `ctx.events.read` without `since` is a one-time backfill, never in a read, an action, a timer
or a handler of each event.** `foldLog` does that backfill itself, once, when it finds no document
or its version changed ([D224](bot-os.md)). The shell counts each whole-log read in the node's cost,
the **Log scans** column of the editor's Costs, and logs a warning, once per node, at the first one
outside its start (its `create`, `start` and `ready`) ([D225](bot-os.md), §4.11). The log is indexed
by type ([D229](bot-os.md)): such a read reads only the types it asks for, so ask for the types you
fold, never for all of them; it still costs as much as those types' whole history.

**1.4 A read over a window is fine when the window is the question, never in place of state.** A
digest of yesterday reads yesterday; a count since the start is a fold ([D224](bot-os.md)).

**1.5 Bump the fold's `version` when `apply` changes meaning.** A document kept by another version
is dropped and rebuilt once from the whole log; one kept before versions counts as the current one,
so an upgrade rebuilds nothing ([D224](bot-os.md), §4.4; a state plugin's is its `reducerVersion`,
§5).

**1.6 Reconcile by the cursor, never by a record's time.** A message missed while the instance was
down is published late with its old time, into an old day's file: a time-based "since my last one"
passes it. `updatedAt` is for display and freshness only ([D72](bot-os.md), [D224](bot-os.md)).

**1.7 Subscribe and catch up in one synchronous step, or let `foldLog` do it.** Anything else misses
the events published between the two, or counts some twice ([D72](bot-os.md), §4.4).

**1.8 History is not news: an event with `playback: true` is applied, never acted on.** It comes
from a message missed and played back; a fold keeps it, a reaction or a send skips it
([D83](bot-os.md), §4.4).

**1.9 A game's player state is a state plugin.** `statePlugin` (`@megabottron1999/turns`) adds its
schema, freshness, announcements and viewer to the same fold ([D72](bot-os.md), §5).

## 2. Reads, actions and the main thread

**2.1 A read answers at once, from what the node holds in memory; a promise is refused.** Views,
widgets and agents read what a node holds now; what takes time is an action ([D176](bot-os.md), §2).
A derived view (a ranking, a total) is computed from the state held ([D224](bot-os.md)).

**2.2 Nothing slow runs on the main thread: no whole-log read, no listing of a directory per item,
no synchronous loop over files.** Every node, the UI's requests and the health check share one
thread; a loop that held it 28 s failed the health check ([D212](bot-os.md), [D224](bot-os.md)).

**2.3 Long work is a job, not a waiting read or action.** A call to a model is submitted as a job
with a key you can rebuild, and waited for by its id, so that a restart finds it rather than paying
again ([D210](bot-os.md), §4.13).

**2.4 Tell the shell when your reads change without a write or an event: `ctx.changed()`.** A view
asks them again within about half a second ([D173](bot-os.md), §4).

**2.5 A reader asks once, not once per item; and keeps an answer derived from another node's state
until that state changes, not recomputing it on every tick or read.** A call of another node's
interface (`ctx.use`) runs on your turn of the one main thread, so a loop of per-item queries, made
again on a timer, by several nodes, multiplies into the thread held for seconds: on a live instance
a per-recipe query called for every recipe, per player, from five nodes every minute held it about
1.7 s five times a minute, and pages timed out ([D227](bot-os.md)). Ask for the set in one call, and
recompute what you derive from it when its node says it changed (a state plugin's `<id>.changed`,
its `updatedAt`), not when your timer fires. The shell counts each node's calls of its interface by
others in its cost, the **Called** column of the editor's Costs, each caller on hover
([D228](bot-os.md), §4.11).

```ts
// Don't: one query per item, again at every tick.
onTimer() {
  const state = ctx.use<Quest>('state').state;
  for (const player of players)
    for (const name of recipeNames)
      if (state.recipe({ name, player })?.lacks.length === 0) ready.add(`${player}:${name}`);
}

// Do: one query for the set, kept until the state says it changed.
let ready: Set<string> | undefined;
ctx.bus.subscribe('quest-state.changed', (e) => {
  if ((e['sections'] as string[]).includes('recipes')) ready = undefined;
});
const readyNow = (): Set<string> =>
  (ready ??= new Set(
    players.flatMap((player) =>
      ctx
        .use<Quest>('state')
        .state.recipes({ player })
        .flatMap((r) => (r.lacks.length === 0 ? [`${player}:${r.name}`] : []))
    )
  ));
```

**2.6 A state query is called synchronously, on its caller's turn of the main thread: keep it cheap,
and offer one that answers for a set when callers need a set.** If callers need every recipe of a
player, a `recipes({ player })` that walks them once beats a `recipe({ name, player })` they call
for each; offer both when both are asked ([D227](bot-os.md), §5).

**2.7 A query is handed the live state, never a copy: it must not change it; the shell copies its
answer.** The state and its queries are your module's own code, so the shell does not guard the
state from them with a copy of the whole state per call (about 10 ms a copy of an 800 KB state);
what crosses to another node is the answer, and the shell copies that, so that a caller that changes
what it got changes nothing kept ([D227](bot-os.md), §5).

## 3. What survives a restart

**3.1 Write what must survive to your store as it changes.** That survives a crash too; the store's
writes are atomic, a document at a time ([P8](bot-os.md), §3, §4.2).

**3.2 `serialise` is for state cheap to lose but costly to rebuild.** It is called at stop, and its
value handed back to the next `create` as `ctx.restored`; a crash calls no stop ([P8](bot-os.md),
§3).

**3.3 Timers that must outlive a restart are the scheduler's, and carry data, not closures.** A
`ctx.scheduler` timer is kept in the store, and its handler is `onTimer(name, payload)` (§4.3);
`ctx.clock` gives the time, virtual in tests (§4.14).

**3.4 Your store is yours alone; another plugin's data comes through its interface.** A plugin reads
and writes only its own storage, and uses another's through a declared, reviewed interface
([P6](bot-os.md), §4.2, §2.1).

**3.5 A kept document whose shape or meaning changed needs a migration:** a field renamed, moved or
dropped, or a value now written in another format. The manifest's `state.migrations` run at start; a
state its schema refuses fails the node, with why (§4.2, §5).

## 4. Sending and acting

**4.1 Every send goes through the outbox, by a chat-out edge.** The shell holds what a plugin sends:
its node's state, the edge's reach and dry run, the pace ([P10](bot-os.md), [D64](bot-os.md), §4.6).
To answer a message it read, a plugin replies through its chat-in handle, with a text or a photo:
that message is its reach, in a group or a private chat, with no chat-out edge, through the same
checks ([D233](bot-os.md), [D251](bot-os.md), §4.5).

**4.2 Ask for the owner's attention with a notice, not a message of your own.** `ctx.notice` raises
one that a node that tells the owner groups, paces and sends by its level ([D91](bot-os.md), §4.16).

**4.3 A routine step is logged at `debug`.** The log keeps `info` and above; a `debug` record only
while its node is followed closely ([D204](bot-os.md), §4.4).

## 5. Secrets

**5.1 No plugin receives a Docker secret or reads the environment for one.** The shell takes its own
out of the environment before any plugin loads ([P9](bot-os.md), [D189](bot-os.md),
[D192](bot-os.md), §4.9).

**5.2 A connector keeps its credentials in its sealed store.** It logs in from its node and keeps
what it gets in `ctx.secrets.store`, sealed at rest under `bot_os_key`, and marks each with
`ctx.secrets.remember` so the logs redact it ([D116](bot-os.md), [D123](bot-os.md),
[D189](bot-os.md), §4.9).

## 6. The shell and its modules

**6.1 The shell knows no game: a game is a module on top of it.** Nothing in the shell names,
imports or depends on a game's code ([D49](bot-os.md), CLAUDE.md).

**6.2 A module imports only the shell (`@megabottron1999/*`), `zod`, its own files, the modules it
declares, and Node's built-ins.** It has no npm dependencies; what it needs that the shell lacks
belongs in the shell (§7.1).

**6.3 A plugin has no version of its own: its module's is.** ([D166](bot-os.md), §7).

**6.4 Test with the dev kit, on a virtual clock and a log in memory.** Tests stay deterministic and
need no network (§4.10). A conversation in a bot's private chat is tested whole with the Telegram
chat simulator (`@megabottron1999/connectors/test/telegram-chat.ts`, [D241](bot-os.md)): a person
types, taps and forwards through the real core and `telegram-bot`, against a model of Telegram that
refuses what Telegram refuses.

**6.5 A turn parser declares how its bot's answers pair with the owner's sends: `pair`.** Which
message answers which send, when the bot does not reply to it, is the game's knowledge, not the
shell's: `'replies'` for a bot that answers only by replying, `firstInPrivate` for one that answers
in its private chat with messages of its own, or a function of the message and the chat's sends (a
bot that answers a group in order). It is required: a spec without it, or with anything else, is
refused at its load ([D248](bot-os.md), §5).

## 7. Config and its form

**7.1 A text that may hold several lines says `long`.** The editor draws a config's text as one
line, which drops a line break typed or pasted, unless its schema says `long`: mark a caption, a
prompt or a message's text with `.meta({ long: true })` on its zod string, and it is a box of
several lines, its line breaks saved as real ones. A value that already holds a line break is shown
so whatever the schema says, and the owner can open any text with Shift+Enter, but only the mark
makes it a box from the start ([D245](bot-os.md), [D127](bot-os.md), §2).

```ts
// Do: a caption of several lines, typed as such.
config: z.object({
  ads: z.array(z.object({ caption: z.string().meta({ long: true }).describe('Telegram HTML') })),
}),
```
