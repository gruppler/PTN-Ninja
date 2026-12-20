# takBot Game Core Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let takBot's game actions (start, move, undo, draw, resign, rematch) be run by a caller that isn't a Discord message or slash command, with tests around them, and with no change to how takBot behaves in Discord.

**Architecture:** takBot's handlers are duck-typed on a `msg` object (`channel`, `author` or `member`, an optional `reply`). A "remote message" stands in for it: same shape, no `reply`, and it captures the replies takBot would have sent privately to the actor as a rejection reason instead of posting them. `/tak`'s body moves out from behind its option parsing so it can be called with plain parameters. A small event emitter announces every change to a game, which is the seam the Firestore mirror attaches to in the next plan.

**Tech Stack:** Node 18, CommonJS, discord.js 14, TPS-Ninja (submodule, 1.0 line), `node:test` and `node:assert` (no new dependencies).

**Spec:** `docs/superpowers/specs/2026-12-20-takbot-discord-design.md` (in the PTN Ninja `online` worktree, `/home/gruppler/Projects/PTN-Ninja-online`).

**Repository:** `/home/gruppler/Projects/takBot`, branch from `dev`. Every path below is relative to it.

## Where this plan sits

The spec is built by six plans, in this order. Each leaves working software.

1. **Game core (this plan).** takBot only. Nothing visible changes.
2. **Mirror.** takBot writes games to Firestore for the main Tak server; rules; PTN Ninja lists and follows them; history import.
3. **Discord sign-in.** OAuth function, `discordId` claim, connect and disconnect, My Games.
4. **Requests.** Move, undo, draw, resign, rematch and new game from PTN Ninja.
5. **Chat.** Thread messages into PTN Ninja; PTN Ninja messages into the thread by webhook.
6. **Notifications.** The choice of Discord or PTN Ninja, and push delivery.

Plans 2 to 6 are written when the one before them is done.

## Global Constraints

- Node 18 on the VM; CommonJS; no build step. No new runtime dependencies in this plan.
- Behaviour in Discord is unchanged: every message takBot posts today keeps its exact text, and every command keeps its options.
- The owner's uncommitted no-edge-swap changes in the local checkout (`commands/tak.js`, `util.js`) are theirs. Do not commit, stash or discard them. Before Task 1, ask the owner to commit them to `dev`; then create the worktree from `dev`.
- Work in a git worktree on a new branch `game-core`, not in the owner's checkout.
- Tests never touch the repo's real `data/`, `ptn/` or `results.db`: they run against a temporary root.
- Tests never contact Discord: channels and members are fakes.
- Run `npx prettier --write` on changed files (the repo has a `.prettierrc`).
- Commit after each task. No `Co-Authored-By` trailer. Do not push.

## Review Focus

1. A remote action in a game that is over, or by someone who isn't a player: today `handleMove` returns silently. A remote caller must get a reason, not silence. (Task 3)
2. A private (ephemeral) reply reaching the channel: a rejection for a remote actor must never be posted in the thread. (Task 3)
3. A game against oneself (the same id in both seats): remote moves are accepted on both turns. (Task 3)
4. A move with comments (`a1 {nice}`): the comments still reach the PTN when the move is remote. (Task 3)
5. Starting a game when the thread can't be created: the caller gets a rejection, and no game files or PTN are left behind. (Task 4)

---

## File Structure

- `paths.js` (new): where takBot keeps its files, relocatable for tests.
- `remote.js` (new): the remote message and `runRemote`.
- `events.js` (new): the game-change emitter.
- `util.js` (modify): use `paths.js`; `sendMessage` honours remote messages; `handleMove` gives remote callers reasons and names the mover; emit changes.
- `commands/tak.js` (modify): `startGame` separated from option parsing.
- `commands/undo.js`, `draw.js`, `resign.js`, `rematch.js`, `end.js` (modify): emit changes.
- `bot.js` (modify): emit on channel deletion.
- `test/helpers.js` (new): temporary root, fake channel, fake member, seeded game.
- `test/*.test.js` (new): one file per action.
- `package.json` (modify): `"test": "node --test test/"`.

---

### Task 1: Relocatable files and a test harness

**Files:**

- Create: `paths.js`, `test/helpers.js`, `test/move.test.js`
- Modify: `util.js` (every `path.join(__dirname, "data" | "ptn" | "results.db", ...)`), `package.json`

**Interfaces:**

- Produces, from `paths.js`:
  - `setRoot(dir: string): void`, `getRoot(): string` (default: the repo folder)
  - `channelDir(channelId: string): string` → `<root>/data/<channelId>`
  - `ptnFile(gameId: string): string` → `<root>/ptn/<gameId>.ptn`
  - `resultsFile(): string` → `<root>/results.db`
- Produces, from `test/helpers.js`:

  - `useTempRoot(t): string` — makes a temp folder with `data/` and `ptn/`, calls `setRoot`, and restores the root and deletes the folder in `t.after`.
  - `fakeMember(id: string, displayName: string)` → `{ id, displayName, user: { id } }`
  - `fakeChannel(id: string, name?: string)` → an object with `id`, `name`, `sent: []` (each entry `{ content, files, pinned }`), `async send(content)` (accepts a string or `{content, files}`, pushes to `sent`, returns a message with `id`, `content` and `async pin()`), `async setName(name)`, `threads.create({name})` (returns a new `fakeChannel` and records it in `createdThreads`), `members.add(id)` (records in `addedMembers`), `async delete()` (sets `deleted = true`).
  - `discordMessage(channel, member, content)` → `{ channel, channelId: channel.id, author: member, member, content }` (no `reply`: takBot then sends to the channel).
  - `seedGame(channel, overrides?)` → writes a game the way `/tak` does (`createPtnFile`, `drawBoard`, `saveGameData`) and returns its `gameData`. Defaults: `player1Id: "111"`, `player2Id: "222"`, `player1: "Ann"`, `player2: "Bob"`, `size: 5`, `komi: 0`, `opening: "swap"`, `inactiveInterval: -1`.

- [ ] **Step 0: Make the board drawable here.** takBot applies a move by drawing it, through `canvas` in the `TPS-Ninja` submodule, whose native build must match the Node in use. In the worktree run `git submodule update --init`, then `npm install` at the top and in `TPS-Ninja/`, then `npm rebuild canvas` in `TPS-Ninja/`.

Run: `node -e "require('./TPS-Ninja/src')"`
Expected: no output. (On this machine it fails with `ERR_DLOPEN_FAILED` until rebuilt.)

The positions and results in this plan's tests were worked out by hand, not by running takBot. If a literal disagrees with a first passing run, check it against TPS-Ninja and correct the test; don't change takBot to match.

- [ ] **Step 1: Write the failing test** in `test/move.test.js`

```js
const test = require("node:test");
const assert = require("node:assert");
const util = require("../util");
const h = require("./helpers");

test("a player's move is applied and answered with the next turn", async (t) => {
  h.useTempRoot(t);
  const channel = h.fakeChannel("900", "Ann-🆚-Bob");
  h.seedGame(channel);
  await util.handleMove(
    h.discordMessage(channel, h.fakeMember("111", "Ann"), "a1"),
    "a1"
  );
  const game = util.getGameData({ channel });
  assert.strictEqual(game.tps, "x5/x5/x5/x5/2,x4 2 1");
  assert.strictEqual(game.hl, "a1");
  assert.strictEqual(channel.sent.length, 1);
  assert.match(channel.sent[0].content, /^a1 \| .*<@222>/);
  assert.strictEqual(channel.sent[0].files.length, 1);
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `node --test test/`
Expected: FAIL, `Cannot find module './helpers'`.

- [ ] **Step 3: Write `paths.js`** with the interface above, and replace every file path built from `__dirname` in `util.js` with it (`getGameData`, `saveGameData`, `clearDrawOffer`, `deleteLastTurn`, `isGameChannel`, `isGameOngoing`, `cleanupFiles`, `getTheme`, `setTheme`, `createPtnFile`, `deletePtnFile`, `addPlyToPtnFile`, `addToHistoryFile`, `getHistoryFromFile`, `getPlies`, `getLink`, the timer files, and the module-level `getLastFilename`). `bot.js`'s startup scan of `data/` uses `getRoot()` too.

- [ ] **Step 4: Write `test/helpers.js`** with the interface above. `seedGame` uses takBot's own functions so the seeded files are what `/tak` writes.

- [ ] **Step 5: Add `"test": "node --test test/"` to `package.json` scripts, run it**

Run: `npm test`
Expected: PASS, 1 test.

- [ ] **Step 6: Confirm the bot still starts against the real folders**

Run: `node -e "const p=require('./paths'); console.log(p.getRoot()===__dirname, p.channelDir('1'))"`
Expected: `true <repo>/data/1`

- [ ] **Step 7: Commit**

```bash
git add paths.js util.js bot.js package.json test/
git commit -m "Keep file locations in one module, and add a test harness"
```

---

### Task 2: Pin today's behaviour

Tests only. They describe what takBot does now, so the later tasks can't change it unnoticed. If one fails, the test is wrong: fix the test, not takBot.

**Files:**

- Create: `test/undo.test.js`, `test/draw.test.js`, `test/resign.test.js`, `test/rematch.test.js`, `test/end.test.js`
- Modify: `test/move.test.js`, `test/helpers.js`

**Interfaces:**

- Consumes: `test/helpers.js` from Task 1.
- Produces, in `test/helpers.js`: `interaction(channel, member)` → `{ channel, channelId: channel.id, member, user: member.user, replied: false, deferred: false, replies: [], async reply(payload) { this.replies.push(payload); this.replied = true; }, async fetchReply() { return { id: "r", content: this.replies.at(-1).content, async pin() {} }; } }`. Slash-command handlers are called as `require("../commands/undo").execute(interaction)`.
- Produces: `play(channel, plies: string[])` — plays the plies in turn order by the seeded players through `handleMove`.

- [ ] **Step 1: Add the move cases** to `test/move.test.js`

```js
test("the wrong player is told so, privately", async (t) => {
  // seed; Bob (222) sends "a1" as an interaction-shaped message with reply()
  // assert: reply payload is { content: "You are not the active player.", ephemeral: true }
  // assert: channel.sent.length === 0 and the position is unchanged
});
test("an illegal move is refused", async (t) => {
  // Ann plays "a1", Bob plays "a1": reply content "Invalid move.", position unchanged
});
test("someone who isn't playing is ignored", async (t) => {
  // member "333" sends "a1": nothing sent, nothing replied, position unchanged
});
test("a road ends the game", async (t) => {
  // size 3; play(channel, ["a3", "a1", "b1", "b3", "c1"])
  // assert: util.isGameOngoing({ channel }) === false
  // assert: last sent content matches /Game Ended R-0/ and was pinned
  // assert: fs.readFileSync(paths.resultsFile(), "utf8") contains ", R-0"
  // assert: channel.name === "Ann-vs-Bob"
  // assert: the PTN file contains '[Result "R-0"]'
});
test("comments on a move go into the PTN", async (t) => {
  // Ann sends "a1 {nice}": the PTN file contains "a1 {nice}"
});
```

Write each body out in full; the comments above are the assertions each must make.

- [ ] **Step 2: Write `test/undo.test.js`**: the last mover undoes (position returns to the start, reply content starts `"Undo complete!\n"`, the PTN no longer contains the ply); the opponent can't (`"You cannot undo your opponent's move."`, ephemeral); nothing to undo at the start (`"There's nothing to undo."`).

- [ ] **Step 3: Write `test/draw.test.js`**: an offer is recorded (`getGameData().drawOffer` is `{ playerId: "111", tps }` and the channel gets `"<@111> offers a draw. <@222>, use \`/draw\` to accept."`); the opponent's `/draw`at the same position ends the game`1/2-1/2`; a move in between clears the offer; offering twice replies `"You've already offered a draw. Waiting for your opponent to accept with \`/draw\`."`; a game against oneself draws at once.

- [ ] **Step 4: Write `test/resign.test.js`**: player 1 resigning records `0-1`, player 2 `1-0`; the game is no longer ongoing; a non-player is refused.

- [ ] **Step 5: Write `test/rematch.test.js`**: after a finished game, `/rematch` by either player starts a game with the players swapped (`player1Id === "222"`), a new `gameId`, the same size, komi and opening, and the channel renamed `Bob-🆚-Ann`.

- [ ] **Step 6: Write `test/end.test.js`**: `/end` by a player stops the game and deletes its PTN file; a non-player is refused.

- [ ] **Step 7: Run the suite**

Run: `npm test`
Expected: PASS, every test. No change to takBot's source in this task.

- [ ] **Step 8: Commit**

```bash
git add test/
git commit -m "Test what each game command does today"
```

---

### Task 3: Remote messages

**Files:**

- Create: `remote.js`, `test/remote.test.js`
- Modify: `util.js` (`sendMessage`, `handleMove`, `formatPlyForEcho` call sites)

**Interfaces:**

- Produces, from `remote.js`:
  - `createRemoteMessage({ channel, member }): RemoteMessage` → `{ isRemote: true, channel, channelId: channel.id, author: member, member, user: member.user, rejection: null, result: {} }`. It has no `reply`, `replied` or `deferred`.
  - `async runRemote(action: (msg) => Promise<any>, msg: RemoteMessage): Promise<{ ok: true, ...msg.result } | { ok: false, error: string }>` — runs the action; `ok: false` with `msg.rejection` if one was recorded; `ok: false, error: "Something went wrong."` if the action throws (and logs the error).
- Changes in `util.js`:

  - `sendMessage(msg, content, ephemeral)`: when `msg.isRemote && ephemeral`, set `msg.rejection = content` (first one wins) and send nothing. Everything else is as today.
  - `handleMove(msg, raw)`: for a remote message, the two silent returns become rejections: `"There is no ongoing game in this channel."` and `"This isn't your game."`. For a Discord message they stay silent.
  - `handleMove`: for a remote message, the posted turn and game-end messages start with `<@actorId> played ` (the author's own Discord message does this job otherwise). Sent with `allowedMentions: { users: [next player's id] }` so the mover isn't pinged by their own move.

- [ ] **Step 1: Write the failing tests** in `test/remote.test.js`

```js
test("a remote move is applied and posted in the channel", async (t) => {
  // seed; msg = createRemoteMessage({ channel, member: Ann })
  // const out = await runRemote((m) => util.handleMove(m, "a1"), msg)
  assert.deepStrictEqual(out, { ok: true });
  // position is "x5/x5/x5/x5/2,x4 2 1"; channel.sent.length === 1
  assert.match(channel.sent[0].content, /^<@111> played a1 \| .*<@222>/);
});
test("a remote rejection is returned, not posted", async (t) => {
  // Bob moves out of turn
  assert.deepStrictEqual(out, {
    ok: false,
    error: "You are not the active player.",
  });
  assert.strictEqual(channel.sent.length, 0);
});
test("a remote move in a finished game is refused with a reason", async (t) => {
  assert.deepStrictEqual(out, {
    ok: false,
    error: "There is no ongoing game in this channel.",
  });
});
test("a remote move by someone who isn't playing is refused with a reason", async (t) => {
  assert.deepStrictEqual(out, { ok: false, error: "This isn't your game." });
});
test("a game against oneself takes remote moves on both turns", async (t) => {
  // seedGame(channel, { player2Id: "111", player2: "Ann" }); Ann plays "a1" then "b1": both ok
});
test("a remote move's comments reach the PTN", async (t) => {
  // runRemote handleMove "a1 {nice}": PTN file contains "a1 {nice}"
});
test("undo, draw and resign run from a remote message", async (t) => {
  // each command's execute(msg) through runRemote returns { ok: true } and has today's effect
});
test("an action that throws is a rejection, not a crash", async (t) => {
  assert.deepStrictEqual(
    await runRemote(async () => {
      throw new Error("x");
    }, msg),
    { ok: false, error: "Something went wrong." }
  );
});
```

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/remote.test.js`
Expected: FAIL, `Cannot find module '../remote'`.

- [ ] **Step 3: Write `remote.js`** and make the `util.js` changes listed under Interfaces.

- [ ] **Step 4: Run the whole suite**

Run: `npm test`
Expected: PASS, including every Task 2 test unchanged.

- [ ] **Step 5: Commit**

```bash
git add remote.js util.js test/remote.test.js
git commit -m "Let game actions run from a caller that isn't a Discord message"
```

---

### Task 4: Start a game without a slash command

**Files:**

- Modify: `commands/tak.js`
- Create: `test/start.test.js`

**Interfaces:**

- Consumes: `createRemoteMessage`, `runRemote` (Task 3).
- Produces, exported from `commands/tak.js`:
  - `async startGame(msg, opponent, params): Promise<void>` where `opponent` is a member (`{ id, displayName }`) and `params` is `{ color?: "white" | "black", tps?, size?, komi?, opening?, caps?, flats?, caps1?, flats1?, caps2?, flats2?, inactiveInterval?, theme?, flatCounts?, stackCounts?, showRoads?, highlight?, allowLinks?, blind? }` (absent means not given, as a null option is today). It holds everything `execute` does after reading its options: the validation replies, creating the PTN, creating the thread or renaming the channel, the first board, the timers.
  - For a remote message it sets `msg.result = { gameId, channelId }` (the thread's id when one was made).
  - `execute(interaction)` reads the options into `params` and calls `startGame`. Its behaviour is unchanged.
- Fix while moving it: create the PTN file only after the thread exists, so a failed thread leaves nothing behind (Review Focus 5).

- [ ] **Step 1: Write the failing tests** in `test/start.test.js`

```js
test("a remote start makes a thread, adds both players and posts the first board", async (t) => {
  // home = fakeChannel("500", "tak-challenges"); msg = createRemoteMessage({ channel: home, member: Ann })
  // out = await runRemote((m) => startGame(m, Bob, { size: 6, komi: 2 }), msg)
  const thread = home.createdThreads[0];
  assert.strictEqual(thread.name, "Ann-🆚-Bob");
  assert.deepStrictEqual(thread.addedMembers, ["111", "222"]);
  assert.strictEqual(out.ok, true);
  assert.strictEqual(out.channelId, thread.id);
  const game = util.getGameData({ channel: thread });
  assert.strictEqual(game.gameId, out.gameId);
  assert.strictEqual(game.size, 6);
  assert.strictEqual(game.komi, 2);
  assert.strictEqual(thread.sent.length, 1);
});
test("choosing black puts the starter in the second seat", async (t) => {
  // params { color: "black" }: game.player1Id === "222"
});
test("a bad size, komi or opening is a rejection", async (t) => {
  // { size: 9 } → { ok: false, error: "Invalid board size." }
  // { komi: 5 } → { ok: false, error: "Invalid komi." }
  // { opening: "x" } → { ok: false, error: "Invalid opening." }
});
test("a thread that can't be made leaves nothing behind", async (t) => {
  // home.threads.create throws
  assert.deepStrictEqual(out, {
    ok: false,
    error: "I wasn't able to create a new channel.",
  });
  assert.deepStrictEqual(fs.readdirSync(path.join(paths.getRoot(), "ptn")), []);
});
test("/tak still starts a game from its options", async (t) => {
  // an interaction with options { getMember, getString, getInteger, getNumber, getBoolean }
  // returning opponent Bob and size 5: a thread is made and the game's size is 5
});
```

Add `options(values)` to `test/helpers.js` for the last test: an object whose `getString`, `getInteger`, `getNumber`, `getBoolean`, `getMember` and `getUser` return `values[name] ?? null`.

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/start.test.js`
Expected: FAIL, `startGame is not a function`.

- [ ] **Step 3: Split `execute` in `commands/tak.js`** as described under Interfaces.

- [ ] **Step 4: Run the whole suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add commands/tak.js test/start.test.js test/helpers.js
git commit -m "Start a game from plain parameters, as /tak does from its options"
```

---

### Task 5: Announce every change to a game

**Files:**

- Create: `events.js`, `test/events.test.js`
- Modify: `util.js`, `commands/tak.js`, `commands/undo.js`, `commands/draw.js`, `commands/resign.js`, `commands/rematch.js`, `commands/end.js`, `bot.js`

**Interfaces:**

- Produces, from `events.js`: `gameEvents`, a Node `EventEmitter`, and `emitGameChanged(channelId: string, kind: string, gameId?: string): void`, which emits `"changed"` with `{ channelId, kind, gameId }` and never throws (a listener's error is logged).
- `kind` is one of: `"start"`, `"move"`, `"undo"`, `"drawOffer"`, `"end"` (a result was recorded, by road, flats, resignation or draw), `"rematch"`, `"cancel"` (`/end`), `"channelDeleted"`.
- Each is emitted once, after takBot's files reflect the change and before or after the Discord post (order doesn't matter to listeners, who read the files).
- `gameId` is the game's id; for `"cancel"` and `"channelDeleted"` it is the id of the game that was removed.

- [ ] **Step 1: Write the failing tests** in `test/events.test.js`

```js
// collect(t) subscribes to gameEvents "changed", returns the array, and unsubscribes in t.after
test("each action announces itself once", async (t) => {
  const seen = collect(t);
  // start (remote startGame) → move → undo → move → draw offer → draw accept
  assert.deepStrictEqual(
    seen.map((e) => e.kind),
    ["start", "move", "undo", "move", "drawOffer", "end"]
  );
  assert.ok(
    seen.every((e) => e.channelId === thread.id && e.gameId === gameId)
  );
});
test("the move that makes a road announces end, not move", async (t) => {
  // size 3; play ["a3", "a1", "b1", "b3", "c1"]
  assert.deepStrictEqual(
    seen.map((e) => e.kind),
    ["move", "move", "move", "move", "end"]
  );
});
test("resign, rematch and /end announce themselves", async (t) => {
  // resign → "end"; rematch → "rematch" with the new game's id; /end → "cancel" with the removed game's id
});
test("a refused action announces nothing", async (t) => {
  // a move by the wrong player, then an illegal move: seen is []
});
test("a listener that throws doesn't break the move", async (t) => {
  // a "changed" listener that throws; the move is still applied and posted
});
```

- [ ] **Step 2: Run and see them fail**

Run: `node --test test/events.test.js`
Expected: FAIL, `Cannot find module '../events'`.

- [ ] **Step 3: Write `events.js` and add the emits.** A move that ends the game emits `"end"` only, not `"move"` as well. `bot.js`'s `removeChannelFolder` emits `"channelDeleted"` when the channel had a game.

- [ ] **Step 4: Run the whole suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add events.js util.js commands/ bot.js test/events.test.js
git commit -m "Announce each change to a game"
```

---

### Task 6: Prove it on staging

- [ ] **Step 1:** Ask the owner to deploy the `game-core` branch to `/root/takBot-staging` (it tracks `dev` today). Do not deploy it yourself.
- [ ] **Step 2:** With the owner, in the staging bot's server: start a game with `/tak`, play two moves, `/undo`, `/draw` twice from both players, `/rematch`, a move, `/resign`. Each post reads as it does on production.
- [ ] **Step 3:** Confirm `pm2 logs` for staging shows no new errors.
- [ ] **Step 4:** Report the result to the owner, who decides when it goes to `dev` and production.
