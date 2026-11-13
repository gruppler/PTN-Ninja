# 3D View Controls Implementation Plan (plan 3a)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The static 3D board gets what Craig asked for after seeing it: contact shadows clearly dark where a piece meets what it stands on, pieces drawn in front of the header and coordinates (with a setting to put the interface back on top), zoom by slider, pinch and Ctrl/Cmd+wheel, and board rotations and flips that animate. Each task lands on the dev site for Craig to judge as it is finished.

**Architecture:** Everything stays in the lazy `scene3d` chunk and behind `sceneWanted` / `sceneShowing` in `Board.vue`. New plain modules (no three.js): `marks.js` (what the board marks: stack counts here, highlights and roads in plan 3b) and `motion.js` (paths of animated pieces). New three.js modules: `contact.js` (the contact shade decal) and `counts.js` (stack counts in the scene). `scene.js` gains a second pass that draws only the pieces into a transparent 2D canvas above the DOM, a frame loop that runs only while something animates, and a `snapshot()` for tests. Zoom is a factor on the container's CSS transform, after the fit, so the camera keeps following the DOM exactly as it does now.

**Tech Stack:** Vue 2.6, Quasar 1, Vuex 3, webpack 4, three.js 0.187.0, Playwright e2e (`tests/e2e`). No unit-test runner: plain functions are tested in the page through `window.app.$scene3d()`.

**Spec:** `docs/superpowers/specs/2026-11-12-photoreal-3d-board-design.md`, as amended on 2026-11-12: section 3 (Zoom), section 4 (Contact shading), section 6 (Pieces are in front of the interface; Counts on stacks; Board rotations animate), step 3 of "Order of work". This is plan 3a of 3a/3b. Plan 3b (`2026-11-12-3d-play.md`) makes the board playable and builds on this plan's frame loop, `snapshot()`, `marks.js` and `motion.js`.

**Before Task 1:** the controller rebases `board-views` onto `dev` (0caf7789 or later; the ledger says it rebases cleanly). Plan 3b's sound timing assumes dev's tap-by-tap set-down sounds in `src/boot/sound.js`.

### What this plan leaves to later plans

| Left out here                                                                                                               | Plan | Meanwhile                                                                                |
| --------------------------------------------------------------------------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------------- |
| Pointer input, picking, selection lift, square highlights, roads, last-move outline, arcs, shadows giving way during motion | 3b   | Display only. Moves jump; only rotations animate.                                        |
| Textures, material and lighting controls, stacking, quality tiers                                                           | 4    | Plain lit colours, Soft rig, Medium. The 3D settings section made here is where they go. |
| Rings, eval bar, analysis overlay, vertical layout, view transitions                                                        | 6    | As plan 2.                                                                               |

### Established before writing (and how)

- **Why contacts look pale, from `lights.js` and `scene.js`:** the five lamps hang at 0.958-1.0 H over the board's centre (H about 12 squares on a 6×6 board), so a flat (0.1875 thick) throws a shadow at most about 0.09 of a square past its edge, which the VSM blur (radius 4) then softens; the hemisphere fill (0.2) and environment (0.3) cast no shadow. Neither less fill inside the shadow nor sharper maps can darken a band that the lamps barely shade, so the darkening is authored: a decal.
- **The header can't move into the scene cheaply:** `GameTimer.vue` redraws its clocks every animation frame while they run (`requestAnimationFrame(tick)`, line 167). As textures in the scene they would keep a board at rest drawing. `TurnIndicator.vue` and `GameTimer.vue` take no clicks (only a right-click `prevent`), so pieces may cover them for input as well.
- **Zoom can't be shared with 2.5D:** `Board.vue`'s `zoomFit` measures the transformed container and stones with `getBoundingClientRect` and multiplies into `this.scale` on every ply, tilt and resize, so a zoom inside the 2.5D transform would be measured and fitted away. The 3D branch of `CSS3DTransform` is computed (`sceneFit`), so a factor after it is exact.
- **The DOM over the canvas** is inside `.board-container` (`preserve-3d`, `z-index: 0`, its own stacking context). A canvas after the container in `.board-space`, absolutely positioned with `z-index: 1`, paints above all of it; `.board-space` has a `perspective` style and so is a stacking context itself, which keeps the board menu buttons (outside it) on top.
- **Rotation codes:** `ui/ROTATE_LEFT`, `ROTATE_RIGHT`, `ROTATE_180`, `FLIP_HORIZONTAL`, `FLIP_VERTICAL` (store `ui/actions.js` 447-470) change `boardTransform` `[r, f]`; `layout.squares` and `pieceTransforms` already place everything from it. A change with the same `f` is a rotation; a change of `f` is a reflection (across a vertical, horizontal or diagonal line).
- **Not established:** how fast `drawImage` of a WebGL canvas into a 2D canvas is on iOS Safari. Task 3 measures it in Chromium, GPU and software; Craig's phone is the check on Safari (see "After the last task").

## Global Constraints

- **Nothing for people who never open 3D.** No three.js in any script the page loads at the start; no new work on the 2D or 2.5D paths. While the 3D view is not chosen, the only new code that runs is the check of whether it is (`sceneWanted`, `sceneShowing`), and watchers and handlers that read it and return at once. Nothing is measured, drawn, listened for or followed on behalf of the scene outside the 3D view: listeners the scene needs are added when `sceneShowing` turns on and removed when it turns off.
- **A board at rest draws nothing.** The frame loop runs only while something animates and stops when it ends. Shadow maps are redrawn only when a piece, the layout or the theme changes (and every frame while pieces move), never for a tilt or a zoom.
- **No post-processing passes.** Neutral white light, `NoToneMapping`.
- **Everything the scene loads is same-origin** and generated: no CDN, no image or font files.
- 2D and 2.5D behave exactly as they do now. `.board-space.board-scene` means the scene is showing.
- Read state from the Vuex store and change it through Vuex actions. Never touch or listen to a Game object.
- New i18n strings go in `src/i18n/en-us/index.js` in alphabetical order within their category.
- three.js is pinned at `0.187.0`. Import the core from `"three"` and addons from `"three/examples/jsm/…"`.
- Run `npx prettier --write` on every file you modify; the build lints `src/` with Prettier's rules.
- **Dependencies:** this worktree's `node_modules` is hard-linked to the main checkout's. Never run `yarn add`, `yarn install` or `npm install`.
- **Servers:** a dev server for this worktree runs on `http://localhost:8083` and hot-reloads. Never start, stop or restart a server. Never use port 8081. Never run `quasar build` or any other build.
- **Tests:** `cd /home/gruppler/Projects/PTN-Ninja/.worktrees/board-views/tests && npx playwright test -c playwright.worktree.config.js e2e/<spec> --trace off`. That config is local and uncommitted; do not commit it or edit the committed one.
- **WebGL tests** pass both on the GPU (`WEBGL_ARGS="--use-angle=gl"` before the command) and under software rendering (no prefix). Run both for every spec you touch. A test that makes a context first does `test.skip(!(await hasWebGL(page)), "no WebGL")`. Software rendering takes seconds a frame: wait with `expect.poll(…, { timeout: 30000 })`, never a fixed `waitForTimeout` for something that should happen, never a frame-time assertion, never exact pixel values. `board-3d.spec.js` keeps its file-level `test.describe.configure({ timeout: 180000 })`; a new spec that makes contexts has the same line.
- **Looking at the real thing:** where a step says "look", write a throwaway script outside the repository that requires `/home/gruppler/Projects/PTN-Ninja/tests/node_modules/@playwright/test`, launches `chromium` with `args: ["--disable-web-security", "--use-angle=gl"]`, opens `http://localhost:8083/` in a context with `deviceScaleFactor: 2`, sets up the view and saves screenshots. Read each image and say in your report what you saw. Do not commit the script or the images.
- **Commits:** `git add <files>` and `git commit` on `board-views`, subject in plain words under 72 characters, no trailers. Never push. Never use the `commit-and-push` skill. Never edit `src/changelog.json`, the `package.json` version, or anything in `changelog/` (the controller writes the entries).

## Review Focus

- **The colours from straight above** stay plan 2's: piece tops, bare squares and dark themes read as before. Task 1, test "pieces darken the board where they touch it" (the bare square), and the unchanged `scene-theme.spec.js` and "dark board colours stay dark".
- **A phone or an old GPU** gets no second WebGL context, and a lost context takes the front layer with the scene. Task 3, tests "pieces are drawn in front of the interface" (no extra context) and "a lost context falls back and comes back" (extended).
- **The interface on top** is exactly plan 2's picture. Task 3, test "the interface can go back on top".
- **A trackpad or wheel on a desktop:** the plain wheel still navigates in 3D; Ctrl/Cmd+wheel zooms and navigates nothing; outside 3D nothing changes. Task 4, tests "Ctrl+wheel zooms and the wheel navigates" and "outside 3D the wheel is as it was".
- **A pinch** zooms and never tilts. Task 4, test "a pinch zooms and doesn't tilt".
- **A zoomed board** keeps the DOM on the scene and its centre where it was. Task 4, tests "zoom keeps the board's centre" and "the DOM over the canvas lines up with the scene" (extended).
- **Every rotation and flip** ends exactly where an unanimated one would, in all eight transforms, and the in-board labels never disagree with the pieces mid-way. Task 5, tests "every turn ends where an unanimated turn would" and "the in-board labels are hidden while the board turns".
- **A board at rest draws nothing**, with the front layer and after a turn. Tasks 3 and 5, the extended "a board at rest draws nothing…".

## File map

| File                                                                                                                       | Responsibility                                                                                           |
| -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `src/scene3d/contact.js`                                                                                                   | New. three.js: the contact shade, one instanced decal for every resting piece.                           |
| `src/scene3d/counts.js`                                                                                                    | New. three.js: stack counts lying on their stacks, one instanced draw over a glyph atlas.                |
| `src/scene3d/marks.js`                                                                                                     | New. Plain: what the board marks, from store state. Here: `stackCounts`. Plan 3b adds squares and roads. |
| `src/scene3d/motion.js`                                                                                                    | New. Plain: easing and the paths of animated pieces. Here: turns and flips. Plan 3b adds arcs.           |
| `src/scene3d/layout.js`                                                                                                    | Adds `contactShades`, `boardTurn`.                                                                       |
| `src/scene3d/camera.js`                                                                                                    | Adds `zoomed`.                                                                                           |
| `src/scene3d/theme.js`                                                                                                     | Adds `textLight`, `textDark` to `sceneTheme`.                                                            |
| `src/scene3d/scene.js`                                                                                                     | Contact shade, counts, front pass, frame loop, turns, `snapshot()`.                                      |
| `src/scene3d/index.js`                                                                                                     | Exports `marks`, `motion`.                                                                               |
| `src/components/board/BoardScene.vue`                                                                                      | Counts, the front canvas, turn detection, `animate`.                                                     |
| `src/components/board/SceneOverlay.vue`                                                                                    | Corner counts from `marks.stackCounts`; hidden while the board turns.                                    |
| `src/components/board/Board.vue`                                                                                           | Front canvas element, zoom (state, gestures, transform), turn flag.                                      |
| `src/store/ui/state.js`, `src/settings/registry.js`, `src/components/controls/BoardToggles.vue`, `src/i18n/en-us/index.js` | The 3D settings section and its two settings.                                                            |

---

### Task 1: Contact shading

**Files:**

- Create: `src/scene3d/contact.js`
- Modify: `src/scene3d/layout.js`, `src/scene3d/scene.js`
- Test: `tests/e2e/scene-layout.spec.js`, `tests/e2e/board-3d.spec.js`

**Interfaces:**

```js
// layout.js. One shade per placement (pieceTransforms' output), lying on what
// the piece stands on. Footprints in squares, before the yaw:
//   flat: width FLAT_SIZE, depth FLAT_SIZE, radius FLAT_RADIUS
//   wall: width FLAT_THICKNESS, depth FLAT_SIZE, radius FLAT_RADIUS (a flat
//         stood on edge about z, as scene.js's onEdge turns it)
//   cap:  width CAP_DIAMETER, depth CAP_DIAMETER, radius CAP_DIAMETER / 2
// y is the placement's y plus CONTACT_LIFT (0.0005).
export function contactShades(placements)
// → [{ id, x, y, z, yaw, width, depth, radius }]

// contact.js
export const CONTACT_STRENGTH = 0.55; // the share of light taken at the edge
export const CONTACT_SPREAD = 0.12;   // squares from the edge to nothing
export function createContactShade(parent)
// → { set(shades), count(), dispose() }

// scene.js, on the object createScene returns
snapshot()
// → { pieces: [{ id, color, kind, x, y, z, yaw, scale, ... }], contacts: number }
//   pieces as drawn now, sorted by id: every field the placement was given,
//   plus scale (1 until Task 5); contacts is the number of shades
stats() // gains `contacts`: shades drawn in the last frame
```

**Approach.** One `InstancedMesh` of a unit plane, each instance scaled to its footprint plus `CONTACT_SPREAD` on every side and turned by its yaw, with an instance attribute for the footprint's half-width, half-depth and corner radius. A `ShaderMaterial` evaluates the rounded-rectangle distance `d` from the footprint (negative inside) and writes `1 − CONTACT_STRENGTH · (1 − smoothstep(0, CONTACT_SPREAD, d))`; blending multiplies the colour already drawn (`CustomBlending`, `dst = dst × srcColor`, alpha left alone), so the shade only darkens and never tints. `depthWrite: false`, `polygonOffset`, no shadows cast or received, drawn after the opaque meshes, `frustumCulled = false`. `setPieces` hands `contactShades(pieces)` to it. A shade under a piece of the same footprint is hidden by that piece; walls and capstones on flats show theirs.

- [ ] **Step 1: Failing tests.**
  - `scene-layout.spec.js` "each piece's contact shade is its footprint": load `[Size "6"]\n\n1. a1 f6 2. b1 e6 3. Cc3 Sd4`; with `pieceTransforms` as `buildScene` calls it (transform `[0, 0]`, unplayed shown), `contactShades` has one entry per placement, the same ids; the piece on b1 (find its id as the one whose `board.pieces[id].square === "b1"`) gives `{ x: -1.5, y: 0.0005, z: 2.5, width: 0.5, depth: 0.5, radius: 0.05 }`; the capstone on c3 gives `width 0.5, depth 0.5, radius 0.25`; the wall on d4 gives `width 0.1875, depth 0.5, radius 0.05` and its placement's yaw (`toBeCloseTo`, 6 digits).
  - `board-3d.spec.js` "pieces darken the board where they touch it" (top level, `buildScene`): with the camera at `[0, 0.3]`, luminance at `[-1.5 + 0.28, 0, 2.5]` (just past b1's edge, on the side toward the lamps) and at `[-1.5 + 0.55, 0, 2.5]` (a quarter square further); then `setPieces` without b1's piece, `render()`, read both again. The near point is at least 25 levels darker with the piece; the far point within 4. `stats().contacts` equals the number of pieces given.
- [ ] **Step 2:** run them; see them fail.
- [ ] **Step 3:** implement `contactShades`, `contact.js`, and its use in `scene.js` (`snapshot`, `stats().contacts`, dispose).
- [ ] **Step 4:** both tests pass; `scene-theme.spec.js`, `scene-layout.spec.js` and `board-3d.spec.js` pass, GPU and software.
- [ ] **Step 5: Look.** Classic and aether, 6×6, the position `1. a1 f6 2. b1 e6 3. Cc3 Sd4 4. c4 d3 5. c4- Sd5`, at `[0, 0.65]` and `[0, 0]`, before (set `CONTACT_STRENGTH` to 0 for that one shot, then back) and after. Tune `CONTACT_STRENGTH` within 0.35-0.7 and `CONTACT_SPREAD` within 0.06-0.2 until the edge is clearly dark and the shade is gone well before the next square; report the values and what you saw.
- [ ] **Step 6:** Prettier, commit: "Shade the board where 3D pieces touch it".

---

### Task 2: Stack counts in the scene

The centred counts (and, once plan 3b gives the board input, a stack's count while hovered or in hand) lie on the top piece in the scene, so that pieces in front of the interface (Task 3) don't cover the count of the stack they belong to. Corner counts and in-board coordinates stay DOM.

**Files:**

- Create: `src/scene3d/marks.js`, `src/scene3d/counts.js`, `tests/e2e/scene-marks.spec.js`
- Modify: `src/scene3d/index.js`, `src/scene3d/theme.js`, `src/scene3d/scene.js`, `src/components/board/BoardScene.vue`, `src/components/board/SceneOverlay.vue`
- Test: `tests/e2e/scene-marks.spec.js`, `tests/e2e/board-3d.spec.js`

**Interfaces:**

```js
// marks.js. Plain. `ui` and `game` are the store's state.ui and state.game,
// `disabled` is getters["game/disabledOptions"]. The rules are Piece.vue's
// stackCount (centred) and Square.vue's cornerStackCount, ported exactly:
// shown with ui.stackCounts, or on the hovered square, or on a selected
// square; on the square the hand is over, the count in hand (on the move's
// first square: picked minus dropped; later: that square's drop count);
// otherwise the stack's height when over 1. Centred when ui.centerStackCounts
// or the small axis labels are on, else in the corner. `dark` is the theme's
// player{color}{Flat|Special}Dark for the top piece.
export function stackCounts({ ui, game, disabled })
// → { centered: [{ coord, pieceId, text, dark }], corner: [{ coord, text }] }
//   text is a string; sorted by coord

// theme.js: sceneTheme(theme) gains
//   textLight, textDark: the theme's textLight / textDark, made opaque

// counts.js
export function createCounts(parent, invalidate)
// → { set(list, style), place(positions), count(), dispose() }
//   list: [{ pieceId, text, dark }]; style: { font, light, dark, size }
//   positions: Map pieceId → { x, top, z, scale }

// scene.js
setCounts(list, { font, light, dark, size })
// size is the text's height in squares: min(0.15, 15 / layout.unit), as the
// DOM's font-size min(0.15em, 15px) on a square
snapshot() // gains counts: [{ pieceId, text, x, y, z }]
stats()    // gains counts
```

**Approach.** One `InstancedMesh` of quads with an unlit transparent material (`MeshBasicMaterial`, `depthWrite: false`, `polygonOffset`) over a canvas atlas of 64-px cells, a cell per distinct `(text, dark)` drawn when first needed (1024×1024 holds 256; clear and redraw when it fills). The quad lies flat on its piece's top face (`y = placement.y + PIECE_HEIGHT[kind]·scale + 0.002`), reading upright on the screen at zero tilt (text top toward −z), sized to `size`. Counts are placed from the drawn placements whenever pieces are placed, so they move with their pieces in Task 5. They cast and receive no shadows. Font: the container's computed `font-family`, as `giveLabels` reads it; redraw once `document.fonts.load` resolves, as labels.js does.

`BoardScene.vue`: a computed `counts` (null outside 3D) from `stackCounts(...)`.centered, and a watcher handing it to `scene.setCounts` with `textLight`/`textDark` from `colors`. `SceneOverlay.vue`: its cells take corner counts from `stackCounts(...).corner` and draw no centred counts; its own count code goes.

- [ ] **Step 1: Failing tests.**
  - `scene-marks.spec.js` "stack counts follow the 2D board's rules": `openApp`, load `[Size "5"]\n\n1. a1 e5 2. c3 Sc4 3. Cd3 a2 4. d3< b2` (c3 ends as white's flat under white's capstone; white to move). Call `marks.stackCounts` with the live store each time. (a) Defaults (`stackCounts` off, `centerStackCounts` off, `axisLabelsSmall` true): `{ centered: [], corner: [] }`. (b) `stackCounts` on, `axisLabelsSmall` off: `corner` is `[{ coord: "c3", text: "2" }]`. (c) Also `centerStackCounts` on: `corner` empty, `centered` is `[{ coord: "c3", pieceId: <c3's top id>, text: "2", dark: <state.ui.theme.player1SpecialDark> }]`. (d) Back to the defaults, so counts are centred (the small axis labels are on); `game/HOVER_SQUARE` `"c3"`: `centered` has c3 "2"; `HOVER_SQUARE` null: nothing. (e) Defaults; `game/SELECT_SQUARE` c3 (both pieces in hand): `centered` has c3 "2"; then `SELECT_SQUARE` d3 (one dropped there, one in hand): d3 "1", and nothing on c3. (Dispatch `SELECT_SQUARE` with `{ square: state.game.board.squares[coord], alt: false, selectedPiece: state.ui.selectedPiece }`, as Square.vue does.)
  - `board-3d.spec.js` "counts and coordinates lie over the scene": the part that checks the centred count's `translateZ` in the overlay becomes: `snapshot().counts` (poll, 30 s) has one entry, text "3", the id of b2's top piece, `x -1.5`, `z 1.5` and `y` close to `2 × 0.1875 + 0.5` (2 digits); `.scene-overlay .stack-count` has count 0. The rest of the test stands.
- [ ] **Step 2:** run them; see them fail.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** `scene-marks.spec.js`, `board-3d.spec.js` (GPU and software), `scene-theme.spec.js`, `stack-counts-hotkey.spec.js` and `scaled-counts.spec.js` pass.
- [ ] **Step 5: Look.** Classic, `[0, 0.65]`, `centerStackCounts` on, a 6×6 position with stacks of 2, 5 and 9 (some with walls and capstones on top) and one tall stack in front of a shorter one: the count sits on each top face at the 2D size, and the nearer stack hides the farther one's count. Compare a zero-tilt shot with 2.5D at zero tilt: the counts are where the DOM put them.
- [ ] **Step 6:** Prettier, commit: "Lay stack counts on their stacks in the 3D scene".

---

### Task 3: Pieces in front of the interface

**Files:**

- Modify: `src/scene3d/scene.js`, `src/components/board/BoardScene.vue`, `src/components/board/Board.vue`, `src/store/ui/state.js`, `src/settings/registry.js`, `src/components/controls/BoardToggles.vue`, `src/i18n/en-us/index.js`
- Test: `tests/e2e/board-3d.spec.js`, `tests/e2e/settings.spec.js`

**Step 1 is a measured comparison, and it decides what is built.** The expected answer, built in Steps 3-6, is **(a)**:

- **(a) A front pass of the same context, copied.** Each frame the scene first renders with the clear colour transparent, the table, frame, panel, squares and insets writing depth only (`colorWrite = false`), and the frame labels hidden: what remains is the pieces and what lies on them (contact shades, counts; plan 3b adds outlines). That frame is copied with `drawImage` into a 2D canvas above the DOM. Then the normal frame is drawn. Shadow maps are updated by the first of the two renders only. The WebGL context becomes `alpha: true` so the copy has transparent pixels; the normal frame clears opaque, so nothing else changes.
- **(b) A second WebGL context** drawing the pieces on a canvas above the DOM: a second renderer, geometry, materials, environment map and five shadow maps, all updated with the first.
- **(c) The header in the scene:** not measured. Its clocks redraw every animation frame while they run (`GameTimer.vue:167`), so in the scene they would keep a board at rest drawing; names, flat counts and komi animate with CSS transitions. Ruled out.

Measure in a throwaway script (GPU and software, 1280×800, pixel ratio 1.5, the Task 2 look position at `[0, 0.65]`): for (a), `renderer.info.render.calls` of each pass, the time of 20 forced frames with and without the front pass, the time of the `drawImage` alone, and the front canvas's pixel bytes; for (b), make a second scene with `createScene` on another canvas, and record its `renderer.info.memory` (geometries, textures), its shadow-map bytes (sum of `mapSize.x × mapSize.y × 8 × 2` per lamp: VSM keeps a map and a blur target) and the time of its frame. Put the numbers in your report as a table. **Build (a) unless** the front canvas reads empty where a piece is drawn (copy failed), or (a)'s front pass plus copy costs more than the normal frame itself on the GPU. In either case stop and report `BLOCKED` with the numbers: the controller decides whether (b) is built. If (b) is built, the plan for it is: the front context makes no environment map of its own (a flat ambient instead), shares no objects with the first (three.js can't), disposes and releases its context whenever the interface is put on top, and on either context's loss the scene falls back to 2.5D as now; on a device that refuses the second context, the interface stays on top and nothing is said.

**Interfaces (for (a)):**

```js
// scene.js
createScene(canvas, options) // the context is made with alpha: true
setFront(canvas2d)  // a 2D canvas above the DOM, or null for no front pass;
                    // sized by the scene to the drawing buffer on setFront
                    // and setSize (its CSS size is its owner's); asks for a
                    // frame
stats() // gains frontFrames (frames drawn with a front pass) and frontCalls
        // (draw calls of the last front pass, 0 without one)

// BoardScene.vue
props: { front: Function } // returns the front canvas or null
methods: { giveFront() }   // hands front() to scene.setFront; called on
                           // mount, on restore, and when Board asks

// Board.vue
// <canvas ref="sceneFront" class="board-scene-front"
//         v-if="sceneShowing && !$store.state.ui.board3DInterfaceOnTop" />
// placed after .board-container; BoardScene gets ref="scene" and
// :front="() => $refs.sceneFront || null"; a watcher on the v-if's value
// calls $refs.scene.giveFront() in $nextTick.
// .board-scene-front: position absolute, inset 0, width/height 100%,
// z-index 1, pointer-events none.

// store ui defaults
board3DInterfaceOnTop: false
boardMenuSections: { ..., scene3d: false }

// registry.js: CATEGORIES board gains { id: "scene3d",
//   label: "settings.sections.board.scene3d" } after "view"
ui("board3DInterfaceOnTop", {
  label: "Interface Over Pieces",
  category: "board",
  section: "scene3d",
  disabledWhen: (rootState) => getBoardView(rootState.ui) !== "3d",
  disabledHint: "settings.requires3D",
  sync: "board3D",
})
// BoardToggles.vue SECTIONS gains { key: "scene3d", category: "board",
//   section: "scene3d" } after "view"
// i18n: "Interface Over Pieces"; settings.requires3D: "Requires the 3D View";
//   settings.sections.board.scene3d: "3D"
```

- [ ] **Step 1:** the measured comparison above. Report it before going on.
- [ ] **Step 2: Failing tests** (`board-3d.spec.js`, "with WebGL"):
  - "pieces are drawn in front of the interface": load `[Size "6"]\n[TPS "x2,1212121212,x3/x6/x6/x6/x6/x6 1 6"]` (a ten-high stack on c6), rotation `[0, 1]`. Project the top centre of c6's stack (`[-0.5, 10 × 0.1875, -2.5]`) with the BoardScene's camera. Precondition: that point is inside `.turn-indicator`'s bounding rect (if it isn't, make the stack taller, up to twenty, rather than changing the tilt, and say so). The front canvas exists; poll until its pixel there (via `getContext("2d").getImageData`, at the point times the canvas's width / CSS width) has alpha 255, and the pixel over e2's centre (`[1.5, 0, 1.5]`) has alpha 0. `stats().frontCalls` > 0. No second WebGL context: the page has exactly one canvas whose `getContext("webgl2")` is not null (check each canvas in `.board-space`).
  - "the interface can go back on top": `board3DInterfaceOnTop` true → `.board-scene-front` count 0, and after the next frame `stats().frontCalls` is 0; false → the canvas is back and the c6 pixel is opaque again (poll).
  - "a board at rest draws nothing, and a tilt leaves the shadows alone": also asserts `frontFrames` stays still at rest and moves with `frames`.
  - "a lost context falls back and comes back": also `.board-scene-front` count 0 while lost and 1 after.
  - `settings.spec.js`, new test "the 3D section holds the 3D settings": `entriesIn("board", "scene3d")` ids include `"ui:board3DInterfaceOnTop"`; with the view 2D the entry's `disabledWhen` is true; with 3D false.
- [ ] **Step 3:** run them; see them fail.
- [ ] **Step 4:** implement the front pass, the canvas, the setting and the section.
- [ ] **Step 5:** the tests pass; `board-3d.spec.js` (GPU and software), `settings.spec.js`, `board-view.spec.js` pass.
- [ ] **Step 6: Look.** The test's position at `[0, 1]` and `[0, 0.65]`, with and without the setting, classic and a dark theme: the stack covers the turn indicator by default; with the setting the picture is plan 2's. Zoom into the stack's silhouette (2× crop): no fringe where the front layer's edge meets the canvas below.
- [ ] **Step 7:** Prettier, commit: "Draw 3D pieces in front of the header and coordinates".

---

### Task 4: Zoom

**Files:**

- Modify: `src/scene3d/camera.js`, `src/components/board/Board.vue`, `src/store/ui/state.js`, `src/settings/registry.js`, `src/i18n/en-us/index.js`
- Test: `tests/e2e/scene-camera.spec.js`, `tests/e2e/board-3d.spec.js`

**Interfaces:**

```js
// camera.js. `base` is fit()'s { scale, x, y }. Returns the transform with the
// scale times `zoom` and x, y moved so that the board's centre (world
// [0, 0, 0]) projects where it did under `base`: start from
// x·zoom, y·zoom and correct by the projected error, as fit() iterates, until
// it is within 0.01 px (perspective makes the first guess slightly off). zoom
// 1 returns `base` itself.
export function zoomed({ base, zoom, rotation, metrics, layout, perspective })
// → { scale, x, y }

// store ui defaults
board3DZoom: 1

// registry.js, first in section "scene3d", before board3DInterfaceOnTop
ui("board3DZoom", {
  label: "Zoom",
  control: "slider", min: 0.5, max: 3, step: 0.1,
  category: "board", section: "scene3d",
  disabledWhen: (rootState) => getBoardView(rootState.ui) !== "3d",
  disabledHint: "settings.requires3D",
  sync: "board3D",
})
// i18n: "Zoom"

// Board.vue
data: { zoom /* from ui.board3DZoom */, zooming: false, pinching: false }
computed: { sceneView() }  // zoomed(sceneFit) while showing, else null;
                           // CSS3DTransform's 3D branch uses it
methods: {
  setZoom(value, save),    // clamps to [0.5, 3]; save dispatches SET_UI
  resetZoom(),             // setZoom(1, true), only while sceneShowing
  wheelZoom(event),        // zoom × exp(−wheelDeltaY(event) × 0.002); saves
                           // 300 ms after the last wheel event
  pinchStart(event), pinchMove(event), pinchEnd(event),
}
```

**Approach.**

- `CSS3DTransform`, 3D branch: `cssTransform({ rotation, ...sceneView })`. A watcher on `ui.board3DZoom` copies it into `zoom` unless `zooming`. The container gets the class `zooming` while a pinch or wheel zoom is under way, added to the existing `&.rotating, &.scene-switching { transition: none }` rule; a slider change eases as a tilt does. The camera follows the transform as it does now; a zoom never dirties the shadows.
- **Wheel.** `scroll(event)`: first, `if (this.sceneShowing && (event.ctrlKey || event.metaKey))`: `preventDefault()` (it stops the browser's page zoom; Vue's `@wheel` listener is not passive), `wheelZoom(event)`, return. Everything else is as now, so the plain wheel navigates, and outside 3D Ctrl+wheel does what it does today.
- **Touch.** While `sceneShowing`, `touchstart`, `touchmove`, `touchend` and `touchcancel` listeners on `$refs.wrapper`, capture phase, `passive: false`, added and removed by a watcher on `sceneShowing` (and in `beforeDestroy`). Two touches start a pinch: `pinching = true`, `zooming = true`, the start distance and zoom kept, and `boardRotation` put back to `prevBoardRotation` if a pan had begun. Moves set `zoom = start × distance / startDistance`, clamped, without saving, with `preventDefault()`. When fewer than two touches remain the zoom is saved; `pinching` is cleared one animation frame after the last touch ends, so that the pan's final event, which Quasar delivers after the capture listener, still sees it. `rotateBoard` returns at once while `pinching` (and on a final event then, sets `rotating = false` and writes nothing).
- **Safari on a Mac** sends a trackpad pinch as `gesturestart`/`gesturechange`/`gestureend`, not as Ctrl+wheel: where `"ongesturechange" in window` and the device has no touch (`!("ontouchstart" in window)`), listen to those too (same watcher), using `event.scale` against the zoom at `gesturestart`, with `preventDefault()`.
- **Reset.** `resetBoardRotation` also resets the zoom while `sceneShowing`. `@dblclick.self="resetZoom"` on the wrapper and on the container (the same places as right-click). Plan 3b narrows "self" to "nothing picked".

- [ ] **Step 1: Failing tests.**
  - `scene-camera.spec.js` "zoom scales about the board's centre": with `A` and the layout as `fit`'s tests make them, for rotations `[0, 0]`, `[0, 0.65]`, `[0.6, 0.8]`, `[-1, 1]`, perspective 1200 and orthographic (0), and zoom 0.5, 2, 3: `zoomed` with `base = fit(...)` puts world `[0, 0, 0]` within 0.05 px of where `base` puts it (`project` with `cameraFor` of each `cssMatrix`), and at `[0, 0]` the projected distance between `[-3, 0, 0]` and `[3, 0, 0]` is zoom times `base`'s within 0.01 px. Zoom 1 returns an object equal to `base`.
  - `board-3d.spec.js` ("with WebGL"):
    - "zoom keeps the board's centre": at `[0, 0.65]`, record where the BoardScene's camera projects world `[0, 0, 0]` once the camera has settled (poll for two equal readings 500 ms apart); `SET_UI board3DZoom 2`; poll until it projects within 0.5 px of that. Then at `[0, 0]` and zoom 1, record `.board`'s `getBoundingClientRect().width`; at zoom 2 poll until it is twice that within 2 px. Zoom back to 1.
    - "the DOM over the canvas lines up with the scene": run its rotation loop again at zoom 2 (worst < 0.5 px). Reset zoom to 1 at the end.
    - "a pinch zooms and doesn't tilt": `newCDPSession`, `Emulation.setTouchEmulationEnabled { enabled: true }`; two touch points 50 px left and right of the board's centre (`Input.dispatchTouchEvent` touchStart), five touchMove steps out to 100 px each side, touchEnd. Poll: `ui.board3DZoom` within 0.05 of 2; `ui.boardRotation` equal to before; the ply (`state.game.position.plyID`) unchanged. Then a one-finger touch drag of 100 px upward from the space outside `.board-container`'s rect still changes `Board.boardRotation`.
    - "Ctrl+wheel zooms and the wheel navigates": over the board's centre, `keyboard.down("Control")`, `mouse.wheel(0, -200)`, `keyboard.up("Control")`: poll `ui.board3DZoom` > 1.1 and `position.plyID` unchanged. Then a plain `mouse.wheel(0, 300)` changes `position.plyID` (scroll navigation is on in desktop Chromium; set `scrollNavigation` true first to be sure) and leaves the zoom as it was.
    - "zoom is reset and remembered": at zoom 2, right-click the space outside the container: zoom 1 and `boardRotation` the default; at zoom 2, double-click the same place: zoom 1, rotation unchanged. Set zoom 1.5, reload (`openApp`), choose 3D: `ui.board3DZoom` is 1.5.
  - `board-3d.spec.js` (top level) "outside 3D the wheel is as it was": in 2.5D, Ctrl+wheel leaves `ui.board3DZoom` alone, and the container's transform string contains no `scale3d`.
- [ ] **Step 2:** run them; see them fail.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** the tests pass; `scene-camera.spec.js`, `board-3d.spec.js` (GPU and software), `board-view.spec.js`, `wheel-lines.spec.js`, `nav-half-step.spec.js`, `settings.spec.js` pass.
- [ ] **Step 5: Look.** Zoom 0.5, 1, 2 and 3 at `[0, 0]` and `[0, 0.65]`: the header and in-board coordinates stay on the scene, the board's centre stays put, and nothing is cut off at 0.5.
- [ ] **Step 6:** Prettier, commit: "Zoom the 3D board by slider, pinch and Ctrl+wheel".

---

### Task 5: Rotations and flips animate

**Files:**

- Create: `src/scene3d/motion.js`, `tests/e2e/scene-motion.spec.js`
- Modify: `src/scene3d/layout.js`, `src/scene3d/index.js`, `src/scene3d/scene.js`, `src/components/board/BoardScene.vue`, `src/components/board/Board.vue`, `src/components/board/SceneOverlay.vue`
- Test: `tests/e2e/scene-layout.spec.js`, `tests/e2e/scene-motion.spec.js`, `tests/e2e/board-3d.spec.js`

**Interfaces:**

```js
// layout.js. How the board's squares move from transform `from` to `to`
// (each a boardTransform [r, f]): a turn by `angle` radians (±π/2 or π),
// meaning rotate(p, angle) = p' for every square's [x, z], where
// rotate([x, z], a) = [x cos a − z sin a, x sin a + z cos a]; or a flip
// across the line through the centre with unit normal `normal`, meaning
// p' = p − 2 (p · n) n; or null when from equals to.
export function boardTurn(from, to)
// → { kind: "turn", angle } | { kind: "flip", normal: [nx, nz] } | null

// motion.js. Plain.
export const TURN_DURATION = 0.4;        // seconds
export function ease(t)                  // CSS cubic-bezier(0.3, 0.3, 0.5, 1),
                                         // as $transition-easing; ease(0) 0, ease(1) 1
// A board piece part-way through a turn: its [x, z] turned by α = angle ·
// ease(t) about the centre and scaled by 1 / (|cos α| + |sin α|), so the
// contents stay inside the board; y, yaw, kind as `from`; scale 1. t ≥ 1
// returns `to` itself.
export function turnAt(from, to, angle, t)
// Part-way through a flip: e = ease(t); [x, z] = from + e (to − from); every
// size (and y) scaled by |1 − 2e|, about the piece's base; kind and yaw from
// `from` before e = 0.5 and from `to` after. t ≥ 1 returns `to` itself.
export function flipAt(from, to, t)

// scene.js
setPieces(pieces, pieceCounts, { turn = null, animate = false } = {})
setSquares(squares, { turn = null, animate = false } = {})
// With animate and a turn: board pieces (those whose placement has
// changed and that are on the board: reserve placements don't change)
// follow turnAt/flipAt over TURN_DURATION; square colours cross-fade, by
// position, from what each place showed to what it shows now. Anything
// else, and any setPieces while a turn runs, puts everything at its target
// at once (plan 3b replaces this with arcs from where pieces are).
setTimeScale(k)   // for looks and tests: time runs k times as fast
createScene(canvas, { ..., onSettled }) // called when the last animation ends
stats()    // gains moving (pieces in motion) and animating (Boolean)
snapshot() // gains squares: [{ coord, x, z, color }] (each square's ground as
           // drawn, "#rrggbb") and moving
```

**Approach.**

- **Frame loop.** `scene.js` keeps a list of running animations, each `{ step(now) → finished }`, and runs a `requestAnimationFrame` loop only while the list is non-empty: each frame steps them (with `now` in seconds, times the time scale), writes the drawn placements into the instance matrices, places counts and shades, sets `shadowsDirty` if a piece moved, and draws (with the front pass). `invalidate()` and `render()` go through the same draw, so a camera follow and the loop never draw twice in a frame. When the list empties: one last frame with shadows, then `onSettled`. Plan 3b adds highlight fades and arcs to the same list.
- **Drawn placements.** The scene keeps `shown` (what is drawn, by id) apart from `targets`. A placement's `scale` (default 1) scales the piece about its base: `pieceMatrix` puts a flat's centre at `y + FLAT_THICKNESS / 2 · scale`, a wall's at `y + FLAT_SIZE / 2 · scale`. Contact shades are given only for pieces at rest; counts follow their piece's drawn top and scale.
- **Walls keep their yaw** through a turn (the 2D board doesn't turn them either: a wall's lean is its player's whatever the transform), so a turn moves pieces and never spins them.
- **BoardScene.vue.** New prop `animate` (Board passes `!disableAnimations`). A watcher on `$store.state.ui.boardTransform`, declared in `watch` before `squares` and `pieces` (Vue runs watchers of one flush in creation order), stores `boardTurn(old, new)` as pending for the squares and for the pieces; `giveSquares` and `givePieces` pass `{ turn, animate: this.animate && this.started }` and clear their part (before the first frame nothing animates). While a turn runs, `giveLabels` holds the new frame labels and gives them on settle. Emits `settled` from `onSettled`.
- **Board.vue.** Data `sceneTurning`. A watcher on `transform` (Board's own computed, created before any child's watchers) sets it true when `sceneShowing && !disableAnimations`; `@settled` clears it; it is cleared too when the scene is lost or leaves. `<component :is="scene3d.SceneOverlay" :hidden="sceneTurning" />`.
- **SceneOverlay.vue.** Prop `hidden`: class `turning`, `opacity: 0` with no transition; without it, opacity eases back in over 0.15 s. Because Board sets `sceneTurning` in the same flush as the overlay's new content, the new labels never show before the turn.

- [ ] **Step 1: Failing tests.**
  - `scene-layout.spec.js` "boardTurn says how each square moves": for all 64 pairs of the eight transforms (`[r, f]`, r 0-3, f 0-1) and size 5, `boardTurn` is null exactly when equal; otherwise applying it (turn: `rotate`; flip: reflect) to every square of `squares({ size: 5, transform: from })` gives that coord's `[x, z]` in `squares({ size: 5, transform: to })` within 1e-9. Pairs with equal `f` give turns; others flips.
  - `scene-motion.spec.js` (plain, `openApp` only):
    - "ease is the board's CSS easing": `ease(0) = 0`, `ease(1) = 1`, monotonic over 101 samples, and within 0.002 of the cubic-bezier(0.3, 0.3, 0.5, 1) at t = 0.25, 0.5, 0.75 (compute the reference in the test by bisection on the bezier's x).
    - "a turn keeps the pieces on the board and apart": a full 6×6 board, one flat per square (placements built in the test: `{ id, kind: "flat", x, y: 0, z, yaw: 0 }` at every square centre), angles π/2, −π/2, π; for t in 0..1 by 0.05, every `turnAt` footprint (half-width 0.25 about its centre) lies within |x|, |z| ≤ 3 and no two overlap (the axis-aligned squares are disjoint by more than 1e-9); t = 1 returns `to` (`toBe`).
    - "a flip folds onto the mirror line": the same board, the flip across x (`to` mirrored in x) and across the diagonal; at t = 0.5 every piece's scale is 0 and its [x, z] is on the mirror line; for t by 0.05 no two footprints (half-width 0.25 × scale) overlap; t = 1 returns `to`.
  - `board-3d.spec.js` ("with WebGL"):
    - "every turn ends where an unanimated turn would": load `[Size "6"]\n\n1. a1 f6 2. b2 e5 3. Cc3 Sd4 4. c3> e4`; for each of `ui/ROTATE_RIGHT`, `ROTATE_LEFT`, `ROTATE_180`, `FLIP_HORIZONTAL`, `FLIP_VERTICAL` from `[0, 0]`, and `ROTATE_RIGHT` from `[0, 1]`: with `animateBoard` true and `setTimeScale(0.1)`, dispatch and, in the same `page.evaluate` after `await window.app.$nextTick()`, read `stats().moving` (> 0; the turn starts in the flush that gives the pieces), then poll (30 s) for `stats().animating` false; take `snapshot()`. Reset the transform with `animateBoard` false, dispatch the same action with `animateBoard` false: `stats().moving` is 0 at once, and `snapshot()` equals the animated one (`toEqual`). Set the time scale back to 1 and the transform to `[0, 0]` at the end.
    - "the in-board labels are hidden while the board turns": `axisLabelsSmall` true, time scale 0.1; in one `page.evaluate`, dispatch `ui/ROTATE_180`, `await Vue.nextTick()` (from `window.app.$nextTick`), and read `.scene-overlay`'s class list: contains `turning`. Then poll until it doesn't and `stats().animating` is false.
    - "a board at rest draws nothing, and a tilt leaves the shadows alone": after a turn settles, `frames` stays still for a second (two readings 500 ms apart, inside a poll).
- [ ] **Step 2:** run them; see them fail.
- [ ] **Step 3:** implement.
- [ ] **Step 4:** the tests pass; `scene-layout.spec.js`, `scene-motion.spec.js`, `board-3d.spec.js` (GPU and software), `board-view.spec.js` pass.
- [ ] **Step 5: Look.** Time scale 0.1, classic, the test's position at `[0, 0.65]`: screenshots at about a quarter, half and three quarters through `ROTATE_RIGHT`, `ROTATE_180`, `FLIP_HORIZONTAL` and a diagonal flip (`[0, 0]` → `[1, 1]`). Say whether the turn reads as the board's contents turning and the flip as a mirror, whether anything crosses the frame or the reserve, and whether `TURN_DURATION` 0.4 s feels right at time scale 1 (it may be set within 0.3-0.6; report what you chose).
- [ ] **Step 6:** Prettier, commit: "Animate board rotations and flips in 3D".

---

## After the last task

- The controller runs the full suite once (`vtest` on Craig's laptop, or locally under software rendering) and the 3D specs once on the GPU here, and compares failures with the known pre-existing ones (playtak-resync, playtak-undo).
- The controller writes the changelog entry (this plan adds to the unreleased 3D board; the 3D entry is unreleased, so its wording is edited rather than a new line added if Craig prefers), deploys to the dev site as before (`.worktrees/bv-deploy`, rebased on dev), and asks Craig to judge each of: the contact shade, the pieces in front (and the setting), zoom by pinch on his phone (landscape: a phone held upright shows 2.5D until plan 6) and by trackpad, and the turns and flips. On his phone, also whether frames stay smooth with the front layer on (the Safari `drawImage` cost is the one thing not measured here).
- Plan 3b starts from this plan's head.

## Planner's calls

Decided here because the design and the brief left room. Each is one line to change.

- **Contact shading is a decal**, darkest at the edge (`CONTACT_STRENGTH` 0.55, `CONTACT_SPREAD` 0.12, tuned in Task 1's look), multiplied onto whatever the piece stands on, not a change to the fill light, which can't reach a band the overhead lamps hardly shade.
- **The front layer is a second pass of the same context, copied into a 2D canvas** (Task 3, decided by measurement), not a second WebGL context (twice the shadow maps and memory, a second thing to lose on a phone) and not the header in the scene (its clocks would keep the board drawing).
- **Counts on stacks move into the scene**; corner counts and in-board coordinates stay DOM, under the pieces. Otherwise the front layer would cover each centred count with the very piece it sits on.
- **"Interface Over Pieces"**, off by default, in a new **3D** section of Settings and the board menu, after View. It and the zoom are disabled outside the 3D view. Textures and lighting join this section in plan 4.
- **Zoom is 3D's alone** and is a factor on the container's transform after the fit, so the DOM and the camera follow it; a 2.5D zoom would be undone by its own `zoomFit`. Wheel zoom is `exp(−Δy × 0.002)` per event, saved 300 ms after the last.
- **Right-click resets tilt and zoom; a double-click or double-tap off the board resets the zoom.** There is no separate reset button: the slider is the third way.
- **Safari's trackpad pinch** is read from `gesturechange` on a device without touch.
- **A turn draws the contents in** by 1/(|cos α| + |sin α|) (never below 0.71) so that no piece passes over the frame or into the reserve, and walls keep their yaw. **A flip folds** the contents onto the mirror line and opens them mirrored; gliding to mirrored squares makes every pair on a line through the mirror pass through each other.
- **`TURN_DURATION` is 0.4 s**, a little longer than the board's 0.3 s transitions, since a 180° turn in 0.3 s spins; the look in Task 5 may set it within 0.3-0.6.
- **Square colours cross-fade by position** during a turn rather than turning, so the board never shows a gap at its corners.
- **A move during a turn** finishes the turn at once (until plan 3b's arcs).
- **Frame coordinates change when the turn ends**; in-board labels and corner counts fade out for it.
