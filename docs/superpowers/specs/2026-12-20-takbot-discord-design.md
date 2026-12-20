# takBot Games in PTN Ninja — Design

Status: approved by the owner, 2026-12-20.

This replaces the direction of `2026-10-23-online-v1-design.md`. PTN Ninja no
longer runs its own play server. It is one of four projects that follow from
that change; the other three (playing on Playtak, linking Playtak accounts,
puzzles and analyses in the database) get their own designs.

Items marked **(my call)** were chosen by Claude, not by the owner; the owner
should confirm or override them. Everything else was decided by the owner.

## Intent

People already play correspondence Tak on Discord through takBot: a thread per
game in `#tak-challenges`, moves typed as chat messages, a board image after
each one. PTN Ninja becomes a second way into those same games. A player can
start a game in either place and continue it in either place, move by move, and
the conversation in the thread is the conversation in PTN Ninja.

The owner does not want a third games database beside takBot's and Playtak's.
So takBot stays the one authority for its games, and what PTN Ninja's database
holds is takBot's games, mirrored.

## Goals (done when all of these work)

1. **Mirror.** Every takBot game on the main Tak server, in a thread or in one
   of the older per-game channels, appears in PTN Ninja with its current position, moves, players,
   options and result, and updates live as moves are made in Discord.
2. **Sign in with Discord.** A person can sign in to PTN Ninja with Discord, or
   connect Discord to the PTN Ninja account they already have. PTN Ninja then
   knows which takBot games are theirs.
3. **My games.** A signed-in, Discord-connected person sees the takBot games
   they are a player in, ongoing first, and can open any of them.
4. **Move from PTN Ninja.** A player makes their move on the PTN Ninja board;
   takBot applies it exactly as if they had typed it in the thread, and posts
   its usual board message there.
5. **The rest of the game from PTN Ninja.** Undo, draw, resign and rematch work
   from PTN Ninja with takBot's rules (see "Game actions").
6. **Start from PTN Ninja.** A player starts a new game against another Discord
   user from PTN Ninja, with the options `/tak` offers. takBot creates the
   thread in `#tak-challenges`, as `/tak` does there.
7. **Chat, both ways.** Messages in the game's thread appear in the game's Chat
   tab in PTN Ninja. A message sent from PTN Ninja appears in the thread under
   the sender's Discord name and avatar.
8. **History.** The games takBot has already recorded (about 2,600 PTN files
   since 2021) are in the database as finished games.
9. **A link each way.** The thread carries a link that opens the live game in
   PTN Ninja **(my call)**; the game in PTN Ninja carries a link to its thread.

10. **Notified by PTN Ninja instead of Discord.** A player can choose to get
    their game notifications from PTN Ninja, as push notifications, in place
    of takBot's pings in Discord.

## Non-goals (not built in this project)

- Playing on Playtak, linking Playtak accounts, puzzles and analyses.
- Games on any other Discord server. takBot still runs them there as it does
  today; they are not mirrored and can't be played from PTN Ninja.
- Games that exist only in PTN Ninja, and opponents who are not on Discord.
- Clocks. takBot games are untimed.
- Choosing a server or channel when starting from PTN Ninja: there is one home
  channel (a takBot setting), `#tak-challenges` on the main Tak server.
- Searching a server's whole member list for an opponent (needs a privileged
  Discord permission takBot doesn't have).
- Notifications for chat messages **(my call)**: Discord doesn't ping for
  ordinary thread messages either.
- Synced scratch lines and the scratchboard game option **(my call)**.
- Blind games (`/tak blind:true`): not mirrored, since showing the board is
  what a blind game withholds **(my call)**.
- takBot's per-channel themes: PTN Ninja shows the game in the viewer's theme.
- Settings sync (its own plan, `2026-11-08-settings-sync.md`, is unaffected).
- Attributing old games to accounts: they carry display names only.

## Anti-goals (a failure even if it "works")

- A takBot that behaves differently in Discord, or can't run, when Firestore is
  unreachable or not configured. Discord play must never wait on Firebase.
- Any PTN Ninja client able to write a game, a move, a result or a chat
  message directly. Only takBot writes them.
- A person acting for a Discord account they haven't proved is theirs.
- A message sent from PTN Ninja pinging `@everyone`, a role or a user.
- The staging takBot writing into the data the production app reads.
- A game or chat from a server other than the main Tak server becoming
  readable in PTN Ninja through the live mirror.
- Losing or corrupting any of the games in progress on the host (36 when this
  was written) during rollout.
- Breaking local (offline) PTN Ninja.

## What exists today

### takBot (`/home/gruppler/Projects/takBot`, upstream `humanat/takBot`)

- Node, CommonJS, discord.js 14, no build step, no tests. `TPS-Ninja` is a
  submodule (1.0 line) and does all move validation.
- Runs on the VM `takbot.ptn.ninja` (Ubuntu 24.04, Node 18, 848 MB RAM) under
  pm2: `/root/takBot-prod` on `main` and `/root/takBot-staging` on `dev`, each
  with its own Discord application (`auth.json`: `token`, `clientId`).
- No inbound interface: it only hears Discord gateway events. Intents: Guilds,
  GuildMessages, MessageContent.
- State is files, keyed by the Discord channel or thread id:
  - `data/<channelId>/meta/game.json`: `player1Id`, `player2Id` (Discord ids),
    `player1`, `player2` (display names), `size`, `komi`, `opening`,
    `inactiveInterval`, `gameId`, and optional `initialTPS`, piece counts,
    display flags, `blind`, `drawOffer: {playerId, tps}`.
  - `data/<channelId>/tps/*.tps`: one file per position (`"<TPS>\n<last ply>"`);
    the newest is the current position. The folder existing means the game is
    in progress.
  - `ptn/<gameId>.ptn`: the game's PTN, appended to on every move.
  - `results.db`: a CSV row per finished game.
- A move is a chat message matching a ply. `handleMove` (`util.js`) checks the
  author is the player to move, applies the ply through `TPStoCanvas`, appends
  it to the PTN, and replies with the board image and whose turn it is.
- Commands: `tak`, `rematch`, `undo`, `resign`, `draw`, `end`, `delete`, `info`,
  `ptn`, `link`, `redraw`, `history`, `theme`, `themes`, `reminder`, `rng`,
  `help`.
- After a game ends the thread is renamed, the result pinned, and the thread
  deletes itself 24 hours later unless a rematch starts.
- A nightly cron job zips the prod folder to `gs://takbot-backup`. It is a
  disaster-recovery copy and plays no part in this design.

### PTN Ninja (`online` branch, this worktree)

- Firebase project `ptn-ninja`: Auth (anonymous and email/password), Firestore,
  Functions (Node 22, firebase-admin 12, `tps-ninja` 1.1).
- A game is a document with `config`, `tags` and `state` (`tps`, `plyIndex`,
  `hasEnded`, `result`) plus a `branches/root` document holding the main line.
  Clients never write these. The client loads a game and its root branch,
  replays the main line into a local `Game` through Vuex, and follows both with
  live listeners (`src/store/online/`).
- Built on that: routes `/g/:id` and `/p/:id`, the online games list with a
  Mine filter, play controls with Send and Auto-send, draw and undo requests,
  player and spectator chat, and callables `createGame`, `joinGame`,
  `insertPly`, `resign`, `makeRequest`, `withdrawRequest`, `acceptRequest`,
  `declineRequest`.
- None of it is in production: no online data needs migrating.

## Approaches

How takBot and PTN Ninja talk to each other:

1. **takBot talks to Firestore directly (chosen).** takBot writes each game,
   move and chat message, and listens for request documents PTN Ninja creates.
   No new open port on the VM; live updates reach PTN Ninja through the sync it
   already has; takBot stays the single authority. Costs some memory on a small
   VM, and requests wait while takBot is down.
2. **takBot gets an HTTP API.** Cloud Functions call it and it calls back. A
   rejected move returns at once, but it needs TLS, shared secrets and an open
   port, and Firestore is still needed for live updates, so it is more to build.
3. **Cloud Functions become the authority; takBot becomes a thin front end.**
   One rules engine, but it rewrites a working bot under live games and makes
   Discord play depend on Firebase.

The owner chose the first.

## Decisions

### Identity

- A PTN Ninja account is tied to at most one Discord account, and a Discord
  account to at most one PTN Ninja account.
- Discord's OAuth (scope `identify` only) proves the Discord account. A Cloud
  Function exchanges the code, then either signs the person in (creating the
  account if the Discord account is new to PTN Ninja) or connects Discord to
  the account they are signed in to **(my call)**.
- The Discord id is put on the account as a custom auth claim (`discordId`),
  so security rules can compare it with a game's players without extra reads
  **(my call)**.
- Disconnecting Discord is offered in Account; it removes the claim and the
  link **(my call)**.
- An anonymous guest can watch takBot games but must connect Discord to play
  or chat.
- Connecting a Discord account that is already tied to another PTN Ninja
  account is refused, with a message saying to disconnect it there first
  **(my call)**.
- An account whose only way in is Discord can't disconnect it until it has
  another (an email and password) **(my call)**.
- An account created by signing in with Discord shows the person's Discord
  display name. It claims their Discord username as its PTN Ninja name if
  that name is free, and asks them to choose one if it isn't **(my call)**.

### Data and authority

- takBot's files remain the source of truth. Firestore holds a mirror that can
  be rebuilt from them at any time.
- Only the main Tak server is mirrored. takBot has a setting listing the
  servers it mirrors (one, to begin with) and the home channel in each for
  games started from PTN Ninja. Its files record a channel id but no server,
  so it asks Discord which server a game's channel belongs to and keeps the
  answer with the game **(my call)**. A game whose server it can't establish
  is not mirrored.
- takBot games use the existing public-game document shape and its client
  sync, in one collection, with `source: "takbot"` **(my call)**. The game's id
  is takBot's `gameId`. The private-games collection and the eight play
  callables listed above are retired **(my call)**; `/p/:id` goes with them.
- A mirrored game adds:
  - `config.discordIds`: `[player1Id, player2Id]`, what rules and My Games use.
    A game against oneself has the same id twice. An imported old game has
    `[null, null]`.
  - `config.playerNames`: `[player1, player2]`.
  - takBot's options: `size`, `komi`, `opening`, piece counts, display flags.
  - `state.drawOffer`: the offering player's seat, or null.
  - `discord`: `guildId`, `channelId`, `parentId`, and whether the thread
    still exists.
- The mirror is written by one idempotent step: "write this channel's game to
  Firestore from what is on disk" (document, then root branch from the PTN).
  It runs after every change takBot makes to a game (start, move, undo, draw
  offer, end, rematch, cancel, channel deleted) and for every game on startup
  **(my call)**. A failed write is retried in the background and never delays
  the reply in Discord.
- `/end` cancels a game and deletes its PTN; its mirror is deleted too
  **(my call)**. A finished game's mirror stays after its thread self-destructs.
- takBot also keeps a public profile per Discord user it has seen play or who
  has connected Discord: id, display name, avatar. PTN Ninja's opponent picker
  reads these **(my call)**.

### Requests from PTN Ninja

- PTN Ninja asks takBot to do something by creating a request document:
  `type`, `discordId`, `uid`, `gameId` where it applies, a `payload`,
  `createdAt` and `status: "pending"`.
- Rules allow a signed-in person to create a request only with their own
  `discordId` claim and `uid`, a known `type` and `status: "pending"`, and to
  read only their own requests. Nothing else may be written by a client.
- takBot listens for pending requests, handles them one at a time per game in
  the order created, and writes back `status: "done"` or `"rejected"` with a
  reason PTN Ninja can show. takBot checks everything again itself (player,
  turn, legality); the rules are a first filter, not the authority.
- Types: `newGame`, `move`, `undo`, `draw`, `resign`, `rematch`, `chat`.
- A `move` carries the ply and the main-line length it was made at; takBot
  rejects it if the game has moved on, so a move can't be applied twice or to
  a position the player wasn't looking at **(my call)**.
- Requests left pending while takBot was down are handled when it returns if
  they are less than a few minutes old, and rejected as expired otherwise
  **(my call)**. Handled requests are deleted after a few days.

### Game actions

takBot's rules apply on both sides; PTN Ninja's buttons follow them.

- **Move.** As above. In Discord it appears as takBot's normal board post,
  attributed to the player (their mention), and the inactivity reminder is
  reset as for a typed move.
- **Undo.** The player who made the last move may take it back, without asking
  the opponent. PTN Ninja's Undo button is enabled only then. The request and
  accept flow built on `online` is not used for takBot games.
- **Draw.** Offering stores an offer on the position; the opponent agreeing at
  that same position ends the game as a draw; any move clears the offer. PTN
  Ninja shows a standing offer and lets the opponent agree to it.
- **Resign.** Either player, at any time while the game is in progress. PTN
  Ninja asks for confirmation.
- **Rematch.** After the game ends and while its thread still exists, either
  player may start a rematch: same options, colours swapped, a new game id in
  the same thread. PTN Ninja opens the new game.
- Send and Auto-send stay as built: a player's choice of whether a move is
  sent the moment it's made or when they press Send.

### Starting a game from PTN Ninja

- The form offers `/tak`'s options: opponent, size, komi, colour, opening,
  starting TPS, piece counts, inactivity interval, and the display flags. Blind
  is not offered.
- The opponent is chosen from the public profiles (people who have connected
  Discord or played a mirrored game). takBot confirms the opponent is a member
  of the server before creating the thread, and rejects the request otherwise.
- takBot creates the thread in the home channel, named as `/tak` names it, adds
  both players, and posts the first board. The request's result carries the new
  game's id, and PTN Ninja opens it.
- The same limits as `/tak` apply, since takBot runs the same code.

### Chat

- takBot copies each message in a game's thread or channel into the game's
  chat in Firestore: text, author's Discord id, display name and avatar, time,
  and the main-line length when it was sent (so the Chat tab can place it by
  move). Moves, takBot's own posts and command output are not chat.
- Edits and deletions in Discord are carried to the mirror **(my call)**.
- Attachments and embeds are mirrored as links **(my call)**.
- A message from PTN Ninja is a `chat` request. takBot posts it in the thread
  through a webhook, with the sender's Discord display name and avatar, and
  with all mentions disabled. Discord marks webhook posts with an "APP" tag:
  it is not literally the person's account posting, and Discord offers no way
  for a bot to do that.
- Anyone who has connected Discord and is a member of the server may send, not
  only the two players, since anyone in the server can post in the thread
  **(my call)**. takBot checks membership, so a server ban applies here too.
- takBot limits how often one person can send from PTN Ninja **(my call)**; the
  exact rate is the builder's.
- There is one chat per game, public like the thread. The player-only and
  spectator-only chats from online v1 are not used.
- Chat stays readable in PTN Ninja after the thread is gone.
- Earlier messages: when a game in a thread is first mirrored, the thread's
  existing messages are fetched and mirrored too, since a thread holds one
  game (and its rematches, split by when each game started). The older
  per-game channels, which held many games in a row, are mirrored only from
  rollout onward. Finished games get no chat backfill **(my call)**.

### Notifications

- Each Discord-connected person chooses where their game notifications come
  from: Discord (the default, takBot's pings as today) or PTN Ninja. The
  choice is theirs alone, applies to all their takBot games, and is kept
  where takBot can read it.
- With PTN Ninja chosen, takBot still posts in the thread as usual but
  doesn't ping that player: its turn message names them without a mention,
  and its inactivity reminder for them is not posted in the thread
  **(my call)**. PTN Ninja sends a push notification instead.
- Events that notify: a game was started against you, it's your turn, the
  opponent offered a draw, the game ended (with the result), and the
  inactivity reminder **(my call)**. Tapping one opens the game.
- Push delivery is as designed for online v1 (`2026-10-23-online-v1-design.md`,
  "Push notifications"): Firebase Cloud Messaging, a token per device under
  the user, at most ten, refreshed when the app opens, stale ones removed;
  permission asked only when the person chooses PTN Ninja notifications, never
  at startup; no system notification while the app is open on that game; the
  messaging service worker must coexist with the PWA's.
- If a person has chosen PTN Ninja but has no device that can receive a push
  (none registered, or every send fails), takBot pings them in Discord as
  before, so nobody goes unnotified **(my call)**.
- Which side sends the push (a Cloud Function reacting to the mirror, or
  takBot itself) is the builder's choice.

### Access (Firestore rules)

- Mirrored games, their root branch, their chat and the public profiles:
  readable by any signed-in user, anonymous included; writable by no client.
- Requests: as described under "Requests from PTN Ninja".
- A person's notification choice: readable and writable by that person only
  (and read by takBot).
- `users/{uid}`: unchanged.

### History import

- A script run once on the host writes every `ptn/*.ptn` that isn't an ongoing
  game as a finished mirrored game: tags from the PTN header, moves from its
  body, result from the PTN (falling back to `results.db`).
- Where `data/<channelId>/meta/game.json` still exists for a game, its Discord
  ids are used; otherwise the game has names only.
- The old PTN files can't be sorted by server: nothing in them or in
  `results.db` says where a game was played, and most of their threads are
  gone. The import takes all of them (the owner's decision).
- A PTN with no result, in the file or in `results.db`, is an abandoned game
  and is skipped **(my call)**. Finished blind games are imported: the game is
  over, so nothing is withheld **(my call)**.
- The script is safe to run again.

### Rollout and environments

- The takBot repository moves to the `ustak` organization (the owner arranges
  this), so the owner can merge and deploy to the VM without waiting on
  anyone. Until it has moved, work proceeds on a branch and runs on staging
  only.
- The work branches from takBot's `dev`. The owner's uncommitted no-edge-swap
  changes in the local checkout are theirs to commit first, and are not
  touched **(my call)**.
- All takBot changes go through the staging bot first. With no Firebase
  credentials configured, takBot runs exactly as it does today, which also
  keeps the change acceptable upstream.
- The staging bot must not write where the production app reads. How that is
  separated (the emulator, a collection prefix, or another project) is the
  builder's choice.
- The Firebase service-account key lives on the VM outside the folders the
  nightly backup zips.
- takBot needs one new Discord permission in the home channel and the older
  game channels: Manage Webhooks.

## Constraints

- PTN Ninja project rules (`CLAUDE.md`): Vuex only for reading and changing a
  `Game`; i18n strings in their category, alphabetical; a changelog entry in
  `changelog/unreleased/` with the change; `npx prettier --write`.
- PTN Ninja client: Vue 2, Quasar 1, Vuex, Firebase JS SDK v8.
- takBot: Node 18 on the VM, CommonJS, discord.js 14, TPS-Ninja 1.0 line as a
  submodule. The VM has 848 MB of RAM for two bot processes.
- takBot's handlers are written against Discord interaction and message
  objects. The same game logic must serve a Discord message and a Firestore
  request, so that logic has to be separated from the Discord reply plumbing
  first, with tests around it (takBot has none today).
- takBot's repository is `humanat/takBot` today and is to move to `ustak`.

## Verification

- takBot: unit tests for the separated game logic (move, undo, draw, resign,
  rematch, new game) and for the mirror step, run against the Firestore
  emulator.
- End to end on staging: start a game from each side; alternate moves between
  Discord and PTN Ninja; undo, draw and resign from each side; chat from each
  side; rematch; let a finished thread self-destruct and confirm the game and
  chat remain in PTN Ninja.
- Rules tests: a client can't write a game, branch, chat message or profile;
  can't create a request for another Discord id; can't read another person's
  requests.
- Stop takBot's Firestore access mid-game and confirm Discord play carries on,
  then restore it and confirm the mirror catches up.
- PTN Ninja's existing e2e suites still pass.

## Left to the builder

- The collection and field names, within the shape described.
- The order of work, and how the retired online v1 code is removed.
- How takBot retries failed mirror writes, and the request expiry and cleanup
  intervals.
- The chat rate limit.
- How the Discord OAuth callback is routed in the app.
- How the opponent picker searches and orders profiles.
- The exact wording of takBot's posts for moves and games that came from PTN
  Ninja.

## Open questions (not for this project)

- Whether takBot games should feed the opening database or a rating.
- How Playtak games and takBot games share the play UI.
