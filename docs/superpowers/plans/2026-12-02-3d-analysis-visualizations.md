# 3D Analysis Visualizations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show the engine's suggestions (arrows, counts, suggested placements) and the evaluation bar on the 3D board, and fade suggestions out while pieces are in the hand on every board.

**Architecture:** The rules for which suggestions show move out of `AnalysisOverlay.vue` into a plain shared module. A second plain module turns them into shapes in the scene's coordinates (arcs from stack top to stack top, a head, count badges, small pieces). A three.js module draws those shapes unlit among the pieces and fades them; another draws the evaluation bar as the fill of the unplayed-pieces panel. `BoardScene.vue` computes from the store and hands the scene lists, as it does `squareMarks` and `roadMarks`.

**Tech Stack:** Vue 2.6, Vuex 3, Quasar 1, three.js 0.187 (lazy chunk, only through `$scene3d`), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-02-3d-analysis-visualizations-design.md`

## Global Constraints

- Work only in `/home/gruppler/Projects/PTN-Ninja/.worktrees/analysis-3d` on branch `analysis-3d`. Never write in the main checkout. Never push, merge, deploy or open a PR.
- Do not edit `src/scene3d/glass.js`, `src/scene3d/lights.js`, `src/scene3d/textures.js` or the bump shaders in `materials.js`. Each hook in `scene.js` is bracketed by `// ANALYSIS-3D:` comments.
- No shader compiles when suggestions or the bar change: their meshes exist in the scene from creation (drawing nothing when empty), so `precompile()` compiles their programs.
- Components read the game through the Vuex store; no listener on, or mutation of, a Game object.
- New code and text say "piece", never "stone" (existing names such as `stoneType` in `AnalysisOverlay.vue` stay).
- Commits carry no trailers. Run `npx prettier --write` on every file changed.
- Never edit `src/changelog.json` or the `package.json` version. The changelog entry in Task 2 is committed only with Craig's approval of its wording.
- Tests are Playwright specs under `tests/e2e/`, run from `tests/` with
  `WEBGL_ARGS="--use-angle=gl" npx playwright test -c playwright.worktree.config.js e2e/<spec> --trace off --workers 1 --reporter=list`.
  The local config (git-excluded, not committed) is board-views' with port **8088**. Never use 8081, 8083, 8086 or 8087. Never run `embed-*.spec.js`.
- In the scene, the board lies in x (files) and z (ranks) and y is up; one unit is one square. `FLAT_THICKNESS` 0.1875, `FLAT_SIZE` 0.5, `PIECE_HEIGHT` `{ flat: 0.1875, wall: 0.5, cap: 0.5 }` (`src/scene3d/dimensions.js`).

## Review Focus

1. A suggestion whose squares are not on the board at this size, or whose ply fails to parse: skipped, no throw, the others still show.
2. Suggestions arriving every few hundred milliseconds from a running engine: the same move keeps its mesh and eases to its new strength; nothing blinks or restarts its fade.
3. Board size, board transform (rotate, flip) or layout (upright, sideways) changing while suggestions and the bar show: both land on the right squares and panel.
4. WebGL context lost and restored, and a quality change, with suggestions and the bar showing: they come back; no error.
5. No evaluation for the position (`boardEvalWdl` null) and the embed build (no `analysis` module): no bar, no throw; suggestions still read the embed's source.

Each has a test in the task named beside it: 1 and 2 in Task 3 and 4, 3 and 4 in Task 7, 5 in Task 6 and Task 1.

## Files

| File                                        | Responsibility                                                                                                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `src/utils/suggestions.js` (new)            | Plain. Which suggestions show, their strength and size; whether they are hidden (pieces in hand). Shared by 2D and 3D. |
| `src/components/board/AnalysisOverlay.vue`  | Reads the above; keeps its SVG geometry and lanes. Fades when hidden.                                                  |
| `src/utils/wdlBar.js` (new)                 | Plain. The evaluation bar's segments and marker. Shared by `WdlBar.vue` and 3D.                                        |
| `src/components/WdlBar.vue`                 | Reads the above; unchanged output.                                                                                     |
| `src/scene3d/suggestionShapes.js` (new)     | Plain. Suggestions + stacks → arcs, heads, badges, small pieces in scene coordinates.                                  |
| `src/scene3d/suggestions.js` (new)          | three.js. Draws and fades the shapes.                                                                                  |
| `src/scene3d/evalBar.js` (new)              | three.js. Draws and slides the bar on the panel.                                                                       |
| `src/scene3d/index.js`                      | Exports `suggestionShapes` for tests.                                                                                  |
| `src/scene3d/scene.js`                      | Marked hooks: create, `setSuggestions`, `setEvalBar`, frame-loop step, front pass, debug snapshot, dispose.            |
| `src/components/board/BoardScene.vue`       | Computes and gives `suggestions` and the bar.                                                                          |
| `src/components/board/Board.vue`            | Passes the bar's values to `BoardScene`.                                                                               |
| `tests/e2e/analysis-overlay.spec.js` (new)  | 2D overlay: output unchanged, fade in hand.                                                                            |
| `tests/e2e/scene-suggestions.spec.js` (new) | The plain shapes module.                                                                                               |
| `tests/e2e/board-3d-analysis.spec.js` (new) | Suggestions and the bar on the 3D board, per quality level.                                                            |
| `tests/e2e/analysis-helpers.js` (new)       | `seedSuggestions`, shared by the specs.                                                                                |

---

### Task 1: One source for what to show

**Files:**

- Create: `src/utils/suggestions.js`, `tests/e2e/analysis-helpers.js`, `tests/e2e/analysis-overlay.spec.js`, `tests/e2e/analysis-overlay.baseline.json`, `tests/playwright.worktree.config.js` (local, excluded)
- Modify: `src/components/board/AnalysisOverlay.vue`

**Interfaces:**

- Produces:

  - `suggestedMoves({ state, getters }) -> Array<{ ply, strength, scale, isPlacement, isMovement, kind: "flat"|"wall"|"cap", color: 1|2 }>`: exactly today's `AnalysisOverlay` `moves` (with `stoneType` renamed `kind`), in the same order; `[]` when `state.ui.showAnalysisBoard` is off. `state` is the store's root state, `getters` its root getters. Works with no `state.analysis` (embed).
  - `strengthScale(strength) -> number`, moved unchanged.
  - `dropColors(ply, board) -> Array<1|2>`: for a stack move, the player whose piece is on top of what is dropped on each square after the source, in order. The carried pieces are the top `ply.pieceCount` of `board.squares[source].pieces`, bottom first; `ply.distribution` deals them out from the bottom. `[]` for a placement or when the source holds fewer pieces than the move carries.
  - Test helper `seedSuggestions(page, suggestions)`: sets `analysis.analysisSource` to `"engines"`, picks a bot as `tests/e2e/live-follow-analysis.spec.js` does (`analysis/SET botID`, then the bot's `setPosition(tps, [...])`) for the current TPS, each suggestion `{ pv: [ptn, ...], evaluation, nodes }`, and waits until `suggestedMoves` returns that many.
  - Test helper `overlayElements(page) -> Array`: every drawn element of `svg.analysis-overlay` with its tag and its numeric attributes rounded to 4 places.

- [ ] **Step 1: Write the local Playwright config** as board-views' `tests/playwright.worktree.config.js` with `8083` replaced by `8088`. Confirm `git status` does not list it.

- [ ] **Step 2: Write the baseline test** in `analysis-overlay.spec.js`, against the unchanged overlay:

```js
// Three positions on a 5x5 board, in 2D: placements only; a stack move
// dropping 1,1,2 beside a second arrow sharing its first edge; and the
// same after boardTransform [1, 1]
for (const name of ["placements", "stack-moves", "transformed"]) {
  test(`2D overlay is unchanged: ${name}`, async ({ page }) => {
    await setUp(page, name); // loadPTN + seedSuggestions, per name
    const drawn = await overlayElements(page);
    expect(drawn.length).toBeGreaterThan(0);
    if (process.env.WRITE_BASELINE) baseline[name] = drawn; // then written
    expect(drawn).toEqual(baseline[name]);
  });
}
```

- [ ] **Step 3: Record the baseline.** Run the spec once with `WRITE_BASELINE=1`, then without. Expected: 3 passed. Commit the baseline with the spec before touching the overlay.

- [ ] **Step 4: Add a failing test** that `suggestedMoves` exists and agrees with the overlay: `window.app.$suggestions.suggestedMoves(...)` is not how it is reached; reach it through the overlay's component instance: `overlay.moves.map(m => m.ply.text)` equals the seeded order, and `overlay.moves[0].kind` is defined (fails: the field is `stoneType`).

- [ ] **Step 5: Implement `src/utils/suggestions.js`** by moving `rawMoves`, `moves`, `isSuperior`, `getStoneType` (as `kindOf`), `computeSubjectiveEvals`, `computeStrengths`, `computeScales` and `strengthScale` out of `AnalysisOverlay.vue` unchanged in behaviour, taking `state` and `getters` as arguments. In the overlay, `moves` becomes `suggestedMoves({ state: this.$store.state, getters: this.$store.getters })` and `m.stoneType` reads become `m.kind`. `groupOverlappingArrows`, `getGroupOffsets` and the element builders stay in the overlay.

- [ ] **Step 6: Run** `e2e/analysis-overlay.spec.js` and `e2e/analysis-direction.spec.js e2e/live-follow-analysis.spec.js`. Expected: all pass, baseline equal.

- [ ] **Step 7: Review Focus 5.** Add a test that with `state.analysis` absent the function returns the `game.analyzedPositions` suggestions: call it in `page.evaluate` through the overlay's module with a state copy whose `analysis` is deleted. Expected: PASS.

- [ ] **Step 8: Commit** `Share the rules for which suggestions show`.

### Task 2: The hand and the drop counts' colours (2D and 2.5D)

**Files:**

- Modify: `src/utils/suggestions.js`, `src/components/board/AnalysisOverlay.vue`, `tests/e2e/analysis-overlay.spec.js`
- Create (after approval): `changelog/unreleased/suggestions-in-hand.json`

**Interfaces:**

- Produces: `suggestionsHidden(state) -> boolean`: true while `state.game.selected.pieces.length > 0`.

- [ ] **Step 1: Failing test.** In 2D with a seeded stack-move suggestion: select the source square (`game/SELECT_SQUARE`, as `scene-marks.spec.js`'s `selectSquare`); expect `.analysis-overlay-wrap` to reach computed opacity `0` within 400 ms and still be attached; cancel the selection (`game/SELECT_SQUARE` on the same square until `selected.pieces` is empty, or the store's cancel action); expect opacity `1`. Repeat with `ui.board3D` on and the 2.5D view. Run: FAIL (opacity stays 1).

- [ ] **Step 2: Implement.** `suggestionsHidden` in the shared module. The overlay's wrap gets class `hidden` from it, with `opacity` transitioning over `$transition-duration` (0.3 s) and no transition under `.board-container.no-animations`.

- [ ] **Step 3: Run** the spec. Expected: PASS, baseline tests still equal.

- [ ] **Step 3a: Drop counts' colours.** Failing test first: with the source stack `[1, 2, 2, 1, 1]` (bottom to top), white to move and `4c2+112` suggested, the overlay's intermediate drop circles on c3 and c4 carry class `head-p2` and their texts `drop-count-p2`; the pickup and the head's count stay `-p1`. Then implement: `dropColors` in the shared module (with a direct test: `[2, 2, 1]` for that move), and `createArrowElement` gives each drop its own `headClass`, `headBorderClass` and `textClass` from it. The numeric baseline stays equal.

- [ ] **Step 4: Changelog.** The entry Craig approves, proposed as:

```json
{
  "bump": "patch",
  "changes": [
    {
      "type": "changed",
      "description": "Suggestions on the board fade out while you are moving pieces, and come back when you are done."
    },
    {
      "type": "changed",
      "description": "On a suggested stack move, each drop count is now in the color of the piece that ends up on top of that square."
    }
  ]
}
```

- [ ] **Step 5: Commit** `Fade suggestions in the hand; colour drop counts by the piece dropped`, with the entry only if approved; otherwise without it, and say so in the hand-over.

### Task 3: Shapes

**Files:**

- Create: `src/scene3d/suggestionShapes.js`, `tests/e2e/scene-suggestions.spec.js`
- Modify: `src/scene3d/index.js` (`export * as suggestionShapes from "./suggestionShapes";`)

**Interfaces:**

- Consumes: `suggestedMoves` (Task 1); `layout.squares({ size, transform })` for each coord's `x`, `z`; `layout.pieceKind`, `PIECE_HEIGHT`, `FLAT_THICKNESS`, `FLAT_SIZE`.
- Produces:
  - `stackTop(square, pieces) -> number`: the height of the top of the square's stack at rest; 0 when empty. `(n - 1) * FLAT_THICKNESS + PIECE_HEIGHT[kind of the top piece]`.
  - `arcAt(arc, t) -> { x, y, z }` for `t` in [0, 1], and `arcTangent(arc, t)`.
  - `suggestionShapes({ moves, board, squares, hovered }) -> { arrows, pieces }`, both strongest first with a hovered one first of all:
    - `arrows[i] = { key: ply.text, color, strength, width, arcs: [arc...], head: { tip, tangent, length, halfWidth }, badges: [{ x, y, z, text, color, inHead }] }` (`color` from `dropColors`; the pickup's and the head's are the mover's)
    - `arc = { from: {x,y,z}, to: {x,y,z}, peak }`, a cubic Bézier whose two inner control points stand directly above `from` and `to` at height `peak`.
    - `pieces[i] = { key: ply.text, coord, kind, color, strength, x, y: 0, z, scale }`
  - Constants, exported: `ARC_RISE = 0.3`, `ARC_GAP = 0.01` (how far an end floats over a top), `SOURCE_REACH = 0.2` and `HEAD_SHORT = 0.15` (as 2D's `endShorten`), `HEAD_LENGTH = 0.2`, `HEAD_HALF = 0.1`, `LINE_WIDTH = 0.08`, `PIECE_SCALE = 0.52`, `CLEARANCE = 0.02`.

Decisions the tests pin:

- One arc per step between neighbouring squares of `ply.squares`. Each arc starts on the top of its square's stack and ends on the top of the next. The first starts `SOURCE_REACH` from the source's centre toward the move; middle ones start and end at the square's centre; the last ends `HEAD_SHORT` short of the destination's centre, and its final `HEAD_LENGTH` is the head.
- `peak = max(from.y, to.y) + ARC_RISE * 4 / 3`.
- No lanes: every arrow runs down the middle of its squares.
- `width = LINE_WIDTH * (scale ?? strengthScale(strength))`, as 2D's `strokeWidth`.
- Badges as 2D's `drops`: pickup count at the first arc's start when `pieceCount > 1` or the source holds more than one; one at each middle landing; the last in the head (`inHead`), and none but the pickup for a whole-stack move (`distribution.length === 1`).
- Small pieces as 2D's placements: `scale = PIECE_SCALE * (m.scale ?? strengthScale(m.strength))`, offset by 2D's `getGroupOffsets` (spacing 0.34, two a row) when a square has several.
- A move with a square missing from `squares` is left out.

- [ ] **Step 1: Failing tests** in `scene-suggestions.spec.js`, calling `(await window.app.$scene3d()).suggestionShapes` in `page.evaluate` with the live store after `loadPTN` + `seedSuggestions`:

```js
test("arcs join stack tops", ...)   // each arc's from.y / to.y === stackTop + ARC_GAP for its squares; arcs.length === ply.squares.length - 1
test("no arc enters a piece", ...)  // sample each arc at 50 t's; where the sample (± width/2) is over a square's FLAT_SIZE footprint, y >= that square's stackTop + CLEARANCE, except within 0.01 of its own ends. Position: a 1-high source beside a 6-high neighbour, and the reverse.
test("counts are 2D's", ...)        // 4c2+112 from [1,2,2,1,1] → badges ["4","1","1","2"], colors [1,2,2,1], last inHead; a whole-stack move → only the pickup; a single piece from a 1-high square → none
test("arrows keep to the middle", ...) // two arrows sharing an edge have identical x (or z) along it
test("strongest first, hovered first of all", ...)
test("small pieces lay out as 2D's icons", ...) // 3 placements on one square: offsets ±0.17, rows 0.34 apart
test("a move off the board is skipped", ...) // Review Focus 1: seed a ply on a6 at size 5 beside a good one → one arrow, no throw
```

Run: FAIL (`suggestionShapes` undefined).

- [ ] **Step 2: Implement** `suggestionShapes.js`. Plain: no three.js, no Vue.

- [ ] **Step 3: Run** the spec. Expected: 7 passed.

- [ ] **Step 4: Commit** `Shape the 3D board's suggestions`.

### Task 4: Draw the suggestions

**Files:**

- Create: `src/scene3d/suggestions.js`, `tests/e2e/board-3d-analysis.spec.js`
- Modify: `src/scene3d/scene.js`, `src/components/board/BoardScene.vue`

**Interfaces:**

- Consumes: `suggestionShapes` (Task 3), `suggestedMoves`, `suggestionsHidden` (Tasks 1, 2); `highlights.FADE_DURATION`, `motion.ease`; `geometry.flatGeometry`, `capGeometry`; `outline.hullOf`.
- Produces:
  - `createSuggestions(parent, invalidate) -> { set(shapes, { animate, now, colors, font }), step(now) -> boolean /* still fading */, setShown(shown), count() -> { arrows, pieces, badges }, state() -> [{ key, opacity, target }], dispose() }`
  - `SUGGESTION_ORDER = 0.8` (after the contact shades' 0.75, before the see-through pieces' 0.9).
  - Scene API: `scene.setSuggestions(shapes, { animate, colors, font })`; debug snapshot fields `suggestions` (the shapes as last given), `suggestionState` (`state()`), and `counts.suggestions`.
  - `colors = { 1: { flat, wall, cap, border, capBorder, text }, 2: {...} }` from the theme, as the overlay's CSS classes pick them (`player1flatOpaque`, `player1wall`, `player1special`, `player1border`, `player1capborder`, and `textDark`/`textLight` by `player1FlatDark`).

Decisions:

- **One unlit material** for ribbons, heads and small pieces, and one for badges, both made at creation and present in the scene with nothing to draw, so `precompile()` compiles them. Colour and opacity are per vertex or per instance; no uniform or define changes with the data.
- **Blended as `highlights.js` blends** (not `transparent`, custom blending by alpha, frame alpha kept), at `SUGGESTION_ORDER`, depth-tested and **depth-written**, drawn strongest first with `depthFunc` `LessDepth`: a weaker suggestion's fragments that coincide with a stronger one's fail the test, so the stronger shows, and a faint one fades as one shape.
- **Ribbons** are level strips sampled along each arc (24 samples an arc; 12 at Low is allowed, not required), the border drawn in the fragment shader from a cross-ribbon coordinate (the border is the theme's `piece-border-width` × 0.013 × 0.5 squares, as 2D's `pieceBorderWidth`), both faces alike. Heads are flat triangles in the plane of the last arc's tangent and the level cross direction, with the same border.
- **Small pieces** are `flatGeometry()` / `capGeometry()` scaled (a wall is the flat stood on edge at `WALL_YAW[color]`), in flat colour, with their border as an inverted hull (`outline.hullOf`) in the border colour.
- **Badges** are discs that face the camera (billboarded in the vertex shader), 0.16 across, digits from a small canvas atlas (`0`–`9`, redrawn only when the font changes), fill and border as the arrow's, text in `colors[n].text`, `n` the badge's own `color`. Badges are drawn after every ribbon, head and small piece, with their depth pulled 0.15 of a square toward the eye in the vertex shader and no depth write: an arrow passing at a badge never covers or cuts it, and a stack in front still hides it.
- **Fades:** each key (`ply.text`) eases from its shown opacity to its target over `FADE_DURATION` with `motion.ease`. A key that stays keeps its opacity and eases to the new strength; a key that goes eases to 0 and is then dropped; geometry is rebuilt from the union of shown and going keys.
- **Scene hook:** `setSuggestions` mirrors `setSquareMarks` (an `animations` entry flagged `suggestions`, counted in the snapshot's `fading` and ended by `finishMarks`). The group is a child of `body` so it turns with the board, and `suggestions.setShown(!turning())` sits beside `marks.setShown`. It is drawn in the front pass too (it belongs with the pieces, unlike `highlightGroup`).
- **BoardScene:** computed `suggestions` = `wanted ? suggestionShapes({ moves: suggestedMoves(...), board, squares, hovered: null }) : null`; `giveSuggestions` in `giveAll` and a watcher, following `squareMarks`.

- [ ] **Step 1: Failing tests** in `board-3d-analysis.spec.js` (`useWebGLArgs(test)`, `resetView3D`, `sceneAtRest` from `scene-helpers.js`), parametrised over `["low", "medium", "high"]` with `sceneQuality`:

```js
test(`suggestions show at ${tier}`, ...)
// seed a stack move and two placements → snapshot.suggestions.arrows.length === 1, pieces.length === 2,
// suggestionState targets equal their strengths and opacities reach them; counts.suggestions.badges === 4
test(`turning Visualize Suggestions off fades them out at ${tier}`, ...)
// setUI showAnalysisBoard false → every opacity 0, then suggestionState empty
test(`a new suggestion compiles nothing at ${tier}`, ...)
// snapshot.programs before seeding === after seeding and after re-seeding with different moves
```

and, at High only:

```js
test("the arrow is drawn where its arc is", ...)
// project arcAt(arc, 0.5) of the first arc through the scene's camera; the canvas pixel there is the player's flat colour (colorMatches)
test("a badge shows over the arrows but not over a stack", ...)
// two arrows crossing at a middle landing: the pixel at the badge's projected centre is the badge's fill;
// low view with a 6-high stack in front of it: it is not
test("a piece in front covers a suggestion", ...)
// a small piece suggested on a square behind a 6-high stack, low view: the pixel at its projected centre is not its colour; from the top view it is
test("a running engine does not blink", ...)   // Review Focus 2
// re-seed the same move with a new evaluation 5 times, 100 ms apart: its opacity never drops below its lowest target
```

Run: FAIL (`snapshot.suggestions` undefined).

- [ ] **Step 2: Implement** `suggestions.js`, the `scene.js` hooks and the `BoardScene.vue` plumbing.

- [ ] **Step 3: Run** `e2e/board-3d-analysis.spec.js`. Expected: all pass.

- [ ] **Step 4: Glass check.** At High with the glass materials (`setMaterials`, as `board-3d-glass.spec.js`), a suggestion behind a glass piece: add a test that the frame draws without error and the pixel at the suggestion's projected point differs from the same frame with suggestions off (it is seen through the glass). If it is hidden instead, try `SUGGESTION_ORDER` just below the glass patches' order; do not edit `glass.js`. If neither order shows it, keep 0.8, mark the test `fixme` with the finding, and report it.

- [ ] **Step 5: Run** `e2e/board-3d.spec.js e2e/board-3d-play.spec.js e2e/scene-marks.spec.js e2e/board-3d-quality.spec.js`. Expected: pass as before this task.

- [ ] **Step 6: Commit** `Draw suggestions on the 3D board`.

### Task 5: The hand, the landing and hover

**Files:**

- Modify: `src/components/board/BoardScene.vue`, `src/scene3d/scene.js`, `tests/e2e/board-3d-analysis.spec.js`

**Interfaces:**

- Consumes: `suggestionsHidden` (Task 2); `state.analysis.hoveredOverlayPlyText`.
- Produces: `suggestionShapes`'s `hovered` is now given; shapes carry `dimmed: true` on every suggestion but the hovered one while one is hovered.

Decisions:

- `BoardScene`'s `suggestions` is `{ arrows: [], pieces: [] }` while `suggestionsHidden(state)`.
- While `hovered` names a key present in the list, that key is first (drawn over the rest) and every other suggestion's target opacity is `strength * 0.2`.
- The scene holds a list given while pieces move (`moving > 0`): the suggestions shown fade out at once, and the held list is set when the pieces have landed (where the frame loop finds `moving` back at 0).

- [ ] **Step 1: Failing tests:**

```js
test("suggestions fade out while pieces are in the hand", ...) // select the source square → all targets 0; deselect → targets back
test("new suggestions wait for the pieces to land", ...)
// holdWhen / slow motion from scene-helpers: play a move with suggestions seeded for both positions;
// while snapshot.moving > 0 every target is 0; after sceneAtRest the new position's keys show
test("hovering a suggestion dims the others", ...)
// commit analysis/SET_HOVERED_OVERLAY_PLY_TEXT with the weaker arrow's text → it is first in snapshot.suggestions.arrows,
// its target is its strength, the other's is strength * 0.2; commit null → both back
```

Run: FAIL.

- [ ] **Step 2: Implement.**
- [ ] **Step 3: Run** the spec. Expected: PASS.
- [ ] **Step 4: Commit** `Hide 3D suggestions in the hand and in flight; hover picks one out`.

### Task 6: The evaluation bar

**Files:**

- Create: `src/utils/wdlBar.js`, `src/scene3d/evalBar.js`
- Modify: `src/components/WdlBar.vue`, `src/components/board/Board.vue`, `src/components/board/BoardScene.vue`, `src/scene3d/scene.js`, `tests/e2e/board-3d-analysis.spec.js`

**Interfaces:**

- Produces:
  - `wdlBar({ wdl, evaluation, mode, reverse }) -> { segments: [{ key: "p1"|"draw"|"p2", size /* 0–100 */ }], marker: { at: 50, segment } | null } | null`: the segments in drawing order from the bar's start (reversed when `reverse`), ported from `WdlBar.vue`'s `normalizedWdl`, `singleMagnitudePercent`, `singleWinnerSegment` and `midpointSegment`; null when there is nothing to draw.
  - `Board.vue` passes `:evaluation="sceneEvaluation"` to `BoardScene`: `showEvaluation && boardEvalWdl ? { wdl: boardEvalWdl, evaluation, mode: boardEvalBarMode, vertical: isVertical } : null`.
  - `createEvalBar(parent, invalidate) -> { setPanel(layoutPanel, vertical), set(bar, { animate, now, colors }), step(now) -> boolean, state() -> { segments: [{ key, from, to }] } | null, dispose() }`
  - Scene API: `scene.setEvalBar(bar, { animate, colors })`; snapshot field `evalBar` (`state()`).

Decisions:

- The bar covers the panel (`layout.panel`), a hair above it (`INSET_LIFT * 2`), under the unplayed pieces, lit: `surfaceMaterial` blended as `highlights.js`'s `layerMaterial`, `receiveShadow` on, at render order `HIGHLIGHT_ORDER`.
- Colours and opacity as `WdlBar.vue`'s CSS gives its segments (the segment classes' colours at `segmentOpacity` 0.3; the marker 1 px wide at `markerOpacity` 0.35 in `#fff` or `#000` by the segment's darkness).
- It runs along the panel as 2D's does: 2D gives `direction: isVertical ? "row" : "column"` and `reverse: !isVertical`; the same ends of the panel as on the 2D board at the same transform.
- A change slides each segment's ends over the 2D segments' CSS transition (read its duration and curve from `WdlBar.vue`/`Board.vue`'s styles), stepped in the frame loop like the highlights. Appearing and disappearing fade over `FADE_DURATION`.
- Three quads (one per segment) and the marker exist from creation with zero size, so `precompile()` compiles the material.

- [ ] **Step 1: Failing tests:**

```js
test("WdlBar renders as before", ...)       // in 2D, the bar's segments' computed sizes for a seeded wdl {player1: 50, draw: 20, player2: 30}, both modes: recorded before the port, equal after
test(`the bar fills the panel at ${tier}`, ...) // seeded evaluation (commit game SET_EVAL as Board.vue's `evaluation` reads it): snapshot.evalBar.segments spans 0→1 of the panel in wdlBar's order and sizes
test("the bar follows the evaluation", ...)  // change it → segments' ends move to the new sizes; with animate they pass through values between
test("no evaluation, no bar", ...)           // Review Focus 5: evalBar null; showEval off → null
test("the bar compiles nothing", ...)        // programs unchanged across the above
```

Run: FAIL.

- [ ] **Step 2: Implement** `wdlBar.js` and use it in `WdlBar.vue`; then `evalBar.js`, the scene hook and the plumbing.
- [ ] **Step 3: Run** the spec, and `e2e/board-3d-vertical.spec.js`. Expected: PASS.
- [ ] **Step 4: Commit** `Show the evaluation bar on the 3D board`.

### Task 7: The whole board

**Files:**

- Modify: `tests/e2e/board-3d-analysis.spec.js`, `docs/superpowers/specs/2026-11-12-photoreal-3d-board-design.md` (section 6: the two items move from "planned" to built, pointing at the new spec)

- [ ] **Step 1: Tests for Review Focus 3 and 4:**

```js
test("the top view lines up with the 2D arrow", ...)
// topView(): project the first arc's start and the head's tip to the container; within 0.25 of a square of the 2D overlay's
// line x1,y1 and head tip for the same position (overlayElements in 2D, scaled by the square's size)
test("suggestions and the bar follow the board's size, turn and layout", ...)
// boardTransform [1, 0] then a 6x6 game then the upright layout: snapshot.suggestions' squares match layout.squares; evalBar spans the new panel
test("they survive a lost context and a quality change", ...)
// WEBGL_lose_context lose/restore as an existing spec does, then sceneQuality("low"): both still in the snapshot, no page error
```

- [ ] **Step 2: Run** every `board-3d*.spec.js`, `scene-*.spec.js`, `analysis-*.spec.js`, `live-follow-analysis.spec.js`, `board-view.spec.js`. Expected: all pass (or fail only as they do on `board-views` at 47ef1883; list any such).
- [ ] **Step 3: Look at it.** Screenshots at the angled, low and top views, at each quality level, of the mockup's position; check against the spec's anti-goals (no pop, nothing through a piece, nothing mistaken for a piece).
- [ ] **Step 4: Update the 3D board's spec, prettier, commit** `Cover the 3D analysis visualizations end to end`.
