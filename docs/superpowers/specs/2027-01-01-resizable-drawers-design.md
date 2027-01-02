# Resizable drawers

Asked for by the owner on 2027-01-01: "enable the user to resize the drawers
in desktop mode, like we can in Northern Approach."

## What it is for

The left drawer (PTN) and the right drawer (analysis, notes, chat) are a
fixed 300 px, growing to 400 px on very wide windows. A long line of PTN or
a chat is cramped at that width on a large monitor, and a person who wants
a bigger board can't give the drawers less.

## Goals

- On a desktop-sized window, drag a drawer's inner edge to set its width.
- Each drawer has its own width, remembered on this device.
- Double-click the edge to go back to the automatic width.
- The board always keeps usable room.

## Not goals

- Resizing on a phone, or while a drawer overlays the board.
- Resizing in embeds.
- Keyboard resizing (Northern Approach has none; add it if asked).
- Syncing the widths with an account: a width suits one screen.

## Approaches

1. **Northern Approach's handle, on both drawers (chosen).** A thin strip on
   the drawer's inner edge with Quasar's `v-touch-pan`, a width held locally
   during the drag and saved on release. It is proven there, small, and
   needs no library.
2. _A splitter component around the whole layout._ Would replace Quasar's
   drawers and their overlay, swipe and breakpoint behaviour, which the app
   and its tests lean on.
3. _Width presets in Preferences._ No dragging, but a person can't fit a
   width to their content, and it isn't what was asked.

## Design

- **Handle.** The last child of each `q-drawer` in `src/layouts/Main.vue`:
  6 px wide (4 px on the left drawer, whose list has its 10 px scrollbar
  under it), full height, on the inner edge (the left drawer's right edge,
  the right drawer's left edge), `cursor: col-resize`, above the drawer's
  contents. Rendered only while that drawer is docked beside the board, not
  while it overlays it, so it never competes with swipe-to-close. A hint
  tooltip reads "Drag to resize. Double-click to reset."
- **Dragging.** `v-touch-pan.horizontal.prevent.mouse.preserveCursor`. The
  width at the drag's start plus the pointer's travel (minus it, for the
  right drawer), clamped, drives the drawer's `:width` through a local
  value. On release it is saved and the local value cleared.
- **Limits.** At least 280 px and at most a third of the window's width.
  Where a third is less than 280 (windows up to 839 px) there is nothing to
  choose: no handle, and the automatic width whatever is saved. With both
  drawers open, a drag also stops just short of the width at which they
  would overlay the board.
- **One drag at a time.** With two fingers on both handles, the second is
  ignored until it is lifted.
- **Storage.** Two `ui` settings, `leftDrawerWidth` and `rightDrawerWidth`,
  default `null` (automatic), saved with `ui/SET_UI` on release only and
  registered as never synced. A saved width is clamped again whenever it is
  used, so a width set on a large window can't swamp a small one.
- **Automatic width.** Today's `panelWidth`, unchanged.
- **When drawers overlay the board.** Today's thresholds assume 300 px
  drawers: 1025 px with both open, 600 px with one. They become the open
  drawers' widths plus the room the board is left today: both open, left +
  right + 425; one open, its width + 300, and never less than 600. At the automatic widths these
  are exactly today's numbers.
- **Double-click** clears that drawer's saved width. Where the automatic
  width would make the drawers overlay the board, the widest that doesn't is
  saved instead, so a reset never hides them.
- **The board** already re-fits itself when its space changes; it holds
  still while the space keeps changing and settles after the drag pauses.
- **Embeds** (`src/layouts/Embed.vue`) are untouched.

## Verification

- Dragging each handle changes only that drawer, by the pointer's travel,
  within the limits.
- The width survives a reload; double-click restores the automatic width
  and removes the saved one.
- No handle while a drawer overlays the board, or at phone width.
- A wide saved width on a narrow window is clamped, and the drawers
  overlay sooner rather than squeezing the board.
- With nothing saved, widths and overlay thresholds are exactly today's.
- `tests/e2e/board-resize.spec.js` still passes: one board resize per
  drawer open or close.
- The board ends a drag at the size its space allows.

## Left to the builder

The handle's exact markup and z-index, how "docked" is read from Quasar's
drawer, and where the helper functions live.
