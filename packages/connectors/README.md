# @megabottron1999/connectors

The networks, each a connector plugin bound to one account, which holds its secrets and gives the
other plugins a handle:

- `irc`: an IRC channel through a ZNC bouncer, with its flood limits, and a health endpoint;
- `telegram-bot`: a Telegram bot (grammY), and the owner's chat surface: the owner's commands, cards
  and buttons in the owner's chat, and the plugins' commands its `commands` output's edges serve
  (docs/bot-os.md D109), each answered and listed in the menus of the chats its edge names alone
  (one with `menuIn: 'private'` in private chats' menus alone, never a group's, though answered
  there: docs/bot-os.md D242; an entry that would cost Telegram's refusal of the whole menu, over a
  menu entry's limits or past its 100th command, left out of it and logged with its node and why,
  the rest set: docs/bot-os.md D244), each throttled as its edge says (`userIntervalS`,
  `chatIntervalS`, docs/bot-os.md D252: by default once every 2 s to one person and once a second in
  one group, 0 for none; the owner's chat never), and an alias Telegram does not mark as a command
  (`/benvenutə`, any letter but Latin ones) read from the plain text all the same (docs/bot-os.md
  D162; in a group, only with its privacy mode off or as an admin); an answer, a text or a photo,
  may carry buttons, and a tap on one redraws the message tapped by what it is (docs/bot-os.md
  D236): a text message's text (`editMessageText`); a photo message's picture, caption and buttons
  at once for a photo (`editMessageMedia`, with the new picture's id, but in the owner's chat, whose
  switchboard gives none), or its caption alone for a text, the picture kept (`editMessageCaption`;
  in the owner's chat, the switchboard's edit with the picture it has), a text over 1024 characters
  refused before sending; a photo answering a tap on a text message is refused unless it says
  `keep`, which sends it as a new message; an answer to a tap that says `remove` deletes the message
  tapped instead, sending nothing (docs/bot-os.md D238: `deleteMessage`, in the owner's chat the
  switchboard's `delete`; refused on an answer to no tap, and with `keep`; a message Telegram can no
  longer delete, gone or too old, logged and no failure); it reports nothing on its own
  (docs/bot-os.md D94), and sends the buttons of an `owner-notice` message to the owner's chat
  through the surface, so that a tap runs the owner's command; its gate (docs/bot-os.md D128,
  `telegram-gate.ts`) says where and for whom it works, each list picked among its chats: `groups`,
  any group it is added to (but those in `blockGroups`) or only those in `onlyGroups`, a group it
  does not work in hearing nothing, no command answered there and no message read; `people`, anyone
  (but those in `blockPeople`) or only those in `onlyPeople`, its owner always, in groups and
  private chats alike, a person's commands and taps dropped (what they say still read); each command
  dropped before any plugin sees it, recorded (`telegram-bot.denied`) and counted in its node's
  view, silent unless `denyReply` sets one line for people; each group's menu set in its chat scope,
  as its commands edges name it, but in a group it does not work in; its `home` (docs/bot-os.md
  D105), the command of the owner's main card, puts a button back to it (`homeLabel`) at the foot of
  the core's own cards;
- `telegram-user`: a Telegram user account (GramJS), reading and sending in the chats it monitors
  (every chat, until its `chats` config ticks some);

Each lists its surfaces, the chats it can see, for the editor to pick from (`surfaces`,
docs/bot-os.md D63): `telegram-user` its dialogs active in the last 7 days from every folder but the
archive (and those its `chats` config lists), monitored or not, latest first, and a search finds any
of them, archived or inactive, whatever its kind or the owner's folder, but its own chat (Saved
Messages), `telegram-bot` the chats it has seen (kept in its store), one looked up by id, and the
people it saw in its groups (in memory only, for its lists of people, D100, D128), `irc` its
channel. What was said while the instance was down comes marked `missed` from `telegram-bot`
(Telegram keeps a bot's updates for a day) and from `telegram-user`, which at each connection
fetches back the chats its running readers read, back to what it has accounted for in each (kept in
its store, `last-seen` and `seen-above`), at most 1000 a chat (D62). Each message reaches the
readers once, across live delivery, the catch-up and restarts, and a gap whose fetch failed is
fetched again until it is filled; `telegram-bot` keeps the last message it delivered in each chat,
against Telegram's deliveries again (D66). Each manifest says which chats its node monitors
(`monitors`, D89): the Telegram ones their `chats` (unset: every chat), `irc` its `channel`; the
graph's check warns of a chat-in edge reading a chat its connector does not monitor. A Telegram chat
has an id and may have a `@username` (D90): both connectors give a message's other names as its
`aliases`, so an edge, a reaction or a config naming the chat either way hears it, and tell the
check every name of a chat they have seen (`chatNames`), so that it warns of neither form of the
same chat. Since a private chat may so be delivered under its id, both say whether a message's chat
is private (`private`). The three chat connectors' configs give their account's queue its default
interval between two queued sends of a command in one chat (`commandIntervalS`, 0 by default, D73),
where a chat-out edge names none, and its send-queue watchdog's threshold (`unansweredAt`, 10 by
default, 0 for never; `unansweredAtBy` per command, D93): how many sends of one command, by one
actor, to one chat, may go with no event read from that chat before the actor is stopped. A
message's file comes as its `document` (D82): both Telegram connectors download a text file of at
most 256 KiB, in UTF-8, and give its text beside the caption; any other file, its name, type and
size only. The catch-up downloads it as live. A message the Telegram connectors catch up on is
`missed`, and played back (`playback`: history, which nothing acts on) only once older than their
config's `liveGraceS` (120 s by default, D83), so that a quick restart costs nothing. A message
edited (`telegram-user`, D144: a bot's menu that its buttons change) comes as the message it now
reads, with when it was edited (`edited`), live only and once per edit, to the plugins that ask for
edits (`onEdit`) alone: none hears it as a message. The catch-up gives each message as it now reads,
and no edit made while the instance was down. A deletion (`telegram-user`, D158: a supergroup's or a
channel's) comes as its chat and the deleted ids, live only, to the plugins that ask for deletions
(`onDelete`) alone; a basic group's or a private chat's, which name no chat, are not passed on. Both
Telegram connectors give a message's sender by their stable id (`senderId`, D167: the Bot API's
decimal form, a user's or a bot's id, `-100…` for a chat that sent it, live, edited and caught up
alike) and their username (`senderUsername`, none without one), the account's own id (`selfId()`), a
people directory of everyone they read a message of, kept in their store (`person`, `onRename`,
D167, D168), the sender's display name (`senderName`: a user's first and last names, a chat's title
when a chat sent it) and whether the sender is a bot (`senderBot`, D159). `irc` gives the nick as
`senderUsername`, and no id, display name or bot. Both say what a message carries besides its text
(`media`, D161): a photo, a sticker and its emoji, a GIF, a video, a video note, a voice note, an
audio's performer and title, a file, a poll's question and answers, a location, a venue's title, a
contact's name (never a number or coordinates), a die and its emoji, a game, a story, a link's
preview (`preview`, D250: its URL, and for `telegram-user` its title and whether it has a picture;
the Bot API tells one only through `link_preview_options`, never its picture); described, never
downloaded, its caption the text (`''` without one), so `telegram-bot` passes on a sticker or a
photo without a caption too. Both say where a forward came from (`forward`, D230): its kind (`user`,
`hidden_user`, `chat`, `channel`), the original's time and its sender's id; `telegram-bot` gives the
Bot API's `forward_origin` whole (the sender's username, name, whether it is a bot, a channel post's
id and signature), `telegram-user` MTProto's forward header, which names the sender by id alone (a
hidden user's name, a channel post's id and signature too). `irc` has no forwards. A bot's message
with inline buttons gives their labels, row by row (`buttons`, `telegram-user`, D145; `[]` when it
has none), and an edit gives them as they now are. Both Telegram connectors send photos through the
outbox (`deliverPhoto`, D150), with a caption, plain, Markdown or Telegram HTML (D164), in reply to
a message: `telegram-bot` with the Bot API's `sendPhoto`, answering the photo's `file_id`;
`telegram-user` with GramJS's `sendFile`, answering `<id>:<access hash>:<file reference>`; each
sends one again by the id it gave. `irc` sends none, and the outbox refuses them with why. Both
react to a message through the outbox (`react`, D231; to a message a node read, through its chat-in
handle, D232), with one emoji or none to clear the account's reaction: `telegram-bot` with the Bot
API's `setMessageReaction`, which lets a bot use only Telegram's standard reaction emoji (a chat may
allow fewer); `telegram-user` with MTProto's `messages.sendReaction`, in a chat it monitors. Both
send a node's text or photo reply to a message it read (its chat-in handle's `reply`, D233, D251) as
a Telegram reply to that message; `irc`'s messages have no id, so the outbox refuses a reply to one
with why. For a conversation in a private chat (D237): `telegram-bot` sends a reply's buttons as its
inline keyboard in any chat, a photo reply's too (D251), each carrying its command, a tap running it
where a commands edge serves it (`telegram-user`, whose messages carry no buttons, refuses such a
reply); it removes the buttons of a message a node sent (`editMessageReplyMarkup`, a message with
none already no failure); it edits such a message's text, or a photo's caption (D239:
`editMessageText`, `editMessageCaption`, its buttons in `reply_markup` as the core gives them, those
the node named or else those it had, Markdown as Telegram HTML and plain again if Telegram cannot
parse it; in the owner's chat through its switchboard's `edit`, a photo's caption with the picture
the core knows, or else `editMessageCaption` and then the buttons through the switchboard; a message
as it already is, or that Telegram no longer has, no failure, the latter logged), and replaces a
photo message's picture with its caption (D240: one `editMessageMedia`, `replacesPhotos`, answering
the new picture's id; in the owner's chat, the switchboard's `edit` with `photo`, which gives none),
which `telegram-user` and `irc` cannot, the outbox refusing with why; it deletes a message a node
sent in a private chat, with no tap (D254: the Bot API's `deleteMessage`, in the owner's chat the
switchboard's `delete`; a chat private by its positive id, `isPrivate`; a message Telegram can no
longer delete, gone or past its 48 hours, logged and no failure), which `telegram-user` and `irc`
cannot, the outbox refusing with why, and a chat that is not private too; and both hold a person's
next message in a private chat for a node (`hold`), which then reaches that node alone: on
`telegram-bot` after its gate and before its switchboard and every command, the owner's controls
included, taps never held. Its answers resolve with their messages' ids, a photo answer with
`{ message, photo }` (D237). An emoji the chat does not allow comes back as Telegram's
`REACTION_INVALID`, a failed send the outbox reports and never retries. `irc` has no reactions, and
the outbox refuses one with why. Both fetch a message's photo on demand (D151), for a plugin an edge
binds to their node's interface (`actions.photo`, answering a `MediaResult`, D153: its `media`, the
largest size, at most 10 MiB; `null` for none; else why not): `telegram-user` fetches the message by
its id (GramJS's `getMessages`, `downloadMedia` with the largest size's type, D243), or, without a
photo of its own, its link preview's picture (D250: Telegram's copy, the URL never fetched), waiting
up to 30 s for its connection when asked while it connects; `telegram-bot`, which the Bot API lets
fetch no message by its id, only the photos of the messages it heard or sent, the latest 1000 kept
by their `file_id` in its store. Both fetch a message's file the same way (D255, `actions.file`: any
document, audio, voice note, video, animation or sticker, whole, with its name, type and size; else
why not, with a reason): `telegram-user` by the message's id, whatever the file's size;
`telegram-bot` the latest 1000 files it heard or sent, each at most the 20 MB the Bot API lets a bot
download.

- `anthropic`: the Claude API (the Anthropic SDK), whose jobs the plugins bound to it submit, with
  structured output by a zod schema, and images the model sees before the prompt's text (each a
  `Media`, D153: JPEG, PNG, GIF or WebP, within the API's limits, checked before the call:
  docs/bot-os.md D152). A model connector (docs/bot-os.md D117): it logs each call itself
  (`anthropic.call`: the calling node, the model, the tokens, the cost in USD from its price table,
  Anthropic's published prices kept in its code so that a release updates them, a model of no price
  logged as unknown), and keeps its last 30 days by node and model in its store (the last 24 hours
  by the hour, the days before by the day; its `status` read says the last 24 hours, 7 days and 30
  days, D184) (`spend.ts`, which another model connector can reuse), shown on its card, its panel,
  and its view (`anthropicViewPlugin`, `anthropic-view`, **Claude API**, its input `connector` bound
  to it; its page until 0.1.80, docs/bot-os.md D177). Its jobs (`anthropic-jobs.ts`, docs/bot-os.md
  D207): `submit` answers a job id at once (an idempotency `key`, a `priority`, a `for`), the job
  kept in its store across a restart (one whose request was out then fails `interrupted`, never sent
  twice), its end published (`anthropic.done`, `anthropic.failed`), its answer read by `job`, or
  waited for by `wait` (a promise that rejects as the connector stops, D209); `jobs` reads the
  queue. When a job starts is the connector's (`anthropic-flow.ts`, docs/bot-os.md D211): the
  owner's hold (`hold`, kept), a cost cap over a rolling 24 hours (`capUsd`, off by default) and a
  parallel limit (`parallel`, 4), the highest priority first, then the oldest; `flow` reads them,
  and its view shows the queue. A module imports `anthropic.ts` alone, which re-exports `PRIORITY`
  (`anthropic-flow.ts`) and `RESTARTING` (`anthropic-jobs.ts`); every error of the job API carries a
  stable `code` (`JobError`, a failed job's `code`, docs/bot-os.md D213), the core's job errors,
  which `anthropic.ts` re-exports. `ask`, which held its caller for as long as the model took, is
  gone (docs/bot-os.md D210): a module still bound to it is refused at load, told what replaces it.

None takes a Docker secret (docs/bot-os.md D189): each logs in from its node's panel. The `irc`
connector takes its ZNC user's password there (`irc-login.ts`): checked by logging in to ZNC
(`checkZncLogin`, its welcome or its refusal), kept in its store (`login`), and without it runs
needing a login. The Claude API connector takes its key from its node's panel (`anthropic-login.ts`,
docs/bot-os.md D185): a key pasted under a name, checked with the API and saved in the keyring the
`anthropic` nodes share (`ctx.secrets.shared`), or one saved already, picked by its name; its node
keeps the name, and without one runs needing a login, its jobs failing so. The two Telegram
connectors take none: they log in from their node's panel (docs/bot-os.md D116, D118):
`bot-login.ts` takes a bot's token (checked with `getMe`), `user-login.ts` an account's API id and
hash, then a QR code or the phone, the code (which it can have resent, docs/bot-os.md D126) and the
2FA password; each keeps what it gets in its store (`login`), its only place, and without it runs
needing a login (`LoginNeeded`). A bot or an account is one node's: the login refuses a bot token or
an account another node of the plugin holds, naming it (docs/bot-os.md D121).

For a module's tests (docs/bot-os.md D241, docs/bot-os-api.md §4.10), `test/telegram-chat.ts`
(`@megabottron1999/connectors/test/telegram-chat.ts`, a test helper: production code never imports
it) is a Telegram chat simulator: the plugins under test run on the dev kit's core beside a real
`telegram-bot` node, whose Bot API alone is simulated, a grammY transformer answering each call from
a model of the bot's private chats and refusing what Telegram refuses; people type, tap any button
they can see and forward (a text with a link preview too, D250), the test moves the clock, restarts
the instance (the stores on disk kept, the memory lost), fails or delays a call, and reads the
messages, their buttons and every call.
