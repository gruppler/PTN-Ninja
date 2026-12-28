# takBot Firestore Mirror Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every takBot game on the main Tak server appears in PTN Ninja's database and updates as it is played in Discord, the games takBot has already recorded are imported as finished games, and PTN Ninja lists, opens and follows them (watch only).

**Architecture:** takBot gains a `mirror/` module that listens to the game-change events from plan 1 and, for each change, rebuilds that game's two Firestore documents from takBot's own files and writes them. Writes go through a background queue that retries, so a Discord action never waits on Firebase. PTN Ninja reads the documents with the game sync it already has; this plan only makes that sync safe for a game no PTN Ninja account is seated in.

**Tech Stack:** takBot: Node 18, CommonJS, discord.js 14, TPS-Ninja (submodule, 1.0 line), `node:test`, `firebase-admin` 12. PTN Ninja: Vue 2, Quasar 1, Vuex, Firebase JS SDK v8, Firestore rules, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-20-takbot-discord-design.md` (this worktree).

**Repositories:**

- takBot: Tasks 1 to 6. A new worktree `/home/gruppler/Projects/takBot-mirror` on a new branch `mirror`, cut from `game-core` (plan 1's branch, not yet merged). Paths in those tasks are relative to it.
- PTN Ninja: Tasks 7 to 9. This worktree (`/home/gruppler/Projects/PTN-Ninja-online`, branch `online`).

## Where this plan sits

1. Game core. Done (takBot branch `game-core`, on staging).
2. **Mirror (this plan).** Goals 1, 8 and 9 of the spec, and the watch-only half of goal 3's list.
3. Discord sign-in. `discordId` claim, connect and disconnect, My Games.
4. Requests. Play from PTN Ninja; retires the online v1 callables, private games and `/p/:id`.
5. Chat.
6. Notifications.

Not in this plan, by choice (**my call**, the owner may override):

- The online v1 play code (callables, private games, the New Online Game form) stays as it is until plan 4 replaces it. Nothing here depends on it and its tests keep passing.
- A standing draw offer is mirrored (`state.drawOffer`) but PTN Ninja does not show it until plan 4.
- Public profiles are plan 3's.

## Global Constraints

- **takBot without `mirror.json` behaves exactly as today.** `firebase-admin` is required only after the config is found. `npm test` passes with no config, no emulator and no network.
- **A Discord action never waits on Firebase.** Nothing in a command or in `handleMove` awaits a mirror write. A failed write is logged and retried in the background.
- **takBot's files are the authority.** The mirror only reads them. It writes one file of its own, `data/<channelId>/meta/discord.json`.
- **Only guilds listed in `mirror.json` are mirrored live.** A game whose guild can't be established is not mirrored.
- **Ongoing blind games are never written.** A blind game is mirrored once it has ended.
- **Staging never writes where production reads.** Every collection name takBot writes and the client reads is `<collectionPrefix>gamesPublic`. Production's prefix is empty; staging's is `staging_`.
- **No client can write a mirrored game or its branches.**
- The Firebase service-account key is never committed, never read by an agent, and lives outside the takBot checkouts (the nightly backup zips them).
- Node 18 on the takBot host. Tests run locally with `PATH=~/.nvm/versions/node/v18.20.5/bin:$PATH npm test`.
- takBot tests never touch the real `data/`, `ptn/` or `results.db`, and never contact Discord (`test/helpers.js` from plan 1).
- Nothing in this plan is run against the production Firebase project or the takBot host by an agent. Those steps are under "Rollout" and are the owner's.
- PTN Ninja project rules (`CLAUDE.md`): Vuex only for reading and changing a `Game`; i18n strings in their category, alphabetical; `npx prettier --write` on changed files.
- Commit after each task. No `Co-Authored-By` trailer. Do not push.

## Review Focus

1. **Firestore is down or misconfigured while a game is played.** The move is applied, the board is posted, and takBot's reply is no slower. When Firestore returns, the game's documents match its files. (Task 4)
2. **An undo.** The mirrored main line gets shorter and the documents' `updatedAt` gets later, never earlier: the client ignores a snapshot older than the one it holds. (Tasks 2, 4)
3. **Several changes to one game while a write is in flight.** The last write is the newest state; an older state is never written after a newer one. (Task 4)
4. **Old PTN files.** One-line headers, upper-case squares (`A1`, `B2>`), a leading `1` on a move (`1e2>`), a result token at the end of the moves, two `Date`/`Time` pairs, comments. All parse to the same plies takBot played. (Task 1)
5. **A mirrored game has no PTN Ninja account in either seat.** PTN Ninja must not offer to join it, wait for an opponent in it, or show play controls. (Task 8)

---

## Document shape

Both documents are written whole (`set`, not `update`) from the same reading of the files.

`<prefix>gamesPublic/<gameId>`:

```js
{
  source: "takbot",
  name: "",
  config: {
    isPrivate: false,
    isOpen: false,
    players: [null, null], // PTN Ninja uids: none in this plan
    discordIds: [player1Id, player2Id], // [null, null] when unknown
    playerNames: [player1, player2],
    // flatCounts, stackCounts, showRoads: always written (false when game.json says false, else true); omitted when the game has no game.json
  },
  tags: {
    player1, player2, size, // size a number
    // komi (number, omitted when 0), opening (omitted when "swap"),
    // tps (the starting position, when the game had one),
    // caps, flats, caps1, flats1, caps2, flats2 (numbers, when set),
    // result (when ended)
  },
  state: {
    tps, // current position
    plyIndex, // number of plies on the main line
    hasEnded,
    result, // "" while in progress
    drawOffer, // 1, 2 or null
  },
  discord: { guildId, channelId, parentId, exists }, // null for an import with no channel
  createdBy: null,
  updatedBy: null,
  createdAt, // from the game id: its first 13 digits are Date.now()
  updatedAt, // see below
}
```

`<prefix>gamesPublic/<gameId>/branches/root`:

```js
{ parent: null, name: "root", uid: null, plies: [{ index, ply, comments }], createdAt, updatedAt }
```

`comments` is the list of comments typed with that move (`a1 {nice} {again}` gives `["nice", "again"]`), present only when there are any. PTN Ninja shows them as that move's notes (the owner's decision).

`updatedAt` is the latest modification time among the game's PTN file, its `meta/game.json` and its newest `tps/*.tps` (those that exist). Every change takBot makes rewrites at least one of them, so it only moves forward, and writing the same files twice gives the same value.

## File Structure

takBot:

- `mirror/ptn.js` (new): reads a takBot PTN file's text into tags, plies and result.
- `mirror/build.js` (new): builds the two documents for a game from takBot's files. No Firestore, no Discord.
- `mirror/config.js` (new): reads `mirror.json`.
- `mirror/store.js` (new): the only file that requires `firebase-admin`; writes, marks and deletes a game.
- `mirror/queue.js` (new): per-game background queue with retry.
- `mirror/index.js` (new): resolves a channel's guild, runs the sync step, subscribes to events, sweeps on startup.
- `bot.js` (modify): start the mirror when the client is ready.
- `util.js`, `commands/tak.js`, `commands/rematch.js`, `commands/link.js` (modify): the live link.
- `scripts/import-history.js` (new): the one-time import.
- `mirror.json.template` (new), `.gitignore` (modify: `mirror.json`), `package.json` (modify: dependency, `test:firestore`).
- `test/mirror-*.test.js` (new): run by `npm test`. `test/firestore/*.test.js` (new): run by `npm run test:firestore` against the emulator.

PTN Ninja:

- `firestore.rules`, `firestore.indexes.json`, `functions/test/rules.test.js` (modify).
- `src/store/online/actions.js`, `getters.js` (modify): the prefix; mirrored games.
- `src/components/controls/GameTable.vue`, `ShareButton.vue` (modify).
- `src/i18n/en-us/index.js` (modify).
- `tests/e2e-online/takbot.spec.js` (new), `tests/e2e-online/helpers.js` (modify).
- `changelog/unreleased/takbot-games.json` (new).

---

### Task 1: Read a takBot PTN file

**Files:**

- Create: `mirror/ptn.js`, `test/mirror-ptn.test.js`

**Interfaces:**

- Produces: `parsePtn(text: string): { tags: object, plies: { ply: string, comments: string[] }[], result: string }`

  - `tags`: keys lower-cased (`player1`, `size`, `komi`, `opening`, `tps`, `caps`, ...), values as strings, `date`/`time`/`site`/`result` left out. When a tag appears twice the first is kept, except `result`.
  - `plies`: each as takBot writes a move today: `util.parsePly` then `new Ply(...)` then `toString()` (the override near the top of `util.js`), so `A1` becomes `a1`, `1e2>` becomes `e2>`. `comments` holds the text of each `{...}` that follows the ply, trimmed, in order; `[]` when there are none. A comment before the first ply is dropped.
  - `result`: the `Result` tag, else a result token ending the moves, else `""`.
  - Throws `Error("Unreadable PTN: <token>")` on a body token that is neither a ply nor a result.

- [ ] **Step 1: Write the failing tests** in `test/mirror-ptn.test.js`, with these inputs (copied from real files, names changed):

```js
const ONE_LINE_2021 =
  '[Player1 "ann"][Player2 "bob"][Size "6"][Komi "3"][Opening "no-swap"] c3 d4 Cc2 c2+ 4e4+22';
const ONE_LINE_2022 =
  '[Date "2022.01.25"][Time "08:30:06"][Site "https://github.com/humanat/takBot"][Player1 "ann"][Player2 "bob"][Size "6"][Komi "0"][Opening "swap"][Date "2022.01.25"][Time "12:33:16"][Result "0-R"] a6 A1 d4 B2> 1e2> Sc5 3e3<12 0-R';
const MULTI_LINE_2026 =
  '[Date "2026.12.21"]\n[Time "16:45:35"]\n[Result "0-R"]\n[Date "2026.12.19"]\n[Time "23:26:22"]\n[Site "https://github.com/humanat/takBot"]\n[Player1 "ann"]\n[Player2 "bob"]\n[Size "5"]\n[Opening "double black stack"]\n c3 a1 {nice} c2 3c3<12\n0-R';
const ONGOING =
  '[Date "2026.12.21"]\n[Time "10:29:42"]\n[Player1 "ann"]\n[Player2 "bob"]\n[Size "5"]\n[TPS "x5/x5/x5/x5/x5 1 1"]\n[caps "0"]\n a1 a5';
```

Assertions:

- `ONE_LINE_2021`: `tags` deep-equals `{ player1: "ann", player2: "bob", size: "6", komi: "3", opening: "no-swap" }`; the plies' `ply` values deep-equal `["c3", "d4", "Cc2", "c2+", "4e4+22"]` and every `comments` is `[]`; `result === ""`.
- `ONE_LINE_2022`: the `ply` values deep-equal `["a6", "a1", "d4", "b2>", "e2>", "Sc5", "3e3<12"]`; `result === "0-R"`; `tags` has no `date`, `time`, `site` or `result`.
- `MULTI_LINE_2026`: `plies` deep-equals `[{ ply: "c3", comments: [] }, { ply: "a1", comments: ["nice"] }, { ply: "c2", comments: [] }, { ply: "3c3<12", comments: [] }]`; `result === "0-R"`; `tags.opening === "double black stack"`.
- `ONGOING`: `tags.tps === "x5/x5/x5/x5/x5 1 1"`, `tags.caps === "0"`, the `ply` values deep-equal `["a1", "a5"]`, `result === ""`.
- `parsePtn('[Size "5"] a1 {one} {two} b2')` gives `comments` `["one", "two"]` on the first ply and `[]` on the second.
- `parsePtn('[Size "5"] a1 zz9')` throws `/Unreadable PTN: zz9/`.
- A header with no moves gives `plies` `[]`.

- [ ] **Step 2: Run** `npm test` and see the new file fail (`Cannot find module '../mirror/ptn'`).
- [ ] **Step 3: Implement `parsePtn`.** Results are `R-0`, `0-R`, `F-0`, `0-F`, `1-0`, `0-1`, `1/2-1/2`.
- [ ] **Step 4: Run** `npm test`; everything passes.
- [ ] **Step 5: Commit** `Read takBot's PTN files for the mirror`.

---

### Task 2: Build a game's documents from takBot's files

**Files:**

- Create: `mirror/build.js`, `test/mirror-build.test.js`

**Interfaces:**

- Consumes: `parsePtn` (Task 1); `paths.channelDir`, `paths.ptnFile`, `paths.resultsFile`; `util.getGameData`, `util.isGameOngoing`.
- Produces:

  - `replay(tags: object, plies: { ply: string }[]): { tps: string, result: string }` — plays the plies on a TPS-Ninja `Board` from `tags.tps` or an empty board. Build the board the way `TPS-Ninja/src/PTNtoTPS.js` does, passing `"swap"` for a `"no-edge swap"` opening as `util.drawBoard` does. `result` is the board's own result, `""` if the game hasn't ended on the board. Throws if a ply is illegal.
  - `buildGame({ gameId, channelId, discord }): { game, root } | null`
    - `channelId` and `discord` may be `null` (an import with no channel folder).
    - Returns `null` when there is no PTN file; when the game is ongoing and `blind`; or when the game has ended and has no result (in the PTN or in `results.db`).
    - Ongoing (the channel's `tps/` exists **and** its `game.json` has this `gameId`): `state.tps` is the first line of the newest tps file, `hasEnded` false, `result` `""`, `drawOffer` from `gameData.drawOffer` when its `tps` equals the current position (`1` if its `playerId` is `player1Id`, else `2`), otherwise `null`.
    - Ended: `state.tps` from `replay`, `hasEnded` true, `drawOffer` null. A replay that throws makes `buildGame` throw `Error("Can't replay <gameId>: <reason>")`.
    - `config.discordIds` and `config.playerNames` come from the channel's `game.json` when it has this `gameId`; otherwise ids are `[null, null]` and names are the PTN's `Player1`/`Player2`.
    - Shape, `createdAt` and `updatedAt` exactly as in "Document shape".
  - `resultFromHistory(gameId): string` — the last column of that game's row in `results.db`, or `""`.

- [ ] **Step 1: Write the failing tests** in `test/mirror-build.test.js`, using `useTempRoot` and plan 1's seeded-game helper to create real files by running real actions (`startGame`, `handleMove`, `/undo`, `/draw`, `/resign` through `runRemote`):

  - **start**: after `startGame` (size 5, komi 2, opponent ids `"1"`/`"2"`), `buildGame` gives `source: "takbot"`, `config.players` `[null, null]`, `config.discordIds` `["1", "2"]` in seat order, `tags.size === 5`, `tags.komi === 2`, no `tags.opening`, `state` `{ tps: "x5/x5/x5/x5/x5 1 1", plyIndex: 0, hasEnded: false, result: "", drawOffer: null }`, `root.plies` `[]`, `discord` equal to the one passed in.
  - **moves**: after two moves, `root.plies` deep-equals `[{ index: 0, ply: "a1" }, { index: 1, ply: "e5" }]` (no `comments` key on a move without any), `state.plyIndex === 2`, and `state.tps` equals `getGameData(...).tps`.
  - **comments**: after a move sent as `c3 {nice} {again}`, its entry is `{ index: 2, ply: "c3", comments: ["nice", "again"] }`.
  - **undo moves time forward**: build, wait 20 ms, `/undo`, build again: `root.plies.length` drops by one and the second `updatedAt` is `>=` the first; `game.updatedAt` and `root.updatedAt` are equal.
  - **draw offer**: after player 2 offers, `state.drawOffer === 2`; after the next move, `null`.
  - **ended by resignation**: `state.hasEnded === true`, `state.result` and `tags.result` equal the result takBot announced, `state.tps` equals the position before resigning.
  - **ended on the board**: play a 3x3 road; `state.result === "R-0"`.
  - **custom start**: a game started with a TPS and `caps: 0` has `tags.tps` equal to it and `tags.caps === 0`.
  - **blind**: an ongoing blind game builds `null`; the same game after resignation builds a game.
  - **no PTN**: `buildGame({ gameId: "nope", channelId: null, discord: null }) === null`.
  - **import shape**: write `ONE_LINE_2022` from Task 1 as `ptn/16430994061108f8e.ptn` with no channel folder; `buildGame` gives `discordIds` `[null, null]`, `playerNames` `["ann", "bob"]`, `discord: null`, `state.result === "0-R"`, and `createdAt.getTime() === 1643099406110`.
  - **result from history**: a PTN with moves and no result, plus a `results.db` row for it ending `, 1-0`, builds with `state.result === "1-0"`; without the row it builds `null`.
  - **rematch**: after a game ends and `/rematch` starts another in the same channel, `game.json` belongs to the new game, so `buildGame` for the old `gameId` gives the ended game with `discordIds` `[null, null]` and does not throw. (Task 4 makes sure the old game is not rebuilt after the rematch, so its mirrored ids are kept.)

- [ ] **Step 2: Run** `npm test`; the new file fails.
- [ ] **Step 3: Implement `replay`, `resultFromHistory`, `buildGame`.**
- [ ] **Step 4: Run** `npm test`; everything passes.
- [ ] **Step 5: Commit** `Build a game's mirror documents from its files`.

---

### Task 3: Config and the Firestore store

**Files:**

- Create: `mirror/config.js`, `mirror/store.js`, `mirror.json.template`, `test/mirror-config.test.js`, `test/firestore/firebase.json`, `test/firestore/store.test.js`
- Modify: `package.json`, `.gitignore`

**Interfaces:**

- Produces, from `mirror/config.js`:
  - `loadConfig(file = path.join(__dirname, "..", "mirror.json")): object | null` — `null` when the file is missing. Otherwise the parsed file with defaults `guilds: {}`, `appUrl: null`. Throws `Error("mirror.json: <what>")` when `projectId` or `collectionPrefix` is missing (`""` is production's), when `appUrl` isn't an http(s) URL, when `collectionPrefix` has characters outside `[A-Za-z0-9_]`, or when the JSON is invalid.
- `mirror.json.template`:

```json
{
  "projectId": "your-firebase-project",
  "credentials": "/absolute/path/outside/this/folder/service-account.json",
  "collectionPrefix": "",
  "appUrl": "https://ptn.ninja",
  "guilds": { "your-guild-id": { "homeChannelId": "your-channel-id" } }
}
```

- Produces, from `mirror/store.js`:
  - `openStore(config): Store` — requires `firebase-admin` here, not at the top of any other file. With `FIRESTORE_EMULATOR_HOST` set it needs no credentials; otherwise it reads the key at `config.credentials`. Firestore is created with `preferRest: true` (the host has 848 MB for two bots; plan 4 revisits this when it adds listeners).
  - `Store.writeGame(gameId, { game, root }): Promise<void>` — one batch, both documents, `set` without merge.
  - `Store.markChannelGone(gameId): Promise<void>` — sets `discord.exists` to `false` if the document exists and its `discord` is not null; otherwise does nothing.
  - `Store.deleteGame(gameId): Promise<void>` — deletes the root branch and the game; no error if they are missing.
  - `Store.collection: string` — `<prefix>gamesPublic`.
- `package.json`: dependency `"firebase-admin": "^12.1.0"`; script `"test:firestore": "npx -y firebase-tools@13 emulators:exec --config test/firestore/firebase.json --only firestore --project demo-takbot \"node --test test/firestore/*.test.js\""`.
- `test/firestore/firebase.json`: `{ "emulators": { "firestore": { "port": 4990 }, "ui": { "enabled": false } } }`.
- `.gitignore`: add `mirror.json`.

- [ ] **Step 1: Write the failing config tests** (`test/mirror-config.test.js`, part of `npm test`): missing file gives `null`; the template's contents load with the defaults filled; a file without `projectId` throws `/mirror.json: /`; `"collectionPrefix": "a/b"` throws.
- [ ] **Step 2: Write the failing store tests** (`test/firestore/store.test.js`), each against `openStore({ projectId: "demo-takbot", collectionPrefix: "t_" })`, reading back with the same admin Firestore:
  - `writeGame` then read: the game and `branches/root` exist under `t_gamesPublic`, `createdAt` is a Timestamp equal to the Date written.
  - `writeGame` twice with a shorter `root.plies` the second time leaves the shorter list (no merge).
  - `markChannelGone` on a game with `discord.exists: true` sets it `false` and leaves `state` untouched; on a game with `discord: null` changes nothing; on a missing game creates nothing.
  - `deleteGame` removes both documents; calling it again resolves.
  - A store with prefix `""` and one with `"t_"` do not see each other's game.
- [ ] **Step 3: Run** `npm test` (config tests fail) and `npm run test:firestore` (store tests fail).
- [ ] **Step 4: Implement** `loadConfig` and `openStore`; add the dependency (`npm install`), the script, the template and the ignore line.
- [ ] **Step 5: Run both**; all pass. Confirm `npm test` still passes with `node_modules/firebase-admin` temporarily renamed away (nothing outside `mirror/store.js` loads it), then restore it.
- [ ] **Step 6: Commit** `Add the mirror's config and Firestore store`.

---

### Task 4: Mirror every change, and everything on startup

**Files:**

- Create: `mirror/queue.js`, `mirror/index.js`, `test/mirror-queue.test.js`, `test/mirror-sync.test.js`, `test/firestore/sync.test.js`
- Modify: `bot.js`

**Interfaces:**

- Consumes: `gameEvents` (`events.js`: `"changed"` with `{ channelId, kind, gameId }`), `buildGame` (Task 2), `Store` (Task 3), `loadConfig`.
- Produces, from `mirror/queue.js`:
  - `createQueue({ run, delays = [5e3, 15e3, 60e3, 300e3], setTimeout = global.setTimeout, onError = console.error })` returning `{ push(key, job), idle(): Promise<void> }`.
  - One `run(job)` at a time per key. A `push` for a key that is running or waiting replaces the waiting job (only the newest is kept). A `run` that rejects is retried after the next delay, the last delay repeating for ever, unless a newer job for that key has arrived, which runs instead. `push` never throws and returns nothing.
- Produces, from `mirror/index.js`:
  - `resolveDiscord(client, channelId): Promise<{ guildId, parentId } | null>` — reads `data/<channelId>/meta/discord.json`; if absent, `client.channels.fetch(channelId)`, takes `guildId` and `parentId`, and writes the file. `null` when the channel can't be fetched or the channel folder is gone.
  - `syncGame({ store, config, client }, { channelId, gameId }): Promise<void>`, the idempotent step:
    1. No PTN file for `gameId`: `store.deleteGame(gameId)`.
    2. Else no channel folder: `store.markChannelGone(gameId)`.
    3. Else the channel's `game.json` has a different `gameId` (a rematch has started): do nothing.
    4. Else `resolveDiscord`; `null`, or a guild not in `config.guilds`: do nothing.
    5. Else `buildGame` with `discord: { guildId, channelId, parentId, exists: true }`; `null` does nothing, otherwise `store.writeGame`.
  - `start(client, { config = loadConfig(), store } = {}): { stop(), idle() } | null` — `null` and no side effect when there is no config. Otherwise opens the store (unless given one), subscribes to `gameEvents` pushing `{ channelId, gameId }` to a queue keyed by `gameId`, and pushes one job for every `data/*/meta/game.json` that has a `gameId`. A config that fails to load is logged and `start` returns `null`: takBot still runs.
- `bot.js`: in the `ClientReady` handler, after the timers are restored, `require("./mirror").start(client)`.

- [ ] **Step 1: Write the failing queue tests** (`test/mirror-queue.test.js`), with a fake `setTimeout` that records delays and lets the test fire them:
  - Two pushes for one key while the first runs: `run` is called twice in all, the second time with the second job; a third job pushed before the second starts replaces it.
  - Different keys run independently.
  - `run` rejecting twice then resolving: delays requested are `5000` then `15000`, then no more.
  - `run` rejecting six times: the delays end `300000, 300000`.
  - A newer job pushed while a retry is waiting runs when the timer fires, and the failed job is not run again.
  - `push` returns `undefined` synchronously even when `run` throws synchronously.
- [ ] **Step 2: Write the failing sync tests** (`test/mirror-sync.test.js`, no emulator) with a fake store recording calls and a fake client whose `channels.fetch(id)` returns `{ guildId: "g1", parentId: "p1" }`; config `{ guilds: { g1: {} } }`:
  - Start, move, undo, draw offer, resign, each followed by `await mirror.idle()`: the last `writeGame` call's documents deep-equal `buildGame` run by the test.
  - `resolveDiscord` writes `meta/discord.json` once and does not call `channels.fetch` again.
  - A game in guild `g2`: no store call.
  - `channels.fetch` rejecting: no store call, nothing thrown.
  - `/end` (cancel): `deleteGame(gameId)`.
  - `removeChannelFolder` on an ended game: `markChannelGone(gameId)`; on an ongoing game: `deleteGame(gameId)`.
  - Rematch: `writeGame` for the new `gameId`; a late job for the old `gameId` makes no store call.
  - **Review Focus 1:** with a store whose `writeGame` never resolves, `handleMove` through `runRemote` resolves `{ ok: true }` and the fake channel has the board post.
  - **Review Focus 1:** with a store whose `writeGame` rejects, the same, and nothing is thrown or left as an unhandled rejection (`process.on("unhandledRejection")` in the test fails it).
  - Startup: with two seeded channels (one ongoing, one ended) and no events, `start` then `idle` gives one `writeGame` per game.
  - `start` with `config: null` returns `null`, and `gameEvents.listenerCount("changed")` is unchanged.
- [ ] **Step 3: Write the failing emulator test** (`test/firestore/sync.test.js`): play start, two moves, undo and a resignation with a real store and prefix `s_`; after `idle`, the documents read from the emulator equal `buildGame`'s (dates compared by `getTime()`).
- [ ] **Step 4: Run** `npm test` and `npm run test:firestore`; the new tests fail.
- [ ] **Step 5: Implement** the queue, `resolveDiscord`, `syncGame`, `start`, and the `bot.js` line.
- [ ] **Step 6: Run both**; all pass.
- [ ] **Step 7: Commit** `Mirror every game change to Firestore`.

---

### Task 5: A link from the thread to the live game

**Files:**

- Modify: `util.js`, `commands/tak.js`, `commands/rematch.js`, `commands/link.js`, `mirror/index.js`
- Create: `test/mirror-link.test.js`

**Interfaces:**

- Produces, in `util.js`: `setLiveLink(fn | null)` and `liveLink(channelId, gameId): string` — `""` unless a function is set, in which case its return value (also `""` when it returns nothing).
- `mirror/index.js` `start` calls `setLiveLink` with a function returning `` `${config.appUrl}/g/${gameId}` `` when `config.appUrl` is set, the channel has a `meta/discord.json` whose guild is in `config.guilds`, and the game is not blind; `stop()` clears it. `startGame` resolves the guild before its first post when a mirror is running, so the link is there for a new thread: `mirror/index.js` exports `prepareChannel(channelId): Promise<void>` (a no-op when not started) and `startGame` awaits it with a 2-second cap, continuing without the link if it is slow or fails.
- Message text, when `liveLink` is not `""`:
  - The first board post of a game (`startGame` and `/rematch`) ends with a new line: `[Watch live on PTN Ninja](<URL>)` (the angle brackets stop Discord embedding a preview).
  - `/link` with no `game` option adds a line before its existing link: `Live: <URL>`.
- With no mirror, every message is byte-for-byte what it is today (plan 1's tests prove it and must pass unchanged).

- [ ] **Step 1: Write the failing tests**: with `setLiveLink(() => "https://x.test/g/G")`, the start post, the rematch post and `/link` contain the lines above; with `setLiveLink(null)` they equal the text asserted in plan 1's tests; a `prepareChannel` that never resolves delays `startGame` by no more than the cap (use fake timers) and the post has no link.
- [ ] **Step 2: Run** `npm test`; they fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm test`; everything passes, including every plan 1 test untouched (check `git diff --stat` shows no plan 1 test file changed).
- [ ] **Step 5: Commit** `Link a mirrored game's thread to PTN Ninja`.

---

### Task 6: Import the recorded games

**Files:**

- Create: `scripts/import-history.js`, `mirror/import.js`, `test/mirror-import.test.js`, `test/firestore/import.test.js`
- Modify: `package.json` (script `"import-history": "node scripts/import-history.js"`), `README.md` (a short "Mirror" section: `mirror.json`, the two test commands, the import)

**Interfaces:**

- Consumes: `buildGame`, `Store`, `loadConfig`.
- Produces, from `mirror/import.js`: `importHistory({ store, dryRun = false, log = console.log }): Promise<{ imported: string[], ongoing: string[], noResult: string[], failed: { gameId, reason }[] }>`
  - Every `ptn/*.ptn`. A game id found in a `data/*/meta/game.json` whose channel has a `tps/` folder is `ongoing` and skipped (the live mirror owns it).
  - For a game id found in a `data/*/meta/game.json` without `tps/`, `buildGame` gets that `channelId`, and `discord` from its `meta/discord.json` (`exists: true`) if the file is there, else `null`. Every other game gets `channelId: null, discord: null`.
  - `buildGame` returning `null` puts the id in `noResult`; throwing puts it in `failed` with the message; neither stops the run.
  - Writes are sequential, at most 20 a second; `dryRun` builds everything and writes nothing.
- `scripts/import-history.js [--dry-run]`: loads the config (exits 1 with a message if there is none), runs `importHistory`, prints the collection, the four counts and the `failed` list. It stops after 10 failed writes in a row, and exits 1 if any write failed (0 when the only failures are unreadable files).

- [ ] **Step 1: Write the failing tests** (`test/mirror-import.test.js`, fake store): four PTN files in a temp root (one ended with a result, one ended belonging to a channel folder with `game.json` and `discord.json`, one ongoing with `tps/`, one with moves and no result) plus one with an illegal ply. Assert the four lists; that the channel game's `discordIds` are its `game.json`'s; that `dryRun` makes no store call and returns the same lists; that running twice calls `writeGame` with equal documents both times.
- [ ] **Step 2: Write the failing emulator test** (`test/firestore/import.test.js`): import two games, run again, the collection holds exactly two games.
- [ ] **Step 3: Run both suites**; the new tests fail.
- [ ] **Step 4: Implement** `importHistory`, the script, the `package.json` script and the README section.
- [ ] **Step 5: Run both suites**; all pass.
- [ ] **Step 6: Commit** `Add the one-time import of recorded games`.

---

### Task 7: Rules and indexes for mirrored games

**Repository:** PTN Ninja (`online`).

**Files:**

- Modify: `firestore.rules`, `firestore.indexes.json`, `functions/test/rules.test.js`

**Interfaces:**

- Produces: a `staging_gamesPublic/{game}` block (and its `branches/{branch}`) with the same read rules as `gamesPublic` and no write of any kind. In `gamesPublic`, `allow delete` additionally requires `existingData().get('source', '') != 'takbot'`.
- `firestore.indexes.json`: the `(state.hasEnded ASC, updatedAt DESC)` index repeated for collection group `staging_gamesPublic`.

- [ ] **Step 1: Write the failing rules tests**, seeding a mirrored game (`source: "takbot"`, `config.players: [null, null]`, `createdBy: null`, `config.isOpen: false`) and its root branch in `gamesPublic` and in `staging_gamesPublic`:
  - An anonymous signed-in user can `get` the game, `list` the collection and `get` `branches/root`, in both collections.
  - A signed-out client can do none of those.
  - No client (anonymous or registered) can `set`, `update` or `delete` the game or `branches/root`, or create `branches/other`, in either collection.
  - A mirrored game with `config.isOpen: true` and `createdBy` equal to the caller's uid still can't be deleted by that caller.
  - The existing rules tests pass unchanged.
- [ ] **Step 2: Run** `cd functions && npm test`; the new tests fail.
- [ ] **Step 3: Edit the rules and the indexes.**
- [ ] **Step 4: Run** `cd functions && npm test`; all pass.
- [ ] **Step 5: Commit** `Let clients read mirrored takBot games and never write them`.

---

### Task 8: Open and follow a mirrored game

**Repository:** PTN Ninja (`online`).

**Files:**

- Modify: `src/store/online/actions.js`, `src/store/online/getters.js`, `src/components/controls/GameTable.vue`, `tests/e2e-online/helpers.js`
- Create: `tests/e2e-online/takbot.spec.js`

**Interfaces:**

- Produces:
  - `GAMES_PUBLIC` in `src/store/online/actions.js`: `` `${process.env.GAMES_PREFIX || ""}gamesPublic` ``, used wherever the string `"gamesPublic"` names a Firestore path today (`gamePath`, `LISTEN_GAME`, `LISTEN_PUBLIC_GAMES`, `REMOVE_GAME`). Vuex state keys keep their names. `GAMES_PREFIX` comes from `.env` through the existing `dotenv` line in `quasar.conf.js`; unset means production's collection.
  - Getter `online/isMirrored`: the current online game's document has `source === "takbot"`.
  - For a mirrored game: `OPEN_GAME` resolves `{ joinable: false }`; `online/mySeat` is `0`; nothing in the UI that is driven by an empty seat ("waiting for an opponent", Join, Send, Resign, the request buttons) is shown. Find those with `grep -rn "includes(null)\|isOpen\|joinable" src` and gate each on the game not being mirrored.
  - **Move comments become notes.** When `APPLY_REMOTE` appends a server ply that has `comments`, that local ply's notes are set to them, through a Vuex action (`game/SET_NOTES` or a sibling that, like `APPEND_PLIES` with `liveSync`, is not recorded in the undo history). Notes are set only as the ply arrives, so a note the viewer adds afterwards is kept; a ply removed by an undo takes its notes with it.
  - `GameTable.vue`: a mirrored game is listed under Ongoing or Recent by `state.hasEnded` like any other; its players column shows `tags.player1` and `tags.player2`; it has no remove button.
- `tests/e2e-online/helpers.js` gains `seedTakbotGame(id, { plies = [], hasEnded = false, result = "", discord = null })` and `setTakbotPlies(id, plies, { hasEnded, result })` (a ply is a string, or `{ ply, comments }`), writing the documents in "Document shape" to the emulator the way `createAccount` writes `names` (REST, `Authorization: Bearer owner`), with `updatedAt` set to the time of the call. `state.tps` may be left as the empty board: the client builds the position from the plies.

- [ ] **Step 1: Write the failing e2e spec** (`tests/e2e-online/takbot.spec.js`; needs `yarn emulate` and the dev server, as the other online specs do):
  - A seeded ongoing 5x5 game with plies `["a1", "e5", "c3"]` appears in the Ongoing list with both player names; opening it shows three plies in the PTN panel and the URL is `/g/<id>`.
  - While it is open, `setTakbotPlies` with a fourth ply: the fourth ply appears without a reload.
  - `setTakbotPlies` adding `{ ply: "d4", comments: ["nice", "again"] }`: the Notes panel shows both notes on that move; a seeded game whose second ply has a comment shows it on opening.
  - `setTakbotPlies` with the first two plies only (an undo in Discord): the PTN panel shows two plies.
  - `setTakbotPlies` with `hasEnded: true, result: "R-0"`: the result shows, and the game moves from Ongoing to Recent.
  - As a registered user: the open game shows no Join, Send or Resign control and no "waiting for an opponent" text. (Review Focus 5.)
  - As an anonymous guest: the game opens and follows the same way.
  - Opening `/g/<missing id>` shows the existing "Game unavailable" message.
- [ ] **Step 2: Run** the spec; it fails.
- [ ] **Step 3: Implement** the prefix constant, the getter, the gates and the list changes.
- [ ] **Step 4: Run** the whole online e2e suite, `yarn lint` and `yarn test:unit`; all pass. Run `npx prettier --write` on the changed files.
- [ ] **Step 5: Commit** `Open and follow mirrored takBot games`.

---

### Task 9: The link to the Discord thread, and the changelog entry

**Repository:** PTN Ninja (`online`).

**Files:**

- Modify: `src/store/online/getters.js`, `src/components/controls/ShareButton.vue`, `src/i18n/en-us/index.js`, `tests/e2e-online/takbot.spec.js`
- Create: `changelog/unreleased/takbot-games.json`

**Interfaces:**

- Produces:
  - Getter `online/discordUrl`: `` `https://discord.com/channels/${guildId}/${channelId}` `` for the current game when it has `discord` with `exists === true`; otherwise `null`.
  - `ShareButton.vue`: an action `Open in Discord` (icon: the one already used for Discord in Help, see the `discord` string's use) shown when `online/discordUrl` is not null, opening the URL in a new tab.
  - i18n: `"Open in Discord": "Open in Discord"`, in the top-level strings, alphabetical.
- Changelog entry, in the format `changelog/unreleased/README.md` gives, `bump` minor, one `added` change. The owner approves the wording by approving this plan; do not reword it:

  > Watch Discord games played through takBot: find them under Online, and jump to a game's Discord thread from the Share menu.

- [ ] **Step 1: Extend the e2e spec**: a game seeded with `discord: { guildId: "1", channelId: "2", parentId: "3", exists: true }` has an `Open in Discord` action in the Share menu whose target is `https://discord.com/channels/1/2`; one seeded with `exists: false`, and one with `discord: null`, has none.
- [ ] **Step 2: Run** the spec; the new cases fail.
- [ ] **Step 3: Implement** the getter, the action and the string; write the entry; run `yarn changelog:check`.
- [ ] **Step 4: Run** the online e2e suite, `yarn lint`; all pass. Run `npx prettier --write` on the changed files.
- [ ] **Step 5: Commit** `Link a mirrored game to its Discord thread`.

---

## Rollout (the owner's steps; no agent runs these)

In order. Each is reversible except the import, which only adds documents and can be run again.

1. **Service account.** In the `ptn-ninja` Firebase project, create a service account with the Cloud Datastore User role and a key. Put the key on the host at `/root/takbot-firebase/key.json` (mode 600), outside both checkouts.
2. **Rules, indexes and functions.** Pushing `online` deploys them (`.github/workflows/deploy.yml`), before it deploys the dev site. They are the whole Firebase project's, production included: the push publishes `online`'s rules file, with the online v1 rules that are not in production today, and redeploys every function, `png`, `gif` and `short` among them. The functions are needed because `joinGame` now refuses a mirrored game. The workflow's service account needs the roles to deploy functions and Firestore rules and indexes, not only hosting. By hand instead: `firebase deploy --only firestore:rules,firestore:indexes,functions` from this worktree.
3. **Staging config.** In `/root/takBot-staging`, write `mirror.json` from the template: `collectionPrefix` `"staging_"`, `appUrl` the dev site (`ptn-ninja-dev`, the one built from `online`), `guilds` the server the staging bot plays in. Deploy branch `mirror` with `scripts/deploy.sh staging mirror`.
4. **Staging check.** Note the staging bot's memory before and after (`pm2 list`); more than about 150 MB over the old figure is worth stopping for. Play a game through in Discord with the dev site (`ptn-ninja-dev`, built from `online`) open on it. CI builds that site with `GAMES_PREFIX=staging_`, and its console says `Public online games: staging_gamesPublic` at startup. The prefix belongs in the workflow, never in `.env` or the `DOTENV` secret, which the production build shares: start, moves, undo, draw offer, resignation, rematch, `/end`, deleting a thread. Check the log line `Mirroring to staging_gamesPublic` at start. Then test an outage: block the host's access to Firestore mid-game (or take the service account's role away for a minute), play on, restore it without restarting, and confirm the game catches up; repeat with a restart during the outage. Renaming the key proves nothing: it is read once, at start.
5. **Staging import.** `npm run import-history -- --dry-run`, read the counts and the failed list, then without `--dry-run`.
6. **Production.** `mirror.json` in `/root/takBot-prod` with an empty prefix, the main Tak server's id and `#tak-challenges` as its home channel, and no `appUrl` until the PTN Ninja side is released. Deploy, check memory, run the import. Add `appUrl` when PTN Ninja ships.

## Verification

- takBot: `npm test` (no emulator) and `npm run test:firestore` (emulator) both pass on Node 18; `npm test` passes on the host during a deploy.
- PTN Ninja: `cd functions && npm test`, the online e2e suite, `yarn lint`, `yarn test:unit`.
- The staging check above covers what tests can't: real Discord, a real Firestore, and memory on the host.
