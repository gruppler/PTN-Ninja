# Game Selector rows

Asked for by the owner on 2027-01-01: the Game Selector's options "are too
cluttered and things wrap in a confusing way on narrow screens."

## What is wrong today

A row can show fourteen things: board, unseen badge, source or seat icon,
two player lines with ratings, relative time, komi, opening, size, clock,
up to four option icons, result and a close button. Below 600 px the
details sit beside the names or drop under them depending on each row's
content, so neighbouring rows put the same fact in different places and
differ in height.

## Goals

- Every row is two lines and the same height at every width. Nothing wraps.
- Each fact has one place.
- A row says which game it is at a glance: who, what size, how recent,
  whether something is new.

## Not goals

- Changing the closed selector's own text and buttons.
- Sections or grouping (considered; not chosen).
- Removing the close button (the owner wants it on every row).

## Approaches

The owner saw three directions (fixed slots; sections by what needs you;
a grid of board tiles) and chose fixed slots. Of three refinements he
chose the two-line row showing only the opponent in his own games, with a
close button. Of three placements for time and source (ends of the two
lines; a column of their own; under the close button and on the board) he
chose the ends of the two lines, as chat and mail lists do.

## Design (the owner's choices, 2027-01-01)

```
┌───┐③ ⚫ Boris                      3h  ✕
└───┘  6x6 · komi 2            R-0  (src) ✕
```

- **Board thumbnail**, 44 px, with the unseen-move count (or "!") on its
  top-right corner.
- **Line 1**, one line, cut with an ellipsis, the full text as its `title`:
  - a game I play in: the opponent's name, led by a dot in the colour the
    opponent plays, followed by the opponent's rating when there is one;
  - a game I watch, or one where I hold both seats: "Name vs Name";
  - a local game, or an online one with no player names: its file name.
  - At the line's right end, in a fixed slot: the time since the last move,
    short ("now", "5m", "3h", "2d"), with the full date and time as its
    `title`. Empty when the row has no date.
- **Line 2**, one line, cut with an ellipsis: size · komi · clock, each
  only when it applies. At its right end: the result chip, when the game
  has a result, then the source icon (Discord or PlayTak), when it is an
  online game. PlayTak's icon keeps showing the connection's state as it
  does today.
- **Close button** at the row's far right, on every row, when there is
  more than one game.
- **The current game** keeps the primary colour it has today.

Gone from the row, and still in Game Info: my own name, the seat icon (the
dot replaces it), the opening, and the icons for scratchboard, partial
roads, flat counts and stack counts.

### My calls, to confirm or override

- "vs" joins two names, as the closed selector does.
- Ratings follow each name on a watched game's line ("A 1850 vs B 1720").
- A short relative time is new (`5m`, `3h`, `2d`); the long form stays
  where it is used elsewhere.

### The Add Game lists (the owner's, 2027-01-01)

The Discord list, the PlayTak list and the open-games list use the same row,
so a game looks the same wherever it is listed:

- the same two lines, slots and rules for line 1 (the opponent alone in my
  own games; "Name vs Name" otherwise);
- no close button; a list that has its own button for a row (Join, Cancel)
  puts it where the close button is;
- a list that shows no board today (PlayTak, open games) still shows none:
  the row simply starts at the text;
- an open game's line 1 is its poster's name, and its line 2 the same
  size · komi · clock details; the PlayTak list's game type joins line 2's
  details;
- the lists' table view, where there is one, is unchanged.

## Constraints

- `GameSelectorOption.vue` is shared by `GameTable.vue`,
  `PlayTakGameTable.vue` and `SeekList.vue`; all four places move to the new
  row together, and the tests of those lists are rewritten with it.
- `v-bind="$attrs"` and `v-on="$listeners"` must still reach the `q-item`:
  QSelect's selection, focus and virtual scroll depend on it.
  `virtual-scroll-item-size` follows the new row height.
- `tests/e2e-online/background.spec.js` pins today's layout in detail
  (sizes at 320 and 375 px, text order, no " vs " in online rows, the
  source icon's alignment). Those tests are rewritten for the new layout,
  not loosened: same widths, asserting two lines, equal row heights, no
  overflow, the time and source inside their slots, and a `title` on every
  shortened text.
- Search still covers file names and player names.

## Verification

- At 320, 375 and 1280 px: every row the same height; nothing wraps or
  overflows; nothing under the close button.
- A long player name and a long file name are cut with an ellipsis and
  carry their full text as `title`.
- My game shows the opponent and the opponent's colour; a watched game
  and a both-seats game show both names; a local game its file name.
- The unseen count, result, time and source each sit where the design
  puts them, and are absent without leaving a gap that shifts the others.
- The Discord, PlayTak and open-games lists show the same row, without a
  close button, at 320, 375 and 1280 px.
