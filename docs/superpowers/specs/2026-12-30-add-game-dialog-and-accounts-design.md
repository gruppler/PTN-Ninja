# Add Game by Place, No Private Games, No Guests — Design

Status: drafted 2026-12-30, awaiting the owner's approval.

This follows `2026-12-20-takbot-discord-design.md`, which already retires PTN
Ninja's own play server in principle. It settles three things that design left
open or decided the other way: how the Add Game dialog is laid out, when the
native online game code goes, and whether a guest account exists.

Items marked **(my call)** were chosen by Claude; the owner should confirm or
override them. Everything else was decided by the owner on 2026-12-30.

## Intent

Getting to a game takes too many clicks, and the dialog is organised by verb
(Load or New) when what a person knows first is _where_ the game is. Online
games are now only Discord's and PlayTak's, so they belong in one place. With
no games of PTN Ninja's own there is nothing left for a guest account to do.

## Goals (done when all of these work)

1. **By place.** The big button opens the dialog in one click, on the tab used
   last: **Local** or **Online**.
2. **Local in one view.** Clipboard and Files are two rows at the top; the new
   game form is right below them. Nothing is chosen first.
3. **Online in one view.** One games list, switched between **Discord** and
   **PlayTak**, with the viewer's own ongoing games first. Opening a game is
   one click on its row. A **New Game** button swaps the list for the form.
4. **Fewer clicks.** From the board: paste or open a file, 2; open an online
   game, 2 (3 today); start a local game, 2 plus the form (3 today); start a
   Discord game, 3 plus the form (4 today).
5. **No private games.** PTN Ninja's own online games, public and private, can
   no longer be created, joined, listed or played, and their code is gone.
6. **No guests.** Nobody is signed in without choosing to be. Watching a
   Discord game, its chat and its players needs no account.
7. **Accounts still work.** Sign in with Discord (which makes the account),
   email and password, connecting and disconnecting Discord, choosing a name:
   all as today.

## Non-goals

- Playing on PlayTak, or linking a PlayTak account (their own design). The
  Online tab offers no New Game for PlayTak until then.
- Settings sync, puzzles and saved analyses (their own designs). They are why
  an email-and-password account still exists.
- A menu or speed dial on the big button. Hover shortcuts on desktop may come
  later.
- Merging Discord and PlayTak games into one mixed list.
- Open games ("seeks") in takBot, and local bot play: each gets its own design.
  This one leaves room for an Open filter on the Discord list and an Opponent
  choice on the Local form.
- Changing what a Discord game or its chat can do.

## Anti-goals (a failure even if it "works")

- A signed-out visitor able to write anything: a game, a move, a chat message,
  a request, a profile.
- Anything readable without an account that is private today: `users/{uid}`,
  a person's requests, account links.
- Breaking local, offline PTN Ninja, or playing a Discord game.
- Deleting data the app still reads, or a production deploy removing a
  function before the client that calls it is gone.
- An existing account (Discord or email) losing its name, link or sign-in.

## What exists today

- **The dialog** (`src/dialogs/AddGame.vue`, route `/add/:tab?/:type?/:filter?`):
  tabs Load Game and New Game. Load lists Clipboard, Files, Discord Game (which
  opens a second dialog, `LoadOnline.vue`, with its filters and table) and
  PlayTak Game (a third, `PlayTakGame.vue`). New has a Local / Discord toggle
  over the form.
- **Native online games**: eight callables (`createGame`, `joinGame`,
  `insertPly`, `resign`, `makeRequest`, `withdrawRequest`, `acceptRequest`,
  `declineRequest`), the `gamesPrivate` collection with its rules, index and
  clean-up trigger, the routes `/p/:id` and `join`, `JoinGame.vue`,
  `OpponentName.vue`, the request menu in `GameplayControls.vue`, the open and
  invited lists, `ui.onlineConfig`, and the store actions and state behind
  them. None of it was ever released.
- **Guests**: the app signs every visitor in anonymously, because the rules
  let only a signed-in account read games, branches, chat, profiles and names.
  About twenty places in the client ask `user.isAnonymous`. A scheduled
  function, `accountcleanup`, deletes idle accounts that hold nothing, guests
  among them.
- **Tests**: seventeen specs under `tests/e2e-online`. Roughly half exercise
  native games (`flow`, `requests`, `send`, `end`, `lists`, `links`, `sync`,
  `store`, `trim`, parts of `locked` and `background`).

## Approaches

For the dialog, three were weighed:

1. **Split by place: Local | Online (chosen).** One click to the dialog, which
   remembers its tab; each tab is complete in one view. Saves a click on every
   online trip and removes two dialogs.
2. **A menu on the big button.** Every trip is exactly two clicks, but the
   button no longer does anything by itself and every trip pays for the menu.
3. **Keep Load | New and merge only the online rows.** The smallest change; it
   saves a dialog hop but keeps the verb choice in front of everything.

For guests, two:

1. **No guest; public data readable by anyone (chosen).** The data is public
   in Discord already, and a guest account costs nothing to get, so the rule
   protects nothing. Removes a sign-in round trip at start and the throwaway
   accounts.
2. **Keep an invisible guest as a read key.** No rules change, but the app
   keeps a second kind of user everywhere for no benefit.

## Decisions

### The dialog

- Tabs **Local** and **Online**. The last one used is remembered (in `ui`
  state, as other preferences are) and is where the button opens.
- **Local**: Clipboard and Files as rows, then the new game form with its
  Create button, always shown.
- **Online**: a Discord / PlayTak switch at the top, remembered too
  **(my call)**. Under it, that place's games in the table the two lists
  already share, with the filters each has today (Discord: Mine, Ongoing,
  Recent; PlayTak: as now, with its game ID field). Mine shows only when the
  account is connected to that place.
- Under the switch, one line says what the chosen place is **(my call)**.
  Discord: "Casual games played at your own pace in the Tak Discord server.
  Unrated and untimed, with one chat open to everyone." PlayTak: "Live, timed
  games on playtak.com, rated or unrated, with separate chats for players and
  spectators."
- **New Game** on the Online tab is a button beside the switch. It swaps the
  list for the Discord form (opponent, seat, options, reminder, flags), with a
  Back control to the list **(my call)**. Signed out or without Discord, the
  form's place holds the sign-in line and button, as now. With PlayTak
  selected the button isn't shown.
- **A click on a row opens that game** and closes the dialog. Opening several
  at once stays possible, as it is in the released PlayTak list:
  - a long press on a row, or a "select several" button in the list's header,
    puts the list in selection mode: every row shows a checkbox, a tap ticks
    or unticks, and an **Open N** button appears. Unticking the last row, or
    the header button again, leaves the mode.
  - with a keyboard, Ctrl-click and Shift-click tick rows the same way.
  - PlayTak's game ID field still takes several IDs and has its own Open
    button; it no longer fills from the rows.
- `LoadOnline.vue` and `PlayTakGame.vue` stop being dialogs of their own; what
  they show moves into the Online tab. Their routes (`load-online`,
  `play-online`, and the PlayTak one) redirect into `/add/online/...`. Links
  that open a game (`/g/:id`) are unchanged.
- Everything keeps working with the keyboard, and the dialog still fits a
  phone: the list scrolls inside it, the tabs and switch stay put.

### Retiring native online games

- Removed from the client: creating and joining a game, `/p/:id`, `join`,
  `JoinGame.vue`, `OpponentName.vue`, the request menu, the open and invited
  lists, `ui.onlineConfig`, and every store action, getter and piece of state
  that only they use. The send path keeps only its Discord branch.
- Removed from the server: the eight callables, `gamesPrivate`'s rules, index
  and clean-up trigger, and the rule that let a creator delete an open public
  game. `gamesPublic` then holds mirrored games only, written only by takBot.
- No backward compatibility is kept for it (the owner's decision): it was
  never released. Old `/p/:id` and `join` links, and a native game left in a
  tester's browser, get no special handling.
- Tests for native games are deleted. Where a native spec is the only cover
  for behaviour mirrored games share (following a game, a locked board,
  background games, ended games), it is rewritten against a mirrored game
  rather than dropped **(my call)**.
- Stored native games on the dev project are left where they are; nothing
  reads them **(my call)**.

### No guests

- The app never signs anyone in by itself. `user` is an account or null.
- Rules: `gamesPublic` and its root branch, `chat`, `profiles` (and their
  `staging_` twins) and `names` become readable by anyone. Every write rule,
  `users/{uid}`, `requests` and `discordLinks` stay exactly as they are.
- A signed-out visitor who presses Sign in with Discord gets what a guest got:
  the account is made or signed in to. The step that used to carry a guest's
  identity over is removed.
- For that, the server makes the account itself when a signed-out visitor
  finishes Discord's sign-in, and signs a returning one in to the account they
  have **(my call)**. Signing up with email makes an account directly.
- Everything that asked "is this a guest?" now asks "is anyone signed in?".
- `accountcleanup` stays exactly as it is (the owner's decision). It deletes
  an account with no verified email, no Discord link, no game seat and no
  activity for 21 days, so the guests that exist clear themselves within three
  weeks, and abandoned unverified sign-ups keep being tidied. No one-off sweep
  is run.

### Order of work

1. Retire native games (client, then server).
2. Remove guests (rules, then client).
3. The dialog by place.

Each is shippable alone, in that order, and each leaves the suite green. The
server-side removals deploy only after the client that called them is gone
from every environment that uses that project **(my call)**: dev and staging
share the Firebase project with production, and production has never had this
client, so the callables can go as soon as dev is updated.

## Constraints

- `CLAUDE.md`: Vuex only for a `Game`; i18n strings in their category,
  alphabetical; a changelog entry with the change; `npx prettier --write`.
- Vue 2, Quasar 1, Vuex 3, Firebase JS SDK v8.
- The released app (`main`) has the Load / New dialog with Clipboard, Files
  and PlayTak, and a Local-only New tab: the dialog change is one people will
  notice, so it brings a changelog entry of its own. Retiring native games and
  guests changes nothing released.
- Built after plan 5 (`2026-12-30-discord-chat.md`), which touches the same
  dialog and store.

## Verification

- Rules tests: signed out, the public collections can be read and nothing can
  be written; `users`, `requests` and `discordLinks` can't be read; a deleted
  callable's name is gone from `functions/index.js`.
- E2E: the click counts in goal 4, counted in a test for each trip; the
  remembered tab and switch survive a reload; a signed-out visitor opens a
  Discord game by link and sees its moves and chat; Sign in with Discord from
  signed-out lands in the account; `/p/x` shows not found.
- The Discord-play and chat suites still pass.
- By hand on the dev site, on a phone and a desktop: each trip in goal 4.

## Left to the builder

- The exact layout of the Online tab's header (switch, filters, New Game).
- Which native specs are rewritten and which deleted, within the rule above.
- Route names and the shape of the redirects.
- Whether `LoadOnline.vue` and `PlayTakGame.vue` survive as components inside
  the tab or are folded into it.
