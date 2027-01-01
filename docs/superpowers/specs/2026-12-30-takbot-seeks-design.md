# Open Games ("Seeks") in takBot — Design

Status: approved by the owner 2026-12-30, with the section "Another game in
the same thread" added at his request.

This follows `2026-12-20-takbot-discord-design.md` (takBot is the authority for
Discord games; PTN Ninja asks through `requests` documents and reads a
Firestore mirror) and `2026-12-30-add-game-dialog-and-accounts-design.md` (the
Online tab, and no guests). It is built after both.

Items marked **(my call)** were chosen by Claude; the owner should confirm or
override them. Everything else was decided by the owner on 2026-12-30.

## Intent

Today a Discord game needs a named opponent. Someone who just wants a game has
to ask around first. A seek, as early PlayTak called it, lets a player put a
game up for anyone to take, from Discord or from PTN Ninja, and lets anyone
take it from either.

## Goals (done when all of these work)

1. **Post from Discord.** `/tak` with no opponent posts a seek in that
   channel: who is looking, the game's options, and a Join button.
2. **Post from PTN Ninja.** The Discord new-game form's Opponent can be
   **Anyone**. Create then posts the same seek in the home channel.
3. **Join from either.** Pressing Join in Discord, or on the seek's row in PTN
   Ninja, starts the game straight away, exactly as a challenge would have:
   same thread, same first message, same mirror document. There is no accept
   step.
4. **See what's open.** PTN Ninja's Discord list has an **Open** filter
   showing the server's open seeks, live.
5. **Cancel.** The poster can cancel their seek from either place. A seek
   nobody takes expires by itself.
6. **Both sides learn it started.** The joiner lands in the game. The poster
   is pinged in the game's thread, and PTN Ninja, if they have it open, tells
   them who joined with an action to open the game.

7. **Another game with the same opponent, in the same thread.** From a
   finished Discord game, a player can start a new game with different
   settings against the same opponent, in that game's thread, from PTN Ninja
   as `/tak` there already allows in Discord.

## Non-goals

- Rated or timed seeks, rating ranges, or a seek limited to a chosen group.
- Seeks for PlayTak, or across Discord servers.
- A lobby message or channel that lists all seeks in Discord. The seek
  messages in the channel are the list there.
- Choosing among several people who want to join.
- Push notifications for a joined seek (plan 6 covers notifications).

## Anti-goals (a failure even if it "works")

- Two people joining one seek and two games starting, or one of them being
  told they joined when they didn't.
- A seek that can still be joined after its poster cancelled it, after it
  expired, or after takBot restarted and forgot it.
- PTN Ninja creating a game or a seek by writing to Firestore itself. takBot
  stays the only thing that does either.
- A seek that pings a person, or lets its text carry a mention. (It may ping
  one role the server's owner names: see below.)
- Changing what `/tak` with an opponent does.

## What exists today

- **takBot** (`commands/tak.js`): `/tak` requires `opponent` and calls
  `startGame(msg, opponent, params)`, which makes the thread and the game. It
  uses no buttons anywhere; `bot.js` handles only slash commands and
  autocomplete.
- **Requests** (`mirror/requests.js`): `newGame` carries the form's options
  and an opponent's Discord id, and is carried out in `homeChannelId`. It
  checks the claim, the payload, that the account is linked, and server
  membership, with per-account limits.
- **PTN Ninja**: the Discord form (`DiscordOpponent.vue` and the fields around
  it) requires an opponent; the Discord list has Mine, Ongoing and Recent.
  The old "open games" list belonged to PTN Ninja's own play server and is
  removed by the dialog plan.

## Approaches

1. **A message with a Join button, one per seek (chosen).** Each seek is its
   own message where it was posted. It reads naturally in a channel, needs no
   new place in Discord, and the button works for people who never open PTN
   Ninja. Costs takBot its first buttons and a small store of open seeks.
2. **One pinned lobby message, edited as seeks come and go.** Tidy, but a
   single message is a point of contention for edits, has a length limit, and
   nobody is told when a new seek appears.
3. **Seeks only in PTN Ninja, with takBot starting the game on join.** The
   least takBot work, but people in Discord could neither see nor take them,
   which is half the point.

## Decisions

### A seek

- It has the same options as a challenge: size, komi, the poster's colour
  (white, black or random), opening, start position, piece counts, reminder
  interval, theme and display options, no-scratch-board, blind.
- **One open seek per person per server (my call).** Posting a second is
  refused, with a link to the first.
- **It expires after 7 days (my call).**
- It is posted without pinging any person. Names in it are plain text.
- **It may ping one role (the owner's, 2027-01-01).** With `seekPingRole` set
  to a role's id, the post that announces a seek ends with that role's
  mention, at most once per poster per hour per server, and never for the
  server's everyone role. Nothing said later about the seek pings it. Left
  unset, nobody is pinged.
- The poster can't join their own; a game against yourself is still made by
  naming yourself as the opponent. A bot can't join.

### In Discord

- `opponent` becomes optional on `/tak`. With one, nothing changes. Without,
  the checks a challenge runs on its options run first, so a seek can't be
  posted that couldn't be started.
- The seek message says who is looking and lists the options that differ from
  the defaults, in the wording `/tak`'s own start message uses. It has two
  buttons: **Join**, and **Cancel**, which only the poster may use (anyone
  else pressing it is told so, privately).
- Join starts the game as `startGame` does for a challenge, with the poster as
  the one who made it and the joiner as the opponent. The seek message is
  then edited to say who is playing and link the game's thread, and loses its
  buttons.
- Cancel and expiry edit the message to say so and remove the buttons.
- The first Join wins. Anyone else pressing is told, privately, that the game
  was taken.
- Open seeks are kept on disk beside takBot's other data, so a restart loses
  none and the buttons on old messages keep working. Expiry is checked at
  start-up and on a timer. A seek whose message was deleted in Discord is
  dropped.
- **A seek can be posted only where joining it will make a new thread (my
  call):** an ordinary text channel, as the home channel is. In a thread, or
  in one of the old channels that holds a single game, `/tak` without an
  opponent is refused with a line saying where to post it. That way no other
  game can take the seek's place before someone joins, and a seek can't
  outlive the thread it was posted in.

### The mirror and requests

- Open seeks are mirrored to `<prefix>seeks/{seek id}`, written only by
  takBot: the poster's Discord id, name and avatar; the options; where its
  message is; when it was posted and when it expires. A cancelled or expired seek's document is deleted at once. A
  joined one is kept for an hour, marked joined with the game and who joined,
  so the poster's PTN Ninja can say so, and is then deleted **(my call)**.
  The Open list shows only open ones. Anyone may read it; no client may write it.
- `newGame` with no opponent posts a seek. Its result carries the seek's id.
- Two new request types: `joinSeek` and `cancelSeek`, each naming a seek. They
  pass the same checks as other requests (claim, linked account, server
  membership, limits). `joinSeek`'s result carries the new game's id, as
  `newGame`'s does for a challenge.
- New refusals, each with its own wording in PTN Ninja: the seek is gone; you
  already have one open; it's your own.
- Seeks work in Discord with mirroring off. A `seeks` switch in `mirror.json`
  (default on) turns off only the mirroring of seeks and the three requests
  **(my call)**.
- **A seek for a blind game is not mirrored (my call).** A blind game is
  hidden from the mirror while it's played, so PTN Ninja could neither open
  nor play it. Such a seek is posted and joined in Discord only, and the
  form's Anyone can't be combined with blind.
- **A seek is mirrored only from a channel everyone in the server can view,
  and `joinSeek` also checks that the joiner can view it (my call).** A seek
  posted in a restricted channel stays within that channel.

### In PTN Ninja

- **Opponent** gets **Anyone** as its first choice, selected by default when
  the form opens with no opponent remembered **(my call)**. With it, Create
  posts the seek and the dialog moves to the Open filter, where the new seek
  shows as the viewer's own.
- **Open** sits between Mine and Ongoing in the Discord list's filters. Each
  row shows the poster, the options and how long ago it was posted. The
  viewer's own seeks come first.
- A seek's row has a **Join** button rather than opening on a click, and Join
  asks once to confirm ("Start a game with …?"), because a started game can't
  be taken back **(my call)**. The viewer's own seek has **Cancel** instead.
  Rows of seeks can't be multi-selected.
- Signed out, or with no Discord connected, the button is the usual Sign in
  with Discord.
- After joining, the game opens as one made from the form does.
- When someone joins the viewer's seek while PTN Ninja is open, a notice says
  who, with an action to open the game. The game also appears under Mine.

### Another game in the same thread

- **Rematch already does the simple case.** From a finished Discord game, PTN
  Ninja's Rematch (in the share menu, and the notice when a game ends) asks
  takBot for the same settings with seats swapped, in the same thread. That
  stays as it is.
- **New: different settings.** Beside Rematch, a finished Discord game offers
  **New Game**, to a player of it. It opens the Discord new-game form with the
  opponent set to the other player and fixed, and the finished game's options
  filled in to change.
- Create sends `newGame` naming the finished game. takBot carries it out in
  that game's thread, as `/tak` typed there would be, when the asker played
  the finished game, the opponent is its other player, the thread still
  exists and no game is running in it.
- **If the thread is gone, the game starts in the home channel as any new
  game does (my call).** takBot deletes a finished game's thread after a
  while, and the request shouldn't fail for that.
- If another game has started there meanwhile, the request is refused with
  the existing "game in progress" reason.
- The earlier game's chat then goes read-only and points to the new one, as
  the chat design already does for a rematch.

### Order and release

- Built after the dialog plan, in two parts: takBot (the command, buttons,
  store, mirror and requests), then PTN Ninja (rules, the form, the Open
  filter). takBot's part is usable by itself in Discord.
- One changelog entry in PTN Ninja, approved by the owner before it's
  committed. takBot's README and usage text gain the seek.

## Constraints

- takBot: Node 18, CommonJS, discord.js 14; tests under Node 18 only; deploys
  are the owner's. No secret or key file is read by an agent.
- PTN Ninja: `CLAUDE.md`'s rules (Vuex only for a `Game`; i18n in category,
  alphabetical; changelog with the change; prettier).
- Requests keep their shape: `type, uid, discordId, gameId, payload,
createdAt, status`.
- A button press must be answered within Discord's three seconds; starting a
  game takes longer, so the press is acknowledged first.

## Verification

- takBot unit tests: a seek is posted with the right text and buttons; Join
  starts the game with the same parameters a challenge would; two Joins at
  once start one game; Cancel by another member does nothing; expiry and
  restart; the mirror document appears and is deleted; each request type and
  each refusal; `/tak` with an opponent is unchanged.
- Rules tests: `seeks` readable, never writable; the new request types accept
  only their payloads.
- PTN Ninja e2e: posting a seek from the form; the Open filter updating live;
  joining with its confirmation; cancelling; the refusals' wording; the
  notice when one's seek is joined; signed out.
- By hand on staging, with two accounts: post in Discord and join from PTN
  Ninja, then the reverse.

## Left to the builder

- The seek message's exact layout, and whether the game's thread is started
  from the seek message or beside it.
- The file format of the on-disk store, and the timer's interval.
- Whether the Open filter reuses the games table or has rows of its own.
- Names of the store actions, getters and i18n keys.
