# Discord Chat in PTN Ninja Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** What people say in a game's Discord thread shows in that game's Chat tab in PTN Ninja, a Discord-connected person can answer from there under their own name and avatar, and a note written on a move goes to the thread with the move.

**Architecture:** takBot copies each chat message of a mirrored channel into one flat Firestore collection, keyed by the Discord message id and stamped with the game the channel held when it was said. PTN Ninja follows the messages of the game on screen and never writes one: sending is a `chat` request, which takBot posts in the thread through a webhook and then records itself. When a thread goes on to a new game, takBot marks the earlier game with the new one's id, which closes its chat and lets PTN Ninja offer the new game.

**Tech Stack:** takBot (Node 18, CommonJS, discord.js 14, firebase-admin 12, `node --test`); PTN Ninja (Vue 2, Quasar 1, Vuex 3, Firebase JS SDK v8, Firestore rules and indexes, Playwright).

**Spec:** `docs/superpowers/specs/2026-12-20-takbot-discord-design.md` — goal 7; sections "Chat", "Requests from PTN Ninja", "Access". Notifications (goal 10) are plan 6.

**Two repositories.** Tasks 1–4 are in takBot (`/home/gruppler/Projects/takBot-mirror`, branch `mirror`). Tasks 5–10 are in PTN Ninja (`/home/gruppler/Projects/PTN-Ninja-online`, branch `online`). Tasks 5–10 don't need takBot running: their tests seed chat documents and answer requests with the stand-in (`answerRequests`).

## Decisions this plan builds in

The owner's:

- Chat keeps mirroring into a game after it ends, until the next game starts in the same thread.
- When the next game starts, people viewing the earlier game are told, with an action to open it.
- Chat is mirrored live in games with the scratch board off too.
- The chat input sends on Enter; Shift+Enter makes a new line.
- A note on a move sent from PTN Ninja goes to Discord with the move.

Mine, for the owner to confirm or change (each is small to change later):

- One collection for all chat, each message stamped with its game, rather than a chat per thread sliced by time.
- Once the next game starts, the earlier game's chat is read-only in PTN Ninja and shows a line that opens the current game.
- A blind game's chat isn't mirrored while it's being played.
- Chat is not written into the game's PTN: a downloaded game has its notes but not its chat.
- An unread dot on the Chat tab while another tab is open. No sound, no push.
- Sending limit: 5 messages in 15 seconds per account; 2,000 characters a message.
- The last 200 messages of a game are shown.
- Only notes present when the move is sent go to Discord; notes that would take the move past 500 characters stay in PTN Ninja only.

## Global Constraints

- Only takBot writes a chat message. A client's only write is its own `chat` request.
- Discord play never waits on Firebase. With no `mirror.json`, or with `chat: false` in it, takBot behaves as today and mirrors no chat.
- Only channels of a server listed in `config.guilds` are mirrored, and only while they hold a mirrored game.
- A post made for PTN Ninja pings nobody: `allowedMentions: { parse: [] }`.
- A message is mirrored once: a webhook's or a bot's message is never taken from the gateway.
- The staging bot reads and writes only `staging_`-prefixed collections. Chat is `<prefix>chat`, with the games' prefix.
- takBot: tests run under Node 18 (`PATH=~/.nvm/versions/node/v18.20.5/bin:$PATH npm test`, `npm run test:firestore`). Never read `auth.json`, `deploy.env`, `mirror.json` or a key file.
- PTN Ninja (`CLAUDE.md`): read and change a `Game` only through Vuex; i18n strings in their category, alphabetical; `npx prettier --write` on changed files; the feature's changelog entry is `changelog/unreleased/takbot-games.json` (edit it, add no new file); never edit `src/changelog.json`.
- Commit locally; no pushes, no deploys. No `Co-Authored-By` trailer.

## The chat document (both repositories rely on this)

Path `<prefix>chat/{Discord message id}`. Written only by takBot.

| field       | value                                                                                   |
| ----------- | --------------------------------------------------------------------------------------- |
| `gameId`    | the game the channel held when the message was sent                                     |
| `channelId` | the thread or channel                                                                   |
| `discordId` | the author's Discord id (for a message from PTN Ninja, the sender's, not the webhook's) |
| `name`      | the author's display name in the server                                                 |
| `avatar`    | their avatar URL (`size: 128`), or null                                                 |
| `text`      | at most 4,000 characters; see "What is chat" in Task 2                                  |
| `createdAt` | when it was sent in Discord                                                             |
| `editedAt`  | when it was last edited, or null                                                        |
| `plyIndex`  | the main line's length when it was mirrored live; null for one caught up later          |
| `via`       | `"discord"` or `"app"`                                                                  |

A mirrored game's `discord` map gains `nextGameId`: the id of the game that took over its channel, absent until one does.

The `chat` request: `type: "chat"`, `gameId`, `payload: { text }`. New reasons takBot writes: `"Slow down"`, `"Chat unavailable"` (it couldn't post in the channel). The rest are plan 4's: `Not your Discord account`, `Game unavailable`, `Not in the server`, `Invalid request`.

## Review Focus

1. **A move or a command typed in the thread.** `a1`, `a1 {nice}`, `!tak`, a spectator's `a1`: none becomes chat. Expected: nothing is written to `chat`.
2. **An edit or deletion of a message that was never mirrored** (older than the rollout, or not chat). Expected: nothing is created and nothing fails.
3. **Firestore unreachable for an hour of busy chat.** Expected: Discord carries on, the waiting writes are retried, and no more than 500 are held in memory.
4. **A message from PTN Ninja holding `@everyone` or `<@id>`.** Expected: it's posted, nobody is pinged, and it's in `chat` once, under the sender's id.
5. **The thread moves on to a rematch.** Expected: new messages belong to the new game; the old game keeps its messages, gains `nextGameId`, and a `chat` request for it is `Game unavailable`.

---

### Task 1 (takBot): The store keeps chat and says which game came next

**Files:**

- Modify: `mirror/store.js`, `mirror/config.js`, `mirror.json.template`, `README.md`
- Test: `test/firestore/chat-store.test.js`, `test/firestore/store.test.js`, `test/mirror-config.test.js`

**Interfaces:**

- Produces, on the object `openStore(config)` returns:
  - `writeChat(id, message): Promise<void>` — sets `<prefix>chat/{id}`.
  - `editChat(id, { text, editedAt }): Promise<boolean>` — updates only an existing document; false, and nothing written, when there is none.
  - `deleteChat(ids: string[]): Promise<void>` — deletes those documents; an absent one is no error.
  - `setNextGame(channelId, gameId): Promise<void>` — sets `discord.nextGameId = gameId` on every stored game whose `discord.channelId` is `channelId`, whose id isn't `gameId`, and which has no `nextGameId` yet.
  - `deleteGame(gameId)` also deletes the chat whose `gameId` is that game's, 500 at a time.
- `keepStored` keeps a stored `discord.nextGameId` when the game is written again with a channel.
- `loadConfig`: new optional top-level `chat: boolean`, default true; anything else throws `mirror.json: chat must be true or false`.

- [ ] **Step 1: Failing emulator tests** (model: `test/firestore/requests-store.test.js`, own prefix `c_`): `writeChat` then a read gives the document back; `editChat` changes `text` and `editedAt` and returns true, and for an unknown id returns false and creates nothing; `deleteChat` removes the ones named and tolerates a missing one; `setNextGame` marks an earlier game of the channel, leaves the named game and another channel's game alone, and doesn't overwrite an existing `nextGameId`; `writeGameKeepingPlayers` with a channel keeps a stored `nextGameId`; `deleteGame` removes that game's chat and no other game's. Config tests: `chat: false` is kept, `chat: "no"` throws.
- [ ] **Step 2: Run** `npm run test:firestore` and `npm test` — the new tests fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** both suites — pass.
- [ ] **Step 5: README**: `chat` under the mirror's settings, and one sentence on what is mirrored. **Commit** "Let the store keep a channel's chat".

### Task 2 (takBot): What is chat, and mirroring it as it happens

**Files:**

- Create: `mirror/chat.js`
- Test: `test/mirror-chat.test.js`

**Interfaces:**

- Consumes: Task 1's store methods; `createQueue` (`mirror/queue.js`); `readDiscordFile`, `discordFile`, `resolveDiscord` (`mirror/index.js` — move these three to a new `mirror/discord.js` and re-export them from `index.js`, so `chat.js` doesn't require `index.js`); `getGameData`, `validPly` (`util.js`); `isHiddenWhileOngoing` (`mirror/build.js`); `parsePtn` (`mirror/ptn.js`); `ptnFile` (`paths.js`).
- Produces:
  - `chatText(msg): string` — the text to store, `""` when the message isn't chat.
  - `createChat({ store, config, client, onError, setTimeout }): { onCreate(msg), onUpdate(oldMsg, newMsg), onDelete(msg), onBulkDelete(msgs), record(msg, { discordId, name, avatar }), idle(), stop() }`. None of them throws or returns anything to wait for, except `idle()`.
  - `gameOf(channelId): Promise<{ gameId, plyIndex } | null>` (exported for Task 4) — the game a channel's chat belongs to now, or null.

**What is chat.** `chatText` returns `""` for: an author that is a bot, or any message with a `webhookId`; a type other than Default (0) or Reply (19); content for which `validPly` is true, or that starts with `!tak` or `!rng` in any case. Otherwise the text is `msg.cleanContent` (mentions as names), with custom emoji `<:name:id>` and `<a:name:id>` written `:name:`, followed by each attachment's URL on a line of its own, trimmed, cut to 4,000 characters. A message left with no text (a sticker alone) is `""`.

**Which game.** `gameOf` is null unless the channel's guild (from `discord.json`, fetched once through `resolveDiscord` when absent) is in `config.guilds` and `meta/game.json` names a `gameId`. It's also null while that game is ongoing and `isHiddenWhileOngoing`. The game counts whether it's ongoing or over: that is what keeps chat going after a game ends, until the next one starts. `plyIndex` is the number of plies in the game's PTN file.

**Writing.** One queue for chat, keyed by message id, so a message has one write at a time and only its newest waits. `onCreate`: `chatText`, `gameOf`, then a `writeChat` with `via: "discord"`. `onUpdate`: ignored when the new message is partial or its text hasn't changed; otherwise `editChat` with the new `chatText` — or `deleteChat` if it's now `""`. `onDelete` and `onBulkDelete`: `deleteChat`. `record` is for a message takBot posted for PTN Ninja: a `writeChat` with `via: "app"` and the given author, bypassing `chatText`'s bot check. The queue holds at most 500 messages; when a 501st arrives the oldest waiting one is dropped and `onError` is told once per minute at most (give `createQueue` a `maxKeys` option, default unlimited).

After each successful `writeChat` of a gateway message, the channel's newest mirrored id is kept in `data/<channelId>/meta/chat.json` as `{ "lastId": "<id>" }` (only ever raised; compare as BigInt). Task 3 reads it. Never create the channel's folder to write it.

- [ ] **Step 1: Failing tests** with a fake store that records calls, `useTempRoot`, `seedGame`, `play`, and `discordMessage` from `test/helpers.js` (extend it to carry `cleanContent`, `attachments`, `webhookId`, `createdTimestamp`, `editedTimestamp`):
  - `chatText`: a plain message → its text; `a1`, `Sa1'`, `a1 {nice}`, `!TAK 5`, a bot's message, a webhook's message, a type 6 (pin) message → `""`; `<:tak:123> gg` → `:tak: gg`; text with two attachments → three lines; an attachment alone → its URL; 5,000 characters → 4,000.
  - `onCreate` in a seeded game's channel writes one document with every field of the table, `plyIndex` equal to the plies played, `editedAt: null`, `via: "discord"`; after the game ends it still writes, with the same `gameId`; after a rematch it writes with the new `gameId`.
  - `onCreate` writes nothing: in a channel with no game; in a channel whose guild isn't in `config.guilds`; in an ongoing blind game (and does write once that game has ended).
  - an edit changes the text and sets `editedAt`; an edit of a message never written creates nothing; an edit to `a1` deletes it; a create followed at once by an edit, before the first write has run, ends with the edited text stored; a delete removes it; a bulk delete removes all.
  - a store whose `writeChat` rejects twice then resolves ends with the document written, and `onCreate` returned at once each time.
  - with the store failing, 600 messages leave 500 waiting.
  - `meta/chat.json` holds the highest id written, and isn't created for a channel whose folder is gone.
- [ ] **Step 2: Run** `npm test` — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** "Mirror a game channel's chat".

### Task 3 (takBot): Listening, catching up, and the next game

**Files:**

- Modify: `mirror/index.js`, `mirror/chat.js`, `util.js` (`createClient`), `README.md`
- Test: `test/firestore/chat.test.js`, `test/mirror-chat.test.js`, `test/mirror-sync.test.js`

**Interfaces:**

- Consumes: `createChat` (Task 2), `setNextGame` (Task 1), `gameEvents`.
- Produces: `start(client, …)` mirrors chat when `config.chat !== false`: it adds its own listeners for `MessageCreate`, `MessageUpdate`, `MessageDelete` and `MessageBulkDelete` to `client`, and its `stop()` removes them. The object it returns gains `chat` (the `createChat` object, or null), which Task 4 uses. `chat.catchUp(channelIds): Promise<void>` is added to `createChat`'s object.

**The next game.** On a `gameEvents` "changed" event of kind `start` or `rematch`, `store.setNextGame(channelId, gameId)` runs through the mirror's queue under the key `next:<channelId>` (so it's retried like any write). It also runs for each channel `findGames` returns at start-up, which repairs one missed by a restart.

**Catching up.** At start-up, and never on the path of a Discord action, `catchUp` goes through the channels `findGames` returns, one at a time. For each with a `gameOf`: if `meta/chat.json` has a `lastId`, fetch the messages after it, 100 at a time, oldest first, up to 1,000; if it has none and the channel is a thread, fetch from the thread's first message, up to 1,000; if it has none and isn't a thread, fetch nothing (the older per-game channels held many games in a row, and are mirrored from now on only). Each fetched message goes the way `onCreate` goes, but with `plyIndex: null`, and with the game chosen by time: the channel's stored games' `createdAt` (a new store method `channelGames(channelId): Promise<{ gameId, createdAt }[]>`, oldest first) decide it — the latest game created at or before the message; a message from before the first is skipped. A fetch that fails is reported to `onError` and that channel is left for the next start.

**The client.** `createClient` adds `partials: [Partials.Message, Partials.Channel]`, without which Discord's edits and deletions of messages sent before the bot started never reach it. Nothing in `bot.js` handles those events, so takBot without a mirror behaves as before.

- [ ] **Step 1: Failing tests.** Emulator (model: `test/firestore/sync.test.js`): with the mirror started and a fake client that is an `EventEmitter`, emitting `MessageCreate` in a seeded game's channel ends, after `idle()`, with the chat document stored; `MessageUpdate` changes it; `MessageDelete` removes it; with `chat: false` nothing is stored and `start(...).chat` is null; after `stop()`, an emitted message stores nothing. A rematch in the channel ends with the first game's `discord.nextGameId` naming the second, and the second having none. Unit: `catchUp` with a fake channel whose `messages.fetch` answers from a list — with a `lastId`, only later messages are written, in order, `plyIndex: null`; a thread with no `chat.json` is read from its start; a non-thread with none is not fetched; 1,500 waiting messages write 1,000; messages straddling a rematch go to each side's game; a `fetch` that rejects reports once and the next channel is still done.
- [ ] **Step 2: Run** both suites — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: README**: that chat is caught up at start, and what isn't (edits and deletions made while takBot was down; the older channels' history). **Commit** "Listen for chat, catch up on what was missed, and mark the game a thread moves on from".

### Task 4 (takBot): A message from PTN Ninja

**Files:**

- Create: `mirror/webhook.js`
- Modify: `mirror/requests.js`, `mirror/index.js`, `README.md`
- Test: `test/mirror-webhook.test.js`, `test/mirror-requests.test.js`, `test/firestore/requests.test.js`

**Interfaces:**

- Consumes: `createHandler` and its checks (plan 4); `chat.record` (Task 2); `gameOf` (Task 2).
- Produces:
  - `postAs({ client, channel, member, text }): Promise<Message>` (`mirror/webhook.js`) — posts `text` in `channel` under the member's name and avatar and resolves with the message Discord made.
  - `createHandler` takes `chat` (may be null) and handles `type: "chat"`.

**`postAs`.** A webhook belongs to a text channel, and posts into one of its threads by `threadId`: for a thread, use `channel.parent` and `threadId: channel.id`; otherwise the channel itself. Find the webhook takBot owns there (`fetchWebhooks()`, `owner.id === client.user.id`, with a token), or create one named `PTN Ninja`; remember it per channel id for the life of the process, and forget it if a send fails with Unknown Webhook (10015), trying once more. Send `{ content: text, username, avatarURL: member.displayAvatarURL({ size: 128 }), threadId, allowedMentions: { parse: [] } }`. `username` is the member's display name cut to 80 characters; Discord refuses a webhook name containing `discord` or `clyde` in any case, so a hyphen is put after the first letter of each such run (`D-iscord`).

**The `chat` request**, in the handler's existing order: claim; expiry; `payload.text` a string of 1 to 2,000 characters once trimmed, else `Invalid request`; `linkedUid`; the place, exactly as for a move — `gameChannel(gameId)`, the guild in `config.guilds`, and the channel's `meta/game.json` naming this `gameId`, else `Game unavailable` (so the earlier game of a thread that has moved on can't be written to); membership, else `Not in the server`. No `plyIndex` check and no player check: anyone in the server may speak in the thread. `chat` null (chat mirroring is off) → `Chat unavailable`. More than 5 `chat` requests from one account in 15 seconds → `Slow down`, counted from when each was accepted. Then, in the channel's line: `postAs`, and on success `chat.record(message, { discordId, name: member.displayName, avatar })` and finish `done`. A `postAs` that throws is passed to `onError` and finishes `rejected`, `Chat unavailable`. The request is finished only after `postAs` resolves; `record` isn't waited for.

- [ ] **Step 1: Failing tests.** `postAs` with fake channels: in a thread it sends through the parent's webhook with `threadId`; in a channel, through its own with none; it reuses takBot's existing webhook, creates one when there's none, and ignores another owner's; a second post makes no second `fetchWebhooks`; an Unknown Webhook failure fetches again and sends once more; `allowedMentions` is `{ parse: [] }` for a text holding `@everyone`; `Discord Fan` is sent as `D-iscord Fan`; a 100-character name is cut to 80. Handler: one test per check above with its reason and no post made; a spectator who is a member succeeds; a success posts once, records once with `via: "app"` and the sender's id, and finishes `done`; six in a row from one account finish five `done` and one `Slow down`, and a sixth 15 s later (injected `now`) succeeds; a request for a game whose channel now holds its rematch is `Game unavailable`; a `postAs` rejection finishes `Chat unavailable`. Emulator: a pending `chat` request ends `done` with the chat document stored under the posted message's id.
- [ ] **Step 2: Run** both suites — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: README**: the `chat` request, its two reasons, and that takBot needs Manage Webhooks in the home channel and the older game channels. **Commit** "Post a message from PTN Ninja as its sender".

### Task 5 (PTN Ninja): Rules and the index

**Files:**

- Modify: `firestore.rules`, `firestore.indexes.json`
- Test: `functions/test/rules.test.js`

**Interfaces:**

- Produces: `chat/{id}` and `staging_chat/{id}`: `get` and `list` for any signed-in account (`canReadPublic()`), no write. `canCreateRequest()` accepts `type: "chat"` with `gameId` a string of at most 64 characters and `payload` exactly `{ text }`, a string of 1 to 2,000 characters. A composite index on the collection id `chat` and one on `staging_chat`: `gameId` ascending, `createdAt` descending.

- [ ] **Step 1: Failing rules tests**, for both collections: a guest and a registered account can get one message and list a game's (`where gameId ==`, `orderBy createdAt desc`, `limit 200`); nobody can create, update or delete one; signed out, nothing can be read. Requests: a Discord-connected account creates a valid `chat` request; refused with an empty text, 2,001 characters, a number, an extra payload key, a null `gameId`, or no `discordId` claim.
- [ ] **Step 2: Run** `cd functions && npm test` — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** "Let anyone signed in read a game's chat, and a Discord account ask to send".

### Task 6 (PTN Ninja): Following a game's chat, and sending

**Files:**

- Modify: `src/store/online/state.js`, `src/store/online/mutations.js`, `src/store/online/getters.js`, `src/store/online/actions.js`, `src/i18n/en-us/index.js`, `tests/e2e-online/helpers.js`
- Create: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Consumes: Task 5's rules; `REQUEST`, `isMirrored`, `currentGame`, `LISTEN_GAME`/`UNLISTEN_GAME`, `OPEN_DISCORD_GAME` (plan 4).
- Produces:
  - `state.online.chat`: `{ gameId, messages: [{ id, discordId, name, avatar, text, createdAt: Date, editedAt: Date | null, plyIndex, via }] }`, oldest first, or `null`.
  - `LISTEN_GAME` for a public mirrored game that is the current one also follows `` `${GAMES_PREFIX}chat` `` `where gameId == id`, `orderBy createdAt desc`, `limit 200` (listener key `chat:<id>`); `UNLISTEN_GAME` drops it and clears `state.chat`. A game followed only in the background has no chat listener.
  - getters: `chatMessages` (`[]` when there's none); `nextGameId` (the current game's `discord.nextGameId`, or null); `canChat` — the current game is mirrored, `user.discordId` is set, `discord.exists` is true and `nextGameId` is null.
  - `SEND_CHAT(text): Promise<void>` — `REQUEST({ type: "chat", gameId, payload: { text: text.trim() } })`; rejects as `REQUEST` does. The message isn't added locally: it arrives through the listener.
  - Test helpers: `seedChat(gameId, { id, discordId, name, text, createdAt, plyIndex, editedAt, via })`, `deleteChat(id)`, and `seedTakbotGame`'s options take `nextGameId`.
- i18n, under `error`: `"Chat unavailable"` ("TakBot couldn't post that in the thread."), `"Slow down"` ("You're sending messages too quickly.").

- [ ] **Step 1: Failing tests** in `chat.spec.js`, reading the store (`window.app.$store`): opening a mirrored game with three seeded messages gives `chatMessages` those three, oldest first, with `createdAt` a date; a message seeded afterwards appears; an edited one changes; a deleted one goes; another game's messages never appear; switching to a second game shows only its chat, and closing the game leaves `state.online.chat` null. `canChat` is true for a connected player and a connected spectator, false for a guest, for a game whose thread is gone, and for a game with a `nextGameId`. `SEND_CHAT("  hi  ")` creates one pending request `{ type: "chat", gameId, payload: { text: "hi" } }`; answered `rejected` with `Slow down`, it rejects with that message.
- [ ] **Step 2: Run** `cd tests && npx playwright test -c playwright.online.config.js e2e-online/chat.spec.js --reporter=line --timeout=120000` — fail.
- [ ] **Step 3: Implement.** **Step 4: Run** it and `takbot.spec.js` — pass.
- [ ] **Step 5: Commit** "Follow a Discord game's chat".

### Task 7 (PTN Ninja): The Chat tab

**Files:**

- Create: `src/components/drawers/DiscordChat.vue`
- Modify: `src/layouts/Main.vue`, `src/store/ui/state.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Consumes: Task 6's `chatMessages`, `canChat`, `nextGameId`, `SEND_CHAT`; `PlayerAvatar` (its `discordId` prop reads `state.online.avatars`; give it an optional `src` prop for a URL already known, with the same load-failure fallback).

`Main.vue`: `hasChat` is true for a mirrored game (and, as now, for a game whose PTN has chat); the chat panel shows `DiscordChat` for a mirrored game and `Chat` otherwise. The tab label rule (`showTabLabel`) stays as it is. The Chat tab's icon carries a dot (`data-test="chat-unread"`) when a message has arrived for the current game since the tab was last open; opening the tab or switching games clears it. Messages present when the game opens don't count.

`DiscordChat.vue`: `q-chat-message` rows as `Chat.vue` has, each with the author's avatar and name, the time (relative, the full date and time as its title), and `hint.edited` ("edited") beside the time of an edited one. A message of mine (`discordId` equal to `user.discordId`) is `sent`. A message of a player takes that seat's colour (`config.discordIds`; in a game against oneself, seat 1's); anyone else's is neutral (`bg-ui`). Text is sanitized, keeps its line breaks, and has its `http(s)` URLs as links opening in a new tab with `rel="noopener noreferrer"`. Consecutive messages of one author within 30 seconds are grouped, as in `Chat.vue`. Where `plyIndex` rises between two messages (and isn't null), a separator shows the main-line move it rose to, with `Linenum` and `Ply`, read from the store. The list stays scrolled to its end when a message arrives, unless the reader has scrolled up.

The input is `Chat.vue`'s, with `data-test="chat-input"`: Enter sends, Shift+Enter makes a new line, Esc blurs; 2,000 characters at most; disabled while a message is being sent; emptied when takBot accepts it, kept when it's refused (the reason through `notifyError`). When `canChat` is false, in its place: for an account without Discord, `hint.discordChatSignIn` ("Sign in with Discord to chat.") and the Sign in with Discord button as `AddGame.vue` shows it; for a thread that is gone, `hint.chatClosed` ("This thread has closed."); with a `nextGameId`, Task 8's line. With no messages, `hint.noChat` ("Nothing has been said yet.").

- [ ] **Step 1: Failing tests**: a mirrored game shows the Chat tab and, opened, the seeded messages with their authors' names in order; a native game without chat shows no Chat tab; my message is on the sent side; an edited message says so; a URL in a message is a link with `target="_blank"`; a `<b>` in a message shows as text; a move separator appears between messages said before and after a move, and not among caught-up ones; typing and pressing Enter creates a `chat` request and disables the input, and answered `done` with the message seeded, the input is empty and the message shows; Shift+Enter creates none; answered `rejected`, the text is still in the input and the reason shows; a guest sees the sign-in line and no input; with another tab open, a newly seeded message shows the unread dot, and opening Chat clears it.
- [ ] **Step 2: Run** `chat.spec.js` — fail. **Step 3: Implement.** **Step 4: Run** `chat.spec.js`, `takbot.spec.js`, `play-discord.spec.js` — pass.
- [ ] **Step 5: Commit** "Show and send a Discord game's chat".

### Task 8 (PTN Ninja): The next game in the thread

**Files:**

- Modify: `src/components/drawers/DiscordChat.vue`, `src/store/online/actions.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/chat.spec.js`

**Interfaces:**

- Consumes: `nextGameId`, `OPEN_DISCORD_GAME`; the notice a rematch already shows (`hint.gameEndedRematch`, plan 4 Task 9).
- Produces: when the current game's `nextGameId` goes from null to an id while the game is open, a notice `hint.nextGameStarted` ("A new game has started in this thread.") with the action `Open`, which dispatches `OPEN_DISCORD_GAME(nextGameId)`; it replaces the rematch notice if that is showing, and is dismissed when the game is switched. It isn't shown to the account that started the rematch from PTN Ninja, which is taken to the new game already. In `DiscordChat`, a game with a `nextGameId` has, in place of the input, `hint.chatMovedOn` ("This thread has moved on to a new game.") and an Open button doing the same; this shows whenever the game is opened, not only at the moment it changes.

- [ ] **Step 1: Failing tests**: with a game open, setting its `discord.nextGameId` to a seeded game's id shows the notice, and its action opens that game; opening a game that already has a `nextGameId` shows no notice but the Chat tab has the line and the button, which opens the next game, and no input; the player who asks for the rematch from PTN Ninja sees no notice and lands in the new game; the notice is gone after switching games.
- [ ] **Step 2: Run** — fail. **Step 3: Implement.** **Step 4: Run** `chat.spec.js`, `play-discord.spec.js` — pass.
- [ ] **Step 5: Commit** "Point an earlier game to the one its thread moved on to".

### Task 9 (PTN Ninja): A move's notes go with it

**Files:**

- Modify: `src/store/online/actions.js`, `src/Game/online.js`
- Test: `tests/e2e-online/play-discord.spec.js`

**Interfaces:**

- Consumes: `SEND_PLY`'s mirrored branch (it sends `ply.text` and the move's marks); the notes of the unsent ply, read from the store (`state.game.comments.notes[ply.id]`); the path that adds a server ply's comments as notes (`game/ADD_SERVER_NOTES`).
- Produces: `plyWithNotes(text, notes: string[], limit = 500): string` in `src/Game/online.js` — `text`, then ` {note}` for each note in order, while the whole stays within `limit`; the first note that doesn't fit and all after it are left out. In a note, `{` becomes `(`, `}` becomes `)`, and any run of whitespace a single space; an empty note is skipped. takBot needs no change: it already reads `a1 {note}`.

When the move comes back through the mirror, its comments are the notes just sent. A server comment equal to a note the ply already has is not added a second time.

- [ ] **Step 1: Failing tests.** Unit (`tests/unit/`): `plyWithNotes("a1'", ["nice", "a {b}\nc"])` → `a1' {nice} {a (b) c}`; no notes → the text; a note that would pass 500 is left out along with those after it; an empty note is skipped. E2E: with Auto-send off, a note written on the unsent move goes in the request's `payload.ply` as `d4 {good move}`; answered `done` with the ply and that comment applied (`setTakbotPlies`), the move has the note once.
- [ ] **Step 2: Run** `yarn test:unit` and the spec — fail. **Step 3: Implement.** **Step 4: Run** — pass.
- [ ] **Step 5: Commit** "Send a move's notes to Discord with it".

### Task 10 (PTN Ninja): Changelog and the whole suite

**Files:**

- Modify: `changelog/unreleased/takbot-games.json`, `docs/superpowers/plans/2026-12-30-discord-chat.md` (tick the boxes)

- [ ] **Step 1:** Propose the entry's added line to the owner and wait for approval before committing it. Proposed, `added`: "Chat with a Discord game's thread from the Chat tab, and send a move's notes along with it." `deploy` already covers the rules and indexes.
- [ ] **Step 2:** `yarn changelog:check`, `yarn lint`, `yarn test:unit` (Node 22), `cd functions && npm test`, and the whole `tests/e2e-online` suite on freshly started emulators. Report failures with their output; a test that fails in the full run and passes alone is reported as such, not as passing.
- [ ] **Step 3: Commit** "Say in the changelog that Discord games have chat".

## Rollout (the owner's steps; no agent runs these)

1. Give takBot **Manage Webhooks** in the home channel (the staging test channel first; `#tak-challenges` and the older game channels for production). Without it, reading chat works and sending is refused as `Chat unavailable`.
2. Push `online` first: CI deploys the rules and the new index. The index takes a few minutes to build; until it has, the Chat tab stays empty.
3. Push `mirror` and `scripts/deploy.sh staging mirror`. At start it catches up each ongoing thread's chat (up to 1,000 messages a thread); read `pm2 monit` while it does.
4. On the dev site, with two Discord accounts: talk from each side and from Discord; edit and delete a message in Discord; send `@everyone` from PTN Ninja and see nobody pinged; send a move with a note; rematch and see the earlier game point to the new one; stop the staging bot, talk in Discord, start it, and see the messages arrive.
5. For production, the same order, with `"requests": true` in its `mirror.json` only once the live site has the feature.

## Not in this plan

- Push notifications (plan 6). The owner decided on 2026-12-30 that chat messages are notified too, with a reply action, and that several messages in a row show as one notification with their text combined; this overrides the spec's non-goal.
- Chat history of finished games and of the older per-game channels before rollout.
- Carrying edits and deletions made while takBot was down.
- Replies shown as replies, reactions, stickers, embeds.
- Editing or deleting from PTN Ninja a message sent from it.
- A note added to a move after it was sent.
- Chat in a downloaded PTN.
