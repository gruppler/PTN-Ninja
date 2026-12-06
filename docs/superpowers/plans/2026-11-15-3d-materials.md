# 3D Materials Implementation Plan (plan 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything in the 3D scene but the table (pieces, squares, rings, reserve panel, frame) is made of a material: the theme colour of its part, a texture (none, stone, wood, brushed metal) and a few numbers (pattern, uniqueness, roughness, metalness, sheen, clearcoat, bump; frost for glass). A part whose theme colour is see-through is glass, and choosing Glass for a part makes its colour see-through: glass and the colour's opacity are one thing. Materials are set once for everything and overridden per part, globally and per theme. Pieces sound like their material, pieces can sit a little askew on their stacks, the scene has quality tiers that also choose how glass pieces are drawn, the lamps no longer brighten dark tops in the middle of the board, and the app says "piece" where it said "stone".

**Architecture:** A material set is plain data (`src/utils/materials.js`): slots that inherit (slot → parent slot → "all" → defaults), resolved to one complete material per part. Glass is not stored in a material: `slotLook(material, alpha)` makes a part glass exactly when its theme colour's alpha is below 1, and the editor's Glass and Opacity write the theme colour. The store holds the global set in `ui.board3DMaterials`; a theme may carry its own in `theme.materials`; a switch decides which shows. The scene's existing `MeshPhysicalMaterial` + `onBeforeCompile` piece and surface materials gain a texture chunk driven by uniforms (`uMatA`/`uMatB`, three entries: face/edge/border for a piece, light/dark/rings for the board), so changing a material never compiles; the per-piece seed rides in a new instanced attribute. New units live in their own modules under `src/scene3d/` (`textures.js`, `looks.js`, `stacking.js`, `tiers.js`, `glass.js`), with `scene.js` only calling them. Programs depend on the quality tier only: Low draws glass pieces as today's see-through pieces, Medium as the glass spike's "fake" glass, High as its "screen" glass; all compiled ahead, behind the spinner. A glass board, panel or frame is drawn at every tier as what the scene draws today (its colour laid over what lies under it) with glass's gloss and frost.

**Tech Stack:** Vue 2.6, Quasar 1, Vuex 3, webpack 4, three.js 0.187.0 in the lazy `src/scene3d/` chunk, Playwright for every test (no Vitest suite).

**Spec:** `docs/superpowers/specs/2026-11-12-photoreal-3d-board-design.md`, section 5 (Themes, see-through pieces and materials), section 7 ("The sound follows the material"), section 8 (Quality), and "Where the work stands" step 6. Read with the materials workspace's `drift-notes.md` (binding; `/home/gruppler/Projects/PTN-Ninja/.superpowers/sdd/2026-11-15-3d-materials/`), its `progress.md` (rulings) and, for Task 9, the glass spike: `/home/gruppler/Projects/PTN-Ninja/.superpowers/shots/glass/NOTES.md` and its code at commit `712d470b` (branch `prototype/3d-glass`: `git show 712d470b:src/scene3d/materials.js`, `…:src/scene3d/scene.js`).

### Changes in this revision (2026-11-19)

- **Glass is the colour's opacity** (Craig: "glass opacity should set opacity in theme color too; they should stay in sync"). A part is glass exactly when its theme colour is see-through. Choosing Glass makes the colour see-through (0.5 if it was opaque); the Opacity slider is the colour's alpha; choosing any other texture, None included, makes the colour opaque; a colour made see-through in the theme editor makes the part glass. The material model loses `opacity` and `auto`; `slotLook` reads the alpha only (Task 2). Colour changes on a built-in theme go the theme editor's way (Task 10).
- **Glass for the board, panel and frame**; **the table has no material** (Task 2, Task 3).
- **Sound:** untextured pieces play "none" in 2D and 2.5D as well (Task 7). Walls sound, look and turn glass by the flats' slot and colour, as the scene draws them. **Superseded 2026-12-06 (Craig: "Whatever sounds are used in 3d mode should be used for that theme in 2d mode too."): 2D and 2.5D sound what 3D would for the theme (Task 52).**
- **Quality is never in a backup** (`never`), nor restored from one (Task 8). No device numbers are coming: the step that waited for them is gone, and Auto's thresholds stay provisional.
- **The pre-flight scan's findings** are each ruled (progress.md, "Plan revision 2026-11-19"): stacks grouped by `square`; the tier pinned for tests through `__sceneTest`; the fill lamps' shadows frozen (`shadow.autoUpdate`), never `castShadow` toggled; shadow softness scaled with map size; textured pieces' yaw continuous through a board turn; tests that could not pass rewritten; new modules to keep `scene.js` from growing.
- **Built on Tasks 16 and 17 of the play plan:** the smooth-motion curves and the tuning panel's "Old motion" switch; Orthographic folded into Perspective (`ui.perspective === 0` is orthographic; no `orthographic` setting).

### Where Craig's requirements supersede the spec

| Spec says                                                         | Now                                                                                                                                               |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Textures are 3D settings, not part of a theme; theme format fixed | Global materials, plus an optional `materials` field a theme may carry; a switch picks which shows                                                |
| A material has colours the pattern blends between                 | No colour of its own: the theme colour of its slot, modulated by the texture                                                                      |
| Light rig and lighting controls in Settings                       | None for users; the hidden `?tune3d` panel stays the only lighting control                                                                        |
| Untextured pieces make the measured sound                         | Sounds follow materials in 3D; untextured pieces play "none" in every view (2026-11-19)                                                           |
| Per-player textures for pieces, board, frame and panel            | Slots: all; per player flats, flat edges, flat borders, capstones, capstone borders; board, light and dark squares, rings, panel, frame; no table |
| Glass's Opacity overrides the colour's opacity                    | Glass is the colour's opacity: the two are one value, in the theme; 2D and 2.5D show it too                                                       |
| Glass for pieces only                                             | Pieces, board, panel and frame; rings and the table never                                                                                         |
| Quality belongs to the device (backed up where unset)             | Never in a backup                                                                                                                                 |

### Established before writing (and how)

- **The piece shader** (`materials.js`, read): `MeshPhysicalMaterial` (roughness 0.5, metalness 0, `specularIntensity` `PIECE_SPECULAR` 0.2) with `onBeforeCompile` replacing `<color_fragment>` by `RIM_FRAGMENT + STACK_FRAGMENT`; faded, near-surface, inner-side and see-through-shadow variants are new materials that copy `onBeforeCompile` and defines (not `sheen` or `clearcoat`). Capstones add `RIM_CYLINDER` to three's own defines. Surfaces: `surfaceMaterial(color, roughness)` with `specularIntensity` 0.1 and `onBeforeCompile = withoutRoomLight`; board 0.8, inset 0.8, frame 0.6, slab 0.6, panel 0.8, table 0.9. The table's own `onBeforeCompile` in `scene.js` replaces surfaceMaterial's (its fade); `highlights.js` `layerMaterial` chains `surfaceMaterial("#ffffff", 0.8)`'s; `counts.js` and `labels.js` make `MeshStandardMaterial`s with `withoutRoomLight`.
- **Colours in the scene** (`theme.js` `sceneTheme`, `scene.js`, read): surfaces are opaque composites: `frame = opaque(secondary)`, the table the frame's colour, squares `over(frame, board1)` (and `board2` over that on a checkered theme), `panel = over(frame, board3)`. Pieces keep their alpha: per player `flat`, `special`, `flatRim = layered(border, flat)`, `specialRim = layered(border, special)` and their alphas. **Walls today:** broad faces the flat colour at the flat alpha, edges the special colour, rim the border over the special fill ("A wall's border is the wall's"), contact solidity the edge alpha. This plan keeps that one mapping for look, glass, sound and contact.
- **Built-in themes with see-through colours** (`themes.js`, read): bubbletron (`player1flat`, `player2flat` `#202b59cc`), aer (`board3` `…88`), aether (`board3` `#00000000`), backlit (`secondary` `…cc`), ignis (`board1`, `board2` `…aa`, `board3` `…88`), retro (`board1` `…cc`). Under this plan those parts are glass.
- **The theme editor** (`ThemeConfig.vue`, read): edits a `cloneDeep` of the theme; every change is a preview (`ui/SET_THEME`, debounced); a built-in theme cannot be saved under its own name (`isUniqueID` refuses a built-in's id until saved), so editing one means giving it a new name, and Save writes a custom copy to the front of `ui.themes` and selects it; closing the dialog restores the saved theme (`@before-hide="restore"`). In Manual Mode a colour change recomputes only the top-level flags (`computeFrom(theme, key, false, true)`); otherwise it recomputes derived colours too.
- **three 0.187** (read in `node_modules/three`): the physical chunks set `material.sheenColor`, `material.clearcoat` etc. only under `USE_SHEEN`/`USE_CLEARCOAT`; at sheen colour 0 and clearcoat 0 the output is today's. A light's `castShadow` is part of the program key (`numSpotLightShadows`, WebGLPrograms.js), so toggling it recompiles every lit program; `light.shadow.autoUpdate = false` skips that light's map in `WebGLShadowMap.render` (line 170) and changes no program. `shadow.radius` is in texels of the light's own map.
- **The lamp lift** (parked): from straight above the key lamp's GGX highlight on a piece top at roughness 0.5 gives ≈0.02 linear (`LAMP_LIFT` in `board-3d.spec.js`, used by the flat test, the capstone test and the fixme parity test). Widening α by 0.25 at the middle cuts it to ≈0.005.
- **Shadows** (`lights.js`, read): `SHADOW_RADIUS` 4 (softness, `ffd4563a`); fill maps half the key's (never under 256); the key lamp's near plane lowered by `raise` during turns (`keyNear`); `shadowCeilings(layout, rig, raise)` in `scene-layout.spec.js`/`scene-motion.spec.js`; `turnLift(size, placements)` gives a turn's lift from the off-board pieces. Shadow maps are redrawn in every moving frame; the flicker that once came from skipping them is fixed.
- **Stacks are grouped by position today** (`scene.js` `writePieces` `columns`, `writeOutlines` `where`, `motion.js` `planFlip` `key`). `pieceTransforms` gives every placement `square` (null for unplayed) and `mini` for mini pieces.
- **A board turn's end** (`motion.js` `turnAt`): pieces ride with yaw `from.yaw − angle`, and at t ≥ 1 jump to `to`, whose yaw is 0 for flats and capstones: a 90° jump, invisible untextured.
- **Sounds** (`clack.js`, `boot/sound.js`, read): `MATERIALS` stone/wood/metal; `RECORDING`/`restored()` are Craig's; `materialOf(state, player)` returns "stone" for its three callers; "a sound is made in its material" pins 6774/6363/7596 samples; "a move entered as text sounds as its transition ends" asserts `["stone"]`.
- **Settings and backups** (`src/settings/backup.js`, read): `always` is exported and imported; `board3D` is exported and fills in only where unset; `never` is not exported, and an import skips it (`skipped`).
- **Tests** (read): `colorMatches`, `channelMatches`, `sceneQuality`, `CHEAP_SCENE`, `expectFullQuality`, `resetView3D`, `useWebGLArgs` in `tests/e2e/scene-helpers.js`; `topView` (a closure returning `{ enter3D, pixels3D }`), `rgbOf`, `toLinear`, `toLevel` inside a describe of `board-3d.spec.js`, `sceneAtRest` at its top level, `holdWhen` inside its outline describe. `window.__sceneTest` is read once by BoardScene (`testQuality`: `shadowSize`, `shadowSamples`, `antialias`).

## Global Constraints

Every task's requirements include these.

- **Starting point:** play plan Tasks 16 (smooth motion, softness 4) and 17 (merge of `dev`, Orthographic folded into Perspective) are committed before Task 1. Read motion code as it is then: the flight, slide and lift curves are "the curves as Task 16 left them; read `motion.js`". No task here changes a curve.
- **Projection:** `ui.perspective === 0` is orthographic; there is no `orthographic` setting. A test that wants an orthographic view sets `perspective` 0 and puts it back.
- **Plan 3a's constraints hold:** nothing runs for people who never open 3D; a board at rest draws nothing; no post-processing; neutral light, `NoToneMapping`; same-origin generated assets only; three.js 0.187.0, addons from `three/examples/jsm/…`.
- **Vuex only:** read state from the store, change it by actions and mutations; never touch or listen to a Game object.
- **Where code goes:** `scene.js` (over 2500 lines) only wires. Materials' looks go in `src/scene3d/looks.js`, textures in `textures.js`, stacking in `stacking.js`, tiers in `tiers.js`, glass pieces in `glass.js`. Each task's Interfaces name the module.
- **Tests:** from `/home/gruppler/Projects/PTN-Ninja/.worktrees/board-views/tests`:
  - GPU: `WEBGL_ARGS="--use-angle=gl" npx playwright test -c playwright.worktree.config.js <specs> --trace off`
  - SW (software rendering): `npx playwright test -c playwright.worktree.config.js <specs> --trace off --workers 2`
  - A plain spec (no page, or no WebGL) runs once, with SW. A WebGL test calls `useWebGLArgs(test)`, skips without WebGL, polls with a 30 s timeout, never waits a fixed time, never asserts an exact pixel; a spec that makes contexts has a file-level 180 s timeout. Timing uses the scene's clock (`setTimeScale`, `drawNow`, a `holdWhen`-style in-page watcher), never sleeps. Tests in a worker share one page: each leaves nothing behind (theme, settings, `__sceneTest`, perspective, time scale). Editing source while a run is in flight reloads the page under the tests.
  - A move made in a test while something else moves is made with `game/INSERT_PLY`, the move buttons or hotkeys, never the wheel: the wheel finishes what moves first (finish-then-animate is wheel-only).
  - From Task 8 on, `__sceneTest.quality` pins the tier that Auto stands for and turns Auto off; `sceneQuality(page, { full, tier })` sets it (Medium by default). A test that assumes a tier pins it.
- **Faithful by default:** today's look is the branch head's after Tasks 16 and 17. With every slot unset and default numbers, at Medium, every existing colour test of a theme whose colours are opaque passes unchanged, and from straight above every surface is its theme colour within `colorMatches` (6 levels; both channels under 24, 0.003 linear). A textured part at metalness 0, sheen 0, clearcoat 0 averages to its theme colour within `colorMatches`, measured as the mean, in linear light, over patches. Glass, at every tier, is from straight above the 2D board's composite within `colorMatches`. Exempt from top-view matching: metalness, sheen or clearcoat above 0.
- **A material has no colour.** Colours come only from `sceneTheme`; a texture multiplies the theme colour by `1 + a·d` with `d` zero-mean, and `a` never lets a channel pass 1 or 0. Glass's frost whitens, a stated exception (`lowFrost`, Task 3; the shader's, Task 9).
- **Glass, decided:** a part is glass exactly when its theme colour's alpha is below 1 (`slotLook`), at that alpha, whatever its material's texture. Rings never are (a ring tint's alpha is its strength; a ring square is glass when its own square is); the table has no material and is never glass. A rim's colour is the border laid over its fill, as today: a see-through border shows the fill, never the board, and takes the fill's material. Glass is set and cleared only by writing theme colours: on a custom theme the change is saved into it; on a built-in theme it is a preview until saved as a custom theme under a new name, as the theme editor does (Task 10).
- **Which colour is a slot's:** flats `playerNflat`; flat edges and capstones `playerNspecial`; flat borders and capstone borders `playerNborder`; board `board1` (and `board2` on a checkered theme); light squares `board1`; dark squares `board2`; panel `board3`; frame `secondary`; rings none; Everything the six piece colours only. With players in sync, a piece slot's colours are both players'.
- **No recompiles for materials:** changing any material changes uniforms only: `stats().programs` and `stats().calls` stay. A material change draws one frame and no shadows, unless it changes an alpha the scene draws (frost at Low), which redraws shadows once. A theme colour turning a part glass or opaque is a theme change (shadows redrawn, as today), and at Medium and High switches a piece mesh to or from its glass variant, compiled by `precompile()`.
- **Render orders** stay as drift-notes describe at Low. Glass is drawn in the front pass at every tier (far faces 0.85, near 0.9, glass 1), as see-through pieces are at Low; High adds, in the main pass only, the frame copy's hook (0.92) and each glass mesh's opaque patch (0.95). No stand-ins (Task 9 fix rounds 2 and 3); faded pieces (1.4/1.5), the outline (1.2) and counts (2) keep theirs. Textures change colour and normal, never alpha.
- **The last-move outline** (`src/scene3d/outline.js`): every marked piece is outlined whole, each with its own `{ y, onPiece }` base, a mitred hull following its instance matrix. No task edits `outline.js`; Task 6 changes only how `scene.js` groups stacks for those bases. The outline's tests pass unchanged at every tier, with opaque and glass pieces, at stacking 0 and 1.
- **Lighting:** drift-notes freeze lighting constants and `TUNING_DEFAULTS`. Lifted for Task 5 (lamp softness, fill lamps' near planes), Task 8 (shadow map size per tier, softness scaled by map size), Task 9 (`glassReflection` only). Shadow softness stays 4 at Medium's map size.
- **Sound:** never edit `RECORDING` or `restored()` in `src/sound/clack.js`. Stone, wood and metal keep their output exactly (Task 7 records it first and pins it).
- **Sync groups:** `board3DMaterials`, `board3DMaterialsOverTheme`, `board3DStacking`: `always`. `board3DQuality` and `board3DAutoQuality`: `never`.
- **2D and 2.5D:** no materials drawn there (tabled by Craig); they show the theme colour with its own alpha (which glass now writes) and play "none". **Superseded 2026-12-06 (Craig: "Whatever sounds are used in 3d mode should be used for that theme in 2d mode too."): 2D and 2.5D sound what 3D would for the theme (Task 52).**
- **UI rules:** i18n strings in `src/i18n/en-us/index.js` alphabetical within their category; selects of three or fewer options render as button rows (the registry does it); no raw `q-tooltip` (use `<hint>`); theme keys and code identifiers keep "stone"/`Stone` (only user-facing text changes). A task that adds a setting adds its line to `usage.md`'s "3D Settings" list; after the existing lines the new ones read Materials, Use My Materials Over the Theme's, Stacking, Quality.
- **Commits:** Prettier (`npx prettier --write`) on every modified file; stage files by name (never `git add -A`); local commits on `board-views`, a plain subject under 72 characters, no trailers; never push; never the `commit-and-push` skill. No installs, no servers started or stopped, no builds; the worktree's dev server is `http://localhost:8083`, never 8081.
- **Changelog:** implementers never write or edit files in `changelog/`, `src/changelog.json` or the `package.json` version. Proposed wording is at the end of this plan for Craig to approve.

## Review Focus

- **Glass and the theme colour stay one thing:** choosing Glass, moving Opacity, choosing Wood, or making a colour see-through in the theme editor all leave the part glass exactly when its colour is see-through, in 3D and in the 2D board's colour. Task 2, test "a part is glass exactly when its colour is see-through"; Task 10, tests "Glass writes the theme colour, both ways" and "the theme editor's see-through colour makes the part Glass".
- **Choosing Glass on a built-in theme** never changes the built-in: the change previews, Save needs a new name and makes a custom theme, closing without saving puts the built-in back. Task 10, test "Glass on a built-in theme makes a theme of your own only on Save".
- **A theme from elsewhere with broken, old or future materials** (hand-edited JSON; a stored `opacity`, texture "glass" or `table` from an earlier draft; more slots or textures): it imports without error, repaired, unknown slots dropped. Task 2, test "normalising repairs anything and never throws"; Task 11, test "importing a theme repairs its materials".
- **Switching themes with my materials set:** a theme without materials shows mine; one with materials shows its own unless "Use My Materials Over the Theme's" is on; glass follows each theme's own colours either way. Task 2, test "the effective set follows the theme and the switch"; Task 10, test "the switch chooses whose materials show".
- **Changing a material, a colour's opacity or the tier while pieces fly or the board turns:** the motion continues and ends where it would, nothing compiles that `precompile()` did not. Task 3, test "a material change mid-move keeps the move"; Task 9, test "a part turned to glass mid-move keeps the move and compiles nothing"; Task 8, test "a restored context keeps the materials and the tier".

## File map

| File                                                                                                                                                                                                                            | Responsibility                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `src/utils/materials.js`                                                                                                                                                                                                        | New, plain. Material sets: defaults, normalising, inheritance, effective set, edits, `slotLook`, slot colours and their alpha writes.  |
| `src/utils/quality.js`                                                                                                                                                                                                          | New, plain. Quality tiers, the tier in use, Auto's step.                                                                               |
| `src/utils/themeNames.js`                                                                                                                                                                                                       | New, plain. A theme name's id and validity, and saving a theme into a list: shared by the theme and materials dialogs.                 |
| `src/scene3d/textures.js`                                                                                                                                                                                                       | New. GLSL: noise, fBm, stone, wood, brushed metal, bump; glass's roughness; the uniform packing of a material.                         |
| `src/scene3d/looks.js`                                                                                                                                                                                                          | New. What each piece and surface shows (colours, glass, frost, slot materials), and applying it to the scene's materials.              |
| `src/scene3d/stacking.js`                                                                                                                                                                                                       | New. The askew placement of played pieces; the stack key.                                                                              |
| `src/scene3d/tiers.js`                                                                                                                                                                                                          | New. Applying a tier to the renderer, lamps and materials; `precompile`; moving-frame timing; freezing the fill lamps' maps.           |
| `src/scene3d/glass.js`                                                                                                                                                                                                          | New. Glass pieces at Medium (fake) and High (screen): GLSL, variants, far faces, High's patches and frame copy, which pass draws them. |
| `src/scene3d/materials.js`                                                                                                                                                                                                      | Piece and surface materials take slot materials, textures, sheen and clearcoat; per-piece seed.                                        |
| `src/scene3d/lights.js`                                                                                                                                                                                                         | Soft lamps (`litShader`); fill lamps' near planes; map sizes and softness per tier.                                                    |
| `src/scene3d/layout.js`                                                                                                                                                                                                         | `pieceSeed`, `turnYaw`, stacking in `pieceTransforms`.                                                                                 |
| `src/scene3d/motion.js`                                                                                                                                                                                                         | `planFlip` groups stacks by `stackKey`.                                                                                                |
| `src/scene3d/theme.js`                                                                                                                                                                                                          | `sceneTheme` gains `checker` and the surfaces' own alphas.                                                                             |
| `src/scene3d/scene.js`                                                                                                                                                                                                          | Wiring: `setMaterials`, `setQuality`, `precompile`, instanced attributes, stats.                                                       |
| `src/scene3d/counts.js`, `labels.js`                                                                                                                                                                                            | `litShader` in place of `withoutRoomLight` (Task 5).                                                                                   |
| `src/components/board/BoardScene.vue`, `Board.vue`, `SceneTuning.vue`                                                                                                                                                           | Gives materials, stacking and quality; Auto; the spinner while compiling; the tuning panel's readout and switches.                     |
| `src/store/ui/state.js`, `getters.js`                                                                                                                                                                                           | New keys; `ui/materials` getter.                                                                                                       |
| `src/settings/registry.js`                                                                                                                                                                                                      | Rows for Materials, the switch, Stacking, Quality.                                                                                     |
| `src/components/settings/MaterialEditor.vue`, `SettingMaterials.vue`                                                                                                                                                            | New. The editor of one material set (and its colour writes), shared; the 3D section's Materials row.                                   |
| `src/dialogs/MaterialsConfig.vue`, `src/router/routes.js`                                                                                                                                                                       | New dialog `/materials` editing the global set, see-through like the theme editor.                                                     |
| `src/dialogs/ThemeConfig.vue`, `src/themes.js`                                                                                                                                                                                  | The theme's materials; normalised on import.                                                                                           |
| `src/sound/clack.js`, `src/boot/sound.js`                                                                                                                                                                                       | The "none" and "glass" sounds; the sound follows the material.                                                                         |
| `src/i18n/en-us/index.js`, `usage.md`, `src/settings/exportScopes.js`                                                                                                                                                           | "Piece" wording; new strings; docs for each new setting.                                                                               |
| `tests/e2e/scene-helpers.js`                                                                                                                                                                                                    | Gains the top-view and patch helpers; `sceneQuality` pins the tier.                                                                    |
| `tests/e2e/ui-wording.spec.js`, `materials-model.spec.js`, `board-3d-materials.spec.js`, `board-3d-stacking.spec.js`, `scene-quality.spec.js`, `board-3d-quality.spec.js`, `board-3d-glass.spec.js`, `materials-editor.spec.js` | New specs.                                                                                                                             |

---

### Task 1: Say "piece", not "stone"

**Files:**

- Modify: `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md`, `src/settings/exportScopes.js` (its "Stone Border Width" label), `src/dialogs/ThemeConfig.vue` (`$t("Stone Border Width")`)
- Create: `tests/e2e/ui-wording.spec.js`

**Interfaces:** none for later tasks. i18n keys that are English text are renamed with their text (the app's convention) and moved to their alphabetical place: `"Disable Stone Cycling"` → `"Disable Piece Cycling"`, `"Stone Border Width"` → `"Piece Border Width"`. Keys that are identifiers keep their names, only their values change:

| Key                                       | New value                                                     |
| ----------------------------------------- | ------------------------------------------------------------- |
| `theme.player1flat` / `player2flat`       | "Player 1 Flat" / "Player 2 Flat"                             |
| `theme.player1special` / `player2special` | "Player 1 Special" / "Player 2 Special"                       |
| `theme.player1border` / `player2border`   | "Player 1 Border" / "Player 2 Border"                         |
| `error["Invalid flats"]`                  | "Invalid flat count"                                          |
| `error["Invalid flats1"]` / `flats2`      | "Invalid player 1 flat count" / "Invalid player 2 flat count" |

`usage.md`: "stone" → "piece", "flat stone" → "flat", "standing stone" → "wall" ("Place a Stone" → "Place a Piece", "Move Stones" → "Move Pieces", and any in-page link to those headings); "capstone" stays.

- [ ] **Step 1: Write the failing test** `ui-wording.spec.js` (plain, no page): require `src/i18n/en-us/index.js` (default export) and read `usage.md` with `fs`.
  - "no text calls a piece a stone": every string value, walked recursively, except under the `materials` category (Task 10 adds it: a texture is named Stone), and the help text with its "### Materials" section (to the next heading of level 3 or above) taken out, each with "capstone"/"Capstone" removed, has no match for `/\bstones?\b/i`.
  - "the renamed labels exist": `messages["Disable Piece Cycling"] === "Disable Piece Cycling"`, `messages["Piece Border Width"] === "Piece Border Width"`, `messages.theme.player1flat === "Player 1 Flat"`, `messages.error["Invalid flats"] === "Invalid flat count"`; `messages["Disable Stone Cycling"]` and `messages["Stone Border Width"]` are `undefined`.
  - "top-level keys stay alphabetical": the top-level string keys, in file order, equal themselves sorted with `localeCompare`. If it fails on keys this task didn't touch, drop this assertion and say so in the report.
- [ ] **Step 2: Run it.** SW: `e2e/ui-wording.spec.js`. Expected: FAIL on "stone" matches and the missing keys.
- [ ] **Step 3: Implement** the renames as tabled; `exportScopes.js` and `ThemeConfig.vue` use the new keys.
- [ ] **Step 4: Verify.** SW: `e2e/ui-wording.spec.js e2e/export-dialog-rows.spec.js e2e/export-dialog-toggles.spec.js e2e/theme-import.spec.js e2e/settings.spec.js`. Expected: all pass.
- [ ] **Step 5: Look.** Screenshot the theme editor with Manual Mode on and the PNG export dialog's toggles; the new labels fit on one line.
- [ ] **Step 6: Commit.** Prettier; `git add` the four modified files and the spec; commit "Say piece instead of stone throughout the app".

---

### Task 2: The material model, stored globally and in themes

**Files:**

- Create: `src/utils/materials.js`, `tests/e2e/materials-model.spec.js`
- Modify: `src/store/ui/state.js` (defaults), `src/store/ui/getters.js` (`materials`), `src/settings/registry.js` (`UNLISTED`), `src/themes.js` (`parseImportedTheme`)

**Interfaces (Produces):**

```js
// src/utils/materials.js — plain: lodash only
export const TEXTURES = ["none", "stone", "wood", "metal"]; // stored
export const LOOKS = [...TEXTURES, "glass"]; // what a part shows
export const FIELDS = ["pattern", "uniqueness", "roughness", "metalness",
  "sheen", "clearcoat", "bump", "frost"]; // each 0..1; frost is glass's
// Material = { texture, pattern, uniqueness, roughness, metalness, sheen,
//   clearcoat, bump, frost }
export const PIECE_SLOTS = ["flat", "flatEdge", "flatBorder", "cap", "capBorder"];
export const BOARD_SLOTS = ["board", "board1", "board2", "rings", "panel", "frame"];
// rings: null means each ring square keeps its own square's material
export const SLOT_PARENT = { flat: "all", flatEdge: "flat", flatBorder: "flat",
  cap: "all", capBorder: "cap", board: "all", board1: "board", board2: "board",
  rings: null, panel: "board", frame: "all" };
// Today's look: texture "none", pattern 0.5, uniqueness 0.5, metalness 0,
// sheen 0, clearcoat 0, bump 0.5, frost 0; roughness piece 0.5, board 0.8,
// panel 0.8, frame 0.6
export const DEFAULTS = { piece, board, panel, frame }; // each a Material
export const SLOT_GROUP = { flat: "piece", flatEdge: "piece", flatBorder: "piece",
  cap: "piece", capBorder: "piece", board: "board", board1: "board",
  board2: "board", rings: "board", panel: "panel", frame: "frame", all: "piece" };

// MaterialSet = { all: M|null,
//   players: { sync: Boolean, 1: { flat, flatEdge, flatBorder, cap, capBorder }, 2: {…} },
//   board, board1, board2, rings, panel, frame }   (every M: Material|null)
export function emptyMaterialSet() // all null, sync true
export function normalizeMaterial(input, group = "piece") // → Material|null; never throws
export function normalizeMaterialSet(input) // → MaterialSet; never throws
export function hasMaterials(set) // any slot not null
// Resolved = { pieces: { 1: { flat, flatEdge, flatBorder, cap, capBorder }, 2: {…} },
//   board1, board2, rings: Material|null, panel, frame }, every value complete
export function resolveMaterials(set)
// What a part shows: alpha < 1 → { texture: "glass", alpha, frost: material.frost };
// else { texture: material.texture, alpha: 1, frost: 0 }; plus the material's
// other fields
export function slotLook(material, alpha) // → Look
// The set that shows: the theme's when it has materials and
// ui.board3DMaterialsOverTheme is off, else ui.board3DMaterials; normalised
export function effectiveMaterialSet(ui)
// For the editor: "own", a parent slot id, "all", "default", or "square" (rings)
export function slotSource(set, slot, player)
// Pure edits, each a new set. With sync on, `player` is ignored and player
// 1's slot is written.
export function setSlot(set, slot, player, material) // material null clears
export function setSync(set, on)       // off: copies player 1's slots to player 2
export function copyPlayer(set, from, to)
// The theme colour keys a slot's opacity lives in ("Which colour is a slot's",
// Global Constraints); `all` gives the six piece colours of both players
export function slotColors(slot, { player = 1, sync = true, checker = false } = {}) // → [key]
// The lowest alpha among those colours (1 for rings): the part is glass below 1
export function slotAlpha(colors, slot, options) // → 0..1
// `hex` (#rgb, #rgba, #rrggbb, #rrggbbaa) at `alpha`: #rrggbb at 1, else #rrggbbaa
export function withAlpha(hex, alpha) // → string
// The colour writes for a slot: `alpha` a number sets each of its colours to it;
// "glass" leaves see-through colours as they are and gives opaque ones 0.5
export function slotColorChanges(colors, slot, options, alpha) // → { key: hex }
// The look a landing piece sounds: kind "flat" and "wall" → flat slot at
// alphas.flat; "cap" → cap slot at alphas.special
export function soundMaterial(resolved, player, kind, alphas) // → a LOOKS value

// store: ui defaults board3DMaterials: emptyMaterialSet(), board3DMaterialsOverTheme: false
// getters: materials(state) → resolveMaterials(effectiveMaterialSet(state))
// registry UNLISTED: "ui:board3DMaterials": "always", "ui:board3DMaterialsOverTheme": "always"
//   (Task 10 moves both into SETTINGS)
// themes.js parseImportedTheme: a `materials` object becomes normalizeMaterialSet(it);
//   anything else is deleted
```

Normalising: a number field is clamped to [0, 1]; a missing or non-number one takes the slot group's default; a texture not in `TEXTURES` ("glass" included) is "none"; unknown keys at any level are dropped (`opacity`, `table` included); a slot that is not an object becomes null; `players.sync` not a Boolean becomes true.

- [ ] **Step 1: Write the failing tests** in `materials-model.spec.js` (plain; `require("../../src/utils/materials.js")`, `require("../../src/themes.js")`):
  - "an empty set resolves to today's look": `resolveMaterials(emptyMaterialSet())`: `pieces[1].flat` deep-equals `{ texture: "none", pattern: 0.5, uniqueness: 0.5, roughness: 0.5, metalness: 0, sheen: 0, clearcoat: 0, bump: 0.5, frost: 0 }`; every piece slot of both players equals it; `board1.roughness` and `board2.roughness` 0.8, `panel` 0.8, `frame` 0.6; `rings` null; no `table` key.
  - "all reaches every slot without its own": `all = W` (wood, roughness 0.3): every piece slot of both players, `board1`, `board2`, `panel`, `frame` deep-equal `W`; `rings` null.
  - "a slot's own beats its parent": `players[1].flat = S`: player 1's `flatEdge` and `flatBorder` are `S`, its `cap` the default; `board = B`: `board1`, `board2`, `panel` are `B`, `frame` the default; `board2 = D` too: `board2` is `D`, `board1` still `B`; `rings = R`: `rings` is `R`.
  - "a part is glass exactly when its colour is see-through": `slotLook(default piece, 0.5)` → texture "glass", alpha 0.5, frost 0; `slotLook(wood with frost 0.4, 0.3)` → "glass", 0.3, frost 0.4; `slotLook(wood, 1)` → "wood", 1, frost 0; `slotLook(none, 1)` → "none", 1.
  - "each slot has its colours": `slotColors("flat", { player: 1, sync: false })` `["player1flat"]`; with sync `["player1flat", "player2flat"]`; `flatEdge` and `cap` (player 2, no sync) `["player2special"]`; `flatBorder`, `capBorder` `["player2border"]`; `board` `["board1"]`, with `checker: true` `["board1", "board2"]`; `board2` `["board2"]`; `panel` `["board3"]`; `frame` `["secondary"]`; `rings` `[]`; `all` the six `player{1,2}{flat,special,border}`.
  - "glass writes the colour": `withAlpha("#cfd8dc", 0.5)` `"#cfd8dc80"`; `withAlpha("#202b59cc", 1)` `"#202b59"`; `withAlpha("#fff", 0.3)` `"#ffffff4d"`. `slotColorChanges` lists only the colours it changes: `({ player1flat: "#cfd8dc", player2flat: "#202b59cc" }, "flat", { sync: true }, "glass")` deep-equals `{ player1flat: "#cfd8dc80" }`; with `1`, `{ player2flat: "#202b59" }`; with `0.3`, `{ player1flat: "#cfd8dc4d", player2flat: "#202b594d" }`. `slotAlpha({ board1: "#90a4ae", board2: "#90a4ae80" }, "board", { checker: true })` close to 0.502 (3 digits).
  - "sync gives player 2 player 1's": sync true, `players[1].flat = S`, `players[2].flat = X`: `pieces[2].flat` is `S`; sync false: `X`.
  - "edits are pure and follow sync": `setSlot(set, "flat", 2, M)` with sync true sets `players[1].flat` and leaves the input unchanged; `setSync(set, false)` makes `players[2]` deep-equal `players[1]`; `copyPlayer(set, 2, 1)` makes `players[1]` deep-equal `players[2]`.
  - "normalising repairs anything and never throws": for `undefined`, `null`, `[]`, `"x"`, `42`, `{ players: null }`: deep-equals `emptyMaterialSet()`. `{ all: { texture: "plastic", roughness: 7, pattern: "x", opacity: 0.3, extra: 1 }, players: { sync: "yes", 1: { flat: 5, hat: {} } }, table: {}, junk: true }` → `all` the piece defaults but `roughness` 1, no `opacity`; `players.sync` true; `players[1].flat` null; no `hat`, `table` or `junk`. `frame: { roughness: -1 }` → `frame.roughness` 0, other fields the frame defaults. `{ all: { texture: "glass", frost: 2 } }` → texture "none", frost 1.
  - "the effective set follows the theme and the switch": a theme with `materials.all.texture "wood"`, switch off → `all.texture` "wood"; switch on → the global set; a theme without `materials` (or with an empty set) → the global set whatever the switch.
  - "hasMaterials": empty false; any one slot true.
  - "slotSource names where a slot's material comes from": empty → `flat` "default", `rings` "square"; `all` set → `flat` "all", `flatEdge` "all"; `players[1].flat` set → `flatEdge` "flat", `flat` "own"; and `slotSource(setSlot(set, "flat", 1, null), "flat", 1)` "all" when `all` is set.
  - "soundMaterial takes the face, as the scene draws it": flat wood, flatEdge metal, cap stone, alphas `{ flat: 1, special: 1 }` → `(r, 1, "flat", a)` "wood", `"wall"` "wood", `"cap"` "stone"; empty set with `{ flat: 0.5, special: 1 }` → flat "glass", wall "glass", cap "none"; with `{ flat: 1, special: 0.5 }` → flat "none", wall "none", cap "glass".
  - "importing a theme repairs its materials": `parseImportedTheme(JSON.stringify({ name: "T", colors: { primary: "#fff" }, materials: { all: { texture: "wood", roughness: 2 } } }))` → `materials.all` the piece defaults but texture "wood", roughness 1; with `materials: "bad"` → no `materials` key.
- [ ] **Step 2: Run.** SW: `e2e/materials-model.spec.js`. Expected: FAIL (module missing). SW: `e2e/settings.spec.js e2e/settings-backup.spec.js e2e/theme-import.spec.js e2e/storage-persistence.spec.js`. Expected: pass (baseline).
- [ ] **Step 3: Implement** `src/utils/materials.js`, the defaults, the getter, the `UNLISTED` entries and the import normalisation.
- [ ] **Step 4: Verify.** SW: the five specs above. Expected: all pass.
- [ ] **Step 5: Commit.** Prettier; `git add` the six files by name; commit "Model 3D materials as sets of slots, global and per theme".

---

### Task 3: Materials reach the scene: slots, roughness, metalness, sheen, clearcoat, glass

No texture yet: every slot draws as "none". Glass pieces draw as today's see-through pieces (the Low tier's glass); glass surfaces draw as today's composite with glass's gloss and frost. This task builds the uniform plumbing, the instanced attributes, the layers and `looks.js`, and proves the default look unchanged.

**Files:**

- Create: `src/scene3d/textures.js`, `src/scene3d/looks.js`, `tests/e2e/board-3d-materials.spec.js`
- Modify: `src/scene3d/materials.js`, `src/scene3d/scene.js` (wiring only: `setTheme` and `setMaterials` both end in `applyLooks`), `src/scene3d/theme.js` (`checker`, `surfaceAlpha`), `src/scene3d/layout.js` (`pieceSeed`), `src/scene3d/index.js`, `src/components/board/BoardScene.vue`, `tests/e2e/scene-helpers.js`, `tests/e2e/board-3d.spec.js` (helpers moved out)

**Interfaces:**

- Consumes: `resolveMaterials`, `slotLook`, `DEFAULTS` (Task 2); the store getter `ui/materials`.
- Produces:

```js
// textures.js
export const TEXTURE_INDEX = { none: 0, stone: 1, wood: 2, metal: 3, glass: 4 };
export const GLASS_ROUGHNESS = 0.06, GLASS_FROST_ROUGHNESS = 0.45;
export const glassRoughness = (frost) => GLASS_ROUGHNESS + GLASS_FROST_ROUGHNESS * frost;
// A Look as two vec4s: a = [texture index, pattern, uniqueness, bump],
// b = [roughness, metalness, sheen, clearcoat]; glass: a = [4, 0, 0, 0],
// b = [glassRoughness(frost), 0, 0, 0]; with lowGlass (a glass piece drawn as
// today's see-through piece): a = [0, 0, 0, 0], b = [DEFAULTS.piece.roughness, 0, 0, 0]
export function packMaterial(look, { lowGlass = false } = {}) // → { a, b }
export const TEXTURE_HEAD;      // GLSL: uniform vec4 uMatA[3], uMatB[3]; texture
                                // functions (texture 0 only here: d = h = r = 0)
export const TEXTURE_FRAGMENT;  // picks the slot (MAT_SLOT) and applies the texture
                                // to diffuseColor: in a piece's shader appended after
                                // RIM_FRAGMENT + STACK_FRAGMENT; in a surface's after
                                // <color_fragment>
export const TEXTURE_ROUGHNESS, TEXTURE_METALNESS; // after <roughnessmap_fragment>,
                                // <metalnessmap_fragment>
export const TEXTURE_LAYERS;    // after <lights_physical_fragment>, each line under
                                // #ifdef USE_SHEEN / #ifdef USE_CLEARCOAT:
                                // material.sheenColor = vec3(sheen);
                                // material.sheenRoughness = SHEEN_ROUGHNESS;
                                // material.clearcoat = clearcoat;
                                // material.clearcoatRoughness = CLEARCOAT_ROUGHNESS
export const SHEEN_ROUGHNESS = 0.6, CLEARCOAT_ROUGHNESS = 0.15;

// theme.js: sceneTheme(...) gains checker: Boolean(theme.boardChecker) and
// surfaceAlpha: { board1, board2, panel, frame } (board1's, board2's, board3's
// and secondary's own alphas, 1 where opaque); the colours stay as today

// looks.js
export const GLASS_FROST_WHITE = 0.2, GLASS_FROST_COVER = 0.5;
// Frost as a see-through drawing shows it with uniforms only: the colour
// towards white by GLASS_FROST_WHITE · frost · (1 − alpha), the alpha towards
// 1 by GLASS_FROST_COVER · frost · (1 − alpha)
export function lowFrost(color, alpha, frost) // → { color, alpha }
// Each player's flat, wall and cap material: setPieceColors' argument as
// today's colours give it ({ color, rim, rimWidth, edge, alpha: { face, edge,
// rim } }), `materials: { face, edge, border }` (Looks from slotLook), `glass`
// and `frost`, each { face, edge, rim }. Flat: face = flat slot at the flat
// alpha, edge = flatEdge at the special alpha, rim = flatBorder over the flat
// fill. Wall: face = flat slot at the flat alpha, edge = flatEdge at the
// special alpha, rim = flatBorder over the special fill. Cap: face and edge =
// cap at the special alpha, rim = capBorder over the special fill. A rim whose
// border colour is see-through takes its fill's Look (texture, glass, frost)
export function pieceLooks(theme, resolved) // → { 1: { flat, wall, cap }, 2: {…} }
// Each surface's Look: board1, board2, panel, frame at their surfaceAlpha;
// rings (resolved.rings or null) at its square's alpha; plus the scene theme's
// surface colours with lowFrost's colour applied to glass ones
export function surfaceLooks(theme, resolved) // → { looks: { board1, board2, rings,
                                              //   panel, frame }, colors }
// Sets every piece and surface material from the two: colours (pieces at Low
// through lowFrost), uniforms; `lowGlass` until Task 9 makes it per tier.
// glassChanged: whether any alpha drawn or any mesh's glass changed (shadows
// then redraw once)
export function applyLooks({ pieces, surfaces }, theme, resolved, { lowGlass = true } = {})
                                              // → { glassChanged, pieces, surfaces }

// materials.js
// pieceMaterial gains `layers` (Boolean, default true): material.sheen and
// material.clearcoat 1 when on (USE_SHEEN, USE_CLEARCOAT compiled), 0 off.
// The faded, near, inner and see-through-shadow variants copy sheen and
// clearcoat. MAT_SLOT in a piece's fragment: 0 face, 1 edge, 2 border
// (rimFace > 0.5 and rimAmount > 0.5 decide; colours keep today's blend)
// Sets uMatA/uMatB from three Looks (packMaterial, with lowGlass for glass ones)
export function setPieceMaterials(material, { face, edge, border }, { lowGlass = true } = {})
// surfaceMaterial(color, roughness) unchanged for untextured uses (the table,
// highlights.js); `textured` adds the texture chunk with `slots` entries
export function surfaceMaterial(color, roughness, { textured = false, layers = false, slots = 1 } = {})
export function setSurfaceMaterials(material, looks) // up to 3 Looks
// aPiece (vec3: seed, the dx and dz of the piece lying on it, room space) on a
// piece mesh; aSquare (vec2: seed, slot 0 board1 | 1 board2 | 2 rings) on a
// board or inset mesh
export function instancedGeometry(base, attributes) // → a BufferGeometry sharing
                                // base's index and attributes, plus `attributes`

// layout.js
export const pieceSeed = (id) // → [0, 1): FNV-1a of the id string over 2^32

// scene.js
setMaterials(resolved) // applyLooks; one frame; shadows only if glassChanged; compiles nothing
// stats() gains programs: renderer.info.programs.length
// snapshot().squares[i] gains material: "board1" | "board2" | "rings"
// snapshot() gains looks: { pieces: pieceLooks' result as applied (after lowFrost),
//   surfaces: surfaceLooks' looks }
```

Parts: the panel takes `panel`; the frame, slab and well floor `frame`; a square `board2` on a checkered theme's dark squares, `board1` elsewhere, and `rings` instead where `resolved.rings` is set and the square shows a ring (`shownRing`); its ground and shape share it. The table keeps `surfaceMaterial(…, 0.9)` and its own `onBeforeCompile`, untextured. Each piece mesh gets its own geometry from `instancedGeometry(flat | cap, { aPiece })`; its near mesh shares it; its inner mesh gets `instancedGeometry(flatSides, { aPiece })` with the same attribute object; the faded mesh its own `aPiece`. `aPiece`'s dx, dz are 0 until Task 6. **Never dispose a geometry made by `instancedGeometry`**: it shares the base's GL buffers with the other meshes and the outline's hulls (`outline.js` `hullOf`); free only its own attributes and keep the base geometries alive. BoardScene: `PARTS` gains `"materials"`; a computed `materials` (null outside 3D) from `ui/materials`, and its watcher, give them.

Move from `board-3d.spec.js` into `scene-helpers.js`, at module scope, and export: `topView(page)` (returning `{ enter3D, pixels3D }` as now), `rgbOf`, `toLinear`, `toLevel`, `sceneAtRest`. Add:

```js
// [r, g, b] mean in linear light (returned as sRGB levels), its luminance's
// standard deviation in levels, and each pixel row's mean luminance, over the
// projection of a square patch of side 2·half on the plane y round (x, z)
patches3D(page, spots /* [{ x, y, z, half }] */); // → [{ mean, sd, rows }]
setMaterials(page, set); // dispatches ui/SET_UI board3DMaterials; waits for the scene at rest
rendererKind(page); // "gpu" | "software" (UNMASKED_RENDERER_WEBGL contains SwiftShader)
saveTheme(page, theme); // adds a custom theme (ui/SET_UI themes) and selects it; the
// test's afterEach removes it and selects classic again
```

- [ ] **Step 1: Record today's look.** At the commit this task starts from, with a throwaway script, read on the GPU and in software, at tilt `[0, 0.65]` (rotation mode Tilt, as `board-3d.spec.js` sets it), 1600×1200, theme classic and then aer (checkered), position `[Size "6"]\n[TPS "x6/x6/x2,2C,x3/x3,1,x2/x,1S,x4/x6 1 5"]`: the flat's top on d3 (0.15 in from its left edge), its near edge face, the wall's broad face on b2, the capstone's side on c4, an empty light and dark square (a6, b6), the frame's top left of a1, the table 0.4 below the frame's near side, and on classic only the panel beside the reserve (aer's `board3` is see-through: its panel turns glass). Write them into the new spec as `TODAY = { gpu: {…}, software: {…} }`.
- [ ] **Step 2: Write the failing tests** in `board-3d-materials.spec.js` (`useWebGLArgs(test)`, 180 s, skip without WebGL; `sceneQuality(page, { full: true })` where pixels are read):
  - "with no materials the scene draws as it did": every `TODAY[rendererKind]` spot `colorMatches`.
  - "each slot reaches its part": metalness 1 in one slot at a time, the same spots: `players[1].flat` changes the d3 top (≥ 6 levels in some channel) and the wall's broad face on b2, not the d3 edge face; `flatEdge` the edge face, not the top; `flatBorder` a spot on the rim (0.005 in from the top's outline) and neither of the others; `cap` the capstone's side; `board2` on aer b6, not a6; `frame` and `panel` (classic) their spots only; the table's spot changes for none. With aaron (4 rings) and `rings` set: `snapshot().squares` has `material: "rings"` exactly where `shownRing` gives a ring, and those squares' pixels change.
  - "roughness, metalness, sheen and clearcoat each change a piece": player 1's flat on d3 at `[0, 0.65]`, one field at a time from default to its far end (roughness 0 and 1, metalness 1, sheen 1, clearcoat 1): the top or the far edge face (sheen: the far edge face) differs from the default by ≥ 3 levels.
  - "a see-through colour is glass whatever the material": Bubbletron, the existing see-through test's position, straight above: with no materials the d3 flat's centre `colorMatches` what "from straight above, a see-through piece shows the board through its fill" expects and `snapshot().looks.pieces[1].flat.glass.face` is true; with `all` wood: still true, `alpha.face` 0.8 (2 digits), the same pixel. A saved copy of classic with `player1flat` `#cfd8dc33`: `glass.face` true and the centre `colorMatches` `compositeColors(square, "#cfd8dc", 0.2)`.
  - "a see-through border shows the fill and takes its material": a saved copy of classic with `player1border` at alpha `80`: the rim spot `colorMatches` the border laid at 0.5 over `player1flat`, `looks.pieces[1].flat.alpha.rim` 1; `players[1].flat` metalness 1 changes the rim spot (≥ 6 levels), `players[1].flatBorder` metalness 1 does not (< 2).
  - "frost whitens today's glass": the saved classic with `player1flat` `#cfd8dc80`, `players[1].flat.frost` 0 then 1: the d3 centre is lighter by ≥ 3 levels in every channel at frost 1, and `looks.pieces[1].flat.alpha.face` close to 0.75 (2 digits).
  - "a see-through board is glass, the 2D colour from above": a saved copy of classic with `board1` `#90a4ae80`: `snapshot().looks.surfaces.board1.texture` "glass"; from straight above the a6 centre `colorMatches` the 2D board's pixel there (`compositeColors(secondary, board1, 0.5)`); with `all` wood the texture is still "glass".
  - "a material change draws one frame, no shadows, and compiles nothing": `stats()` before and after `setMaterials` for each of roughness, metalness, sheen 0→1, clearcoat 0→1: `frames` +1, `shadowFrames` +0, `programs` equal. On the saved classic with a see-through `player1flat`, frost 0→1: `shadowFrames` +1.
  - "materials take no draw calls": `stats().calls` with every slot overridden by an opaque texture equals the default's.
  - "a material change mid-move keeps the move": `setTimeScale(0.25)`, a move that arcs made with `game/INSERT_PLY`, change `all.metalness` while `moving > 0`: the move ends (`moving` 0) with `snapshot().pieces` equal to a run without the change.
- [ ] **Step 3: Run.** GPU: `e2e/board-3d-materials.spec.js`. Expected: FAIL (`setMaterials` missing; `looks` undefined).
- [ ] **Step 4: Implement.** Every `.replace` of a three.js chunk throws if the chunk is missing, as `withoutRoomLight` does. Keep `RIM_CYLINDER` added to three's defines, never replacing them. The colour code now in `scene.js`'s `setTheme` (setPieceColors per player and kind, the surfaces' colours) moves into `applyLooks`.
- [ ] **Step 5: Verify.** GPU and SW: `e2e/board-3d-materials.spec.js e2e/board-3d.spec.js e2e/board-3d-play.spec.js e2e/board-3d-vertical.spec.js e2e/scene-theme.spec.js e2e/highlight-pieces.spec.js`. Expected: all pass (the existing ones unchanged).
- [ ] **Step 6: Look.** Screenshots at `[0, 0.65]` and from a low turntable view (elevation 70°): classic default; classic with `all` sheen 1; with `all` clearcoat 1; with player 1's flats metalness 1 roughness 0.3; Bubbletron default and with `all` wood; ignis (glass board and panel). Judge: the default is indistinguishable from the parent commit's; sheen brightens the far edges like dust, not the tops; clearcoat adds a gloss without changing the colour from above much; metal reads as metal; Bubbletron with wood is still glass; ignis's board reads as glossy, its colour unchanged from above.
- [ ] **Step 7: Commit.** Prettier; `git add` every file in the list by name; commit "Give the 3D scene's parts materials with sheen and clearcoat".

---

### Task 4: Stone, wood and brushed metal

**Files:**

- Modify: `src/scene3d/textures.js`, `src/scene3d/materials.js` (octaves define, bump), `src/scene3d/layout.js` (`turnYaw` in `pieceTransforms`), `tests/e2e/board-3d-materials.spec.js`, `tests/e2e/scene-layout.spec.js`

**Interfaces:**

- Consumes: Task 3's uniforms, `aPiece`/`aSquare` seeds; `turnAt`, `planTurn`, `boardTurn` (`motion.js`, `layout.js`, as Task 16 left them).
- Produces:

```js
// textures.js (GLSL in TEXTURE_HEAD; constants exported for tests)
export const OCTAVES = 3; // the PROC_OCTAVES define until Task 8 sets it per tier
// Per texture: colour contrast at pattern 0.5 (amplitude 2·pattern·contrast),
// roughness variation, height scale at bump 1, scale per square, fBm gain
export const RECIPES = {
  stone: { contrast: 0.25, rough: 0.2, bump: 0.003, scale: 4, gain: 0.5 },
  wood: { contrast: 0.35, rough: 0.15, bump: 0.004, scale: 5, gain: 0.75,
    stretch: 18, distortion: 2, ramp: [-1, -0.45, 0, 0.45, 1] },
  metal: { contrast: 0.12, rough: 0.35, bump: 0.002, scale: 3, gain: 0.5 },
};
export const GROUP_SCALE = { piece: 1, board: 0.4, panel: 0.4, frame: 0.4 };
// GLSL: Surface texture(int kind, vec3 p, float seed, vec4 a)
//   → { float d; float h; float r; }  d zero-mean in [-1, 1]; h height; r roughness offset

// layout.js
// The yaw the board's turns alone give a piece lying on it at `transform`:
// the yaw a flat at transform [0, f] has after riding turns to `transform`
export function turnYaw(transform) // → radians
// pieceTransforms: each played flat and capstone (mini ones included) gets
// yaw turnYaw(transform); walls keep WALL_YAW (they turn back through a turn,
// motion.js wallReturn); unplayed pieces 0
```

The approach, decided:

- Coordinates are object space (`position` before the instance matrix), in squares, times `scale × GROUP_SCALE`: the pattern moves with its piece and never swims. Because a turn's ride turns pieces and then leaves them at `to`, a flat's or capstone's yaw at rest carries the board's turns (`turnYaw`), so the pattern does not jump 90° when a turn ends.
- **Uniqueness** moves each piece (square) to its own region of the pattern: offset `(hash3(seed) − 0.5) × 37 × uniqueness`; above 0.001 a wood piece's grain runs along x or z by `hash(seed + 5.3)`. At 0 every piece is identical. No tone change per piece.
- **Zero mean, no clipping:** `c' = c · (1 + a·d)`, `a = min(2·pattern·contrast, 1/max(c.r, c.g, c.b) − 1, 1)` in linear light. Wood's ramp is odd about the noise's middle; stone's clouds likewise; its veins (one-sided) have their measured mean subtracted, a constant the patch test pins; metal's streaks and blotches are symmetric.
- **Wood** follows Craig's Blender recipe: 3D fBm (`gain` 0.75, lacunarity 2) of `p` stretched 18:1 along the grain, domain-warped by a second fBm × `distortion`, through the 5-stop ramp; the same noise as the bump; small roughness offset. Stone and metal follow the spike's recipes (`git show prototype/photoreal-3d:public/prototype-3d/main.js`, `procSurface`), recast to produce `d`, `h`, `r`.
- **Pattern** scales colour contrast and roughness variation; pattern 0 is plain. **Bump** perturbs the normal by `h × bump × RECIPES.bump` with the spike's `procBump` (screen derivatives); fine detail fades by `fwidth` before it shimmers.
- Textures "none" and "glass" give `d = h = r = 0`.

- [ ] **Step 1: Write the failing tests** (full quality; classic unless named; `topView`; "straight above at Perspective 0" sets `perspective` 0 and puts it back):
  - `scene-layout.spec.js`, "a turn leaves every flat and capstone at the yaw it rode to": for each turn between transforms `[0, 0]`, `[1, 0]`, `[2, 0]`, `[3, 0]`, `[1, 1]` (every ordered pair that `boardTurn` makes a turn of), with `from = pieceTransforms` of a 5×5 position with flats, walls, capstones and a mini pile at the first transform and `to` at the second, `plan = planTurn(turn.angle, LIP, () => 0)`: for every flat and capstone, `turnAt(from, to, plan, 1 − 1e-9).yaw − to.yaw` is within 1e-6 of a multiple of 2π.
  - "from straight above, a textured board averages to its theme colour": stone, wood, metal, at pattern 0.5 and 1, uniqueness 1, on `[Size "8"]` with no pieces: the mean of `patches3D` over the 64 squares' centres (half 0.3) `colorMatches` classic's square colour; on aer the light and dark squares' means each match theirs.
  - "from straight above, textured pieces average to their colours": `[Size "8"]` with 16 flats of each player spread out, each texture, pattern 1, uniqueness 1: the mean over each player's flat tops (half 0.15) `colorMatches` `#cfd8dc` and `#546e7a`.
  - "pattern sets how visible the pattern is": wood on the empty 8×8, uniqueness 0, bump 0: `sd` over a square's patch is < 1 level at pattern 0, rises strictly through 0.25, 0.5, 1, and is ≥ 4 levels at 1; the same for stone and metal.
  - "uniqueness 0 repeats a piece, 1 varies it": straight above at Perspective 0, two player 1 flats, wood pattern 1: correlation of their patches' `rows` > 0.9 at uniqueness 0 and < 0.5 at 1.
  - "the pattern moves with its piece": straight above at Perspective 0, wood, a flat on c3; select it (it lifts): its patch's `rows` correlate > 0.98 with before. Then turn the board a quarter (`ui/SET_UI boardTransform`, as `board-3d.spec.js`'s turn tests do) and let it settle: the patch on the square the flat now lies on correlates > 0.98 with the same patch read in a frame of the ride's last 5% (held with the scene clock, as the outline tests' `holdWhen` holds a piece), turned by the quarter.
  - "a pure white piece keeps its colour under any pattern": a saved copy of classic with `player1flat` `#ffffff`, wood pattern 1, bump 0: the top's mean `colorMatches` `#ffffff`; with `#f2f2f2` its `sd` > 1 level.
  - "faded, mini and two-toned pieces keep working with a texture": wood pattern 1 everywhere. A faded pile (`[Size "5"]`, an 8-stack): `stats().faded` > 0 and the faded mesh's mean over a buried piece's side lies between the opaque piece's colour and the board's. `board3DBuried` "mini": every mini piece in `snapshot()` and a mini pile's top mean `colorMatches` its colour. A wall's top edge (straight above) averages to `player1special`.
  - "glass shows no pattern": the saved classic with `player1flat` `#cfd8dc80`, `players[1].flat` wood pattern 1, bump 1, then none pattern 0, bump 0: the d3 patch's mean and `sd` agree within 0.5 level.
  - "bump tilts the surface, not the colour": stone, pattern 0, bump 0 vs 1: from `[0, 0.65]` the flank's `sd` rises by ≥ 1 level; from straight above the mean still `colorMatches`.
  - "textures take no programs or calls": `stats().programs` and `calls` with every slot cycling through none, stone, wood, metal equal the default's.
- [ ] **Step 2: Run.** SW: `e2e/scene-layout.spec.js`; GPU: `e2e/board-3d-materials.spec.js`. Expected: the turn yaw test and the texture tests FAIL (yaw 0 at rest; no pattern).
- [ ] **Step 3: Implement** `turnYaw` and the texture functions. If a mean test fails by a steady bias, measure it (mean `d` over a large patch) and subtract it as that texture's constant in `RECIPES`, with a comment saying it was measured.
- [ ] **Step 4: Verify.** GPU and SW: `e2e/board-3d-materials.spec.js e2e/board-3d.spec.js e2e/board-3d-play.spec.js e2e/scene-layout.spec.js e2e/scene-motion.spec.js`. Expected: all pass.
- [ ] **Step 5: Look.** Screenshots at `[0, 0.65]`, deviceScaleFactor 2, classic and aaron, each texture with defaults and with pattern 1, uniqueness 1; one close view (zoom 3) of a stack of 6 wood flats; one in the vertical layout (390×844); a board turn with `?tune3d`'s Slow motion on, frames near its end. The spike is not served: read its recipes (`git show prototype/photoreal-3d:public/prototype-3d/main.js`) and say whether the grain, veins and streaks match what they describe at a similar scale, whether anything shimmers while the board turns, and whether the grain stays put as a turn ends.
- [ ] **Step 6: Commit.** Prettier; `git add` the five files by name; commit "Draw stone, wood and brushed metal in the theme's colours".

---

### Task 5: Soft lamps and full shadow ranges (parked defects)

**Files:**

- Modify: `src/scene3d/lights.js`, `src/scene3d/materials.js` (piece and surface materials take `litShader`), `src/scene3d/counts.js`, `src/scene3d/labels.js` (`litShader` for `withoutRoomLight`), `src/scene3d/scene.js` (the table's `onBeforeCompile` calls `litShader`; `TUNING_DEFAULTS.lampSoftness`), `src/components/board/SceneTuning.vue` (its slider), `tests/e2e/board-3d.spec.js`, `tests/e2e/scene-tuning.spec.js`, `tests/e2e/scene-layout.spec.js`

**Interfaces (Produces):**

```js
// lights.js
// How much the lamps widen every specular lobe they light (α = roughness²):
// α' = min(1, α + LAMP_SOFTNESS × H / distance to the lamp), for the base
// layer and the clearcoat; no energy normalisation. The environment's
// reflections are untouched.
export const LAMP_SOFTNESS = 0.25;
// Patches the spot-light loop of lights_fragment_begin (where the lamp's
// distance is known) and the two BRDF_GGX calls in RE_Direct_Physical; throws
// if three.js no longer has either; uniform uLampSoftness
export function softLamps(shader)
// withoutRoomLight(shader) then softLamps(shader): every lit material's
// onBeforeCompile calls it (pieces, surfaces, the table, highlights through
// surfaceMaterial, counts, labels)
export function litShader(shader)
// A fill lamp's shadow near plane: the largest that keeps every point over the
// hole (the squares and reserve) up to the key lamp's ceiling at `raise`
// beyond it; the key lamp's stays keyNear's
export function nearFor(lamp, layout, raise = 0)
// scene.js: TUNING_DEFAULTS gains lampSoftness: LAMP_SOFTNESS; setTuning sets
// uLampSoftness on every lit material
```

- [ ] **Step 1: Write the failing tests.**
  - `board-3d.spec.js`, "from straight above, an opaque flat's top is its colour": classic black's flat on d3 now `colorMatches` `#546e7a`, and its lift per channel is < 0.006 linear (the `LAMP_LIFT` band assertions go).
  - `board-3d.spec.js`, "an opaque capstone's top is its colour": its `LAMP_LIFT.min` assertion goes; the lift is < 0.006 linear per channel.
  - `board-3d.spec.js`, "softness 0 brings back the lamp's lift": `setTuning({ lampSoftness: 0 })`: the d3 flat's lift is within `LAMP_LIFT` (0.008-0.025), as before this task; tuning put back after.
  - `board-3d.spec.js`, "from straight above, a see-through flat's centre is the 2D board's pixel": off `fixme`. The 3D side is compared with the composite on both renderers (`colorMatches(flat3D, compositeColors(square, player1flat, alpha))`, Bubbletron, d3); the 2D side with the same composite only where `rendererKind(page)` is "gpu" (software draws the 2D board's see-through flat as 41,48,87 against the GPU's 35,40,73), where it is skipped with an annotation giving both pixels.
  - `scene-layout.spec.js`, "every lamp's shadow reaches as high as the key lamp's": for `boardLayout` at sizes 3 to 8, at `raise` 0 and at `raise = turnLift(size, pieceTransforms({ pieces: <the game's start, every piece unplayed>, config, transform: [0, 0], showUnplayed: true }))` (the reserve at its fullest): `shadowCeilings(layout, "soft", raise).all >= shadowCeilings(layout, "soft", raise).key − 0.01`; and `key` at `raise` 0 equals the value recorded at the parent commit (write the six numbers into the test).
  - `scene-tuning.spec.js`: the panel lists Lamp softness, and moving it to 0 changes `setTuning`'s `lampSoftness` to 0.
- [ ] **Step 2: Run.** GPU: `e2e/board-3d.spec.js -g "top is its colour|softness 0|centre is the 2D"`; SW: `e2e/scene-layout.spec.js e2e/scene-tuning.spec.js`. Expected: FAIL (lift ≈7 levels; fill ceilings low; no `lampSoftness`).
- [ ] **Step 3: Implement** `softLamps`, `litShader`, `nearFor`, the tuning value. The `SHADOW_BIAS` comment was tuned to today's depth ranges: if acne or a hard edge appears at the fill lamps' new range, report it with crops; do not retune bias.
- [ ] **Step 4: Verify.** GPU and SW: `e2e/board-3d.spec.js e2e/board-3d-materials.spec.js e2e/scene-layout.spec.js e2e/scene-tuning.spec.js e2e/scene-motion.spec.js e2e/highlight-pieces.spec.js`. Expected: all pass; Task 3's `TODAY` spots still match (if one doesn't, it sat in the lamp's highlight: move it 0.1 squares and say so); "a soft cast shadow fades out with no edge" and "pieces darken the board" pass at softness 4.
- [ ] **Step 5: Look.** Before/after at `[0, 0.65]` and straight above, classic: dark flats round d3/c4; a 10-stack on a1 of a 3×3 and on h8 of an 8×8 at rest, and a capstone in mid-arc across the 3×3 (`setTimeScale(0.05)`); a board turn of the 8×8 with the 10-stack, with Slow motion. Judge: the highlight on tilted tops is wider and softer but still there; dark tops no longer glow in the middle; the tall stacks' shadows keep their whole soft edge, during the turn too; no acne or banding where pieces meet the board; stack counts and in-board labels look as before.
- [ ] **Step 6: Commit.** Prettier; `git add` every file in the list by name; commit "Soften the lamps' highlight and keep every lamp's shadow on tall stacks".

---

### Task 6: Stacking: pieces sit a little askew

**Files:**

- Create: `src/scene3d/stacking.js`, `tests/e2e/board-3d-stacking.spec.js`
- Modify: `src/scene3d/layout.js` (`pieceTransforms` `stacking`), `src/scene3d/motion.js` (`planFlip` groups by `stackKey`), `src/scene3d/scene.js` (`writePieces`' columns and `writeOutlines`' places by `stackKey`; `aPiece` dx, dz written per frame), `src/scene3d/materials.js` (`STACK_FRAGMENT` reads `aPiece.yz`), `src/components/board/BoardScene.vue`, `src/store/ui/state.js`, `src/settings/registry.js`, `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md`
- Test: `tests/e2e/scene-layout.spec.js`, `scene-motion.spec.js`, `settings.spec.js`, `settings-backup.spec.js`

**Interfaces:**

- Consumes: `pieceSeed` (Task 3), `aPiece` (Task 3), `turnYaw` (Task 4).
- Produces:

```js
// stacking.js
export const JITTER_OFFSET = 0.03; // squares, radius of a disc
export const JITTER_YAW = 0.07;    // radians either way (4°)
// A played piece's offset and turn at `stacking`: (dx, dz) = stacking ×
// JITTER_OFFSET × (r cos θ, r sin θ), yaw = stacking × JITTER_YAW × (2u − 1),
// r = √hash, θ, u from pieceSeed(id) with salts; the same for an id wherever it is
export function jitter(id, stacking) // → { dx, dz, yaw }
// Which stack a placement belongs to: its square (with "/mini" for a mini
// piece's pile) for a played piece; for an unplayed one its x, z to 3 places
export function stackKey(placement) // → string

// layout.js: pieceTransforms({ …, stacking = 0 }): each played piece that is
// not mini moves by jitter(id, stacking) and adds its yaw (to turnYaw's, or a
// wall's WALL_YAW); unplayed and mini pieces sit squarely
// store: ui.board3DStacking (default 0)
// registry, after board3DFadeBuriedOpacity: ui("board3DStacking", { label:
//   "Stacking", control: "slider", min: 0, max: 1, step: 0.1, category: "board",
//   section: "scene3d", keywords: ["askew", "messy", "hand-placed", "jitter"],
//   disabledWhen: not 3D, disabledHint: "settings.requires3D", sync: "always" })
```

Stacks are grouped by `stackKey`, never by position, everywhere a stack is found: `writePieces`' columns (the stack contact, and the outline's `held` → `onPiece`), `writeOutlines`' `left` (a lifted piece's base) and a flying piece's `onPiece` (compare `stackKey(other)` with `stackKey(motion.to)`), and `planFlip`'s stacks (by `stackKey(from)`). Clearances need no widening: the still boxes come from the jittered placements (`boxOf`, `halves(yaw)`). Nothing in `outline.js` changes: the hull follows the instance matrix, and each piece's `{ y, onPiece }` comes from the grouping above. The stack contact reads the piece above's offset from the piece under it (`aPiece.yz`, room space, upper minus lower) and moves the footprint by it before turning it by its yaw. Motion: the curves as Task 16 left them; read `motion.js`. BoardScene passes `stacking: state.ui.board3DStacking` to `pieceTransforms` and wherever it makes placements for motion. If `motion.js`'s footprint table agrees with `layout.js`'s `FOOTPRINTS`, export the latter and import it in motion.js; if they differ, leave both and say so.

- [ ] **Step 1: Write the failing tests.**
  - `scene-layout.spec.js`, "stacking 0 places every piece squarely": `pieceTransforms` with `stacking: 0` deep-equals it without `stacking`, for the spec's existing positions.
  - "stacking keeps a piece in its square and off its neighbours": sizes 3 to 8, every square a 10-stack of mixed flats with a wall or capstone on top, stacking 1: every played piece's offset from its square's centre ≤ 0.03 + 1e-9; its yaw within 0.07 + 1e-9 of its yaw at stacking 0; the half-extent of its footprint (FOOTPRINTS turned by its yaw: `(w/2 − r)|cos| + (d/2 − r)|sin| + r` along x, the same with sin and cos swapped along z) plus its offset ≤ 0.2969 along each axis; so the gap between pieces of adjacent squares is ≥ 0.40.
  - "a piece keeps its place on its stack wherever it goes": the same piece id moved from a1 to b1: the same offset and yaw change.
  - "unplayed and mini pieces sit squarely at any stacking": with `buried: "mini"`, stacking 1: every unplayed and mini piece has its stacking-0 x, z, yaw.
  - "stackKey groups a jittered stack": at stacking 1, every piece of a square's stack has the same `stackKey`, a mini pile another, and two reserve piles two others.
  - `scene-motion.spec.js`: the existing clearance cases (arcs past standing stacks, the sliding hand, flips, the turn lift) rerun with placements from `pieceTransforms` at stacking 1: every arc and slide clears every standing piece's footprint as `boxOf` gives it; and `planFlip` of a position's movers at stacking 1 gives every piece of one stack the same path (`bulge` and `lift` deep-equal), as at stacking 0.
  - `board-3d-stacking.spec.js` (`useWebGLArgs(test)`, 180 s, skip without WebGL):
    - "the stack contact follows a piece set off its stack": `scene.setPieces` with a flat on c3 (`square: "c3"`) at the square's centre and one on it at (+0.03, 0), straight above at Perspective 0, full quality: on the lower top's exposed strip left of the upper piece, the pixel 0.005 from the upper's edge is darker than the one 0.025 from it by ≥ 3 levels.
    - "the outline hugs every piece of a jittered stack": stacking 1, `[Size "5"]`, a stack of four spread by `game/INSERT_PLY` so that the last move outlines several pieces, straight above at Perspective 0: `snapshot().outlined` equals the same move's at stacking 0; at each outlined top piece, the pixel 0.0125 outside the middle of each of its four edges (from its snapshot x, z and yaw) differs from the square under it by ≥ 6 levels. With the stack in hand (selected, lifted): `snapshot().outlined` equals stacking 0's.
    - "stacking takes no draw calls or programs": `stats().calls` and `programs` at stacking 1 equal those at 0.
  - `settings-backup.spec.js`, "a backup carries 3D preferences, not the device's view": also carries `ui:board3DStacking`.
- [ ] **Step 2: Run.** SW: `e2e/scene-layout.spec.js e2e/scene-motion.spec.js e2e/settings-backup.spec.js`; GPU: `e2e/board-3d-stacking.spec.js`. Expected: FAIL (no `stacking`, no `stackKey`).
- [ ] **Step 3: Implement.** `usage.md` "3D Settings", appended: "**Stacking** sets how far 3D pieces sit askew on each other, as if placed by hand."
- [ ] **Step 4: Verify.** GPU and SW: `e2e/board-3d-stacking.spec.js e2e/scene-layout.spec.js e2e/scene-motion.spec.js e2e/board-3d.spec.js e2e/board-3d-play.spec.js e2e/board-3d-vertical.spec.js`; SW: `e2e/settings.spec.js e2e/settings-backup.spec.js`. Expected: all pass (board-3d-play's known order-dependent "a change of more than one ply lets the pieces pass each other" excepted, reported if it fails).
- [ ] **Step 5: Look.** Stacking 0, 0.5, 1 on a position with 8-stacks, at `[0, 0.65]`, a low turntable view, and from straight above beside the 2D board; a stack spread by taps and the same move played, with Slow motion; a board turn. Judge: at 1 the stacks look hand-placed, not drunk; from above a stack's top is where 2D draws it; no piece touches a neighbour in flight or at rest; the groove shading follows the offset pieces; the outline is whole round offset pieces, its bottom line on the piece under each.
- [ ] **Step 6: Commit.** Prettier; `git add` every file in the list by name; commit "Let 3D pieces sit a little askew on their stacks".

---

### Task 7: Pieces sound like their material

**Files:**

- Modify: `src/sound/clack.js` (`MATERIALS.none`, `MATERIALS.glass`, the `level` field; not `RECORDING` or `restored()`), `src/boot/sound.js` (`materialOf`, its three callers, priming), `src/i18n/en-us/usage.md` ("Sound")
- Test: `tests/e2e/piece-sounds.spec.js`

**Interfaces:**

- Consumes: `effectiveMaterialSet`, `resolveMaterials`, `soundMaterial` (Task 2); `getBoardView` (`src/utils/boardView.js`); `parseHexRgba` (`src/themes.js`).
- Produces:

```js
// clack.js. A material may carry `level` (dB, default 0), added to synth's
// own level option: finish(out, gain + level + (m.level || 0)). Stone, wood
// and metal have none, so their output is unchanged.
// "none": stone on a table under a tablecloth
MATERIALS.none = {
  pitch: 0.95,
  tilt: -3,
  length: 0.55,
  contact: 2.2,
  level: -4,
};
// "glass" (planner's numbers, for Craig's ear): higher than metal, brighter,
// rings a little longer than stone, a harder contact than stone
MATERIALS.glass = { pitch: 1.3, tilt: 3, length: 1.15, contact: 0.7 };

// boot/sound.js
// The look a player's piece of `kind` ("flat" | "wall" | "cap") sounds: in
// the 3D view soundMaterial(resolveMaterials(effectiveMaterialSet(ui)),
// player, kind, alphas of ui.theme.colors' playerNflat and playerNspecial);
// "none" in 2D and 2.5D (they draw no materials)
export const materialOf = (state, player, (kind = "flat")); // → a LOOKS value
// A landing's kind: landingOf's top piece (isCapstone → "cap", isStanding →
// "wall", else "flat"); a ply landing's from its sound name (cap, capStack,
// smash → "cap"; wall, wallStack → "wall"; else "flat")
```

The landing piece decides, on the board and on a stack alike. A flattened wall is the capstone's material. All three callers pass the kind: pieces set down by taps or the move hotkeys (`game/SELECT_DROP_PIECES`), pieces called back, and a ply's landings. Sounds are made ahead for the looks in use: whenever the set of `materialOf` values for both players' flat, wall and cap changes while sound is on (checked on `ui/SET_UI` and `ui/SET_THEME` mutations, and when sound turns on), `player.prime(material)` for each new one.

- [ ] **Step 1: Record today's sounds.** At the commit this task starts from, in the page, for every name in `Object.keys(clack.SOUNDS)` and each of stone, wood, metal at seed 3, the spec's `stats` (`[samples, peak, rms, sample 300, sample 1500]`); write them into the spec as `BEFORE`.
- [ ] **Step 2: Write the failing tests** in `piece-sounds.spec.js`:
  - "stone, wood and metal sound as they did": every `BEFORE` row matches `stats` (samples exact, the rest to 5 digits); "a sound is made in its material" passes untouched (6774, 6363, 7596).
  - "none is the stone sound, muted": for every name at seed 3: `none` has fewer samples than `stone`; its peak over stone's is close to `10 ** (-4 / 20)` (0.63096, 4 digits); its zero-crossings per sample are fewer.
  - "glass rings brighter and a little longer than stone": for every name at seed 3: more samples than stone and fewer than metal; peak equal to stone's (4 digits); more zero-crossings per sample than stone's.
  - "a move entered as text sounds as its transition ends": its material assertion becomes `["none"]`.
  - "a move in 3D sounds its pieces' material": board view 3d (flags set in the store; no scene needed), global set with `players.sync` false, player 1 flat wood, player 2 flat metal, player 1 cap stone; play `1. a1 e5 2. Cc3`: `history` materials `["metal", "wood", "stone"]`.
  - "untextured pieces sound none in every view": default set, classic; the same moves in 3d, 2d and 2.5d → all "none".
  - "see-through pieces sound glass in 3D": a saved copy of classic with `player1flat` at alpha `80`: player 1's flat and wall → "glass", its capstone "none"; with `players[1].flat` wood → still "glass"; in 2d → "none".
  - "the face decides": player 1 flat none, flatEdge wood, flatBorder metal: a player 1 flat or wall landing is "none".
  - "a theme's materials sound unless mine are on top": a saved theme whose `materials.all.texture` is "wood" → "wood"; `board3DMaterialsOverTheme` true with the global set empty → "none".
  - "pieces set down by taps or hotkeys, or called back, sound their material": in 3d with every flat wood, the existing sequences "a stack spread by taps sounds each piece as it is set down", "a stack move made by hotkeys sounds as the same move by taps" and "a stack move called back sounds its pieces returning" give `history` materials all "wood".
  - "the materials in use are made ahead": in 3d with player 1's flats wood and sound on, `player.ready("flat", "wood")` reaches 2 (poll); then a see-through `player1flat`: `ready("flat", "glass")` reaches 2.
- [ ] **Step 3: Run.** SW: `e2e/piece-sounds.spec.js`. Expected: FAIL (no `none` or `glass`; every material "stone").
- [ ] **Step 4: Implement.** `usage.md` "Sound": "Pieces with no texture land with a softer clack. In 3D, pieces sound like their material, and glass ones with a brighter clack."
- [ ] **Step 5: Verify.** SW: `e2e/piece-sounds.spec.js e2e/ui-wording.spec.js`. Expected: all pass.
- [ ] **Step 6: Listen.** With a throwaway page or the app on 8083, play ten flats and five capstones landing in each of none, stone, wood, metal, glass, on the board and on stacks. Say whether "none" sounds like stone on a tablecloth (a little duller and shorter, not a different object), whether it is too quiet beside the others, and whether glass reads as glass and not as metal. Do not change the numbers without Craig.
- [ ] **Step 7: Commit.** Prettier; `git add` the four files by name; commit "Sound each 3D piece's material, and a muted sound for no texture".

---

### Task 8: Quality tiers

**Files:**

- Create: `src/utils/quality.js`, `src/scene3d/tiers.js`, `tests/e2e/scene-quality.spec.js`, `tests/e2e/board-3d-quality.spec.js`
- Modify: `src/scene3d/scene.js` (wiring: `quality` option, `setQuality`, `precompile`, `motionIntervals`, `setFillShadowsMoving`, stats), `src/scene3d/materials.js`, `src/scene3d/textures.js` (`OCTAVES` from the tier), `src/scene3d/lights.js` (map sizes and softness per tier), `src/components/board/BoardScene.vue` (tier, test hook, Auto, `compiling`), `src/components/board/Board.vue` (spinner while compiling), `src/components/board/SceneTuning.vue` (readout, switch), `src/store/ui/state.js`, `src/settings/registry.js`, `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md`, `tests/e2e/scene-helpers.js` (`sceneQuality`)
- Test: also `tests/e2e/settings-backup.spec.js`, `scene-tuning.spec.js`, `settings.spec.js`

**Interfaces:**

- Consumes: `pieceMaterial({ layers })`, `surfaceMaterial(…, { layers })`, `applyLooks` (Task 3); `OCTAVES` (Task 4).
- Produces:

```js
// src/utils/quality.js — plain
// pixelRatio caps min(devicePixelRatio, pixelRatio); shadowSize is the key
// lamp's map, the fill lamps' half (never under 256); layers: sheen and
// clearcoat compiled; glass: how glass pieces are drawn ("today", "fake",
// "screen"; Task 9). Shadows are redrawn in every moving frame at every tier.
export const QUALITY = {
  low:    { pixelRatio: 1,   octaves: 2, shadowSize: 512,  layers: false, glass: "today" },
  medium: { pixelRatio: 1.5, octaves: 3, shadowSize: 1024, layers: true,  glass: "fake" },
  high:   { pixelRatio: 2,   octaves: 4, shadowSize: 2048, layers: true,  glass: "screen" },
};
// Auto's thresholds, provisional (no device numbers are coming):
//   slowMs: a check is slow when the median moving interval is above it;
//   keepPace: fast when the 75th percentile is at most keepPace × the period
//     (the 10th percentile), and periodMax: the period at most this;
//   checks: fast checks in a row before stepping up; minIntervals: fewer change nothing
export const AUTO = { slowMs: 25, keepPace: 1.2, periodMax: 17.5, checks: 3, minIntervals: 30 };
// The tier in use: board3DQuality unless "auto"; then `pinned` (the test
// hook's tier) if given, else board3DAutoQuality, else "medium"
export function qualityTier(ui, pinned = null)
export function judge(intervals) // "slow" | "fast" | "between" | null (too few)
// One check of Auto, after a move settles; pure. state = { tier, streak,
// trial, refused }. Slow: one tier down (stay at low); if `trial`, the tier
// left joins `refused`; streak 0, trial false. Fast: streak + 1; at
// AUTO.checks, when the next tier up exists and is not refused: step up,
// streak 0, trial true. Between: streak 0. A check that is not slow ends a
// trial. `remember`: the tier to store, or null (a tier stepped down to at
// once; one stepped up to when its trial ends without being slow)
export function autoQuality(state, intervals)
// → { tier, streak, trial, refused, remember, verdict }

// src/scene3d/tiers.js
// Every lamp's map size and shadow.radius for a tier: radius = the tuning
// softness × shadowSize / SOFTNESS_SIZE, so softness in the scene does not
// change with the tier (SHADOW_RADIUS 4 is Medium's); blurSamples from the
// scaled radius
export const SOFTNESS_SIZE = 1024;
export function applyTier(tier, { renderer, lights, pieces, surfaces, softness })
// Compiles, in the real scene with its lights (renderer.compile), every
// program a piece or surface can take at this tier: each piece material
// opaque and see-through (from Task 9 its glass variant and far faces, and
// at High its patch and the frame copy's hook), faded, near, inner, see-through shadow, and the surfaces; one
// throwaway mesh per variant
export function precompile(renderer, scene, camera, variants)
// The last ≤ 60 frame intervals (ms) drawn while pieces moved
export function createFrameTimer() // → { frame(now, moving), intervals() }
// Freezes the fill lamps' maps (shadow.autoUpdate false) while `frozen`, and
// asks one redraw (needsUpdate) when they thaw. Never touches castShadow
// (a change of castShadow recompiles every lit program)
export function freezeFillShadows(lights, frozen)

// store: ui.board3DQuality "auto"; ui.board3DAutoQuality null (UNLISTED, "never")
// registry, after board3DStacking: ui("board3DQuality", { label: "Quality",
//   control: "select", options: Auto, Low, Medium, High (auto, low, medium,
//   high), category: "board", section: "scene3d", disabledWhen: not 3D,
//   disabledHint: "settings.requires3D", sync: "never" })

// scene.js
createScene(canvas, { quality = "medium", … }) // tests' shadowSize etc. still override
setQuality(tier)   // applyTier; octaves, layers and glass mode (one recompile);
                   // shadows redrawn; one frame
precompile()       // tiers.js precompile with the scene's variants
motionIntervals()  // the frame timer's intervals
// Developer's switch (not a setting, not saved, default on): off, the fill
// lamps' maps are frozen in frames where pieces move (the key lamp's are
// redrawn) and thaw when they settle
setFillShadowsMoving(on)
// stats() gains quality: { tier, pixelRatio, octaves, shadowSize, layers, glass }
//   and lamps: [{ mapSize, radius, autoUpdate }], the key lamp first

// BoardScene.vue: the tier is qualityTier(ui, __sceneTest.quality); Auto runs
// on `settled` only when board3DQuality is "auto" and either __sceneTest is
// unset or __sceneTest.autoQuality is true; precompile() before the first
// render (behind Board.vue's sceneLoading spinner); on a tier change
// setQuality behind the spinner: emits compiling (true, then false), which
// Board.vue's sceneLoading also shows for; then gives the size again.
autoQualityCheck(intervals) // runs autoQuality on Auto's state (for the
                            // session: { tier: the stored or medium, streak 0,
                            // trial false, refused [] }); applies a changed tier
                            // and dispatches SET_UI board3DAutoQuality with
                            // `remember` when not null. Choosing a tier by hand,
                            // then Auto again, starts from the stored tier afresh.
// SceneTuning.vue (?tune3d): a readout "Quality <tier> · moving median <ms>,
// p75 <ms>, period <ms> · <verdict>", updated on every check and when the tier
// is chosen by hand; a switch "Fill shadows while moving" after "Old motion"
// (setFillShadowsMoving)

// scene-helpers.js: sceneQuality(page, { full = false, tier = "medium" }) sets
// __sceneTest to { ...(full ? {} : CHEAP_SCENE), quality: tier }
```

- [ ] **Step 1: Write the failing tests.**
  - `scene-quality.spec.js` (plain, `require("../../src/utils/quality.js")`):
    - "the tier in use": `qualityTier({ board3DQuality: "auto", board3DAutoQuality: null })` "medium"; with `board3DAutoQuality: "low"` "low"; with pinned `"high"` "high"; `{ board3DQuality: "high", board3DAutoQuality: "low" }` "high" with or without a pin.
    - "a check judges whether moving frames keep pace": `judge(Array(30).fill(16.7))` "fast"; `Array(30).fill(8.3)` "fast"; 27 × 16.7 and 3 × 33.4 "fast"; 16 × 16.7 and 14 × 33.4 "between"; `Array(30).fill(20)` "between"; `Array(30).fill(30)` "slow"; 29 intervals → null.
    - "Auto's step", with `fast = Array(30).fill(16.7)`, `slow = Array(30).fill(30)`, `mid = Array(30).fill(20)`, fresh `{ tier: "medium", streak: 0, trial: false, refused: [] }`:
      - slow → tier "low", remember "low"; 29 slow intervals → state unchanged, remember null; slow at low → "low", remember null.
      - fast three times → after two, "medium" with streak 1 then 2, remember null; after the third "high", streak 0, trial true, remember null.
      - fast, fast, mid, fast → "medium", streak 1.
      - from that trial at high: mid → "high", trial false, remember "high"; instead slow → "medium", refused ["high"], trial false, remember "medium".
      - refused ["high"] at medium, fast three times → "medium", remember null.
      - from `{ tier: "low", … }`: fast three times → "medium" on trial; then mid → remember "medium".
      - slow at a held high → "medium", refused [], remember "medium".
  - `board-3d-quality.spec.js` (`useWebGLArgs(test)`, 180 s, skip without WebGL):
    - "each tier sets resolution, detail, shadows and glass": for low, medium, high via `board3DQuality`: `stats().quality` deep-equals `{ tier, pixelRatio: Math.min(devicePixelRatio, cap), octaves, shadowSize, layers, glass }` from `QUALITY`; `stats().lamps[0].mapSize` equals `shadowSize` (with `sceneQuality(page, { full: true })`, which sets no `shadowSize`).
    - "softness is the same at every tier": `lamps[i].radius / lamps[i].mapSize` equal at low, medium and high (1e-9); a capstone's shadow edge on classic at `[0, 0.65]`, its 10%-90% width in pixels at low and high within 20% of medium's.
    - "moving frames redraw the shadows at every tier": at each tier a move that arcs (`game/INSERT_PLY`): `shadowFrames` grows by the frames drawn while `moving > 0`.
    - "the first frames compile every program a piece can need": at each tier, after `ready`, record `stats().programs`; then show Bubbletron, a faded pile, the inner sides (an opaque-sided see-through flat), every texture in every slot, sheen and clearcoat at 1, ignis: `programs` never grows.
    - "a tier change compiles behind the spinner": an in-page `window.__vm.Board.$watch("sceneLoading", …)` records whether it was ever true; choose High: once `stats().quality.tier` is "high", it was.
    - "Sheen and clearcoat cost nothing at Low": at low, sheen 1 changes no pixel by more than 1 level and `programs` stays.
    - "Auto steps down after slow moves and remembers it": `__sceneTest.autoQuality` true; `BoardScene.autoQualityCheck(Array(30).fill(40))` → `board3DAutoQuality` "low", `stats().quality.tier` "low"; after a reload in 3D (same `__sceneTest`), "low".
    - "Auto climbs to High and keeps it once it holds": fresh profile, `autoQuality` true: `autoQualityCheck(Array(30).fill(16.7))` three times → tier "high", `board3DAutoQuality` null; once more with `Array(30).fill(20)` → "high" stored; after a reload, "high".
    - "a tier that fails its trial is dropped for the session": climb to high as above, then `autoQualityCheck(Array(30).fill(40))` → "medium" in use and stored; three more fast checks leave it "medium".
    - "Auto stays off under a pinned tier": `__sceneTest.quality` "medium" (no `autoQuality`): five arcing moves → `board3DAutoQuality` null, tier "medium".
    - "the fill lamps' shadows can rest while pieces move": `setFillShadowsMoving(false)`, an arcing move: in its moving frames every fill lamp's `autoUpdate` is false and the key lamp's true; after `settled` all true; `programs` the same before, during and after; with the switch on, all true throughout.
    - "a restored context keeps the materials and the tier": High, wood flats; lose and restore the context (`WEBGL_lose_context`): `stats().quality.tier` "high" and the d3 top's patch mean within 1 level of before.
  - `scene-tuning.spec.js`: with `?tune3d`, after a move settles the readout shows the tier and three numbers; "Fill shadows while moving" follows "Old motion" and is on by default.
  - `settings.spec.js`: the new keys are listed once (existing test). `settings-backup.spec.js`: `ui:board3DQuality` and `ui:board3DAutoQuality` are not in `BACKUP_IDS`; importing a file holding `"ui:board3DQuality": "high"` lists it in `skipped` and leaves the stored value as it was.
- [ ] **Step 2: Run.** SW: `e2e/scene-quality.spec.js e2e/settings.spec.js e2e/settings-backup.spec.js e2e/scene-tuning.spec.js`; GPU: `e2e/board-3d-quality.spec.js`. Expected: FAIL (no module, no tiers).
- [ ] **Step 3: Implement.** The tier's pixel ratio replaces `createScene`'s `Math.min(devicePixelRatio, 1.5)` default; `PROC_OCTAVES`, `layers` and the glass mode come from the tier (every mode draws as "today" until Task 9). `usage.md` "3D Settings", appended: "**Quality** sets how finely the 3D view is drawn: Auto (the default) adjusts it to how smoothly pieces move on this device; Low, Medium and High fix it. Glass looks most like glass at High." "Backing Up Settings": a bullet "The 3D view's Quality isn't in a backup: each device keeps its own."
- [ ] **Step 4: Verify.** GPU and SW: `e2e/board-3d-quality.spec.js e2e/board-3d-materials.spec.js e2e/board-3d.spec.js e2e/board-3d-stacking.spec.js e2e/scene-tuning.spec.js e2e/no-page-errors.spec.js`; SW: `e2e/scene-quality.spec.js e2e/settings.spec.js e2e/settings-backup.spec.js`. Expected: all pass.
- [ ] **Step 5: Look and time.** On the GPU at 1280×800 with CPU throttling 4× (CDP `Emulation.setCPUThrottlingRate`): enter 3D at each tier with wood everywhere; note the time from choosing 3D to `ready`, and the median and p75 frame interval of a 5-ply sequence of moves, at Low also with "Fill shadows while moving" off. Screenshot each tier at `[0, 0.65]`. Judge: Low still looks like the same material, only coarser; the shadows' softness looks alike at each tier; entering 3D and changing tier show the spinner for the whole compile, with no hitch on the first faded pile or see-through theme afterwards. Report the numbers; `AUTO` stays provisional.
- [ ] **Step 6: Commit.** Prettier; `git add` every file in the list by name; commit "Add Low, Medium, High and Auto quality to the 3D view".

---

### Task 9: Glass pieces at Medium and High

**Files:**

- Create: `src/scene3d/glass.js`, `tests/e2e/board-3d-glass.spec.js`
- Modify: `src/scene3d/materials.js` (glass variants share the piece material's uniforms), `src/scene3d/looks.js` (`lowGlass` from the tier), `src/scene3d/tiers.js` (`precompile`'s glass variants), `src/scene3d/scene.js` (wiring: which pass draws glass meshes, High's patches and frame copy hook, `TUNING_DEFAULTS.glassReflection`, stats), `src/scene3d/contact.js` (lighter contact under glass), `src/components/board/SceneTuning.vue` (`glassReflection` slider), `tests/e2e/board-3d.spec.js` and `tests/e2e/board-3d-materials.spec.js` (tests of today's see-through drawing pinned to Low)

**Interfaces:**

- Consumes: `pieceLooks`, `applyLooks`, `lowFrost`, `GLASS_FROST_WHITE`, `GLASS_FROST_COVER` (Task 3, `looks.js`); `GLASS_ROUGHNESS`, `GLASS_FROST_ROUGHNESS`, `glassRoughness`, `packMaterial` (Task 3, `textures.js`); `QUALITY[tier].glass`, `setQuality`, `precompile` (Task 8).
- Produces:

```js
// glass.js — follows the spike (712d470b: materials.js GLASS_HEAD,
// GLASS_COMPOSE, glassBackMaterial; scene.js applyGlass, copyFrame), ported to
// today's scene.js; no transmission, no URL options, no bench
export const GLASS_IOR = 1.5;
export const GLASS_SPECULAR = 0.5;  // specularIntensity of glass pieces (pieces 0.2)
export const GLASS_SHADOW = 0.6;    // shadow and contact shade under glass, × today's
export const GLASS_BLUR = 0.02;     // High: frost 1 blurs over 2% of the buffer's height
export const GLASS_REFLECTION;      // the environment's reflection on glass, × three's;
                                    // settled in Step 4 (tuning value glassReflection)
export const GLASS_TWIN;            // a glass material's pass (uGlassPass): a glass
                                    // mesh's twin, both sides in one draw: its front
                                    // faces all but the nearest glass on each pixel,
                                    // its back faces the far side (not facing down);
                                    // 0 the nearest (fix round 5; before, GLASS_FAR
                                    // and GLASS_FAR_SIDE, a twin each)
export function glassMaterial(material, pass = 0) // three's PHYSICAL defines
                                    // kept, GLASS_FAKE defined, the piece material's
                                    // uniforms shared, premultiplied output (no channel
                                    // over its alpha), front pass, at Medium and High;
                                    // one program for every pass
export function glassPatchMaterial(material) // High: GLASS_SCREEN, the copy sampled
                                    // refracted, opaque, each pass, the piece's own
                                    // geometry, instances and vertex shader
export function glassSides(inner)   // an opaque sides' material (innerSideMaterial)
                                    // drawn by pass (uGlassSides): all; the nearest
                                    // glass's stack's (straight, over the patches); or
                                    // the rest (among the far glass) (Task 39)
export function glassIdsMaterial()  // the places of the nearest glass
export function createGlassIds(renderer, uniforms) // → { material, add(mesh),
                                    //   remove(mesh), draw(camera), compile(camera),
                                    //   bytes(), free(), dispose() }: from a scene of
                                    //   its own (fix round 3)
export const GLASS_KEEP_MS = 2000   // textures kept once no glass is in view,
                                    //   by the scene's clock (fix round 4)
export function createFrameCopy(renderer, uniforms, name) // High: → { hook,
                                    //   bytes(), setMips(), taken(), newFrame(),
                                    //   free(), dispose() }
// Which pass draws each piece mesh at a mode: at every mode a see-through
// mesh (glass or not), its near and inner meshes are drawn in the front
// pass only, over the interface, and at Medium and High the far glass and
// far sides too (frontOnly), after the places of the nearest glass are drawn
// (drawIds); at "screen" the main pass draws each glass mesh's patch after
// its one copy's hook, the front pass after its two (before and after the
// far glass) (amended by Task 28 fix round 2; Task 26 removed the far faces,
// fix round 2 drew the far side again, its base left out; fix round 3 draws
// none of it while no glass piece is in view; fix round 4 draws every glass
// piece's far side, a flat's and a wall's too, an opaque border's whole;
// fix round 5 draws a glass mesh's far glass and far side in one draw of
// one double-sided twin, glassMaterial(material, GLASS_TWIN))
export function createGlassLayer(scene, renderer, { materials, uniforms,
  //   clock, later }) (clock(): the scene's, in seconds;
  //   later(at, then): calls `then` once it reaches `at`; fix round 4;
  //   no `noShadow`: the twins cast none, and the shadow maps draw what
  //   casts alone since Task 36, fix round 5)
  //   → { setMode(mode), mode(),
  //   update(meshes, looks) (→ whether which meshes are glass changed),
  //   sync(camera), drawIds(camera),
  //   precompile(camera), isGlass(key), hasGlass(),
  //   frontOnly(), patchesShown(), inFront(on, opaque), materials(), stats(),
  //   restore(), dispose() }
// scene.js: stats() gains glass: { mode, meshes (glass meshes in view),
//   copyBytes, idBytes, twins, patches, copies, idCalls, shine }, and
//   lightsState (three.js's state of the lamps the pieces were set up for)
// scene.js: each piece mesh's geometry gains aGlassStack (vec2: the air
//   under the piece, and how near what lies on it is to lying on it),
//   written for glass meshes alone (fix round 4: nothing at Low)
```

Glass pieces, decided (glass surfaces stay as Task 3 draws them, at every tier):

- **Which meshes:** a piece mesh is glass when any of its surfaces is (`pieceLooks(…).glass`). Opaque surfaces of a glass mesh draw opaque. Faded pieces are drawn as today's faded pieces at every tier (front pass, 1.4/1.5); mini pieces are glass like any piece.
- **Low (`today`):** the branch head's see-through drawing plus `lowFrost`, as Task 3 left it (`lowGlass` true). No new programs, passes or memory.
- **Medium (`fake`):** the spike's fake glass: Schlick Fresnel at `GLASS_IOR`; the path through the piece traced in its own frame (box for flats and walls, cylinder for capstones, the orthographic camera at Perspective 0 handled); `T = (1 − alpha)^(L / L0)`, L0 the thickness the alpha means (a flat face-on, a capstone's height), L/L0 clamped to 0.6..6; highlights and reflections not dimmed by alpha; far inner faces; roughness `glassRoughness(frost)`; frost raises the cover and whitens with `GLASS_FROST_COVER` and `GLASS_FROST_WHITE` in the shader (`lowFrost` not applied). No refraction.
- **High (`screen`):** the front pass draws Medium's glass. The main pass, after its opaque things, copies the frame (the hook, 0.92) and draws over each glass mesh an opaque patch (`glassPatchMaterial`, 0.95, depth-tested and written): the refracted ray (1/ior) walked the traced path, the exit point projected and the copy sampled there (sRGB-decoded, clamped at the screen's edges); frost samples the copy at lod `log2(max(1, frost × GLASS_BLUR × height px))`. No glass colour or highlights in the patch. Over the board the page composites the front's glass over it, `glassRgb + through · refracted`; over the interface the DOM covers the patch and the glass is Medium's there, with no seam. (Amended by Task 28: the front pass draws patches too, from copies of its own, so an opaque piece behind glass is seen once, bent. Fix round 2: glass behind glass is drawn per pixel, all but the nearest glass on each pixel (by the places of the nearest, `createGlassIds`), unbent, before the front pass's second copy, so every glass piece behind glass is seen through it, bent by the nearest, and nothing changes at once as the view or a piece moves; the board seen through two glass pieces is bent by the nearer only. Frost blurs by 16 taps over a disc, each from a mipmap level as coarse as the taps lie apart.)
- **Where (every tier, fix round 2):** glass is drawn in the front pass, over the DOM between the canvases (header, player bars, move number, coordinates), as see-through pieces are at Low; its output is valid premultiplied colour. The outline stays in the front pass at 1.2.
- **Shadows:** under glass the dithered see-through shadow and the contact shade are `GLASS_SHADOW` × today's, untinted. Low keeps today's.
- **Readable colour:** glass's environment reflection is scaled by `GLASS_REFLECTION` so that the nearest glass flat keeps its colour and the top-view parity holds.
- **Budgets** (the spike's, RTX 3090, all pieces glass): GPU per frame today 0.62-0.94 ms, fake 1.16-1.31, screen 1.10-1.49; software 1095 / 1395 / 1340 ms. New programs: Medium +4, High +5 (planned; measured after fix round 3, GLASS on the position, 1280×800, a fresh page: Low 26, Medium 47, High 57), compiled by `precompile()`. High's copy: 4 B/px, +1/3 with mips (1280×800 at DSF 1 about 3.0 MB, 4.0 with mips; 1920×1080 at DSF 2 about 26.5 MB, 35); nothing without glass shown.

- [ ] **Step 1: Write the failing tests** in `board-3d-glass.spec.js` (`useWebGLArgs(test)`, 180 s, skip without WebGL; full quality, the tier pinned per test; `GLASS` = a saved copy of classic with `player1flat`, `player2flat`, `player1special`, `player2special` at alpha `80`, as the spike's S1):
  - "glass draws by tier": GLASS on the spike's 6×6 position (NOTES.md "Position"): at low `stats().glass` `{ mode: "today", copyBytes: 0 }` and `calls + frontCalls` equal the parent commit's (recorded into the test); at medium `mode` "fake" and `calls + frontCalls` = low's + `glass.meshes` (far faces per glass mesh); at high `mode` "screen", low's + 2 × `glass.meshes` + 1 (far faces and patch per glass mesh, the copy hook), `copyBytes` 4 × the drawing buffer's pixels (× 4/3 once a slot has frost 0.5), and 0 after switching to classic.
  - "from straight above, glass is the 2D board's colour at every tier": Task 5's parity test (Bubbletron, d3) at low, medium and high, the 3D side against the composite.
  - "a see-through border shows the fill at every tier": Task 3's border test at medium and high.
  - "glass surfaces look the same at every tier": the saved classic with `board1` `#90a4ae80`: the a6 centre from straight above at low, medium and high within 1 level.
  - "frost blurs what is behind at High, and only whitens at Medium and Low": a saved aer with `player1flat` at alpha `4d` on c3, seen at `[0, 0.65]` so a square edge lies behind it: the `sd` of the patch over the edge, frost 1 against frost 0: at high lower by ≥ 2 levels; at medium and low within 1 level; the mean at frost 1 lighter than at 0 by ≥ 3 levels at every tier.
  - "the nearest glass flat keeps its colour": GLASS, the spike's position at `[0, 0.65]`, 1280×800, medium and high: over the top of the flat on d1 (half 0.2) the mean is nearer, in linear light, to `player1flat` laid over its square than to white, and fewer than 20% of its pixels are above 245 in every channel.
  - "shadows under glass are lighter, not tinted": classic and GLASS, a lone capstone on c3, medium: how much its shadow (0.3 beyond it, away from the key lamp) darkens the square is 0.6 ± 0.1 of the opaque capstone's, and its channel ratios equal the square's within 2 levels; at low, as today's see-through shadow.
  - "glass lies over the interface at every tier" (fix round 2): GLASS, the front canvas (`getImageData`) at a glass flat's centre: 0 < alpha < 255 at every tier; at an opaque piece's centre (classic) > 0 at every tier.
  - "the outline is the same round glass": GLASS at medium, after `1. a1`: `stats().outlines` equals classic's, and the outline's pixels round a1 differ from the square behind by ≥ 6 levels, as the outline tests read them.
  - "faded and mini glass pieces": GLASS, `[Size "5"]` with an 8-stack, medium: `stats().faded` > 0 and the faded pieces lie in the front canvas (alpha > 0 there); `board3DBuried` "mini": the mini pieces count in `stats().glass.meshes`.
  - "a part turned to glass mid-move keeps the move and compiles nothing": medium, a saved custom copy of classic, `setTimeScale(0.25)`, an arcing move by `game/INSERT_PLY`; make `player1flat` see-through (`ui/SET_THEME` with the colour at alpha `80`) while `moving > 0`: the move ends with `snapshot().pieces` equal to a run without the change; `programs` unchanged.
  - "a restored context keeps glass": high, GLASS with frost 0.5; lose and restore the context: `mode` "screen", `copyBytes` as before, the d3 patch within 1 level of before.
  - `board-3d.spec.js`: the see-through tests that read today's drawing ("a see-through piece shows the board through its fill", the near pre-pass, inner sides and see-through shadow tests) pin `low` before they look. `board-3d-materials.spec.js`: "frost whitens today's glass" and the `looks` alpha assertions of "a see-through colour is glass whatever the material" and "a see-through border shows the fill and takes its material" pin `low`.
- [ ] **Step 2: Run.** GPU: `e2e/board-3d-glass.spec.js`. Expected: FAIL (every tier draws today's).
- [ ] **Step 3: Implement** from the spike, without its URL options, bench, transmission path or debug branches. Every `.replace` of a three.js chunk throws if the chunk is missing.
- [ ] **Step 4: Settle `GLASS_REFLECTION`.** With `?tune3d`'s `glassReflection` slider on the spike's position and GLASS, take the largest value at which "the nearest glass flat keeps its colour" and the parity test pass on the GPU; write it into `TUNING_DEFAULTS` and `GLASS_REFLECTION` with a comment saying how it was found. If none passes, report the measurements instead of loosening the tests.
- [ ] **Step 5: Verify.** GPU and SW: `e2e/board-3d-glass.spec.js e2e/board-3d.spec.js e2e/board-3d-materials.spec.js e2e/board-3d-quality.spec.js e2e/board-3d-play.spec.js e2e/board-3d-vertical.spec.js e2e/scene-tuning.spec.js`. Expected: all pass.
- [ ] **Step 6: Look and time.** Sheets at 2× DSF like the spike's (`sheet-frost0.png`, `closeups-S1.png`, `flight-S1.png` in `.superpowers/shots/glass/`): GLASS, Bubbletron and the spike's S3 at each tier, frost 0 and 0.6; a piece arcing over the header and a board turn (Slow motion), in the vertical layout too; ignis's glass board. Judge against the spike's: Medium reads as glass; High's frost blurs; the nearest flat's colour reads; the DOM over glass, where it happens. Time entering 3D at each tier with GLASS (to `ready`) and a 5-ply sequence's median and p75 interval on the GPU and with 4× CPU throttling; report beside the spike's.
- [ ] **Step 7: Commit.** Prettier; `git add` every file in the list by name; commit "Draw glass pieces as glass at Medium and High quality".

---

### Task 10: The materials editor in Settings

**Files:**

- Create: `src/components/settings/MaterialEditor.vue`, `src/components/settings/SettingMaterials.vue`, `src/dialogs/MaterialsConfig.vue`, `src/utils/themeNames.js`, `tests/e2e/materials-editor.spec.js`
- Modify: `src/router/routes.js` (`materials`, path `/materials`), `src/settings/registry.js` (rows), `src/components/settings/SettingRow.vue` (registers `SettingMaterials`), `src/dialogs/ThemeConfig.vue` (uses `themeNames.js`; no other change), `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md`
- Test: also `tests/e2e/settings-backup.spec.js`

**Interfaces:**

- Consumes: Task 2's `setSlot`, `setSync`, `copyPlayer`, `slotSource`, `resolveMaterials`, `slotLook`, `slotColors`, `slotAlpha`, `slotColorChanges`, `hasMaterials`, `normalizeMaterialSet`, `emptyMaterialSet`; `qualityTier` (Task 8).
- Produces:

```js
// src/utils/themeNames.js — plain; ThemeConfig's rules, moved
export const themeID = (name) // kebabCase
export function isValidThemeName(name) // 1..MAX_THEME_NAME_LENGTH characters
// A name the theme may be saved under: its own id when it is saved or custom,
// else an id no theme in `themes` has
export function isUniqueThemeName(name, theme, themes, isSaved)
// `themes` with `theme` (isBuiltIn removed, id from its name) first, any theme
// with that id dropped
export function withSavedTheme(themes, theme) // → new array

// MaterialEditor.vue — edits one MaterialSet and asks for colour writes; never
// touches the store
props: { value: Object /* MaterialSet */, colors: Object /* the theme's colours */,
  checker: Boolean, dark: Boolean, lowQuality: Boolean }
emits: input(MaterialSet)        // a new set on every material change
       colors({ key: hex })      // colour writes (slotColorChanges)

// registry, after board3DFadeBuriedOpacity and before board3DStacking
ui("board3DMaterials", { label: "Materials", control: "component",
  component: "SettingMaterials", category: "board", section: "scene3d",
  keywords: ["texture", "wood", "stone", "metal", "glass", "frost", "sheen", "clearcoat"],
  sync: "always" })
ui("board3DMaterialsOverTheme", { label: "Use My Materials Over the Theme's",
  dependsOn: "ui:board3DMaterials", category: "board", section: "scene3d",
  sync: "always" })   // both removed from UNLISTED
```

The editor, decided:

- **Slot picker:** a dropdown of every slot, grouped: Everything; Pieces (or Player 1 and Player 2 when not in sync): Flats, Flat Edges, Flat Borders, Capstones, Capstone Borders; Board: Board, Light Squares, Dark Squares, Rings, Unplayed Pieces; Frame. No table. Each option's caption is its `slotSource`: "Own material", "Uses Flats", "Uses Everything", "Default", or for Rings "Uses each square's".
- **Players:** a toggle row "Same Materials for Both Players" (`setSync`); while off, "Copy Player 1 to Player 2" and "Copy Player 2 to Player 1" (`copyPlayer`), each with a `<hint>`.
- **Texture:** None, Stone, Wood, Brushed Metal, Glass for every slot but Rings (no Glass). It reads Glass exactly when `slotAlpha(colors, slot, …) < 1`. Choosing Glass emits `colors(slotColorChanges(colors, slot, opts, "glass"))` and leaves the set as it is; choosing any other texture emits `colors(slotColorChanges(…, 1))` when the slot was glass, and `input` with the texture set (making the slot its own). Everything's Glass writes the six piece colours only (hint "Glass on Everything is for the pieces; give the board and frame Glass on their own"). Where the slot's colour is shared (Capstones and Flat Edges: Player N Special; Flat Borders and Capstone Borders: Player N Border; Board and Light/Dark Squares), a caption names the other slots its Glass and Opacity also change.
- **Fields:** setting rows (`SettingRow` through `configScope` with local entries `material:texture`, `material:pattern`, …) for the chosen slot's resolved material. Under Glass: Opacity (slider 0.05-0.95 step 0.05, the colour's alpha: each change emits `colors(slotColorChanges(…, value))`) and Frost (0-1 step 0.05, in the material), nothing else. Under the other textures: Pattern, Uniqueness, Roughness, Metalness, Sheen, Clearcoat, Bump (0-1 step 0.05). Pattern, Uniqueness and Bump are disabled under None (hint "Needs a texture"); Sheen and Clearcoat when `lowQuality` (hint "Not drawn at Low quality"); Frost on a border slot (hint "A border takes the frost of the piece under it").
- **Adding and removing an override:** editing a material field of a slot that isn't its own makes it its own (`setSlot` with the resolved material and the change). An own slot shows "Use ⟨source⟩", the source being `slotSource(setSlot(set, slot, player, null), slot, player)` ("Use Flats", "Use Everything", "Use Default"), which clears it. Choosing Brushed Metal for a slot whose metalness and roughness are its defaults sets metalness 1 and roughness 0.35.
- **MaterialsConfig dialog:** a `small-dialog` like `ThemeConfig` (the same hold-to-see-through header button), `MaterialEditor` bound to `ui.board3DMaterials`, `colors` and `checker` the current theme's, `lowQuality` when `qualityTier` is "low". Each `input` dispatches `ui/SET_UI ["board3DMaterials", set]`, throttled to 50 ms: the board behind is the live preview. Each `colors` is applied to the dialog's working copy of the theme (`computeFrom(theme, key, false, true)`, as Manual Mode) and previewed (`ui/SET_THEME`). On a **custom** theme the copy is saved into `ui.themes` at once (`withSavedTheme`), as the materials are. On a **built-in** theme, as the theme editor does: the change stays a preview; a bar shows a Name field (`isValidThemeName`, `isUniqueThemeName`) and Save, which saves a custom theme (`withSavedTheme`, then `themeID` selected); closing the dialog without saving puts the built-in's colours back (`@before-hide`, `ui/SET_THEME` with the saved theme). A Reset button sets `emptyMaterialSet()` after a confirm (colours untouched).
- **SettingMaterials row:** "Edit Materials" (opens `/materials`) and "Copy the Theme's Materials" (enabled when the current theme `hasMaterials`; sets `board3DMaterials` to a normalised copy). Under it the switch row. A caption says "The theme's materials are shown" while the theme's set is the effective one, and "Materials show in the 3D view" outside 3D.
- **Docs:** `usage.md` "3D Settings", appended after Piece Borders' line and before Stacking's: "**Materials** opens the materials editor (see Materials)" and "**Use My Materials Over the Theme's** shows your materials even with a theme that has its own". A new "### Materials" after "3D Settings": the slots and how they inherit, the textures and their numbers, glass (a part is glass when its theme colour is see-through; Glass and Opacity change the theme's colour, so 2D shows it too; on a built-in theme you save the change as a theme of your own; Frost; how glass pieces look at each Quality), copying between players and from the theme.

i18n, alphabetical in place: top level "Copy Player 1 to Player 2", "Copy Player 2 to Player 1", "Copy the Theme's Materials", "Edit Materials", "Materials", "Same Materials for Both Players", "Use My Materials Over the Theme's"; a new category `materials`: `board`, `board1` ("Light Squares"), `board2` ("Dark Squares"), `cap` ("Capstones"), `capBorder` ("Capstone Borders"), `default` ("Default"), `everything` ("Everything"), `fields` { `bump`, `clearcoat`, `frost`, `metalness`, `opacity`, `pattern`, `roughness`, `sheen`, `texture`, `uniqueness` }, `flat` ("Flats"), `flatBorder` ("Flat Borders"), `flatEdge` ("Flat Edges"), `frame`, `own` ("Own material"), `panel` ("Unplayed Pieces"), `player` ("Player {n}"), `rings`, `shared` ("Also changes {slots}"), `squares` ("Uses each square's"), `textures` { `glass`: "Glass", `metal`: "Brushed Metal", `none`: "None", `stone`: "Stone", `wood`: "Wood" }, `use` ("Use {name}"), `uses` ("Uses {name}"); `hint`: `borderFrost`, `builtInColors` ("Glass changes this built-in theme's colours: save them as a theme of your own to keep them"), `glassEverything`, `materialNeedsTexture`, `materialsFromTheme`, `materialsIn3D`, `notAtLowQuality`.

- [ ] **Step 1: Write the failing tests** in `materials-editor.spec.js` (no WebGL except the last; each test that saves a theme removes it after and selects classic again):
  - "editing an inherited slot makes it its own": open `/materials`, choose Flats, set Texture to Wood: `board3DMaterials.players[1].flat` is the piece defaults but texture "wood", `all` null; Flats' caption "Own material"; Flat Edges' "Uses Flats".
  - "Use … clears an override": then "Use Default": `players[1].flat` null.
  - "Everything reaches what has no material of its own": Everything → Stone: the `ui/materials` getter's `board1`, `frame`, `pieces[2].cap` textures are "stone"; Flats (own wood) stays wood.
  - "Glass writes the theme colour, both ways": a saved custom copy of classic: Flats → Glass: the stored theme's `player1flat` and `player2flat` end in `80` and the Texture reads Glass; the rows are Texture, Opacity, Frost; Opacity to 0.3: both end in `4d`; Wood: both 6-digit opaque, `players[1].flat.texture` "wood", and the Pattern … Bump rows are back.
  - "Glass on a built-in theme makes a theme of your own only on Save": classic (built-in), Flats → Glass: `state.ui.theme.colors.player1flat` ends in `80`, `state.ui.themes` unchanged, Save disabled; type Name "Glassy": Save enabled; Save → `state.ui.themes[0].id` "glassy", `themeID` "glassy", its `player1flat` ends in `80`. Again on classic without saving, close the dialog: `state.ui.theme.colors.player1flat` is classic's and `themes` unchanged.
  - "the theme editor's see-through colour makes the part Glass": a saved custom copy of classic with `player1flat` given alpha `80` through the theme editor (Manual Mode): `/materials`, Flats' Texture reads Glass and Opacity 0.5 (2 digits).
  - "a shared colour is named": Capstones → Glass: the caption names Flat Edges, and Flat Edges' Texture reads Glass.
  - "Glass is offered for the board and frame, not rings": Board, Light Squares, Unplayed Pieces and Frame list Glass; Rings does not; no Table option exists. Board → Glass on a saved checkered (aer) copy: `board1` and `board2` end in `80`.
  - "a border's glass takes its piece's frost": Flat Borders → Glass: Frost disabled with its hint.
  - "the players can share, copy, or differ": "Same Materials for Both Players" off: player 2's slots deep-equal player 1's; player 2's Flats metal; "Copy Player 2 to Player 1": player 1's Flats metal.
  - "a field that needs a texture is off without one": under None, Pattern, Uniqueness and Bump disabled; under Wood enabled; at Low quality Sheen and Clearcoat disabled.
  - "Brushed Metal suggests metal": a default slot → Brushed Metal: metalness 1, roughness 0.35; with roughness 0.7 set first: stays 0.7.
  - "Copy the Theme's Materials": disabled with classic; with a saved theme carrying `materials.all.texture "wood"`: enabled, and pressing it makes `board3DMaterials.all.texture` "wood".
  - "the switch chooses whose materials show": that theme, global `all` metal: getter `board1.texture` "wood"; switch on: "metal".
  - "the 3D section shows the rows": Settings → Board → 3D lists Materials, Use My Materials Over the Theme's, Stacking, Quality, in that order after the existing rows.
  - `settings-backup.spec.js`, "a backup carries 3D preferences, not the device's view": also carries `ui:board3DMaterials` and `ui:board3DMaterialsOverTheme`.
  - "editing draws the board live" (WebGL; skip without): in 3D with `/materials` open, Everything's metalness to 1: `stats().frames` grows, `shadowFrames` and `programs` don't.
- [ ] **Step 2: Run.** SW: `e2e/materials-editor.spec.js e2e/settings-backup.spec.js`. Expected: FAIL (no route, no rows).
- [ ] **Step 3: Implement**, with the docs and strings.
- [ ] **Step 4: Verify.** SW: `e2e/materials-editor.spec.js e2e/settings.spec.js e2e/settings-backup.spec.js e2e/settings-mobile-back.spec.js e2e/theme-import.spec.js e2e/ui-wording.spec.js`; GPU: `e2e/materials-editor.spec.js -g "live"`. Expected: all pass.
- [ ] **Step 5: Look.** Screenshots at 1280×800 and 390×844: Settings › Board › 3D; the Materials dialog with Flats chosen, with Glass chosen (and its shared-colour caption on Capstones), with sync off showing the copy buttons, with Rings chosen, and the built-in Name bar; the dialog held see-through over a wood board and over a glass one. Judge: the slot list reads on a phone, captions fit, and it is clear which slots have their own material and that Glass changes the theme.
- [ ] **Step 6: Commit.** Prettier; `git add` every file in the list by name; commit "Edit the 3D materials in Settings, for everything or part by part".

---

### Task 11: A theme's own materials

**Files:**

- Modify: `src/dialogs/ThemeConfig.vue`, `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md` ("Themes")
- Test: `tests/e2e/theme-import.spec.js`, `tests/e2e/materials-editor.spec.js`

**Interfaces:**

- Consumes: `MaterialEditor` (Task 10: props `{ value, colors, checker, dark, lowQuality }`, emits `input`, `colors`), `emptyMaterialSet`, `hasMaterials`, `normalizeMaterialSet` (Task 2), `parseImportedTheme`'s normalising (Task 2).
- Produces: in `ThemeConfig`, an expansion item "3D Materials" (group "theme", icon as the 3D section's) holding `MaterialEditor` bound to `theme.materials` (an `emptyMaterialSet()` until the first edit), `colors` and `checker` the edited theme's; its `colors` event goes through the editor's own colour path with Manual Mode's recompute (`computeFrom(theme, key, false, true)`), then `preview()`, like a colour picker; and two buttons: "Use My Materials" (sets `theme.materials` to a normalised copy of `ui.board3DMaterials`) and "Remove Materials" (deletes `theme.materials`; disabled without them). Every change calls `preview()`. `importTheme` normalises `materials` as `parseImportedTheme` does. Save, Share and Reset carry the whole theme unchanged. New strings, top level: "3D Materials", "Remove Materials", "Use My Materials". `usage.md` "Themes": a custom theme can carry 3D materials, shared in its code; "Use My Materials Over the Theme's" decides which show; glass is the theme's colours either way.

Which set shows decides textures, numbers and frost; the theme's colours alone decide glass and opacity, whichever set shows.

- [ ] **Step 1: Write the failing tests.**
  - `theme-import.spec.js`, "a theme's materials go out in its code and come back": a saved theme with `materials.players[1].flat` `{ texture: "wood", frost: 0.6 }` (normalised); `themeForExport` of it has the same `materials`; `IMPORT_THEME` of that JSON gives a theme whose `materials` deep-equal the original's.
  - `theme-import.spec.js`, "importing a theme repairs its materials": `IMPORT_THEME` with `materials: { all: { texture: "plastic", roughness: 3, opacity: 0.2 }, table: {}, extra: 1 }` → `all` the piece defaults but roughness 1, no `opacity`, no `table` or `extra`; with `materials: 7` → no `materials`.
  - `materials-editor.spec.js`, "a theme saved with materials keeps them": `/theme`, rename to "Woody", open 3D Materials, Everything → Wood, Save: `state.ui.themes[0].materials.all.texture` "wood"; the getter shows wood.
  - "Glass in the theme editor changes the edited theme's colour": `/theme` on a custom copy of classic, 3D Materials, Flats → Glass: the editor's `theme.colors.player1flat` ends in `80` and the store's preview shows it; Cancel restores the saved colour; Save keeps it.
  - "Use My Materials and Remove Materials": with global flats metal, "Use My Materials" makes the edited theme's `materials` deep-equal the global set; "Remove Materials" deletes it; Cancel restores the theme as saved.
- [ ] **Step 2: Run.** SW: `e2e/theme-import.spec.js e2e/materials-editor.spec.js`. Expected: the editor tests FAIL; the import tests may pass already from Task 2: note which.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Verify.** SW: `e2e/theme-import.spec.js e2e/materials-editor.spec.js e2e/ui-wording.spec.js e2e/embed-api-theme.spec.js` (the last needs :8081; if it is down, say so and run its theme-parsing tests only). Expected: all pass.
- [ ] **Step 5: Look.** The theme editor with 3D Materials open at 390×844 and 1280×800, held see-through over a 3D board in that theme. Judge: the editor fits the dialog's 320 px; it is clear these are the theme's materials, not the global ones.
- [ ] **Step 6: Commit.** Prettier; `git add` the five files by name; commit "Save 3D materials with a theme, and copy them to or from mine".

---

### After the last task

- [ ] Full suite on the GPU: `WEBGL_ARGS="--use-angle=gl" npx playwright test -c playwright.worktree.config.js --trace off`; then SW: `e2e/board-3d*.spec.js e2e/scene-*.spec.js e2e/materials-*.spec.js e2e/piece-sounds.spec.js`. Known failures not ours: `playtak-resync`, `playtak-undo`; specs that need :8081 (`playtak-smash`, `embed-api-theme`) when Craig's server is down; board-3d-play's order-dependent "a change of more than one ply lets the pieces pass each other".
- [ ] Report the Listen step's verdicts on "none" and "glass", and Task 8's and 9's timings.

## Proposed changelog wording (for Craig to approve; implementers write none)

The 3D board is not released yet (`changelog/unreleased/board-views.json`), so its new abilities are lines added to that file and its own lamp fixes need none. The piece sounds are unreleased too (`changelog/unreleased/piece-sounds.json`), so the softer default clack is a change to that entry. The wording change is released app-wide and gets its own file.

`changelog/unreleased/board-views.json`, added lines (`bump` stays `minor`):

- added: "Give the 3D board a material: stone, wood or brushed metal in your theme's colours, with how strong the pattern is, how much each piece differs, roughness, metalness, sheen, clearcoat and bump."
- added: "Glass in 3D: any piece, the board or the frame whose theme colour is see-through is drawn as glass, with frost. Choosing Glass makes the colour see-through, and its opacity is the colour's."
- added: "Set one material for everything, then give flats, capstones, their edges and borders, light or dark squares, rings, the unplayed pieces or the frame their own. Keep both players alike, or copy one to the other."
- added: "Save materials with a custom theme and share them in its code; choose whether a theme's materials or your own are shown."
- added: "In 3D, pieces sound like their material, and glass with a brighter clack."
- added: "Stacking setting: 3D pieces can sit a little askew on each other, as if placed by hand."
- added: "Quality setting for the 3D view: Auto, Low, Medium or High. Glass refracts and frosts at High. Each device keeps its own."

`changelog/unreleased/piece-sounds.json`, changed line: "Pieces land with a softer, muffled clack, like stone on a tablecloth."

`changelog/unreleased/piece-wording.json` (`bump` `patch`):

- changed: "The app now says piece where it said stone: Player 1 Flat, Piece Border Width, Disable Piece Cycling."

## Planner's calls

Marked **[confirmed]**, **[overruled]**, **[new]** or **[changed]** where Craig has ruled or this revision decided.

- **A material is whole, not per field:** a slot's own material replaces everything it inherits.
- **Inheritance:** flat edges and flat borders take the flats', capstone borders the capstones', light and dark squares and the unplayed pieces the board's, every top slot Everything's, then today's defaults; empty rings keep each square's own.
- **[changed] Walls take the flats' slots, as the scene draws them:** broad faces the Flats slot and flat colour, edges Flat Edges and the special colour, rim Flat Borders over the special fill; a wall looks, turns glass and sounds by its broad faces.
- **One material per square:** a styled board's ground and shape share their square's material; rings replace it outright.
- **Global set in `ui.board3DMaterials`, personal (`always`)**, carried by backups with the switch and Stacking.
- **A theme carries an optional `materials` field**, normalised on import; older apps keep and ignore it; image export drops it (`boardOnly`).
- **Precedence is whole-set:** the theme's materials show when it has any, unless "Use My Materials Over the Theme's" is on.
- **Editor in both places, one component;** overrides made by editing an inherited slot and removed with "Use ⟨source⟩"; sync off copies player 1's slots to player 2; Brushed Metal suggests metalness 1 and roughness 0.35.
- **Uniqueness moves the pattern only, never the tone;** pattern amplitude capped by headroom.
- **[new] Glass is the colour's opacity** (Craig, 2026-11-19, in the controller's reading, to be confirmed): a part is glass exactly when its colour is see-through; Glass and Opacity write the colour; any other texture, None included, makes it opaque; None is unset as far as glass goes. The material keeps only Frost for glass.
- **[new] Colour writes follow the theme editor:** saved at once into a custom theme (the dialog is live, as the materials are); on a built-in theme a preview, saved only as a new custom theme under a name of its own, and put back on closing.
- **[new] Everything's Glass is for the pieces;** the board and frame are made glass by their own slots, since `secondary` is also the 2D header's colour and a glass board changes the 2D board.
- **[new] Shared colours share glass:** Capstones and Flat Edges (Player N Special), Flat Borders and Capstone Borders (Player N Border), Board and its squares; the editor says so.
- **[new] A see-through border takes its fill's material** (and its frost), laid over it; an opaque border has its own.
- **[new] Glass for the board, panel and frame** is drawn at every tier as the scene draws them today (the colour over what lies under it) with glass's roughness and frost: nothing but what lies directly under them would show through. Rings are never glass. **The table has no material:** it keeps the frame's colour, roughness 0.9, its fade and no texture.
- **[confirmed] Glass by tier for pieces:** Low today's drawing (plus `lowFrost`), Medium fake, High screen; no three.js transmission.
- **Glass's fields are Opacity (the colour) and Frost:** roughness from Frost (0.06 + 0.45 × frost); no pattern, uniqueness or bump.
- **Two-toned glass:** each surface of a piece is glass or opaque on its own; faded buried pieces stay today's faded pieces at every tier; mini pieces are glass like any piece.
- **Glass sound = stone with pitch 1.3, tilt +3 dB/oct, length 1.15, contact 0.7; "none" = stone with pitch 0.95, tilt −3, length 0.55, contact 2.2, level −4 dB.** By ear to be confirmed (Task 7 Step 6).
- **[changed] "None" in every view** (Craig, 2026-11-19): 2D and 2.5D draw no materials, so every piece there sounds "none", see-through ones included. **Superseded 2026-12-06 (Craig: "Whatever sounds are used in 3d mode should be used for that theme in 2d mode too."): 2D and 2.5D sound what 3D would for the theme (Task 52).**
- **The sound tests record today's values first** (`BEFORE`).
- **Shader:** one piece material per player and kind as today; three slots per material in `uMatA`/`uMatB`; `aSquare` per board instance, `aPiece` per piece; so draw calls don't change and materials never compile. Sheen and clearcoat are three's own layers, compiled per tier.
- **[new] Pieces keep the board's turns in their yaw** (`turnYaw`), so object-space patterns don't jump at a turn's end.
- **Tiers:** Low 1×, 2 octaves, 512 maps, no sheen or clearcoat, today's glass; Medium 1.5×, 3, 1024, layers, fake glass; High 2×, 4, 2048, layers, screen glass. **[new] Softness is scaled with the map size**, so it looks the same at every tier. Auto as before (trial, refused tiers, remembered tier); **[changed] its thresholds stay provisional**: the shadow flicker is fixed and no device numbers are coming.
- **[new] The fill lamps' maps freeze, not switch off,** in the developer's "Fill shadows while moving" switch: a `castShadow` change recompiles every lit program. While frozen, a moving piece's fill shadows stay where the move began; it is a measuring switch only.
- **[changed] Quality is never in a backup** (Craig, 2026-11-19), nor Auto's remembered tier.
- **[new] Tests pin the tier** through `__sceneTest.quality`, which also keeps Auto off.
- **The lamp lift is cured by soft lamps**, every lit material included (counts, labels, highlights, the table).
- **Fill lamps' near planes** clear the key lamp's ceiling over the hole, at the turn's raise too.
- **Stacking:** at most 0.03 squares off and 4° turned, played pieces only, seeded by the piece's id; a piece reaches at most 0.2969 from its square's centre along each axis, leaving 0.40 to its neighbour. **[changed]** Stacks are found by square, not position; clearances need no widening (the still boxes already come from the jittered placements). A 3D setting, not part of a material.
- **The see-through parity test** compares the 3D side with the composite on both renderers, and the 2D pixel only on the GPU.

## Open questions for the user

- **Glass is the colour's opacity (to confirm):** the rule in "Glass, decided" and the calls above, as the controller read your answer. In particular: (a) Everything's Glass makes only the pieces see-through; (b) Capstones and Flat Edges share one colour, so they turn glass together (likewise the two border slots); (c) built-in themes whose surface colours are see-through now draw those parts as glass, glossy at every tier: aer's and aether's unplayed-pieces panel, backlit's frame, ignis's board and panel, retro's board. Is that what you want, or should surfaces turn glass only when chosen?
- **The DOM over glass at Medium and High** (header, coordinates over a glass piece that overlaps them): the plan keeps glass on the back layer, under the interface. The controller recommends accepting it: the alternative, drawing pieces that reach the interface as Low does, needs a per-frame overlap test and makes a piece change look as it crosses the header.
- **The glass and "none" sounds' numbers**, by ear (Task 7 Step 6).
