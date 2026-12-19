# PTN Editor (stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Edit PTN textarea with a CodeMirror 6 editor that colours PTN like the PTN panel, hides analysis notes, and has undo, redo and text size controls.

**Architecture:** A pure tokenizer (`src/utils/ptnTokens.js`, no imports, unit-tested in Node) turns the whole text into tokens, plies and notes. A CodeMirror wrapper (`src/components/controls/ptnCodeMirror.js`, its own lazy chunk) draws them as decorations kept in state fields, and hides notes with replace decorations. `PTNEditor.vue` keeps its present props, events and methods and drives the wrapper; `EditPTN.vue` gains the footer controls.

**Tech Stack:** Vue 2, Quasar 1 (webpack 4), Vuex, `@codemirror/state`, `@codemirror/view`, `@codemirror/commands`. No `@codemirror/language`, no `@lezer/*`.

**Spec:** `docs/superpowers/specs/2026-12-19-ptn-editor-design.md` (stage 1 only; stages 2 and 3 and the classic-theme colour fix are not in this plan).

## Global Constraints

- Work in the worktree `/home/gruppler/Projects/PTN-Ninja/.worktrees/ptn-editor`, branch `ptn-editor`. Never `cd` to the main checkout.
- Read `CLAUDE.md` first. Run `npx prettier --write` on every file you change. New i18n strings go in their category in alphabetical order.
- Commit on the branch after each task; never push. No `Co-Authored-By` line in commit messages.
- Never edit `src/changelog.json` or the `package.json` version.
- Vuex pattern: read the game through the store's output, never attach listeners to or mutate a `Game`.
- The save path always writes the full text; nothing hidden is ever dropped.
- CodeMirror must not be in a script the page loads at the start.
- Unit tests: `node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON tests/unit/ptnTokens.test.mjs`.
- e2e tests run against this worktree's dev server on port 8089 (already running; it hot-reloads): `cd tests && BASE_URL=http://localhost:8089 npx playwright test e2e/ptn-editor.spec.js --trace off`. If nothing answers on 8089, start it in the background with `NODE_OPTIONS=--openssl-legacy-provider npx quasar dev -m spa --port 8089` and wait for it. Do not stop a server you didn't start.
- The throwaway spike is at `/tmp/claude-1000/s/128898465441/scratchpad/spike-ptnCodeMirror.js` and `spike.patch` in the same folder: reference only, it used a different structure (StreamLanguage and folding) that this plan does not.

## Review Focus

1. A `{` never closed, or a note spanning several lines: the rest of the text is one note; nothing throws. (Task 1)
2. Several games pasted into New Game: a header tag after moves starts a new game, so ply colours and the opening swap start over. (Task 1)
3. A large game (200,000 characters): tokenizing stays under 200 ms, so typing doesn't stall. (Task 1)
4. Select-all then type, or deleting a selection that spans hidden notes: no console error, and the text is what was typed. (Task 3)
5. Text pasted with `\r\n` line ends saves with `\n` and validates as before. (Task 2)

---

### Task 1: Tokenizer

**Files:**

- Create: `src/utils/ptnTokens.js`
- Test: `tests/unit/ptnTokens.test.mjs`

**Interfaces:**

- Produces: `tokenize(text: string, { openingSwap = true } = {}) => { tokens, plies, notes }`
  - `tokens`: `[{ from, to, type }]` in order, no overlaps, whitespace left out. `type` is one of: `tagBracket`, `tagName`, `tagValue`, `linenum`, `nop`, `count`, `special`, `square`, `direction`, `drops`, `wallSmash`, `evaluation`, `resultRoad`, `resultFlat`, `resultWin`, `resultLoss`, `resultDraw`, `resultDash`, `brace`, `noteMeta`, `note`, `userNote`, `invalid`.
  - `plies`: `[{ from, to, color }]`, `color` 1 or 2; the range covers the ply's parts and an evaluation mark directly after it.
  - `notes`: `[{ from, to, inner: { from, to }, kind }]`; `from`/`to` include the braces (`to` is the text's end when unclosed), `inner` excludes them, `kind` is `"user"`, `"draw"` or `"analysis"`.
- The file has no imports (Node loads it directly in the unit test).

**Rules (mirror `src/Game/PTN/*.js` and `src/Game/base.js:340-480`):**

- Ply: `/^(\d)?([CS])?([a-h][1-8])(?:([<>+-])([1-8]+)?(\*)?)?/i`, parts in order `count special square direction drops wallSmash`. A ply must be followed by whitespace, `{`, an evaluation mark, or the end; otherwise the whole run is `invalid`.
- Evaluation: `/^[?!'"]+/`. Line number: `/^(?:[\d-]+(?:\.+|\/))*\d+\.+/`. Pass: `/^[*.-]+/` → `nop`. Result: `/^(1\/2|[01RF])\s*-\s*(1\/2|[01RF])/`, one token per side (`R`→`resultRoad`, `F`→`resultFlat`, `1`→`resultWin`, `0`→`resultLoss`, `1/2`→`resultDraw`) and `resultDash`. Try result before line number.
- Tag: `[` `Name` `"value"` `]`; the value's string allows `\"`.
- Note: `{` … `}`. An optional prefix `/^(?:@[^"}:]+:)?(?:[0-9]+:)?/` is `noteMeta`. The body is `userNote` when it starts with `*` (after whitespace), else `note`. `kind` is `"user"` for those, `"draw"` when the body starts with `draw:`, else `"analysis"`.
- Anything else: the run up to the next whitespace, `{` or `[` is `invalid`.
- Ply colour: a line number sets the move number (its last number) and clears the slot count. A pass or a ply takes the next slot; slot 1 is player 1, slot 2 player 2; a third ply without a line number starts the next move. The colour is the player, swapped when the opening swaps and the move number is 1 (or no line number has been seen yet). The opening swaps unless a tag `[Opening "no-swap"]` was seen (case-insensitive name) or `openingSwap: false` was passed.
- A tag after any move text starts a new game: move number, slot and opening go back to their starting values (`openingSwap` back to the option).

- [ ] **Step 1: Write the failing tests** in `tests/unit/ptnTokens.test.mjs` (pattern: `tests/unit/inlineMarkdown.test.mjs`). A helper `types(text)` maps tokens to `[text.slice(from, to), type]`.

```js
test("a stack move splits into its parts", () => {
  assert.deepEqual(types("3c4-12*"), [
    ["3", "count"],
    ["c4", "square"],
    ["-", "direction"],
    ["12", "drops"],
    ["*", "wallSmash"],
  ]);
});
test("a placement with a special piece and a mark", () => {
  assert.deepEqual(types("Sb3'"), [
    ["S", "special"],
    ["b3", "square"],
    ["'", "evaluation"],
  ]);
  assert.deepEqual(tokenize("1. a1 Sb3'").plies[1], {
    from: 6,
    to: 10,
    color: 1,
  });
});
test("line numbers, passes and results", () => {
  assert.deepEqual(types("12. -- a1 R-0"), [
    ["12.", "linenum"],
    ["--", "nop"],
    ["a1", "square"],
    ["R", "resultRoad"],
    ["-", "resultDash"],
    ["0", "resultLoss"],
  ]);
  assert.deepEqual(
    types("1/2-1/2").map((t) => t[1]),
    ["resultDraw", "resultDash", "resultDraw"]
  );
});
test("header tags", () => {
  assert.deepEqual(types('[Size "6"]'), [
    ["[", "tagBracket"],
    ["Size", "tagName"],
    ['"6"', "tagValue"],
    ["]", "tagBracket"],
  ]);
});
test("what the parser would reject is invalid", () => {
  assert.deepEqual(types("1. a1 xyz a9 b2"), [
    ["1.", "linenum"],
    ["a1", "square"],
    ["xyz", "invalid"],
    ["a9", "invalid"],
    ["b2", "square"],
  ]);
});
test("ply colours follow the opening swap", () => {
  const colors = (text, options) =>
    tokenize(text, options).plies.map((p) => p.color);
  assert.deepEqual(colors("1. a1 f6 2. c3 d4"), [2, 1, 1, 2]);
  assert.deepEqual(
    colors("1. a1 f6 2. c3 d4", { openingSwap: false }),
    [1, 2, 1, 2]
  );
  assert.deepEqual(colors('[Opening "no-swap"]\n1. a1 f6'), [1, 2]);
  assert.deepEqual(colors("5. -- c3 6. d4"), [2, 1]);
  assert.deepEqual(colors("a1 f6 c3 d4"), [2, 1, 1, 2]);
});
test("a new game's header starts the colours over", () => {
  const text = '[Opening "no-swap"]\n1. a1 f6\n\n[Size "5"]\n1. a1 b1';
  assert.deepEqual(
    tokenize(text).plies.map((p) => p.color),
    [1, 2, 2, 1]
  );
});
test("notes: analysis, a person's, drawn", () => {
  const text =
    "1. a1 {+0.4 pv> f6 c3} f6 {* good} {draw: c3=#8bc34a} {@2:15: hi}";
  const { notes, tokens } = tokenize(text);
  assert.deepEqual(
    notes.map((n) => n.kind),
    ["analysis", "user", "draw", "analysis"]
  );
  assert.deepEqual(notes[0], {
    from: 6,
    to: 23,
    inner: { from: 7, to: 22 },
    kind: "analysis",
  });
  assert.equal(tokens.filter((t) => t.type === "userNote").length, 1);
  assert.equal(
    text.slice(
      ...Object.values(tokens.find((t) => t.type === "noteMeta")).slice(0, 2)
    ),
    "@2:15:"
  );
  // plies inside notes aren't plies
  assert.equal(tokenize(text).plies.length, 2);
});
test("an unclosed note runs to the end, across lines", () => {
  const text = "1. a1 {never\nclosed 2. b2";
  const { notes, plies } = tokenize(text);
  assert.deepEqual(notes, [
    {
      from: 6,
      to: text.length,
      inner: { from: 7, to: text.length },
      kind: "analysis",
    },
  ]);
  assert.equal(plies.length, 1);
});
test("tokens are in order and never overlap", () => {
  const { tokens } = tokenize(
    '[Size "6"]\n\n1. a1 {x} Cb2?! 2. 2b2>11 xyz F-0 }{ ['
  );
  tokens.forEach((t, i) => {
    assert.ok(t.to > t.from);
    if (i) assert.ok(t.from >= tokens[i - 1].to);
  });
});
test("a large game tokenizes quickly", () => {
  const text =
    "1. a1 {+0.4/12 pv> f6 c3 d4 c4 d3 Cd2 1234 nodes} f6 {-0.2 pv> c3 d4}\n".repeat(
      3000
    );
  assert.ok(text.length > 200000);
  const start = performance.now();
  tokenize(text);
  assert.ok(performance.now() - start < 200);
});
```

- [ ] **Step 2: Run the tests and see them fail** (module not found).
- [ ] **Step 3: Implement `tokenize` in `src/utils/ptnTokens.js`** as one pass over the text with sticky regexes (`/y`) or `slice`-free scanning; no per-token substring copies of the remaining text (that is what makes the large case slow).
- [ ] **Step 4: Run the tests and see them pass.**
- [ ] **Step 5: Prettier, then commit** (`Add a PTN tokenizer for the editor`).

---

### Task 2: The editor, coloured

**Files:**

- Create: `src/components/controls/ptnCodeMirror.js`
- Modify: `src/components/controls/PTNEditor.vue` (whole file), `src/boot/shortkey.js` (the `prevent` list), `quasar.conf.js` (`vendor.remove` and the `ThreeStaysLazy` plugin at lines ~79-100), `package.json`/`yarn.lock` (via `yarn add`), `tests/playwright.config.js` (base URL)
- Test: `tests/e2e/ptn-editor.spec.js`

**Interfaces:**

- Consumes: `tokenize` from Task 1.
- Produces, from `ptnCodeMirror.js`:
  `createEditor({ parent, doc, openingSwap, hideNotes, onChange, onSave, onHistory }) => editor`, where `editor` has:
  - `load(text)`: replace the text and clear the undo history
  - `replace(text)`: replace the text as one undoable step
  - `getText()`, `focus()`, `destroy()`
  - `setOpeningSwap(boolean)`
  - `setHideNotes(boolean)` (Task 3 gives it an effect; in this task it only stores the value)
  - `undo()`, `redo()`
  - `onChange(text)` is called on every text change; `onSave()` on Ctrl/Cmd-Enter; `onHistory({ canUndo, canRedo })` whenever either value changes (use `undoDepth`/`redoDepth` from `@codemirror/commands`).
- `PTNEditor.vue` keeps: props `value`, `isNewGame`; events `save`, `hasChanges`, `error`; methods `save()`, `reset()`. It adds event `history` (the `onHistory` payload) and methods `undo()`, `redo()`.

**Decisions:**

- `yarn add @codemirror/state @codemirror/view @codemirror/commands`. `node_modules/tps-ninja` is a symlink to a linked package: if `yarn add` breaks it, restore it with `ln -sfn /home/gruppler/.config/yarn/link/tps-ninja node_modules/tps-ninja`.
- `PTNEditor.vue` loads the wrapper with `import(/* webpackChunkName: "ptn-editor" */ "./ptnCodeMirror")` in `mounted`, and destroys the editor in `beforeDestroy`. The editor object is not reactive data.
- `quasar.conf.js`: add `"[\\\\/]node_modules[\\\\/](@codemirror|@marijn|style-mod|w3c-keyname|crelt)[\\\\/]"` to `vendor.remove` (same escaping as the three.js entry). Extend the existing build check so it also fails when a module under `node_modules/@codemirror/` is in a chunk the page loads at the start; rename the plugin to say what it now checks and keep its three.js behaviour.
- `src/boot/shortkey.js`: add `".ptn-editor *"` to `prevent`, with a comment in the list's existing style.
- Decorations: a `StateField` runs `tokenize(doc, { openingSwap })` when the text or the opening changes and builds one `Decoration.mark` per token with class `ptn-<type>`, and one per ply with class `ptn-ply ptn-ply<color>` wrapping its tokens. Keep the tokenize result in the field so Task 3 reads `notes` from it.
- Extensions: `history()`, `drawSelection()`, `EditorView.lineWrapping`, `defaultKeymap` + `historyKeymap`, `Mod-Enter` → `onSave`, content attributes `autocapitalize="off" autocorrect="off" spellcheck="false"`.
- `openingSwap` passed by `PTNEditor.vue`: `!/\[Opening\s+"no-swap"\]/i.test(this.header)` (the header it holds when tags are hidden; with tags shown the tokenizer reads the tag).
- Validation: `Game.validate(this.header + text, false, this.isNewGame)` 150 ms after the last change, emitting `error` exactly as the present rule does (translated through `error["…"]` when that key exists, `""` when valid). Also run once after load.
- `hasChanges` is emitted on every change, as now. Toggling header tags reloads from the game with `load()`, as now.
- Styles (in `PTNEditor.vue`, class `ptn-editor` on the root, which is the editor's parent `div.ptn-editor.fit`): background `var(--q-color-panel)`; text `var(--q-color-textDark)`, or `textLight` under `body.panelDark`; `"Source Code Pro"` bold, line-height 1.8, padding 16px; the editor fills its parent and scrolls inside it; no focus outline; caret and selection visible on the panel (selection `var(--q-color-primary)` at 40%).
  - `.ptn-ply1`/`.ptn-ply2`: background `var(--q-color-player1|2)`, 1px border of the same colour, border-radius 4px, padding 0 3px, `box-decoration-break: clone`; text `textDark`, or `textLight` under `body.player1Dark` / `body.player2Dark`. Inside them `.ptn-count, .ptn-direction` use `var(--q-color-ptnCount1|2)`, `.ptn-special, .ptn-wallSmash, .ptn-evaluation` use `ptnSpecial1|2`, `.ptn-drops` uses `ptnDrops1|2`.
  - On the panel: `.ptn-tagName` `ptnCountPanel`, `.ptn-tagValue` `ptnDropsPanel`, `.ptn-resultRoad` `ptnRoadPanel`, `.ptn-resultFlat` and `.ptn-resultWin` `ptnFlatPanel`, `.ptn-resultLoss` `ptnLossPanel`; `.ptn-linenum, .ptn-nop, .ptn-tagBracket, .ptn-brace, .ptn-resultDash` opacity 0.55; `.ptn-note, .ptn-noteMeta` opacity 0.55 and normal weight; `.ptn-userNote` normal weight; `.ptn-invalid` `text-decoration: underline wavy $negative`.
- `tests/playwright.config.js`: `baseURL` and `webServer.url` read `process.env.BASE_URL || "http://localhost:8081"`.

- [ ] **Step 1: Write the failing e2e tests** in `tests/e2e/ptn-editor.spec.js`, using `openApp` and `loadPTN` from `tests/e2e/helpers.js` (read how other specs use them) and navigating to `/edit`. The game's text is read with `page.evaluate(() => window.game.ptn)`; the editor is `.ptn-editor .cm-content`.
  - "the editor colours PTN": load `[Size "5"]\n\n1. a1 e5\n2. Cc3 xyz`, open `/edit`; expect `.ptn-ply2` to have text `a1`, `.ptn-ply1` first to have text `e5`, `.ptn-special` text `C`, `.ptn-invalid` text `xyz`, and the footer's `.error-message` not empty.
  - "typing in the editor doesn't reach the game's shortcuts": load `[Size "5"]\n\n1. a1 e5\n2. c3 d4`, open `/edit`, click the end of the text, press Backspace twice, ArrowLeft, Delete; expect the game's `ptn` still to contain `d4` and the editor's text to have changed.
  - "saving writes what was typed": replace the editor's text (select all, type `1. a1 e5\n2. b2`), click Save; expect the game's `ptn` to contain `2. b2` and not `c3`.
  - "pasted Windows line ends are saved as plain ones": dispatch a paste of `1. a1 e5\r\n2. b2 c3` over the selected text, Save; expect `window.game.ptn` to contain `2. b2 c3` and no `\r`.
  - "the editor's script loads only when it opens": before opening `/edit`, no loaded script URL contains `ptn-editor` and `document.querySelector(".cm-editor")` is null; after, the editor exists. (In dev mode chunk names keep `ptn-editor`.)
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement** the wrapper, the component, the shortkey line, the build config and the playwright config per the decisions above.
- [ ] **Step 4: Run the e2e tests and Task 1's unit tests; all pass.** Check the browser console in the test for errors (`page.on("pageerror")` fails the test).
- [ ] **Step 5: Prettier, then commit** (`Edit PTN in an editor that colours it`).

---

### Task 3: Hide analysis notes

**Files:**

- Modify: `src/components/controls/ptnCodeMirror.js`, `src/components/controls/PTNEditor.vue`, `src/dialogs/EditPTN.vue`, `src/store/ui/state.js`, `src/settings/registry.js`
- Test: `tests/e2e/ptn-editor.spec.js`

**Interfaces:**

- Consumes: the tokenize result kept in Task 2's field (`notes`), `editor.setHideNotes(boolean)`.
- Produces: ui state `editHideNotes` (boolean, default `true`), registered in `src/settings/registry.js` next to `ui:editHeader` with the same value it has.

**Decisions:**

- While hiding is on, every note of kind `analysis` or `draw` whose `inner` range is not empty is drawn as `{…}`: a `Decoration.replace` over `inner` with a widget (`span.ptn-fold`, text `…`), provided from a `StateField` and also given to `EditorView.atomicRanges`. A note is left open while the main selection's head is within `inner` (ends included) or the selection overlaps the note.
- Clicking or tapping the widget moves the cursor to `inner.from`, which opens the note. Moving the cursor out closes it. (Handle `mousedown` on the widget and prevent the default so the cursor doesn't first land outside.)
- Notes of kind `user` always show.
- `PTNEditor.vue` passes `this.$store.state.ui.editHideNotes` to `createEditor` and calls `setHideNotes` when it changes.
- `EditPTN.vue`: a ⋮ menu item between the header item and Reset, icon `notes`, label `$t(hideNotes ? "Show Analysis Notes" : "Hide Analysis Notes")` (both strings exist), toggling `editHideNotes` through `ui/SET_UI` like `showHeader` does.
- `.ptn-fold`: opacity 0.55, `cursor: pointer`, padding 0 0.25em.

- [ ] **Step 1: Write the failing e2e tests.** Game: `[Size "5"]\n\n1. a1 {+0.4 pv> e5 c3} e5 {* mine}\n2. c3 {draw: c3=#8bc34a} d4`.
  - "analysis notes are hidden, a person's are not": open `/edit`; `.cm-content` text contains `{…}` twice, contains `* mine`, and doesn't contain `pv>`.
  - "hidden notes are saved": type a space at the very end, Save; `window.game.ptn` contains `{+0.4 pv> e5 c3}` and `{draw: c3=#8bc34a}`.
  - "a note opens while the cursor is in it": click the first `.ptn-fold`; text contains `pv>` and one `{…}`; press Ctrl+End; text has two `{…}` again.
  - "the menu shows and hides them": use the ⋮ menu item `Show Analysis Notes`; no `.ptn-fold`; `Hide Analysis Notes`; two again.
  - "replacing everything over hidden notes": select all, type `1. a1`; editor text is exactly `1. a1`; no `pageerror`.
  - "deleting a selection that spans a hidden note": select from the start to the end of line 1 (Ctrl+Home, Shift+End), Delete; the editor's first line is empty and Save leaves a game whose `ptn` has no `pv>`.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the whole spec and the unit tests; all pass.**
- [ ] **Step 5: Prettier, then commit** (`Hide analysis notes in the PTN editor`).

---

### Task 4: Undo, redo, text size, changelog

**Files:**

- Modify: `src/dialogs/EditPTN.vue`, `src/components/controls/PTNEditor.vue`, `src/store/ui/state.js`, `src/settings/registry.js`, `src/icons.js`, `src/i18n/en-us/index.js`
- Create: `changelog/unreleased/ptn-editor.json`
- Test: `tests/e2e/ptn-editor.spec.js`

**Interfaces:**

- Consumes: `PTNEditor`'s `undo()`, `redo()`, `reset()` and its `history` event `{ canUndo, canRedo }`; `editor.replace(text)`.
- Produces: ui state `editFontSize` (integer 0-4, default 1), registered like `editHeader`.

**Decisions:**

- Text sizes, by `editFontSize`: `[12, 14, 16, 19, 22]` px, applied as `font-size` on `.ptn-editor`.
- Footer order in `EditPTN.vue`: ⋮ menu, undo, redo, smaller, larger, error message (takes the remaining width), Cancel, Save. All four are flat dense icon buttons with a `hint` (see how `src/components/controls/EvalButtons.vue` uses `<hint>`), each with a `data-test` attribute: `undo`, `redo`, `text-smaller`, `text-larger`. Undo and redo are disabled by `canUndo`/`canRedo`; smaller is disabled at 0 and larger at 4.
- Icons in `src/icons.js`, alphabetical: `reset: "mdi-restore"`, `text_larger: "mdi-format-font-size-increase"`, `text_smaller: "mdi-format-font-size-decrease"`. The Reset menu item changes from icon `undo` to `reset`; undo and redo use the existing `undo` and `redo`.
- Strings: `Undo` and `Redo` exist. Add `"Larger Text"` and `"Smaller Text"` in alphabetical order.
- `reset()` uses `editor.replace(original)`, so Undo takes it back.
- The buttons must not take focus from the editor: after each action call `editor.focus()` only on a desktop (`!this.$q.platform.is.mobile`), so a phone's keyboard doesn't pop up from a button tap.
- Narrow screens: below 600px the error message takes a full row above the buttons (footer wraps, error message `order: -1; flex-basis: 100%`), and shows nothing (no empty row) when there's no error.
- `changelog/unreleased/ptn-editor.json` (format in `changelog/unreleased/README.md`), `bump: "minor"`, three `changed`/`added` items in plain language, about 20 words each, no double quotes:

  - added: The PTN editor colours plies, line numbers, notes and results like the PTN panel, and underlines anything that isn't valid PTN.
  - added: Analysis notes are hidden in the PTN editor until you tap one; `Show Analysis Notes` in its menu shows them all.
  - added: The PTN editor has undo, redo and text size buttons.

- [ ] **Step 1: Write the failing e2e tests.**
  - "undo and redo": on open both buttons are disabled; type `x` at the end → undo enabled; click undo → the text is as loaded and redo is enabled; click redo → `x` is back.
  - "reset can be undone": type `x`, use the menu's Reset → text as loaded; click undo → `x` is back.
  - "text size": the editor's computed `font-size` is `14px`; click larger → `16px`; reload the page and open `/edit` → still `16px`; click smaller three times → `12px` and the smaller button is disabled.
  - "the footer fits a phone": at 375×812 with the invalid text `xyz`, the error message's bounding box is above the Save button's and no footer control overflows the dialog's width.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run the whole spec and the unit tests (`yarn test:unit`); all pass.**
- [ ] **Step 5: Prettier (including the JSON), then commit** (`Undo, redo and text size in the PTN editor`).
