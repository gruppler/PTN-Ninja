# Play Discord Games from PTN Ninja Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Discord-connected player moves, undoes, offers or accepts a draw, resigns, rematches and starts a game from PTN Ninja, and takBot carries each out exactly as if it had been done in the thread.

**Architecture:** PTN Ninja never writes a game. It creates a request document; takBot, which already writes the mirror, listens for pending requests, checks everything itself, runs the action through the code Discord uses (`remote.js`), and writes back `done` or `rejected`. The result of an action reaches PTN Ninja through the mirror it already follows; the request document only says whether it was accepted.

**Tech Stack:** takBot (Node 18, CommonJS, discord.js 14, firebase-admin 12, `node --test`); PTN Ninja (Vue 2, Quasar 1, Vuex 3, Firebase JS SDK v8, Firestore rules, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-20-takbot-discord-design.md` — goals 4, 5 and 6; sections "Requests from PTN Ninja", "Game actions", "Starting a game from PTN Ninja", "Access". Chat (goal 7) and notifications (goal 10) are later plans.

**Two repositories.** Tasks 1–4 are in takBot (`/home/gruppler/Projects/takBot-mirror`, branch `mirror`). Tasks 5–11 are in PTN Ninja (`/home/gruppler/Projects/PTN-Ninja-online`, branch `online`). Each task names its repository. Tasks 5–11 don't need takBot running: their tests answer requests with a stand-in.

## Global Constraints

- Only takBot writes a game, a move or a result. A client's one new write is creating (and cancelling) its own request.
- takBot checks everything again: who the account is, that it is a player, the turn, legality. Rules are a first filter.
- A request's `discordId` is trusted only if `discordLinks/{discordId}.uid` equals the request's `uid` when takBot handles it. The custom claim can be an hour stale.
- Discord play never waits on Firebase. With no `mirror.json`, takBot behaves as today and listens for nothing.
- The staging bot reads and writes only `staging_`-prefixed collections. The requests collection is `<prefix>requests`, with the same prefix as the games: takBot's `collectionPrefix`, the client's `GAMES_PREFIX`.
- A post made for a request pings nobody except the player whose turn it becomes: every such post sets `allowedMentions`.
- takBot: tests run under Node 18 (`PATH=~/.nvm/versions/node/v18.20.5/bin:$PATH npm test`, `npm run test:firestore`). Never read `auth.json`, `deploy.env`, `mirror.json` or a key file.
- PTN Ninja (`CLAUDE.md`): read and change a `Game` only through Vuex; i18n strings in their category, alphabetical; `npx prettier --write` on changed files; the feature's changelog entry is `changelog/unreleased/takbot-games.json` (edit it, add no new file); never edit `src/changelog.json`.
- Commit locally; no pushes, no deploys. No `Co-Authored-By` trailer.

## The request document (both repositories rely on this)

Path `<prefix>requests/{auto id}`.

| field       | written by          | value                                                                |
| ----------- | ------------------- | -------------------------------------------------------------------- |
| `type`      | client              | `"move"`, `"undo"`, `"draw"`, `"resign"`, `"rematch"` or `"newGame"` |
| `uid`       | client              | the caller's uid                                                     |
| `discordId` | client              | the caller's `discordId` claim                                       |
| `gameId`    | client              | the game's id; `null` for `newGame`                                  |
| `payload`   | client              | a map, see below                                                     |
| `createdAt` | client              | the server timestamp                                                 |
| `status`    | client, then takBot | `"pending"` → `"handling"` → `"done"` or `"rejected"`                |
| `reason`    | takBot              | why it was rejected: a sentence a person can read                    |
| `result`    | takBot              | for `rematch` and `newGame`: `{ gameId, channelId }`                 |
| `handledAt` | takBot              | when it was finished                                                 |

Payloads:

- `move`: `{ ply: string, plyIndex: number }` — `plyIndex` is the main line's length when the move was made.
- `undo`, `draw`, `resign`: `{ plyIndex: number }`, the same.
- `rematch`: `{}`.
- `newGame`: `{ opponentId: string, color: "white" | "black" | "random", size, komi, opening, tps, caps, flats, caps1, flats1, caps2, flats2, inactiveInterval, flatCounts, stackCounts, showRoads, highlight, scratchboard }`. Everything but `opponentId` is optional and means what the `/tak` option of that name means; `inactiveInterval` is milliseconds, as `startGame` takes it. No `blind`, no `theme`.

Reasons takBot's listener writes itself (the rest are takBot's own refusal sentences, passed through): `"Expired"`, `"Interrupted"`, `"Not your Discord account"`, `"Game unavailable"`, `"Out of sync"`, `"Not in the server"`, `"Opponent not in the server"`, `"Invalid request"`.

## Review Focus

1. **A stale move.** The opponent moved, or the mover undid, between the click and takBot handling it. Expected: rejected as `Out of sync`, nothing applied, and the board in PTN Ninja returns to the server's position.
2. **takBot is down or slow.** Expected: the move shows as sending, then after 15 s is cancelled and offered for retry; it is never applied minutes later behind the player's back. A request still pending five minutes on is rejected as `Expired` when takBot returns.
3. **A crash mid-request.** Expected: a request found `handling` at startup is rejected as `Interrupted` and never run a second time.
4. **A request for a game the thread has moved on from** (a rematch started, or the thread was deleted). Expected: `Game unavailable`; the new game is untouched.
5. **A disconnected or moved Discord link with a live claim.** Expected: `Not your Discord account`.

---

### Task 1 (takBot): Actions fit to run for someone who isn't in the thread

**Files:**

- Modify: `commands/resign.js`, `commands/undo.js`, `commands/draw.js`, `commands/rematch.js`, `commands/tak.js`, `util.js`
- Test: `test/resign.test.js`, `test/undo.test.js`, `test/draw.test.js`, `test/rematch.test.js`, `test/start.test.js`, `test/remote.test.js`

**Interfaces:**

- Consumes: `createRemoteMessage({ channel, member })`, `runRemote(action, msg)` (`remote.js`), unchanged.
- Produces: the same functions with these guarantees for a remote `msg` — every post names who acted; every post's `allowedMentions` is `{ users: [...] }`; `startGame` accepts a GuildMember as `opponent`.

- [ ] **Step 1: Failing tests**, one per line, using `test/helpers.js` and `runRemote`:

  - resign in a channel whose game has ended → `{ ok: false, error: "There is no ongoing game in this channel." }`, `results.db` unchanged. Also through `interaction(...)` (this is a bug in Discord too).
  - `handleMove` with no `game.json` in the channel → `{ ok: false, error: "There is no ongoing game in this channel." }` (today `{ ok: true }`).
  - `startGame` with `opponent` a `fakeMember` whose `user.bot` is true → the "I don't know how to play yet" refusal.
  - `startGame` with `size: 5.5` → `"Invalid board size."`; with `tps: 5` → `"Invalid TPS notation"`.
  - remote undo, draw offer, draw accept, resign, rematch and start: the channel's last `sent` entry starts with `<@actorId>` followed by ` undid their move.`, ` offers a draw.`, ` accepted the draw.`, ` resigned.`, ` started a rematch.`, ` started a game from PTN Ninja.` respectively (before takBot's usual text), and its `allowedMentions.users` holds at most the player to move next. Through `interaction(...)` the posts are byte-for-byte what they are today.

- [ ] **Step 2: Run** `npm test` — the new tests fail, the rest pass.
- [ ] **Step 3: Implement.** Resign checks `isGameOngoing` first. The remote prefix and `allowedMentions` follow what `handleMove` already does at `util.js:302-303`; factor that into one helper in `util.js`, `remotePost(msg, text, nextPlayerId)` → `{ content, allowedMentions }`, and use it from the five commands. `startGame` reads `opponent.user ? opponent.user.bot : opponent.bot`.
- [ ] **Step 4: Run** `npm test` — all pass.
- [ ] **Step 5: Commit** "Make every action fit to run for a player who isn't in the thread".

### Task 2 (takBot): The store reads and answers requests

**Files:**

- Modify: `mirror/store.js`, `mirror/config.js`, `mirror.json.template`, `README.md`
- Test: `test/firestore/requests-store.test.js`, `test/mirror-config.test.js`

**Interfaces:**

- Produces, on the object `openStore(config)` returns:
  - `watchRequests(onRequest: ({ id, ...data }) => void, onError: (error) => void): () => void` — calls `onRequest` once for each document of `<prefix>requests` with `status == "pending"`, as it appears; returns a function that stops it.
  - `claimRequest(id): Promise<boolean>` — in a transaction, `pending` → `handling`; false if the document is gone or isn't pending.
  - `finishRequest(id, { status: "done" | "rejected", reason?, result? }): Promise<void>` — also sets `handledAt`.
  - `interruptedRequests(): Promise<string[]>` — ids with `status == "handling"`.
  - `deleteRequestsBefore(date): Promise<number>` — deletes those whose `handledAt` is earlier.
  - `linkedUid(discordId): Promise<string | null>` — `discordLinks/{discordId}.uid`; this collection has no prefix.
  - `gameChannel(gameId): Promise<{ channelId, guildId } | null>` — from the mirrored game's `discord` map, null if the game or the thread (`discord.exists`) is gone.
- `loadConfig`: each guild's `homeChannelId` must be a string of digits, or absent; anything else throws `mirror.json: …`. New optional top-level `requests: boolean`, default true.

- [ ] **Step 1: Failing emulator tests** (model: `test/firestore/store.test.js`, own prefix `q_`): a pending document reaches `onRequest` once and a `handling` one never does; `claimRequest` is true once and false the second time, and false for a deleted id; `finishRequest` writes status, reason, result and a `handledAt`; `deleteRequestsBefore` removes only older finished ones; `linkedUid` returns the uid and null for no link; `gameChannel` is null for a missing game and for `discord.exists: false`. Config tests: a non-digit `homeChannelId` throws; `requests: false` is kept.
- [ ] **Step 2: Run** `npm run test:firestore` and `npm test` — new tests fail.
- [ ] **Step 3: Implement.** `watchRequests` uses `onSnapshot` and acts on `added` changes only. The store is opened with `preferRest: true`; a listener opens a gRPC channel regardless, which costs memory on a host with 848 MB for two bots — Task 4 measures it.
- [ ] **Step 4: Run** both suites — pass.
- [ ] **Step 5: README**: document `homeChannelId` and `requests` under the mirror's settings. **Commit** "Let the store watch and answer requests from PTN Ninja".

### Task 3 (takBot): Handling one request

**Files:**

- Create: `mirror/requests.js`
- Test: `test/mirror-requests.test.js`

**Interfaces:**

- Consumes: Task 2's store methods; `createRemoteMessage`, `runRemote`; `util.handleMove`, `startGame` (`commands/tak.js`), the `execute` of `commands/undo.js`, `draw.js`, `resign.js`, `rematch.js`; `gameEvents` (`events.js`); `parsePtn` (`mirror/ptn.js`); `ptnFile`, `channelDir` (`paths.js`).
- Produces: `createHandler({ store, config, client, onError, now = Date.now }): (request) => Promise<void>` — claims the request, carries it out, and finishes it. Never rejects. `MAX_AGE_MS = 5 * 60e3`.

What the handler does, in order; each failed check finishes the request as `rejected` with the reason given:

1. `claimRequest(id)`; if false, stop.
2. `createdAt` older than `MAX_AGE_MS` → `Expired`.
3. `type` unknown, `payload` not a map, or a `plyIndex`/`ply`/`opponentId` of the wrong type → `Invalid request`.
4. `linkedUid(discordId) !== uid` → `Not your Discord account`.
5. Find the place. For `newGame`: the first guild in `config.guilds` with a `homeChannelId`, and that channel (`client.channels.fetch`); none → `Game unavailable`. Otherwise `gameChannel(gameId)`, the guild must be in `config.guilds`, fetch the channel, and `meta/game.json` in that channel must name this `gameId` → else `Game unavailable`.
6. `guild.members.fetch(discordId)` → on failure `Not in the server`. For `newGame`, the same for `opponentId` → `Opponent not in the server`.
7. For `move`, `undo`, `draw`, `resign`: the number of plies in the game's PTN must equal `payload.plyIndex` → else `Out of sync`.
8. Run it, one request at a time per channel in the order claimed (a promise chain per channel id, dropped when it empties):
   - `move` → `util.handleMove(msg, payload.ply)`
   - `undo`, `draw`, `resign`, `rematch` → that command's `execute(msg)`
   - `newGame` → `startGame(msg, opponentMember, params)` with `msg`'s channel the home channel, and `params` the payload without `opponentId` (and `color: "random"` left out)
9. Finish: `{ ok: false, error }` → `rejected` with `error`; otherwise `done`, with `result: { gameId, channelId }` when the action returned them. A thrown error is passed to `onError` and finishes as `rejected`, `Something went wrong.`

Finish as `done` as soon as the action's change is made, not when Discord has finished renaming and pinning (which can take minutes when rate-limited): the first `gameEvents` "changed" event for that channel during the run, or `runRemote` returning, whichever comes first. A later rejection can't follow a change, since every refusal precedes any change.

- [ ] **Step 1: Failing tests** with a fake store (record `finishRequest` calls), `fakeChannel`/`fakeMember`, a fake `client` whose `channels.fetch` and `guilds.fetch(...).members.fetch` answer from maps, and `useTempRoot`/`seedGame`/`play`. One test per numbered check above, asserting the reason and that the game's files are unchanged; then per type, a request that succeeds (the move is in the PTN and the request is `done`; a rematch's and a new game's `result` names the new game). And:
  - two moves for one game handed over together are applied in order, and the second, made at the same `plyIndex`, is `Out of sync`;
  - a request for a game whose channel now holds its rematch → `Game unavailable`, and the rematch's PTN is unchanged;
  - `newGame` with `opponentId` equal to takBot's or another bot's id → takBot's own refusal sentence;
  - an action whose channel `send` never resolves still finishes the request as `done`.
- [ ] **Step 2: Run** `npm test` — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** "Carry out a request from PTN Ninja as its player would in the thread".

### Task 4 (takBot): Listening, start-up and upkeep

**Files:**

- Modify: `mirror/index.js`, `README.md`
- Test: `test/firestore/requests.test.js`, `test/mirror-sync.test.js`

**Interfaces:**

- Consumes: `createHandler` (Task 3), the store (Task 2).
- Produces: `start(client, …)` also listens for requests when `config.requests !== false`; its returned `stop()` stops the listener and the upkeep timer.

- [ ] **Step 1: Failing tests.** Emulator (model: `test/firestore/sync.test.js`): with the mirror started, writing a pending `move` request for a seeded game ends with the request `done`, the ply in the PTN, and after `mirror.idle()` the mirrored game one ply longer; a pending `newGame` ends `done` with a `result.gameId` whose game document exists. Start-up: a request left `handling` is `rejected` as `Interrupted` and its move was not played; a pending request six minutes old is `rejected` as `Expired`; finished requests older than three days are deleted. With `requests: false`, a pending request stays pending. With no config, `start` returns null as today.
- [ ] **Step 2: Run** — fail. **Step 3: Implement**: at start, reject `interruptedRequests()`, then `watchRequests(handler, onError)`; run `deleteRequestsBefore(three days ago)` at start and every 24 h through the injected `setTimeout`. A listener error is logged and the listener restarted after 60 s.
- [ ] **Step 4: Run** `npm test` and `npm run test:firestore` — pass.
- [ ] **Step 5: README**: what requests are, the three reasons a request can sit unanswered, and that Manage Threads / Send Messages in the home channel are needed to start a game there. **Commit** "Listen for requests from PTN Ninja".
- [ ] **Step 6 (owner, at rollout, not an agent's step):** note in the task report that `pm2 monit` should be read on staging before and after this deploy; if the listener costs more than the host can spare, the fallback is a 3-second poll in `watchRequests`, which keeps its signature.

### Task 5 (PTN Ninja): Rules for requests

**Files:**

- Modify: `firestore.rules`
- Test: `functions/test/rules.test.js`

**Interfaces:**

- Produces: `requests/{id}` and `staging_requests/{id}`, both under one helper `canCreateRequest()`.

Rules: **create** if signed in, `uid` is the caller's, `discordId` equals `request.auth.token.get('discordId', null)` and isn't null, `type` is one of the six, `status == 'pending'`, `createdAt == request.time`, `payload` is a map, `gameId` is a string or null, and the keys are exactly `type, uid, discordId, gameId, payload, createdAt, status`. **get** if `resource.data.uid` is the caller's. **delete** if it is the caller's and `status == 'pending'` (cancelling). No list, no update.

- [ ] **Step 1: Failing rules tests**, for both collections: a Discord-connected account creates a valid request; refused with another uid, another `discordId`, no claim (anonymous and registered), `type: "chat"`, `status: "done"`, an extra key, a client-chosen `createdAt`; the owner can get and can delete while pending; can't update, can't delete once `handling`; another account can't get; nobody can list.
- [ ] **Step 2: Run** `cd functions && npm test` — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** "Let a Discord-connected account ask takBot to act".

### Task 6 (PTN Ninja): A Discord player has a seat

**Files:**

- Modify: `src/Game/online.js`, `src/store/online/getters.js`, `src/store/online/actions.js`, `src/store/game/actions.js`, `src/store/game/mutations.js`, `src/layouts/Main.vue`
- Test: `tests/e2e-online/takbot.spec.js`, `tests/e2e-online/discord.spec.js`, `tests/e2e-online/locked.spec.js`

**Interfaces:**

- Produces (getters of `online`, for the current game):
  - `mySeat`: for a mirrored game, the seat of `user.discordId` in `config.discordIds`; when both seats are that id, the side to move. Unchanged for other games.
  - `isPlayer`: true when `mySeat` is non-zero, mirrored or not.
  - `hasOpponent`: true for a mirrored game.
  - `canAct`: `isMirrored && mySeat && !hasEnded` — what Tasks 7–9 gate on.
  - `getRemoteConfig(game, user)` (was `(game, uid)`): `player` follows the same rule, so the board's `seat` is right.
- `src/Game/online.js`: `getDiscordSeat` unchanged; new `seatFor(config, user, turn)` holding the rule above, used by both the getter and `getRemoteConfig`.

Behaviour that changes:

- A seated player of an ongoing mirrored game gets `GameplayControls` (through `Main.vue`'s `isOnlinePlayer`), as native players do.
- With scratchboard on, a seated player may still branch freely; only a move made at the end of the main line, on their turn, is their move (this is `unsentPly`, unchanged).
- With scratchboard off, the game stays locked for everything else, but a seated player may make that one move and take it back before it's sent: `isOnlineInputBlocked` and `DELETE_PLY` (`game/actions.js:2031`, `2111`) defer to `online/blocksInput` instead of refusing outright when `canAct` is true. Every other `isLocked` guard is unchanged.
- `REFRESH_USER`, and `SET_USER` when `discordId` changes, re-apply `getRemoteConfig` to the open games (through `UPDATE_ONLINE_PLAYERS`), so connecting Discord seats you without reloading.

- [ ] **Step 1: Rewrite the tests that assert watch-only** (`takbot.spec.js:162`, `:221`; `discord.spec.js:224`; `locked.spec.js:958-983` and the viewer table near `:913`) to the behaviour above, and add: a player sees `.gameplay-controls` in an ongoing game and not in a finished one; a connected non-player and a guest never do; in a locked game on their turn the player can place a stone at the end of the main line and can't anywhere else; off their turn they can place nothing; a self-play game seats the account on whichever side is to move; connecting Discord in an open game brings the controls without a reload. Seed with `seedTakbotGame(id, { players, tps, plies })` — `tps` must be passed, it isn't derived.
- [ ] **Step 2: Run** `cd tests && npx playwright test -c playwright.online.config.js e2e-online/takbot.spec.js e2e-online/discord.spec.js e2e-online/locked.spec.js --reporter=line --timeout=120000` — the new ones fail.
- [ ] **Step 3: Implement.** **Step 4: Run** those three specs — pass.
- [ ] **Step 5: Commit** "Seat a Discord player at their own game".

### Task 7 (PTN Ninja): Asking takBot, and moving

**Files:**

- Modify: `src/store/online/actions.js`, `src/store/online/getters.js`, `src/i18n/en-us/index.js`, `tests/e2e-online/helpers.js`
- Create: `tests/e2e-online/play-discord.spec.js`

**Interfaces:**

- Consumes: Task 5's rules, Task 6's `canAct`/`mySeat`.
- Produces:
  - `online/REQUEST({ type, gameId, payload, timeout = 15000 }): Promise<result | undefined>` — creates the document in `` `${GAMES_PREFIX}requests` ``, follows it, resolves with `result` on `done`, rejects with `Error(reason)` on `rejected`. Still `pending` after `timeout`: deletes it and rejects with `Error("takBot unavailable")`; if the delete is refused (takBot has just claimed it) keeps waiting. The listener is always removed.
  - `SEND_PLY` for a mirrored game dispatches `REQUEST({ type: "move", gameId, payload: { ply: ply.text, plyIndex: syncedPlyCount } })` in place of `call("insertPly", …)`; everything after is the existing path. A rejection whose message is anything but `takBot unavailable` is a refusal (the ply is removed, the reason shown); `takBot unavailable` is a failure (the retry button).
  - Test helper `answerRequests(handler: (request) => { status, reason?, result?, apply?: () => Promise }): () => void` in `helpers.js` — a stand-in for takBot that polls the emulator for pending requests, runs `apply` (for example `setTakbotPlies`) and writes the answer; returns its stop function. And `pendingRequests(): Promise<object[]>`.
- i18n, under `error`: `"Expired"`, `"Game unavailable"`, `"Interrupted"`, `"Not in the server"`, `"Not your Discord account"`, `"Opponent not in the server"`, `"Out of sync"`, `"takBot unavailable"`. The existing `"Invalid request"` text is about sign-in; give sign-in its own key (`"Invalid sign-in request"`, changed in `functions/lib/identity.js` too with its tests) so `"Invalid request"` can read "takBot didn't understand that request."

- [ ] **Step 1: Failing tests** in `play-discord.spec.js`:
  - with Auto-send on, a player's move creates one pending request `{ type: "move", gameId, uid, discordId, payload: { ply, plyIndex } }`; once answered `done` with the ply applied, the move is on the synced main line and nothing is marked sending;
  - with Auto-send off, nothing is requested until Send is pressed;
  - answered `rejected` with `Out of sync` → the move is gone from the board, the reason is shown, and the board shows the server's position; this also holds in a locked game (the `DELETE_PLY` path Task 6 opened);
  - never answered → after the timeout (pass a short one through `window` in DEV, as `discordClientID` is) the request document is gone, the ply shows `.send-failed`, and retrying creates a new request;
  - a connected non-player and a guest create no request whatever they click.
- [ ] **Step 2: Run** the spec — fail. **Step 3: Implement.** **Step 4: Run** it and `send.spec.js` (native sending must be unchanged) — pass. `cd functions && npm test` — pass.
- [ ] **Step 5: Commit** "Send a Discord game's move through takBot".

### Task 8 (PTN Ninja): Undo, draw and resign

**Files:**

- Modify: `src/components/controls/GameplayControls.vue`, `src/store/online/getters.js`, `src/store/online/actions.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/play-discord.spec.js`

**Interfaces:**

- Consumes: `REQUEST`, `canAct`, `mySeat`; the mirrored document's `state.drawOffer` (the offerer's seat, or null).
- Produces (getters): `canUndoMove` — `canAct`, there is no unsent ply, the main line isn't empty, and the last move was mine (it is the opponent's turn, or the game is against myself); `drawOffer` — `"mine"`, `"theirs"` or `null`. Actions: `UNDO_MOVE`, `OFFER_DRAW` (also accepts), `RESIGN` branching to `REQUEST` for a mirrored game; each sends `{ plyIndex: syncedPlyCount }` and shows a rejection with `notifyError`.

takBot's rules, not online v1's: undo needs no consent; a draw offer can't be withdrawn or declined, it lapses when anyone moves. So for a mirrored game `GameplayControls` shows:

- **Undo**: removes an unsent move if there is one (as now); otherwise enabled only when `canUndoMove`, and asks takBot. No request menu.
- **Draw**: "Offer Draw" when there's no offer; disabled and lit, with the tooltip `request.drawOffered`, when the offer is mine; "Accept Draw" when it's theirs, lit as an opponent's request is today, asking for confirmation (`confirm.acceptDraw`).
- **Resign**: as now (`confirm.resign`), then asks takBot. `canResign` is true for a mirrored game's player.
- A refused native resign shows nothing today (`GameplayControls.vue:493`); catch it in both branches.

New strings: flat `"Accept Draw"`; `confirm.acceptDraw` "Accept the draw and end the game?"; `request.drawOffered` "You offered a draw".

- [ ] **Step 1: Failing tests**: Undo is enabled right after my move is synced and disabled after the opponent replies, and creates `{ type: "undo", payload: { plyIndex } }`; with `state.drawOffer` the opponent's seat the Draw button reads Accept Draw and, confirmed, creates a `draw` request; with it mine the button is disabled; with none it offers; Resign, confirmed, creates a `resign` request and, cancelled, none; a `rejected` answer shows its reason; none of the native request menu (`.request-menu`) appears in a mirrored game. `requests.spec.js` (native) still passes.
- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** `play-discord.spec.js`, `requests.spec.js`, `end.spec.js` — pass.
- [ ] **Step 5: Commit** "Undo, draw and resign in a Discord game".

### Task 9 (PTN Ninja): Rematch

**Files:**

- Modify: `src/store/online/getters.js`, `src/store/online/actions.js`, `src/components/controls/ShareButton.vue`, `src/store/game/actions.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/play-discord.spec.js`

**Interfaces:**

- Produces: getter `canRematch` — the current game is mirrored and ended, `discord.exists === true`, and `user.discordId` is in `config.discordIds`. Action `REMATCH` — `REQUEST({ type: "rematch", gameId, payload: {} })`, then `OPEN_DISCORD_GAME(result.gameId)`.
- `OPEN_DISCORD_GAME(id)`: `OPEN_GAME({ id, isPrivate: false, force: true })`, retried every second for up to 10 s while it fails with `Game unavailable` (takBot answers before the mirror's write lands). Used by Task 10 too.

Where it shows: a "Rematch" item in the Share menu beside "Open in Discord" (`ShareButton.vue:265`), and as the action of a notice (`hint.gameEndedRematch`, "The game is over. Play again?") shown to a player when a mirrored game they have open ends. If the opponent starts the rematch first, takBot answers "There's still a game in progress!"; show it.

- [ ] **Step 1: Failing tests**: a player of an ended game whose thread exists has Rematch in the Share menu; a non-player hasn't; nor has a player once `discord.exists` is false; choosing it creates the request, and answered `done` with `{ gameId }` of a game seeded a second later, that game opens; the end-of-game notice appears for a player when the game ends while open, and not for a spectator.
- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** "Start a rematch of a Discord game".

### Task 10 (PTN Ninja): Start a game against someone on Discord

**Files:**

- Create: `src/components/controls/DiscordOpponent.vue`
- Modify: `src/dialogs/AddGame.vue`, `src/store/online/actions.js`, `src/store/ui/state.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/play-discord.spec.js`, `tests/e2e-online/helpers.js` (`seedProfile(id, { name, avatar, connected })`)

**Interfaces:**

- Consumes: `REQUEST`, `OPEN_DISCORD_GAME`; `<prefix>profiles/{discordId}` = `{ name, avatar, connected, updatedAt }` (readable by any signed-in account).
- Produces: `online/LOAD_PROFILES(): Promise<{ id, name, avatar }[]>` — up to 500 of `` `${GAMES_PREFIX}profiles` `` by `updatedAt` descending, fetched once per dialog; `online/START_DISCORD_GAME(payload)` — `REQUEST({ type: "newGame", gameId: null, payload, timeout: 30000 })` then `OPEN_DISCORD_GAME`. `DiscordOpponent.vue`: `v-model` is a Discord id; a `q-select` with `use-input`, filtering the loaded profiles by name without regard to case, the caller left out, each row the avatar and name.

The form: in `AddGame.vue`'s New tab the Local/Online toggle becomes **Local / Discord** (the owner's decision; a Playtak choice with its own inputs will join it later, so keep the type a named value, `"local" | "discord"`, and the Discord inputs in their own block rather than behind a boolean). The route `/add/new/online` and `play-online` become `/add/new/discord`. A guest or an account without Discord who chooses Discord sees, in place of the form, the line `hint.discordGameSignIn` ("Sign in with Discord to start a game there.") and the Sign in with Discord button. PTN Ninja's own online games can no longer be started from the dialog; their code (`online/CREATE_GAME`, the callables, `JoinGame.vue`) is left alone, and the e2e specs that started one through the dialog (`flow.spec.js` and any other that clicks the Online toggle) start it through `online/CREATE_GAME` instead, keeping what they assert. `LoadOnline.vue`'s add button goes to `/add/new/discord`. Choosing it shows `DiscordOpponent`, the seat toggle (white / black / random), `GameInfo` limited to what `/tak` takes (size, tps, komi, opening, flats/caps and the per-player counts), a new **Reminder** select (`inactiveInterval`: 1, 2, 3 or 7 days, or never — `864e5`, `1728e5`, `2592e5`, `6048e5`, `-1`; default 1 day) and the display toggles (scratchboard, showRoads, flatCounts, stackCounts). No private toggle, no player name, no blind. Komi is limited to ±4.5 here, takBot's range. Defaults are remembered in `ui.discordConfig`, as `ui.onlineConfig` is. Submitting disables the form until takBot answers, then opens the game; a rejection is shown and the form stays.

Avatars come from `cdn.discordapp.com`, and hosting sends `Cross-Origin-Embedder-Policy: require-corp`: load them with `crossorigin="anonymous"` and fall back to `PlayerAvatar`'s identicon on error. Check in the built app, not only the dev server, that they load.

- [ ] **Step 1: Failing tests**: New Game offers Local and Discord and no Online; a guest and a registered account without Discord see the sign-in line and button under Discord and no form; a connected account sees seeded profiles, filtered as it types, without itself; submitting creates one `newGame` request whose payload carries exactly the fields chosen (`opponentId`, `color`, `size`, `komi`, `opening`, `inactiveInterval`, the flags) and nothing the form didn't set; answered `done` with a `gameId`, that game opens and the dialog closes; answered `rejected` with `Opponent not in the server`, the reason shows and the dialog stays; komi 5 can't be submitted.
- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** `play-discord.spec.js` and `flow.spec.js` — pass.
- [ ] **Step 5: Commit** "Start a Discord game from PTN Ninja".

### Task 11 (PTN Ninja): Changelog and the whole suite

**Files:**

- Modify: `changelog/unreleased/takbot-games.json`, `docs/superpowers/plans/2026-12-29-play-discord-games.md` (tick the boxes)

- [ ] **Step 1:** Propose the entry's new wording to the owner and wait for approval before committing it. Proposed: "Sign in with Discord to play your takBot games here: move, undo, draw, resign, rematch or start a new game, and jump to a game's thread from the Share menu." `bump` stays `minor`; `deploy` gains "and the Firestore rules for requests".
- [ ] **Step 2:** `yarn changelog:check`, `yarn lint`, `yarn test:unit`, `cd functions && npm test`, and the whole `tests/e2e-online` suite on freshly started emulators. Report failures with their output; a test that fails in the full run and passes alone is reported as such, not as passing.
- [ ] **Step 3: Commit** "Say in the changelog that Discord games can be played here".

## Rollout (the owner's steps; no agent runs these)

1. In `mirror.json` on the host, for staging first: give the Tak server's entry in `guilds` a `homeChannelId` (a test channel for staging; `#tak-challenges` for production).
2. takBot needs, in the home channel: Send Messages, Create Public Threads, Send Messages in Threads, Manage Threads. It has these wherever `/tak` already works.
3. Push `mirror`, `scripts/deploy.sh staging mirror`, and read `pm2 monit` before and after for the listener's memory.
4. Push `online`: CI deploys the rules and the dev site (`GAMES_PREFIX=staging_`, so it talks to the staging bot).
5. On the dev site, with two Discord accounts: start a game from each side; alternate moves between Discord and PTN Ninja; undo, draw and resign from each side; rematch from each side; stop the staging bot, move, and see the retry; start it and move again.

## Not in this plan

- Chat (plan 5) and notifications (plan 6).
- Removing the code of PTN Ninja's own online games (`gamesPrivate`, the eight callables, `JoinGame.vue`). Task 10 takes away the way to start one; the spec retires the rest, as its own change.
- A Playtak choice in New Game.
- `staging_gamesPublic` has no subcollection clean-up trigger (`functions/index.js:251`); unchanged here.
