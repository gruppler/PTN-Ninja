# Sharing notes in a Discord game

Asked for by the owner on 2027-01-01, after a question from Boris: a note
sent with a move reaches the other player's PTN, but a note added at any
other time stays on one device, and nothing says which is which.

## How it is today

- A note sent with a move travels with it: into the game's PTN as that
  move's comment, into Discord under the move, and into everyone's Notes.
- Any other note (on an earlier move, added after sending, or on an
  analysis branch) stays on the device that wrote it.

## Goals

- A player chooses which notes the other player and spectators see.
- A shared note reaches every copy of the game: the PTN TakBot keeps,
  PTN Ninja's Notes for everyone who has the game open, and Discord.
- It is always plain which notes are private and which are shared, and
  who wrote a shared one.
- Sharing one note, all of them, or each as it is written.

## Not goals

- Sharing by spectators. Players only (the owner's decision).
- Sharing notes on analysis branches: the game TakBot keeps has only the
  moves played.
- Sharing in PlayTak games.
- Syncing a player's private notes between that player's own devices.

## Anti-goals

- A note reaching the opponent that its writer thought was private. Every
  default is private, and the automatic mode is always visibly on.

## Approaches

1. **Explicit sharing per note, with bulk and automatic modes on top
   (chosen).** Notes are private until shared; one mechanism (share this
   note) serves all three modes.
2. _Sync every note on played moves._ Simplest to explain, and what Boris
   first asked about, but it hands a player's private thinking to the
   opponent during the game.
3. _Shared notes as chat messages only._ No change to the PTN, but the
   note is then not part of the game's record and a downloaded PTN lacks
   it.

## Design

### In PTN Ninja

- **Each note on a played move shows its state**: private or shared, as a
  small icon on the note in the Notes tab. Pressing it shares or unshares
  that note. Notes on analysis branches have no icon.
- **Share all**, in the Notes tab's header: shares every private note on
  played moves, after a confirmation that says how many.
- **Share as I write**, a switch beside it, per game and per device, off
  by default. While on, adding or editing a note on a played move shares
  it at once, and the header shows the switch as on.
- **Editing a shared note** updates it everywhere; **unsharing** or
  deleting it removes it everywhere.
- **Other players' shared notes** appear in my Notes on their moves with
  the writer's name, and can't be edited by me. My own show without my
  name on my screen.
- Available to a signed-in player of the game (either seat), during the
  game and after it ends. Hidden for everyone else.

### In the game's record

- TakBot adds a shared note to that move's comment in the game's PTN,
  attributed: `Name: text` (the owner's decision: shared notes are
  attributed).
- A note sent with a move, as today, counts as shared by the player who
  moved, and is attributed the same way from then on. Comments already in
  older games stay as they are.

### In Discord

- Where TakBot's own post for that move still exists, it edits the post
  to add the note as a quote with the writer's name. An edit notifies
  nobody, which suits a late annotation.
- Where it can't (the move's post is gone or wasn't TakBot's), nothing is
  posted, unless the sharer chooses "also post in the thread", which
  sends one message naming the move.
- Unsharing removes the quote or deletes that message.

### How it travels

- Two new requests to TakBot, in the shape the others have: share (game,
  move, a note id the app makes, text) and unshare (game, move, note id).
  TakBot checks the sender plays in that game, that the move is one of
  the game's, and the text's length, then writes the game once.
- TakBot stays the only writer of the game. PTN Ninja never writes a
  shared note to Firestore itself.

## My calls, to confirm or override

- A shared note is at most 500 characters.
- Bulk sharing is one request per note, sent one after another, so a
  failure part-way leaves the rest private and says so.
- "Share as I write" is remembered per game on this device only.
- Sharing works after the game ends, for as long as TakBot still follows
  the thread.

## Left to the plan

- Where shared notes are kept so that one can be edited or removed later
  (a comment in PTN text has no id): most likely a field on the mirrored
  game that TakBot renders into the PTN.
- Whether TakBot can still find and edit its post for an old move, and
  what it does in threads from before this ships.
- How attributed comments are told apart from a player's typed text that
  happens to start with a name and a colon.

## Verification

- A private note never appears in another signed-in player's Notes, in
  the downloaded PTN from TakBot, or in Discord.
- Sharing one note puts it, attributed, in the opponent's Notes, in the
  PTN and in Discord; editing changes all three; unsharing clears all
  three.
- Share all shares exactly the private notes on played moves.
- With "Share as I write" on, a new note is shared; with it off, it is
  not; the switch is off for a game opened for the first time.
- A spectator sees shared notes and no sharing controls.
- A request to share from someone who isn't a player of that game is
  refused.
