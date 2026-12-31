# @megabottron1999/core

The shell's core. A plugin is a manifest (its kinds, its ports, its configuration and settings, its
interface of reads, actions and chat commands, its state's migrations) and a `create` that gets a
context: its clock, store, scheduler, bus, connectors through their handles, outbox, drift,
settings, owner, log and the render service (SVG to PNG, on resvg: `src/render.ts`). The core loads
the plugins of a graph, starts them in order (none disabled, stopped or inactive: docs/bot-os.md
D64), sends each chat-out edge's sends for real or as dry runs, serves each chat surface the
plugins' commands its commands edges serve, where and to whom they say, their answers recorded and
held by the edge's dry run (`src/commands.ts`, `core.served`, D109), stops one whose parser drifts
(and, at once, what requires it, D65), keeps each stop in its instance, and keeps everything across
a restart. The owner's controls (`src/controls.ts`) and their HTTP API (`src/control-server.ts`)
offer each plugin's state, settings, reads and actions, the instance's off and kill switches, a
single node's kill, its stop cleared, and what the web UI's graph editor draws and forms each plugin
and node with (`src/graph-view.ts`: its ports, its interface, its event types, and its config's and
settings' JSON Schemas), and a connector's login from its node (`src/login.ts`, docs/bot-os.md D116,
D189: no plugin receives a Docker secret; what it asks next, the owner's answers, `LoginNeeded` for
a connector without credentials), whose credentials are sealed at rest under `bot_os_key`
(`src/sealed-store.ts` and `Sealer` in `src/secrets.ts`, D123), each node's in its own store and
those the nodes of one plugin share in a store of the plugin's (`ctx.secrets.shared`,
`<data>/shared/<plugin>/`, D185); a config key a plugin marks sensitive is sealed in the graph's
file and hidden from every view of it (`src/sensitive.ts`, `hideSensitive`, D124).

- `src/index.ts` is the public API (`@megabottron1999/core`); plugins import nothing else.
- `src/devkit.ts`: a core on a virtual clock with fake connectors, for tests and simulators; a fake
  connector given the photos of its messages answers the action `photo` (D151), and given their
  files, `file` (D255); media made up for a test and checked (`fakeMedia`, `assertMedia`, D153); a
  run's stores seeded with files as with documents (`files`, D155), or kept on disk from one kit to
  the next (`dataDir`, D241: the Telegram chat simulator's restart,
  `@megabottron1999/connectors/test/telegram-chat.ts`).
- `src/holds.ts`: a connector's holds on people's next messages in private chats (docs/bot-os.md
  D237, `Holds`, `HOLD_MAX_MS`), which `ConnectorBase.received` lets take a message first; a node
  takes one through its chat-in handle (`hold`).
- `src/media.ts`: media (docs/bot-os.md D153): `Media`, bytes and their type, shared by every plugin
  that passes a picture, its schema, its kind, a type read from the bytes (`sniffMime`), the checks
  that the bytes are the type they say and within limits (`mediaMismatch`, `mediaRefusal`), what an
  action that answers media answers (`MediaResult`), and a plugin's file as a media (`mediaOfFile`);
  bytes as JSON carries them, `{ "$bytes": "<base64>" }`, read by `bytesSchema` and written by
  `bytesJson` (the control API's answers), and a media within limits as a schema whose JSON Schema
  says them, for the editor's file picker (`mediaField`, D155).
- `src/jobs.ts`: the errors of a job API (docs/bot-os.md D213): `JobError`, its stable `code` (one
  of `JOB_ERROR_CODES`) beside its message, and `isJobError`, shared by every plugin that runs
  requests as jobs (the `anthropic` connector, a module's node that runs its own).
- `src/people.ts`: a connector's people directory (docs/bot-os.md D167): everyone it has read a
  message of, by stable id, with the username and name they had when last seen; found by id or by
  username (`person`), a rename told (`onRename`), kept in its store or in memory.
- `src/message-photo.ts`: a message's photo fetched on demand (docs/bot-os.md D151): the action
  `photo({ chat, message })` a connector plugin offers on its interface over its connector's
  `photo`, answering a `MediaResult` (D153), and its size limit (`PHOTO_MAX_BYTES`).
- `src/message-file.ts`: a message's file fetched on demand (docs/bot-os.md D255): the action
  `file({ chat, message })`, over its connector's `file`, answering a `MessageFile` or why not with
  a reason (`FileResult`, `FileRefusal`).
- `src/boot.ts`, `src/held.ts`: the start in the background, once the wiring serves (docs/bot-os.md
  D143): the image's plugin packages, then the modules, each loaded on its own; a package or module
  that fails to load is told to the core, which holds the nodes of its plugins (`unloaded`) and
  those that need them, and runs the rest; `guard` keeps the process up through an error nothing
  caught. The health endpoint (`src/health.ts`) answers 200 as soon as it serves.
- `src/modules.ts`, `src/module-loader.ts`, `src/module-resolve.ts`, `src/module-hooks.ts`,
  `src/module-store.ts`, `src/module-files.ts`, `src/module-git.ts`, `src/module-github.ts`,
  `src/module-gitea.ts`, `src/module-hosts.ts`: the modules of the data volume, their resolve hook,
  their loading, the modules a folder or a repository holds and the files each installs, repository
  links (GitHub's, and a self-hosted Gitea-compatible server's, from the hosts allowed) and their
  updates, install and rollback (docs/bot-os-api.md §7).
- `tools/modules.ts`: loads module directories as the instance does, for a module repository.
- `src/react.ts`: `react()`, a reaction: when an event is heard or a message matches, send a command
  through the outbox (docs/bot-os-api.md §4.15).
- `src/outbox.ts`: an account's outbox: the reach, dry runs and the pace of every send, a photo's
  and a reaction's too (D150, D231; one to a message the node read, by provenance, D232,
  `src/read-marks.ts`, and a text or photo reply to one, where its chat-in edge allows replies,
  D233, D251, with buttons, D237; the removal of a message's buttons the core sent for the node,
  D237, the edit of its text or caption, by what the core keeps of it, D239, or of a photo's
  picture, D240, and its deletion from a private chat, D254), and its queue (docs/bot-os.md D73):
  one per (connector, chat), the same text of different nodes coalesced, each command spaced by its
  interval, each live send waiting while its account connects (D108), each send dropped when its
  cancel holds, its node stops or the instance does, and the merges counted since the start, by pair
  of nodes; and its watchdog (docs/bot-os.md D93), which stops an actor whose sends of a command go
  unanswered too many times in a row.
- `src/answers.ts`: command answers (docs/bot-os.md D98): the parsers' declared answers (a
  manifest's `answers`), the sends waiting for theirs (`await enqueue(…)` settles with `answer`),
  and the retry-loop guard, which backs off a node refused again and again for one reason, by a
  back-off of its own (`GET /status`'s `backoff`, a `backoff` notice), and the `unanswered` notice
  of a command no answer came for (D107). No game's cooldown is kept there (D142): when a command
  may be played is a state's readiness.
- `src/paths.ts`: dotted paths into a payload (`valueAt`, `matches`, `holds`), as reactions, cancels
  and answers read them.
- `src/notices.ts`: the owner's notices (docs/bot-os.md D91, D94): what needs the owner's attention,
  raised where it happens (a node failed or made inactive by a stop's cascade, a drift, a send
  coalesced, a node the send-queue watchdog stopped, the load's warnings, the saved graph refused, a
  plugin's own through `ctx.notice`, and a plugin's message through `ctx.notify`, `told`, with its
  buttons), recorded in the event log (`core.notice`, for the editor's events panel), and heard by a
  node whose manifest declares `notices: true` (`ctx.notices`), those since the start first. The
  core sends no chat anything itself: `owner-notice` is the one node that reports.
- `src/summary.ts`: the owner's summary (docs/bot-os.md D92): the lines each plugin whose manifest
  declares `summary: true` contributes for a window (`ctx.summary.contribute`), after the core's own
  (each node's sends by outcome, the notices by kind), collected by a node that tells them; the
  instance as it runs, for a start notice; and `Tally`, counts by key and time for a window.
- `src/widgets.ts`: a node's widget (docs/bot-os.md D112) and a view's sections (D170): the sections
  a manifest declares (`widget`, `view`; `page` is refused since D178), each a read's value shown as
  `keyValue`, `counter`, `list`, `table`, `progress`, `until` and a view's own kinds, and their
  check against the read's schemas.
- `src/state-view.ts`: a node's state as the owner sees it (its schema, freshness and pins,
  docs/bot-os.md D72), for the state plugins and the web UI's viewer; `src/event-log.ts` keeps a
  cursor into the log (a length read per day file) for a reader that resumes where it left it;
- `src/event-index.ts`: the event log's index (docs/bot-os.md D229), where each record of each type
  sits in the day files, built at the first read, so that a read reads only its types' lines.
- `src/log-fold.ts`: `foldLog(ctx, spec)`, state derived from the event log kept as a fold in a
  plugin's store (`{ version, state, cursor, updatedAt }`), caught up from its cursor and heard live
  in one step, each event applied once across restarts, rebuilt once when its reducer's version
  changes, its state answered from memory (docs/bot-os.md D224); the state plugins keep theirs by
  it.
- `src/rng.ts`: a seeded generator, so that a simulated run repeats exactly.
- `src/graph.ts`, `src/ports.ts`: the graph, its port types (`chat-in`, `chat-out`, `events`,
  `interface`, `commands`, and `attention`, a simulated person's to its players, run by
  `ctx.attention`, docs/bot-os.md D133) and its check, with its problems, which refuse it, and its
  warnings, which do not (a chat-in edge reading a chat its connector's `monitors` leaves out,
  docs/bot-os.md D89, a chat matched by any of its names as the running connector tells them, D90);
  a graph file of another version than 2 is refused, with why (docs/bot-os.md D110); a chat-out
  output may take several edges (`many`, `ctx.outboxes`), send to its connector's owner through an
  edge naming none (`owner`), or need its edge to name one chat that a chat-in input reads alone
  (`single`, `sameAs`).
- `src/graph-file.ts`, `src/graph-history.ts`: the graph file of the data volume, its check, diff
  and rollback for the control API, and its history: every graph written kept as a version for 7
  days (never fewer than the 5 latest), with what changed and whether the instance started on it
  (docs/bot-os-api.md §2.3, docs/bot-os.md D61).
- `src/graph-view.ts`: the graph printed (`graphText`, a value per line, and `lineDiff`, two
  printouts' line diff) and drawn (`graphMermaid`).
- `tools/graph.ts`: prints a graph file as text or as a Mermaid flowchart.

The full description of the API is [docs/bot-os-api.md](../../docs/bot-os-api.md).
