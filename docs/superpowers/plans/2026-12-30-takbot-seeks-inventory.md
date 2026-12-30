# Inventory for the seeks plan

A read-only survey of takBot (`mirror` at `efdafc4`) and of PTN Ninja's `online`
branch while plan 5 was still being built. Line numbers will have moved: match
by name. Nothing here is a decision; the plan beside this file decides.

---

# Survey: takBot-mirror (branch `mirror`, HEAD efdafc4, clean tree) and PTN-Ninja-online

Nothing was changed and no tests were run. No key or config file was opened. Bot paths are relative to `/home/gruppler/Projects/takBot-mirror/`, web paths to `/home/gruppler/Projects/PTN-Ninja-online/`.
The approved design is at `/home/gruppler/Projects/PTN-Ninja-online/docs/superpowers/specs/2026-12-30-takbot-seeks-design.md` (untracked). I cite it as "spec".

## 0. Traps that affect the plan

Items marked (inferred) come from reading the code, not from running it.

1. **No start message lists the options.** The spec says the seek lists them "in the wording `/tak`'s own start message uses". The first post is only `Your turn 1, <@id>.\nType a valid move in [PTN](…) to play.` (util.js:688). `/info` prints raw `JSON.stringify(gameData)` (commands/info.js:14). An options-summary helper has to be written.
2. **`sendMessage(…, ephemeral=true)` goes public once an interaction is deferred** (util.js:1134-1147). `isReply = msg.reply && !msg.replied && !msg.deferred`; otherwise it does `channel.send`. A button press must be acknowledged first, so its refusals need `followUp({ephemeral:true})`, or a remote-shaped msg whose `rejection` is read back.
3. **`gameEvents` "changed" on the home channel finishes requests early** (inferred). `act()`'s listener matches only `channelId === msg.channelId` and accepts any `kind` (requests.js:302-310). Don't announce seek changes through `emitGameChanged`; use a separate event name.
4. **The normal `newGame` never uses that early-finish path.** The event carries the new thread's id, not home's. The request finishes when `startGame` returns, after thread creation, member adds and up to 2 s of `prepareMirror`. The early path does fire when the game starts in an existing game channel, which is the "same thread" case.
5. **`STARTED = "started a game from PTN Ninja."` is hard-coded** (tak.js:22) for every `isRemote` msg. Starting a button-joined seek with a remote msg would mislabel it.
6. **`remotePost` doesn't ping the next player if they are `msg.author`** (util.js:236-237). With the poster as msg author, a poster who moves first is not pinged. Spec goal 6 wants the poster pinged.
7. **Names differ by route.** `/tak` uses `getUser("opponent")`, a User, so `displayName` is the global name. The request route passes a GuildMember, so it is the server nickname. `msg.member` is always a member.
8. **Validation is inline in `startGame`**, mixed with building gameData (tak.js:316-438). "The checks a challenge runs run first" means extracting it, including the `drawBoard` check.
9. **`newGame`'s `gameId` is null today, on both sides.** The rules require `gameId == null` (firestore.rules:196-198). `rules.test.js:671` lists a newGame with `gameId: "g1"` among its cases. The bot's `isValid` skips `gameId` for newGame. `findPlace` and the `line` key ignore it.
10. **`isCurrent` only accepts the channel's current game.** Naming an older finished game gives "Game unavailable". The spec wants a thread that is gone to fall back to home, and a thread with another running game to get the existing "game in progress" reason. Both need new branches in `findPlace`/`carryOut`.
11. **`theme` and `blind` are not in `GAME_PARAMS`**, so they are silently dropped from newGame requests (test at mirror-requests.test.js:428-456).
12. **Two join routes share no lock.** The button and `joinSeek` arrive separately; the per-channel lines in requests.js cover requests only. First-wins needs one synchronous in-memory claim in the shared seek module.
13. **A file in `data/` is tolerated.** bot.js:52-56 skips entries with no `timers` dir, `findGames` ignores ENOTDIR, and `isScratchboardOff` uses `existsSync`. `data/` is gitignored; deploys use git checkout. A root-level file would need its own .gitignore line.
14. `client.user` is absent from the default fake client in mirror-requests.test.js; `chatSetup` adds it.

## 1. `commands/tak.js` (516 lines)

**Constants**

- `STARTED` :22
- `GUILD_LOOKUP_CAP_MS = 2000` :25
- `BOT_OPPONENT_MESSAGE = "Sorry, I don't know how to play yet. I just facilitate games. Challenge someone else!"` :27
- `MAX_PIECES = 100`, `MAX_TPS_LENGTH = 1000`, `PARAM_CHECKS`, `invalidOption(params)` (returns the option's name), all above :75

**Options.** Description: "Begin a game of Tak against the specified opponent."

- `opponent` (User) is the only one with `.setRequired(true)` (:80-85)
- `size` int 3-8
- `komi` number, ±4.5 in 0.5 steps
- `color` int: 1 White, 2 Black
- `tps` string
- `opening`: swap / no-swap / no-edge swap / double black stack
- `caps`, `flats`, `caps1`, `flats1`, `caps2`, `flats2` int (caps min 0, flats min 3, max 100)
- `inactive-interval`: 864e5, 1728e5, 2592e5, 6048e5, -1
- `theme` string, autocomplete
- `highlight`: squares/pieces/both/none
- booleans: `flat-counts`, `stack-counts`, `road-connections`, `scratchboard`, `blind`

**`async execute(interaction, client)`** :242. Checks in order, all ephemeral:

1. no opponent: `"Invalid opponent"`
2. `isGameOngoing`: `"There's a game in progress!"`
3. opponent is takBot: `BOT_OPPONENT_MESSAGE`

Then `return startGame(interaction, opponent, {color, tps, size, komi, opening, caps, flats, caps1, flats1, caps2, flats2, inactiveInterval, theme, flatCounts, stackCounts, showRoads, highlight, scratchboard, blind})`. Color int maps to "white"/"black"/undefined.

**`async function startGame(msg, opponent, params = {})`** :281, exported beside `data` and `execute`. In order:

| Line     | Step                                                                                                                                                                                       | Reply (all ephemeral)                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ |
| 285      | no opponent                                                                                                                                                                                | `Invalid opponent`                                     |
| 287      | `msg.isRemote` and opponent is a bot                                                                                                                                                       | `BOT_OPPONENT_MESSAGE`                                 |
| 294      | `isGameOngoing(msg)`                                                                                                                                                                       | `There's a game in progress!`                          |
| 302      | seats: `{white:1,black:2}[params.color] \|\| 1+Math.round(Math.random())`; seat holder is `msg.member`                                                                                     |                                                        |
| 319      | tps not a string / too long / `x\d{2,}`                                                                                                                                                    | `Invalid TPS notation`                                 |
| 330      | parse error                                                                                                                                                                                | `tpsParsed.error`                                      |
| 334, 341 | size outside 3-8 or not whole (default 6)                                                                                                                                                  | `Invalid board size.`                                  |
| 348      | komi outside ±4.5                                                                                                                                                                          | `Invalid komi.`                                        |
| 354      | opening                                                                                                                                                                                    | `Invalid opening.`                                     |
| 363      | `invalidOption(params)`                                                                                                                                                                    | `Invalid ${name}.`                                     |
| 376      | `parseTheme` throws                                                                                                                                                                        | `Invalid theme`                                        |
| 387      | `getBoardPrefs(given, isGameChannel(msg) ? getGameData(msg) : null)`                                                                                                                       |                                                        |
| 398      | builds `gameData` {player1Id, player2Id, player1, player2, size, komi, opening, inactiveInterval, initialTPS?, moveNumber?, turnMarker?, counts?, prefs, scratchboard:false?, blind:true?} |                                                        |
| 430      | `drawBoard` throws                                                                                                                                                                         | `Something went wrong when I tried to draw the board.` |
| 442-462  | **not** a game channel: make a thread                                                                                                                                                      | `I wasn't able to create a new channel.`               |
| 465      | is a game channel: `msg.channel.setName(channelName)`, not awaited                                                                                                                         |                                                        |

**Thread creation** (:445-458)

- `msg.channel.threads.create({name: "${player1}-🆚-${player2}"})`
- `if (msg.isRemote) msg.madeThread = true`
- `destination = {channel}`. **`msg.channel` is unchanged** (still the original channel).
- posts `<#threadId>` through `remotePost`/`sendMessage(msg, …)` in the original channel
- `channel.members.add(player1.id)`, then player2

**Then** (:469-497)

- `gameData.gameId = createPtnFile(gameData)`
- `saveGameData(destination, {tps: canvas.id, gameData})`
- `setTheme` if a theme was given
- `emitGameChanged(destination.channel.id, "start", gameId)`
- `clearDeleteTimer(msg)`; `setInactiveTimer(destination, gameData, canvas)`
- `await prepareMirror(channelId)` (:501, capped at 2 s)
- first post: `withLiveLink(getTurnMessage(gameData, canvas), channelId, gameId)`, then `remotePost(msg, message, nextPlayerId, STARTED)`, then `sendPngToDiscord(destination, canvas, content, options)`, not awaited

Returns nothing on success. Remote callers get `msg.result = {gameId, channelId}`; the caller can't tell success from refusal except through `msg.rejection`.

**Remote message** (`remote.js`)

- `createRemoteMessage({ channel, member })` returns `{isRemote: true, channel, channelId, author: member, member, user: member.user, rejection: null, result: {}, madeThread: false}`. No `reply`, no `guild`.
- `async runRemote(action, msg)` returns `{ok:true, ...msg.result}`, `{ok:false, error: msg.rejection}`, or `{ok:false, error:"Something went wrong."}` on a throw.

## 2. `bot.js`

- discord.js `^14.15.2` in package.json; **14.28.1** locked and installed.
- Client: `util.createClient()` (util.js:187). Intents Guilds, GuildMessages, MessageContent. Partials Message, Channel. No GuildMembers intent. `util.js` keeps a module-level `client`, used by `setTimer`.
- Commands load from `commands/*.js` with `data` and `execute` (:23-38).
- ClientReady #1 (:42) restores timers and returns early if `data/` is missing.
- ClientReady #2 (:72) calls `require("./mirror/index").start(client)` in try/catch. The return value is discarded, so **`stop()` is never called in production**.
- InteractionCreate (:80-122):
  - `isAutocomplete()`: only `theme`
  - `isChatInputCommand()`: `command.execute(interaction, client)`. On error, `"There was an error while executing this command!"`, ephemeral, by `followUp` if replied/deferred, else `reply`.
  - everything else is ignored
- MessageCreate (:124): `!tak`/`!rng` get "Please use my new slash commands!"; `validPly(message)` goes to `handleMove(msg, message)`.
- ChannelDelete and ThreadDelete call `removeChannelFolder`. Also Error, Warn, RateLimit, `unhandledRejection`.
- **No MessageDelete handler in bot.js**; the mirror attaches one only when chat is on.
- **No buttons or components anywhere** (ButtonBuilder, ActionRowBuilder, isButton, customId, components: no hits outside node_modules and TPS-Ninja).

## 3. `util.js`, `paths.js`, `events.js`

- `remotePost(msg, text, nextPlayerId, did)` :231. Not remote: `{content: text}`. Remote: `{content: "<@author> ${did} ${text}", allowedMentions: {users: [next] or []}}`.
- `async sendMessage(msg, content, ephemeral = false, options)` :1128. Remote + ephemeral sets `msg.rejection` (first wins) and sends nothing. Over 2000 characters is replaced by an apology. Only `options.allowedMentions` triggers passing options, and only on `channel.send`, not on `reply`. Errors are logged; returns undefined.
- `async sendPngToDiscord(msg, canvas, message, extra)` :1100. No attachment if `canvas.blind`. Uses `msg.reply` + `fetchReply` if `isInteraction(msg)` (has `fetchReply`, so a button interaction counts too), else `channel.send`.
- `isGameOngoing(msg)` :755: `data/<ch>/tps` exists.
- `isGameChannel(msg)` :745: `data/<ch>/meta/game.json` exists.
- `getGameData(msg)` :447: undefined if none; derives tps, hl, turnMarker, moveNumber.
- `saveGameData(msg, {gameData, tps, ply})` :478.
- `isPlayer(playerId, gameData)` :538.
- These accept `{channelId}` or `{channel}`.
- `setDeleteTimer(msg)` :1037: `DELETE_TIMER_MS = 864e5` (24 h). Posts `` This channel will self-destruct <t:…:R> unless a new game is started (e.g. via `/rematch`). `` When due, `handleDelete({channel}, playerId)` :923 **deletes the Discord channel/thread** unless a game is ongoing. `removeChannelFolder(channel)` :911 then deletes the data dir and emits `channelDeleted`; the PTN goes only if the game was ongoing.
- `clearDeleteTimer(msg)` :1056.
- `setInactiveTimer(msg, gameData, canvas)` :1060: interval `gameData.inactiveInterval` or 24 h; negative disables. `clearInactiveTimer(msg)` :1078.
- `async setTimer(timer, channelId)` :962: types delete, inactive, reminder. Persisted by the non-exported `createTimer`/`clearTimer`.
- Text helpers: `getTurnMessage(gameData, canvas, ply = gameData.hl, comments)` :688; `withLiveLink(message, channelId, gameId)` :442; `liveLink(channelId, gameId)` :432; `getBoardPrefs(given, previous)` :545. **No options-summary helper.**
- `paths.js`: `setRoot(dir)`, `getRoot()`, `channelDir(channelId)` = `<root>/data/<id>`, `ptnFile(gameId)` = `<root>/ptn/<id>.ptn`, `resultsFile()` = `<root>/results.db`.
- Channel layout: `meta/game.json`, `meta/theme`, `meta/discord.json`, `meta/chat.json`, `tps/*.tps`, `timers/{delete,inactive}.json`, `timers/reminder.<ts>.json`.
- Game id: `Date.now() + 2 random bytes hex`.
- `events.js`: `gameEvents` (EventEmitter), `emitGameChanged(channelId, kind, gameId)` emits `"changed"` `{channelId, kind, gameId}`. Kinds: start, move, undo, drawOffer, end, rematch, cancel, channelDeleted.

## 4. `mirror/requests.js`

Exports `{ createHandler, MAX_AGE_MS }`.
`createHandler({ store, config, client, chat, onError = console.error, now = Date.now })` returns `async handle(request)` with `handle.stop`.

**Limits:** MAX_AGE_MS 5 min · MAX_IN_FLIGHT 5 per account · NEW_GAME_GAP_MS 30 s · 5 chats / 15 s · MAX_AT_ONCE 8 places overall · MAX_PLY_LENGTH 500 · MAX_TEXT_LENGTH 2000.

**`GAME_PARAMS`** :43: color, size, komi, opening, tps, caps, flats, caps1, flats1, caps2, flats2, inactiveInterval, flatCounts, stackCounts, showRoads, highlight, scratchboard.

**`PAYLOADS`** (:67) / **`ACTIONS`** (:93)

| type               | payload                                                                         | action                                                                                                          |
| ------------------ | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| move               | ply string ≤500, integer plyIndex                                               | `util.handleMove(msg, ply)`                                                                                     |
| undo, draw, resign | integer plyIndex                                                                | `<cmd>.execute(msg)`                                                                                            |
| rematch            | anything                                                                        | `rematch.execute(msg)`                                                                                          |
| chat               | trimmed text 1-2000                                                             | not in ACTIONS; `say()`                                                                                         |
| newGame            | `isId(opponentId)` (`/^\d+$/`), each GAME_PARAM null or a string/number/boolean | `newGame(msg, payload, opponent)`: copies GAME_PARAMS, drops color "random", `startGame(msg, opponent, params)` |

`isValid({type, gameId, payload})` :109: every type except newGame needs a non-empty string gameId. Unknown payload keys are ignored.

**Order of checks**

1. `handle` :425: `places.toClaim()`, then `store.claimRequest(id)`. False: silently left alone.
2. `admit(request, finish, whenFinished)` :356:
   - tooLarge: `Invalid request`
   - `Expired`
   - `!isValid`: `Invalid request`
   - `store.linkedUid(discordId) !== uid`: `Not your Discord account`
   - `limits.admit`: `You're starting games too quickly. Try again in a moment.` or `Too many requests at once. Try again in a moment.`
   - `findPlace` null: `Game unavailable`
3. Queue: `inTurn(type === "newGame" ? "newGame" : "game <id>")`, then `inTurn("channel <channelId>")`, then `places.toCarryOut()`. All newGames share one line.
4. `carryOut(request, {guildId, channelId, channel}, finish)` :380:
   - `Expired` again
   - `Not in the server` (force-fetched member)
   - newGame: `Opponent not in the server`
   - chat with no parent: `Chat unavailable`
   - _no awaits from here on_
   - not newGame and `!isCurrent`: `Game unavailable`
   - chat: `mayPost` false gives `Not allowed to post`; `say()` can give `Chat unavailable` or `Slow down`
   - AT_PLY types: `Out of sync`
   - `createRemoteMessage({channel, member})`, then `act()`
5. `act(request, msg, opponent, finish)` :300: `msg.rejection` becomes the reason; a throw gives `Something went wrong.`

`Interrupted` comes from mirror/index.js:197.

**`findPlace({type, gameId})`** :267

- newGame: first entry of `config.guilds` with a `homeChannelId`; the fetched channel's `guildId` must match.
- others: `store.gameChannel(gameId)`, guild must be in config, channel must be fetchable, `isCurrent(channelId, gameId)`.
- Discord codes 10003, 10007, 10013, 50001 count as "not there" and are not reported.

**Result:** `finish("done", {result: {gameId, channelId}})` for start/rematch. `finish(status, outcome, madeThread)` calls `release(status === "done" || madeThread)`; that starts the 30 s gap for newGame.

**Rematch:** ordinary game request: place is the game's thread, must be current; `rematch.execute(msg)` swaps seats, same thread. Its refusals: `I couldn't find a previous game in this channel.`, `There's still a game in progress!`, `Only the previous players can rematch.`

**`mayPost(channel, member)`** :122: false if `member.isCommunicationDisabled()`; needs ViewChannel plus SendMessages (or SendMessagesInThreads). Reusable for the joinSeek visibility check, though the spec asks only for "can view".

**Status values:** `pending` → `handling` (claim) → `done` | `rejected`. Finish writes `{status, reason, result, handledAt}`.

## 5. Mirror modules

**`mirror/store.js`**: `openStore(config)`. `P` = collectionPrefix.

| Method                                                                                                                   | Path                                                     |
| ------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- |
| `collection` (string)                                                                                                    | `PgamesPublic`                                           |
| `writeGame(gameId, {game, root})`                                                                                        | `PgamesPublic/{id}` + `/branches/root`                   |
| `writeGameKeepingPlayers(gameId, {game, root})`, `importGame(…)`                                                         | same                                                     |
| `markChannelGone(channelId)`                                                                                             | sets `discord.exists` false                              |
| `setNextGame(channelId, gameId)`                                                                                         | sets `discord.nextGameId` on the channel's others        |
| `channelGames(channelId)`                                                                                                | `[{gameId, createdAt}]`                                  |
| `ongoingGames()`                                                                                                         | `[{gameId, channelId, guildId}]`                         |
| `writeProfile(discordId, profile)`                                                                                       | `Pprofiles/{id}`, merge, adds `updatedAt`                |
| `deleteGame(gameId)`                                                                                                     | the game, its root, its chat                             |
| `writeChat(id, message)`, `createChat(id, message)`, `editChat(id, {text, editedAt})`, `deleteChat(ids)`                 | `Pchat/{id}`                                             |
| `watchRequests(onRequest, onError)`                                                                                      | `Prequests` where status == pending; returns unsubscribe |
| `claimRequest(id)`, `finishRequest(id, {status, reason, result})`, `interruptedRequests()`, `deleteRequestsBefore(date)` | `Prequests`                                              |
| `linkedUid(discordId)`                                                                                                   | `discordLinks/{id}`, **no prefix**                       |
| `gameChannel(gameId)`                                                                                                    | `{channelId, guildId}` or null if `!discord.exists`      |

- No generic collection helper. The nearest patterns are the `requests()`/`chat()` closures (:90-92) and the private `deleteAll(query)` (:101).
- Undefined fields are dropped (`ignoreUndefinedProperties`).
- The comment at :234 warns that `ref.create()` over REST never settles when the document exists.
- `readRequest` caps: payload JSON 4000 characters, gameId 64.

**`mirror/config.js`**: `loadConfig(file)`; null if the file is missing; errors read `mirror.json: …`.

- `projectId`: required non-empty string
- `credentials`: checked in `openStore`, not here
- `collectionPrefix`: required, `/^[A-Za-z0-9_]*$/`
- `guilds`: `{}`; each `homeChannelId` optional, a digit string
- `appUrl`: null, or http(s); trailing slashes stripped
- `requests`: true, boolean · `chat`: true, boolean
- A new `seeks` switch also touches `mirror.json.template` and test/mirror-config.test.js :26, :33 (exact deepStrictEqual of defaults) and :117. Direct-`start()` tests skip `loadConfig`, so test with `!== false`, as `chat`/`requests` do.

**`mirror/index.js`**

- `start(client, {config, store, log, onError, setTimeout} = {})` :234. Null if no config or it is unusable.
- Returns `{chat, stop(), async idle()}`.
- Sets `lookUpChannel`, `setLiveLink`, client listeners (MessageCreate/Update/Delete/BulkDelete, chat only), `gameEvents.on("changed", changed)`, pushes `findGames`, runs `catchUp`, then `listen({store, config, client, chat, onError, setTimeout})` if requests are on.
- `listen` :139: rejects interrupted requests, then watches; retries after 60 s; tidies daily (3 days kept).
- `changed(change)` :292: `push({channelId, gameId})` (ignored without a gameId); start/rematch/end also call `onMovedOn(channelId)`, which queues `next:<channelId>`.
- `markNext(channelId)` :270: skips an ongoing blind game; otherwise `store.setNextGame`. **So a new game in a finished game's thread already gets `nextGameId` set on the old one.**
- `syncGame({store, config, client, onError, onMovedOn}, {channelId, gameId})` :30; `prepareChannel(channelId)` :133; `appLink` :120.
- Jobs go through `createQueue({run, delays, setTimeout, onError, maxKeys, onDrop})` (mirror/queue.js): `push(key, job)`, `idle()`; newest job per key, with retries. Reusable for seek documents.
- `mirror/discord.js`: `resolveDiscord(client, channelId, onError)` caches in `meta/discord.json`. **Returns null when the channel has no data folder**, so it can't be used for a seek in an ordinary channel; use `channel.guildId`.

**`mirror/build.js`**

- `buildGame({gameId, channelId, discord})` returns `{game, root}` or null (no PTN, hidden while ongoing, or ended with no result).
- `isHiddenWhileOngoing(gameData)` = `!!gameData.blind` :90.
- A blind game has no document until it ends; its first post has no live link.

**`mirror/profiles.js`**

- `sync({store, client, onError}, game)` writes `{name, avatar}` from `game.player1Id/player1`, `player2Id/player2`.
- Name is the game's display name. Avatar is `client.users.fetch(id).displayAvatarURL({size:128})` (the user's, not the server avatar). The store adds `updatedAt`.
- Written only for players of mirrored games, so a seek's poster may have no profile. Chat uses `member.displayName` and `member.displayAvatarURL({size:128})`.

## 6. Tests

Runner is `node:test`. `npm test` = `node --test test/*.test.js`. `npm run test:firestore` = emulator through `firebase-tools@13` (Java, network), running `test/firestore/*.test.js`. Node 18.19.1 is installed. `scripts/deploy.sh` runs `npm test` on the host, then `npm run deploy`, then a pm2 restart.

**`test/helpers.js` exports**

- `useTempRoot(t)`: temp data root; mocks `util.setTimer`
- `fakeMember(id, displayName)`: `{id, displayName, user:{id}}`
- `fakeChannel(id, name = "")`: `sent`, `createdThreads`, `addedMembers`, `deleted`, `send`, `setName`, `threads.create`, `members.add`, `delete`. No `guildId`, `isThread`, `permissionsFor`, `messages`; `send` drops `components` and its return has no `edit`.
- `discordMessage(channel, member, content, type = 0)`, `replyingMessage(channel, member, content)`
- `interaction(channel, member)`: slash only, no `deferUpdate`/`followUp`/`customId`/`message`
- `options(values)`, `async play(channel, plies)`, `seedGame(channel, overrides)`, `fakeUsers()`

No shared guild, client or store fake; each file builds its own:

- test/mirror-requests.test.js `setup(t, {seed, config, chat})` :32 returns root, channel, home, game, channels, members, memberFetches, client, store, finished, errors, handle, `request(type, payload, extra)`, asBob, clock. Also `assertRejected(world, request, reason)` :157, `newGame(world, extra)` :673, `chatSetup` :943 (permissions).
- test/mirror-sync.test.js `fakeStore(overrides)` :27, `fakeClient(fetch)` :57, `startMirror(t, options)` :73, `startListening(t, overrides)` :779.
- test/firestore/requests.test.js `setup(t)` :54, `startMirror` :85, `answered(id)` :98. It and requests-store.test.js open the emulator directly.

**Files**

| `test/` file                                                                                      | Covers                                         |
| ------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| boardname                                                                                         | image names                                    |
| draw, resign, undo, end, rematch, move                                                            | those commands                                 |
| events                                                                                            | announcements                                  |
| messages                                                                                          | message fakes and replies                      |
| noedgeswap                                                                                        | that opening                                   |
| remote                                                                                            | actions from remote messages                   |
| start                                                                                             | `startGame` remotely                           |
| tak                                                                                               | `/tak`                                         |
| mirror-build, -chat, -config, -import, -link, -profiles, -ptn, -queue, -requests, -sync, -webhook | the matching mirror module (link = live links) |
| firestore/store, chat-store, requests-store                                                       | store methods on the emulator                  |
| firestore/sync, chat, requests, import                                                            | whole mirror on the emulator                   |

**`/tak` coverage**

- tak.test.js: "/tak makes a thread, adds both players and posts the first board" :23; "…color 2 puts the starter second…" :49; "/tak refuses bad options with a private reply" :78 (**includes `opponent: null` → "Invalid opponent", which will change**); "…refused while a game is in progress" :103; "…finished game's channel reuses the channel" :114; "…thread can't be made, and leaves nothing" :130; "/tak shows each default beside its option" :218; TPS and piece-limit cases :273-374
- start.test.js: all 11, esp. :20, :90 (null opponent case), :163, :184, :198
- noedgeswap.test.js :32

**newGame request coverage**

- mirror-requests.test.js: invalid payloads :197-222 (**"no opponentId" → Invalid request will change**); no/gone/foreign home channel :283-301; :313, :322; bots :376; :428, :458, :466; rate limits :676, :691, :708, :903, :926
- firestore/requests.test.js: "a new game requested is started and mirrored" :136

## 7. Docs and registration

- README.md: permissions list :17-25; `## Mirror` :29 with options :33-39 (projectId, credentials, collectionPrefix, appUrl, guilds, chat, requests); profiles :41; chat :43-49; blind :51; tests :53; import :55; `### Requests` :57-77 (limits :61, chat :63-67, unanswered :69-73, Expired/Interrupted :75, permissions for starting :77).
- USAGE.md: "Use `/tak @opponent` to start a new game. Options:" :3, options :5-16, carry-over note :18, other commands :20-36. `/help` sends this file through `sendMessage`, which **replaces anything over 2000 characters with an apology**, so check the length when adding text.
- deploy-commands.js: registers globally with `rest.put(Routes.applicationCommands(clientId), {body})`. Making `opponent` optional needs `npm run deploy`; the deploy script does it.

## 8. Assumptions of two players

- `opponent` outside tak.js: only mirror/requests.js :82, :99-105, :300-315, :394-397, :420, and commands/draw.js :42-45 (`opponentId`, on a running game).
- Two known players once a game exists: util.js :262-263, :314-315, :539, :806-807; rematch.js :48-58; draw.js, resign.js, undo.js; build.js :97, :137-142. None matter if a seek is stored outside `game.json`.
- Self-play is allowed (draw.js:53).

## 9. Web app (another agent is editing; `src/store/online/actions.js` is dirty, so lines may move)

**`src/store/online/actions.js`**

- `REQUEST = async ({state}, {type, gameId = null, payload = {}, timeout = takbotTimeout()})` :559. Writes `{type, uid, discordId, gameId, payload, createdAt, status:"pending"}` in a transaction, follows it with `onSnapshot`. `done` resolves with **`current.result`**; `rejected` throws `Error(reason)`. After the timeout (15 s default) it withdraws the request: `"takBot unavailable"`, or `"takBot delayed"` if already claimed.
- `newGame` is sent by **`START_DISCORD_GAME`** :427 (there is no NEW_DISCORD_GAME): one at a time per store, `REQUEST({type:"newGame", gameId:null, payload, timeout: takbotTimeout(30000)})`, then `OPEN_DISCORD_GAME(result.gameId)`; toggles `SET_STARTING_DISCORD_GAME`. **With no opponent the result will carry a seek id, so this must branch.**
- `REMATCH(gameId = state.currentGame?.id)` :807: deduplicated per game, `REQUEST({type:"rematch", gameId, payload:{}})`, then `OPEN_DISCORD_GAME(result.gameId)`; errors notified and rethrown.
- `OPEN_DISCORD_GAME = async ({dispatch}, id)` :1236: polls `gamesPublic/{id}` every 1 s for up to 10 s (`"Game not arrived"`), then `OPEN_GAME({id, isPrivate:false, force:true})`.
- Notices to copy: `offerRematch` :840, `offerNextGame` :862.
- Getter `canRematch` (getters.js:186): isMirrored, hasEnded, discordUrl, discordSeat.
- Refusal wording: `error` block of `src/i18n/en-us/index.js` from :697, keyed by the reason string.

**`firestore.rules`**, helpers and block (:134-217):

```
function isShortString(value, max) {
  return value is string && value.size() <= max;
}
function hasPlyIndex(payload) {
  return payload.plyIndex is int && payload.plyIndex >= 0;
}
// What the app's New Game form sends, each value of its own type
function isNewGamePayload(p) {
  return p.keys().hasOnly(['opponentId', 'color', 'size', 'komi', 'opening',
      'tps', 'caps', 'flats', 'caps1', 'flats1', 'caps2', 'flats2',
      'inactiveInterval', 'flatCounts', 'stackCounts', 'showRoads',
      'highlight', 'scratchboard']) &&
    isShortString(p.get('opponentId', null), 32) &&
    isShortString(p.get('color', ''), 64) &&
    isShortString(p.get('opening', ''), 64) &&
    isShortString(p.get('highlight', ''), 64) &&
    isShortString(p.get('tps', ''), 1000) &&
    p.get('size', 0) is number &&
    p.get('komi', 0) is number &&
    p.get('caps', 0) is number &&
    p.get('flats', 0) is number &&
    p.get('caps1', 0) is number &&
    p.get('flats1', 0) is number &&
    p.get('caps2', 0) is number &&
    p.get('flats2', 0) is number &&
    p.get('inactiveInterval', 0) is number &&
    p.get('flatCounts', false) is bool &&
    p.get('stackCounts', false) is bool &&
    p.get('showRoads', false) is bool &&
    p.get('scratchboard', false) is bool;
}
// takBot holds pending requests in memory, so their size is bounded
function isValidPayload(type, p) {
  return type == 'newGame' ? isNewGamePayload(p)
    : type == 'move' ? p.keys().hasAll(['ply', 'plyIndex']) &&
      p.keys().hasOnly(['ply', 'plyIndex']) &&
      isShortString(p.ply, 500) && p.ply.size() > 0 && hasPlyIndex(p)
    : type == 'rematch' ? p.keys().hasOnly([])
    : type == 'chat' ? p.keys().hasOnly(['text']) &&
      isShortString(p.get('text', null), 2000) && p.text.size() > 0
    : p.keys().hasAll(['plyIndex']) && p.keys().hasOnly(['plyIndex']) &&
      hasPlyIndex(p);
}
function canCreateRequest() {
  let fields = ['type', 'uid', 'discordId', 'gameId', 'payload',
    'createdAt', 'status'];
  let data = incomingData();
  return isUser(data.uid) &&
    data.keys().hasAll(fields) &&
    data.keys().hasOnly(fields) &&
    data.discordId != null &&
    data.discordId == request.auth.token.get('discordId', null) &&
    data.type in ['move', 'undo', 'draw', 'resign', 'rematch', 'newGame',
      'chat'] &&
    data.status == 'pending' &&
    data.createdAt == request.time &&
    data.payload is map &&
    isValidPayload(data.type, data.payload) &&
    (data.type == 'newGame'
      ? data.gameId == null
      : isShortString(data.gameId, 64));
}
// Deleting a request cancels it, which is only possible before takBot
// takes it up
function canCancelRequest() {
  return isUser(existingData().uid) && existingData().status == 'pending';
}
match /requests/{id} {
  allow get: if isUser(existingData().uid);
  allow create: if canCreateRequest();
  allow delete: if canCancelRequest();
}
match /staging_requests/{id} { …the same three rules… }
```

- `opponentId` is required because its default is `null`, which fails `is string`.
- `joinSeek`/`cancelSeek` need the type list, a payload branch, and a decision on `gameId` (today every type but newGame needs a string).
- `seeks` and `staging_seeks` need their own blocks: the catch-all denies them. `chat` (:122-130) is the read-only model: `allow get, list: if canReadPublic(); allow write: if false;`.
- Rules tests: `functions/test/rules.test.js` :509, :636-671.

**`src/components/controls/ShareButton.vue`** :269-277

```js
if (this.$store.getters["online/canRematch"]) {
  actions.push({
    id: "rematch",
    label: this.$t("Rematch"),
    icon: "round",
    // (REMATCH shows why it failed)
    action: () => this.$store.dispatch("online/REMATCH").catch(() => {}),
  });
}
```

**`src/dialogs/AddGame.vue`** :539-587

```js
async startDiscordGame({ tags }) {
  if (!this.canStart || this.isStarting) {
    return;
  }
  const payload = { opponentId: this.opponentId, ...this.config };
  Object.entries(DISCORD_TAGS).forEach(([key, isNumber]) => {
    const value = String(tags[key] ?? "").trim();
    if (value) {
      payload[key] = isNumber ? Number(value) : value;
    }
  });
  this.size = tags.size;
  this.komi = tags.komi;

  try {
    await this.followDiscordStart(
      pick(payload, [
        "opponentId",
        "color",
        "inactiveInterval",
        "scratchboard",
        "showRoads",
        "flatCounts",
        "stackCounts",
        ...Object.keys(DISCORD_TAGS),
      ])
    );
  } catch (error) {
    this.notifyError(error);
  }
},
// Wait for the Discord game being started, and close once takBot has, or
// very likely has, made it: asking again would make a second thread
async followDiscordStart(payload) {
  const close = () => {
    if (!this._isDestroyed) {
      this.close();
    }
  };
  try {
    await this.$store.dispatch("online/START_DISCORD_GAME", payload);
    close();
  } catch (error) {
    if (["takBot delayed", "Game not arrived"].includes(error.message)) {
      close();
    }
    throw error;
  }
},
```

- `opponentId` starts null (:311) and gates `canStart` (:387) and the Create button (:225). The form has no blind, theme or highlight.
- `created()` :600 calls `followDiscordStart()` with no payload when reopened mid-start.
- The opponent picker is `src/components/controls/DiscordOpponent.vue` (`value: String`; options from `LOAD_PROFILES`, the user first).
- E2E tests for this form: `tests/e2e-online/play-discord.spec.js` from :1033.
