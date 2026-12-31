# @megabottron1999/web

The shell's web UI, the owner's console: the instance's graph, its home page, the other pages, and
the server that guards them.

- `src/ui/`: a React app, built by Vite (`npm run build`, `vite.config.ts`, `index.html`) into
  `dist/`, the only build step of the shell. Its pages are reached by the URL's hash, as tabs across
  a top bar, the tab selected being the page's title; the bar collapses to the page's title and the
  button that opens it, as last chosen in this browser, else collapsed on a phone, where following a
  tab collapses it again (docs/bot-os.md D256); a bottom bar holds small print, such as diagnostics:
  the release the instance runs and its commit, how long it has run and its memory
  (`GET /api/instance`, read every minute and again after a restart); both bars stay, and only the
  page between them scrolls. With it the page reads `index.html` again (never cached) and compares
  its entry script, named by its content's hash, with the one it loaded (`stale.ts`, #74): a page
  left open across an upgrade keeps running the app it loaded, which may not draw what the new
  instance sends (a 0.1.55 page drew a 0.1.56 collection's media field as four text fields), so a
  banner then says the instance was upgraded, with **Reload the page** (not reloaded by itself: an
  unsaved draft would be lost). The home page is the **Graph** (`#/graph`, `src/ui/graph/`), the
  graph editor (docs/bot-os.md D55), drawn with React Flow (`@xyflow/react`): a draft of the saved
  graph, each plugin instance a node with its input ports on the left (as the core's check resolves
  them from its config, `POST /graph/check`'s `inputs`) and its output ports on the right, each a
  disc (`ports.ts`, docs/bot-os.md D181): an output in its node's colour (grey when the node is
  greyed), an input in the colour of the kind it needs (a chat-in or commands input a chat
  connector's, an attention input attention's, an interface input that names its plugin that
  plugin's kind, from the plugins offered, one that names the kind it needs that kind's (D183); one
  by contract alone, and a connector's chat-out input, which take any, grey), events orange with a
  bolt, an optional input hollow while no edge binds it, the check's mark a ring around it, its name
  and what it takes in a tooltip on hover and on focus, which is its accessible name; each binding a
  wire in its source's colour (the check's, when it refuses or warns of it), solid but for a dry
  run; the legend shows these rules in samples. Each card is drawn as docs/design/graph-editor.md
  says (docs/bot-os.md D179, D181): whole in its kind's colour family (`kinds.ts`; the tokens in
  `styles.css`, from docs/design/tokens.css, a card setting `--k-*` from its kind's), its first
  kind, a connector a chat one or an AI service, seven kinds in all (attention, chat connector, AI
  service, parser, state, actor, view), any other grey; its band with its kind's icon (or its
  plugin's own, its manifest's `icon`), its id, its plugin, its side, a model's coin and a pill for
  an exception only; a screen with one readout (`readout.ts`): its widget's while it runs, else its
  summary, else whom a connector is logged in as; its icon large as art (`Icon.tsx`, the set of
  docs/design/icons.json); its ports; and its tray (`tray.ts`): up to two buttons for what the owner
  does to it most, its state's own first (**Log in**, **Clear stop** or **Undo**, **Go to** the node
  it waits on, **Copy error**, **Remove** one added, **Undo** one disabled), then a view's **Open**,
  then its plugin's quick actions (its manifest's `quickActions`, called on the running node, the
  answer said on the bar), each in its style (solid, a call now; dashed, a change of the draft);
  **More**, which opens its panel; and its enabled switch, a change of the draft, dashed until
  Apply. A click on them neither drags nor selects the card. Zoomed out (`zoom.ts`), a card draws
  less at its size: under 0.6, compact (its band's colour, its icon large and white, its name on a
  footer, a live number as a chip, an exception as a corner badge); under 0.35, its icon alone, the
  badge kept; what is sized on screen reads the map's zoom from `--zoom` (`ZoomScale.tsx`). Its
  height is its ports' alone (`nodeHeight`: 104, 22 a row, 44), the same in every state. Over its
  kind, its state (D64), its reason on its screen in place of its readout: disabled or inactive,
  grey and dashed (inactive, waiting on the node it needs); stopped, a red band and border, its
  stop's source, reason and time on a hatched screen; failed, or failed to load (naming the package
  or module and its error, with a banner of what failed and where to fix it, D143), red with the
  error; loading, a skeleton; needs login, an amber pill. A running node and a connected account
  carry no pill, said only to a screen reader (D180). A change the next Apply makes (disabled, its
  stop cleared, added) rings it, dashed, with a tab that names it; what the check refuses or warns
  of rings it in its colour, its problem on the screen's last line, a refusal's tab saying it blocks
  Apply (D89); selected, a solid ring, which wins. The page is the map, filling the area between the
  bars, with no minimap (D181): its toolbar at the top left, in groups (the instance, a green dot
  when on, **Turn off** and **Kill all**, or **Turn on**; the draft, **Apply n**, the count of
  changes, which opens the review, greyed while a refusal blocks it, **Discard**, and the check's
  pill, _2 warnings_ or _1 refusal blocks Apply_, or _No changes_; **Find a node**, `/` to focus it,
  Enter selecting the first match by its id, plugin or kind and panning to it; **Kill selected**;
  drilled into a subgraph, the breadcrumb); at the bottom left the zoom controls, with the zoom in
  percent, and the legend as the filter (`Chrome.tsx`, `filter.ts`): a chip per kind present with
  its count, a click hiding it, dashed and struck through while hidden; the states (Needs you,
  Stopped, Off, Pending), a click showing those alone; the ports and wires in samples; **Clear n
  filters**; hidden, one **Legend** button that counts the filters on. The toolbar collapses too, to
  one row with the instance's dot, Apply, the refusals' and the warnings' counts and Back to map,
  `/` opening it with Find focused; it and the legend are each open or not as last chosen in this
  browser, else collapsed on a phone (`useOpen`, `hooks.ts`, D256). A filter moves nothing: what it
  hides fades to 25 % and takes no clicks, its edges with it, and a deck still counts it. **Add a
  node**, a floating "+" button, is at the bottom right. The panel of what is selected opens beside
  the map (below it on a phone); its ✕ (`CloseButton.tsx`, every panel's, always in sight) closes
  it, deselecting it and keeping the draft. Chats flow left to right (docs/bot-os.md D60): a
  connector is drawn as two cards (`cards.ts`), its **in** card (`telegram-user · in`) at the left,
  whose chat-in output feeds the readers, and its **out** card (`telegram-user · out`) at the right,
  past what sends to it, whose chat-out input takes the senders' edges, each marked by its own icon
  (a tray, a paper plane); one node in the graph file all the same. A service connector, with no
  chat (`anthropic`, docs/bot-os.md D148), has no chat-out input and is one card, as any other node.
  Each card is placed on its own, either selects the node and opens its panel, and removing it
  removes both, after a confirmation that names them. An empty graph offers its first node, a
  connector. **Add a node** lists the plugins offered, by the image and each module (`Palette.tsx`),
  each drawn as its cards are: a tile in its card kind's colour with its icon, and its kind's label;
  typing filters them, and Enter adds the one left. It then asks the node's id and its instance:
  fresh, or kept (`AddNode.tsx`; a fresh one named as an instance its plugin keeps replaces that old
  version of the node, its button saying so, D187); the node added is selected, its panel open on
  it. An edge is dragged from an output to an input; as it is, every port on the map that would take
  it (as a drop is checked, its subgraphs' cards' ports included) is drawn larger and ringed, until
  the drag ends (`connectStart`); one over a port that cannot take it (another type, network or
  namespace) is drawn red and dashed, the port ringed, and the drop refused with why in the status
  (`DraggedEdge.tsx`, `draft.ts`'s `bindProblem`, docs/bot-os.md D101); dropped on the card of a
  node whose inputs its config declares (a script node, docs/bot-os.md D80), not on a port, it is
  bound to an input of the node that takes it, or to one added to its config for it (`draft.ts`'s
  `dropOn`: an events input of the output's namespace, or an interface input of its plugin with no
  member, to pick in its panel); when several of its inputs take it, to the one bound to that output
  already or the only one free, else to none, the status naming them, to drop it on the port of one
  (D84); a rhombus at its midpoint, in its port type's colour (`PortEdge.tsx`), is a button that
  selects it and opens its panel (`EdgeDetails.tsx`), where a chat-in edge's `reads` (or all the
  chats its connector monitors) and its `senders` (anyone, or a list with _me_: a person kept by id
  and shown by the name they had when the connector last saw them, `GET /accounts/<id>/people`, a
  username typed written as its person's id once seen; a bot by `@username`, D167) and whether its
  node may reply to what it reads (`replies`, a box ticked by default, D233), or a chat-out edge's
  `sends` and `commands`, are set, the chats read picked among its connector's monitored chats,
  those sent to among all its chats (sending needs no monitoring, D97), and the words as rows
  (`Surfaces.tsx`, D62, D63); a **commands edge** (D109), from a connector's `commands` output to a
  plugin's `commands` input, the plugin's chat commands it answers (checkboxes, every one by
  default; not a chat-out's `commands`, the words a plugin sends), the `chats` it answers them in
  (in the chat picker) and every private chat, who may ask (anyone, or a list with _the owner_), all
  within whom and where its connector works for (a `telegram-bot`'s groups and people,
  docs/bot-os.md D128, as the panel says), and its dry run, which a new one starts (its chats the
  connector's owner's); a plugin's panel says, for each of its commands, which connector serves it,
  in which chats by name and to whom, or that no edge does, a connector's which plugins' commands it
  serves, and a plugin's `commands` port says so on its card; and where **Remove edge** removes it
  alone; a connector's own `chats`, what it monitors, are every chat or those picked. **Every chat
  is picked in one chat picker** (`ChatPicker.tsx`, D96), never typed: an edge's `reads` and
  `sends`, a connector's `chats`, and each config key a plugin's manifest names (`configChats`:
  `telegram-bot`'s `owner`, `onlyGroups`, `blockGroups`, `onlyPeople` and `blockPeople`, the
  reactor's `chat` and `in`), from the chats of its connector (its own node, or the one along the
  node's chat edge; until that edge is drawn, it says to draw it); a key of one chat that is
  optional offers **None** first, which unsets it. **A chat named once** (D97): a chat a config key
  picks for its chat edge is written on that edge too (`draft.ts`'s `syncEdgeChats`: its `sends` or
  `reads`), replaced there when the pick changes, the chats added to the edge by hand kept; a new
  edge starts with the chats its node's config names (`edgeOf`), and one from an output that sends
  to the owner (`owner-notice`'s) with its connector's owner's chat, its panel saying so of one left
  with none. `owner-notice` and the player have no chat key: their edges are their only chat
  setting, the player's naming its one chat, its bot's or a group's (D139; its panel says so, and
  the check). **A player's commands are a checklist** (`PlaysField.tsx`, `plays.ts`, docs/bot-os.md
  D137, D141): a row per command of the readiness state its `state` edge binds (the state's
  manifest's `botCommands`, in its order), a box to play it or not (every one but an interactive one
  by default, the config left unset while so), a sentence saying what the player will do with it
  ("played if /play is cooling down; ends its cool-down"), and its policy to pick (whenever ready,
  or if another command is cooling down); one row per command, whatever its aliases (D140), with its
  forms, each ticked or not (all by default, the entry's `forms` unset; the last one ticked kept):
  every one of its names bare, then, where its edge sends to a group, every one addressed to its bot
  in the same order (`/play@QuestBot`, its state's `botUsername`; D139), its sentence saying how one
  is chosen ("sent as the form that plays the most ready turns at once"), with a note that a bare
  command reaches every bot in the group that declares it; without a state edge the list is typed as
  JSON, as it can be under **Edit as JSON**. Its chat edge's `commands` follow the checklist: each
  change of the draft sets them to the forms it may send, in order (`followPlays`), and the edge's
  panel shows them rather than a list to keep in step. Each chat shows by its name, its kind by an
  icon in a colour of its own (a person, a bot, a group, a channel), a person's or a bot's
  `@username` beside it, and when it was last active (`3 days ago`); the chats picked come first; a
  search finds a chat by its name, its `@username` or its id, and an id is never shown for a chat
  that has a name. What is kept is the name its connector sends to (`Surface.id`; a number for a key
  whose schema is one). A chat saved otherwise (an id, a `@username`) is found by any of its names,
  from the lists or a search for it (`useLookups`), so after a reload too, and shown as saved only
  when no search finds it, with why. A chat its connector says it cannot reach shows why
  (`unreachable`), and so do the chats only another connector of its network lists (`peers`: the
  owner's account knows people and groups a bot never saw); picked, one is first asked of the
  connector, which lists it if it can reach it, else it is picked by its id with why it cannot. A
  key of people to recognise rather than chats to send to (`sender`, `telegram-bot`'s `onlyPeople`
  and `blockPeople`, D128) says nothing of reaching them, picks a peer's person at once by id, and
  is written on no edge. A connector that cannot list its chats at all is the one place a chat is
  typed. Once the draft changes a connector's chats, a reminder beside them says that the edges
  which should read a chat need it ticked too (P6: the edges filter again), naming the chat-in edges
  with a `reads` list that miss a chat added or still read one removed, each a link that opens its
  panel. A connector not running yet says to apply first. A new node starts **disabled**, wired both
  ways (`wireAdded`, docs/bot-os.md D135, D182): each port, required or optional, still unbound,
  that one port of the draft alone serves, its own and the others' it alone serves (with one
  `attention` node, a new `player` gets its `attention` edge; a telegram account added feeds a
  reader of none yet), and a new chat-out edge a **dry run**: its rhombus hollow and its part from
  the rhombus to the connector greyed and dashed; its panel's **Dry-run / Send for real** switch,
  and a node's **Enabled** switch, are changes of the draft, applied with Apply. A node's config and
  settings are forms made from its schemas (a connector's account is nothing to type: its node's id,
  read-only under **Advanced**, docs/bot-os.md D119), each field's description as its help, a
  connector's shared tuning (`commandIntervalS`, `unansweredAt`, `unansweredAtBy`, `liveGraceS`)
  folded under **Tuning**, and a connector not yet logged in told to log in first (D122); a new
  node's config starts filled with its schema's defaults, and an opened node shows its unset ones
  filled in, a change writing only what the owner changed, the defaults left alone kept implicit
  (docs/bot-os.md D218, `defaults.ts`) (`SchemaForm.tsx`, `NodeDetails.tsx`), an enum whose schema
  labels its values (`choices`, docs/bot-os.md D127) as radio buttons by those labels, a field shown
  only while a sibling has the value its `shownWhen` names, and taken away when a change makes it
  not apply, a sensitive one (docs/bot-os.md D124) said set or not, replaced typed unseen or
  cleared, never shown (`SensitiveField.tsx`), a list of strings or numbers as rows of plain fields
  with add (+) and remove buttons, and a record of plain values (the reactor's `when`) as rows of a
  key and a value, its type picked where several are allowed (`ListFields.tsx`); JSON is typed only
  for what none of these draws; a list of objects (a collection's `fields`) as a form per item,
  added, moved up or down and removed; a text of several lines as a box of several lines, its line
  breaks kept, never flattened: one whose schema says `long` (a plugin's
  `z.string().meta({ long: true })`), one whose value holds a line break, and one the owner opens
  with Shift+Enter or by pasting several lines (`TextBox.tsx`, docs/bot-os.md D245; a list's and a
  record's texts, a view's config fields and a setting in force alike); and a **media** (a property
  whose schema says `media`, the core's `mediaSchema` or `mediaField(limits)`, docs/bot-os.md D155,
  found however the schema wraps it: behind a `$ref` into the form's definitions, or in an `allOf`,
  `anyOf` or `oneOf` branch, #74), in a config or an action's input alike, as a file's picker
  (`MediaField.tsx`): **Choose a file**, its picture previewed, **Replace**, **Remove**, a file past
  its `maxBytes` or of a kind or type it does not take refused with why before it is sent, its size
  in pixels read from the picture; its value is the `Media` as JSON carries it,
  `{ data: { "$bytes": "<base64>" }, mime, width?, height? }`, sent within the control API's body
  limit (64 MiB of JSON, about 48 MiB of bytes), and an answer's bytes are said by their size. A
  running **collection** (docs/bot-os.md D155) lists its **Records** (`Collection.tsx`) first in its
  node's panel, under its name and its problems, above everything else, its config (the `fields`
  schema, set once) lower down (#76; any other node's panel keeps its order): each named by its
  title field, its other values in a line, its pictures as thumbnails from its files, and why it is
  incomplete; **Add a record** and **Edit** open a form made from its `add` action's `values` (a
  kept picture previewed from its file), an edit sending only the values changed and the fields
  cleared, or saved as a **minor fix** that keeps the record's rev (D199), shown beside its id; ↑
  and ↓ move one, **Remove** asks first; each its node's action, its refusal shown. An events edge
  says what it carries (`Payloads.tsx`, #3): each event type and its payload's fields by dotted path
  and type, in its panel, in the title of its rhombus (a line per type), and in the panel of the
  node it enters, under the input (narrowed to the type the reactor's `on` names), for a reaction's
  `when` and `send` paths. Its outputs say what they carry (docs/bot-os.md D71): an events output
  its event types, each with its description; an interface output its members, folded, each with its
  signature (`signature.ts`) and help when opened. A node up that keeps a state (docs/bot-os.md D72)
  has a **State** section, drawn from its schema alone (`StateViewer.tsx`): its pinned paths first,
  then each section with its freshness; a list of objects as a sortable, searchable table, a map as
  a table of keys and values, an object folded, a value as a labelled line; its card shows a line of
  it. A value its schema marks as a person (`.meta({ person: true })`, docs/bot-os.md D206) is drawn
  by name, `@username` else the display name, the id on hover (`people.tsx`, which asks
  `POST /people/resolve` once for the people drawn together, as a view's `person` format does); a
  username (any text but digits, D235) as its person once some connector has seen them, else as
  `@username` marked `(unresolved)`, and a table sorts such a column by the name shown. A value its
  schema marks as a series through time (`.meta({ series: { time, value } })`, docs/bot-os.md D219)
  is drawn as the view's time chart (`view/Chart.tsx`, loaded lazily), its rows a click away. A
  running connector's panel lists its **Queue** (`Queue.tsx`, D73): each send waiting, until when,
  and the nodes that asked for it with what cancels them, a send several share marked so, and the
  sends coalesced since the start with the pairs of nodes that shared them. A node of the instance
  whose plugin keeps files (`ctx.store.files`, docs/bot-os.md D149) lists them under **Files**
  (`Files.tsx`): each with its size, type and when it was written, a link to download it, a raster
  image (PNG, JPEG, GIF, WebP) shown, and what they take against the instance's limit; read only, as
  deleting one is the plugin's. Such a node (or one that sets it already) has a **File space** field
  (`FilesLimitField`, D201): its own total in MB (`filesMaxMb`), empty for the deployment's, put in
  force by Apply with no restart; its card warns from 85 % of it and shows an error from 95 %
  (`filesAlert`, from its `files` in `GET /status`), its plugin's shared files counted in and said
  (D202). Every node has a **Log level** field (`LogLevelField`, D204): the instance's by default,
  `debug` to follow it closely (its routine steps kept in the event log and printed), `warning` to
  print only its warnings and errors, put in force by Apply with no restart. So is a change of the
  paths of its config its plugin marks live (`configLive`, D205), which a view's config fields edit
  too (`view/ConfigField.tsx`: a table's column or a drawer's field, an input in its cell, and a
  form; `POST /api/plugins/<id>/config`, a version of the history marked `from a view`). In the
  node's config form each field a live path covers is marked **live** (or **partly live**, the paths
  under it in its title; `live-keys.ts`, D217), and under the form a note says when every change of
  its config is live (`Only live keys changed (paused): Apply puts them in force with no restart.`)
  or which changes restart it; after Apply, the page says what the core put in force live (`live`).
  A chat-out edge's panel sets each command's spacing (`minIntervalS`, empty for the connector's
  default). Every change is checked by the core, and each refusal shown on its edge, port, node or
  field (`draft.ts`, the draft's pure changes); each warning (docs/bot-os.md D89: a chat-in edge
  reading a chat its connector does not monitor), which refuses nothing, in amber and dashed on its
  edge, its port and its node, listed in their panels and the review, and counted in the map's bar
  (`N warnings`), Apply offered all the same; typing in a panel keeps its field focused, and the
  cards and edges that draw as before are kept as drawn (`stable.ts`), so the map does not redraw at
  each keystroke. **Apply n** opens a dialog with the diff and two actions (`Review.tsx`): **Apply**
  saves the graph (`PUT /graph/file`) and restarts the instance on it, waiting for it and coming
  back to the page, still logged in (`src/ui/Restart.tsx`), with a note that says so and goes by
  itself after 30 seconds (or at its **dismiss**), or says why the core refused it and restarts
  nothing; **Revert** drops the draft, back to the graph saved, once confirmed. Its × (or Escape)
  only closes it, the draft kept. When the saved graph is not what runs (changed through the API,
  rolled back, or a restart that did not happen), a banner offers **Apply (restart)**; a saved graph
  refused at the last start is shown first. A **script** node (docs/bot-os.md D76, D78,
  `src/ui/graph/script/`) has its ports in a form in its panel (`ScriptPorts.tsx`), a port renamed
  once its name is typed (left, or Enter; a name empty or taken refused), its edges moved with it in
  the same change, and removed with its row's **Remove**, its edges with it in the same change,
  after a confirmation naming them (docs/bot-os.md D84: several ports of a kind, each its own name),
  and **Edit script** opens its code in Monaco (`ScriptEditor.tsx`, `ScriptCode.tsx`:
  `monaco-editor`, bundled, its chunk loaded only then), typed by a `.d.ts` made from its ports
  (`types.ts`), beside a panel of its API; every key typed there is the editor's (the dialog is out
  of the reach of the map's keys, Space to pan among them), and Escape closes it only when Monaco
  has no use for it, asking first once the code changed; **Keep** is refused while the code does not
  parse; **Export as plugin** (`ExportDialog.tsx`, `export.ts`, docs/bot-os.md D79) downloads it as
  a module's plugin file and its `module.json`. The **Text** tab, on the page's right edge, opens a
  side sheet from the right (sliding, unless the browser asks for reduced motion) with the draft
  printed (`graphText`), read-only, with a copy button (`GraphText.tsx`); the tab rides on the
  sheet's edge and closes it; the rollback is the History page's. Under it, the **Costs** tab opens
  the nodes by cost (`Costs.tsx`, docs/bot-os.md D77: since the start, the CPU a script's worker
  spent running its code or else the time in its handlers, sortable by any column, the top three
  marked; the reads served of it, D172; its reads of the whole event log, **Log scans**, D225; its
  last start, **Start**, and its calls to its store, **Store I/O**, each phase or kind on hover,
  with how the instance started above the table, D226; the calls other nodes made of its interface,
  **Called**, each caller on hover, its own timers on its cost's hover, and the event loop's delay
  over the last minute above the table, D228; the event log's index, its records and memory and the
  lines it keeps, above the table too, D229; and a model connector's money over the last 24 hours,
  docs/bot-os.md D117), each node's name selecting it. Under it, the **Files** tab opens every
  node's files (`FilesTable` in `Files.tsx`, docs/bot-os.md D203, from `GET /files`, read as it
  opens): a row per file, its node (or the plugin whose nodes share it, or `(no node)`), its name
  and type, its size and when it was written, largest first, sortable by any column, each node's
  name selecting it and a node's own file a download. **A model connector** (its manifest's `model`,
  D117) has a coin on its card (D180), so that the owner watches it; what it spent shows on its card
  through its widget, and in its panel's Cost line. **What belongs to a node is on it**
  (docs/bot-os.md D111): a connector's cards show its connection when it is not connected
  (`connecting`, `closed`, its step on hover) and whom it is logged in as (`@ExampleBot`,
  docs/bot-os.md D120), and its panel as whom it runs and its connection (`GET /accounts`); every
  node's panel says what it costs, its share and whether it is among the top three, and, while it
  runs, its status (read there, so its reads offer no **Read** of it), its settings in force (each
  set at once with its **Set**, as `/set` does in chat, above the form of the settings a fresh
  instance starts with) and its reads and actions, each called with **Read** or **Run**, its input
  in a form made from its schema, its answer under it (`NodeControls.tsx`). **A connector's login**
  (docs/bot-os.md D116): one that logs in from its node (a Telegram, IRC or Claude API one) says
  `needs login` on its card until it has credentials, and its panel, while it runs or is stopped
  (D125), shows its **Login** as its connector says it (`ConnectorLogin.tsx`, `GET` and
  `POST /plugins/<id>/login`): a step's title, how-to and link, a QR code drawn from its link
  (`qrcode-generator`, renewed as the login asks again every 2 s while under way), its fields (a
  secret one typed unseen, cleared once sent) and its buttons (a logout asking first); once its
  credentials changed, **Restart now** restarts the instance as Apply does. Its Docker secrets show
  as its fallback, not required. **Widgets** (docs/bot-os.md D112): a node whose plugin declares a
  widget shows it as its card's readout while it runs (`readout.ts`, `widget-text.ts`, D181: a
  caption, a big value and a line: a field and the next two, a count, a list's count and first
  items, a table's rows counted, an amount out of its total with a bar, or a countdown to a time,
  moving with the clock, a word in place of the time as it is: `follows your play`, D138), from
  `GET /status`'s `widget`; every card has its screen, so none is taller for it. Its node's page is
  gone (docs/bot-os.md D178): an old `#/node/<id>` link opens the node in the editor, and what a
  page showed is a view's (below). A table, a widget's or a view's (docs/bot-os.md D157,
  `TableRow.tsx`) shows a picture column as thumbnails (up to 14rem, whole and in proportion, large
  enough to judge a picture by), each opening the picture whole (a file of the node's,
  `GET /api/plugins/<id>/files/<name>`, or a media), and a button per row for each of its row
  actions: one whose input the row and constants fill runs at once (asking first when it says
  `confirm`); one with fields left opens a small form of them under the row, drawn by the shared
  form builder, those of its `current` preselected from the row, and **Run** runs it. The button is
  busy while it runs, its answer or refusal is said under it, and the page's reads are asked again.
  A **view** (docs/bot-os.md D170) is a page at `/v/<path>/`, the same app under that address
  (`App.tsx`'s `viewPathOf`; the server serves the app and the API under it, `web-server.ts`'s
  `VIEW_ROUTE`): `ViewPage.tsx` draws the sections of the view node of that path, each from its
  bound node, with a choice (`?s=`) where it has a selector and a link to each node it shows
  (`#/graph/<id>`, which selects the node in the editor). A view node's panel sets its **Path**
  (none: its id) and has **Open its view**; any node's panel lists the views that show it. Its
  layout (docs/bot-os.md D170, phase 2; [docs/views.md](../../docs/views.md)) is drawn by
  `src/ui/view/`: tabs (`?tab=`), grids, cards and each leaf a card (`ViewPage.tsx`), stat tiles and
  forms (`Leaves.tsx`), a table searched, sorted and paged (`DataTable.tsx`), a gallery
  (`Gallery.tsx`), a row's drawer, the whole screen on a phone, its row in the address
  (`Drawer.tsx`, `?row=`), values by their format (`cells.tsx`), and charts and time series drawn by
  Observable Plot (`Chart.tsx`, docs/bot-os.md D174, a chunk of its own loaded only on a view with a
  chart, its series in the `--view-chart-<n>` colours), with its controls (D219): a time series'
  spans, a measure picked of several, and a legend of its own whose buttons hide a series. **Its
  look** (docs/bot-os.md D175): its `theme` is written as custom properties on its root
  (`view/theme.ts`), which the `--view-<name>` tokens of `styles.css` take, light and dark, and
  which every view component and the shell's own controls within its body (`.view-body`) draw from;
  a module's stylesheet is linked from the instance (`api/views/<node>/style.css`), scoped to that
  body. **A module's widgets** (docs/bot-os.md D200, [docs/widgets.md](../../docs/widgets.md)):
  `view/ModuleWidget.tsx` imports a widget's bundle from the instance
  (`api/widgets/<module>/<name>.js?v=<hash>`, its content's hash, once per page) and draws it in a
  cell, a gallery's card or a section, within an error boundary, with its node's reads and actions,
  the page's dialog (its body scrolling under its title bar, D221), the tokens, the view's chart
  (`Chart`, D219) and files' addresses (`fileUrl`, D220); the widget shares the app's React through
  the import map that the build puts first in `index.html`, mapping `react`, `react/jsx-runtime` and
  `react-dom` to `dist/widget-runtime/*.js` (`src/widget-runtime.ts`, `vite.config.ts`), which hand
  out what the app put on a global; the server's CSP allows that one inline script by its hash. Each
  leaf says it is loading, says when it is empty, and says its read's error in its own card; only
  the open tab's reads are asked, and after an action those of its node. **Live** (docs/bot-os.md
  D173, `view/live.ts`): a view hears its bound nodes' changes on one stream (`GET /api/changes`,
  closed while its tab is hidden) and asks again, in one batch (`POST /api/reads`), only the reads
  of the nodes changed; all of them when the tab shows again and every two minutes
  (`SAFETY_REFRESH_MS`); its layout again once the stream, opened again, says the instance started
  at another time (a restart), and every ten minutes. A field whose schema says `options` (a read of
  its node gives its choices, `OptionsField.tsx`) is a choice of them in any form that knows its
  node: a row action's, or an action called from the node's panel. The map's bar heads with the
  instance's switches: `instance on` or `off`, **Turn off** (asking first) or **Turn on**, and
  **Kill all** (every plugin's safety stop, asking first). Select one node or several (Shift, Ctrl
  or Cmd with a click; Shift and drag for a box) and **Kill selected** kills each: its plugin's own
  safety stop, then stopped, kept across restarts; a stopped node's panel has **Clear stop**, a
  change of the draft that Review lists and Apply makes (`clear-stop`, then the restart), and its
  forms stay editable. The layout is ELK's (`flow.ts`, elkjs, docs/bot-os.md D195): left to right,
  its layers ordered to cut the crossings, every edge in horizontal and vertical segments around the
  nodes, on tracks of their own (`route.ts`); a node dragged onto a column is pinned to it, the rest
  flowed around it (`columns.ts`, docs/bot-os.md D196): the columns show as it moves
  (`ColumnGuides.tsx`), the gap between two, and the area just past the outer columns, a `+` for a
  new column, further out an unpin area; a subgraph's deck is dragged as a card, and double-clicked
  to drill in (one on the map outside the box goes up); nodes of one column are stacked, an edge
  between them routed around them (`stackedRoute`); a reflow's cards glide to their places; the
  pins, by view (the map, each subgraph drilled into), are saved on the drop (`PUT /graph/layout`),
  and a pinned card or deck carries a pushpin at its top (`PinBadge`). **Subgraphs** (docs/bot-os.md
  D69, D181, D193): a node's panel sets its **Group** (none, one of the draft's, or **new group…**,
  named and set), a change of the draft like any other; on the map each group is drawn as one card,
  its deck (`deck.ts`, `DeckNode.tsx`), flowed like any node, a connector that names a group in it,
  its in and out cards both: its name and size, the worst it holds as a corner badge, its health
  bar, its nodes' ports (each port with an edge outside it, or with none, named, its node on hover;
  those whose edges go to the same place merged, with how many; one that stands for a single port
  takes a new edge as that port, `portsOfDeck`), its systems (its connected parts), and three lists,
  what needs the owner, what comes next and its nodes' quick actions, each row with the action its
  node's own card offers, three rows then "+n more"; zoomed out, a tile. Its colour comes from a
  fixed palette, by a hash of its name, the next free one when an earlier subgraph has it. **Open**
  drills into it: its nodes in its box (`SubgraphNode.tsx`), whose label zooms to fit it and whose
  **Back to map** is at its top right, the nodes outside it that it uses, transitively, as full
  cards beside it (`usedBy`), the edges to a node that only uses it on stubs named by that card, and
  a breadcrumb on the map's bar, **Back to map** or Esc going up. Resting on a node dims what it
  does not reach, and on a subgraph's label everything outside it but its edges and the cards
  outside every subgraph they reach. **Views** (`#/views`, `ViewsPage.tsx`, docs/bot-os.md D197)
  lists the graph's view nodes by their titles, each its path, its node and plugin, the nodes it
  shows and its state (`GET /api/graph/view`, `GET /api/status`), its title a link to its page
  (`/v/<path>/`) while it runs, and a link to its node in the editor. **Modules** (`#/modules`,
  `ModulesPage.tsx`, docs/bot-os.md D67, D102) lists the modules installed, each with its version,
  its source (a folder upload, a tarball, or a repository on GitHub or a self-hosted Git server,
  linked at its commit) and when it was installed. It installs modules from a folder, chosen
  (**Choose folder**) or dropped on the page, or from a repository's link: a public GitHub one
  (`https://github.com/<owner>/<repo>` or `…/tree/<ref>/<path>`), or one on a Git server added under
  **Git servers** (`GitServers.tsx`: each server with whether it has a token, added with its token
  typed unseen, `POST /modules/hosts`, its token replaced the same way, removed with
  `DELETE /modules/hosts/<host>`; and GitHub's token, kept or forgotten with
  `POST /modules/github-token`, docs/bot-os.md D190), a module's own folder or a repository's that
  holds several. The folder's paths, its `module.json` files and its `.gitignore` files go to
  `POST /modules/plan` (`src/ui/module-folder.ts`), a link to `POST /modules/link`; the modules
  found, but those under `vendor/`, are a checklist (`ModuleChecklist.tsx`): each with its path,
  version, status against the one installed (`new`, `update x → y`, `same version`, `older x → y`),
  its files and those left out (its tests and a folder's `.gitignore`d paths, unless its
  `module.json` lists `files`), all checked but downgrades and those refused. **Install** sends each
  checked module on its own (a folder's files, only that module's, as base64; a repository's module
  as its source at the commit looked up), with its progress (`Installing 2 of 5: dice…`, and an
  upload's bytes sent, through `XMLHttpRequest`, whose upload reports them, D104), and lists how
  each went; once one is installed, the instance restarts by itself to load it. A module from a
  repository with a newer commit that changed its own directory (the shell checks every 6 hours;
  D103) says `update available` with the commit and its date, linked to its host's comparison (and,
  when the host's comparison could not tell what changed, says so and why). At the page's top
  (D198), **Upgrade** checks the modules from repositories (`POST /modules/updates`), installs each
  one found and restarts the instance, or says there is none; **Add a module** draws the form that
  installs one (a folder, a link, the Git servers, a tarball), which its × closes. A rollback, a
  removal of a module loaded and a restore restart the instance too, once made: the page has no
  restart button. It also installs a `.tar.gz`, picked or dropped on the page (one dropped named,
  with its size, beside the input, which cannot show it), and rolls a module back. **Remove** (D68)
  asks first, in a dialog that names the module, then moves it aside as its previous version
  (`DELETE /modules/<id>`, sent JSON-typed as the server's same-origin rule asks of every change);
  it is disabled, its reason shown beside it on hover, while a node of the saved graph (disabled
  ones too) uses one of its plugins or another module imports it. A module removed is listed as
  `removed` with **Restore** (its rollback) until an install of its id replaces it, and the restart
  is offered. **History** (`#/admin`, `src/ui/pages/AdminPage.tsx`, docs/bot-os.md D59, D111), once
  Admin, keeps what has no node: the graph's history (`#/graph-history`, `GraphHistoryPage.tsx`,
  docs/bot-os.md D61: each version of the saved graph, newest first, with its time, what changed and
  how the instance started on it, the last that ran marked "last good"; one opened shows what
  rolling back to it would change, as the review's diff (**Changes**) and as a line diff of the two
  printouts (**As text**), and **Roll back to this** asks, repeating the diff, then restarts on it;
  a version the check refuses now says why, and has no rollback, D110). Its old sections' routes
  lead to the editor: `#/instance`, `#/accounts` and `#/plugins` to the map, `#/resources` and
  `#/graph-text` with the Costs or the Text sheet open. Beside it, **Drift** (each parser's counts
  and the latest reports, by parser: those of the version it runs, and those of earlier versions
  folded under one line, D113) and **Events** (the event log's latest records, filtered by type and
  by level, each level but `info` shown, and records in a row of the same type, node and shape
  folded into one line with their count, D204). Every page reads the control API only; the app
  imports the core's types and nothing else of it, so its bundle holds none of the shell's code. All
  the pages are in one menu, with no admin part apart: the whole app is the owner's console. A page
  is a line of `PAGES` in `src/ui/App.tsx`; a node's own page (`NODE_PAGE`) is in no menu.
- `src/server/web-server.ts`: the UI's own listener. It serves the built app, and the core's control
  API (`controlHandler` of `@megabottron1999/core`) under `/api/`, only to a logged-in owner.
  `startWebUi` starts it only when the `web_ui_password` Docker secret (or `WEB_UI_PASSWORD`,
  docs/bot-os.md D192) is provided (12 characters at least); without it there is no listener at all,
  and the instance runs as without a UI.
- **A trusted network.** The login is meant for one: behind it, the owner installs modules and edits
  script nodes, code that runs with the bot's accounts. A UI exposed to the internet needs another
  layer of authentication in front of it, such as a reverse proxy with two-factor authentication.
- `src/server/auth.ts`: the login. One owner and one password, compared in constant time; a session
  is a random token in an `HttpOnly`, `SameSite=Strict` cookie, `Secure` when the request came over
  HTTPS (directly or through a proxy's `X-Forwarded-Proto`), lasting 30 days from its login (the
  cookie's `Max-Age` too). The sessions outlive a restart: they are kept in the core's own store,
  `<data>/core/web-sessions.json` (written atomically), as the SHA-256 of each token, never the
  token, beside a salted scrypt fingerprint of the password, never the password. A changed
  `web_ui_password` ends every session at the next start; **Log out** ends that session alone;
  expired ones are pruned. `GET /api/session` also gives the process's `boot` id, by which the page
  tells a restarted instance from the one before. Five failed logins from one address within 15
  minutes, and that address waits; behind a proxy every visitor shares the proxy's address, so the
  limit is the whole instance's.

A POST, a PUT or a DELETE must carry JSON, or no body at all (a bare `POST /api/restart`), and come
from the UI's own origin; the 403 that refuses one says which it missed. Every response carries a
strict Content Security Policy and refuses to be framed.

The app is tested with Vitest on happy-dom and Testing Library, against a fake of the API
(`test/fake-api.ts`; a fake of the editor's routes in `test/fake-core.ts`, on a made-up instance in
`test/graph-view.ts`; and what React Flow needs of a browser in `test/react-flow.ts`);
`src/ui/main.tsx`, which only mounts it, is left out of coverage.

The UI publishes no port of its own on the host: put it behind a reverse proxy with HTTPS (and, if
you like, the proxy's own authentication in front of this login).
