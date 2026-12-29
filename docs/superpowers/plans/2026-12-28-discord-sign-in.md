# Discord Sign-in Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A person signs in to PTN Ninja with Discord, or connects Discord to the account they have, and PTN Ninja then lists the takBot games they play in.

**Architecture:** The browser sends the person to Discord (OAuth2, scope `identify`) and Discord sends them back to `/auth/discord` with a code. A callable Cloud Function exchanges the code, ties the Discord id to one PTN Ninja account in a server-only document, puts the id on the account as a custom claim, and returns a custom token when the browser has to change accounts. The client reads the claim from its ID token and queries mirrored games by `config.discordIds`. takBot writes a public profile for each player it mirrors.

**Tech Stack:** Vue 2, Quasar 1, Vuex, Firebase JS SDK v8; Cloud Functions (Node 22, `firebase-functions` 4.9, v1 API, `firebase-admin` 12); Firestore rules; takBot (Node 18, CommonJS).

**Spec:** `docs/superpowers/specs/2026-12-20-takbot-discord-design.md` ("Identity", goals 2 and 3, the profile line under "Data and authority", "Access").

**Repositories:**

- PTN Ninja, worktree `/home/gruppler/Projects/PTN-Ninja-online`, branch `online`: Tasks 1 to 7.
- takBot, worktree `/home/gruppler/Projects/takBot-mirror`, branch `mirror`: Task 8.

## Where this plan sits

1. Game core. Done.
2. Mirror. Done (staging bot and the dev site).
3. **Discord sign-in (this plan).** Goals 2 and 3.
4. Requests: play from PTN Ninja.
5. Chat.
6. Notifications.

Not in this plan, by choice (**my call**, the owner may override):

- Nobody plays a mirrored game from PTN Ninja yet. `online/mySeat` stays 0 for a mirrored game; this plan adds `online/discordSeat` beside it, which plan 4 builds on.
- Playtak games. The same rule (no analysis for the logged-in player of a live game, analysis for a spectator) should hold there; this plan doesn't touch them.
- Nothing reads the public profiles yet. Plan 4's opponent picker and plan 5's chat do.
- Signing in with Discord in a popup. The app is served with `Cross-Origin-Opener-Policy: same-origin`, which cuts a popup off from its opener, so the whole page goes to Discord and comes back.

## Decisions this plan makes (**my call** unless marked as the spec's)

- **One document says who is who.** `discordLinks/{discordId}` = `{ uid, username, displayName, avatar, linkedAt }`. No client can read or write it. A Discord id has at most one document, and the function refuses to give an account a second id, so the tie is one-to-one (spec).
- **The claim.** `{ discordId, discordName }` in the account's custom claims. `discordName` is the Discord username, shown in Account. Claims are replaced as a whole; the app sets no others.
- **The server decides between signing in and connecting**, from who is calling: an anonymous caller is signing in, a registered caller is connecting. The client's wish is never trusted.
- **A new account keeps the guest's uid.** When an anonymous caller's Discord id is new, the guest account they already have becomes their account (its settings sync under `users/{uid}` carries over). The function still returns a custom token for it, so its tokens stop saying `anonymous`.
- **The player name.** PTN Ninja's name is the account's `displayName`, and `names/{lowercased}` proves it (existing design). A new Discord account takes its Discord username as that name if it is free and valid (3 characters or more, none of `"{}`); otherwise it has no name until the person chooses one (spec). The Discord display name is kept on the link and the profile, not as the account's name, because the name is what `names/` and the server's `accountName()` check.
- **Disconnecting** needs another way in: an account with no password can't disconnect (spec). So Account lets a Discord-only account add an email and password.
- **`isAnonymous` comes from the token**, not from `user.isAnonymous`: `signInProvider === "anonymous"`. A guest uid that became a Discord account must not be treated as a guest anywhere.
- **Profiles.** `<prefix>profiles/{discordId}` = `{ name, avatar, connected, updatedAt }`, readable by any signed-in user, writable by no client. takBot writes them for the players of games it mirrors, into its own prefixed collection. The function sets `connected` in every collection named in `PROFILE_COLLECTIONS = ["profiles", "staging_profiles"]`, because accounts are project-wide while the bots are not; the list shrinks to one when dev gets its own Firebase project.
- **Secrets.** The Discord client secret is a Cloud Functions secret, `DISCORD_CLIENT_SECRET`. The client id is public: `DISCORD_CLIENT_ID` in `functions/.env` (committed) and in the app's build environment.

## Global Constraints

- **The Discord client secret is never committed, never logged, and never read by an agent.** Tests never need it: handlers take their Discord calls as an injected dependency.
- **No test contacts Discord.** Functions tests fake the exchange; e2e tests intercept the redirect and the callable.
- **Scope `identify` only.** No email, no guilds.
- **A redirect address is accepted only from the list in `functions/lib/discord.js`.** Exact match, no patterns.
- **No client can write `discordLinks`, `profiles`, or its own claims.**
- **Existing accounts keep working unchanged**: guest, email registration, log in, log out, password reset, email verification. The existing functions tests (91) and `tests/e2e-online` suites still pass.
- Nothing in this plan is run against the production Firebase project, the Discord developer portal or the takBot host by an agent. Those steps are under "Rollout" and are the owner's.
- PTN Ninja project rules (`CLAUDE.md`): Vuex only for reading and changing a `Game`; i18n strings in their category, alphabetical; `npx prettier --write` on changed files; the changelog entry is edited, not `src/changelog.json`.
- takBot: Node 18 (`PATH=~/.nvm/versions/node/v18.20.5/bin:$PATH`), tests never touch real data or Discord, a Discord action never waits on Firebase, the mirror's code is required as `mirror/index`.
- Commit after each task. No `Co-Authored-By` trailer. Do not push.

## Review Focus

1. **The same Discord account, two PTN Ninja accounts.** Connecting a Discord id that another account holds is refused and changes nothing; two calls racing for one id leave exactly one link. (Task 2)
2. **A forged or replayed return.** `/auth/discord` with a `state` that this browser didn't issue, or a second use of one `state`, calls nothing and signs nobody in. (Task 4)
3. **Discord is down, slow, or rejects the code.** The person stays signed in as they were, sees one message, and can try again. No half-made link, claim or name. (Tasks 1, 2, 4)
4. **The username is taken, too short, or has a character names can't have.** The account is made without a name and the person is asked for one; they can't end up holding two names, and a name lost in a race is reported, not silently dropped. (Tasks 2, 5)
5. **A player who hasn't connected Discord.** They are indistinguishable from a spectator, so a scratch-board-off game stays locked for anyone unidentified, and a scratch-board-on game shows them analysis: the players chose to allow exploring. Nothing unlocks on the client's say-so alone that the claim doesn't back. (Task 7)
6. **The daily account cleanup.** A Discord account has no verified email and holds no seat in any game (`config.players` is `[null, null]`), which is exactly what the cleanup deletes after 21 days. It must be left alone. (Task 2)

---

## Document shapes

```
discordLinks/{discordId}            server only
  uid: string
  username: string                  Discord username
  displayName: string               Discord display name (global_name, else username)
  avatar: string | null             Discord avatar hash
  linkedAt: Timestamp

<prefix>profiles/{discordId}        read: signed in; write: no client
  name: string                      display name
  avatar: string | null             full image URL
  connected: boolean                has a PTN Ninja account
  updatedAt: Timestamp
```

Custom claims on a connected account: `{ discordId: string, discordName: string }`.

## File Structure

PTN Ninja:

- `functions/lib/discord.js` (new): the two Discord calls and the redirect list.
- `functions/lib/identity.js` (new): linking, signing in, disconnecting, claiming a name.
- `functions/index.js` (modify): export `discordAuth`, `discordDisconnect`, `claimName`; the cleanup's exemption.
- `functions/lib/handlers.js` (modify): `lookupName` accepts a Discord account.
- `functions/.env` (new), `.gitignore` (modify): the client id.
- `functions/test/discord.test.js`, `functions/test/identity.test.js` (new); `functions/test/rules.test.js` (modify).
- `firestore.rules`, `firestore.indexes.json` (modify).
- `src/store/online/{actions,mutations,getters,state}.js` (modify): the user's claims, the Discord actions, My Games.
- `src/pages/DiscordAuth.vue` (new), `src/router/routes.js` (modify): the return page.
- `src/dialogs/LogIn.vue`, `src/dialogs/Account.vue` (modify), `src/dialogs/ChooseName.vue` (new).
- `src/components/controls/GameTable.vue` (modify): Mine.
- `src/Game/online.js`, `src/store/game/getters.js`, `src/layouts/Main.vue` (modify): who is locked out, who sees analysis.
- `quasar.conf.js` (modify): pass `DISCORD_CLIENT_ID` to the build.
- `tests/e2e-online/discord.spec.js` (new), `tests/e2e-online/helpers.js` (modify).
- `changelog/unreleased/takbot-games.json` (modify).

takBot:

- `mirror/profiles.js` (new), `mirror/index.js`, `mirror/store.js` (modify), `test/mirror-profiles.test.js` (new), `README.md` (modify).

---

### Task 1: Ask Discord who this is

**Files:**

- Create: `functions/lib/discord.js`, `functions/test/discord.test.js`

**Interfaces:**

- Produces:

  - `REDIRECTS: string[]` = `https://ptn.ninja/auth/discord`, `https://ptn-ninja.web.app/auth/discord`, `https://ptn-ninja-staging.web.app/auth/discord`, `https://ptn-ninja-dev.web.app/auth/discord`, `http://localhost:8081/auth/discord`, `http://localhost:8082/auth/discord`.
  - `isAllowedRedirect(uri: string): boolean`: exact membership.
  - `identify({ code, redirectUri, clientId, clientSecret, fetch }): Promise<{ id, username, displayName, avatar }>`: POSTs `https://discord.com/api/oauth2/token` (form-encoded `client_id`, `client_secret`, `grant_type=authorization_code`, `code`, `redirect_uri`), then GETs `https://discord.com/api/users/@me` with the bearer token. `displayName` is `global_name || username`; `avatar` is the hash or `null`.
  - Throws `DiscordError("rejected")` when the token call answers 400 or 401, and `DiscordError("unavailable")` for any other failure of either call (network error, 5xx, 429, a body with no `id`). `DiscordError` has a `reason` property and never carries the secret or the code in its message.

- [ ] **Step 1: Write the failing tests** in `functions/test/discord.test.js` with a fake `fetch` that records its calls:
  - the token call's URL, method, `Content-Type: application/x-www-form-urlencoded` and the five form fields; the user call's `Authorization: Bearer <access_token>`;
  - `{ id: "42", username: "ann", global_name: "Ann B", avatar: "abc" }` gives `{ id: "42", username: "ann", displayName: "Ann B", avatar: "abc" }`; `global_name: null` gives `displayName: "ann"`;
  - token status 400 and 401 throw `reason: "rejected"`; token 500, token 429, a thrown `fetch`, user 500, and a user body without `id` throw `reason: "unavailable"`;
  - no thrown message contains the secret or the code;
  - `isAllowedRedirect` is true for each of `REDIRECTS` and false for `https://ptn.ninja/auth/discord/`, `https://ptn.ninja.evil.com/auth/discord`, `http://ptn.ninja/auth/discord`, `""` and `undefined`.
- [ ] **Step 2: Run** `cd functions && npm test` and see them fail.
- [ ] **Step 3: Implement** `functions/lib/discord.js`. Node 22 has `fetch`; it is passed in so tests never reach the network.
- [ ] **Step 4: Run** `npm test`: all pass.
- [ ] **Step 5: Commit** `Ask Discord who is signing in`.

### Task 2: Tie a Discord account to a PTN Ninja account

**Files:**

- Create: `functions/lib/identity.js`, `functions/test/identity.test.js`, `functions/.env`
- Modify: `functions/index.js`, `functions/lib/handlers.js`, `firestore.rules`, `functions/test/rules.test.js`, `.gitignore`

**Interfaces:**

- Consumes: `identify`, `isAllowedRedirect`, `DiscordError` (Task 1).
- Produces, as handlers `(data, context, deps)` where `deps = { identify, auth, db }` (the admin Auth and Firestore), wrapped for export the way `wrap` does in `handlers.js`:

  - `discordAuthHandler({ code, redirectUri })` returns one of
    - `{ result: "connected", discordName }`: the caller is registered; their account now holds the id.
    - `{ result: "signedIn", token, name: string | null }`: the caller was a guest. `token` is a custom token for the account to switch to; `name` is that account's player name, `null` when it has none yet.
  - `discordDisconnectHandler()` returns `{}`.
  - `claimNameHandler({ name })` returns `{ name }`.
  - Errors are `HttpsError`s whose message is an i18n key under `error`:

    | When                                                                                                                      | code                  | message                     |
    | ------------------------------------------------------------------------------------------------------------------------- | --------------------- | --------------------------- |
    | no caller                                                                                                                 | `unauthenticated`     | `Not signed in`             |
    | `redirectUri` not allowed, or `code` not a non-empty string                                                               | `invalid-argument`    | `Invalid request`           |
    | Discord rejects the code                                                                                                  | `permission-denied`   | `Discord sign-in expired`   |
    | Discord can't be reached                                                                                                  | `unavailable`         | `Discord unavailable`       |
    | a registered caller, and the id is held by an account with a password (or the caller has none, or the holder is disabled) | `failed-precondition` | `Discord linked elsewhere`  |
    | a registered caller, and the id's passwordless holder has an unfinished game or an invitation                             | `failed-precondition` | `Discord account has games` |
    | a registered caller who holds a different id                                                                              | `failed-precondition` | `Discord already connected` |
    | disconnect with no Discord id                                                                                             | `failed-precondition` | `Discord not connected`     |
    | disconnect with no password                                                                                               | `failed-precondition` | `Add a password first`      |
    | `claimName` by a guest, or by an account that has a name                                                                  | `failed-precondition` | `Name already set`          |
    | `claimName` with an invalid name                                                                                          | `invalid-argument`    | `Invalid name`              |
    | `claimName` with a name that's taken                                                                                      | `already-exists`      | `Player exists`             |

  - `isValidName(name)`: trimmed length 3 or more and `/^[^"{}]+$/`.
  - Exports in `functions/index.js`: `discordAuth` (`functions.runWith({ secrets: ["DISCORD_CLIENT_SECRET"] }).https.onCall`, reading `process.env.DISCORD_CLIENT_ID` and `process.env.DISCORD_CLIENT_SECRET`), `discordDisconnect`, `claimName`.

**Behaviour of `discordAuthHandler`** (the link is read and written in one transaction on `discordLinks/{id}`):

| Caller                          | The id's link | Result                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| guest                           | none          | The guest's uid becomes the account: link created, claims set, the username claimed as its name if `isValidName` and free (`names/{lower}` created in the same transaction, then `displayName` set). `signedIn`, token for that uid.                                                                                                     |
| guest                           | uid B         | `signedIn`, token for B. Link's `username`, `displayName`, `avatar` and B's `discordName` claim refreshed. The guest account is left for the cleanup.                                                                                                                                                                                    |
| registered A, no id             | none          | Link created for A, claims set. `connected`.                                                                                                                                                                                                                                                                                             |
| registered A, no id             | uid B ≠ A     | B has a password: `Discord linked elsewhere`, nothing changes. B has none (the account Discord made): the link moves to A, B is noted in `discordMoves` until its claims and sessions are cleared, and B's name is let go unless B has played; refused with `Discord account has games` while B has an unfinished game or an invitation. |
| registered A holding this id    | A             | `connected` (refresh only).                                                                                                                                                                                                                                                                                                              |
| registered A holding another id | any           | `Discord already connected`. Nothing changes.                                                                                                                                                                                                                                                                                            |

"Registered" is `context.auth.token.firebase.sign_in_provider !== "anonymous"`. A link whose account no longer exists (`auth/user-not-found`) is treated as no link and replaced. Each profile collection in `PROFILE_COLLECTIONS` gets `{ name: displayName, avatar: <cdn URL or null>, connected: true, updatedAt }` merged; the avatar URL is `https://cdn.discordapp.com/avatars/<id>/<hash>.png?size=128`.

- [ ] **Step 1: Write the failing tests** in `functions/test/identity.test.js`, against the emulators as `handlers.test.js` does (`makeUser`, `context(uid, { anonymous })`, `adminDb()`), with `identify` faked to return a chosen person or throw a `DiscordError`:
  - one test per row of the table above, asserting the returned value, the `discordLinks` document, the account's `customClaims`, `names/`, `displayName`, and for the "nothing changes" rows that all four are as before;
  - the token of a `signedIn` result verifies for the expected uid (decode its payload; the emulator's tokens are unsigned);
  - a guest whose username is taken, is `"ab"`, or is `'a"b'` gets `name: null`, no `names` document and no `displayName`;
  - two `discordAuthHandler` calls at once for one new id from two guests leave one link, and the loser gets `signedIn` with a token for the winner's uid;
  - a link to a deleted account is replaced;
  - `identify` throwing `rejected` and `unavailable` give the two errors, and nothing is written;
  - a bad `redirectUri` and an empty `code` give `Invalid request` without calling `identify`;
  - `discordDisconnectHandler`: with a password provider it deletes the link, clears the claims and sets `connected: false` on the profiles; without one it throws `Add a password first` and changes nothing; with no id, `Discord not connected`;
  - `claimNameHandler`: a Discord account with no name claims `"Ann"` (creates `names/ann`, sets `displayName`); a taken name, an invalid name, a guest, and an account that already has a name each throw their error and write nothing; two accounts racing for one name leave one owner;
  - `lookupName` (in `handlers.test.js`) finds a Discord account that has claimed a name and still refuses a guest's;
  - the cleanup: export `isInactive(user, limit)` from `functions/index.js` and test that an unverified account idle for 22 days is inactive, and the same account with `customClaims.discordId` is not.
- [ ] **Step 2: Add rules tests** in `functions/test/rules.test.js`: a signed-in client can't get, list, create, update or delete `discordLinks/x`; any signed-in client (a guest too) can get and list `profiles` and `staging_profiles`, and none can write them; a signed-out client can read neither.
- [ ] **Step 3: Run** `npm test` and see them fail.
- [ ] **Step 4: Implement.** `identity.js`; the three exports; in `handlers.js`, `lookupName` accepts `user.providerData.length || (user.customClaims && user.customClaims.discordId)`; in `index.js`, `getInactiveUsers` filters with `isInactive`; in `firestore.rules`, `match /profiles/{id}` and `match /staging_profiles/{id}` with `allow read: if isSignedIn()` and no write (`discordLinks` needs no rule: everything unlisted is denied; the test pins it). `functions/.env` holds `DISCORD_CLIENT_ID=` followed by the id the owner gives at Rollout (leave the value `REPLACE_AT_ROLLOUT` until then); add `!functions/.env` to `.gitignore`, which ignores every `.env`.
- [ ] **Step 5: Run** `npm test`: all pass, the earlier 91 included.
- [ ] **Step 6: Commit** `Tie a Discord account to a PTN Ninja account`.

### Task 3: Know the signed-in person's Discord account

**Files:**

- Modify: `src/store/online/actions.js`, `src/store/online/mutations.js`, `src/store/online/getters.js`, `tests/e2e-online/helpers.js`
- Create: `tests/e2e-online/discord.spec.js`

**Interfaces:**

- Produces:

  - `state.online.user`: the five fields it has, with `isAnonymous` now `signInProvider === "anonymous"`, plus `discordId: string | null`, `discordName: string | null`, `hasPassword: boolean` (`providerData` has `password`).
  - `online/REFRESH_USER`: forces a token refresh (`getIdToken(true)`) and commits the user again. Called after anything that changes claims, the name or the providers.
  - Getter `online/discordSeat`: for the current game, `config.discordIds.indexOf(user.discordId) + 1`, or 0 with no id, no game or no `discordIds`. A game against oneself gives 1.
  - Test helpers: `setDiscord(uid, { id, name })` (Auth emulator `accounts:update` with `customAttributes`, `Bearer owner`, and the `discordLinks` document), `customToken(uid)` (an unsigned JWT; the Auth emulator accepts one), `signInWithToken(page, token)`.

- [ ] **Step 1: Write the failing tests** in `tests/e2e-online/discord.spec.js`:
  - a registered account given a Discord id by `setDiscord`, after `REFRESH_USER`, has `user.discordId` and `user.discordName`, and `isAnonymous: false`;
  - a guest uid given an id and then signed in with `customToken(uid)` has `isAnonymous: false`, `hasPassword: false`, and survives a reload that way;
  - a plain guest still has `isAnonymous: true` and `discordId: null`; a registered email account has `hasPassword: true`;
  - `discordSeat` is 2 in a seeded takBot game whose `config.discordIds` is `["1", "42"]` for the account with id `42`, 0 for a guest, and `mySeat` is 0 for both.
- [ ] **Step 2: Run** them (`yarn emulate`, the dev server on 8082, `cd tests && npx playwright test -c playwright.online.config.js e2e-online/discord.spec.js`) and see them fail.
- [ ] **Step 3: Implement.** In `INIT`'s `onAuthStateChanged`, read `getIdTokenResult()` before committing `SET_USER`; `SET_USER` takes the plain object. Search the client for `isAnonymous` and confirm every use reads the store's user, not `auth.currentUser`.
- [ ] **Step 4: Run** the new spec and `register.spec.js`: all pass.
- [ ] **Step 5: Commit** `Read the account's Discord id from its token`.

### Task 4: Go to Discord and come back

**Files:**

- Create: `src/pages/DiscordAuth.vue`
- Modify: `src/router/routes.js`, `src/store/online/actions.js`, `quasar.conf.js`, `src/i18n/en-us/index.js`, `tests/e2e-online/discord.spec.js`

**Interfaces:**

- Consumes: the callables `discordAuth`, `discordDisconnect` (Task 2); `REFRESH_USER` (Task 3).
- Produces:
  - `online/DISCORD_START({ returnTo })`: makes a random `state` (32 hex characters from `crypto.getRandomValues`), stores `{ state, returnTo }` in `sessionStorage` under `discordAuth`, and sets `window.location` to `https://discord.com/oauth2/authorize?client_id=<DISCORD_CLIENT_ID>&response_type=code&scope=identify&redirect_uri=<origin>/auth/discord&state=<state>`. `returnTo` is a route path inside the app, default `/account`.
  - `online/DISCORD_FINISH({ code, state })`: reads and removes the stored entry; if there is none or its `state` differs, throws `Error("Discord sign-in expired")` without calling anything. Otherwise calls `discordAuth({ code, redirectUri })`; on `signedIn`, `auth.signInWithCustomToken(token)`; then `REFRESH_USER`. Returns `{ result, name, returnTo }`.
  - `online/DISCORD_DISCONNECT`: calls `discordDisconnect`, then `REFRESH_USER`.
  - Route `/auth/discord` → `DiscordAuth.vue`, declared before the catch-all `localGame` route, standing alone like `/auth`.
  - i18n, under `error`: the messages in Task 2's table, each with wording a person can act on (`Discord linked elsewhere`: "That Discord account is connected to another PTN Ninja account. Disconnect it there first."). Under `success`: `discordConnected`, `discordDisconnected`, `discordSignedIn`.

`DiscordAuth.vue` shows a spinner, runs `DISCORD_FINISH` once with the query's `code` and `state`, then replaces the route with `returnTo` (to `/choose-name` first when `name` is `null`: Task 5) and shows the success notice. If Discord sent `error=access_denied`, or the action throws, it shows the error's message and replaces the route with `returnTo`, leaving the person signed in as they were.

- [ ] **Step 1: Write the failing tests** in `discord.spec.js`. Discord is intercepted with `page.route("https://discord.com/oauth2/authorize**", ...)`, which fulfils with a redirect to `/auth/discord?code=<code>&state=<the state from the request URL>`; the callable is intercepted with `page.route("**/discordAuth", ...)`:
  - a guest starts from the Log In dialog's action (dispatch `DISCORD_START` until Task 5 adds the button): the authorize URL carries `scope=identify`, `response_type=code`, this origin's `/auth/discord` and a 32-character `state`; the callable receives the code and the same redirect address; on a `signedIn` answer with `customToken(uid)` for an account prepared with `setDiscord`, the app ends on `returnTo` signed in as that account;
  - a registered account, a `connected` answer: still the same uid, `user.discordId` set after the refresh (the test sets the claim with `setDiscord` before answering);
  - `/auth/discord?code=x&state=forged` opened directly calls nothing, shows `Discord sign-in expired`, and leaves the user as it was; the same for a second visit to a used return address;
  - `/auth/discord?error=access_denied&state=<state>` calls nothing and shows no error beyond a plain "cancelled" notice;
  - the callable answering `Discord linked elsewhere` and `unavailable`: the message is shown, the user is unchanged, and starting again works;
  - `DISCORD_DISCONNECT` calls the callable and the user's `discordId` is `null` after it.
- [ ] **Step 2: Run** and see them fail.
- [ ] **Step 3: Implement.** Add `DISCORD_CLIENT_ID` to the env the build receives in `quasar.conf.js` (beside the Firebase keys), and to `.env.example` if the repo has one.
- [ ] **Step 4: Run** the spec: all pass.
- [ ] **Step 5: Commit** `Sign in with Discord, and come back from it`.

### Task 5: The buttons, and choosing a name

**Files:**

- Create: `src/dialogs/ChooseName.vue`
- Modify: `src/dialogs/LogIn.vue`, `src/dialogs/Account.vue`, `src/router/routes.js`, `src/store/online/actions.js`, `src/i18n/en-us/index.js`, `tests/e2e-online/discord.spec.js`, `changelog/unreleased/takbot-games.json`

**Interfaces:**

- Consumes: `DISCORD_START`, `DISCORD_DISCONNECT`, `REFRESH_USER`, the `claimName` callable.
- Produces:
  - `online/CLAIM_NAME(name)`: calls `claimName`, then `REFRESH_USER`.
  - `online/ADD_PASSWORD({ email, password })`: `linkWithCredential` with an email credential on the current user, then `REFRESH_USER`.
  - Route `/choose-name` → `ChooseName.vue`, a child of `localGame` like `/account`.

What the person sees:

- **Log In dialog:** a "Sign in with Discord" button (the `discord` icon) on both tabs, above the form. It dispatches `DISCORD_START({ returnTo: "/account" })`.
- **Account dialog:** a Discord row. Not connected: "Connect Discord". Connected: the Discord username and "Disconnect", which is disabled with a hint ("Add an email and password first") while `!user.hasPassword`. An account with no password shows email and password fields as "Add an email and password" in place of the change-password fields. The dialog's watcher that sends guests to Log In uses the store's `isAnonymous`.
- **Choose a name:** opens after a Discord sign-in that came back with no name, and whenever a signed-in, non-guest account with no `displayName` opens Account. One field with the existing name rules and the existing "already taken" message; it can't be dismissed into Account without a name, but Log Out is offered.

- [ ] **Step 1: Write the failing tests** in `discord.spec.js`: the button is on both Log In tabs and starts the flow; Account shows Connect for an email account and, after connecting, the username and an enabled Disconnect; a Discord-only account sees Disconnect disabled with the hint, adds an email and password, and can then disconnect and still log in with the password; a sign-in that returns `name: null` lands on Choose a name, a taken name shows the existing message, a free one is saved and Account shows it; a guest opening `/account` still lands on Log In.
- [ ] **Step 2: Run** and see them fail.
- [ ] **Step 3: Implement.** New strings in their categories, alphabetical.
- [ ] **Step 4: Changelog.** Edit `changelog/unreleased/takbot-games.json`'s description to mention signing in with Discord, keeping it short, and add to its `deploy` note that the Discord client secret must be set (`firebase functions:secrets:set DISCORD_CLIENT_SECRET`). Run `yarn changelog:check`. **Show the entry to the owner for approval before committing it** (project rule); commit the code without it if approval is pending.
- [ ] **Step 5: Run** the spec, `register.spec.js` and `yarn lint`.
- [ ] **Step 6: Commit** `Offer Discord in Log In and Account`.

### Task 6: My Discord games

**Files:**

- Modify: `firestore.indexes.json`, `src/store/online/actions.js`, `src/store/online/state.js`, `src/store/online/mutations.js`, `src/components/controls/GameTable.vue`, `tests/e2e-online/discord.spec.js`, `functions/test/rules.test.js`

**Interfaces:**

- Consumes: `user.discordId` (Task 3).
- Produces: `LISTEN_MY_GAMES` adds one query when the user has a Discord id: `<prefix>gamesPublic` where `config.discordIds` array-contains the id, ordered by `updatedAt` descending, with the list's limit, into a new bucket `gamesMineDiscord`. The Mine filter shows its games with the others, an ongoing game before an ended one as today.

- [ ] **Step 1: Write the failing tests**: with two seeded takBot games whose `config.discordIds` include `42` (one ongoing, one ended) and one that doesn't, the account with id `42` sees exactly the first two under Mine, ongoing first, and can open one; a move seeded into the ongoing one reorders nothing wrongly and shows live; a guest and an account without Discord see none of them under Mine; connecting (claim set, then `REFRESH_USER`) makes them appear without a reload, and disconnecting removes them. In `rules.test.js`, the new query is allowed for a signed-in user on `gamesPublic` and `staging_gamesPublic`.
- [ ] **Step 2: Run** and see them fail.
- [ ] **Step 3: Implement.** Indexes: `config.discordIds` CONTAINS with `updatedAt` DESC, for `gamesPublic` and `staging_gamesPublic`. `GameTable.vue`'s second, client-side filter must admit a game by `discordIds` too, and the watcher that restarts the listeners must fire when `discordId` changes, not only `uid`.
- [ ] **Step 4: Run** the spec plus `lists.spec.js` and `takbot.spec.js`.
- [ ] **Step 5: Commit** `List the Discord games you play in under Mine`.

### Task 7: Who may analyze a Discord game

The owner's rule: a player never sees analysis until their game is over; people watching may, unless the game's scratch board is off and they haven't shown who they are.

| Viewer                                             | Scratch board on                                   | Scratch board off                                    |
| -------------------------------------------------- | -------------------------------------------------- | ---------------------------------------------------- |
| Connected to Discord, a player (`discordSeat` > 0) | no analysis until it ends; the scratch board works | locked                                               |
| Connected to Discord, not a player                 | analysis                                           | analysis, not locked                                 |
| Guest, or no Discord connected                     | analysis                                           | locked, with a line offering to sign in with Discord |

"Locked" is what `online/isLocked` means today (no moves on the board, no edits, no analysis, nothing that takes the game elsewhere). Before this task the rule is: locked for everyone when the scratch board is off, analysis for everyone otherwise (commit before this plan).

**Files:**

- Modify: `src/store/online/getters.js`, `src/store/game/getters.js`, `src/layouts/Main.vue`, `src/i18n/en-us/index.js`, `tests/e2e-online/locked.spec.js`, `tests/e2e-online/helpers.js`

**Interfaces:**

- Consumes: `online/discordSeat`, `user.discordId` (Task 3); `DISCORD_START` (Task 4).
- Produces:

  - `online/isLocked`: for an ongoing mirrored game with `scratchboard === false`, true unless the user has a `discordId` and `discordSeat` is 0. Unchanged otherwise. `isLockedConfig(config)` keeps its meaning for a game that isn't the current one (downloads, the stored list): it can't know the viewer, so it stays locked there for everyone.
  - `game/hidesAnalysis`: for an ongoing mirrored game, `isLocked || discordSeat > 0`.
  - In the right drawer, where analysis would be, a locked game shows a guest or an account without Discord one line, `hint.gameLockedSignIn` ("Sign in with Discord to analyze this game."), with a button that dispatches `DISCORD_START({ returnTo: <the current route> })`. A locked player sees nothing there, as today.

- [ ] **Step 1: Write the failing tests** in `locked.spec.js`, one per cell of the table, each asserting `online/isLocked`, `game/hidesAnalysis` and what the page shows (the existing `expectAnalysis` / `expectNoAnalysis`); plus: a spectator connected to Discord can move pieces on the scratch board of a scratch-board-off game and nothing is sent; a player in a scratch-board-on game can use the scratch board and sees no analysis; the sign-in line is shown to a guest and not to a locked player, and its button starts the Discord flow with this route as `returnTo`; connecting as a non-player (claim set, then `REFRESH_USER`) unlocks without a reload, and connecting as a player keeps it locked; every cell shows analysis once the game ends.
- [ ] **Step 2: Run** and see them fail.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `locked.spec.js`, `takbot.spec.js`, `trim.spec.js` and `ended-in-discord.spec.js`.
- [ ] **Step 5: Commit** `Hide analysis from a Discord game's players, not from those watching`.

### Task 8: takBot writes a profile for each player

**Files (takBot):**

- Create: `mirror/profiles.js`, `test/mirror-profiles.test.js`
- Modify: `mirror/store.js`, `mirror/index.js`, `README.md`, `test/firestore/sync.test.js`

**Interfaces:**

- Produces:

  - `store.writeProfile(discordId, { name, avatar })`: merges `{ name, avatar, updatedAt }` into `<prefix>profiles/{discordId}`, never touching `connected`.
  - `profiles.sync({ store, client, onError }, game)`: for each of the game's `player1Id`/`player2Id` (once when they're the same, skipping a missing one), takes the name from the game's file and the avatar from `client.users.fetch(id)` (`displayAvatarURL({ size: 128 })`), and writes the profile only when the pair differs from the last one written for that id in this process. A failed fetch writes the name with `avatar: null` once; a failed write is passed to `onError` and tried again the next time the game syncs.
  - `mirror/index.js` calls it after a game's own write, in the same queued job, so no command waits for it.

- [ ] **Step 1: Write the failing tests** in `test/mirror-profiles.test.js` with a fake store and client: both players written on the first sync; nothing written on the second with the same names and avatars; a changed name or avatar writes again; a game against oneself writes once; an imported game with no ids writes nothing; a failed fetch writes `avatar: null`; a rejected write is reported and retried on the next sync; `connected` is never among the fields written. In `test/firestore/sync.test.js`: a profile lands in `<prefix>profiles`, and a `connected: true` already there survives a later write.
- [ ] **Step 2: Run** `npm test` and `npm run test:firestore` and see them fail.
- [ ] **Step 3: Implement.** README: one line on the profiles collection.
- [ ] **Step 4: Run** both suites: all pass. `npx prettier --write` on changed files.
- [ ] **Step 5: Commit** `Keep a public profile for each player mirrored`.

---

## Rollout (the owner's steps; no agent runs these)

1. **Discord developer portal.** In the application to use (takBot's staging application will do for the dev site; production should use production's), under OAuth2, add the redirect addresses from Task 1's `REDIRECTS` that apply, and copy the client id and client secret.
2. **The client id** goes in three places: `functions/.env` (replace `REPLACE_AT_ROLLOUT`, commit), the local `.env` (`DISCORD_CLIENT_ID=...`), and the `DOTENV` secret of the GitHub `Firebase` environment that CI writes to `.env`.
3. **The client secret:** `firebase functions:secrets:set DISCORD_CLIENT_SECRET --project ptn-ninja`, pasting the secret when asked. It is stored in Secret Manager, not in the repository.
4. **Permissions.** Two grants, both in project `ptn-ninja`:
   - The functions' runtime account must be able to sign custom tokens: `roles/iam.serviceAccountTokenCreator` on `ptn-ninja@appspot.gserviceaccount.com`, granted to that same account. Without it `discordAuth` fails with a signing error on its first real sign-in.
   - The CI account `github-actions@ptn-ninja.iam.gserviceaccount.com` must be able to deploy a function that uses a secret: `roles/secretmanager.admin` (or deploy the functions once by hand instead). Check the exact role against Firebase's documentation when doing this; the failure, if it's wrong, is a clear permission error in the deploy step and nothing is half-deployed.
5. Push `online`: CI deploys the functions, rules, indexes and the dev site. The two new indexes take a few minutes to build; until then Mine shows an index error in the console and no Discord games.
6. Deploy the staging bot (`scripts/deploy.sh staging mirror`) for the profiles.
7. Try it on the dev site: sign in with Discord as a guest; connect Discord to an email account; try to connect the same Discord account to a second account; disconnect; Mine.

One Discord application serves every site in the project for now, since accounts are shared across them. When dev gets its own Firebase project it gets its own application and secret.

## Verification

- `cd functions && npm test`: the new suites and the existing 91.
- `tests/e2e-online`: `discord.spec.js`, and the whole suite once on fresh emulators (it leaves enough games behind to hide rows in the capped lists, so restart the emulators before judging a list test).
- `yarn lint`, `yarn test:unit`, `yarn changelog:check`.
- takBot: `npm test`, `npm run test:firestore`.
- What only the owner's Rollout can show: a real Discord account signing in end to end, the custom token being signed in production, and the secret reaching the function.
