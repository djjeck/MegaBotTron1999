# MegaBotTron1999

A plugin-based bot shell for chat networks, with a node-graph web UI.

MegaBotTron1999 runs plugins in one process and gives each its own store, durable timers, settings
and state. It routes messages between connectors (IRC, Telegram as a bot, Telegram as a user) and
parsers on a typed bus, and sends through an outbox that keeps every network's limits. The way the
plugins are wired is a typed graph of ports, which the web UI draws: each plugin instance is a node,
each binding an edge, and the edges are the permissions. Data flows left to right: a connector's
chats are read on the left of the graph (chat-in edges, to the parsers) and written to on its right
(chat-out edges, from the plugins that send), so a connector is drawn as two cards, in and out
([docs/bot-os.md](docs/bot-os.md) D60); a service connector, whose account has no chat (the
`anthropic` connector), has no chat ports and is one card (D148). A chat-in edge reads some chats,
or any its connector monitors, from some senders, or anyone (D62), and allows its node to reply to
the messages it reads, unless it says not (D233); the chats are picked from the lists the connectors
give (D63). A node is enabled, disabled by the owner, stopped by exception (a safety stop, drift,
the send-queue watchdog, the owner's kill), or inactive while a node it needs is down; a chat-out
edge sends for real or as a dry run, logged as sent (D64).

It knows no game. Games, and what plays them, are plugins on top of it.

**Status: 0.1.x, before the launch.** The core, the connectors, the turn plugins, the reactor,
script nodes, the owner's notices, the module loader, the graph read from the data volume
(`/data/graph.json`) with each node's state in an instance apart from it, and the web UI's graph
editor, where the graph is built node by node, work. The plugin API changes freely until the launch
([docs/bot-os.md](docs/bot-os.md) P13).

> **Plugins run with the shell's full rights.** There is no sandbox. A plugin can read every secret
> the process holds and send as every account it is connected to. Run only plugins you have read.

> **The web UI's login is meant for a trusted network.** Behind it, the owner installs modules and
> edits script nodes: they run code with the bot's accounts. Anyone who exposes the UI to the
> internet should put an extra layer of authentication in front of it, such as a reverse proxy with
> two-factor authentication.

## Running it

The image is `ghcr.io/djjeck/megabottron1999`, for `linux/amd64` and `linux/arm64`. `edge` follows
`main`; each release `v<version>` (`v0.1.0`, then a patch at a time: `v0.1.1`, `v0.1.2`, …) is
tagged `<version>` and `latest`. The pre-releases before `v0.1.0` (`v0.1.0-alpha.1` to
`v0.1.0-alpha.17`) are tagged `<version>` alone.

```sh
mkdir -p secrets
printf '%s' 'a password of 12 characters or more' > secrets/web_ui_password
docker run -d --name megabottron1999 \
  -v megabottron1999-data:/data \
  -v "$PWD/secrets:/run/secrets:ro" \
  -p 127.0.0.1:8082:8082 \
  --restart unless-stopped \
  ghcr.io/djjeck/megabottron1999:edge
```

Then open `http://127.0.0.1:8082/` and log in with that password. The home page is the graph editor:
a new instance starts empty, and offers to add its first node, a connector. Add each node from the
plugins the image and the modules offer, wire its ports, set its config, then review the changes and
click **Apply**, which saves them and restarts the instance (the page waits for it and comes back by
itself; the login lasts 30 days, across restarts), or **Revert** to drop them. A module (a game, an
automation) is a folder holding a `module.json`. On the Modules page, click **Add a module**, then
paste a public repository's GitHub link (`https://github.com/<owner>/<repo>`, or a folder's
`…/tree/<ref>/<path>`), or click **Choose folder** (or drop a folder on the page) and pick a clone
or an unzipped download: a module's own folder, or a repository's root that holds several. The page
lists every module found (but those under `vendor/`), each with its version and whether it is new,
an update, the same version or older; check those to install and install them: the instance restarts
by itself to load them. A folder's `.gitignore` files are honoured: what they ignore is left out. A
module's tests are left out. A private repository on your own self-hosted Git server (one with a
Gitea-compatible API) installs the same way, once the server is added under **Git servers** on the
Modules page (below). One installed from a link shows its commit, and the page says when its branch
has a newer one that changed the module's own folder (checked every 6 hours; a commit to a sibling
module or the docs flags nothing). **Upgrade**, at the top of the page, checks for those, installs
each one found and restarts the instance, or says there is none. Nothing is installed or restarted
but by you. The Modules page also installs a `.tar.gz` and rolls a module back to its previous
version. In the graph, each node shows what belongs to it: its state, a connector's connection, and
in its panel what it costs and, while it runs, its status, settings, reads and actions; the
instance's off and kill switches head the map's bar (D111). A plugin may declare a widget, drawn in
a line on its node's card (a player's next play), and a page of its own, opened from its node's
panel, both made from its reads (D112). The History page shows the graph's history (each version
applied in the last 7 days, what changed, whether the instance started on it, and a rollback to it)
(D59, D61). A **script** node runs TypeScript typed in its panel, on the ports its panel declares,
each in a worker thread of its own ([docs/bot-os.md](docs/bot-os.md) D76). In a real deployment, use
Docker or Compose secrets, and put the UI behind a reverse proxy with HTTPS, and on the internet
with its own authentication, rather than publishing the port.

- **`/data`** is the instance's state: the graph (`graph.json`, and its versions in
  `graph-history/`), each plugin instance's state (`instances/<id>/`, its files in `files/`), the
  core's own (`core/`), the event log (`events-<day>.jsonl`) and the modules installed (`modules/`).
  Back it up as one, with the container stopped. A plugin instance's files may take 16 MB each and
  256 MB together ([docs/bot-os.md](docs/bot-os.md) D149); `FILE_MAX_MB` and `FILES_MAX_MB` in the
  environment set other limits. A node sets its own total in the graph editor (its panel's File
  space, D201), in force at Apply with no restart; `FILES_MAX_MB` is then the total of the nodes
  that set none. The files a plugin's nodes share (`shared/<plugin>/`) count against each of those
  nodes' totals (D202).
- **Log levels** ([docs/bot-os.md](docs/bot-os.md) D204): the event log keeps every record at `info`
  and above, and leaves out the routine steps (`debug`: a sitting planned, a sitting that sent
  nothing); the process log prints `info` and above, the same line repeated printed once with its
  count every 10 minutes. `LOG_LEVEL` in the environment (`debug`, `info`, `warning`, `error`) sets
  the instance's; a node sets its own in the graph (`logLevel`), in force at Apply with no restart,
  to follow it closely for a while.
- **Live config** ([docs/bot-os.md](docs/bot-os.md) D205): a plugin marks the paths of its config it
  takes live (`configLive`); a save that changes only those is in force with no restart, and a
  module's view page may show and edit them (a toggle, a number in a table's row), written to the
  graph and its history as the editor's changes are. A view edits live paths alone: the check and
  the server refuse any other.
- **Restart policy:** run it with `--restart unless-stopped` (or Compose's
  `restart: unless-stopped`): the owner applies a saved graph or an installed module by
  `POST /restart`, which stops the instance, its state kept, and exits for Docker to start it again.
- **Secrets** are files under `/run/secrets`, or else environment variables of their names in
  capitals (`WEB_UI_PASSWORD`, `BOT_OS_KEY`; a file wins, [docs/bot-os.md](docs/bot-os.md) D192):
  `web_ui_password` (the web UI's login; without it there is no UI at all), `bot_os_key` (to encrypt
  what the instance keeps at rest: the core's own secrets, the connectors' logins and the config
  fields a plugin marks sensitive, docs/bot-os.md D123, D124; without it, a Telegram login is kept
  in clear and its node says so; keep it, as a changed key makes them unreadable and each connector
  then needs a login again). No connector takes one: the IRC, Telegram and Claude API connectors log
  in from their node, below (docs/bot-os.md D118, D188, D189). The Git servers' tokens, and
  GitHub's, are typed on the Modules page, below (docs/bot-os.md D190). A variable shows in
  `docker inspect`, so a secret file is the safer place; the shell takes the variables out of its
  environment as it starts, so that no plugin sees them.
- **Telegram, logged in from the editor** ([docs/bot-os.md](docs/bot-os.md) D116, D118): a
  `telegram-bot` or `telegram-user` node takes no Docker secret. Add it, **Apply**, and its card
  says `needs login`; open its panel, and under **Login**: for a bot, paste the token @BotFather
  gives (`/newbot`, or `/token` for one you have), which is checked with Telegram; for your account,
  type your app's API id and hash once (my.telegram.org → API development tools; each deployment
  registers its own app), then **Log in with a QR code** and scan it in Telegram's Settings →
  Devices → Link Desktop Device (or log in with your phone number, the code and your 2FA password;
  Telegram often sends the code to the app on a device already logged in, in the chat with its
  official "Telegram" account, perhaps in the archived chats; not there, **Resend the code** asks
  Telegram for another way, an SMS or a call, though it may send it to the app again, and the QR
  code is then the way). Then **Restart now**, and tick its chats. A bot, or an account, is one
  node's: the login refuses one another node holds, naming it. The credentials are kept in the
  connector's store in `/data`, so in its backups, sealed under `bot_os_key` (in clear without it,
  which the panel warns of). **Log out** (an account's) ends the session on Telegram too; it also
  shows in Telegram's Devices, where it can be ended from the phone.

- **The Claude API, logged in from the editor** ([docs/bot-os.md](docs/bot-os.md) D185): an
  `anthropic` node takes its API key from its panel. Add it, **Apply**, and its card says
  `needs login` (its jobs fail saying it needs a key, so the nodes calling it keep running); under
  **Login**, give the key a name (`ExampleBot`) and paste it, created in the Claude Console: it is
  checked with the API (a list of the models, which costs nothing), then saved, sealed under
  `bot_os_key`, in a keyring every `anthropic` node shares. A key can't be shown again, so another
  `anthropic` node reuses it by its name: **Use ExampleBot (…AbCd)**, no key typed. Then **Restart
  now**. **Stop using this key** (this node only) and **Delete the saved key** (every node using it
  needs a key again at its restart; revoke the key itself in the Console). One key per node gives
  the organization's usage and cost reports, which split spending by API key, a figure per node.

- **IRC, logged in from the editor** ([docs/bot-os.md](docs/bot-os.md) D189): an `irc` node takes
  its ZNC password from its panel. Set its config (the bouncer's `host`, `port` and `tls`, the ZNC
  user `zncUser` and its network `zncNetwork`, the `nick` and the `channel`), **Apply**, and its
  card says `needs login`; under **Login**, type the ZNC user's password: it is checked by logging
  in to ZNC (which may play that login the channel's buffer it kept, lines the node would only have
  heard as playback), then kept in the node's store, sealed under `bot_os_key`. Then **Restart
  now**. **Forget the password** takes it out of the store; change it in ZNC itself.

- **Self-hosted Git servers** (private module repositories, [docs/bot-os.md](docs/bot-os.md) D102):
  the shell fetches modules only from GitHub and the servers you add. On the Modules page open **Git
  servers**, type the host (`git.example.lan`, with its port if it has one) and a token that can
  read its repositories (none, for its public repositories only), and click **Add server**: the
  shell checks that the server answers as a Gitea-compatible API, with the token, before adding it,
  and keeps the token in `/data`, sealed under `bot_os_key` ([docs/bot-os.md](docs/bot-os.md) D190);
  **Replace the token** types another. A GitHub token, optional, raises its API's limit of 60
  requests an hour: type it under **GitHub** there, checked with GitHub before it is kept. Then
  paste a repository's link on it (`https://git.example.lan/<owner>/<repo>`, or a folder's
  `…/src/branch/<branch>/<path>`). The token is sent to that host only, and never shown or logged. A
  server is reached over HTTPS only; if its certificate comes from a private CA, mount the CA's
  certificate (PEM) in the container and point `NODE_EXTRA_CA_CERTS` at it, which Node honours (TLS
  verification is never turned off):

  ```sh
  docker run -d --name megabottron1999 \
    -v megabottron1999-data:/data \
    -v "$PWD/secrets:/run/secrets:ro" \
    -v "$PWD/example-ca.pem:/etc/ssl/example-ca.pem:ro" \
    -e NODE_EXTRA_CA_CERTS=/etc/ssl/example-ca.pem \
    -p 127.0.0.1:8082:8082 \
    --restart unless-stopped \
    ghcr.io/djjeck/megabottron1999:latest
  ```

  Without it, adding the server or looking a link up says so:
  `git.example.lan: the server's certificate isn't trusted (…): mount its CA and set NODE_EXTRA_CA_CERTS`.

- **Ports:** 8082 is the web UI (`WEB_PORT`), on every interface (`WEB_HOST` narrows it, to
  `127.0.0.1` for one). 8080 is the health endpoint (`HEALTH_PORT`): `GET /health` answers 200 as
  soon as the process serves, before any plugin has loaded, saying where the start is and each
  connector's connection as detail (D143: a plugin, a module or a connector that fails or waits
  never takes the web UI away), and the image's `HEALTHCHECK` probes it; set `HEALTH_PORT` empty to
  turn it off, and disable the healthcheck with it. The control API listens on the container's
  loopback (8081) only.
- The container runs as the `node` user, from `/app`, with `node src/main.ts`.

To build the image yourself:

```sh
docker buildx bake --load                          # this machine's platform, megabottron1999:local
PLATFORMS=linux/arm64 docker buildx bake --load    # arm64, under emulation elsewhere
```

`BUILD_COMMIT=$(git rev-parse HEAD)` before either names the commit that `GET /instance` and the web
UI's bottom bar show beside the release (the published images carry theirs).

## How plugins work

Before writing one, read [the plugin guide](docs/plugin-guide.md): the rules a plugin or module
follows (state derived from the event log kept as a fold, reads that answer at once, sends through
the outbox, secrets), each with the decision behind it.

A plugin is a TypeScript module that exports a manifest and a `create` function:

```ts
import { definePlugin } from '@megabottron1999/core';
import { z } from 'zod';

export const greeter = definePlugin({
  manifest: {
    id: 'greeter',
    kinds: ['actor'],
    description: 'Says hello in a channel',
    // It reads the channel (chat-in) and sends to it (chat-out): two ports, one name.
    inputs: { channel: { type: 'chat-in', network: 'irc' } },
    outputs: { channel: { type: 'chat-out', network: 'irc' } },
    settings: z.object({ greeting: z.string().default('hello').describe('What it says') }),
  },
  create: (ctx) => ({
    start() {
      ctx.connector('channel').onMessage((m) => {
        const greeting = ctx.settings.kept().greeting ?? 'hello';
        if (m.text === '!hi') void ctx.outbox('channel').enqueue(m.chat, greeting);
      });
    },
  }),
});
```

- **The manifest** declares its kinds (connector, parser, actor, state, agent, simulator, view,
  attention: what the editor draws it as, its ports confirming it, docs/bot-os.md D179), its input
  ports and the chats it sends through (its `chat-out` outputs), the event types it registers (each
  schema's `.describe()` saying what it is), its configuration, settings and secrets as zod schemas,
  and its interface of reads, actions and chat commands. The web UI, the chat commands and the
  owner's control API are all made from these declarations. A chat answers a plugin's command only
  where a **commands edge** from a connector serves it (D109): drawn from the `telegram-bot`'s
  `commands` output to the plugin's `commands` input, it says which commands, in which chats (the
  group, the owner's chat, every private chat), to whom and how often (`userIntervalS`,
  `chatIntervalS`: by default once every 2 s to one person and once a second in one group, 0 for no
  throttle, D252), and starts a dry run that logs each answer; no edge, no chat command. An instance
  saved before got these edges at its first start, so each command is answered where it was. A
  command's handler is told what was asked, in which chat and by whom (`Request.asker`, D234), typed
  or tapped, live or in a dry run.
- **The context** gives it a clock, its own store, durable timers, the bus, the event log read back
  (its own namespaces and those it consumes), handles on the connectors its edges bind, an outbox,
  drift reporting, its settings, a way to raise a notice for the owner (`ctx.notice`), and its own
  safety stop (`ctx.stop`). A plugin is built from its node's saved config and its context alone. It
  never holds a credential: connectors do.
- **The image offers** the connectors (`irc`, `telegram-bot`, `telegram-user`, `anthropic`),
  `attention`, a simulated person whose sittings its players share (one node per person), and the
  `player`, one node per game bot, which plays each of the bot's commands its readiness state says
  is ready, in its person's sittings (docs/bot-os.md D132–D134, D141), and the `reactor`, one node
  per reaction ("when this event is heard, or a message matches, send this command", from its config
  alone, on `react()`, which any plugin may call too), the `script` node, the `collection`, records
  of a schema its config gives, media included, edited in its node's panel and read by other nodes
  through its interface (docs/bot-os.md D155), the `view`, a page of the owner's own at `/v/<path>/`
  showing the nodes wired to it (docs/bot-os.md D170; how to write one:
  [docs/views.md](docs/views.md)), and `owner-notice`, the one node that reports to a chat: it tells
  the owner what needs attention (refused events, coalesced sends, drift, cascades, failures,
  stalled sends, the graph's warnings), grouped and paced per kind, and the plugins' messages
  (`ctx.notify`) at once with their buttons, to every chat its edges name (a `telegram-bot`'s
  owner's private chat, an IRC channel, both at once); everything that knows a game comes from a
  module.
- **Standard services,** implemented once by the shell (D52): SVG to PNG in every plugin's context
  (`ctx.render.svgToPng`), and asking an LLM through the `anthropic` connector (a job, `submit` and
  `wait`, D207, D209, with structured output, and images the model sees beside the prompt, D152),
  for the plugins an edge binds to it.
- **States and dry runs** (D64): a node is **enabled**, **disabled** by the owner (in the graph:
  never started, still checked), **stopped** by exception (a safety stop, drift, the send-queue
  watchdog, the owner's kill or Telegram's stop; kept in its instance across restarts until the
  owner clears it), or **inactive** while a node its required ports bind is down, at once when that
  node is stopped at runtime (D65). A chat-out edge that is a **dry run** logs what it would send,
  as sent, and sends nothing; so does a commands edge for a command's answers (D109). New nodes
  start disabled, each port, theirs or another's, that one port alone serves wired (D135, D182), and
  new chat-out edges dry runs; every state is raised only in the editor, applied with a restart.
- **Drift:** a parser reports every message it claims but cannot read; past a threshold, the core
  stops the actors that depend on it, and what requires them goes inactive, until the owner looks.
- **The send-queue watchdog** (D93): an actor that keeps sending one command to a bot's chat with no
  event read from that chat in between (10 times in a row by default, the connector's
  `unansweredAt`, per command `unansweredAtBy`, 0 for never) is stopped the way drift stops it, and
  a `stalled` notice says why; the owner clears the stop in the editor once the parser reads again.
- **Command answers** (D98): a parser declares which of its events answer which commands
  (`answers`), and a node's `await enqueue(…)` settles with what the game answered (`ok`, `refused`
  with its reason, `unanswered`), and a node refused again and again for one reason is backed off.
  The outbox keeps no game's cooldown (D142): when a command may be played is a state's readiness,
  which a player, or a script that cares, binds to.
- **Photos** (D150): an outbox sends a photo as it sends a text (a `Media`, or the network's id of
  one sent before, with a caption and in reply to a message), through the same checks; an edge that
  names its commands lets photos through only when it, or its output, says `photos: true`.
- **Reactions** (D231): an outbox reacts to a message with one emoji (`{ react: '✅', message }`),
  or clears its reaction (`react: null`), as it sends a text, through the same checks, logged as a
  send; both Telegram connectors react, `irc` refuses with why. A node reacts to a message it read
  through its chat-in handle (`ctx.connector(port).react(m, '👍')`, D232), in that message's chat
  with no chat-out edge naming it: a player's private chat too.
- **Replies to a message read** (D233): a node replies with text to a message it read, through its
  chat-in handle (`ctx.connector(port).reply(m, 'Got it.')`), in that message's chat and in reply to
  it, with the same reach as a reaction, where its chat-in edge allows replies (`replies`, a box in
  the edge's panel, ticked by default); both Telegram connectors send it as a reply, and `irc`,
  whose messages have no id, never has one to answer. A reply may be a photo too
  (`reply(m, { photo, caption })`, D251), with the same reach and a photo send's checks.
- **Conversations in a private chat** (D237): through its chat-in handle a node holds a person's
  next message in a private chat (`hold({ chat, person, forMs })`, at most an hour, in memory),
  which then reaches it alone, before every other reader and every command (taps are not held);
  replies to a message it read with buttons (`reply(m, text, { buttons })`, `telegram-bot`); and
  removes the buttons of a message the core sent for it in the last day (`clearButtons`), or edits
  its text, or a photo's caption, its buttons kept unless it names new ones (`editMessage`, D239: a
  long job's status line under a picture, with no tap; `telegram-bot`), or a photo's picture with
  its caption (`photo`, D240: the job's result in the message that showed it working), or deletes
  it, in a private chat, with no tap (`deleteMessage`, D254: a side prompt no longer active;
  `telegram-bot`). Answers and replies resolve with their messages' ids; a photo answer resolves
  with `{ message, photo }`.
- **A message's photo** (D151): both Telegram connectors fetch the photo of a message on demand, for
  a plugin an edge binds to their node's interface (`actions.photo`): its bytes, of the largest
  size, at most 10 MiB; never with every message; without a photo of its own, a `telegram-user`
  message's link preview's picture (D250), Telegram's copy, never the URL itself. A bot can fetch
  only the photos of the messages it heard or sent (the Bot API fetches no message by its id).
- **A message's file** (D255): fetched the same way (`actions.file`): any document, audio, voice
  note, video, animation or sticker, whole, with its name, type and size, or why not with a reason a
  plugin can act on. The shell sets no size limit; a bot downloads at most 20 MB (the Bot API's).
- **Media** (D153): one core type for bytes and their type (`Media`:
  `{ data, mime, width?, height? }`, its kind read from the type), with its schema, the checks that
  the bytes are what they say, and one answer for an action that answers media (`MediaResult`:
  `{ ok: true, media }` or why not), shared by a message's photo, an outbox's photos, a model job's
  images and any plugin that passes them.
- **The owner's notices** (D91, D94): what needs the owner's attention is raised where it happens,
  recorded (`core.notice`, in the editor's Events page), and an `owner-notice` node tells it.
  Nothing reports outside the graph: the core sends no chat anything itself, so **with no
  `owner-notice`, the Events page alone shows a failure, a drift, a refused saved graph or a
  plugin's message**; wire one first (the setup wizard, #45, is to do it). The owner's commands,
  cards and their buttons in the owner's chat are the control surface, not reporting, and work
  without it. Wire it from the editor: add the node and draw its `chat` edge to the `telegram-bot`
  node; the edge starts with the bot's owner's private chat (D97: the edge is its only chat setting;
  pick others there, or draw a second edge to `irc` to be told there too), and make it live once the
  dry run's log (`core.send`, `dry-run`) reads right. It tells a warning or an error at once and
  keeps the rest for a daily digest (09:00 in its `timeZone`, UTC by default; none when nothing
  qualifies, D171), and sends a notice at each start: the release, the nodes running and not, the
  graph's warnings (in the digest, or at once when a node failed to start). Draw a commands edge
  from the `telegram-bot` to it, in the owner's chat, for `/notices`, `/verbose <node>` and
  `/quiet <node>`: one node told in detail while you look into it.
- **A send the network refuses** (D95), such as a chat the bot cannot reach, is recorded
  (`core.send-failed`, on the Events page) and raised as an `unreachable` notice that names the
  node, the chat and what to do; `owner-notice`'s own failures are only recorded and shown on its
  panel and card, never sent again.
- **The dev kit** (`DevKit`, `FakeConnector`, `VirtualClock`) runs plugins on a virtual clock with
  fake connectors, for tests and simulators; a Telegram chat simulator (`TelegramChat`, D241,
  `@megabottron1999/connectors/test/telegram-chat.ts`) runs a module's conversations whole, as a
  person types and taps, through the real core and `telegram-bot`, against a model of Telegram.

Games and their automation come as _modules_ in the data volume (`/data/modules/<id>/`, a directory
of `.ts` files and a `module.json`), installed by the owner through the control API (from a folder,
a tarball, a GitHub link or a link on a self-hosted Git server, the previous version kept for a
rollback), removed the same way, and loaded at start, in the background once the web UI serves, each
on its own: one that fails to load holds only its own nodes, which say why in the editor
([docs/bot-os.md](docs/bot-os.md) D49, D53, D67, D68, D143). A module repository develops and tests
against this one vendored as a git submodule ([docs/bot-os-api.md](docs/bot-os-api.md) §7). The full
API is [docs/bot-os-api.md](docs/bot-os-api.md).

## Layout

| Path                       | What it holds                                                                                                                                                                                                      |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `packages/core`            | `@megabottron1999/core`: manifests, the lifecycle, the bus, the store, the scheduler, the outbox, drift, settings, secrets, the graph of ports, the owner's controls, the dev kit                                  |
| `packages/connectors`      | `@megabottron1999/connectors`: IRC through a ZNC bouncer; Telegram as a bot (the owner's chat surface) and as a user                                                                                               |
| `packages/turns`           | `@megabottron1999/turns`: base plugins for a game bot played one turn at a time: a parser of its answers, an actor at a person's pace                                                                              |
| `packages/telegram-export` | `@megabottron1999/telegram-export`: the dev kit's reader of Telegram Desktop chat exports (HTML and JSON), as `Inbound`s, and their replay through real plugins on the dev kit ([format](docs/telegram-export.md)) |
| `packages/chart`           | `@megabottron1999/chart`: a view's charts as points and Observable Plot's options, the same code in the web UI and for a chart's picture on the server (docs/bot-os.md D174)                                       |
| `packages/web`             | `@megabottron1999/web`: the web UI (React, React Flow, built by Vite) and its server behind a login                                                                                                                |
| `src/main.ts`              | The image's entry point                                                                                                                                                                                            |
| `docs/`                    | The design: [the plugin guide](docs/plugin-guide.md), [principles and decisions](docs/bot-os.md), [the plugin API](docs/bot-os-api.md), and [Telegram's chat exports](docs/telegram-export.md)                     |

Each package has its own README.

## Development

TypeScript on Node 24 (`.nvmrc`), run from the sources by type stripping (only erasable syntax),
with strict types, Vitest (at least 90% coverage per package), ESLint and Prettier. The one build is
the web UI's, by Vite.

```sh
nvm use
npm ci
npm run validate   # tests with coverage, types, type stripping, lint (with fixes), formatting, the web UI's build
```

`npm run dev` runs a local instance from the working tree (`scripts/dev.ts`), its volume and secrets
in `.dev/` (git-ignored), restarted when Apply exits it, as the image's restart policy does. Open
http://127.0.0.1:8082/, or from another machine or a phone one of the network addresses its banner
lists, and log in with **`megabottron-dev`**: the dev instance's password, the same on every
machine. It is public, so log no real account into a dev instance on a network you do not trust, or
keep it to this machine with `WEB_HOST=127.0.0.1`. Its first run seeds the graph from
`scripts/dev-graph.json`: a synthetic one, a node of most of the image's plugins in two subgraphs,
its connectors on made-up accounts that need a login. `npm run dev -- --reset` seeds it again. After
a change to the web UI, `npm run build` and a reload show it; a change to the rest needs a restart.

The type-stripping check (`npm run check:strip`) has Node parse every source the image can run,
stripped as the image strips it, without running any: Vitest's esbuild accepts syntax Node refuses.

CI runs `npm run ci` (the same checks, fixing nothing), then the type-stripping check again on the
image's exact Node version, on every push and pull request to `main` (`.github/workflows/ci.yml`),
and publishes the image to ghcr.io (`.github/workflows/publish.yml`): `edge` on every push to
`main`, and `<version>` and `latest` on every pushed tag `v<version>`. The rules for contributing
are in [CLAUDE.md](CLAUDE.md).

## Licence

MIT ([LICENSE](LICENSE)). The web UI's bundle holds the Eclipse Layout Kernel (elkjs,
[EPL-2.0](https://www.eclipse.org/legal/epl-2.0/), unmodified, its source at
<https://github.com/kieler/elkjs>); the image ships its licence beside the bundle
(`packages/web/dist/licenses/elkjs-LICENSE.md`).
