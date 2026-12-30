# Open Games ("Seeks") in takBot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a player put a Discord game up for anyone to take, from Discord or PTN Ninja, and start another game with the same opponent in a finished game's thread from PTN Ninja.

**Architecture:** takBot gains a `seeks` module that owns open seeks: it keeps them on disk, posts each as a message with Join and Cancel buttons, and starts the game through the same `startGame` a challenge uses. The mirror copies seeks to Firestore, and three request types (`newGame` with no opponent, `joinSeek`, `cancelSeek`) let PTN Ninja do what the buttons do. PTN Ninja lists open seeks under an Open filter and adds Anyone to the opponent picker.

**Tech Stack:** takBot — Node 18 CommonJS, discord.js 14.28, `node:test`, Firestore Admin SDK. PTN Ninja — Vue 2, Quasar 1.22, Vuex 3, Firebase JS SDK v8, Firestore rules, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-30-takbot-seeks-design.md`

**Inventory:** `docs/superpowers/plans/2026-12-30-takbot-seeks-inventory.md` — the survey this plan was written from, with its fourteen traps. Line numbers have moved; find things by name. Each task says which sections to read.

**Repositories:** Tasks 1–6 are in `/home/gruppler/Projects/takBot-mirror` (branch `mirror`). Tasks 7–12 are in `/home/gruppler/Projects/PTN-Ninja-online` (branch `online`).

**Starts after:** the Add Game plan (`2026-12-30-add-game-and-accounts.md`) is built. Tasks 1–6 touch nothing that plan touches and may run alongside it.

## Global Constraints

- takBot stays the only thing that creates a seek or a game. PTN Ninja never writes `seeks` or `gamesPublic`.
- `/tak` with an opponent behaves exactly as today: same checks in the same order, same replies, same posts.
- A seek message and everything said about a seek pings nobody, except the first post of the started game, which may ping the poster and the player to move. Names are plain text.
- A request document keeps its shape: `type, uid, discordId, gameId, payload, createdAt, status`.
- takBot: tests run under Node 18 only — `PATH=~/.nvm/versions/node/v18.20.5/bin:$PATH npm test` and `… npm run test:firestore`. `npx prettier --write` on changed files. Never read `auth.json`, `deploy.env`, `mirror.json` or key files.
- PTN Ninja: `CLAUDE.md` (Vuex only for a `Game`; i18n in its category, alphabetical; prettier; never edit `src/changelog.json`). A changelog file is written only in Task 12, after the owner approves its wording. Unit tests need Node 22; online e2e runs against the dev server on 8082 and the emulators the controller keeps running.
- No `Co-Authored-By` trailer. Commit locally; never push; never deploy.
- Reasons takBot gives for refusing a request are exact strings, and PTN Ninja words each under `error[...]`. New ones in this plan: `"Seek unavailable"`, `"You already have an open game"`, `"That's your own game"`, `"Post it in a regular channel"`.

## Decisions this plan builds in

The owner's (2026-12-30): seeks as designed; joining starts the game at once; another game with the same opponent in the same thread.

Mine, to confirm or override:

1. **A seek has its own id**, made as game ids are (time plus random hex). Buttons carry it; the mirror document is `<prefix>seeks/{id}`.
2. **Seeks live in one file, `data/seeks.json`**, read at start-up.
3. **A joined seek's document is kept for an hour, marked joined**, with the game's id and the joiner's name, then deleted. That is how the poster's PTN Ninja learns who joined. Cancelled and expired seeks are deleted at once. (The design said the collection holds only open seeks; this changes it, and the design is updated.)
4. **Posting a seek and joining one share `newGame`'s 30-second gap** per account. Cancelling doesn't.
5. **The first post of a joined game** reads "`<@poster>` was joined by **Name**." before the usual turn line, and may ping the poster as well as whoever moves first.
6. **A same-thread `newGame` names the finished game in `gameId`.** If that game's thread is gone it starts in the home channel; if the asker and opponent aren't that thread's last two players it is refused as `"Game unavailable"`.
7. **Expiry is checked at start-up and every hour.**

## Review Focus

1. Two people press Join within the same instant, one in Discord and one from PTN Ninja: one game starts, and the other is told the game was taken. (Task 2)
2. takBot restarts between a seek being posted and joined: the old message's button still works, and a seek that expired while it was down is closed. (Task 3)
3. Join is pressed and starting the game fails (the thread can't be made): the seek is open again, and nobody is told they joined. (Task 2)
4. The seek's message is deleted in Discord by a moderator: the seek is gone everywhere, and a late `joinSeek` is refused. (Task 3)
5. A member who can't view the seek's channel tries to join it from PTN Ninja: refused, and nothing about the channel is revealed. (Task 5)

---

## Part A — takBot

### Task 1: Split checking a game's options from starting it

No behaviour changes. A seek has to be checked when it's posted and started later, and today both happen in one function.

**Files:**

- Modify: `commands/tak.js`, `util.js`
- Test: `test/tak.test.js`, `test/start.test.js`
- Read: inventory section 1, traps 1, 5, 6, 8

**Interfaces:**

- Produces: `prepareGame({ starter, opponent, params, previous })` exported from `commands/tak.js` — `starter` and `opponent` are `{ id, displayName }`; `previous` is the channel's last game data or null. Returns `{ error: string }` with exactly the reply `startGame` gives today for that fault, or `{ gameData, canvas, theme }`. It writes nothing and posts nothing.
- Produces: `startGame(msg, opponent, params = {}, { did, alsoPing = [] } = {})` — as today, built on `prepareGame`. `did` replaces the fixed `STARTED` text for a remote message (default `STARTED`); `alsoPing` is a list of ids the first post may ping besides the player to move.
- Produces: `remotePost(msg, text, nextPlayerId, did, alsoPing = [])` in `util.js` — `allowedMentions.users` is `alsoPing` plus `nextPlayerId` when that isn't the author, without duplicates.
- Produces: `gameSummary(params)` in `util.js` — one line listing only what differs from the defaults, in this order and wording: `6x6` is default so size shows as `5x5` etc.; `komi 2`; `white`/`black`; the opening's name; `custom position`; `21 flats, 1 cap` (or per player `white 21/1, black 30/2`); `reminder every 2 days`/`no reminders`; `no scratch board`; `blind`. Parts joined with `, `. Everything default returns `6x6`.

- [ ] **Step 1: Write the failing tests.**
  - `tak.test.js`: "prepareGame gives each bad option the reply /tak gives" — for each case in the existing "/tak refuses bad options" table, `prepareGame` returns `{ error }` equal to that reply; "prepareGame writes and posts nothing" — the channel has no `sent`, no data folder.
  - `tak.test.js`: "gameSummary lists only what isn't default" — `{}` → `"6x6"`; `{ size: 5, komi: 2, color: "black", scratchboard: false }` → `"5x5, komi 2, black, no scratch board"`; `{ flats1: 21, caps1: 1, flats2: 30, caps2: 2 }` → `"6x6, white 21/1, black 30/2"`.
  - `start.test.js`: "a remote start can say what happened and ping the poster" — `startGame(msg, opponent, {}, { did: "was joined by Bob.", alsoPing: ["1"] })`: the first post starts `<@1> was joined by Bob.` and its `allowedMentions.users` contains `"1"`.
- [ ] **Step 2: Run** `npm test`. Expected: the new tests FAIL.
- [ ] **Step 3: Extract `prepareGame`** from `startGame`'s checks and game-data building, keeping every reply string and their order. Add `gameSummary` and `remotePost`'s fifth parameter.
- [ ] **Step 4: Run** `npm test`. Expected: PASS, every existing test unchanged.
- [ ] **Step 5: Commit** — "Check a game's options apart from starting it".

### Task 2: The seeks module

**Files:**

- Create: `seeks.js`, `test/seeks.test.js`
- Modify: `paths.js`, `events.js`, `test/helpers.js`
- Read: inventory sections 1, 3 and traps 2, 3, 12, 13

**Interfaces:**

- Consumes: `prepareGame`, `startGame`, `gameSummary`, `createRemoteMessage` (`remote.js`), `isGameChannel`.
- Produces: `paths.seeksFile()` = `<root>/data/seeks.json`.
- Produces: `events.emitSeekChanged(seek, kind)` emitting `"seek"` on `gameEvents` with `{ seek, kind }`; `kind` ∈ `posted | joined | cancelled | expired | gone`. Never `"changed"`.
- Produces: `SEEK_TTL_MS = 6048e5`. A seek is `{ id, guildId, channelId, messageId, posterId, posterName, posterAvatar, params, isPublic, createdAt, expiresAt }`; `params` is what `startGame` takes; `isPublic` is whether `@everyone` can view the channel.
- Produces, from `seeks.js`:
  - `load()` — reads the file (missing file is no seeks).
  - `all()`, `get(id)`, `byMessage(messageId)`, `openFor(guildId, posterId)`.
  - `async post({ channel, member, params })` → `{ seek }` or `{ error }`. Errors, in order: `"Post it in a regular channel"` when the channel is a thread or a game channel; `"You already have an open game"`; then `prepareGame`'s error with the poster as both players. On success sends the message, saves, emits `posted`.
  - `async join({ id, member, client })` → `{ gameId, channelId }` or `{ error }`. Errors: `"Seek unavailable"` (unknown, already claimed, or expired); `"That's your own game"`; `BOT_OPPONENT_MESSAGE` for a bot; then whatever `startGame` rejects with. Claims the seek synchronously before the first `await`; releases the claim if the start fails.
  - `async cancel({ id, memberId, client })` → `{}` or `{ error }`: `"Seek unavailable"`; `"Only whoever posted it can cancel it."`.
  - `async expire(client, now = Date.now())` — closes every seek past `expiresAt`.
  - `async drop(id)` — forgets a seek whose message is gone; emits `gone`.
  - `components(seek)` — one action row: Join (`customId` `seek:join:<id>`, primary) and Cancel (`seek:cancel:<id>`, secondary).
- Produces, in `test/helpers.js`: `fakeChannel` gains `guildId`, `isThread()`, `permissionsFor()`, `messages.fetch(id)`, and `send` keeps `components` and returns a message with `id`, `edit(options)` and `edits`; `buttonInteraction(channel, member, customId)` with `deferUpdate`, `reply`, `followUp`, `message`, each recording what it was given.

- [ ] **Step 1: Write the failing tests** in `test/seeks.test.js`:
  - "a seek is posted with who is looking, its options and two buttons" — content is `**Alice** is looking for a game: 5x5, komi 2`; `allowedMentions` is `{ parse: [] }`; the two custom ids; the file holds the seek; one `posted` event.
  - "a seek can't be posted in a thread or a game's channel", "a second seek is refused, with a link to the first" (the error text ends with the first message's URL), "a seek with bad options is refused as /tak would" (size 9 → `Invalid board size.`), each leaving no message and no file entry.
  - "joining starts the game a challenge would have" — the thread name, both members added, the same game data as `startGame` gives for the same params with the poster as starter; the seek message is edited to `**Alice** vs **Bob**: <#thread>` with `components: []`; the first post starts `<@alice> was joined by **Bob**.`; one `joined` event carrying `gameId` and the joiner's name; the seek is gone from the file.
  - "two joins at once start one game" — both called without awaiting between; one resolves with a game id, the other with `Seek unavailable`; one thread made.
  - "a join that can't start leaves the seek open" — `threads.create` rejects; the result is `{ error: "I wasn't able to create a new channel." }`; the message keeps its buttons; a later join works.
  - "nobody joins their own seek; a bot can't join".
  - "the poster cancels; anyone else is refused" — on cancel the message reads `**Alice**'s open game was cancelled.` with no buttons.
  - "a seek expires after seven days" — `expire(client, createdAt + SEEK_TTL_MS)` edits it to `**Alice**'s open game expired.`; one millisecond earlier it doesn't.
  - "seeks survive a restart" — post, clear the module's memory, `load()`, join by id: works.
  - "a seek in a channel @everyone can't view is marked not public".
- [ ] **Step 2: Run** `npm test`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `seeks.js`.** The claim is an in-memory set of ids being joined. Editing a seek's message fetches it by `channelId` and `messageId`; a message that is no longer there (Discord codes 10008, 10003) drops the seek instead of throwing. `join` starts the game with `createRemoteMessage({ channel, member: poster })`, the joiner as opponent, and `{ did: "was joined by **Name**.", alsoPing: [posterId] }`. The file is written whole, through a temporary file and a rename.
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** — "Add open games that anyone can join".

### Task 3: `/tak` without an opponent, and the buttons

**Files:**

- Modify: `commands/tak.js`, `bot.js`, `USAGE.md`
- Test: `test/tak.test.js`, `test/seeks.test.js`
- Read: inventory section 2, traps 2, 7

**Interfaces:**

- Consumes: everything Task 2 produces.
- Produces: `opponent` is optional on `/tak`. With none, `execute` calls `seeks.post` and replies privately with its error, or with "Posted. Anyone can join it." and the seek's link.
- Produces: `seeks.handleButton(interaction, client)` — Join: `deferUpdate()` first, then `join`; an error goes to `followUp({ content, ephemeral: true })`. Cancel: `cancel`; an error is a private `reply`; success is `deferUpdate()`. Any other custom id is ignored. "Seek unavailable" is worded for people: "That game was already taken or is gone."
- Produces: in `bot.js` — `interaction.isButton()` with a custom id starting `seek:` goes to `handleButton`; on ready, `seeks.load()`, `seeks.expire(client)`, and an hourly `seeks.expire` on an unref'd interval; a `MessageDelete` and `MessageBulkDelete` listener that calls `seeks.drop` for a seek's message; `ChannelDelete`/`ThreadDelete` drop the seeks of that channel.

- [ ] **Step 1: Write the failing tests.**
  - `tak.test.js`: replace the `opponent: null` → "Invalid opponent" case with "/tak with no opponent posts an open game" (a seek message in the channel; a private reply; no thread); keep "Invalid opponent" for `startGame` called remotely with none (`start.test.js`, unchanged). "/tak with an opponent is as it was" stays green.
  - `seeks.test.js`: "Join is acknowledged before the game starts" (`deferUpdate` recorded before `threads.create`); "a Join that's too late is told so privately" (one `followUp` with `ephemeral: true`; nothing sent to the channel); "Cancel by someone else is refused privately, and the seek stays"; "a deleted seek message drops the seek"; "an unknown button is ignored".
- [ ] **Step 2: Run** `npm test`. Expected: FAIL.
- [ ] **Step 3: Implement**, and add to `USAGE.md`, under `/tak`: "Leave out the opponent to post an open game that anyone can join." Check the file stays under 2,000 characters (`/help` sends it whole).
- [ ] **Step 4: Run** `npm test`. Expected: PASS.
- [ ] **Step 5: Commit** — "Post an open game with /tak, and join it with a button".

### Task 4: Mirror seeks

**Files:**

- Modify: `mirror/store.js`, `mirror/config.js`, `mirror/index.js`, `mirror.json.template`, `README.md`
- Test: `test/mirror-sync.test.js`, `test/mirror-config.test.js`, `test/firestore/store.test.js`
- Read: inventory section 5

**Interfaces:**

- Consumes: the `"seek"` event; `seeks.all()`.
- Produces: config option `seeks` (Boolean, default `true`).
- Produces, on the store: `writeSeek(id, doc)` → `<prefix>seeks/{id}` (set, not merge); `deleteSeek(id)`; `seekIds()` → every id in the collection; `deleteSeeksJoinedBefore(date)`.
- Produces: the seek document — `{ discordId, name, avatar, guildId, channelId, messageId, params, status: "open" | "joined", createdAt, expiresAt }`, plus `gameId`, `joinedName`, `joinedAt` once joined. Dates are Firestore timestamps. `params` holds only the keys in `GAME_PARAMS` (`mirror/requests.js`).
- Produces: in `mirror/index.js`, when `config.seeks !== false` — `posted` writes the document if `seek.isPublic` and `!seek.params.blind`; `joined` rewrites it with `status: "joined"` and the three fields; `cancelled`, `expired` and `gone` delete it; at start, every open seek on disk is written and every id in `seekIds()` not open on disk and not `joined` is deleted; joined documents older than an hour are deleted at start and hourly.

- [ ] **Step 1: Write the failing tests.**
  - `mirror-config.test.js`: `seeks` defaults to `true`; a non-Boolean is refused with `mirror.json: seeks must be true or false`.
  - `mirror-sync.test.js`: "a posted seek is mirrored; a blind or non-public one isn't"; "a joined seek says who joined and which game, then is deleted an hour on"; "cancelled, expired and gone seeks are deleted"; "at start, the mirror is made to match the seeks on disk"; "with seeks off, nothing is written".
  - `firestore/store.test.js`: `writeSeek`, `deleteSeek`, `seekIds`, `deleteSeeksJoinedBefore` against the emulator, under a prefix.
- [ ] **Step 2: Run** both suites. Expected: FAIL.
- [ ] **Step 3: Implement.** Seek writes go through the mirror's queue keyed `seek:<id>`, so a failed write is retried and the newest state wins. Add `seeks` to `README.md`'s option list and to `mirror.json.template`.
- [ ] **Step 4: Run** both suites. Expected: PASS.
- [ ] **Step 5: Commit** — "Mirror open games to Firestore".

### Task 5: Post, join and cancel by request

**Files:**

- Modify: `mirror/requests.js`, `README.md`
- Test: `test/mirror-requests.test.js`, `test/firestore/requests.test.js`
- Read: inventory section 4, traps 3, 9, 12, 14

**Interfaces:**

- Consumes: `seeks.post`, `seeks.join`, `seeks.cancel`, `seeks.get`.
- Produces: `newGame` whose payload has no `opponentId` (absent or null) posts a seek in the home channel; its result is `{ seekId, channelId, messageId }`. With an `opponentId` it is unchanged.
- Produces: `joinSeek` and `cancelSeek`, payload exactly `{ seekId }` (a non-empty string of at most 64 characters), `gameId` null. `joinSeek`'s result is `{ gameId, channelId }`.
- Produces: both, and a seek-posting `newGame`, are refused `"Invalid request"` when `config.seeks === false`.
- Produces: the place of `joinSeek`/`cancelSeek` is the seek's channel; an unknown seek, or one in a guild not in the config, is `"Seek unavailable"`. `joinSeek` is also `"Seek unavailable"` when the member can't view that channel (`ViewChannel`), so nothing is revealed.
- Produces: limits — a seek-posting `newGame` and `joinSeek` take the 30-second gap `newGame` has; `cancelSeek` only the in-flight limit. All three join the `"newGame"` line of work, then the channel's.

- [ ] **Step 1: Write the failing tests** in `mirror-requests.test.js`:
  - "a new game with no opponent posts an open game in the home channel" — replaces "no opponentId → Invalid request"; the result's `seekId` is an open seek whose poster is the member.
  - "a second one is refused: You already have an open game".
  - "joining by request starts the game and answers with its id".
  - "joining a seek that's gone, your own, or one you can't see is refused" — `Seek unavailable`, `That's your own game`, `Seek unavailable`.
  - "a request and a button joining at once start one game".
  - "cancelling by request, by the poster only".
  - "posting and joining share the 30-second gap; cancelling doesn't".
  - "with seeks off, all three are Invalid request, and a challenge still works".
  - `firestore/requests.test.js`: "a seek posted, mirrored, joined by request, and its game mirrored" end to end.
- [ ] **Step 2: Run** both suites. Expected: FAIL.
- [ ] **Step 3: Implement.** The seek paths don't go through `act()`'s `"changed"` listener (trap 3): they await `seeks.*` and finish with its result or error. List the three requests and the new reasons in `README.md`'s Requests section.
- [ ] **Step 4: Run** both suites. Expected: PASS.
- [ ] **Step 5: Commit** — "Post, join and cancel open games from PTN Ninja".

### Task 6: A new game in a finished game's thread

**Files:**

- Modify: `mirror/requests.js`, `README.md`
- Test: `test/mirror-requests.test.js`, `test/firestore/requests.test.js`
- Read: inventory section 4 and traps 4, 9, 10

**Interfaces:**

- Produces: `newGame` with an `opponentId` and a string `gameId` is carried out in that game's channel when all hold: the store knows the game's channel and it can be fetched; the channel's last game (`getGameData`) was played by exactly the asker and the opponent. Then it is `startGame` there, as `/tak` typed in that thread.
- Produces: the channel unknown or gone → the home channel, as a `newGame` with no `gameId`. The players not matching → `"Game unavailable"`. A game running there → `startGame`'s own `"There's a game in progress!"`.
- Produces: such a request waits in that channel's line of work, not only the `"newGame"` line. Its result is `{ gameId, channelId }` as any start's.
- Produces: `newGame` with no `opponentId` and a `gameId` is `"Invalid request"`.

- [ ] **Step 1: Write the failing tests:**
  - "a new game naming a finished game starts in its thread, with the new options" — no thread created; the channel's game data has the new size; the result's `channelId` is the thread's.
  - "the earlier game is marked as moved on" (`setNextGame` called for the channel).
  - "if the thread is gone, it starts in the home channel".
  - "only that game's two players may, against each other" — a third member, and a player naming someone else, each get `Game unavailable`.
  - "refused while a game is running there" — `There's a game in progress!`.
  - "a seek can't name a game".
  - `firestore/requests.test.js`: end to end, with both games mirrored and the first one's `discord.nextGameId` set.
- [ ] **Step 2: Run** both suites. Expected: FAIL.
- [ ] **Step 3: Implement** in `findPlace` and `carryOut`. Starting in an existing game channel does fire `act()`'s early finish (trap 4): make sure the result still carries the new game's id.
- [ ] **Step 4: Run** both suites. Expected: PASS.
- [ ] **Step 5: Commit** — "Start a new game in a finished game's thread by request".

---

## Part B — PTN Ninja

### Task 7: Rules and indexes

**Files:**

- Modify: `firestore.rules`, `firestore.indexes.json`, `functions/test/rules.test.js`
- Read: inventory section 9 (the `requests` block)

**Interfaces:**

- Produces: `seeks` and `staging_seeks` — `allow get, list: if canReadPublic(); allow write: if false;`.
- Produces: request types `joinSeek` and `cancelSeek`, payload exactly `{ seekId }`, a string of 1 to 64 characters, `gameId == null`.
- Produces: `newGame` — `opponentId` may be absent (when present, a string of at most 32); `gameId` is null or a string of at most 64; a `newGame` with a `gameId` must have an `opponentId`.
- Produces: composite index on `seeks` and `staging_seeks`: `status` ASC, `createdAt` DESC.

- [ ] **Step 1: Write the failing tests:** "seeks can be read, never written" (both prefixes); "joinSeek and cancelSeek take a seek id and nothing else" (missing, empty, 65 characters, an extra key, a `gameId` each fail); "a new game may have no opponent"; "a new game may name a game, with an opponent" (and fails without one; fails at 65 characters). Update the existing case that lists a `newGame` with `gameId: "g1"` as invalid.
- [ ] **Step 2: Run** `cd functions && npm test`. Expected: FAIL.
- [ ] **Step 3: Change the rules and add the two indexes.**
- [ ] **Step 4: Run** `cd functions && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** — "Let PTN Ninja read open games and ask to join them".

### Task 8: The store follows seeks

**Files:**

- Modify: `src/store/online/{state,mutations,getters,actions}.js`, `src/i18n/en-us/index.js`, `tests/e2e-online/helpers.js`
- Create: `tests/e2e-online/seeks.spec.js`

**Interfaces:**

- Consumes: `REQUEST`, `OPEN_DISCORD_GAME`, `LISTEN_*` helpers, `START_DISCORD_GAME`.
- Produces: state `seeks` (id → seek, open ones) and `mySeeks` (id → seek, the user's, open or joined).
- Produces: actions `LISTEN_SEEKS()` (query `status == "open"`, `createdAt` desc, limit 50) and `UNLISTEN_SEEKS()`; `LISTEN_MY_SEEKS()` (query `discordId ==` the user's), started when a Discord account is known and stopped when it isn't; `JOIN_SEEK(id)` → `REQUEST({ type: "joinSeek", payload: { seekId: id }, timeout: takbotTimeout(30000) })` then `OPEN_DISCORD_GAME(result.gameId)`, one at a time per store; `CANCEL_SEEK(id)`.
- Produces: `START_DISCORD_GAME(payload)` resolves `{ seekId }` and opens nothing when the result has a `seekId`; otherwise as now.
- Produces: getters `openSeeks` (array, the user's own first, then newest first) and `mySeek` (the user's open seek, or null).
- Produces: `error` strings — "Seek unavailable": "That game was already taken or is gone."; "That's your own game": "That's your own game."; "You already have an open game": "You already have an open game."; "Post it in a regular channel": "takBot couldn't post that here."
- Produces, in helpers: `seedSeek(id, fields)`, `deleteSeek(id)`, and takBot's stand-in answering `joinSeek`, `cancelSeek` and an opponent-less `newGame`.

- [ ] **Step 1: Write the failing tests** in `seeks.spec.js`: "open seeks arrive, mine first, and leave when taken"; "joining asks takBot and opens the game it answers with"; "a refused join says why and opens nothing"; "cancelling asks takBot"; "a new game with no opponent resolves with its seek and opens no game"; "signed out, seeks are listed and joining is refused Not signed in".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint`, `seeks.spec.js`, `play-discord.spec.js`. Expected: PASS.
- [ ] **Step 5: Commit** — "Follow Discord's open games".

### Task 9: Anyone, and the Open filter

**Files:**

- Modify: `src/components/controls/DiscordOpponent.vue`, `src/dialogs/AddGame.vue`, `src/components/controls/OnlineGames.vue`, `src/i18n/en-us/index.js`
- Create: `src/components/controls/SeekList.vue`
- Test: `tests/e2e-online/seeks.spec.js`, `tests/e2e-online/play-discord.spec.js`

**Interfaces:**

- Consumes: Task 8's store; `OnlineGames.vue` and its filters (the Add Game plan).
- Produces: `DiscordOpponent` emits `null` for **Anyone**, its first option (icon `players`, label `$t("Anyone")`), selected when the form opens with no opponent. The form's Create is enabled with Anyone.
- Produces: with Anyone, Create posts the seek, and the dialog goes to `add { tab: "online", type: "discord", filter: "open" }`. The form's blind option, if it ever has one, can't be combined with Anyone.
- Produces: filter `open` between Mine and Ongoing, labelled `$t("Open")`. While it shows, `LISTEN_SEEKS` runs; `SeekList.vue` replaces the games table.
- Produces: `SeekList.vue` — a row per seek (`.seek-row`): the poster's avatar and name, the options as a line (size, komi, colour, and anything else not default), and how long ago. Its button is `.seek-join` (`$t("Join")`), or `.seek-cancel` (`$t("Cancel")`) on the user's own, or Sign in with Discord when signed out or not connected. Join asks `$t("confirm.joinSeek", { name })` = "Start a game with {name}?" and then dispatches `JOIN_SEEK`; the button shows it is working until takBot answers. An empty list says `$t("hint.noOpenGames")` = "Nobody is looking for a game. Start one with New Game."
- Produces: rows of seeks are never selectable; the select toggle and footer count are hidden on Open.

- [ ] **Step 1: Write the failing tests:** "Anyone is offered first, and Create posts an open game and shows it under Open"; "Open lists who is looking and what for"; "Join asks to confirm, then opens the game"; "cancelling the question joins nothing"; "my own seek offers Cancel, and it leaves the list"; "signed out, a seek offers Sign in with Discord"; "Open has no select toggle".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint`, `seeks.spec.js`, `play-discord.spec.js`, `tests/e2e/game-list-dialogs.spec.js`. Expected: PASS.
- [ ] **Step 5: Commit** — "Post and join open Discord games".

### Task 10: Tell the poster who joined

**Files:**

- Modify: `src/store/online/actions.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/seeks.spec.js`

**Interfaces:**

- Consumes: `mySeeks`; the notice pattern of `offerNextGame`.
- Produces: when one of the user's seeks changes from `open` to `joined` while the app is open, one notice: `$t("hint.seekJoined", { name })` = "{name} joined your game." with the action `$t("Open")` → `OPEN_DISCORD_GAME(gameId)`. A seek first seen already joined gives no notice. The notice isn't shown if that game is already the current one (the user joined-by-self can't happen; but they may have opened it from Mine).

- [ ] **Step 1: Write the failing tests:** "when my seek is joined, a notice says who and opens the game"; "a seek that was joined before the app opened gives no notice"; "no notice once the game is already open".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint` and `seeks.spec.js`. Expected: PASS.
- [ ] **Step 5: Commit** — "Say who joined your open game".

### Task 11: New Game from a finished Discord game

**Files:**

- Modify: `src/components/controls/ShareButton.vue`, `src/dialogs/AddGame.vue`, `src/components/controls/DiscordOpponent.vue`, `src/store/online/actions.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/play-discord.spec.js`

**Interfaces:**

- Consumes: getter `canRematch`; `START_DISCORD_GAME`.
- Produces: where Rematch is offered, a second action `$t("New Game")` (id `new-discord-game`) that opens `add { tab: "online", type: "discord", filter: "new" }` with the query `after=<gameId>`.
- Produces: with `after`, the form fixes the opponent to that game's other player (`DiscordOpponent` gets a `readonly` prop and shows them), fills size, komi, opening, piece counts, reminder and flags from that game, and sends `gameId: after` with the `newGame` request. A line under the opponent says `$t("hint.sameThread")` = "The game will start in the same Discord thread."
- Produces: `START_DISCORD_GAME(payload, { gameId } = {})`.
- Produces: `after` naming a game that isn't a finished Discord game the user played is ignored, and the form opens as usual.

- [ ] **Step 1: Write the failing tests:** "a finished game offers New Game beside Rematch"; "the form opens on that opponent, fixed, with that game's options"; "Create asks takBot for a new game naming the finished one, with what was changed" (the request has `gameId` and the new size); "an `after` that isn't mine to use is ignored".
- [ ] **Step 2: Run** the spec. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `yarn lint` and `play-discord.spec.js`. Expected: PASS.
- [ ] **Step 5: Commit** — "Start a new game with the same opponent in the same thread".

### Task 12: Changelog and the whole suite

**Files:**

- Create: `changelog/unreleased/discord-open-games.json`

- [ ] **Step 1: Stop and show the owner the entry.** Proposed, `bump: "minor"`: "Post an open Discord game for anyone to join, or join one from the new Open list. After a Discord game ends, start another with the same opponent in the same thread." Commit nothing until it's approved.
- [ ] **Step 2: Run** `yarn changelog:check`, `yarn lint`, the unit tests, `cd functions && npm test`, the whole `e2e-online` folder, and takBot's two suites. Expected: all pass.
- [ ] **Step 3: Check the spec's Verification list** line by line.
- [ ] **Step 4: Commit** — "Add the changelog entry for open Discord games".

---

## Rollout (the owner's steps)

1. Push `online` first: CI deploys the rules and builds the two `seeks` indexes.
2. Push `mirror`, then `cd /home/gruppler/Projects/takBot-mirror && scripts/deploy.sh staging mirror`. The script re-registers the slash commands, which is what makes `opponent` optional in Discord.
3. takBot needs no new permission: buttons need none beyond sending messages.
4. With two accounts on staging: post with `/tak` and join from PTN Ninja's Open list; post from PTN Ninja and press Join in Discord; cancel one from each side; finish a game and start a New Game from it.

## Not in this plan

- Rated or timed seeks, rating ranges, seeks for a chosen group.
- A push notification when a seek is joined (plan 6).
- Blind and theme options on PTN Ninja's form.
- Seeks on PlayTak.
