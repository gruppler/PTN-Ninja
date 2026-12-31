# Add Game by Place, No Private Games, No Guests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Remove PTN Ninja's own online games and its guest accounts, then lay the Add Game dialog out by place: Local and Online.

**Architecture:** Three parts, each shippable alone, in this order. Part A deletes the native play server (client, then server) and leaves `gamesPublic` holding only takBot's mirrored games. Part B opens public data to signed-out readers, lets Sign in with Discord make an account from nothing, and stops the app signing anyone in by itself. Part C rebuilds `AddGame.vue` as two tabs, folding the Discord and PlayTak lists into the Online tab.

**Tech Stack:** Vue 2, Quasar 1.22, Vuex 3, Firebase JS SDK v8; Cloud Functions v1 API on Node 22; Firestore rules; Playwright; `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-30-add-game-dialog-and-accounts-design.md`

**Inventory:** `docs/superpowers/plans/2026-12-30-add-game-and-accounts-inventory.md` lists every symbol, rule, index, i18n key and test this plan removes or changes. It was taken before plan 5 finished, so its line numbers have moved: find things by name. Each task says which of its sections to read.

**Starts after:** plan 5 (`2026-12-30-discord-chat.md`) is finished and its final review is clean.

## Global Constraints

- `CLAUDE.md`: read and change a `Game` only through Vuex; i18n strings go in their category in alphabetical order; `npx prettier --write` on every changed file; never edit `src/changelog.json` or the `package.json` version.
- A changelog file is written only in Task 12, and only after the owner approves its wording.
- No `Co-Authored-By` trailer. Commit locally; never push.
- Everything a mirrored (Discord) game does today keeps working: following, playing by request, chat, undo, draw offers, resigning, the locked and no-scratch-board rules, background games. `isMirrored(game)` (`src/Game/online.js`) is how the code tells one.
- PlayTak (`src/store/game/playtak.js`, `PlayTakGame*.vue`, "Login Guest" there) is not part of "guests" and is not touched in Parts A and B.
- `accountcleanup`, `deleteInactiveUser`, `isInactive`, `getInactiveUsers` and `deleteUserData` (with both of its game queries) stay exactly as they are.
- Nothing signed out may write anything. `users/{uid}`, `requests`, `discordLinks` and their rules do not change.
- Never read `.env`, `functions/.env`, `.secret.local`, key files or `auth.json`.
- Unit tests: `PATH=~/.nvm/versions/node/v22.22.2/bin:$PATH yarn -s test:unit`. Functions and rules: `cd functions && npm test`. Online e2e: `cd tests && npx playwright test -c playwright.online.config.js e2e-online/<spec> --reporter=line --timeout=120000` against the dev server on 8082 and the emulators, which the controller keeps running. Main e2e: `yarn test:e2e` as `package.json` defines it. `page.waitForFunction` does not await async predicates: use `expect.poll`.

## Decisions this plan builds in

The owner's (2026-12-30): tabs Local | Online; retire private games; drop guests; a click opens a game, with a selection mode for several; `accountcleanup` unchanged.

Mine, to confirm or override:

1. **No backward compatibility for the retired play system** (the owner's decision, 2026-12-30). It was never released, so nothing is kept for it: no handling of a native game left in a browser, no route for `/p/:id` or `/join`, no leftover config keys, no server path for a caller who is still a guest.
2. **A guest session left in a browser is signed out at start-up.** One line in `INIT`; without it Firebase would restore the guest and the app would have a user it no longer understands. This is the only trace of guests left in `src`.
3. **Sign in with Discord from signed-out makes the account on the server** with a uid the Admin SDK generates. `discordAuth` accepts a caller with no account; the Discord code exchange is what proves who they are.
4. **Email registration creates the account directly** (`createUserWithEmailAndPassword`) instead of upgrading a guest.
5. **`names/{name}` can be read by anyone**, so the sign-up form can check a name while signed out.
6. **`identity.js` stops reading native games**: `gamesOf`, `invitationsOf` and the "Discord account has games" refusal go.
7. **The eight callables and one trigger are deleted from the project by the owner**, by hand, before the push that removes them from source (see Rollout). CI's deploy is not given `--force`.
8. **One line under the Discord / PlayTak switch says what each is** (wording in Task 10).
9. **Room is left for two later features**, each with its own design: open games ("seeks") in takBot, and local bot play. Neither is built here.

## Review Focus

1. A browser still signed in as a guest from before: at start-up it becomes signed out, with no error and no flash of a signed-in state. (Task 8)
2. Signed out, opening `/g/<id>` of a Discord game: the game, its later moves and its chat arrive, with no sign-in. (Task 8)
3. The first moment after load, before Firebase has said whether anyone is signed in: nothing treats "not known yet" as "signed out" (no sign-in prompt flashes, no list is emptied). (Task 8)
4. Someone signed out who presses Sign in with Discord and already has a Discord-made account: they land in that account, not a second one. (Task 6)
5. A long press on a row on a touch screen must not also open the game when the finger lifts. (Task 11)

---

## Part A — Retire native online games

### Task 1: Move shared-behaviour tests onto mirrored games

Native specs are the only cover for some behaviour mirrored games share. Port those first, while the native code still exists, so Part A's deletions can't hide a regression.

**Files:**

- Modify: `tests/e2e-online/play-discord.spec.js`, `tests/e2e-online/takbot.spec.js`, `tests/e2e-online/store.spec.js`, `tests/e2e-online/discord.spec.js`, `tests/e2e-online/locked.spec.js`, `tests/e2e-online/chat.spec.js`
- Read: inventory section D ("Port candidates", "Mixed"); `tests/e2e-online/helpers.js` (the takBot stand-ins that seed mirrored games and answer requests)

**Interfaces:**

- Consumes: the existing helpers for seeding a mirrored game and for answering a `requests` document.
- Produces: nothing new in `src`.

- [ ] **Step 1: Read each native test named under "Port candidates" and decide port or drop.** Port when a mirrored game can show the behaviour and no test in `play-discord`, `takbot`, `ended-in-discord`, `background`, `locked` or `chat` already asserts it. Drop when it is about seats, joining, callables or accept/decline. Record the verdict for each in the report.
- [ ] **Step 2: Write the ported tests in the mirrored spec that fits.** At least these, unless Step 1 finds them already covered:
  - a mirrored game open in two tabs stays in step when a move arrives;
  - a spectator's own branch survives a move arriving, and a matching move stays on the main line;
  - an older snapshot arriving after a newer one is ignored;
  - a mirrored game with a custom starting TPS opens at that position;
  - with Auto-send off, a held move survives a reload, and switching Auto-send on doesn't send it;
  - a failed send's status doesn't carry over to the next move;
  - forced settings (analysis hidden, no scratch board) lift when the game ends;
  - of two games opened in quick succession, the later one is the one shown;
  - the Discord list drops a game that has left the query when it's reopened.
- [ ] **Step 3: Replace native-only test seams in kept specs.** `discord.spec.js` and `locked.spec.js` commit `online/SET_PLAYER_GAME`; re-seed those cases through a mirrored game instead. `store.spec.js`'s UNLISTEN test seeds a mirrored game. `chat.spec.js`'s "a native game without chat" is renamed "a local game without chat". In `takbot.spec.js`, drop the assertions of `joinable`, "Join Game", `canRequest`, `openPlayer` and the `MAKE_REQUEST` dispatch.
- [ ] **Step 4: Run the six changed specs.** Expected: all pass, with the native code untouched.
- [ ] **Step 5: Commit** — "Cover shared online behaviour with Discord games".

### Task 2: Remove native games from the interface

**Files:**

- Delete: `src/dialogs/JoinGame.vue`, `src/components/controls/OpponentName.vue`, `src/components/controls/PlayerName.vue`
- Modify: `src/router/routes.js`, `src/utils/seamlessDialogs.js`, `src/layouts/Main.vue`, `src/dialogs/LoadOnline.vue`, `src/components/controls/GameTable.vue`, `src/components/controls/GameSelector.vue`, `src/components/controls/GameSelectorOption.vue`, `src/components/controls/GameplayControls.vue`, `src/components/controls/GameInfo.vue`, `src/dialogs/GameInfo.vue`, `src/dialogs/EditGame.vue`, `src/dialogs/LogIn.vue`, `src/mixins/account.js`, `src/icons.js`, `src/i18n/en-us/index.js`
- Delete: `tests/e2e-online/{end,flow,links,lists,requests,send,sync}.spec.js`; the native tests left in `trim`, `locked`, `discord`, `register`, `store`
- Test: `tests/e2e-online/takbot.spec.js`
- Read: inventory section C, and D for the specs

**Interfaces:**

- Produces: no routes named `privateGame` or `join`, and nothing navigates to them.

- [ ] **Step 1: Write the failing test** in `takbot.spec.js`: "the retired routes are gone" — `router.resolve({ name: "privateGame" })` and `router.resolve({ name: "join" })` each throw or resolve to no matched route, and `router.options.routes` has no path starting `/p/` or equal to `/join`.
- [ ] **Step 2: Run it.** Expected: FAIL (the join dialog opens).
- [ ] **Step 3: Remove everything inventory section C lists** under "Delete whole", "Routes" (replaced as above) and "Trim", and the i18n keys under "Delete" and "Already unreferenced". For the three "Check before deleting" keys, grep and delete only if unreferenced. In `GameplayControls.vue` keep the mirrored paths: `askTakbot`, `drawOffer`, `UNDO_MOVE`, `OFFER_DRAW`, Send and Auto-send. In `GameTable.vue` the close column, the Open listener, `gamesOpen` and `myGames`' native halves go; Mine, Ongoing and Recent for mirrored games stay. `confirmLeavingGames` becomes a function that just proceeds, and its callers are simplified to call what it guarded.
- [ ] **Step 4: Delete the native specs and the native tests in mixed specs** (inventory D).
- [ ] **Step 5: Run** `yarn lint`, the new test, and every remaining `e2e-online` spec. Expected: all pass; no reference to a deleted component, route or key remains (`grep -rn "JoinGame\|OpponentName\|PlayerName\b\|undo_request\|_private" src` finds nothing but `Player Name` i18n and PlayTak's own).
- [ ] **Step 6: Commit** — "Remove PTN Ninja's own online games from the interface".

### Task 3: Remove native games from the store

**Files:**

- Modify: `src/store/online/{actions,getters,mutations,state}.js`, `src/store/game/{actions,mutations,getters}.js`, `src/store/ui/{state,getters}.js`, `src/settings/registry.js`, `src/Game/online.js`, `src/utilities.js`
- Test: `tests/e2e-online/store.spec.js`
- Read: inventory section B, and traps 6 and 7

**Interfaces:**

- Produces: `OPEN_GAME({ id, force? })`, `LISTEN_GAME({ id })`, `UNLISTEN_GAME({ id })` — no `isPrivate` anywhere. `LISTEN_MY_GAMES` runs only its Discord query. Getters `mySeat`, `isPlayer`, `canEdit` decide by Discord id only. No state keys `playerGames`, `gamesPrivate*`, `gamesOpen`, `gamesMine*`, `gamesInvited*`; no `ui.onlineConfig`, no `ui.playerName`.
- Produces: `ONLINE_CONFIG` in `src/Game/online.js` lists only keys a mirrored game has; `isOpen`, `isPrivate`, `players`, `playerSeat` and `reservedFor` are gone from it and from `jsonConfig`.

- [ ] **Step 1: Write the failing tests** in `store.spec.js`:
  - "an online game is followed only as a mirrored one": `store._actions["online/LISTEN_GAME"]` called with `{ id }` listens on `gamesPublic` (or its prefix) and nowhere else; no listener key contains `gamesPrivate`.
  - "nothing native is left in the online store": `Object.keys(store.state.online)` has none of the removed state keys, and `store._actions` has none of `online/CREATE_GAME`, `online/JOIN_GAME`, `online/MAKE_REQUEST`, `online/WITHDRAW_REQUEST`, `online/ACCEPT_REQUEST`, `online/DECLINE_REQUEST`, `online/REMOVE_GAME`, `online/LISTEN_PRIVATE_GAMES`.
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Delete and trim what inventory section B lists.** Keep `isRefusal`/`REFUSALS`, `emptyTPS`, `getStartingTPS`, `SEND_COMPLETED_PLY`, `LISTEN_PUBLIC_GAMES`, `USER_EXISTS`, and `APPLY_REMOTE`'s shortened-main-line logic. `SEND_PLY` and `RESIGN` keep only their takBot branch.
- [ ] **Step 4: Remove every native key** from `ONLINE_CONFIG`, `jsonConfig` and `gameConverter` (`src/utilities.js`): `isOpen`, `isPrivate`, `players`, `playerSeat`, `reservedFor`. Add nothing that recognises or converts an old native game.
- [ ] **Step 5: Run** `yarn lint`, the unit tests, every `e2e-online` spec, and `tests/e2e/url-compat.spec.js`. Expected: all pass. `grep -rn "isPrivate\|gamesPrivate\|insertPly\"\|playerGames\|onlineConfig" src` finds only local `insertPly` methods of `Game`.
- [ ] **Step 6: Commit** — "Remove PTN Ninja's own online games from the store".

### Task 4: Remove the native play server

**Files:**

- Modify: `functions/index.js`, `functions/lib/handlers.js`, `functions/lib/identity.js`, `firestore.rules`, `firestore.indexes.json`
- Delete: `functions/lib/games.js`, `functions/lib/ply.js`, `functions/test/games.test.js`
- Modify: `functions/test/handlers.test.js`, `functions/test/identity.test.js`, `functions/test/rules.test.js`, `functions/test/smoke.test.js`
- Read: inventory section A and traps 1 to 4

**Interfaces:**

- Produces: `isRegistered(context)` lives in `functions/lib/identity.js` (moved, same behaviour). `functions/index.js` exports exactly: `short`, `urlCleanup`, `png`, `gif`, `discordAuth`, `discordDisconnect`, `claimName`, `deleteGameSubcollections`, `accountcleanup`.
- Produces: `linkDiscord` no longer reads games; the reason `"Discord account has games"` no longer exists.

- [ ] **Step 1: Write the failing tests.**
  - `smoke.test.js`: "only the kept functions are exported" — `Object.keys(require("../index")).sort()` equals the nine names above, sorted.
  - `rules.test.js`: "gamesPublic: nobody can write, its creator included"; "gamesPrivate: nothing can be read or written" (get, list, create by an owner-shaped account all fail).
  - `identity.test.js`: replace the two native-seat cases with "an account that played native games connects Discord like any other".
- [ ] **Step 2: Run** `cd functions && npm test`. Expected: the new tests FAIL.
- [ ] **Step 3: Move `isRegistered` into `identity.js`**, then delete what section A lists: the eight exports and `deletePrivateGameSubcollections`; the handlers and their helpers in `handlers.js` (keeping `app`, `db`, `deleteUserData`); `games.js`; `ply.js`; `GAME_COLLECTIONS`, `gamesOf`, `invitationsOf` and their uses in `linkDiscord`. Remove the `messaging` import if nothing uses it.
- [ ] **Step 4: Rules.** Delete `canReadPrivate`, `privateGame()`, `canDeleteOpenGame`, `isMirrored()` and the `gamesPrivate` block; `gamesPublic` and `staging_gamesPublic` get `allow write: if false`.
- [ ] **Step 5: Indexes.** Delete the `config.isOpen` and `config.players` composites for `gamesPublic`, `staging_gamesPublic` and `gamesPrivate`. Keep the rest.
- [ ] **Step 6: Trim the tests** as section D lists for `functions/test/`, and also delete `error["Discord account has games"]` from `src/i18n/en-us/index.js`.
- [ ] **Step 7: Run** `cd functions && npm test` and `tests/e2e-online/{discord,play-discord,takbot}.spec.js`. Expected: all pass.
- [ ] **Step 8: Commit** — "Remove the native play server". Body: "Before this is pushed, the functions it drops must be deleted from the project by hand: see the plan's Rollout."

---

## Part B — No guests

### Task 5: Let anyone read what is public

**Files:**

- Modify: `firestore.rules`, `functions/test/rules.test.js`

**Interfaces:**

- Produces: signed out, `get` and `list` succeed on `gamesPublic`, `chat`, `profiles` and their `staging_` twins; `get` succeeds on `gamesPublic/{id}/branches/root` (and twin) and on `names/{name}`.

- [ ] **Step 1: Write the failing tests** in `rules.test.js`, using `noAuth()`:
  - "public games, their root branch, chat and profiles can be read signed out" — each of the reads above succeeds, for both prefixes;
  - "a name can be looked up signed out; names can't be listed" — `get` succeeds, `list` fails;
  - "signed out, nothing can be written" — create, update and delete fail on `gamesPublic`, `chat`, `profiles`, `names`, `requests`, `users/x`, both prefixes where they exist;
  - "signed out, private data stays closed" — `get` fails on `users/x`, `requests/x`, `discordLinks/x`; `list` fails on `requests`.
    Flip the six existing tests the inventory lists under "To flip if public reads open" (1e) to match, and keep the six under "To keep".
- [ ] **Step 2: Run** `cd functions && npm test`. Expected: the new tests FAIL.
- [ ] **Step 3: Change the rules.** `canReadPublic()` returns `true`. `profiles` and `staging_profiles`: `allow read: if true`. `names`: `allow get: if true`. Nothing else changes.
- [ ] **Step 4: Run** `cd functions && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** — "Let anyone read public games, chat and profiles".

### Task 6: Make an account from Sign in with Discord

**Files:**

- Modify: `functions/lib/identity.js`, `functions/index.js` (only if `discordAuth`'s wrapper rejects unauthenticated calls)
- Test: `functions/test/identity.test.js`
- Read: inventory 1b "Server"

**Interfaces:**

- Consumes: `discordAuthHandler(data, context, deps)`, `linkDiscord`.
- Produces: `discordAuthHandler` with `context.auth` absent → exchanges the code as now, then: if a `discordLinks` owner exists for that Discord id, returns `{ status: "signedIn", token }` for the owner's uid; otherwise creates an Auth user through `deps.auth.createUser({})`, makes it the owner exactly as the guest path did (link, claims, name settled), and returns `{ status: "signedIn", token }` for the new uid. With `context.auth` present: unchanged (`"connected"`). The guest branch (`isGuest`, a caller's uid becoming the account) is deleted, with its tests.

- [ ] **Step 1: Write the failing tests:**
  - "signed out, a new Discord user gets a new account" — one `createUser` call; `discordLinks/<id>` owned by the new uid; claims carry `discordId`; status `signedIn`; the token is for the new uid.
  - "signed out, a returning Discord user gets their account" — no `createUser`; token for the existing owner.
  - "signed out, a bad code makes no account" — the exchange fails; no `createUser`, no `discordLinks` write.
  - "two signed-out sign-ins at once for one Discord id end in one account" — run both; exactly one owner; the loser's created user is deleted.
- [ ] **Step 2: Run** `cd functions && npm test`. Expected: FAIL with "Not signed in".
- [ ] **Step 3: Implement.** `requireUid` is no longer called first in `discordAuthHandler`; the code exchange comes before any account is made. The owner record is claimed in the same transaction `linkDiscord` already uses, so the race has one winner; a loser deletes the user it created and signs in to the winner's.
- [ ] **Step 4: Run** `cd functions && npm test`. Expected: PASS. `grep -n "isGuest\|anonymous" functions/lib/identity.js` finds nothing.
- [ ] **Step 5: Commit** — "Make an account when someone signs in with Discord signed out".

### Task 7: Ask "is anyone signed in?" everywhere

The interface stops caring whether a user is a guest, while the app still signs guests in. After this task a guest is treated exactly as signed out; Task 8 then removes the guest and the last `isAnonymous` check with it.

**Files:**

- Modify: `src/store/online/getters.js`, `src/mixins/account.js`, `src/dialogs/{Account,ChooseName,LogIn,LoadOnline}.vue`, `src/layouts/Main.vue`, `src/components/general/AccountBtn.vue`, `src/components/controls/{GameSelector,GameTable}.vue`, `src/components/drawers/DiscordChat.vue`, `src/components/settings/SettingsAccount.vue`, `src/i18n/en-us/index.js`
- Test: `tests/e2e-online/discord.spec.js`
- Read: inventory 1b and 1c

**Interfaces:**

- Produces: getter `online/isSignedIn` — `true` when `state.user` exists and is not anonymous. Getter `online/isKnown` — `state.initialized`. Every component that read `user.isAnonymous` or `user &&` reads these instead.
- Produces: `mayBeDiscordPlayer` is `true` while `!isKnown`, and `false` once known and not signed in.

- [ ] **Step 1: Write the failing tests** in `discord.spec.js` (still entering as a guest, which now must look signed out):
  - "signed out, a spectator of a Discord game sees analysis" — `game/hidesAnalysis` is false once `isKnown`;
  - "signed out, a locked game offers Sign in with Discord" and "signed out, the chat shows its sign-in line";
  - "signed out, opening Account or Choose a name leads to Log In";
  - "signed out, the Discord list opens on Ongoing and has no Mine".
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Add the two getters and replace every check** the inventory lists in 1b (outside native code, now gone) and the "Silently wrong" list in 1c. Mine is shown only when `user.discordId`. `error["Not signed in"]` now reads "Sign in to do that." Delete `warning.logIn`, `confirm.logIn*` and "Guest" if nothing uses them.
- [ ] **Step 4: Run** `yarn lint` and every `e2e-online` spec. Expected: PASS.
- [ ] **Step 5: Commit** — "Treat a guest as signed out".

### Task 8: Stop signing anyone in

**Files:**

- Modify: `src/store/online/actions.js`, `src/store/online/mutations.js`, `src/store/game/actions.js`, `tests/e2e-online/helpers.js`, every spec that calls `signInAsGuest`
- Test: `tests/e2e-online/{discord,register,takbot,chat,store}.spec.js`
- Read: inventory 1a, 1c "Throws or fails", 1e

**Interfaces:**

- Produces: no `ANONYMOUS` action and no `signInAnonymously` call. `INIT`, given an anonymous session by Firebase, calls `auth.signOut()` and waits for the signed-out state before resolving. Getter `isSignedIn` becomes `!!state.user`. `INIT`'s signed-out branch commits `SET_USER(null)` then `INIT`. `LOG_OUT` signs out and commits `SET_USER(null)`. `state.user` is `null` or an account. `user.isAnonymous` is no longer stored.
- Produces: `INIT` and `game/SET_GAME` follow the current mirrored game whether or not anyone is signed in.
- Produces: `REGISTER` uses `auth.createUserWithEmailAndPassword`. `DISCORD_FINISH` calls `discordAuth` with or without a current user.
- Produces: helpers — `openApp(page, path?)` waits for `state.online.initialized` only; `signInAsGuest` is deleted; `signIn`, `connectDiscord`, `signInWithToken` unchanged in what they return.

- [ ] **Step 1: Write the failing tests:**
  - `store.spec.js`: "a guest session from before is signed out at start-up" — sign in anonymously through the emulator's SDK before the app loads; after load `user` is null and `currentUser` is null, and `user` was never non-null.
  - `store.spec.js`: "nobody is signed in until they choose to be" — after load, `initialized` is true, `user` is null, `firebase.auth().currentUser` is null.
  - `takbot.spec.js`: "signed out, a Discord game opened by its link is followed, with its chat" — open `/g/<id>`; a move seeded afterwards appears; a chat message seeded afterwards appears.
  - `takbot.spec.js`: "before the app knows who is signed in, nothing says signed out" — hold the auth emulator's reply, assert no sign-in line or button is in the DOM, release it.
  - `discord.spec.js`: "signed out, Sign in with Discord makes an account and returns to where they were going"; "signed out, a returning Discord user lands in their account, not a new one" (uid equals the first sign-in's).
  - `register.spec.js`: "signing up with email makes an account" — no assertion about a kept uid.
  - `discord.spec.js`: "logging out leaves nobody signed in".
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement the interfaces above.** Guard `REFRESH_USER`, `UPDATE_ACCOUNT`, `VERIFY`, `ADD_PASSWORD` and `REQUEST` to reject with `"Not signed in"` when there is no user. `RECOVER_EMAIL` works signed out (it acts on the link's code).
- [ ] **Step 4: Update the helpers and the specs.** Every `signInAsGuest(page)` becomes `openApp(page)`. Tests whose subject was the guest (inventory 1e, "Tests whose subject is the guest") are rewritten as the signed-out case where that still means something, and deleted where it asserted `isAnonymous` or a kept uid.
- [ ] **Step 5: Run** `yarn lint`, the unit tests, and the whole `e2e-online` folder. Expected: PASS. `grep -rn "isAnonymous\|signInAnonymously\|ANONYMOUS" src tests/e2e-online` finds only `INIT`'s one check.
- [ ] **Step 6: Commit** — "Stop signing visitors in as guests".

---

## Part C — The dialog by place

### Task 9: Local and Online tabs, and Local in one view

**Files:**

- Modify: `src/dialogs/AddGame.vue`, `src/store/ui/state.js`, `src/settings/registry.js`, `src/router/routes.js`, `src/layouts/Main.vue`, `src/keymap.js`, `src/store/game/actions.js`, `src/components/controls/ShareButton.vue`, `src/dialogs/EditPTN.vue`, `src/i18n/en-us/index.js`
- Test: Create `tests/e2e/add-game.spec.js`; modify `tests/e2e/{dialog-backdrop,ptn-editor,game-list-dialogs}.spec.js`, `tests/e2e-online/play-discord.spec.js`

**Interfaces:**

- Produces: route `add` is `/add/:tab?/:type?/:filter?` with `tab` ∈ `local | online`. With no `tab`, the dialog opens on `ui.addGameTab`. `type` on `local` is `ptn` (the clipboard editor) or absent; on `online` it is `discord | playtak`, then `filter`, and `new` as the filter means the new-game form.
- Produces: `ui.addGameTab` (`"local"` default) and `ui.onlinePlace` (`"discord"` default), both persisted through `registry.js`, written whenever the tab or switch changes.
- Produces: the dialog's root has class `add-game`; panels `.add-game-local`, `.add-game-online`; rows `.add-clipboard`, `.add-files`.
- Produces: the big button and hotkey L open `add` with no tab; N opens `add { tab: "local" }`; O opens `add { tab: "online", type: "discord" }`; Shift+O opens `add { tab: "online", type: "discord", filter: "new" }`. Old `tab` values `load` and `new` are not kept.

- [ ] **Step 1: Write the failing tests** in `tests/e2e/add-game.spec.js`:
  - "the button opens the dialog on the tab used last, after a reload too" — choose Online, close, reload, press `#fab`: Online is the active tab.
  - "Local shows Clipboard, Files and the new game form together" — all three visible with no further click.
  - "a local game is two clicks from the board" — count the clicks: `#fab`, Create; a new game is current.
  - "pasting a game is two clicks from the board" — `#fab`, `.add-clipboard`.
  - "N opens Local and O opens Online".
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Rebuild `AddGame.vue`'s shell and Local panel.** Tabs `$t("Local")` and `$t("Online")`. Local: the Clipboard and Files rows, then `GameInfo ref="localInfo"` with More and Create in the footer. The Local | Discord toggle is removed. The Online panel in this task holds the existing Discord Game and PlayTak Game rows and the existing Discord form, unchanged in behaviour, so nothing is lost between tasks. Leave a comment-free seam for a later Opponent choice above the form: `GameInfo` stays a child of a wrapper element, not the panel's root.
- [ ] **Step 4: Update every navigation** to the new params (inventory 2d) and `returnTo` in `signInWithDiscord` to `/add/online/discord/new`.
- [ ] **Step 5: Update the tests that open the dialog** (inventory 2g): selectors that found it by the text "Load Game", the route `/add/new/discord`, and "New Game offers Local and Discord, and no Online", which becomes "Online offers Discord's new game form".
- [ ] **Step 6: Run** `yarn lint`, `tests/e2e/{add-game,dialog-backdrop,ptn-editor,game-list-dialogs,add-game-orphan}.spec.js` and `tests/e2e-online/play-discord.spec.js`. Expected: PASS.
- [ ] **Step 7: Commit** — "Lay the Add Game dialog out as Local and Online".

### Task 10: The Online tab's games list

**Files:**

- Create: `src/components/controls/OnlineGames.vue`
- Modify: `src/dialogs/AddGame.vue`, `src/dialogs/LoadOnline.vue` and `src/dialogs/PlayTakGame.vue` (become, or are replaced by, components the tab embeds; the builder's choice), `src/components/general/GameListDialog.vue`, `src/router/routes.js`, `src/utils/seamlessDialogs.js`, `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md`
- Test: `tests/e2e/game-list-dialogs.spec.js`, `tests/e2e-online/{discord,takbot,play-discord}.spec.js`

**Interfaces:**

- Consumes: `ui.onlinePlace`; `GameTable` (props `value`, `filter`, `pickDefault`, `tableView`); `PlayTakGameTable`; the PlayTak fetch actions.
- Produces: `OnlineGames.vue` — props `place` (`"discord" | "playtak"`), `filter`, `tableView`; emits `update:place`, `update:filter`, `update:tableView`, `open(games)`, `new`. Classes: `.online-place` (the switch), `.online-about` (the line), `.online-new` (the button), and the existing `.game-list-tabs`, `.game-list-view`, `.game-table`, `.playtak-type-filter`.
- Produces: i18n `hint.discordGames` = "Casual games played at your own pace in the Tak Discord server. Unrated and untimed, with one chat open to everyone." and `hint.playtakGames` = "Live, timed games on playtak.com, rated or unrated, with separate chats for players and spectators."
- Produces: routes `load-online` and `play-online` redirect to `add { tab: "online", type: "discord", filter }` and `add { tab: "online", type: "discord", filter: "new" }`; `game/…` code that opened the PlayTak dialog opens `add { tab: "online", type: "playtak" }`.

- [ ] **Step 1: Write the failing tests:**
  - `discord.spec.js`: "the Online tab lists Discord games, mine first when I'm connected" — connected, the list opens on Mine; signed out, on Ongoing, and there is no Mine.
  - `game-list-dialogs.spec.js`: "the switch shows PlayTak's games and says what PlayTak is" — `.online-about` has `hint.playtakGames`' text; switching back shows `hint.discordGames`'; the choice survives a reload.
  - `play-discord.spec.js`: "New Game swaps the list for the Discord form, and Back returns" — `.online-new` shows `.discord-game`; Back shows `.game-table`; with PlayTak selected `.online-new` is absent.
  - `takbot.spec.js`: "the old list and play addresses lead to the Online tab" — `/online/recent` ends at `/add/online/discord/recent`; `/online/new/play` at `/add/online/discord/new`.
  - `game-list-dialogs.spec.js`: at 375 px wide, the tabs and the switch stay in place while the list scrolls (their `getBoundingClientRect().top` is unchanged after scrolling the list to its end).
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Build `OnlineGames.vue`** from what `LoadOnline.vue` and `PlayTakGame.vue` show today: header row with the switch, the filter tabs for the chosen place, the table/list view toggle and New Game; the about line; then the list. PlayTak keeps its game ID field, its Past filters, its polling (started when shown, stopped when hidden or switched away) and its load-more. Row selection and OK stay as they are in this task.
- [ ] **Step 4: Put it in the Online panel**, replacing the two rows, with the Discord form shown instead of the list when `filter === "new"`. The dialog grows to the list's size on the Online tab (as `GameListDialog`/`LargeDialog` do today) and stays small on Local. The footer's selected count, Cancel and OK serve the list; More and Create serve the form.
- [ ] **Step 5: Redirect the routes**, remove the dialogs' own routes from `seamlessDialogs.js`, update `usage.md` where it names the old dialogs, and update the remaining tests' openers (inventory 2g).
- [ ] **Step 6: Run** `yarn lint`, `tests/e2e/game-list-dialogs.spec.js`, and `tests/e2e-online/{discord,takbot,play-discord}.spec.js`. Expected: PASS.
- [ ] **Step 7: Commit** — "List Discord and PlayTak games in the Online tab".

### Task 11: A click opens; selecting several

**Files:**

- Modify: `src/components/controls/GameTable.vue`, `src/components/controls/PlayTakGameTable.vue`, `src/components/controls/OnlineGames.vue`, `src/dialogs/AddGame.vue`, `src/icons.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e/game-list-dialogs.spec.js`, `tests/e2e-online/takbot.spec.js`

**Interfaces:**

- Produces: both tables take a `selecting` prop (Boolean) and emit `open(row)` and `select(row)`. Not selecting: a click or Enter on a row emits `open`. Selecting: it emits `select`, and each row shows a checkbox. Ctrl-click or Shift-click on a row, or a press held 500 ms, emits `select` and `update:selecting(true)`; the click that ends a held press emits nothing.
- Produces: `OnlineGames.vue` owns `selecting` and the selection; `.online-select` is the header's toggle button (icon `select_multiple` → `mdi-checkbox-multiple-marked-outline`, hint `$t("Select Several")`); the footer shows `.online-open` labelled `$t("Open n", { n })` only while selecting with at least one row ticked. Unticking the last row, or the toggle, ends selecting. A row for a game already open still can't be picked.
- Produces: PlayTak's game ID field has its own `.playtak-id-open` button and takes several IDs as now; it no longer fills from the rows.
- Produces: i18n "Open n" = "Open {n}" and "Select Several".

- [ ] **Step 1: Write the failing tests:**
  - `takbot.spec.js`: "an online game is two clicks from the board" — `#fab` (Online remembered), one row; the game is current and the dialog is closed.
  - `takbot.spec.js`: "Ctrl-click ticks rows, and Open 2 opens both" — two games added; the later-ticked one is current.
  - `takbot.spec.js`: "a held press starts selecting and doesn't open the game" — dispatch `pointerdown`, wait 600 ms, `pointerup`, `click`: the dialog is still open, the row is ticked, `.online-open` reads "Open 1".
  - `takbot.spec.js`: "unticking the last row leaves selecting" — a following plain click opens that game.
  - `game-list-dialogs.spec.js`: "PlayTak's ID field opens several games by itself" — two IDs typed, `.playtak-id-open`; replaces "…and select into the ID field".
  - `game-list-dialogs.spec.js`: "the select button ticks with taps at 375 px".
- [ ] **Step 2: Run them.** Expected: FAIL.
- [ ] **Step 3: Implement.** One small mixin or helper shared by both tables carries the held-press timer and the swallow-next-click flag, so the two can't drift. Scrolling the list cancels a held press.
- [ ] **Step 4: Run** `yarn lint`, `tests/e2e/game-list-dialogs.spec.js`, `tests/e2e-online/{takbot,discord}.spec.js`. Expected: PASS.
- [ ] **Step 5: Commit** — "Open a listed game with one click, or select several".

### Task 12: Changelog and the whole suite

**Files:**

- Create: `changelog/unreleased/add-game-by-place.json`
- Modify: `changelog/unreleased/takbot-games.json`, `changelog/unreleased/playtak-game-list.json` only where they describe something this plan changed

- [ ] **Step 1: Stop and show the owner the entry.** Proposed, `bump: "minor"`: "The Add Game dialog is split into Local and Online. Local has Clipboard, Files and the new game form in one view; Online lists Discord and PlayTak games, opens one with a click, and remembers where you were." Plus any edit to the two existing entries, shown in full. Commit nothing until it's approved.
- [ ] **Step 2: Run** `yarn changelog:check`, `yarn lint`, the unit tests, `cd functions && npm test`, the whole `e2e-online` folder, and the main e2e suite. Expected: all pass.
- [ ] **Step 3: Check the spec's verification list** line by line, and by hand in the browser at 375 px and 1280 px: each trip in the spec's goal 4, counting clicks.
- [ ] **Step 4: Commit** — "Add the changelog entry for the Add Game dialog".

---

## Rollout (the owner's steps)

1. **Before pushing Part A**, delete the dropped functions from the Firebase project, or CI's deploy stops and the site isn't updated:

   ```bash
   firebase functions:delete createGame joinGame insertPly resign makeRequest withdrawRequest acceptRequest declineRequest deletePrivateGameSubcollections --project ptn-ninja
   ```

   The released app never calls them. The dev site calls them only for native games, which nobody is using.

2. Push `online`. CI deploys the functions, rules and indexes, then the site. Indexes removed from the file stay in the project until deleted in the console; they cost nothing but storage.
3. On the dev site, signed out: open a Discord game by its link and see it update; sign in with Discord; sign out.
4. In the Firebase console, under Authentication → Sign-in method, disable the **Anonymous** provider. The app no longer uses it, and while it's on anyone can still make guest accounts through Firebase's own API.
5. takBot needs no change for this plan.

## Not in this plan

- Open games ("seeks") in takBot and an Open filter on the Discord list: their own design.
- Local bot play and the Opponent choice on the Local form: their own design.
- Playing on PlayTak and linking a PlayTak account; a New Game button for PlayTak.
- Settings sync, puzzles and saved analyses.
- Moving the dev site to its own Firebase project.
