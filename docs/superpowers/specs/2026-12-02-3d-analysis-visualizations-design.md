# Analysis visualizations on the 3D board

**Status:** built on `analysis-3d` by
`docs/superpowers/plans/2026-12-02-3d-analysis-visualizations.md`. The design
was settled with Craig point by point on 2026-12-02. Where the build
departed from it, "As built" below says how.

**Branch:** `analysis-3d`, cut from `board-views`. Local only; not pushed,
merged or deployed until Craig says so.

This fills in the two items the 3D board's design
(`2026-11-12-photoreal-3d-board-design.md`, section 6) lists as "planned and
approved, not built": the evaluation bar, and the analysis overlay's arrows
and suggested placements.

## Why

Switching the board to 3D hides the engine's suggestions and the evaluation
bar: `Board.vue` draws neither while the scene shows. Someone analysing a
game has to leave 3D to see what the bot suggests. The 3D board should show
the same analysis the 2D board does.

## What exists today

| Visualization                                                                | 2D draws it in                                               | In the 3D scene                          |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------- |
| Suggestion arrows, with pickup and drop counts                               | `AnalysisOverlay.vue` (SVG)                                  | **Missing**                              |
| Suggested placements (flat, wall, cap icons)                                 | `AnalysisOverlay.vue`                                        | **Missing**                              |
| Evaluation bar                                                               | `Board.vue`, `WdlBar.vue`, filling the unplayed-pieces panel | **Missing**                              |
| Evaluation text (tak, tinuë, `?` and `!` marks)                              | `Board.vue`, in the header                                   | Shown: the header is DOM over the canvas |
| PV and suggestion preview squares (`game.hlSquares`)                         | `Square.vue`                                                 | Shown: `scene3d/marks.js` `squareMarks`  |
| Roads and partial roads, flat-win squares, last move, selection, highlighter | `Square.vue`                                                 | Shown                                    |

The three missing ones are this work. The rest is untouched.

## Goals

- With Visualize Suggestions on (`ui.showAnalysisBoard`), the 3D board shows
  every suggestion the 2D board shows for the same position: the same moves,
  in the same order of strength, from the same source (openings, engines,
  saved results, or an embed host's).
- With the board's evaluation bar on (`ui.showEval` and `ui.boardEvalBar`),
  the 3D board shows it.
- From the top view, a suggestion resembles the 2D arrow with its counts.
  Close, within reason; it need not be exact _(Craig)_.
- It works the same at Low, Medium, High and Auto, on phones too.

## Non-goals

- No change to how the 2D or 2.5D boards look or behave beyond the two named
  below (the fade while pieces are in the hand, and the drop counts'
  colours).
- No new settings.
- The evaluation text, preview squares and roads, which 3D already shows.
- View transitions (the other item of "the rest of the board").

## Anti-goals

- Anything that reads as a real piece or a solid thing on the table. Craig
  compared drawn marks with solid, lit, shadowed arrows and ghost pieces in a
  mockup and chose drawn marks.
- An arrow that cuts through a stack _(Craig)_.
- A pop: a suggestion or the bar appearing, vanishing or jumping in one
  frame.
- A shader compiled when a suggestion arrives, changes or goes.

## Constraints

From the 3D board's binding decisions:

- Nothing solid changes size or passes through anything. Suggestions are
  marks, not solids, but they still never pass through a piece (below).
- The top view matches the 2D board.
- No shader compile on a setting, material or tuning edit: everything is
  compiled ahead by `precompile()`.
- Components read the game through the Vuex store only.
- Pieces are called "piece", never "stone", in new code and text.
- `src/scene3d/glass.js`, `src/scene3d/lights.js` and the texture and bump
  shaders are being changed on `board-views` now. This work stays out of
  them and keeps its hook in `scene.js` small and clearly marked, because the
  branch will be rebased onto `board-views`.

## Approaches

1. **Geometry in the scene (chosen).** A new scene module draws the arrows,
   counts and placement icons as unlit geometry among the pieces, so the
   depth buffer hides what stands behind a piece and the camera carries them
   frame by frame. Costs a new module and a port of the 2D overlay's rules.
2. **The 2D SVG overlay with a CSS tilt**, as the 2.5D board does. Almost no
   new code, but it cannot arc from stack to stack, cannot be hidden by a
   piece in front, and lags the scene's camera, which the container follows
   a frame at a time.
3. **A 2D canvas over the scene**, the arcs projected through the camera
   each frame. Arcs are possible but nothing can stand in front of them, and
   it redraws on every camera frame.

Craig agreed to the first: the others cannot be occluded, and he wants the
arrows occluded as the stack counts are.

## The design

### Suggestions are drawn marks _(Craig's choice, from the mockup)_

- **Unlit, flat colour.** The player's flat colour with the piece border
  colour around it, as the 2D overlay's classes give them
  (`player1flatOpaque`, `player1border`, and so on; a suggested wall and cap
  take their own colours as in 2D). They cast no shadow and take none.
- **Hidden by what stands in front** _(Craig)_. A piece nearer the eye
  covers them, as it covers the stack counts. They are not drawn through
  pieces.
- **Arrows and their heads are flat** _(Craig)_: a level ribbon along the
  arc, as wide as the 2D stroke, with a flat triangular head, the border
  colour showing along both edges. Seen from above it is the 2D stroke; seen
  from low down it thins, as a ribbon does. Both faces look the same.
- **Counts are round badges that turn to face the viewer.** They are always
  drawn over the arrows, so no arrow cuts through or covers a badge, but a
  stack standing in front still hides them _(Craig)_.
- **A drop count takes the colour of the top piece dropped on that square**
  _(Craig)_: the badge is filled with that piece's player's flat colour and
  bordered with that player's border colour, its number in the text colour
  that reads on it. So the badges show who will own each square after the
  move. The pickup count and the last drop's count are the mover's colour,
  since the stack's top piece is the mover's. **The 2D and 2.5D boards do
  the same.**
- **Suggested placements are 3D** _(Craig)_: a small piece of the suggested
  kind (a flat, a standing wall on its diagonal, a capstone), about half a
  real piece's size as 2D's icons are, standing on the square. Laid out up to
  two a row when a square has several, as 2D lays its icons.
- **They are drawn like the arrows, not like real pieces** _(Craig's choice,
  from a second mockup, over see-through pieces lit by the lamps)_: flat
  colour with the border line along their edges, unlit, no shadow, so they
  cannot be taken for pieces on the board.
- **Strength** sets opacity and size exactly as in 2D (the same numbers).
- **A faint suggestion fades as one shape** _(my call)_, as 2D's group
  opacity does: its border, line, head and badges do not show through each
  other, and its far side does not show through its near side. The technique
  is the builder's.
- **Behind glass or a see-through piece** _(my call)_ a suggestion is seen
  as the board and its printed marks are seen there: it is part of what lies
  behind the piece, not drawn over it. This must not need a change to
  `glass.js`.

### An arrow arcs from stack to stack _(Craig)_

- One arrow per suggested move.
- **Each step between neighbouring squares of the move is its own arc**: it
  leaves the top of one square's stack and comes down on the top of the
  next, so the arrow hops along the move, touching down wherever pieces are
  dropped. An empty square's top is the board.
- **An arc never cuts through a piece.** Each arc joins two neighbouring
  squares, so no stack stands between its ends; it rises clear of the taller
  of its two stacks before it crosses toward it, the way a moving piece's
  flight does. Builder's call on the curve; it should look like the pieces'
  own flights but need not reuse their solver.
- **The tops are the stacks as they stand at rest**, not as they would be
  after the move _(my call: the arrow points at what is on the board)_.
- **The ends are on the pieces** _(my call)_: an arc leaves the source's top
  face near the edge it heads for, and the head's tip lands on the last
  square's top face. Where that differs from the 2D arrow's ends (which
  start 0.3 of a square from the source's centre and stop 0.15 short of the
  destination's), the pieces win; from the top view the ends are within a
  quarter of a square of 2D's, and that is the tolerance a test uses.
- **The head** is on the last arc, pointing along it into the last square.
- **Counts sit where 2D puts them**, seen from above: the number picked up
  at the source (shown when more than one piece is picked up, or the source
  holds more than one, as in 2D), a badge where each drop in the middle
  lands, and the last drop's count at the head. A move of the whole stack to
  one square shows no drop counts, as in 2D.
- **Arrows along the same squares lie side by side** _(Craig, after trying
  it without: as 2D)_. They take the 2D overlay's lanes (0.22 of a square
  apart, `utils/suggestions.js` `arrowLanes`, shared by both boards); an
  arrow alone runs down the middle of its squares. Arrows may still cross.
- **Ribbons face the eye; heads are cones** _(Craig)_. A ribbon is turned
  about its own line to face the camera from wherever it is seen, so it is
  never edge-on. The head is a cone in one flat colour with the border
  round it, as long and as wide as 2D's (0.2 by 0.2 of a square), lying
  nearly level along the move (tipped 0.35 rad toward its point) whatever
  its arc does, so that from above it is 2D's triangle. The last arc lands
  on its base.
- **A suggested piece** is in the flat colour (a capstone in its own), its
  sides tinted a little toward the border so its shape reads; a wall stands
  as walls on the board do; it floats its outline's width over the board so
  that the outline shows all round.
- **Suggestions are drawn after the last move's outline** _(Craig)_, among
  the see-through things, so a faint arrow shows the outline through it as
  it shows the piece.
- **On the 2D board too, a suggestion fades in and out** as it comes and
  goes _(Craig)_: each is a layer of its own in a transition group.
- **Where suggestions overlap, the stronger one shows.** Suggestions are
  drawn in order of strength, each covering the weaker ones where they
  coincide, so an overlap is always the same clean picture and never
  flickers.
- **Hovering a suggestion in the analysis panel makes it readable**
  _(Craig: as 2D's hover does)_. While `analysis.hoveredOverlayPlyText`
  names a suggestion on the board, that one is drawn over all the others and
  the others fade to a fifth of their strength; they ease back when the
  hover ends. A suggested placement that is hovered is treated the same way.
- **From the top view** the arcs flatten to a straight line from the source
  to the head, with the badges on it at the squares: the 2D arrow, within
  reason.

### The evaluation bar _(decided in the 3D board's design)_

- It is the fill of the unplayed-pieces panel, under the unplayed pieces,
  drawn in the scene.
- It shows what 2D's bar shows, from the same values and in the same mode:
  the player 1, draw and player 2 segments with the midpoint marker, or the
  single segment, in the 2D bar's colours, running the same way along the
  panel as in 2D (in the upright and the sideways layout).
- **Lit as the square highlights are** _(my call)_, so it reads as a tint
  of the panel and the unplayed pieces' shadows fall on it.
- A change slides as 2D's does, with the same duration and easing.

### How they come and go _(my calls, agreed)_

- Suggestions fade in and out over the square highlights' fade (0.3 s). A
  suggestion that stays from one update to the next (the same move) does not
  blink; it eases to its new strength.
- They are hidden while the board turns or flips, as the printed marks are.
- When a piece moves, the suggestions are for the new position; the old ones
  fade out as the move begins, and the new ones fade in once the pieces have
  landed, so no piece flies through an arrow.
- **While pieces are in the hand** (a selection lifted off its stack, or a
  stack being moved by taps) suggestions are faded out, and fade back when
  the hand is empty: a lifted piece would otherwise hang inside the arrow
  that leaves its stack. **The 2D and 2.5D boards do the same** _(Craig)_:
  their overlay fades out while pieces are in the hand and back afterwards,
  over the same 0.3 s. The shared function says whether suggestions are
  hidden, so the boards agree.
- They look the same at every quality level. A level may use fewer segments
  along an arc if it needs to.
- With animations off, changes are immediate, as the highlights' are.

### One source for what to show _(my call, agreed)_

The rules for which moves are shown, their order, strength and size
move out of `AnalysisOverlay.vue` into a plain function that takes the
store's state and getters and returns the moves. `AnalysisOverlay.vue` and
the 3D board both read it, so they cannot drift apart. The 2D overlay's
output does not change. It has no unit tests today, so the builder first
captures its output (`vizLayers`) for a set of positions and sources, and the
extraction must reproduce those captures exactly.

The same goes for the bar: `Board.vue` already computes its values
(`boardEvalWdl`, `evaluation`, `boardEvalBarMode`, `showEvaluation`); the 3D
board is handed those, not a second computation.

### Where the code goes _(my calls)_

- A plain module, no Vue and no three.js, that turns the store's state into
  the list of suggestions (shared with 2D, above).
- A plain module that turns that list and the board's stacks into shapes:
  arcs, head, badges, icons, in the scene's coordinates. Testable without
  WebGL.
- `src/scene3d/suggestions.js`: three.js, draws those shapes, fades them.
- `src/scene3d/evalBar.js`: three.js, draws and slides the bar.
- `BoardScene.vue` computes the lists from the store and hands them to the
  scene, as it does `squareMarks` and `roadMarks`.
- `scene.js` gets two small marked hooks (create, give, step, dispose, and
  a line in `precompile` and in the debug snapshot).
- `Board.vue` keeps hiding the SVG overlay and the DOM bar while the scene
  shows.

## As built

Where the build settled something this design left open, or departed from it:

- **Arcs lean.** They leave and land at a slant (their control points 40% in
  from each end), not straight up and down: a head arriving vertically would
  stand on edge and vanish from the top view.
- **The last drop's count is a bare number in the head**, as in 2D; the
  other counts are on discs. A disc there hid the head.
- **Badges are kept over arrows with the stencil buffer**: arrows are not
  drawn where a badge is in sight. Without a stencil buffer an arrow nearer
  the eye may cover a badge.
- **A small piece's sides are tinted** 30% toward the border colour, so its
  shape reads without light.
- **Glass.** Suggestions are drawn before the glass's layers, so High's
  glass sees them as part of what is behind it. In practice nothing of a
  suggestion lies behind a glass face: arrows run over stack tops.
- **The bar slides over 0.3 s** on the app's hover curve.
- **The fades are not "animations" to the scene**: a board turn that waits
  for animations to end does not wait for an engine's stream of updates.

## Testing

- Tests of the shared suggestions function (Playwright, calling the plain
  modules in the page, as the scene's other plain modules are tested), proving the 2D
  overlay's output is unchanged, and for the shapes: arcs end on stack tops,
  no arc's path enters a piece, counts, and which suggestion covers which.
- Playwright specs under `tests/e2e/` on the 3D board, at Low, Medium and
  High: suggestions appear for a position with known suggestions and go when
  Visualize Suggestions is turned off; a stack move's arrow has its arcs and
  counts; a suggestion behind a tall stack is covered; hovering a suggestion in the
  analysis panel fades the others; the bar shows and
  follows the evaluation; nothing compiles a shader when suggestions change
  (the scene's compile counter); the top view lines up with the 2D arrow's
  ends.
- The existing analysis and scene specs keep passing.

## Changelog

The 2D and 2.5D boards change for people using the app today: suggestions
fade out while pieces are in the hand, and drop counts take the colour of
the piece dropped. That needs an entry in
`changelog/unreleased/`, whose wording is shown to Craig and approved before
it is committed. The 3D board is unreleased and its entry
(`changelog/unreleased/board-views.json`) says nothing this changes, so the
3D side needs none.

## Left to the builder

- The arc's curve and how high it rises.
- The head's shape and the badges' and small pieces' size, starting from the
  2D overlay's proportions.
- How the count badges are drawn (their own small atlas, or the scene's
  glyph layer).
- Whether suggestions are also drawn in the front layer that puts pieces
  over the header, so an arc that rises over the header is not cut off there.
- Instancing and buffer reuse.
