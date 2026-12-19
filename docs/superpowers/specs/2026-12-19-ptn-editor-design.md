# PTN editor with highlighting and collapsible notes

## Intent

Edit PTN is a plain textarea. A game with saved analysis is a wall of text in
it, because notes outweigh the plies many times over, and on a phone that
makes the editor something to avoid. Version 1 had a hand-built highlighting
editor that was dropped for browser and performance trouble.

The editor should show the moves at a glance, in the colours the PTN panel
uses, with analysis out of the way until it's wanted. Phones are the hard case
and the one to design for.

## Goals

- PTN is coloured as it is in the PTN panel, plies in their piece's colour.
- Analysis notes can be hidden without leaving the text, and one note can be
  opened and closed on its own.
- Text size can be changed.
- Undo and redo are a tap away, without a keyboard shortcut.
- A token the parser would reject is marked where it is.
- The page loads nothing of the editor until Edit PTN opens.

## Non-goals

- Editing through the board or the PTN panel instead of text.
- Autocomplete, or anything that needs the board position at the cursor.
- Changing what PTN the parser accepts.

## Anti-goals

- Saving anything other than the full text because part of it was hidden.
- A larger script on first page load.
- Keys typed in the editor reaching the game's shortcuts.

## Approaches

1. **CodeMirror 6, loaded when the dialog opens (picked).** A maintained
   editor that owns the editable surface, selection, phone keyboards and long
   documents. Hiding a range is separate from the text, so a hidden note is
   never lost. Costs about 95 KB compressed, in its own script.
2. **A coloured layer behind the textarea.** No dependency, but colour only:
   nothing can be hidden, and two layers must stay aligned through wrapping
   and zoom, the kind of trouble version 1 had.
3. **No text editor on phones.** Doesn't give highlighting.

Craig picked 1, in stages, after a throwaway build on a preview channel.

## What the throwaway build settled

- CodeMirror 6 builds under Quasar 1's webpack 4 with no extra transpiling.
- Quasar puts every `node_modules` package in the vendor script, even behind
  a dynamic `import()`. The CodeMirror packages must be listed in
  `vendor.remove` in `quasar.conf.js`, as three.js is. With that, the vendor
  script is unchanged and the editor's script is 297 KB (95 KB compressed).
- The shortcut plugin skips only `input` and `textarea`. The editor must be
  in the `prevent` list in `src/boot/shortkey.js`, or Backspace deletes a ply
  of the game behind the dialog.

The spike (`ptn-editor-spike`) is not kept. Its tokenizer and the two fixes
above are the parts worth carrying over.

## Design

### Stage 1: colour, notes, text size

**Editor.** `PTNEditor.vue` keeps its props, events and methods (`value`,
`isNewGame`; `save`, `hasChanges`, `error`; `save()`, `reset()`), so
`EditPTN.vue` changes only for the new menu items. Validation stays
`Game.validate`, run shortly after typing stops rather than on every key.
Autocapitalise, autocorrect and spellcheck are off.

**Tokens.** A tokenizer built from the same patterns as `src/Game/PTN/*.js`:
header tags, line numbers, plies and their parts, evaluation marks, passes
(`--`), results, and notes. Anything else is an invalid token and gets a red
wavy underline.

**Ply colours.** Each ply is drawn like a played ply in the PTN panel: a
filled chip in its piece's colour, its parts in the theme's PTN colours for
that surface (`ptnCount1`, `ptnSpecial2`, and so on). The piece colour follows
the parser's rule: after a line number the first ply is player 1's and the
second player 2's, a pass takes a slot, and on move 1 the colours swap unless
the game's opening is no-swap. With the header hidden, the opening comes from
the game's header text, which the component already holds.

**Other colours.** Line numbers and brackets dimmed; results in the theme's
road, flat and loss colours; notes written by a person (`*`) at full
strength, analysis notes dimmed.

**Notes.** "Hide Analysis Notes" in the ⋮ menu (stored, on by default) draws
each analysis note as `{…}`. A person's `*` notes always show. While it's on,
a note is open only while the cursor is inside it: tapping `{…}` opens it and
puts the cursor in, and moving the cursor out closes it again. `{draw: …}`
notes hide with the analysis notes. _(My call: this gives a way to close one
note without a second control, and "hidden" keeps meaning hidden.)_

**Text size.** A smaller/larger pair of buttons in the dialog footer, five
steps, stored per device. _(My call: buttons rather than pinch, which
CodeMirror doesn't offer and the page's own zoom would fight.)_

**Undo and redo.** Two buttons in the dialog footer for the editor's own
history (not the game's), each disabled when there's nothing to undo or redo.
"Reset" in the ⋮ menu stays, and is itself one undoable step. _(My call on
Reset: today it can't be taken back.)_

**Footer on a phone.** The footer now holds the ⋮ menu, undo/redo, text size,
the error message, Cancel and Save. Where they don't fit on one row, the
error message moves to its own line above the buttons.

### Stage 2: point at the mistake

The parser reports where it stopped: `Game.validate` returns the offset and
length of the item that failed along with the message. The editor underlines
that range and scrolls to it. This catches what the tokenizer can't, such as
an illegal move or a wrong line number.

### Stage 3: phone typing helps

Chosen after stage 1 has been used on a phone. Likely a row of PTN symbols
(`< > + - * ' ? !`) above the keyboard.

## Separate fix: PTN colours too dark on the classic theme

In the classic theme the automatic count (blue) and drops (green) colours
are hard to read on the panel, seen in the editor's header tags. This is in
how `src/utils/ptnColors.js` picks colours for the panel surface, which aims
for a lower contrast (3) than for the players' colours (4.5). It affects the
PTN panel too, so it's fixed there and not in the editor. Cause not yet
investigated.

## Left to the builder

- How the tokenizer is structured, and how the chip look is drawn (mark
  decorations and CSS).
- The debounce time for validation.
- The exact text sizes.
- Unit tests for the tokenizer (ply colour rule, notes, invalid tokens) and
  an e2e test that hidden notes survive a save and that Backspace in the
  editor doesn't delete a ply of the game.

## Changelog

One entry with stage 1, `minor`: the PTN editor colours PTN, hides analysis
notes, and has undo, redo and text size controls.
