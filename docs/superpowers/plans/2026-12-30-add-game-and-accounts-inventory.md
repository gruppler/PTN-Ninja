# Inventory for the Add Game and accounts plan

Two read-only surveys of the `online` branch at `e7cdeb37`, taken while plan 5 was
still being built. Line numbers have moved since: match by symbol. Nothing here
is a decision; the plan beside this file decides.

---

# Removal map: native online games

Root: `/home/gruppler/Projects/PTN-Ninja-online` (all paths below are relative to it).

- Line numbers are from the working tree at HEAD `e7cdeb37` plus another agent's uncommitted edits. They may have shifted in `src/i18n/en-us/index.js`, `src/layouts/Main.vue` and `src/store/online/{actions,mutations,state}.js`, so match by symbol.
- Read-only search. I changed no files and ran no tests, lint or builds.
- Discriminator: `isMirrored(game)` = `source === "takbot"` (`src/Game/online.js:23`). An `isOnline` game that isn't mirrored is native.

## Traps (read first)

1. **`isRegistered` is in `functions/lib/games.js:33-39` but `functions/lib/identity.js:12` imports it** (used at 293, 340). Move it before deleting games.js.
2. **CI deploy may abort.** `.github/workflows/deploy.yml` runs `firebase deploy --only functions,firestore:rules,firestore:indexes --non-interactive` with no `--force`, on branch `online`. From my knowledge of the Firebase CLI (not tested here), it refuses to delete functions missing from source in non-interactive mode, and leaves removed indexes in place. Plan an explicit `firebase functions:delete` for the 8 callables and the gamesPrivate trigger, or `--force`. That step comes before the site deploy, so an abort also blocks the site.
3. **`deleteUserData` (`functions/lib/handlers.js:308-331`) queries `gamesPrivate` as well as `gamesPublic`.** The spec keeps `accountcleanup` exactly as it is, so leave both queries. They are single-field `array-contains` queries and need no composite index.
4. **`deleteGameSubcollections` (gamesPublic onDelete trigger) stays**: it cleans up branches of deleted mirrored docs. Only `deletePrivateGameSubcollections` goes.
5. **`/p/:id` and `/join` need a deliberate route.** With them simply deleted, old links fall through to `localGame` `/:ptn…` or the 404. The spec wants the "game not found" notice.
6. **Tests commit `online/SET_PLAYER_GAME`** (discord.spec 143, 1076; locked.spec 1330, 1357), though nothing in `src` does.
7. **Old native games may still be in users' IndexedDB** with `config.isOnline`, `isPrivate`, `players`. INIT/LISTEN_GAME will try to follow them. Decide: treat as gone, or convert to local.

## A. Server

**`functions/index.js`**

- Delete: imports 20-28 except `deleteUserData`; exports `createGame` 174, `joinGame` 177, `insertPly` 180, `resign` 183, `makeRequest` 186, `withdrawRequest` 189, `acceptRequest` 192, `declineRequest` 193; `deletePrivateGameSubcollections` ~258-265.
- Keep: `short`, `urlCleanup`, `png`, `gif`, `identityDeps`, `discordAuth`, `discordDisconnect`, `claimName`, `deleteGameSubcollections` (helper and trigger), `accountcleanup`, `deleteInactiveUser`, `isInactive`, `getInactiveUsers`.
- `messaging` (top of file): I saw no use.

**`functions/lib/`**

- `handlers.js` delete: `./games` import, `stripUndefined`, `nameRef`, `nameOwner`, `lookupName`, `deps`, `wrap`, `gameRefFor`, `requireAuth`, `withGame`, `clearRequestHandler`, all 8 `*Handler`s; the `functions` import (only `wrap` uses it). Keep `app`/`db`, `deleteUserData`.
- `games.js`: delete all but `isRegistered`.
- `ply.js`: delete whole (only games.js requires it).
- `discord.js`: keep. `tps-ninja` dependency: keep (png/gif).
- `identity.js`: keep, but it has native reads: `GAME_COLLECTIONS` 97, `gamesOf` 99-105 (`config.players`), `invitationsOf` 106-109 (`config.reservedFor`), used by `linkDiscord` 163-184 (error "Discord account has games", and "keep the name if it has played"). Dead once no native docs matter. Needs a decision, since the spec leaves stored native docs in place.

**`firestore.rules`**

- Delete: `canReadPrivate` 20-29, `privateGame()` 31-35, `canDeleteOpenGame` 37-42, `gamesPrivate` block 94-108; gamesPublic delete rule 75 becomes `allow write: if false`, which leaves `isMirrored()` 53-56 unused.
- Keep: everything for `names`, `gamesPublic` get/list/branches, `profiles`, `chat`, `requests`, their `staging_` twins, `users`, the catch-all deny.

**`firestore.indexes.json`**

- Delete: (`config.isOpen`,`createdAt`) and (`config.players`,`updatedAt`) for `gamesPublic` and `staging_gamesPublic`; `gamesPrivate` (`config.players`,`updatedAt`) :144.
- Keep: (`state.hasEnded`,`updatedAt`) and (`config.discordIds`,`updatedAt`) for both prefixes; chat/staging_chat; urls.

`database.rules.json`: nothing.

## B. Client store

**`src/store/online/actions.js`**

- Delete: `CREATE_CONFIG` 453, `NUMERIC_TAGS` 462, `CREATE_GAME` 476 (no `src` caller), `callRequest` 886, `MAKE_REQUEST` 907, `WITHDRAW_REQUEST` 911, `ACCEPT_REQUEST` 915, `DECLINE_REQUEST` 918, `REMOVE_GAME` 923, `JOIN_GAME` 951, `LISTEN_PRIVATE_GAMES` 1703.
- Trim native branches:
  - `INIT` 86-95: `isPrivate` passed to LISTEN_GAME
  - `SEND_PLY` 682: else branch 704-711 `call("insertPly")`
  - `RESIGN` 846: 868-878 `call("resign")`
  - `gamePath` 964
  - `getRemoteConfig` 1003: `players`, uid seat 1012-1014, `isOpen`, `reservedFor`
  - `OPEN_GAME` 1103: isPrivate, `joinable` 1167-1179 (keep `force`, OPEN_DISCORD_GAME uses it)
  - `LISTEN_GAME` 1217, `UNLISTEN_GAME`, `FOLLOW_BACKGROUND_GAMES` 1358: isPrivate
  - `APPLY_REMOTE` 1433: isPrivate, chat condition 1457
  - `LISTEN_MY_GAMES` 1736: drop queries "public", "private", "invitedPublic", "invitedPrivate"; keep "discord"
- Keep: `isRefusal`/`REFUSALS` 524-536 (REQUEST uses them); `emptyTPS` 967 and `getStartingTPS` 969; APPLY_REMOTE's shortened-main-line logic (Discord undo uses it); `SEND_COMPLETED_PLY`; `LISTEN_PUBLIC_GAMES` 1678; all takBot and account actions, including `USER_EXISTS` (LogIn, ChooseName).
- `commentConverter` import :14: I saw no use.

**`getters.js`**

- Delete: `playerName` 12, `hasOpponent` 171, `pendingRequest` 227, `myRequest` 232, `opponentRequest` 240, `canRequest` 249, `takebackCount` 261, `canRequestTakeback` 269.
- Trim: `mySeat` (uid seat, 106), `isPlayer` 154-158, `canEdit`, `isMirrored`, `backgroundGames` 440-443.

**`mutations.js`**

- Delete: `SET_PLAYER_GAME` 76, `REMOVE_PLAYER_GAME` 83, `SET_PUBLIC_GAME` 88, `REMOVE_PUBLIC_GAME` 92. Trim `SET_USER` resets 68-73.

**`state.js`**

- Delete: `playerGames`, `gamesPrivate`, `gamesPrivate_branches`, `gamesOpen`, `gamesMinePublic`, `gamesMinePrivate`, `gamesInvitedPublic`, `gamesInvitedPrivate`.
- `analyses`, `analyses_branches`, `puzzles` look unused but are unrelated.

**`src/store/game/`**

- `actions.js`: delete `isPrivateOnlineGame` 154-157 and its use at 205; `CLOSE_GAME_BY_ID` 717 (only REMOVE_GAME calls it).
- `mutations.js` `UPDATE_ONLINE_PLAYERS` 372-391: drop the `players.indexOf(user.uid)` branch 383. The early return on `!config.players` (375) also gates mirrored games, so check it if `players` leaves the config.
- `getters.js`: delete `openPlayer` 118-128; trim the `!isMirrored ||` clause of `hidesAnalysis` 95-100. Keep `forcedOff` 45.
- `db.js`: nothing.

**`src/Game/online.js`**

- Delete: `getPlayer` 13, `getPlayerFromUID` 99, `openPlayer` 103. Trim `jsonConfig` keys isOpen/isPrivate/players/player.
- Keep `isOpen,isPrivate,players,playerSeat,reservedFor` in the `ONLINE_CONFIG` omit list while old stored games exist.

**`src/utilities.js`**

- Delete 18-50: `DISMISSED_JOIN_PROMPTS`, `dismissedJoinPrompts`, `isJoinPromptDismissed`, `dismissJoinPrompt` (LocalStorage "dismissedJoinPrompts"). `openOnlineGame` reduces to a dispatch.
- `gameConverter` 500: trim 537-547 (players normalisation, uid seat).
- Keep the generic listeners 721-931.

**`src/store/ui/`, `src/settings/registry.js`**

- `state.js`: delete `onlineConfig` 301-306 and `playerName` 135, with registry 934 and 939. Check `onlineUIOptions` 295 (other importers not verified). Keep `onlineSendMode`, `discordConfig`.
- `getters.js`: `playerIcon` 61-76 `isPrivate` argument, `onlineGameIcon` 80-84, `url` 173-179 (`/p/`).

## C. Client UI

**Delete whole**

- `src/dialogs/JoinGame.vue`
- `src/components/controls/OpponentName.vue` (already unimported)
- `src/components/controls/PlayerName.vue` (after its use in controls/GameInfo.vue goes)

**Routes**

- `src/router/routes.js`: `privateGame` 80-85, `join` 203-207
- `src/utils/seamlessDialogs.js`: "privateGame" in `isModalRoute`

**Trim**

- `src/layouts/Main.vue`: import 442; `openLinkedGame` 858-874 (`privateGame`, `offerJoin`). `hasChat` 585-593 and `tabStatsChat` 712 fallbacks serve local chat logs: keep.
- `src/dialogs/LoadOnline.vue`: `ok()` 108-133 (`offerJoin`, `isPrivate`, push `join`).
- `src/components/controls/GameTable.vue`:
  - `myGames` 304-332, `gamesOpen` merge 343-348, isOpen sort 373-375, `total = 4` 407, "Open" listener 513-522
  - close column 116-124, `:show-close` 133, 274-278, 389-391; `canClose` 472, `close` 480
  - `isRandom` 67-86, 204-208, 227-230; `CREATED` 154; `playerIcon` isPrivate 439
- `src/components/controls/GameSelectorOption.vue`: `isRandomPlayer` 175-181 and 39-49. Keep `showClose`.
- `src/components/controls/GameSelector.vue`: `account()` 275-286 pushes `join`.
- `src/components/controls/GameplayControls.vue`:
  - accept/decline menus 103-136, 168-201; `undo_request` icon 94
  - mapGetters 286-290; `canResign` 336-348 (reads `config.players` 341); 350-379 (`myDraw`, `myTakeback`, `theirDraw`, `theirTakeback`, `requestMessage`); `canDraw` 386; 401-426 (takeback computeds)
  - `undoOrTakeback` 478-488, `draw` 491-495, 512-549 (`request`, `answer`, `callRequest`), `resign` 605-608; watcher `pendingRequest` 658; `hasEnded` else 664
  - Keep the `drawOffer`, `askTakbot`, `UNDO_MOVE`, `OFFER_DRAW` and Send parts.
- `src/components/controls/GameInfo.vue`: PlayerName 171-181, 233-243; private icons 200-202, 262-264; `player` 883; `submit` 945-955 (`ui.playerName`); imports 751/764.
- `src/dialogs/GameInfo.vue`: `isPrivate` icons 74, 110; "Private Game" title 478-481.
- `src/dialogs/EditGame.vue` ~103: commented-out `online/UPDATE_GAME`.
- `src/mixins/account.js`: `sendToChooseName` (only JoinGame); `confirmLeavingGames` (guest with gamesPrivate) becomes a plain proceed. Callers: DiscordChat.vue:307, Main.vue:1338, LogIn.vue:271/298, AddGame.vue:589. Also LogIn.vue `warning` 180-190.
- `src/icons.js`: `online_private`, `player1_private`, `player2_private`, `players_private`, `spectator_private`, `undo_request`.

**Keep (checked)**

- `src/components/controls/ShareButton.vue`: "Play Online" 170-175 / `playOnline` 387 opens the Discord form; its isOnline checks are shared.
- `src/keymap.js` `loadOnlineGame` 31, `playOnline` 34, and Main.vue 1109, 1137: Discord dialogs.
- `src/Game/Board/index.js` `seat` 890: shared, reads `config.player`.
- `src/components/drawers/Chat.vue:117`, `src/components/controls/EvalButtons.vue:97`: read `config.player`.
- No QR, invite or notification code specific to native games found.

**i18n `src/i18n/en-us/index.js`**

- Delete: "Accept", "Decline" 108, "Join Game" 203, "Opponent Name" 287, "Private Game" 319, "Request Undo" 345, "Spectate" 427, "Withdraw Draw Offer" 490, "Withdraw Undo Request" 491; `request.drawRequested`/`takebackRequested` 510-511; `confirm.logInTitle/logInMessage/logInOK` 678-681, `confirm.removeGame` 684; `warning.logIn` 845; `hint.optional` 902, `hint.playerNamePrivate` 906; errors "Already joined" 698, "Invalid opponent name" 745, "No open seats" 767.
- Already unreferenced: "Private" 318, "Public" 323, `hint.privateGame/publicGame/spectate/url` 908, 909, 919, 922.
- Check before deleting: "Play" (only `$t('Play')` found is JoinGame), "Online Game" 280, "Discord account has games" 705 (tied to identity.js).
- Keep: `request.drawOffered`, "Accept Draw", "Offer Draw", "Player Name", "Random", "Guest", "Play Online", "Out of sync", "Game has already ended", "Game does not exist", "Invalid player name", "Not signed in", "Invalid size".

## D. Tests

**`functions/test/`**

- `games.test.js`: delete, keeping any `isRegistered` assertion.
- `handlers.test.js`: delete all but the two `deleteUserData` tests (220, 230).
- `identity.test.js`: native-seat cases 334 and 360, follow the identity.js decision. Rest stays.
- `rules.test.js`: delete 65, all `gamesPrivate:*` (77, 83, 89, 100, 111, 123, 139), 192. Drop the gamesPrivate half of 153, 173, 201, 211. Keep the mirrored tests, including 411.
- `discord.test.js`, `smoke.test.js`, `helpers.js`: keep.

**`tests/e2e-online/`**

- Native, delete or port: `end`, `flow`, `links`, `lists`, `requests`, `send`, `sync` (`.spec.js`).
- Mixed:
  - `store`: keep INIT; re-seed the UNLISTEN test (41) with a mirrored game; delete "guest online/player is their seat"
  - `register`: keep; drop the createGame tail of the first test
  - `trim`: 206 native, port
  - `locked`: 694, 742 native; 1322, 1346 use `SET_PLAYER_GAME`
  - `discord`: 974 and 1067 native; 136 needs another state key
  - `takbot`: 173 asserts `joinable`, "Join Game", `canRequest`, `openPlayer`; 535 dispatches `MAKE_REQUEST`
- Mirrored, keep: `background`, `chat`, `ended-in-discord`, `play-discord`. Many pass `isPrivate: false` to OPEN_GAME. `chat` 353 "a native game without chat" is really a local game: rename.
- `helpers.js`: nothing native. `zz-shot.spec.js` is another agent's untracked scratch file.

**Port candidates** (seem covered only by native specs; judged mostly from titles, so confirm against play-discord/takbot)

- Sync: two tabs in step; diverging opponent move makes a branch, matching one stays on the main line; game end not in undo history; custom starting TPS (sync 336); resync after a ply fails to apply (sync 363); older snapshot ignored
- End: forced settings lift after the game ends (end 231, 264)
- Send: held move across a reload; Submit to Auto doesn't send a held move; failed status doesn't carry to another move; cycling a held move's stone type doesn't send it; plies inserted off the board; scratchboard plies past the next move stay unsent; toggling auto-send by right-click or idle Send
- Undo and trim: accepted undo removes an unsent move on top; a spectator's branch survives an undo (requests 498); trim then send
- Links and lists: latest OPEN_GAME wins (links 446; play-discord 904 is partial); canonical short link (links 472); reopened list drops stale games (lists 227); Ongoing to Recent in an open dialog (takbot 1221 is partial)
- Already covered: a refused move is removed (play-discord ~195)

**Elsewhere**

- `tests/unit`: nothing.
- `tests/e2e/url-compat.spec.js`: asserts legacy URLs dispatch no `online/*`. Keep, and re-run after the `/p/` change.

## E. Other references

- False positives, leave: `insertPly`/`_insertPly`/`insertPlyInteractive` are local Game methods in `src/Game/mutations.js`, `src/Game/Board/ix.js`, `src/store/game/{mutations,playtak}.js`; also `AnalysisItem.vue:470` (own method), `src/bots/tak-annotator.js` (comment), `tests/e2e/{playtak-smash,wall-smash-undo}.spec.js`. `createGame` in `src/dialogs/AddGame.vue:511` creates a local game.
- Docs only: `ONLINE_GAMEPLAY_PLAN.md`, `ONLINE_GAMEPLAY_SUMMARY.md`, `PHASE1_COMPLETE.md`, `docs/superpowers/**`.
- Changelog: `changelog/unreleased/takbot-games.json` mentions only Discord features; no match in `src/changelog.json`.
- `db/` is an emulator export; contents not inspected, may hold gamesPrivate docs.

## Not verified

- Whether takBot writes `tags.tps` (affects trimming `getStartingTPS`)
- Other importers of `onlineUIOptions`
- Full bodies of flow, links, lists, requests, send, sync and end specs (read in part)
- Whether the online blocks in controls/GameInfo.vue are reachable (`canEdit` seems to block them)

---

# Inventory: guest sign-in removal and Add Game redesign

Read-only. I ran only searches and file reads, ran no tests, changed nothing, and opened no .env, key or secret file.

Paths are relative to `/home/gruppler/Projects/PTN-Ninja-online/` (prefix it for absolute paths). Another agent was editing while I read, so line numbers may drift in `src/i18n/en-us/index.js`, `src/layouts/Main.vue`, `src/store/online/{actions,mutations,state}.js`, `tests/e2e-online/chat.spec.js` and the untracked `src/components/drawers/DiscordChat.vue`.
HEAD was e7cdeb37. Design doc: `docs/superpowers/specs/2026-12-30-add-game-dialog-and-accounts-design.md`. Its order of work is: retire native games, remove guests (rules, then client), then the dialog.

## Main risks

1. **Discord sign-in depends on the guest uid.** `discordAuth` requires an authenticated caller and uses the guest's uid as the NEW account's uid. Signed out, it fails with "Not signed in". The server must create the account itself.
2. **`online.user === null` means "not known yet" today, not "signed out".** Several places would silently misbehave (1c). `state.online.initialized` can tell the two apart, but no src code reads it.
3. **A signed-out visitor's online game would not be followed.** Both INIT and `game/SET_GAME` start LISTEN_GAME only when there is a user.
4. **REGISTER uses `auth.currentUser.linkWithCredential`**, so it throws with no guest. It also reads `names`, which the rules deny when signed out.
5. **e2e helper `openApp` waits for `online.user`**, so it times out signed out. So do some spec-local waits (1e).

# PART 1: remove guests

## 1a. Anonymous sign-in and boot

`src/store/online/actions.js`

- `initPromises` WeakMap 31; `storedClaims` 34-39
- `commitUser` 44-72: commits SET_USER {uid, email, emailVerified, displayName, isAnonymous, discordId, discordName, hasPassword} and `game/UPDATE_ONLINE_PLAYERS`
- `INIT` 74-121: one promise per store; the only `auth.onAuthStateChanged` (80)
  - user branch: commitUser, LISTEN_GAME for the current online game (86-95), commit INIT, resolve
  - null branch 102-111: UPDATE_ONLINE_PLAYERS null, `dispatch("ANONYMOUS")` (105), INIT, resolve. Never commits SET_USER null
  - failure 116-119: unsubscribes and drops the cached promise
- `ANONYMOUS` 123-126: `auth.signInAnonymously()` + commitUser. Called by INIT 105 and `LOG_OUT` 315-318

Dispatch or await INIT:

- `src/layouts/Main.vue` 1464 (boot), 864 (`openLinkedGame`)
- `src/pages/Auth.vue` 135-137
- actions.js: DISCORD_FINISH 201, LOAD_AVATAR 385, LOAD_PROFILES 403
- NOT awaited by LISTEN_PUBLIC_GAMES / GameTable

Module registration: Main.vue 1438-1445, `src/pages/DiscordAuth.vue` 50-54, `src/pages/Auth.vue` 164-169.
`initialized`: set by the INIT mutation (`mutations.js` 6-8); read only by e2e tests.
LOG_OUT callers: `src/dialogs/Account.vue` 184, `src/dialogs/ChooseName.vue` 152, `src/dialogs/LogIn.vue` 274, `src/components/controls/PlayerName.vue` 100.

## 1b. isAnonymous / guest checks

- `src/store/online/actions.js`: 61 (sets it); 488 CREATE_GAME and 956 JOIN_GAME (send typed `playerName`); 1177 OPEN_GAME `joinable`
- `src/store/online/getters.js`: 16 `playerName`
- `src/mixins/account.js`: 8 `confirmLeavingGames` (used by AddGame 589, LogIn 271/298, Main 1338, DiscordChat ~307); 24 `sendToChooseName`
- `src/dialogs/Account.vue`: 227 `checkUser` (guest to login), 229 (nameless to choose-name)
- `src/dialogs/ChooseName.vue`: 125
- `src/dialogs/JoinGame.vue`: 74-76 `isGuest`; used 101-105, 123-126
- `src/dialogs/LogIn.vue`: 180-190 (`warning.logIn`), 319
- `src/layouts/Main.vue`: 665-666 `isAnonymous`, 1232-1238 `account()`
- `src/components/general/AccountBtn.vue`: 2, 3, 33
- `src/components/controls/OpponentName.vue`: 59-61
- `src/components/controls/GameSelector.vue`: 281 `account()`
- `src/components/controls/PlayerName.vue`: 85-87 `isLoggedIn`, 92 `isGuestName`; template 3, 7, 10-12, 17, 28
- `src/components/settings/SettingsAccount.vue`: 32-34 `signedIn`
- `src/dialogs/LoadOnline.vue`: 25 `<AccountBtn :login-text="$t('Guest')">`
- Leave alone: `src/store/game/playtak.js` "Login Guest" (PlayTak's own guest); `PlayerAvatar.vue` 12 `crossorigin="anonymous"`

**Discord identity carry-over, client**

- `DISCORD_START` 157-178: state in sessionStorage `discordAuth`, redirect `/auth/discord`
- `src/pages/DiscordAuth.vue` 24, then `DISCORD_FINISH` 182-234: awaits INIT, then `call("discordAuth", {code, redirectUri})`. The guest is carried ONLY by the callable's auth context: no uid parameter, no linkWithCredential
- "signedIn": `auth.signInWithCustomToken(token)` 207, then REFRESH_USER 211; fallbacks 212-228
- `linkWithCredential`: ADD_PASSWORD 259 (account), REGISTER 295 (guest to email account)

**Server**

- `functions/index.js`: `discordAuth` 197-214, `discordDisconnect` 217, `claimName` 222
- `functions/lib/identity.js`
  - `requireUid` 23-25 fails "unauthenticated" / "Not signed in"
  - `discordAuthHandler` 269-307: requireUid 270; `isGuest = !isRegistered(context)` 293; `linkDiscord` call 294. Registered gives "connected"; guest gives settleName, createCustomToken, "signedIn"
  - `linkDiscord` 125-221: no existing owner means the caller's uid becomes the account (199-218; name claimed 215-217). Existing owner: returns the owner's uid. 141-143 fails if the caller's account is missing; isGuest exceptions 146, 149
  - `claimNameHandler` 340 refuses non-registered callers
- `functions/lib/games.js`: `isRegistered` 33-39, `guestName` 52-58, `displayName` 79-82, `buildNewGame` 172-177 (no public games from guests)

## 1c. Assumptions of a non-null user

**Throws or fails** (actions.js)

- `commitUser` 45-54; `REFRESH_USER` 131-132
- DISCORD_FINISH 202 (server refusal), 221-222
- ADD_PASSWORD 259; **REGISTER 285-306**; UPDATE_ACCOUNT 323/326; VERIFY 339
- **RECOVER_EMAIL 351/354** (reached from an email link, possibly signed out)
- REQUEST 566 `auth.currentUser.uid` (UI gates it on discordId/seat)
- USER_EXISTS 271-277 (from LogIn `validateNameUniqueness`) reads `names`: denied signed out

**Silently wrong**

- `src/store/game/actions.js` 202: SET_GAME needs `online.user` to dispatch LISTEN_GAME; same for INIT 86-95
- `getters.js` `mayBeDiscordPlayer` 124-136: true when there is no user, so analysis stays hidden. Used in `src/store/game/getters.js` 97-99, 120
- `getters.js` `backgroundGames` 426-444: `[]`. FOLLOW_BACKGROUND_GAMES 1362-1363 keys include the uid
- Main.vue `offersDiscordSignIn` 549-551 needs a user, so the locked-game sign-in offer (template ~304) never shows; `closesLockedRoute` 563-565 needs a user, so a locked route is hidden but not closed
- `DiscordChat.vue` `closedReason` 197-208: null, so no sign-in line
- `GameTable.vue` `listenMine` 401-405 returns early and never emits `default-filter`
- `Account.vue` 224 and `ChooseName.vue` 122 return on `!user`, so they stay open instead of going to login
- i18n 769 `error["Not signed in"]` advises a reload (guest-era advice)

**Already null-safe**

- getters canChat 85-91, mySeat 95-107, discordSeat 113, isPlayer 150-159
- `src/Game/online.js`: `seatFor` 50-56 (0 without a user); `isLockedFor` 60-62 (a locked game stays locked without a user, as for a guest)
- `src/utilities.js` converter ~544-547; LISTEN_MY_GAMES 1740-1743; OPEN_GAME joinable 1170; GameTable `canClose` 472-479
- `SET_USER` (mutations.js 52-74) accepts null and clears per-user lists; nothing commits null today

**Work signed out only if the rules allow it** (actions.js)

- OPEN_GAME 1103 (denied shows "Game unavailable"), hasArrived 1191, LISTEN_GAME 1217, LISTEN_CHAT 1293, LISTEN_PUBLIC_GAMES 1678, LOAD_AVATAR 386, LOAD_PROFILES 405
- `/g/:id`: routes.js 74-79, then Main.vue `init` 802-807, then `openLinkedGame` 859-874
- `PlayerAvatar.vue` 82-86 dispatches LOAD_AVATAR for any unknown Discord id

Firebase Analytics is not used: grep for "analytics" in src finds nothing.

## 1d. firestore.rules: reads

```
12-14  function isSignedIn() { return request.auth != null && request.auth.uid != null; }
16-18  function isUser(uid) { return isSignedIn() && request.auth.uid == uid; }
23-29  function canReadPrivate(game) { return isSignedIn() && (game.config.players.hasAny([request.auth.uid]) || (game.config.isOpen == true && game.config.get('reservedFor', null) in [null, request.auth.uid])); }
45-47  function canReadPublic() { return isSignedIn(); }
49-51  function canGetPublicBranch(branch) { return branch == 'root' && canReadPublic(); }
```

| Path                                               | Line    | Read rule                                                | Staging twin |
| -------------------------------------------------- | ------- | -------------------------------------------------------- | ------------ |
| /names/{name}                                      | 63      | `allow get: if isSignedIn();`                            | none         |
| /gamesPublic/{game}                                | 73      | `allow get, list: if canReadPublic();`                   | 85           |
| .../branches/{branch}                              | 78      | `allow get: if canGetPublicBranch(branch);`              | 89           |
| /gamesPrivate/{game}                               | 95      | `get: if canReadPrivate(existingData())`                 | none         |
| /gamesPrivate list                                 | 97-100  | `isSignedIn() && (uid in players or reservedFor == uid)` | none         |
| private branches                                   | 105     | `branch == 'root' && canReadPrivate(privateGame(game))`  | none         |
| /profiles/{id}                                     | 113     | `allow read: if isSignedIn();`                           | 117          |
| /chat/{id}                                         | 123     | `allow get, list: if canReadPublic();`                   | 128          |
| /requests/{id}                                     | 208     | `allow get: if isUser(existingData().uid);`              | 214          |
| /users/{uid}/\*\*                                  | 220     | `read, write: if isUser(uid)`                            | none         |
| everything else (discordLinks, discordMoves, urls) | 224-226 | denied                                                   |              |

- `canReadPublic()` covers public games, root branches and chat, with their staging twins. Profiles use `isSignedIn()` directly (113, 117).
- names create 64-68 needs `sign_in_provider != 'anonymous'`, no discordId, and name equal to the token's name.

## 1e. Tests

**`functions/test/rules.test.js`**: `anon` 9, `as(uid)` 10 (anonymous provider), `noAuth()` 11. Tests asserting that signed-out reads fail:

- To flip if public reads open: 51 "gamesPublic: signed-in users can get and list; no auth cannot" (55-56); 173 "branches/root: readable whenever the game is; no client writes" (179); 332 "profiles: signed-in users can get and list; nobody can write" (339-340); 379 "mirrored games: signed-in users can get and list; no auth cannot" (385-387); 422 "mirrored games: signed-in users can list those of a Discord id" (433); 453 "chat: signed-in users can get one message and list a game's" (466-467)
- To keep: 83 gamesPrivate stranger (86); 232 users (238); 250 names (253, unless names opens); 318 discordLinks (320-328); 741 requests owner (747-749); 774 requests list (780)
- Guest-specific: 264 "names: anonymous users and extra fields are denied on create"

**Other functions tests relying on guests**

- `functions/test/identity.test.js`: `guest` helper 28; tests at 206, 229, 255, 529, 543, 563, 584, 637, 686, 708, 730, 758, 766, 783, 954 (examples, not a full list)
- `functions/test/games.test.js`: 19, 74, 133-147, 342-374
- `functions/test/handlers.test.js`: 111-115, 166-181

**`tests/e2e-online/helpers.js`**: `openApp` 63-75 (waits for `initialized && user`), `signIn` 78-93 (via openApp), `signInAsGuest` 96-99 (export 547), `connectDiscord` 204-218, `signInWithToken` 287-292.

**Local waits that need a user**: `links.spec.js` 71-83 `openLink`, 165-168 (LOG_OUT then `user.isAnonymous`); `discord.spec.js` 45 `waitForUser`. `ended-in-discord.spec.js` 120 `waitForApp`: check it, I didn't read its body.

**signInAsGuest calls**

- `background` 117
- `chat` 119, 174, 208 (["a guest", false]), 324, 418, 446, 539, 570, 614
- `discord` 58 (inside `signInWithDiscord`), 65, 336, 571, 613, 677, 708, 907, 1052
- `ended-in-discord` 165, 214, 250, 283
- `flow` 230
- `links` 310, 355, 411, 476, 528
- `locked` 72 (inside `openTakbotGame`); later calls possible, my listing was cut near line 300
- `play-discord` 1019, 1027; the part before ~887 was not listed
- `register` 13; `requests` 399, 508; `store` 42, 95; `sync` 215, 346
- `takbot` 139 (["a guest"]), 246, 462, 607, 632, 705, 730, 749, 784, 821, 856, 870, 897, 928, 958, 1036, 1172, 1184, 1226, 1267, 1312
- `trim` 127, 178, 200
- none in `end`, `lists`, `send`

**Direct openApp calls**: `chat` 354; `discord` 238, 484, 732, 753, 798, 813, 1040, 1074; `flow` 176, 189; `store` 24.

**Tests whose subject is the guest**

- `discord.spec.js`: 64 "a guest is anonymous and has no Discord account"; 102 "a guest who signs in with Discord is no longer anonymous, after a reload too"; 237 "a guest has no Discord seat"; 339 "a guest has no Discord games under Mine"; 472 "a guest signs in with Discord and returns to where they were going"; 569, 610 (assert the guest uid is unchanged); 1032 "logging out of Choose a name leads to Log In"; 1039 "a guest who opens Account lands on Log In"; 1049; 1067 "a guest with private games is asked before leaving for Discord"
- `register.spec.js` 9 (24-28 assert the guest uid is KEPT on registering)
- `chat.spec.js` 222 "a guest can't chat", 537 "a guest is asked to sign in, and has no input"
- `play-discord.spec.js` 1030 "a guest is asked to sign in with Discord"
- `takbot.spec.js` 142, 173, 237, 473
- `links.spec.js` 100 (guests open /g/ and /p/), 306 "a guest creates a private game and another joins it by its link"
- `flow.spec.js` 107 (guest game); `store.spec.js` 92 "guest online/player is their seat"
- `store.spec.js` 21 covers INIT's single listener
- isAnonymous assertions, `discord.spec.js`: 67, 79, 95, 109, 192, 494, 577, 590, 621, 746, 1036, 1064

## 1f. accountcleanup

`functions/index.js` 266-331 (`accountcleanup`, `deleteInactiveUser`, `isInactive`, `getInactiveUsers`). **No reference in src.** Criterion: `!emailVerified && !customClaims.discordId` and last refresh over 21 days ago.

# PART 2: Add Game

## 2a. `src/dialogs/AddGame.vue` (630 lines)

- `small-dialog`, mixin `account`; no `no-backdrop-dismiss`
- Tabs 9-17: `load`, `new`
- Load panel 23-61: Clipboard `clipboard()`; Files `ui/OPEN`; Discord Game to `load-online` (replace, 46); PlayTak Game `playTak()`
- New panel 63-210: Local|Discord `q-btn-toggle` 65-72; `GameInfo ref=localInfo` 74-83; Discord form 86-207; q-inner-loading 209
- Footer 215-232: MoreToggle (new tab only), Cancel, OK/Create `ok()` (disabled on load; for Discord, without an opponent or while starting)
- Nested 234-253: EditPTN, PlayTakGameID, PlayTakGame
- data 300-325: config, uiOptions, opponentId, discordValues, discordShown, isDiscordInfoValid, tags, ptn, showAll
- computed: tab 327, type 336, showPTN 392, showPlayTak 404, showPlayTakID 418, size/komi/player1/player2 430-465
- methods: close, playerIcon, clipboard, clipboardCreate, playTak, createGame 511, startDiscordGame 539, followDiscordStart 572, signInWithDiscord 588 (returnTo `/add/new/discord`, 592), ok 597
- created 609: follows a start already in progress. watch: type; config (deep) to `ui.discordConfig`
- Route params: `tab` load|new; `type` discord|ptn|playtak|playtak-game; `:filter?` unused by the component
- **No remembered tab**: tab and Local/Discord live only in the route; default "new"
- `ui` keys read: size, komi, player1, player2, discordConfig. Written: those plus selectedPiece, firstMoveNumber

## 2b. Load dialogs

**`src/dialogs/LoadOnline.vue`** (136): GameListDialog, no-backdrop-dismiss

- Tabs mine/ongoing/recent, Mine always shown; default "ongoing", or GameTable's `default-filter`. Filter and view are route params (`setRoute` 86)
- Header "add" button to `add {new, discord}` 99-104; toolbar AccountBtn; `:pick-default="!routeFilter"`
- **Already multi-select**: a click toggles, OK (`ok()` 108-133) opens each in turn, join prompt only for the last

**`src/dialogs/PlayTakGame.vue`** (779): props value, goBack

- Local state only: tabs ongoing/past, tableView, gameID, selectedGameIDs, paging
- ID input 26-48 (`validateGameID` 273: several IDs, by space/comma/semicolon). Past filters 57-92, stored in `ui.playtakPlayerFilter` / `ui.playtakGameTypeFilter`
- **Already multi-select**: `selectGame` 510 toggles and rewrites the ID field (`syncInputFromSelection` 491)
- `load()` 723 reads the ID field only, and closes both dialogs BEFORE dispatching `game/ADD_PLAYTAK_GAMES` (reason in comment 729-735)
- `init()` 752 pastes IDs from the clipboard; `hide()` 263 stops polling, then router.back. Refresh: 6s ongoing, 15s past
- Actions: `game/FETCH_PLAYTAK_ONGOING_GAMES`, `STOP_PLAYTAK_ONGOING_GAMES`, `FETCH_PLAYTAK_PAST_GAMES`
- No linked PlayTak account and no "Mine"
- `src/dialogs/PlayTakGameID.vue`: single-ID prompt (route type "playtak")

**`src/components/general/GameListDialog.vue`** (211): props icon, title, tabs, tab.sync, tableView.sync, listLoading, loading, selectedCount, error; emits ok; slots buttons, toolbar, default. `.game-list-tabs` 16-26, `.game-list-view` 33, progress 44; footer count/Cancel/OK. Wraps `LargeDialog.vue` (width 800, height 700, `autoMaximized` 107-120).

**Released (origin/main 557628d3)**

- Has AddGame (Load: Clipboard, Files, PlayTak; New: local GameInfo only), PlayTakGame, PlayTakGameID, GameTable, PlayTakGameTable. Route `/add/:tab?/:type?/:fullscreen?`
- Does NOT have LoadOnline, GameListDialog, DiscordOpponent, AccountBtn, ListSelect, or the load-online / play-online routes

## 2c. Tables

**`src/components/controls/GameTable.vue`**

- Props: value (rows), selectionMode ("single", else multiple), filter, pickDefault, tableView. Emits input, update:loading, update:filter, default-filter
- Row click 43, `select` 452-468: ignores games already open; mutates the prop array in place (splice/unshift)
- myGames 304, games 333, visibleColumns 387, listenMine 401, close 480 (`online/REMOVE_GAME`), created 490 (three LISTEN_PUBLIC_GAMES, limit 50), myKey watcher 552-562
- "Ongoing" includes open native games
- Imported only by LoadOnline (43); commented out in AddGame 263

**`src/components/controls/PlayTakGameTable.vue`**: props games, selectedIds, selectedId, tableView, showDate, showResult, showLoadMorePlaceholder, error, emptyText. Emits select (129), reach-end. Imported only by PlayTakGame (117).

## 2d. Routes and navigation

`src/router/routes.js`: publicGame 74 `/g/...`; privateGame 80 `/p/...`; discordAuth 91; play-online 137-141 `/online/new/play` (redirects to add {new, discord}); load-online 142-146 `/online/:filter?/:view?`; add 147-151 `/add/:tab?/:type?/:filter?`; join 203; login 208.

| From                                                                                    | Goes to                                                                     |
| --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Main.vue FAB `#fab` 70-81, `addGame` 1229-1231                                          | add {load}; right-click `switchGame`                                        |
| Main.vue hotkeys loadGame 1094, loadOnlineGame 1109, newGame 1122, playOnline 1137-1158 | add / load-online; playOnline closes via `$refs.dialog.$children[0].hide()` |
| Main.vue `online()` 1239-1241                                                           | load-online; I found no template use                                        |
| Main.vue `openLinkedGame` 872                                                           | join                                                                        |
| `src/keymap.js` 30, 31, 33, 34                                                          | L, O, N, Shift+O; labels 152-155 (none for playOnline)                      |
| `src/store/game/actions.js` 432-435 / 505                                               | add {load, playtak} / add {load, ptn}                                       |
| `src/components/controls/ShareButton.vue` item 169-176, `playOnline` 387-392            | add {new, discord}; shown unless embedded, no sign-in check                 |
| `src/dialogs/LoadOnline.vue` 100, 128-129                                               | add / join                                                                  |
| `src/dialogs/EditPTN.vue` 187                                                           | checks `$route.name === "add"`                                              |

- `src/components/controls/GameSelector.vue` has **no** Discord/PlayTak open buttons: only a status icon 68-88 (`statusIconClick` 287, `account()` 275-286) and Close/Download.
- `src/utils/seamlessDialogs.js` `isModalRoute`: any new dialog route is modal unless listed there.
- `src/utils/inAppPath.js` guards returnTo; `/add/new/discord` is a saved return address.

## 2e. New-game forms

- **Local**: `src/components/controls/GameInfo.vue`. Props 765-782: values, showAll, hideMissing, editCurrent, tpsCurrentBtn, tpsEdit, keepEntries, komiMin, komiMax. Primary fields: name, player1, player2, size, komi, opening, tps; the rest behind More. `submit()` 924 emits {name, tags, changes, editTPS}; also emits `validate`
- **Discord**: AddGame 92-194. `DiscordOpponent.vue` (over `online/LOAD_PROFILES`); seat toggle `config.color`; GameInfo ref discordInfo (komi ±4.5); Reminder `config.inactiveInterval`; UI Options (`uiOptions` from `src/dialogs/GameInfo.vue`)
- **Signed out / not connected**: AddGame 197-206, `hint.discordGameSignIn` plus "Sign in with Discord"
- Stored in `ui.discordConfig` (`src/store/ui/state.js` 308ff; native `ui.onlineConfig` just above). The Local/Discord choice is in the route only
- A new persisted `ui` key needs an entry in `src/settings/registry.js` (examples 913, 940-941)

## 2f. i18n (`src/i18n/en-us/index.js`)

- Labels: "Add Game" 12 (text "New Game"), Cancel 58, Clipboard 73, Create 101, Discord 121, "Discord Game" 122, Files 150, "Game x" 169, Guest 175, "Join Game" 203, "List View" 215, "Load Game" 219, Local 222, "Log In" 224, Mine 233, More 236, n_games 246, Never 255, "New Game" 259 (text "Create Game"), "No Games" 266, OK 276, Ongoing 278, Online 279, Opponent 286, Player1/2 304-305, "Player Name" 306, "PlayTak Game" 308, "PlayTak Game ID" 309, Random 327, Recent 331, Reminder 337, "Sign in with Discord" 422, "Table View" 443, Type 452, Tournament 455, "UI Options" 470, Unrated 474, "x days" 492, Normal 494
- **Local and Online already exist** for the new tabs
- Guest-only or guest-worded: Guest 175, confirm.logIn\* 678-681, error "Not signed in" 769, warning.logIn 845, hint.playerNamePrivate/Public 906-907
- Sign-in prompts: hint.discordChatSignIn 879, hint.discordGameSignIn 880, hint.gameLockedSignIn (used in Main.vue), settings.notSignedIn 1139
- Help naming the current dialogs: `src/i18n/en-us/usage.md` 48, 73, 76, 96, 100, 104, 657
- Changelog entry likely to mention these: `changelog/unreleased/takbot-games.json`, `playtak-game-list.json` (seen by name only)

## 2g. Tests that open these dialogs

**`tests/e2e/`**

- `game-list-dialogs.spec.js`: DIALOGS 55-62; 114 "Discord|PlayTak: only the list changes between cards and table at 1280|375px"; 147 "PlayTak cards show the details, and select into the ID field"; 166 "PlayTak's Recent table|cards loads more at the end"
- `dialog-backdrop.spec.js` 29-35 "closes /add"
- `ptn-editor.spec.js` 559 "New Game opens the editor on the clipboard's text" (575 pushes add {load, ptn})
- `add-game-orphan.spec.js`: store only

**`tests/e2e-online/`**

- `play-discord.spec.js`: helpers 971-1016 (find the dialog by the text **"Load Game"**, `.discord-game`, `.discord-opponent`, the "Create" button; open `/add/new/discord`). Tests:
  - 1018 "New Game offers Local and Discord, and no Online" (asserts the exact toggle labels)
  - 1030 "... is asked to sign in with Discord"
  - 1044 "opponents are filtered by name as it's typed, myself first"
  - 1069 "a new game is asked of takBot with what was chosen, and opens"
  - 1133 "a refused new game shows why, and keeps the form"
  - 1181 "a new game ... closes the form, asked for once"
  - 1199 "reopened while a new game is being made, the form stays busy"
  - 1243 "komi beyond takBot's range can't be submitted"
- load-online openers: `discord.spec.js` 263 `openList` (tests 289, 339, 360); `flow.spec.js` 92-105, test 107; `lists.spec.js` 39-58 (tests 60, 116, 148, 175, 227); `links.spec.js` 174 `openFromList` (tests 204, 227); `takbot.spec.js` 115 `openList` (tests 142, 1221)
- Several read `.game-table`'s `__vue__.data` or emit `input` on it directly, so they depend on GameTable staying a q-table with that class
- Selectors in use: .game-list-dialog, .game-list-table, .game-list-tabs, .game-list-view, .game-table, .playtak-type-filter, the "OK" button

**`tests/unit/`**: five files; none concerns these dialogs, going by name.

## Not fully checked

- `tests/e2e-online/locked.spec.js` after ~300 and `play-discord.spec.js` before ~887: guest calls and titles not listed
- The guest-test lines for `functions/test/identity.test.js` are examples, not complete
