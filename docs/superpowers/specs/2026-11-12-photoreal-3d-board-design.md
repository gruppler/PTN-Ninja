# Photorealistic 3D board

**Last updated: 2026-11-18**

The 3D board is built and playable on the `board-views` branch: views,
the static scene, view controls, play, rings, board styles, the vertical
layout and see-through pieces are in, and piece sounds are already on `dev`.
Smoother piece motion and a softer shadow default are being built now.
Materials, glass, stacking and quality tiers are written up in a plan that
awaits Craig's approval; the analysis overlay, the evaluation bar and the
view transitions have no plan yet. The branch merges to `dev` after Craig's
play-test, his approval of the changelog wording, and his yes.

Each area below says where it stands:

- **Built**: on the `board-views` branch (or on `dev`, where it says so).
- **In progress**: being built now.
- **Planned and approved**: decided, not yet built.
- **Proposed**: written in the materials plan
  (`docs/superpowers/plans/2026-11-15-3d-materials.md`) and awaiting
  Craig's approval. Where Craig decided something himself, it says so.

## Why

PTN Ninja's old "3D Board" is the 2D board tilted with CSS transforms: flat
squares and flat pieces, seen at an angle. It reads as a diagram leaning
back, not as a game on a table.

Craig wants a mode for playing Tak that is beautiful: a real board with real
pieces, lit and shadowed, on a phone as much as on a desktop. The inspiration
is a render he made in Blender for the cover of Noah Fields' _Tak Puzzle
Compendium_: a framed board with coordinates on the frame, beveled flats,
cylindrical capstones, standing walls, reserves beside the board, and soft
shadows. It is inspiration, not a target to copy: what matters more is that
every theme, including custom ones, is rendered faithfully, with procedural
textures that can be configured.

The tilted CSS board stays, renamed **2.5D**. The new mode takes the name
**3D**.

## What was learned before writing this

Two throwaway prototypes answered the questions that could have sunk the
idea. The first (`public/prototype-3d/`, three.js on WebGL):

- **It can look right.** Procedural stone, wood and brushed metal, soft
  shadows, and the cover's layout were judged "looks great".
- **It can run on a phone.** On Craig's phone the highest tier held well over
  60 fps once two things were true: no post-processing passes, and shadows
  computed only when something moves. The first attempt, with a screen-space
  ambient occlusion pass, ran at 13 fps.

The second (`public/prototype-sound/`) asked whether a synthesized piece
sound can be believable. The Tak community calls that sound the "clack" and
judges a set by it, so a toy beep would be worse than silence.

- **It can be believable**, but only when built from measurement. Sums of
  decaying tones sounded like beeps. Sounds rebuilt from a recording of real
  pieces, impact by impact, were judged "highly plausible" beside the
  recording itself.

A third spike (branch `prototype/3d-glass`, notes in
`.superpowers/shots/glass/NOTES.md`) measured ways to draw glass pieces; its
findings are in section 5.

Findings from the prototypes are marked _(from the prototype)_ below.

## Goals

- A 3D board mode that is lit, shadowed, and made of materials, for live play
  on mobile and desktop.
- Seen from straight above, it is the 2D board: same layout, same piece
  footprints.
- It turns as freely as a board on a turntable, and near straight above it
  can tilt exactly as the 2.5D board does.
- Every theme, built-in or custom, works in 3D and looks like itself.
- Pieces, board, frame and table take procedural materials (stone, wood,
  metal, glass for pieces, or none), applied to whatever theme is in use.
- Everything the board does in 2D and 2.5D works in 3D.
- Pieces move along smooth paths and land with a sound.
- Holds 60 fps on a current mid-range phone at the default quality.

## Non-goals

- **Exported images, GIFs and thumbnails** stay 2D, drawn by TPS-Ninja.
- **Custom piece shapes.** Shapes are fixed; materials are what change.
- **New themes.** No themes are added, and none is restyled to look like the
  cover.
- **Recorded sounds.** Every sound is synthesized, from numbers measured off
  a recording; no audio files are shipped.
- **Sound tuning controls** for users. See section 7.
- **Lighting controls** for users. Craig: "Lighting parameters should only be
  sheen", which is a material parameter. The hidden `?tune3d` panel stays the
  only place lighting is tuned.
- **Materials in 2D and 2.5D.** Craig tabled this on 2026-11-15.
- **Image textures, model uploads, or free placement of lights.**
- **Offline or progressive ray tracing** for stills.
- **Physics.** Pieces move along authored paths; nothing topples.
- **Replacing 2D or 2.5D.** Both remain.

## Anti-goals

What would make this a failure even if it works:

- **Cost for people who never open it.** No three.js in the initial bundle,
  no slower first load, no new work on the 2D or 2.5D paths.
- **A board that plays differently.** The same taps, drags, selections, undo
  and keyboard shortcuts must do the same things in every mode. 3D is a view,
  never a second rule set.
- **A battery drain.** A board at rest must cost nothing per frame.
- **A top view that doesn't match 2D.** If the two disagree by a few pixels,
  the transition looks like a bug.
- **Beauty that hides the position.** Stack heights, piece colors and types,
  the last move and the road must be at least as readable as in 2.5D.
- **Solid things that don't behave as solid things** _(Craig's rule)_.
  Nothing meant to be solid changes size or passes through anything else: not
  in a move, a board turn, a flip, or a slide.

## The design

### 1. Three views of one board

**Status:** built.

The board has one state and three ways to draw it:

| View     | What it is                                         |
| -------- | -------------------------------------------------- |
| **2D**   | The flat board.                                    |
| **2.5D** | The 2D board tilted with CSS (the old "3D Board"). |
| **3D**   | A WebGL scene.                                     |

- **Board View** chooses among them. It is a row of three buttons in the 3D
  section of Settings (under Board) and of the board menu, with every other
  setting for the tilted views _(Craig's direction)_.
- **`board3D` keeps its name and means the 3D view** _(Craig's decision)_.
  Anyone who had the old tilted board on, and any embed that asks for it,
  gets the new mode, so there is no migration. 2.5D is stored separately, as
  `board25D`.
- The **D** hotkey toggles between 2D and whichever of 2.5D or 3D was used
  last. _(My call.)_
- If WebGL can't start (it can't in some embedded browsers), or the scene
  fails to load, 3D falls back to 2.5D and says so once per page load.
- **Embeds.** A URL can select any view, as it can set any board setting, and
  3D works there. The Embed dialog does not offer the view. _(My call.)_
- **The vertical layout** (the default on a phone held upright) shows the 3D
  scene too, with the unplayed pieces below the board.

### 2. Geometry that agrees with the 2D board

**Status:** built.

One square is the unit. _(All from the prototype, at Craig's direction.)_

- **Flats** are half a square wide, with the 2D stone's corner radius (10% of
  the stone, 0.05 of a square) on every edge, and **0.1875 of a square
  thick**: the width of the 2D wall.
- **Walls** are that same flat stood on edge and turned 45°, each player's
  the opposite way, as in 2D. From above, a wall is exactly the 2D wall. It
  is the same two-toned piece as the flat (section 5), so standing it up
  changes which color faces up, not the piece.
- **Capstones** are half a square across and about as tall, with a rounded
  top edge.
- **Stacks** are real: each piece rests on the one below.
- **Buried pieces** (those past the carry limit) are drawn as the **Buried
  Pieces** setting says _(Craig's direction)_: **Fade**, the default,
  see-through at **Buried Piece Opacity** (default 0.6); **Mini**, a small
  pile of true scaled-down flats beside the stack, as 2D draws its buried
  pieces beside a stack, with the movable pieces standing from board level;
  or **Full Size**, like any other piece. The setting applies to 2.5D too.
- **Layout** is the 2D board's: flat counts and turn indicator above the
  board, coordinates in bands to its left and below it, and unplayed pieces
  in a panel to its right (below it in the vertical layout). Unplayed pieces
  are arranged as 2.5D arranges them: a column per player, flats in stacks of
  one board-size each, capstones at the far end.
- **A frame** surrounds all of that, standing slightly proud of the board and
  panel. The coordinate bands and header sit on it. The frame is the one
  element with no 2D counterpart. Its bevels shade smoothly.
- **The table** under the frame is a gradient kept close to the page's
  background _(Craig's direction)_.
- All board sizes from 3 to 8, both layouts, board styles, rings, and board
  rotation and flipping (`boardTransform`) are supported.

### 3. The camera

**Status:** built.

The 3D view has two **Rotation** modes, chosen in the 3D settings.
**Turntable** is the default _(Craig's decision, 2026-11-15)_.

**Turntable** _(Craig's direction: "like playtak and attak")_. The view is
an azimuth and an elevation, stored on their own (`board3DTurntable`). A
sideways drag spins the board all the way round; an up or down drag looks
from anywhere between straight above and low over the table. The board keeps
one size as it turns. That size is the one Tilt is fitted at for its default
rotation, so that at the default rotation and zoom Turntable looks just like
Tilt _(Craig, 2026-11-15)_.

**Tilt** keeps the board upright, as if sitting at the table. Near straight
above it is the 2.5D board's tilt, and it shares `boardRotation` with 2.5D.
The 2.5D board is tilted by
`rotateZ(-x·y·45°) rotate3d(y, x, 0, |x,y|·30°)` under a CSS perspective of
the screen's height times `3^(1 − perspective/10)`, then scaled and moved to
fit. The camera reproduces this by taking the **inverse of that tilt** and
the field of view that CSS perspective implies, then backing off until the
whole layout fits. _(From the prototype: projecting the board's corners both
ways agrees to rounding error at every tilt tested.)_ Lower down, the tilt
blends into a turntable view, with no roll, so that a board turned to 45°
and tilted low stays at 45° _(Craig's direction)_.

In both modes:

- The lowest view is 75° from straight above, and a drag past it may reach
  80° before it springs back _(Craig asked for a lower angle)_.
- `perspective` sets the strength of the perspective, and at 0 (no
  Orthographic switch of its own) an orthographic camera gives the same view.
- The camera moves and the board doesn't, so **lights and shadows are fixed
  to the board**. Turning the view never changes a shadow.
- The view turns about the centre of the whole board container. One place in
  the code (`showView` in `BoardScene.vue`) sets the container's transform
  and the camera, and anything that maps a pointer to the scene uses the
  camera it last set.
- **View changes are eased in JavaScript with the app's CSS curve**, and the
  DOM header and the scene are moved in the same frame _(Craig's direction,
  after seeing them drift apart)_. A resize lands in one pass in all three
  views.

**Turning and zooming.**

- Drag with the left mouse button or one finger anywhere on the tilted
  board or around it to turn it, once the press has moved past a small slop
  (5 px for a mouse or pen, 10 for a finger); a press that stays within it
  is a tap. Drag with the middle mouse button anywhere, on the board too,
  from the first px. On a touchscreen, two fingers on the board pinch or
  spread to zoom and move together to turn it _(Craig's direction)_. A drag
  begun above the turn's axis on screen (the far side) turns the board the
  other way, sideways and up and down, as a turntable turned by hand
  _(Craig's direction, 2026-12-01 to 12-05)_.
- Zoom is also set by Ctrl- or Cmd-scrolling (which is also how browsers
  deliver a trackpad pinch), so that the plain wheel still steps through the
  game, and by a **Zoom** slider in the 3D settings.
- Zoom scales the view about the board's centre and never pans. It ranges
  from 0.5× to 3×. Right-click resets the rotation and the zoom, and a
  double-click or double-tap on the space around the board resets the zoom.
  _(Controller's calls.)_
- Zoom is a factor on the container's transform, applied after the fit, so
  the camera and the DOM layered with the canvas follow it. It is 3D's alone:
  the 2.5D board refits by measuring its own transformed stones, so a zoom
  there would fight its fit. _(Planner's call.)_
- The view, the zoom and Board View belong to the device: a settings backup
  carries them, but an import keeps the ones a device has already set. The
  other 3D settings, Rotation and Buried Pieces among them, belong to the
  person and come with the file.

**Size and position.** _(My call.)_

- **At zero tilt the 2D board governs.** Squares, header, coordinate bands and
  panel land exactly where the 2D board draws them. The frame takes its width
  from the padding the 2D board leaves around itself, and is thinner where
  that padding is small, as on a phone. It never pushes the board inward.
- **Under tilt, 3D fits its own layout**: the frame plus an allowance above
  the board for a stack one board-size tall. The fit changes continuously
  with the tilt and ends at the 2D position at zero.
- **It does not refit as stacks grow.** The 2.5D board refits on every ply,
  measuring every stone, and so breathes during play. 3D holds still; a stack
  taller than the allowance may pass the edge of the fit.

**Transition between views.** **Status:** planned and approved, not built.
Switching between 2D and 3D is to ease the tilt between straight above and
the stored view while cross-fading the two renderings; switching between
2.5D and 3D is to be a cross-fade at the same view. `animateBoard` off makes
both immediate.

### 4. Light and shadow

**Status:** built, except where marked.

- **Lamps hang centered over the squares** _(Craig's direction)_, with no
  falloff with distance, so that from straight above every square shows its
  theme color within 6 levels. They are the **Soft** rig: one lamp and a
  ring of four close around it, whose shadows overlap into one diffuse edge,
  standing in for an area light. There is no lighting setting for users
  (see Non-goals).
- **The light is neutral white** _(Craig's decision)_, with no tone mapping,
  so that an untextured piece shows its theme color as closely as lighting
  allows. The prototype's warm lamp and film-style tone curve are not used:
  they shift every color, and lit pieces would sit beside header bars drawn
  in the theme's exact colors.
- Low environment lighting fills the shadows and gives metals something to
  reflect. It is generated, not downloaded, and neutral too.
- **The light's levels are Craig's**, set with the `?tune3d` panel: key lamp
  8, ambient 0.7, fill 1. Implementers do not change them.
- **Shadow softness defaults to 4** _(Craig, 2026-11-18)_. **Status:** in
  progress (it was 6.5).
- **Shadow maps are drawn only when the scene changes**: something moves, the
  theme changes, the board resizes. A board at rest draws nothing. While
  anything moves they are redrawn in every frame. Skipping shadow frames
  during motion made shadows flicker on Craig's device, so it was removed
  (controller's ruling; Craig was told and may overrule). Moving frames cost
  about twice a still one; smaller shadow maps at the Low quality tier are
  the proposed mitigation (section 8).
- **No post-processing passes** at any quality tier. _(From the prototype.)_
- **Contact shading** _(Craig's direction: the shadow must be clearly dark
  where a piece meets the board)_. Each piece at rest lays a soft shade on
  whatever it stands on, darkest at its edge. It is a decal (one instanced
  draw for every piece), not screen-space ambient occlusion. Craig tuned it
  down several times, to "about as subtle as 2D". Under a see-through piece
  it is scaled by the piece's opacity, and faded buried pieces lay none.
- **Two known defects, parked for the materials plan** (proposed fixes in
  its Task 5): from straight above, dark piece tops near the middle of the
  board read up to 7 levels lighter than 2D, from the key lamp's reflection;
  and the fill lamps' shadows stop short over tall stacks in the far corners,
  so those stacks lose part of their soft edge.

### 5. Themes, see-through pieces and materials

#### Every theme carries over

**Status:** built.

Built-in or custom, a theme gets a faithful translation computed from what
it already has _(Craig's priority)_:

| Theme value                                | In 3D                                  |
| ------------------------------------------ | -------------------------------------- |
| `board1`, `board2`, `boardChecker`         | Square colors                          |
| `boardStyle` (blank, diamonds, grid)       | The same inset shape on each square    |
| `rings`, ring colors, `rings-opacity`      | The same tint, on the board's surface  |
| `board3`                                   | The unplayed-pieces panel              |
| `secondary`                                | The frame and the table                |
| player flat color                          | A flat's or wall's two broad faces     |
| player special color                       | Its four edge faces; capstones         |
| player border colors, `piece-border-width` | A rim along each piece's outline       |
| `primary`                                  | Last-move highlight and turn indicator |
| player road colors                         | Road indication                        |
| text colors                                | Coordinates and header text            |

**Flats and walls are one two-toned piece** _(Craig's decision, from the
renders)_. Its broad faces take the flat color and its edge faces the special
color, lying or standing. A flat seen from above is the flat color, and a
wall seen from above shows its top edge, the special color, so both match
2D. The rim follows the same rule: the flat's border color where it borders
a broad face, the special border color on the edges. It runs along the
piece's rounded outline at an even width, corners included. A **Piece
Borders** switch in the 3D settings (on by default) turns the rims off
_(Craig's direction)_.

With no material set, a theme looks like itself, lit. The frame takes the
page background's color because the header and coordinates sit on that color
in 2D, and their text is already chosen to read against it.

**See-through colors** draw see-through _(Craig kept this after seeing it)_.
Each surface takes its own color's alpha: a flat's faces the flat color's,
its edges, walls and capstones the special color's. A see-through border
shows the fill under it, never the board. Only the nearest see-through
surface is drawn, so a piece's own inside never shows through it, but the
opaque sides of a piece show through its see-through faces _(Craig's
direction)_. See-through pieces cast shadows, and their contact shade is
scaled by their opacity. Under the materials plan, a see-through color
becomes glass (below).

#### Materials

**Status:** proposed. Craig's own decisions about materials are marked; the
materials plan's details await his approval.

Everything in the scene is made of a material: pieces, squares, rings, the
unplayed-pieces panel, the frame and the table.

What Craig decided _(2026-11-13 and 2026-11-15)_:

- **One material for everything**, which specific kinds of things can
  override.
- **Materials can be saved in a theme**, the person's own materials can be
  shown over a theme's, and a theme's materials can be copied to the
  person's own. A theme that carries materials therefore gains an optional
  `materials` field; a theme without one is unchanged, and the theme editor
  gains a section for it.
- **Slots:** flats and capstones, per player, with an option to copy one
  player's materials to the other or to keep both in sync; optionally the
  flats' edges, and the borders of flats and capstones, on their own. The
  board, either as one material or one per square color. Rings as an
  override that replaces the square's material outright, with no blend. The
  frame and the table. Walls are flats stood up, so they take the flats'
  materials.
- **A material uses the theme's colors.** It is a simplified version of
  Blender's Principled material, with no color of its own: a texture (none,
  stone, wood, brushed metal), pattern (how visible the texture is, not only
  where it lies), uniqueness (how much one piece differs from the next),
  roughness, metalness, sheen, clearcoat and bump. Sheen is the soft
  brightening at grazing angles that reads as dust or fuzz.
- **A see-through color is glass.** There is no see-through stone, wood or
  metal. Choosing Glass shows an Opacity slider that overrides the color's
  opacity; switching a slot away from Glass makes it opaque. Frosted glass is
  wanted. A see-through border shows the fill under it, as now.
- **Glass by quality tier** _(Craig accepted the glass spike's
  recommendation, 2026-11-15)_: Low draws glass as see-through pieces are
  drawn today; Medium as "fake" glass (no refraction); High with
  screen-space refraction and real frost. three.js's transmission is used in
  no tier: it was the most expensive and broke glass seen through glass.
- **Stacking** _(from the prototype, at Craig's direction)_: a 3D setting for
  how carelessly pieces sit on their stacks, from perfectly square to
  visibly hand-placed. Each piece's offset is stable, so a stack doesn't
  shuffle when something else moves.
- **The app says "piece" where it said "stone"**, so that the word can't be
  confused with the stone material: "Player 1 Flat", "Player 1 Special",
  "Player 1 Border", "Piece Border Width", "Disable Piece Cycling", "Invalid
  flat count". "Capstone" stays, and theme keys and code identifiers keep
  "stone".

What the plan proposes beyond that:

- **Inheritance.** An empty slot takes its parent's material: flat edges and
  flat borders the flats', capstone borders the capstones', light and dark
  squares and the panel the board's, and every top slot Everything's, then
  today's look. A slot's own material replaces everything it inherits, not
  field by field. Empty rings keep each square's own material.
- **Glass.** A piece slot left unset all the way down, on a see-through
  color, is glass at that color's opacity. A slot set to any other texture,
  None included, is opaque. Glass has only Opacity and Frost; its roughness
  comes from Frost. Glass is offered for pieces only, never the board, panel,
  frame or table. At Medium and High, glass pieces are drawn under the DOM
  header and coordinates where they overlap them.
- **Textures** are computed per pixel from each part's own coordinates, with
  no image files, so a pattern moves with its piece. Wood follows Craig's
  Blender recipe: noise stretched along the grain, warped, mapped through a
  color ramp, with the same noise as a slight bump. A texture only brightens
  and darkens the theme color around its mean and never clips, so from
  straight above a textured part still averages to its theme color.
  Uniqueness moves each piece to its own region of the pattern and does not
  change its tone.
- **Stacking** at its strongest moves a played piece at most 0.03 of a
  square and turns it at most 4°; unplayed and mini pieces stay square; the
  default is 0. Arcs and slides keep clear of the extra reach.
- **Where it is edited:** a Materials dialog opened from the 3D settings,
  with the board behind it as a live preview, and the same editor in the
  theme editor. A switch, "Use My Materials Over the Theme's", decides whose
  materials show when a theme has its own.
- **Backups:** materials, the switch and Stacking belong to the person;
  Quality belongs to the device.
- **Changing a material never recompiles a shader** and adds no draw calls.

### 6. Everything the board does

**Status:** built; the analysis overlay and the evaluation bar on the
`analysis-3d` branch.

**In the scene**, because it must sit under or among the pieces:

- Square highlights for the last move, selection, valid squares, the
  highlighter tool, flat-win squares, and engine suggestions, composited
  over ring tints as 2D does.
- Road indication, partial roads included.
- **The last-move outline** (Highlight Last Move: Pieces), the 3D form of
  the 2D board's ring _(Craig chose this option, 2026-11-15)_. Every marked
  piece gets its own complete outline, all the way round including its
  bottom edge, so two stacked marked pieces have a line between them, as 2D
  rings each piece _(Craig, 2026-11-18)_. It stays whole from every angle and
  shows with Piece Borders off.
- Selected pieces, lifted off their stack by three flat thicknesses.
- Coordinates on the frame; and the small in-board coordinates, corner
  counts and stack counts, drawn as lit marks in the scene so that they sit
  on their squares and pieces and are hidden by what stands in front of them
  _(Craig: as DOM they seemed to float)_.

**Pointer input** goes through the same store actions as 2D and 2.5D, so
rules, undo and keyboard handling are untouched. Pointing at the board picks
the square on the board's surface under the pointer; played pieces never
block it, even where a tall stack stands in front of the square _(Craig's
direction, as in 2D)_. Unplayed pieces and the panel are tappable as in 2D.
While the board turns, taps wait until it settles.

**Layered with the canvas** as DOM: the header (flat counts, player names,
clocks, komi and move number), using the app's components. Its clocks change
every frame while they run, and in the scene they would keep a board at rest
drawing. It lines up exactly with the scene but isn't lit. In Turntable mode
the header and the frame's coordinates turn with the board, so they read
upside down from behind (controller's ruling; see Open questions).

**Pieces are always in front of the interface** _(Craig's direction)_: a
tall stack, a lifted piece or a piece in flight covers the header, as a
solid thing between the eye and a printed label would. The scene draws its
pieces a second time, with the board, frame and panel only as depth, into a
transparent layer above the DOM, copied from the same WebGL context: no
second context and no second set of shadow maps. _(Planner's call.)_ There
is no setting to put the interface on top: Craig had one removed as
odd-looking and breaking immersion.

Where an existing component can't be reused as it is, a 3D-specific one is
written rather than bending the 2D one. The anti-goal about 2D and 2.5D is
about their behavior and cost, not about leaving their files untouched.

**The analysis visualizations**: built on the `analysis-3d` branch (cut from
`board-views`), by `2026-12-02-3d-analysis-visualizations-design.md`, which
holds what Craig decided:

- **The evaluation bar**, as the fill of the unplayed-pieces panel under the
  pieces, drawn in the scene.
- **The suggested moves.** Each stack move is one flat arrow that hops from
  stack top to stack top along the move, with its counts on badges; each
  suggested placement is a small piece on its square. They are drawn marks:
  unlit, no shadow, hidden by a piece in front.

#### Animation

**Status:** built, except smoother motion (in progress, below).

- **Pieces travel through the air**, not in straight lines _(Craig's
  direction)_. A placed piece comes from its reserve stack. In a stack move
  every carried piece leaves together and flies to its own square.
- **Nothing passes through anything.** Each flight's height comes from a
  clearance solver that keeps it clear of every stack, reserve pile and mini
  pile on its way, and of the other pieces in flight, under a ceiling set by
  the key lamp's shadow range so that a flying piece keeps its shadow.
- **A capstone flattening a wall** lands on top of the standing wall and
  rides down on it as it falls flat, so it never sinks into the wall.
- **A stack moved by taps** slides along the board in the hand, as PlayTak's
  does; only the hand's last piece flies to its square _(Craig's direction)_.
- Lifting pieces to select them, and setting them back, is a short straight
  move.
- **Timing:** a flight lasts 0.3 s, plus 90 ms for each square beyond the
  first, so each piece lands when its sound plays (section 7). The 2D
  board's transitions take the same 0.3 s, so the views keep pace.
- **An undo is immediate**, as on the 2D board. _(Planner's call.)_ Stepping
  back plays the flights in reverse. Loading another game or board size
  jumps.
- **Navigation** follows the same rules on the 2D and 3D boards _(Craig,
  2026-11-18)_:
  - **Scrolling with the wheel:** a new step first finishes whatever is still
    moving, then animates its own move. A wheel step worth several plies
    draws all but the last at once, with no animation, and animates only the
    last.
  - **Everything else** (buttons, hotkeys, clicking a ply, a move played, a
    live move, undo and redo): nothing is snapped to its end; what is still
    moving carries on from where it is drawn to its new place.
  - **Dragging the Scrub Bar** doesn't animate.
  - A jump of several plies that animates (clicking a ply further on, for
    example) lets the moving pieces pass each other, as 2D's sliding pieces
    do, while still clearing standing pieces (controller's ruling; Craig was
    asked and may overrule).
- `animateBoard` and `animateScrub` are honored.
- **Board turns and flips animate** _(Craig's direction)_:
  - A turn (90° either way, or 180°) is rigid and full size: the square part
    of the board, with everything on it, lifts just clear of whatever its
    corners sweep over (the frame's lip, or reserve stacks), turns and
    settles. Nothing shrinks _(Craig: "Shrinking things that are supposed to
    appear physically solid breaks immersion.")_. The lifted board is a slab
    with some thickness, over a well with a floor.
  - A flip sends each piece flying to its mirrored square _(Craig: "The arc
    seems most realistic")_, staggered so that pieces crossing the mirror
    line don't pile up.
  - The small in-board labels hide for the turn and come back after it; the
    frame's coordinates change in place.
  - A new turn carries on from the pose in progress. A position that arrives
    during a turn ends the turn at once, then its pieces fly.
  - A turn ends exactly where an unanimated turn puts everything, and is
    immediate when board animation is off.

**Smoother motion.** **Status:** in progress. Craig found the 3D motion
jerky and asked that it "feel buttery smooth yet responsive", using the 2D
board's tween curve and a smooth path through the air _(2026-11-18)_:

- Progress along a flight follows the 2D board's own timing curve, so pieces
  in 2D and 3D start and stop alike.
- The path is one smooth arch, with no corners, leaving and arriving with
  little or no speed, so a piece lifts off and sets down gently. The tap
  move's slide is smoothed the same way.
- It must not feel slower: durations stay as above, and a piece visibly
  starts moving within the first frame or two.
- A motion that replaces one in flight starts from the piece's current
  speed rather than from rest, where that keeps it clear of everything.

### 7. Sound

**Status:** built and on `dev`, in all three views. Sounds that follow the
material are proposed with the materials plan.

Pieces make a sound when they land _(Craig's direction)_: the "clack". It is
part of how a set feels, so it must be believable, not a stand-in.

**The sounds.** _(From the prototype.)_ There are seven, and one event built
from two of them:

| Sound             | On the board | On a stack |
| ----------------- | ------------ | ---------- |
| A flat lands      | measured     | measured   |
| A capstone lands  | measured     | measured   |
| A wall lands      | derived      | derived    |
| A wall falls flat | (none)       | derived    |

**A wall flattened** is the capstone landing on a stack, followed 55 ms later
by the wall falling flat.

- **Board and stack are different sounds.** A piece set on bare board and a
  piece set on another piece measured differently enough to hear: on a stack
  it is brighter and taps a second time within 10 ms. _(My call to keep the
  distinction, accepted with the prototype.)_
- **Measured** means taken from Craig's clack-test recording of stone pieces
  on an oak table: for each third-octave band from 125 Hz to 12.7 kHz, how
  loud it is and how fast it dies, plus the times and levels of the
  after-taps as the piece rocks flat. **Derived** means built from the
  measured ones, because the recording has no wall: a wall is the flat's
  table shifted a band higher, shorter and quieter, with more chatter.
- The source clip was a phone recording and sounded tinny, so Craig retuned
  the whole set with more low end and a duller tilt (`RECORDING` in
  `src/sound/clack.js`). That retune is his; nothing else changes it.

**How a sound is made.** _(From the prototype. Each point fixed something
that was audibly or measurably wrong.)_

- Every sound is synthesized in the browser; no audio files are shipped.
- A landing is a few impacts: the first, then quieter after-taps over the
  next 40 ms. Each impact sets every band ringing at its measured level and
  lets it die at its measured rate, which for most bands is within 10 ms.
- Each band is about three resonances spread across it. One per band leaves
  peaks in the spectrum that the ear takes for a note.
- Every resonance starts from rest and swells over the contact time (about
  half a millisecond) before it dies. Starting at full strength adds a click
  that a real impact doesn't have.
- No two are alike: each gets its own resonances, and pitch and loudness
  wander a few percent. The after-taps' times wander too.
- Making a sound takes real time: about 13 ms for a flat and 22 ms for a
  flattened wall on a desktop, and 45 to 150 ms with the processor slowed
  sixfold to stand in for a phone. So sounds are made ahead of need, in idle
  time: two of each are kept ready, each is used once and replaced, and a
  sound is made on the spot only when none is ready. Playing one that is
  ready costs about a tenth of a millisecond.

**When each plays.**

- A piece landing sounds at the moment it lands. In 3D that is the end of
  its flight; in 2D and 2.5D, as the piece's transition ends.
- "On a stack" is chosen when the square already holds a piece.
- In a stack move, each square the pieces are dropped on sounds once, in
  order, as each drop lands. In 2D and 2.5D, where the pieces all arrive
  together, the drops follow each other 90 ms apart. _(My call.)_
- A stack moved by taps, or by the move hotkeys, is set down piece by piece
  before the move is complete. Each one sounds what it sets down, as it
  lands _(Craig's direction)_.
- Pieces called back from a stack move sound as they return.
- A move that arrives while eight or more landings are still to sound is
  silent, so a burst of moves after a reconnect doesn't rattle. _(My call.)_
- A capstone flattening a wall plays the flattened-wall sound in place of the
  capstone's own.

**The sound follows the material.** **Status:** proposed with the materials
plan; until it is built, every piece in every view makes the measured sound.

| The piece landing is    | Sound                              |
| ----------------------- | ---------------------------------- |
| in 2D or 2.5D           | The measured (stone) sound         |
| stone, in 3D            | The measured sound                 |
| wood, in 3D             | Lower, duller, a softer contact    |
| metal, in 3D            | Higher, brighter, a harder contact |
| untextured, in 3D       | "None": stone on a tablecloth      |
| glass, in 3D (proposed) | Higher and brighter than metal     |

- In 3D, pieces sound like their material, and texture "none" has its own
  sound: a little more muted, like stone on a table under a tablecloth
  _(Craig's decisions)_. Whether 2D and 2.5D keep the stone sound or also
  play "none" is open.
- Wood and metal are the measured sound altered by the numbers in
  `MATERIALS` in `clack.js`. Craig judged them good. The numbers for "none"
  and glass are the plan's, to be judged by ear.
- The material that counts is that of the piece that lands: its face's slot
  (a flat's or wall's flats' material, a capstone's capstone material). In a
  stack move a drop takes the material of the piece on top of what is
  dropped. What it lands on changes the sound only between board and stack.
  _(My call.)_

**The setting** has three choices _(Craig's direction)_:

| Choice         | Plays on                                               |
| -------------- | ------------------------------------------------------ |
| **Off**        | Nothing.                                               |
| **Live games** | New moves arriving in a live online game, as an alert. |
| **Every move** | Any move made on the board, by anyone, in any game.    |

**Navigation is always silent.** Stepping, scrubbing, playback and jumping
through a game make no sound in any view; only a move being made does.

- **Every move is the default.** _(My call. The clack is part of playing, a
  move is something the person just did or is waiting for, and the device's
  own volume governs it.)_
- The setting has a volume, is synced like other board settings, and applies
  in all three views. _(My calls.)_
- It is in Settings (under Board) and in the board menu, each as a Sound
  section _(Craig's decision)_.
- An embedded board is silent unless its URL asks for sound. _(My call: a
  page that embeds a game hasn't asked for noise.)_
- Browsers allow audio only after the user has touched the page; until then
  the board is silent, without error, and nothing is saved up to play later.
  Audio is started on the first touch or key press, not on the first sound,
  because some browsers (Safari) won't start it for a move that merely
  arrives. Not yet checked on an iPhone.
- **No tuning controls for users** _(my call)_. The app offers the three
  choices and a volume. The prototype stays the tuning tool.

### 8. Performance and quality

- **Render on demand** (built). A frame is drawn only when something
  changed: a move, a turn, an animation, a resize. An idle board draws
  nothing.
- **One draw per shape and color** (built). All flats of a color are one
  instanced mesh.
- **Loading** (built). three.js and the scene code load only when 3D is first
  turned on; a spinner shows while the scene is built. The scene is kept 60
  seconds after leaving 3D, so coming straight back is quick.
- **Budget:** 60 fps at the default quality on a current mid-range phone,
  including while pieces animate; no measurable change to load time or frame
  rate in 2D and 2.5D.
- **Shadows in motion** are redrawn in every moving frame (section 4).

**Quality tiers.** **Status:** proposed. Today the scene has one quality.
The plan proposes a per-device setting, not carried to other devices by a
backup except where unset there: **Low**, **Medium**, **High**, and
**Auto**.

| Tier   | Resolution | Pattern detail | Shadow maps | Sheen, clearcoat | Glass          |
| ------ | ---------- | -------------- | ----------- | ---------------- | -------------- |
| Low    | 1×         | 2 octaves      | 512         | not drawn        | As drawn today |
| Medium | 1.5×       | 3 octaves      | 1024        | drawn            | Fake glass     |
| High   | 2×         | 4 octaves      | 2048        | drawn            | Screen-space   |

Resolution never exceeds the screen's own. **Auto** starts at Medium (or
the tier it last kept), steps down after two slow checks of moving frames
in a row, and steps up on trial after several checks in a row that keep
pace with the display; a tier that runs slow on trial, two checks in a
row as anywhere else, is dropped for the session, and one that holds is
remembered. The trial is Craig's request _(2026-11-15)_. Auto settles
after its first five checks of a session (a trial still open then is
decided by the checks after) and keeps its tier for the rest of it; moves
drawn while an engine analyses in the tab are not judged (task 29, Craig's
request _(2026-11-30)_), but their checks count toward the five, each
once it covers as many moving frames as a judged check needs, so a session
that analyses from its start keeps the tier it started on (task 29b,
Craig's request _(2026-12-12)_). Its thresholds are provisional until
measured on Craig's devices.

## Where the work stands

Each step left the app releasable. The plans are in
`docs/superpowers/plans/`.

1. **Views** (`2026-11-12-board-views.md`). Built.
2. **A static 3D board** (`2026-11-12-3d-static-scene.md`): scene,
   geometry, layout, camera, themes, light and shadow, frame labels, board
   styles, lazy loading, WebGL fallback. Built.
3. **View controls** (`2026-11-12-3d-view-controls.md`): contact shading,
   counts in the scene, pieces in front of the interface, zoom, animated
   turns and flips; then, at Craig's direction, view easing, lower angles,
   middle-drag and two-finger turning, in-board labels in the scene, the 3D
   settings section, Turntable, Piece Borders, Buried Pieces, rings,
   see-through colors, button rows for short choices, and the export dialogs
   on settings rows. Built.
4. **Play** (`2026-11-12-3d-play.md`): input, square highlights, roads,
   picking by the board surface, the selection lift, flights, the last-move
   outline, the sliding hand, the vertical layout, the navigation rules.
   Built. Smoother motion and the shadow softness default: in progress.
5. **Sound** (`2026-11-12-piece-sounds.md`). Built and on `dev`.
6. **Materials** (`2026-11-15-3d-materials.md`): "piece" for "stone", the
   material model, textures, glass, softer lamps and full shadow ranges,
   stacking, sounds by material, quality tiers, the materials editor, and a
   theme's own materials. Proposed, awaiting Craig's approval.
7. **The rest of the board**: the evaluation bar, the analysis overlay, view
   transitions. No plan yet.

**3D merges to `dev` once it can be played on** _(Craig's decision)_. It can
now; the merge waits for Craig's play-test, his approval of the changelog
wording, and his yes.

## Left to the builder

- How the scene code is split into modules, and how it reads board state. It
  must follow the project rule: read from Vuex output, change through Vuex
  actions, never touch a Game object.
- The exact shader code, noise functions and constants. The prototypes' are
  a starting point, not a specification.
- How the sound code is organized and scheduled. What it computes is fixed by
  section 7 and the prototype's `clack.js`.
- How the scene is tested. Layout, camera, motion and theme translation are
  plain functions checked without a GPU; the scene is checked through
  Playwright, on the GPU and under software rendering.

## Decisions already made

By Craig:

- The cover render is inspiration, not a target. Faithful rendering of every
  theme, with configurable procedural materials, comes first.
- Neutral light; no warm tint. No lighting controls for users: "Lighting
  parameters should only be sheen."
- No new themes.
- Anyone with the old tilted board on gets the new 3D view; no migration.
- From the 3D prototype: piece dimensions that match the 2D board from above,
  the 2D layout, a light centered above the board, and controls for pattern
  visibility, uniqueness, stacking and sheen.
- Flats and walls are one two-toned piece: flat color on the broad faces,
  special color on the edges. A piece's border is a rim that follows its
  rounded outline, and Piece Borders can turn it off.
- Contact shading clearly darkens where a piece meets the board, but about
  as subtly as 2D.
- Pieces are always drawn in front of the header and coordinates; the
  setting that put the interface on top was removed.
- In-board coordinates and counts are drawn in the scene.
- Zoom by slider, by pinch, and on a desktop by a gesture that leaves the
  wheel to game navigation. Turning by middle-drag anywhere and by two
  fingers. A lower lowest angle.
- Turntable rotation, as the default; at the default rotation and zoom it
  looks just like Tilt. Tilt blends into a turntable view at low angles.
- View easing uses the app's CSS curve and keeps the header and the scene in
  the same frame.
- Nothing solid changes size or passes through anything. Board turns are
  rigid and full size; flips send each piece flying to its mirrored square.
- All settings for the tilted views live in the 3D section.
- Buried Pieces: fade (default 0.6), mini, or full size.
- See-through theme colors draw see-through, with opaque sides showing
  through and the contact shade scaled by opacity.
- Picking goes by the board surface; played pieces never block a square.
- The last-move mark in 3D is an outline, and every marked piece is outlined
  whole, as 2D rings each piece.
- A stack moved by taps slides like PlayTak's hand, and each piece set down
  sounds as it lands.
- Finish-then-animate applies only to scrolling with the wheel, and a wheel
  step of several plies animates only its last move.
- 3D motion uses the 2D board's tween curve and a smooth path; shadow
  softness defaults to 4.
- Synthesized sounds for placing a flat, a wall and a capstone, and for
  flattening a wall, playing on live-game moves only or on every move made,
  and never during navigation. They must be believable: the third pass of
  the sound prototype, measured from his recording, is the standard.
- For materials: one material for everything with overrides; materials saved
  in a theme, the person's own shown over a theme's, and a theme's copied to
  the person's; the slots listed in section 5; materials take the theme's
  colors; the parameter list with clearcoat added; a see-through color is
  glass, with Opacity and Frost; glass by tier as the spike recommended; in
  3D, sounds follow materials, and untextured pieces play a muted "none"
  sound; "piece" replaces "stone" in the app's wording.
- Materials in 2D and 2.5D are tabled.
- 3D is playable at its first release: the branch merges once it can be
  played on.

Calls made in writing the design, each marked _(my call)_ above:

- The D hotkey toggles between 2D and the tilted view used last.
- The Embed dialog doesn't offer the view; a URL can still select it.
- At zero tilt the 2D board governs size and position; under tilt 3D fits
  its own layout and doesn't refit as stacks grow.
- Sound is synced and applies in all three views.
- A piece landing on a stack sounds different from one landing on the board.
- Every move is the default sound choice; embeds are silent unless asked.
- In 2D and 2.5D a spread stack's drops sound 90 ms apart.
- A landing takes the material of the piece that lands, not of what it lands
  on.
- Users get no sound tuning controls.

Calls made by the planners and the controller while building, marked in the
text: zoom range and reset gestures; zoom as a factor on the container's
transform; contact shading as a decal; the front layer as a second pass of
the same context; flights timed to the sounds; undo jumps; shadows redrawn
in every moving frame; animated multi-ply jumps letting moving pieces pass
each other; the header turning with the board in Turntable.

## Open questions

Awaiting Craig:

- **Approval of the materials plan**, and with it everything marked
  "proposed" above. Its own open questions:
  - 2D and 2.5D's default sound: keep the stone sound, or play "none" for
    untextured pieces there too, as 3D does?
  - Glass Opacity overrides the color's opacity in 3D only, so 2D and 2.5D
    still show the theme's. Should it write the theme color's opacity
    instead (2D then matches, but a global setting would edit a theme)?
  - An explicit None on a see-through color is opaque, so a theme's
    see-through flats turn opaque the moment someone sets Flats to None. Is
    that wanted, or should None behave like unset?
  - Glass for the board, frame and table: not offered. Wanted?
  - The numbers for the glass and "none" sounds, by ear.
  - At Medium and High the header and coordinates draw over glass pieces
    that overlap them. Acceptable, or should those pieces fall back to Low's
    drawing?
  - Auto's thresholds and Low's fill-lamp shadows need the `?tune3d` readout
    from the device that showed the shadow flicker (asked before, not yet
    answered).
  - Quality in a backup: the device's (filled in only where unset), or never
    exported?
- **The outline's bottom line at low angles.** Craig saw a single marked
  flat lose its bottom line at some low angles; it could not be reproduced
  and needs his device's details.
- **The header in Turntable mode** turns with the board and reads upside down
  from behind. A header that stays upright or detaches is a design question
  not yet put to a decision.
- **Animated jumps of several plies** let moving pieces pass each other.
  Craig may prefer no animation for them.
- **Walls during a board turn** counter-turn 90° against their square, as
  the turn's brief prescribed; left for Craig to judge.
- **A suggestion offered to Craig, not decided:** speeding up animations in
  flight to match the rate of stepping.
- **The play-test, the changelog wording, and the merge to `dev`.**
