# 3D Materials Implementation Plan (plan 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything in the 3D scene (pieces, squares, rings, reserve panel, frame, table) is made of a material: the theme colour of its part, a texture (none, stone, wood, brushed metal, and for pieces glass) and a few numbers (pattern, uniqueness, roughness, metalness, sheen, clearcoat, bump; glass has opacity and frost). Materials are set once for everything and overridden per part, globally and per theme. A see-through theme colour is glass; there is never see-through stone, wood or metal. Pieces sound like their material, pieces can sit a little askew on their stacks, the scene has quality tiers that also choose how glass is drawn, the lamps no longer brighten dark tops in the middle of the board, and the app says "piece" where it said "stone".

**Architecture:** A material set is plain data (`src/utils/materials.js`): slots that inherit (slot → parent slot → "all" → defaults), resolved to one complete material per part, which with the part's theme colour decides whether the part is glass and how opaque it is (`slotLook`). The store holds the global set in `ui.board3DMaterials`; a theme may carry its own in `theme.materials`; a switch decides which shows. The scene's existing `MeshPhysicalMaterial` + `onBeforeCompile` piece and surface materials gain a texture chunk driven by uniforms (`uMatA`/`uMatB` arrays, three entries: face/edge/border for a piece, light/dark/rings for the board), so changing a material never compiles; the per-piece seed rides in a new instanced attribute. Programs depend on the quality tier only: Low draws glass as today's see-through pieces, Medium as the glass spike's "fake" glass, High as its "screen" glass (fake plus one copy of the frame, for refraction and real frost); all are compiled ahead, behind the spinner.

**Tech Stack:** as plan 3a/3b: Vue 2.6, Quasar 1, Vuex 3, webpack 4, three.js 0.187.0 in the lazy `src/scene3d/` chunk, Playwright for every test.

**Spec:** `docs/superpowers/specs/2026-11-12-photoreal-3d-board-design.md`, section 5 (Themes and textures), section 7 (Sound, "The sound follows the texture"), section 8 (Quality), step 4 of "Order of work". Read with `/home/gruppler/Projects/PTN-Ninja/.superpowers/sdd/2026-11-12-3d-play/drift-notes.md` (binding), `progress.md` (rulings, parked items) and, for Task 9, the glass spike: `/home/gruppler/Projects/PTN-Ninja/.superpowers/shots/glass/NOTES.md` and its code at commit `712d470b` (branch `prototype/3d-glass`: `git show 712d470b:src/scene3d/materials.js`, `…:src/scene3d/scene.js`).

### Changes since first draft (2026-11-18)

- **Glass** is a texture, for piece slots only. An unset slot on a see-through colour is glass at the colour's alpha; a slot set to Glass has its own Opacity (and Frost); a slot set to any other texture, None included, is opaque. New fields `opacity`, `frost`; `slotLook`; `auto` on resolved materials (Task 2, Task 3).
- **Glass by tier** (new Task 9): Low as today, Medium "fake", High "screen"; no three.js transmission. Glass moves to the main pass behind a depth-only stand-in at Medium and High, so the DOM header and coordinates draw over glass pieces there (a known change).
- **Quality** (Task 8): tiers carry the glass mode; Auto judges moving frames by whether they keep pace with the display (the old "median under 12 ms" could never happen at 60 Hz); its thresholds are provisional until Craig's device numbers come in, read from a new readout in `?tune3d`; shadows are redrawn in every moving frame (no governor), so Low's smaller shadow maps are the mitigation, and dropping the fill lamps' shadows while pieces move is a switch to measure, not a decision.
- **Sound** (Task 7): untextured = "none" in 3D is decided; 2D/2.5D stay stone (open question); a proposed glass sound; the golden-value tests the old plan regenerated no longer exist on dev, so the task records today's values itself; hotkey stack moves and called-back pieces sound their material too.
- **Settings travel with a backup:** Materials, the switch and Stacking are personal (`always`); Quality is the device's (`board3D`); Auto's remembered tier is never exported (`never`).
- **Built on what changed:** the vertical layout, Turntable as default, arcs, slides and the clearance solver, finish-then-animate, the last-move outline (untouched by this plan), played pieces not pickable, the 60 s keep-alive and spinner, `?tune3d`'s slow motion, the capstones' fixed defines (today's baseline is the branch head), the key lamp's raised shadow ceiling during turns, the usage docs' "3D Settings" list.
- **The see-through parity test** compares the 3D side with the theme composite on both renderers, and the 2D pixel only on the GPU (Task 5).
- Tasks 9 and 10 of the first draft are now 10 and 11.

### Where Craig's requirements supersede the spec

| Spec says                                                         | Now                                                                                                                                                                                                     |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Textures are 3D settings, not part of a theme; theme format fixed | Global materials, plus an optional `materials` field a theme may carry; a switch picks which shows                                                                                                      |
| A material has colours the pattern blends between                 | No colour of its own: the theme colour of its slot, modulated by the texture                                                                                                                            |
| Light rig and lighting controls in Settings                       | None for users; the hidden `?tune3d` panel stays the only lighting control                                                                                                                              |
| Untextured pieces make the measured sound                         | In 3D, sounds follow materials and texture "none" has its own muted sound (2026-11-15: decided); 2D and 2.5D keep the measured (stone) sound for now                                                    |
| Per-player textures for pieces, board, frame and panel            | Slots: all; per player flats, flat edges, flat borders, capstones, capstone borders; board, light and dark squares, rings, panel, frame, table                                                          |
| See-through theme colours are drawn see-through                   | A see-through colour is glass (unless the slot has a texture of its own, which makes it opaque); Glass has Opacity, overriding the colour's alpha, and Frost. 3D only: 2D and 2.5D materials are tabled |
| Quality: resolution, detail, shadows                              | Also how glass is drawn: Low today's see-through, Medium fake glass, High screen-space glass                                                                                                            |

### Established before writing (and how)

- **The piece shader today** (`materials.js` at `580cb8c7`, read): `MeshPhysicalMaterial` (roughness 0.5, metalness 0, `specularIntensity` `PIECE_SPECULAR` 0.2) with `onBeforeCompile` replacing `<color_fragment>` by `RIM_FRAGMENT + STACK_FRAGMENT`; faded, near-surface, inner-side and see-through-shadow variants share its uniforms and `onBeforeCompile`. Capstones now add `RIM_CYLINDER` to three's own defines (`03e44f4b`), so they honour `specularIntensity` like flats: today's look is the branch head's, not the first draft's. Surfaces: `surfaceMaterial(color, roughness)` with `specularIntensity` 0.1; board 0.8, inset 0.8, frame 0.6, slab 0.6, panel 0.8, table 0.9 (the table has its own fade code). Each piece mesh's `instanceColor` holds the stack contact (kind/solidity, yaw, scale); the faded mesh has none; the inner mesh uses `flatSides`.
- **See-through today** (`scene.js`, `theme.js`, read): `setPieceColors(material, { color, rim, rimWidth, edge, alpha: { face, edge, rim } })` makes a material transparent when any alpha is below 1. `sceneTheme`'s `piece()` gives each player `flat`, `special`, `flatRim`, `specialRim` and their alphas; a rim is `layered(border, fill)`: a see-through border shows the fill under it, never the board. With a front canvas, see-through pieces, their near and inner meshes and the last move's outline are drawn in the front pass only (`drawFront`; render orders opaque 0, marks 0.5, contacts 0.75, see-through near 0.9, see-through colour 1, outline 1.2, faded near 1.4, faded colour 1.5, counts 2). While the board turns its square part is in the front pass too.
- **three 0.187's physical chunks** (read in `node_modules/three/src/renderers/shaders/ShaderChunk`): `lights_physical_fragment` sets `material.clearcoat = clearcoat`, `material.clearcoatRoughness`, `material.sheenColor = sheenColor`, `material.sheenRoughness` under `USE_CLEARCOAT`/`USE_SHEEN`; `RE_Direct_Physical` calls `BRDF_GGX( directLight.direction, geometryViewDir, geometryNormal, material )` and `BRDF_GGX_Clearcoat(…, material)`; the final mix is `outgoingLight * sheenEnergyComp + sheen…` and `outgoingLight * (1 − clearcoat·Fcc) + clearcoat·(…)`. With sheen colour 0 and clearcoat 0 both are exactly today's output, so the layers can be compiled in and driven per fragment with no visible change at their defaults.
- **The lamp lift** (parked): the key lamp hangs over the board's middle; from straight above its GGX highlight on a piece top at roughness 0.5 (α 0.25), F0 0.008, gives ≈0.02 linear, the measured 0.008-0.025 band (`LAMP_LIFT` in `board-3d.spec.js`). Widening the lamps' α by 0.25 at the middle (α' = 0.5) cuts the peak by (α/α')² = 0.25, to ≈0.005 linear: ≈2.5 levels on classic's black flat (#546e7a), inside `colorMatches`.
- **Shadows** (`lights.js`, `scene.js`, read): all lamps use `SHADOW_NEAR = 0.667 H`; tilted fill lamps' planes dip to 1.15 squares (3x3) … 3.07 (8x8) over the far corners (progress.md, PARKED). The key lamp's plane is lowered by `raise` during board turns (`keyNear`, `raiseShadows`). The shadow governor is gone (`ecf326c2`): shadow maps are redrawn in every frame anything moves, because skipped shadow frames flickered on Craig's device, which therefore draws a moving frame in more than 20 ms; moving frames cost about twice a still one.
- **Glass spike** (NOTES.md, read): fake = Fresnel edge brightening, a crisp highlight (roughness 0.06, specular 0.5), absorption by the path through the piece, far inner faces (a BackSide twin at 0.85), shadows and contact shades 0.6 × today's (untinted: the shadow maps are depth only), frost by roughness, cover and whitening; screen = fake + one `copyFramebufferToTexture` per frame (hook mesh at 0.92), refraction, frost by the copy's mip levels. Both draw glass in the main pass with a depth-only stand-in (renderOrder −1) in the front pass, so the DOM between the canvases draws over glass pieces. Measured on an RTX 3090 (GPU timer, S1 = all pieces glass): today 0.62-0.94 ms, fake 1.16-1.31, screen 1.10-1.49; software (desk) today 1095 ms, fake 1395, screen 1340. Programs on first use: fake +4, screen +5, about 100 ms on the 3090 (136-178 ms at the phone load), +1.3-1.7 s in software. Draw calls S1: 29 → 41 (fake), 42 (screen). Copy memory: 4 B/px, +1/3 with mips. A near-white environment flare on the nearest flat (d1) hides its colour.
- **Sounds** (`clack.js`, `boot/sound.js`, `player.js` at head, read): `MATERIALS` has stone/wood/metal as `{ pitch, tilt, length, contact }`; `finish()` normalises every sound's peak to `0.8 × 10^(dB/20)`; `RECORDING` (`{ low: 8, lowHz: 300, tilt: -3 }`) and `restored()` are Craig's retune, merged from dev (`ed34d9e5`). `materialOf(state, player)` returns "stone" and has three callers: `landingOf` (pieces set down by taps, by the move hotkeys' `game/SELECT_DROP_PIECES`, and pieces called back), and the ply's `landingsOf` sounds. `player.prime(material)` and `player.ready(name, material)` exist. The golden-value tests (`EXPECTED`, `IN_MATERIAL`) were removed on dev (`c41bdf51`); the only pinned values left are "a sound is made in its material": a flat is 6774 samples in stone, 6363 in wood, 7596 in metal.
- **Themes** (`themes.js`, `ThemeConfig.vue`, store, read): `parseImportedTheme` keeps every field it doesn't know; `ThemeConfig` edits a `cloneDeep` of the whole theme and saves it whole; `themeForExport` strips only computed props and hidden colours; `boardOnly` (image export) picks named keys. So a theme with a `materials` field is kept and ignored by today's app, and by older versions.
- **Settings** (read): `SettingRow` renders `toggle | select | slider | number | theme | component`; a select of ≤3 options is a button row; `configScope` lets rows edit a component's own object; `settings.spec.js` checks every `ui` default is in `SETTINGS` or `UNLISTED` exactly once. Sync classes, which also decide backups (`src/settings/backup.js`): `always` (the person's: exported and imported), `board3D` (the device's: exported, but an import fills it in only where this device hasn't set it; Board View, Zoom, the view angles), `never` (not exported). The usage docs (`usage.md`, "Backing Up Settings", "Board Views" › "3D Settings") list both.
- **Tests** (read): `colorMatches`, `channelMatches`, `sceneQuality`, `CHEAP_SCENE`, `expectFullQuality`, `resetView3D`, `useWebGLArgs` are in `tests/e2e/scene-helpers.js`; `topView`, `rgbOf`, `toLinear`, `toLevel`, `sceneAtRest` are still local to `board-3d.spec.js`. `?tune3d` (`SceneTuning.vue`) has sliders and a "Slow motion (2x)" switch (`slowMotion.js`); Look steps use it.
- **"Stone" in the UI**: `src/i18n/en-us/index.js` ("Disable Stone Cycling", "Stone Border Width", `theme.player{1,2}{flat,special,border}`, `error["Invalid flats*"]`), `src/settings/exportScopes.js` (label), `ThemeConfig.vue` (`$t("Stone Border Width")`), `src/i18n/en-us/usage.md` ("Place a Stone", "Move Stones", help text). No test looks those labels up.

## Global Constraints

Plan 3a's Global Constraints apply unchanged (`docs/superpowers/plans/2026-11-12-3d-static-scene.md`): nothing runs for people who never open 3D; a board at rest draws nothing; no post-processing; neutral light, `NoToneMapping`; same-origin generated assets only; Vuex only, never a Game object; three.js 0.187.0, addons from `three/examples/jsm/…`; Prettier on every touched file; no installs, no servers started, no builds (the worktree's dev server is `http://localhost:8083`, never 8081); local commits on `board-views`, plain subject under 72 characters, no trailers, never push, never the `commit-and-push` skill. And:

- **Tests:** `cd /home/gruppler/Projects/PTN-Ninja/.worktrees/board-views/tests && npx playwright test -c playwright.worktree.config.js e2e/<spec> --trace off`, once with `WEBGL_ARGS="--use-angle=gl"` (GPU) and once without (software). A WebGL test skips without WebGL, polls with a 30 s timeout, never waits a fixed time, never asserts an exact pixel; a spec that makes contexts has a file-level 180 s timeout. `settings.spec.js` does not apply `WEBGL_ARGS`. No Vitest suite exists. Editing source while a run is in flight reloads the page under the tests.
- **Faithful by default:** today's look is the branch head's (`580cb8c7` or the commit Task 3 starts from). With every slot unset and default numbers, at the Medium tier, every existing colour test of an opaque theme passes unchanged, and from straight above every surface is its theme colour within `colorMatches` (6 levels; both channels under 24, 0.003 linear). A textured surface at metalness 0, sheen 0, clearcoat 0 averages to its theme colour within `colorMatches`, measured as the mean, in linear light, over patches. Glass at its colour's alpha, at every tier, is from straight above the 2D board's composite within `colorMatches`. Exempt from top-view matching: metalness, sheen, clearcoat above 0; a slot whose Opacity differs from its colour's alpha; an opaque texture on a see-through colour.
- **A material has no colour.** Colours come only from `sceneTheme`; a texture multiplies the theme colour by `1 + a·d` with `d` zero-mean, and `a` never lets a channel pass 1 or 0. Glass's frost whitens, a stated exception (Task 3, Task 9).
- **Glass, decided:** a piece slot is glass when it is set to Glass (alpha = its `opacity`), or when it is unset all the way to the defaults (`auto`) and its colour is see-through (alpha = the colour's). Any other material is opaque whatever the colour's alpha. Board, panel, frame and table are never glass. A border's alpha is laid over its fill, as today: a see-through border shows the fill, never the board.
- **No recompiles for materials:** changing any material (texture, glass included) changes uniforms, and at most switches a piece mesh between its opaque and glass variants, both compiled by `precompile()`: `stats().programs` stays. `stats().calls` stays, except that a mesh becoming glass takes the calls a see-through mesh takes at that tier (today's near and inner meshes; at Medium and High also its far-faces twin and its stand-in). Programs depend only on the quality tier.
- **Render orders** stay as drift-notes describe at Low. At Medium and High, Task 9's glass orders apply (far faces 0.85, near 0.9, the frame copy 0.92, glass 1, the stand-in −1 in the front pass); faded pieces (1.4/1.5), the outline (1.2) and counts (2) keep theirs. Textures change colour and normal, never alpha.
- **The last-move outline** (`src/scene3d/outline.js`, being reworked by another task): no task of this plan edits it or changes what it draws. Its tests pass unchanged at every tier, with opaque and glass pieces.
- **Lighting:** drift-notes freeze lighting constants and `TUNING_DEFAULTS`. This plan lifts that freeze for Task 5 (lamp softness, fill near planes) and Task 8 (shadow map size per tier) only.
- **Sound:** never edit `RECORDING` or `restored()` in `src/sound/clack.js` (Craig's retune). Stone, wood and metal keep their output exactly (Task 7 records it first and pins it).
- **Sync groups:** `board3DMaterials`, `board3DMaterialsOverTheme`, `board3DStacking`: `always`. `board3DQuality`: `board3D`. `board3DAutoQuality`: `never`.
- **2D and 2.5D are unchanged:** no materials there (tabled by Craig); they draw the theme colour's own alpha and play the stone sound.
- **Changelog:** implementers never write or edit files in `changelog/`, `src/changelog.json` or the `package.json` version. Proposed wording is at the end of this plan for Craig to approve.
- **UI rules:** i18n strings in `src/i18n/en-us/index.js` in alphabetical order within their category; selects with three or fewer options render as button rows (the registry does this); no raw `q-tooltip` (use the app's `<hint>`); theme keys and code identifiers keep "stone"/`Stone` (only user-facing text changes). A task that adds a setting adds its line to `usage.md`'s "3D Settings" list (and to "Backing Up Settings" if it is the device's).

## Review Focus

- **A see-through theme, with and without materials** (Bubbletron, a custom theme with alpha fills): unset, every see-through part is glass at its colour's alpha and from straight above matches 2D at every tier; with Wood for Everything, every piece is opaque wood (3D then differs from 2D, as decided). Task 3, test "a see-through colour is glass unless a material says otherwise"; Task 9, test "from straight above, glass is the 2D board's colour at every tier".
- **A theme from elsewhere with broken or future materials** (hand-edited JSON, a newer app with more slots or textures): it imports without error, the materials repaired, unknown slots dropped. Task 2, test "normalising repairs anything and never throws"; Task 11, test "importing a theme repairs its materials".
- **Switching themes with my materials set**: a theme without materials shows mine; one with materials shows its own unless "Use My Materials Over the Theme's" is on; switching back restores mine. Task 2, test "the effective set follows the theme and the switch"; Task 10, test "the switch chooses whose materials show".
- **Pure white or pure black theme colours under a strong pattern**: the colour never clips, the mean stays the theme colour, and the texture still shows through bump and roughness. Task 4, test "a pure white piece keeps its colour under any pattern".
- **Changing a material, glass or the tier while pieces fly or the board turns**: the motion continues and ends where it would; one frame per change, no shadow redraw for a material, nothing compiled. Task 3, test "a material change mid-move keeps the move"; Task 9, test "a slot turned to glass mid-move keeps the move and compiles nothing"; Task 8, test "a restored context keeps the materials and the tier".

## File map

| File                                                                                                                                                                   | Responsibility                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `src/utils/materials.js`                                                                                                                                               | New, plain. Material and material-set model: defaults, normalising, inheritance, effective set, edits, `slotLook`. |
| `src/utils/quality.js`                                                                                                                                                 | New, plain. Quality tiers, the tier in use, Auto's step.                                                           |
| `src/scene3d/textures.js`                                                                                                                                              | New. GLSL: noise, fBm, stone, wood, brushed metal, bump; the uniform packing of a material.                        |
| `src/scene3d/glass.js`                                                                                                                                                 | New. Glass at Medium (fake) and High (screen): GLSL, variants, far faces, stand-in, the frame copy.                |
| `src/scene3d/materials.js`                                                                                                                                             | Piece and surface materials take slot materials, textures, sheen and clearcoat; per-piece seed.                    |
| `src/scene3d/lights.js`                                                                                                                                                | Soft lamps (specular widening); fill lamps' near planes; map sizes per tier.                                       |
| `src/scene3d/layout.js`                                                                                                                                                | `pieceSeed`, stacking jitter in `pieceTransforms`, `jitterReach`.                                                  |
| `src/scene3d/motion.js`                                                                                                                                                | Clearances widened by the jitter's reach.                                                                          |
| `src/scene3d/theme.js`                                                                                                                                                 | `checker`, raw borders, `pieceLooks` (glass and alphas per part), `lowFrost`.                                      |
| `src/scene3d/scene.js`                                                                                                                                                 | `setMaterials`, `setQuality`, `precompile`, glass passes, instanced attributes, stats.                             |
| `src/components/board/BoardScene.vue`, `SceneTuning.vue`                                                                                                               | Gives materials, stacking and quality; Auto; the tuning panel's readout and switches.                              |
| `src/store/ui/state.js`, `getters.js`                                                                                                                                  | New keys; `ui/materials` getter.                                                                                   |
| `src/settings/registry.js`                                                                                                                                             | Rows for Materials, the switch, Stacking, Quality.                                                                 |
| `src/components/settings/MaterialEditor.vue`                                                                                                                           | New. The editor of one material set, shared by Settings and the theme editor.                                      |
| `src/components/settings/SettingMaterials.vue`                                                                                                                         | New. The 3D section's Materials row: Edit, Copy the Theme's Materials.                                             |
| `src/dialogs/MaterialsConfig.vue`, `src/router/routes.js`                                                                                                              | New dialog `/materials` editing the global set, see-through like the theme editor.                                 |
| `src/dialogs/ThemeConfig.vue`, `src/themes.js`                                                                                                                         | The theme's materials; normalised on import.                                                                       |
| `src/sound/clack.js`, `src/boot/sound.js`                                                                                                                              | The "none" and "glass" sounds; the sound follows the material in 3D.                                               |
| `src/i18n/en-us/index.js`, `usage.md`, `exportScopes.js`                                                                                                               | "Piece" wording; new strings; docs for each new setting.                                                           |
| `tests/e2e/scene-helpers.js`                                                                                                                                           | Gains the top-view and patch helpers.                                                                              |
| `tests/e2e/materials-model.spec.js`, `board-3d-materials.spec.js`, `board-3d-glass.spec.js`, `materials-editor.spec.js`, `scene-quality.spec.js`, `ui-wording.spec.js` | New specs.                                                                                                         |

---

### Task 1: Say "piece", not "stone"

**Files:**

- Modify: `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md`, `src/settings/exportScopes.js:103`, `src/dialogs/ThemeConfig.vue:89`
- Create: `tests/e2e/ui-wording.spec.js`

**Interfaces:** none. i18n keys that are English text are renamed with their text (the app's convention), and moved to their alphabetical place: `"Disable Stone Cycling"` → `"Disable Piece Cycling"`, `"Stone Border Width"` → `"Piece Border Width"`. Keys that are identifiers keep their names, only their values change:

| Key                                       | New value                                                     |
| ----------------------------------------- | ------------------------------------------------------------- |
| `theme.player1flat` / `player2flat`       | "Player 1 Flat" / "Player 2 Flat"                             |
| `theme.player1special` / `player2special` | "Player 1 Special" / "Player 2 Special"                       |
| `theme.player1border` / `player2border`   | "Player 1 Border" / "Player 2 Border"                         |
| `error["Invalid flats"]`                  | "Invalid flat count"                                          |
| `error["Invalid flats1"]` / `flats2`      | "Invalid player 1 flat count" / "Invalid player 2 flat count" |

`usage.md`: "stone" → "piece", "flat stone" → "flat", "standing stone" → "wall" ("Place a Stone" → "Place a Piece", "Move Stones" → "Move Pieces", and any in-page link to those headings); "capstone" stays.

- [ ] **Step 1: Write the failing test** `ui-wording.spec.js` (plain, no page): require `src/i18n/en-us/index.js` (default export) and read `usage.md` with `fs`.
  - "no text calls a piece a stone": every string value, walked recursively, and the help text, with "capstone"/"Capstone" removed, has no match for `/\bstones?\b/i`.
  - "the renamed labels exist": `messages["Disable Piece Cycling"] === "Disable Piece Cycling"`, `messages["Piece Border Width"] === "Piece Border Width"`, `messages.theme.player1flat === "Player 1 Flat"`, `messages.error["Invalid flats"] === "Invalid flat count"`; the old keys are `undefined`.
  - "top-level keys stay alphabetical": the top-level string keys, in file order, equal themselves sorted with `localeCompare` (the same check for `theme` is not made: its keys are in colour order).
- [ ] **Step 2:** Run `e2e/ui-wording.spec.js`; it fails on "stone" and the missing keys.
- [ ] **Step 3:** Rename as tabled; update `exportScopes.js` and `ThemeConfig.vue` to the new keys. If "top-level keys stay alphabetical" fails on keys this task didn't touch, drop that assertion and say so in the report (the file's existing order is not this task's to fix).
- [ ] **Step 4:** Run `ui-wording.spec.js`, `export-dialog-rows.spec.js`, `export-dialog-toggles.spec.js`, `theme-import.spec.js`, `settings.spec.js`: pass.
- [ ] **Step 5: Look.** Screenshot the theme editor with Manual Mode on and the PNG export dialog's toggles; check the new labels fit on one line.
- [ ] **Step 6:** Prettier; commit "Say piece instead of stone throughout the app".

---

### Task 2: The material model, stored globally and in themes (changed: glass, sync)

**Files:**

- Create: `src/utils/materials.js`, `tests/e2e/materials-model.spec.js`
- Modify: `src/store/ui/state.js` (defaults), `src/store/ui/getters.js` (`materials`), `src/settings/registry.js` (`UNLISTED`), `src/themes.js` (`parseImportedTheme`)

**Interfaces (Produces):**

```js
// src/utils/materials.js — plain: lodash only
export const TEXTURES = ["none", "stone", "wood", "metal", "glass"];
export const SURFACE_TEXTURES = ["none", "stone", "wood", "metal"]; // no glass
export const FIELDS = ["pattern", "uniqueness", "roughness", "metalness",
  "sheen", "clearcoat", "bump", "opacity", "frost"]; // each 0..1
// Material = { texture, pattern, uniqueness, roughness, metalness, sheen,
//   clearcoat, bump, opacity, frost }. Glass uses only opacity and frost;
//   the other textures ignore those two.
export const PIECE_SLOTS = ["flat", "flatEdge", "flatBorder", "cap", "capBorder"];
export const BOARD_SLOTS = ["board", "board1", "board2", "rings", "panel", "frame", "table"];
// Where an empty slot takes its material from ("all" is the set's `all`;
// rings: null means each ring square keeps its own square's material)
export const SLOT_PARENT = { flat: "all", flatEdge: "flat", flatBorder: "flat",
  cap: "all", capBorder: "cap", board: "all", board1: "board", board2: "board",
  rings: null, panel: "board", frame: "all", table: "all" };
// Today's look: texture "none", pattern 0.5, uniqueness 0.5, metalness 0,
// sheen 0, clearcoat 0, bump 0.5, opacity 0.5, frost 0, and roughness
// piece 0.5, board 0.8, panel 0.8, frame 0.6, table 0.9
export const DEFAULTS = { piece, board, panel, frame, table }; // each a Material
export const SLOT_GROUP = { flat: "piece", flatEdge: "piece", flatBorder: "piece",
  cap: "piece", capBorder: "piece", board: "board", board1: "board", board2: "board",
  rings: "board", panel: "panel", frame: "frame", table: "table", all: "piece" };

// MaterialSet = { all: M|null,
//   players: { sync: Boolean, 1: { flat, flatEdge, flatBorder, cap, capBorder }, 2: {…} },
//   board, board1, board2, rings, panel, frame, table }   (every M: Material|null)
export function emptyMaterialSet() // → MaterialSet: all null, sync true
export function normalizeMaterial(input, group = "piece") // → Material|null; never throws
export function normalizeMaterialSet(input) // → MaterialSet; never throws
export function hasMaterials(set) // → Boolean: any slot not null
// Resolved = { pieces: { 1: { flat, flatEdge, flatBorder, cap, capBorder }, 2: {…} },
//   board1, board2, rings: Material|null, panel, frame, table } — every value
//   complete, plus `auto`: true when no slot on its way to the defaults was
//   set. A surface (board, panel, frame, table) whose chain gives glass
//   resolves to its group's default with auto false: surfaces are never glass.
export function resolveMaterials(set)
// What a piece part shows, from its resolved material and its theme colour's
// alpha (0..1): glass → { texture: "glass", alpha: opacity }; auto, texture
// "none" and alpha < 1 → { texture: "glass", alpha }; anything else →
// { texture: material.texture, alpha: 1 }
export function slotLook(material, alpha) // → { texture, alpha }
// The set that shows: the theme's when it has materials and
// ui.board3DMaterialsOverTheme is off, else ui.board3DMaterials; normalised
export function effectiveMaterialSet(ui)
// For the editor: "own", a parent slot id, "all", "default", or "square" (rings)
export function slotSource(set, slot, player)
// Pure edits, each returning a new set. With sync on, `player` is ignored
// and player 1's slot is written.
export function setSlot(set, slot, player, material) // material null clears
export function setSync(set, on)       // off: copies player 1's slots to player 2
export function copyPlayer(set, from, to)
// The texture a landing piece sounds: its face slot (kind "cap" → cap; "flat"
// and "wall" → flat) through slotLook with that face's colour alpha (`alphas`:
// { flat, special }, the theme colours' alphas; a flat's face is `flat`, a
// wall's and a capstone's `special`)
export function soundMaterial(resolved, player, kind, alphas) // → a TEXTURES value

// store
// ui defaults: board3DMaterials: emptyMaterialSet(), board3DMaterialsOverTheme: false
// getters: materials(state) → resolveMaterials(effectiveMaterialSet(state))
// registry UNLISTED: "ui:board3DMaterials": "always", "ui:board3DMaterialsOverTheme": "always"
//   (Task 10 moves both into SETTINGS)
// themes.js parseImportedTheme: a `materials` object is replaced by
//   normalizeMaterialSet(it), anything else deleted
```

Normalising: a number field is clamped to [0, 1], a missing or non-number one takes the slot group's default; an unknown texture is "none"; unknown keys at any level are dropped; a slot that is not an object becomes null; `players.sync` not a Boolean becomes true.

- [ ] **Step 1: Write the failing tests** in `materials-model.spec.js` (plain; `require("../../src/utils/materials.js")`, `require("../../src/themes.js")`):
  - "an empty set resolves to today's look": `resolveMaterials(emptyMaterialSet())`: `pieces[1].flat` deep-equals `{ texture: "none", pattern: 0.5, uniqueness: 0.5, roughness: 0.5, metalness: 0, sheen: 0, clearcoat: 0, bump: 0.5, opacity: 0.5, frost: 0, auto: true }`; every piece slot of both players equals it; `board1.roughness` and `board2.roughness` 0.8, `panel` 0.8, `frame` 0.6, `table` 0.9, all `auto` true; `rings` null.
  - "all reaches every slot without its own": `all = W` (wood, roughness 0.3): every piece slot of both players, `board1`, `board2`, `panel`, `frame`, `table` deep-equal `{ ...W, auto: false }`; `rings` null.
  - "a slot's own beats its parent": `players[1].flat = S`: player 1's `flatEdge` and `flatBorder` are `S`, its `cap` is the default; `board = B`: `board1`, `board2`, `panel` are `B`, `frame` the default; `board2 = D` too: `board2` is `D`, `board1` still `B`; `rings = R`: `rings` is `R`.
  - "glass is for pieces": `all = G` (glass, opacity 0.3, frost 0.4): every piece slot is `G` with auto false; `board1`, `frame`, `table` are their group defaults with `texture` "none" and auto false.
  - "a see-through colour is glass unless a material says otherwise" (`slotLook`): default material, alpha 0.5 → `{ texture: "glass", alpha: 0.5 }`; default, alpha 1 → `{ "none", 1 }`; own "none", alpha 0.5 → `{ "none", 1 }`; own wood (or inherited from `all`), alpha 0.5 → `{ "wood", 1 }`; own glass opacity 0.3, alpha 1 → `{ "glass", 0.3 }`; the same at alpha 0.5 → `{ "glass", 0.3 }`.
  - "sync gives player 2 player 1's": sync true, `players[1].flat = S`, `players[2].flat = X`: `pieces[2].flat` is `S`; sync false: it is `X`.
  - "edits are pure and follow sync": `setSlot(set, "flat", 2, M)` with sync true sets `players[1].flat`, leaves the input unchanged; `setSync(set, false)` makes `players[2]` deep-equal `players[1]`; `copyPlayer(set, 2, 1)` makes `players[1]` deep-equal `players[2]`.
  - "normalising repairs anything and never throws": for `undefined`, `null`, `[]`, `"x"`, `42`, `{ players: null }`: deep-equals `emptyMaterialSet()`. `{ all: { texture: "plastic", roughness: 7, pattern: "x", extra: 1 }, players: { sync: "yes", 1: { flat: 5, hat: {} } }, junk: true }` → `all` `{ texture: "none", roughness: 1, pattern: 0.5, … defaults }`, `players.sync` true, `players[1].flat` null, no `hat`, no `junk`; `frame: { roughness: -1 }` → `frame.roughness` 0 and its other fields the frame defaults; `{ all: { texture: "glass", opacity: 2 } }` → texture "glass", opacity 1.
  - "the effective set follows the theme and the switch": theme with `materials.all.texture "wood"`, switch off → `all.texture` "wood"; switch on → the global set; a theme with no `materials` (or an empty set) → the global set whatever the switch.
  - "hasMaterials": empty false; any one slot true.
  - "slotSource names where a slot's material comes from": empty → `flat` "default", `rings` "square"; `all` set → `flat` "all", `flatEdge` "all"; `players[1].flat` set → `flatEdge` "flat", `flat` "own".
  - "soundMaterial takes the face": flat wood, flatEdge metal, cap stone, alphas `{ flat: 1, special: 1 }` → `(r, 1, "flat")` "wood", `(r, 1, "wall")` "wood", `(r, 1, "cap")` "stone"; an empty set with `{ flat: 0.5, special: 1 }` → flat "glass", wall "none", cap "none"; with `{ flat: 1, special: 0.5 }` → flat "none", wall "glass", cap "glass".
  - "importing a theme repairs its materials": `parseImportedTheme(JSON.stringify({ name: "T", colors: { primary: "#fff" }, materials: { all: { texture: "wood", roughness: 2 } } }))` → `materials.all` `{ texture: "wood", roughness: 1, … }`; with `materials: "bad"` → no `materials` key.
- [ ] **Step 2:** Run `materials-model.spec.js`: fails (module missing). Run `settings.spec.js`, `settings-backup.spec.js`, `theme-import.spec.js`, `storage-persistence.spec.js` now: they pass (baseline).
- [ ] **Step 3:** Implement `src/utils/materials.js`, the defaults, the getter, the `UNLISTED` entries and the import normalisation.
- [ ] **Step 4:** All five specs pass.
- [ ] **Step 5:** Prettier; commit "Model 3D materials as sets of slots, global and per theme".

---

### Task 3: Materials reach the scene: slots, roughness, metalness, sheen, clearcoat, glass's alpha (changed)

No texture yet: every slot draws as "none", and glass draws as today's see-through pieces (the Low tier's glass), now at the alpha `slotLook` gives. This task builds the uniform plumbing, the instanced attributes and the layers, and proves the default look is unchanged.

**Files:**

- Create: `src/scene3d/textures.js`, `tests/e2e/board-3d-materials.spec.js`
- Modify: `src/scene3d/materials.js`, `src/scene3d/scene.js`, `src/scene3d/theme.js` (`checker`, raw borders, `pieceLooks`, `lowFrost`), `src/scene3d/layout.js` (`pieceSeed`), `src/scene3d/index.js`, `src/components/board/BoardScene.vue`, `tests/e2e/scene-helpers.js`, `tests/e2e/board-3d.spec.js` (helpers moved out)

**Interfaces:**

- Consumes: `resolveMaterials`, `slotLook`, `TEXTURES` (Task 2); the store getter `ui/materials`.
- Produces:

```js
// textures.js
export const TEXTURE_INDEX = { none: 0, stone: 1, wood: 2, metal: 3, glass: 4 };
// A material as two vec4s: a = [texture index, pattern, uniqueness, bump],
// b = [roughness, metalness, sheen, clearcoat]; glass: a = [4, 0, frost, 0],
// b = [roughness, 0, 0, 0] (Task 9 sets glass's roughness from frost; until
// then glass draws as texture 0)
export function packMaterial(material) // → { a: [4 numbers], b: [4 numbers] }
export const TEXTURE_HEAD;     // GLSL: uniform vec4 uMatA[3], uMatB[3]; the
                               // texture functions (Task 4 fills them; here
                               // texture 0 only: d = 0, h = 0)
export const TEXTURE_FRAGMENT; // GLSL after <color_fragment>: picks the slot
                               // (MAT_SLOT), applies the texture to diffuseColor
export const TEXTURE_ROUGHNESS, TEXTURE_METALNESS; // after <roughnessmap_fragment>,
                               // <metalnessmap_fragment>
export const TEXTURE_LAYERS;   // after <lights_physical_fragment>: material.sheenColor =
                               // vec3(sheen); material.sheenRoughness = SHEEN_ROUGHNESS;
                               // material.clearcoat = clearcoat;
                               // material.clearcoatRoughness = CLEARCOAT_ROUGHNESS
export const SHEEN_ROUGHNESS = 0.6, CLEARCOAT_ROUGHNESS = 0.15;

// theme.js
// sceneTheme(...).checker = Boolean(theme.boardChecker)
// sceneTheme's per-player piece colours gain `border` (opaque hex) and
// `alpha.border` (its own alpha), so a rim can be laid again over a fill
// whose alpha a material changed
// What each piece material of a player shows, from the scene theme's colours
// and the resolved materials: for each of `flat` (flats), `wall` and `cap`,
// setPieceColors' argument ({ color, rim, rimWidth, edge, alpha: { face, edge,
// rim } }) with each alpha from slotLook (face, edge) and the rim's
// layered(border at slotLook(border slot, alpha.border).alpha, fill at the
// face's), plus `glass: { face, edge, rim }` (Booleans) and `frost: { face,
// edge, rim }` (0 where not glass; the rim takes its fill's frost)
export function pieceLooks(theme, resolved) // → { 1: { flat, wall, cap }, 2: {…} }
// Frost as today's see-through drawing can show it, with uniforms only (the
// Low tier's): the colour moves towards white by GLASS_FROST_WHITE · frost ·
// (1 − alpha) and the alpha towards 1 by GLASS_FROST_COVER · frost
export const GLASS_FROST_WHITE = 0.2, GLASS_FROST_COVER = 0.5;
export function lowFrost(color, alpha, frost) // → { color, alpha }

// materials.js
// pieceMaterial gains `layers` (Boolean, default true): material.sheen and
// material.clearcoat are 1 when on (three.js then compiles USE_SHEEN and
// USE_CLEARCOAT), 0 when off; the amounts are per fragment (TEXTURE_LAYERS).
// MAT_SLOT in a piece's fragment: 0 face, 1 edge, 2 border (rimFace > 0.5 and
// rimAmount > 0.5 decide; colours keep today's blend)
export function setPieceMaterials(material, { face, edge, border }) // Resolved
                               // Materials; sets uMatA/uMatB in place
export function surfaceMaterial(color, group, { layers = true, slots = 1 } = {})
                               // group "board" | "panel" | "frame" | "table";
                               // specular as today (SURFACE_SPECULAR)
export function setSurfaceMaterials(material, list) // up to 3 Materials
// The instanced attributes a piece mesh adds: aPiece (vec3: seed, the dx and
// dz of the piece lying on it, room space); a board or inset mesh: aSquare
// (vec2: seed, slot 0 board1 | 1 board2 | 2 rings)
export function instancedGeometry(base, attributes) // → a BufferGeometry sharing
                               // base's index and attributes, plus `attributes`

// layout.js
export const pieceSeed = (id) // → [0, 1): FNV-1a of the id string over 2^32

// scene.js
setMaterials(resolved)  // uniforms (and pieceLooks' colours and alphas) only;
                        // draws one frame; no shadows; compiles nothing
// stats() gains programs: renderer.info.programs.length
// snapshot().squares[i] gains material: "board1" | "board2" | "rings"
// snapshot() gains looks: pieceLooks' result as given to setPieceColors
//   (after lowFrost)
```

Slots to parts: flats and walls of player n take `pieces[n].flat` (faces), `flatEdge` (edges), `flatBorder` (rim); capstones `cap` (all over) and `capBorder` (rim). Colours stay as today: a flat's faces are `playerNflat`, its edges, a wall and a capstone `playerNspecial`, rims the border laid over them; `pieceLooks` applies each slot's `slotLook` to its colour's alpha. A square takes `board2` on a checkered theme's dark squares, `board1` everywhere else, and `rings` instead when `resolved.rings` is set and the square shows a ring (`shownRing`); its ground and its style's shape share it. The panel takes `panel`; the frame, slab and well floor `frame`; the table `table`. Each piece mesh gets its own geometry from `instancedGeometry(flat | cap, { aPiece })`; its near mesh shares that geometry, its inner mesh gets `instancedGeometry(flatSides, { aPiece })` with the same attribute object; the faded mesh gets its own `aPiece`. `aPiece`'s dx, dz are 0 until Task 6. A glass part's frost goes through `lowFrost` (Task 9 keeps that for Low only). Faded pieces are faded from the alpha `pieceLooks` gives, as today; mini pieces are ordinary pieces. BoardScene: `PARTS` gains `"materials"`; a computed `materials` (null outside 3D) from `ui/materials`, and its watcher, give them.

Move from `board-3d.spec.js` into `scene-helpers.js` and export: `topView` (as `topView(page)`), `rgbOf`, `toLinear`, `toLevel`, `sceneAtRest` (`colorMatches` and `channelMatches` are there already). Add:

```js
// [r, g, b] mean in linear light (returned as sRGB levels), its luminance's
// standard deviation in levels, and each pixel row's mean luminance, over
// the projection of a square patch of side 2·half on the plane y round (x, z)
patches3D(page, spots /* [{ x, y, z, half }] */); // → [{ mean, sd, rows }]
// Dispatches ui/SET_UI board3DMaterials and waits for the scene at rest
setMaterials(page, set);
// "gpu" or "software": UNMASKED_RENDERER_WEBGL containing SwiftShader
rendererKind(page);
```

- [ ] **Step 1: Record today's look.** At the commit this task starts from, with a throwaway script, read on the GPU and in software the colours of these spots at tilt `[0, 0.65]` (rotation mode Tilt, as `board-3d.spec.js` sets it), 1600×1200, theme classic and then aer (checkered), position `[Size "6"]\n[TPS "x6/x6/x2,2C,x3/x3,1,x2/x,1S,x4/x6 1 5"]`: the flat's top on d3 (0.15 in from its left edge), its near edge face, the wall's broad face on b2, the capstone's side on c4, an empty light and dark square (a6, b6), the frame's top left of a1, the panel beside the reserve, the table 0.4 below the frame's near side. Write them into the new spec as `TODAY = { gpu: {…}, software: {…} }`.
- [ ] **Step 2: Write the failing tests** in `board-3d-materials.spec.js` (`useWebGLArgs(test)`, 180 s, skip without WebGL; full quality where pixels are read):
  - "with no materials the scene draws as it did": every `TODAY[rendererKind]` spot `colorMatches`.
  - "each slot reaches its part": metalness 1 in one slot at a time, read the same spots: `players[1].flat` changes the d3 top (≥ 6 levels in some channel) and not its edge face; `flatEdge` the edge face and not the top; `flatBorder` a spot on the rim (0.005 in from the top's outline) and neither of the others; `cap` the capstone's side; `board2` on aer b6 and not a6; `frame`, `panel`, `table` their spots only. With aaron (4 rings) and `rings` set: `snapshot().squares` has `material: "rings"` exactly where `shownRing` gives a ring, and those squares' pixels change.
  - "roughness, metalness, sheen and clearcoat each change a piece": player 1's flat on d3 at `[0, 0.65]`, one field at a time from default to its far end (roughness 0 and 1, metalness 1, sheen 1, clearcoat 1): the top or the far edge face (sheen: the far edge face) differs from the default by ≥ 3 levels.
  - "a see-through colour is glass unless a material says otherwise": Bubbletron, the existing test's position, straight above: with no materials the d3 flat's centre `colorMatches` what "from straight above, a see-through piece shows the board through its fill" expects and `snapshot().looks[1].flat.glass.face` is true; with `all` wood: `glass.face` false, `alpha.face` 1, and the centre `colorMatches` the fill's opaque colour; with `all` set to texture "none": the same (opaque). On classic with `players[1].flat` glass opacity 0.2: the centre `colorMatches` `compositeColors(square, player1flat, 0.2)`.
  - "a see-through border shows the fill, never the board": classic, `players[1].flatBorder` glass opacity 0.5: the rim spot `colorMatches` the border laid at 0.5 over `player1flat` (opaque: `looks[1].flat.alpha.rim` 1); with `players[1].flat` glass 0.5 as well: `alpha.rim` equals `0.5 + 0.5 × 0.5` (0.75).
  - "frost whitens today's glass": classic, `players[1].flat` glass opacity 0.5, frost 0 then 1: the d3 centre is lighter by ≥ 3 levels in every channel at frost 1, and `looks[1].flat.alpha.face` is 0.75.
  - "a material change draws one frame, no shadows, and compiles nothing": `stats()` before and after `setMaterials` for each of roughness, metalness, sheen 0→1, clearcoat 0→1: `frames` +1, `shadowFrames` +0, `programs` equal.
  - "materials take no draw calls": `stats().calls` with every slot overridden by an opaque texture equals the default's.
  - "a material change mid-move keeps the move": `setTimeScale(0.25)`, make a move that arcs, change `all.metalness` while `moving > 0`: the move ends (`moving` 0) with `snapshot().pieces` equal to a run without the change.
  - (existing) `board-3d.spec.js`, `board-3d-play.spec.js` and `board-3d-vertical.spec.js` still pass unchanged.
- [ ] **Step 3:** Run the new spec: fails (`setMaterials` missing, slots unchanged).
- [ ] **Step 4:** Implement. Every `.replace` of a three.js chunk throws if the chunk is missing, as `withoutRoomLight` does. Keep `RIM_CYLINDER` added to three's defines, never replacing them.
- [ ] **Step 5:** New spec, `board-3d.spec.js`, `board-3d-play.spec.js`, `board-3d-vertical.spec.js`, `scene-theme.spec.js`: pass on the GPU and in software.
- [ ] **Step 6: Look.** Screenshots at `[0, 0.65]` and from a low turntable view (elevation 70°): classic default; classic with `all` sheen 1; with `all` clearcoat 1; with player 1's flats metalness 1 roughness 0.3; Bubbletron default and with `all` wood. Judge: the default is indistinguishable from the parent commit's; sheen brightens the far edges like dust, not the tops; clearcoat adds a gloss without changing the colour from above much; metal reads as metal; Bubbletron with wood is opaque everywhere.
- [ ] **Step 7:** Prettier; commit "Give the 3D scene's parts materials with sheen and clearcoat".

---

### Task 4: Stone, wood and brushed metal

**Files:**

- Modify: `src/scene3d/textures.js`, `src/scene3d/materials.js` (octaves define, bump), `tests/e2e/board-3d-materials.spec.js`

**Interfaces:**

- Consumes: Task 3's uniforms, `aPiece`/`aSquare` seeds.
- Produces (in `textures.js`; GLSL in `TEXTURE_HEAD`, constants exported for tests):

```js
export const OCTAVES = 3; // PROC_OCTAVES define until Task 8 sets it per tier
// Per texture: colour contrast at pattern 0.5 (amplitude 2·pattern·contrast),
// roughness variation, height scale for bump 1, scale per square, fBm gain
export const RECIPES = {
  stone: { contrast: 0.25, rough: 0.2, bump: 0.003, scale: 4, gain: 0.5 },
  wood: {
    contrast: 0.35,
    rough: 0.15,
    bump: 0.004,
    scale: 5,
    gain: 0.75,
    stretch: 18,
    distortion: 2,
    ramp: [-1, -0.45, 0, 0.45, 1],
  },
  metal: { contrast: 0.12, rough: 0.35, bump: 0.002, scale: 3, gain: 0.5 },
};
// How much finer or coarser the pattern is on each group, times `scale`
export const GROUP_SCALE = {
  piece: 1,
  board: 0.4,
  panel: 0.4,
  frame: 0.4,
  table: 0.25,
};
// GLSL: Surface texture(int kind, vec3 p, float seed, vec4 a)
//   → { float d; float h; float r; }  d zero-mean in [-1, 1]; h height; r roughness offset
```

The approach, decided:

- Coordinates are object space (`position` before the instance matrix), in squares, times `scale × GROUP_SCALE`: the pattern moves with its piece and never swims. A square's plane, the frame, panel and table use their own object space.
- **Uniqueness** moves each piece (square) to its own region of the pattern: offset `(hash3(seed) − 0.5) × 37 × uniqueness`; with uniqueness above 0.001 a wood piece's grain runs along x or z by `hash(seed + 5.3)`. At 0 every piece is identical. No tone change per piece (it would move a piece off its theme colour).
- **Zero mean, no clipping:** colour `c' = c · (1 + a·d)`, `a = min(2·pattern·contrast, 1/max(c.r, c.g, c.b) − 1, 1)` in linear light. `d` is zero-mean by construction: wood's ramp is odd about the noise's middle (value noise's fBm is symmetric about 0.5); stone's clouds likewise; its veins (one-sided) have their measured mean subtracted, a constant the patch test pins; metal's streaks and blotches are symmetric.
- **Wood** follows Craig's Blender recipe: 3D fBm (`gain` 0.75, as Blender's roughness 0.75; lacunarity 2) of `p` stretched 18:1 along the grain, domain-warped by a second fBm × `distortion`, through the 5-stop ramp; the same noise as the bump; roughness offset small (`rough`). Stone and metal follow the spike's recipes (`git show prototype/photoreal-3d:public/prototype-3d/main.js`, `procSurface`), recast to produce `d`, `h`, `r`.
- **Pattern** scales colour contrast and roughness variation; pattern 0 is plain. **Bump** (0-1, independent of pattern) perturbs the normal by `h × bump × RECIPES.bump` with the spike's `procBump` (screen derivatives); fine detail fades by `fwidth` before it shimmers.
- Texture "none" and "glass" return `d = h = r = 0`: glass has no pattern, uniqueness or bump.

- [ ] **Step 1: Write the failing tests** (full quality; classic unless named; top view as `topView`):
  - "from straight above, a textured board averages to its theme colour": for each of stone, wood, metal, at pattern 0.5 and 1, uniqueness 1, on `[Size "8"]` with no pieces: the mean of `patches3D` over the 64 squares' centres (half 0.3) `colorMatches` classic's square colour (`#90a4ae`); on aer (checkered) the light and dark squares' means each match their colours.
  - "from straight above, textured pieces average to their colours": `[Size "8"]` TPS with 16 flats of each player spread out, each texture, pattern 1, uniqueness 1: the mean over each player's flat tops (half 0.15) `colorMatches` `#cfd8dc` and `#546e7a`.
  - "pattern sets how visible the pattern is": wood on the empty 8×8, uniqueness 0, bump 0: `sd` over a square's patch is < 1 level at pattern 0 and rises strictly through 0.25, 0.5, 1, with ≥ 4 levels at 1; the same for stone and metal.
  - "uniqueness 0 repeats a piece, 1 varies it": orthographic top view, two player 1 flats, wood pattern 1: correlation of their patches' `rows` > 0.9 at uniqueness 0 and < 0.5 at 1.
  - "the pattern moves with its piece": orthographic top view, wood, a flat on c3; select it (it lifts): its patch's `rows` correlate > 0.98 with before.
  - "a pure white piece keeps its colour under any pattern": a saved copy of classic with `player1flat` `#ffffff`, wood pattern 1, bump 0: the top's mean `colorMatches` `#ffffff`; with `#f2f2f2` its `sd` > 1 level.
  - "faded, mini and two-toned pieces keep working with a texture": wood pattern 1 everywhere. A faded pile (`[Size "5"]`, an 8-stack): `stats().faded` > 0 and the faded mesh's mean over a buried piece's side lies between the opaque piece's colour and the board's, as today's faded test reads it. `ui.board3DBuried` "mini": every mini piece in `snapshot()` and a mini pile's top mean `colorMatches` its colour within the patch rule. A wall's top edge (from straight above) averages to `player1special`.
  - "glass shows no pattern": classic, `players[1].flat` glass opacity 0.5 with pattern 1, bump 1, then pattern 0, bump 0: the d3 patch's mean and `sd` agree within 0.5 level.
  - "bump tilts the surface, not the colour": stone, pattern 0, bump 0 vs 1: from `[0, 0.65]` the flank's `sd` rises by ≥ 1 level; from straight above the mean still `colorMatches`.
  - "textures take no programs or calls": `stats().programs` and `calls` with every slot cycling through none, stone, wood, metal equal the default's.
- [ ] **Step 2:** Run: the texture tests fail (no pattern).
- [ ] **Step 3:** Implement the texture functions. If a mean test fails by a steady bias, measure the bias (mean `d` over a large patch) and subtract it as that texture's constant, in `RECIPES`, with a comment saying it was measured.
- [ ] **Step 4:** The spec and `board-3d.spec.js` pass on the GPU and in software.
- [ ] **Step 5: Look.** Screenshots at `[0, 0.65]`, deviceScaleFactor 2, classic and aaron, each texture with defaults and with pattern 1, uniqueness 1; one close view (zoom 3) of a stack of 6 wood flats; one in the vertical layout (390×844). Compare with the spike's stone/wood/metal (`public/prototype-3d/` on `prototype/photoreal-3d`, served by the dev server at `/prototype-3d/?variant=wood`) and say whether the grain, veins and streaks read as the spike's at a similar scale, and whether anything shimmers when the board turns (turn it with `?tune3d`'s slow motion on).
- [ ] **Step 6:** Prettier; commit "Draw stone, wood and brushed metal in the theme's colours".

---

### Task 5: Soft lamps and full shadow ranges (parked defects; changed: parity test, turn raise)

**Files:**

- Modify: `src/scene3d/lights.js`, `src/scene3d/materials.js` (lit materials take the soft-lamp patch), `src/scene3d/scene.js` (`TUNING_DEFAULTS.lampSoftness`), `src/components/board/SceneTuning.vue` (its slider), `tests/e2e/board-3d.spec.js`, `tests/e2e/scene-tuning.spec.js`, `tests/e2e/scene-layout.spec.js`

**Interfaces (Produces):**

```js
// lights.js
// How much the lamps widen every specular lobe they light (α = roughness²):
// α' = min(1, α + LAMP_SOFTNESS × H / distance to the lamp), for the base
// layer and the clearcoat; no energy normalisation (GGX is normalised). The
// lamps stand for an area light (the Soft rig); their highlight is that
// light's size, not a point's. The environment's reflections are untouched.
export const LAMP_SOFTNESS = 0.25;
export function softLamps(shader)  // replaces the two BRDF calls in
                                   // RE_Direct_Physical; throws if three.js no
                                   // longer has them; uniform uLampSoftness
// Every lit material calls withoutRoomLight and softLamps in onBeforeCompile
// (a shared `litShader(shader)` in materials.js)
// Each lamp's shadow near plane: the key lamp's stays keyNear's (SHADOW_NEAR
// × H, lowered by `raise` during a turn); a fill lamp's is the largest that
// keeps every point over the hole (the squares and reserve) up to the key
// lamp's ceiling at the same `raise` beyond it
export function nearFor(lamp, layout, raise = 0)
// scene.js: TUNING_DEFAULTS gains lampSoftness: LAMP_SOFTNESS; setTuning sets
// uLampSoftness on every lit material
```

- [ ] **Step 1: Write the failing tests.**
  - `board-3d.spec.js`, "from straight above, an opaque flat's top is its colour": classic black's flat on d3 now `colorMatches` `#546e7a` (drop the `LAMP_LIFT` band assertions; keep `LAMP_LIFT` only if another test uses it), and its lift per channel is < 0.006 linear.
  - `board-3d.spec.js`, "from straight above, a see-through flat's centre is the 2D board's pixel": off `fixme`. The 3D side is compared with the composite on both renderers: `colorMatches(flat3D, composite)`, `composite` being Bubbletron's `player1flat` over the d3 square as `compositeColors` gives it. The 2D side is compared with the same composite only where `rendererKind(page)` is "gpu": software rendering draws the 2D board's see-through flat as 41,48,87 against the GPU's 35,40,73 (a difference in how the 2D board is composited, not this plan's), so there the 2D assertion is skipped with an annotation giving both pixels, and the 3D assertion still runs.
  - `scene-layout.spec.js`, "every lamp's shadow reaches as high as the key lamp's": for `boardLayout` at sizes 3 to 8 (as the spec builds layouts), at `raise` 0 and at the turn lift's largest `raise`, `shadowCeilings(layout, "soft", raise).all >= shadowCeilings(layout, "soft", raise).key − 0.01`, and `key` at `raise` 0 equals the value recorded at the parent commit (write the six numbers into the test).
  - `scene-tuning.spec.js`: `lampSoftness` is among the panel's values and its default is `LAMP_SOFTNESS`.
- [ ] **Step 2:** Run: they fail (lift ~7 levels; fill ceilings low; no `lampSoftness`).
- [ ] **Step 3:** Implement `softLamps`, `nearFor`, the tuning value.
- [ ] **Step 4:** `board-3d.spec.js`, `board-3d-materials.spec.js` (Task 3's `TODAY` spots were picked off the highlight: they must still match; if one doesn't, it sat in the lamp's highlight: move it 0.1 squares and say so), `scene-layout.spec.js`, `scene-tuning.spec.js`, `scene-motion.spec.js`: pass on the GPU and in software. "a soft cast shadow fades out with no edge" passes (no ringing from the fill lamps' longer range).
- [ ] **Step 5: Look.** Before/after screenshots at `[0, 0.65]` and straight above, classic: dark flats round d3/c4; a 10-stack on a1 of a 3×3 and on h8 of an 8×8 at rest, and a capstone in mid-arc across the 3×3 (`setTimeScale(0.05)`); a board turn of the 8×8 with the 10-stack, with `?tune3d`'s slow motion. Judge: the highlight on tilted tops is wider and softer but still there; the top view's dark tops no longer glow in the middle; the tall stacks' shadows have all their soft edge, during the turn too; no shadow acne or banding where pieces meet the board.
- [ ] **Step 6:** Prettier; commit "Soften the lamps' highlight and keep every lamp's shadow on tall stacks".

---

### Task 6: Stacking: pieces sit a little askew (changed: sync, motion names)

**Files:**

- Modify: `src/scene3d/layout.js`, `src/scene3d/motion.js`, `src/scene3d/scene.js` (`aPiece` dx, dz; `STACK_FRAGMENT` takes them), `src/scene3d/materials.js`, `src/components/board/BoardScene.vue`, `src/store/ui/state.js`, `src/settings/registry.js`, `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md`
- Test: `tests/e2e/scene-layout.spec.js`, `scene-motion.spec.js`, `board-3d-materials.spec.js`, `settings.spec.js`, `settings-backup.spec.js`

**Interfaces:**

- Consumes: `pieceSeed` (Task 3), `aPiece` (Task 3).
- Produces:

```js
// layout.js
// The most a played piece is moved and turned at stacking 1: within its
// square, clear of its neighbours, and close to the 2D board from above
export const JITTER_OFFSET = 0.03; // squares, radius of a disc
export const JITTER_YAW = 0.07; // radians either way (4°)
// How much further than its square footprint (FLAT_SIZE / 2 from its centre)
// a jittered piece reaches: a flat turned JITTER_YAW reaches
// 0.25 (cos + sin)(0.07) = 0.2669, plus JITTER_OFFSET: 0.0469 × stacking
export const jitterReach = stacking; // → squares
// pieceTransforms({ …, stacking = 0 }): each played piece that is not mini
// moves by stacking × JITTER_OFFSET × (r cos θ, r sin θ) and turns by
// stacking × JITTER_YAW × (2u − 1), r = √hash, θ, u from pieceSeed(id) with
// salts; unplayed and mini pieces sit squarely; a wall's yaw is WALL_YAW plus it
// motion.js: every clearance of a stack's footprint grows by
// jitterReach(stacking): HALF in `clearance` and `slideRise`, planFlip's
// pairs, turnLift's and turnNeed's footprints (layout.js); motionsFor,
// planFlip, turnLift and turnNeed take `stacking` (default 0)
// store: ui.board3DStacking (default 0)
// registry: ui("board3DStacking", { label: "Stacking", control: "slider",
//   min: 0, max: 1, step: 0.1, category: "board", section: "scene3d",
//   keywords: ["askew", "messy", "hand-placed", "jitter"],
//   disabledWhen: not 3D, disabledHint: "settings.requires3D", sync: "always" })
```

The stack contact reads the piece above's offset from the piece under it (`aPiece.yz`, room space, upper minus lower) and moves the footprint by it before turning it by its yaw. Picking is unchanged: played pieces are not pick targets, and reserve pieces (unplayed) sit squarely. The last move's outline follows its pieces as drawn (it reads their placements); nothing in `outline.js` changes.

- [ ] **Step 1: Write the failing tests.**
  - `scene-layout.spec.js`, "stacking 0 places every piece squarely": `pieceTransforms` with `stacking: 0` deep-equals it without `stacking`, for the specs' existing positions.
  - "stacking keeps a piece in its square and off its neighbours": sizes 3 to 8, every square a 10-stack of mixed flats with a wall or capstone on top, stacking 1: every played piece's offset from its square's centre ≤ 0.03 + 1e-9, its yaw within 0.07 of its kind's; the farthest corner of its footprint (FOOTPRINTS, turned by its yaw) ≤ 0.2969 from the square's centre; between pieces of adjacent squares the gap ≥ 0.40.
  - "a piece keeps its place on its stack wherever it goes": the same piece id in two positions (moved from a1 to b1): the same offset and yaw change.
  - "unplayed and mini pieces sit squarely at any stacking": with `buried: "mini"`, stacking 1: every unplayed and mini piece has today's x, z, yaw.
  - "jitterReach": `jitterReach(0)` 0, `jitterReach(1)` close to 0.0469 (4 digits).
  - `scene-motion.spec.js`: the existing clearance cases (arcs past standing stacks, the sliding hand, flips, the turn lift) rerun with stacking 1 and placements from `pieceTransforms` at stacking 1: every arc and slide still clears every standing piece's footprint grown by `jitterReach(1)`.
  - `board-3d-materials.spec.js`, "the stack contact follows a piece set off its stack": `scene.setPieces` with a flat at (0, 0) and one on it at (0.03, 0), straight above, orthographic: on the lower top's exposed strip left of the upper piece, the pixel 0.005 from the upper's edge is darker than the one 0.025 from it by ≥ 3 levels.
  - `board-3d-materials.spec.js`, "stacking takes no draw calls": `stats().calls` at stacking 1 equals at 0.
  - `settings-backup.spec.js`, "a backup carries 3D preferences, not the device's view": also carries `ui:board3DStacking`.
- [ ] **Step 2:** Run them: they fail.
- [ ] **Step 3:** Implement; BoardScene passes `stacking: state.ui.board3DStacking` to `pieceTransforms` and to the motion options. `usage.md` "3D Settings": "**Stacking** sets how far 3D pieces sit askew on each other, as if placed by hand." after Piece Borders.
- [ ] **Step 4:** Those specs, `board-3d.spec.js`, `board-3d-play.spec.js` (stacking default 0), `board-3d-vertical.spec.js`, `settings.spec.js`: pass.
- [ ] **Step 5: Look.** Stacking 0, 0.5, 1 on a position with 8-stacks, at `[0, 0.65]` and a low turntable view, and from straight above beside the 2D board; a stack spread by taps and the same move played (`?tune3d` slow motion). Judge: at 1 the stacks look hand-placed, not drunk; from above a stack's top is still where 2D draws it; no piece touches a neighbour in flight or at rest; the groove shading follows the offset pieces; the outline hugs offset pieces.
- [ ] **Step 6:** Prettier; commit "Let 3D pieces sit a little askew on their stacks".

---

### Task 7: Pieces sound like their material (changed)

**Files:**

- Modify: `src/sound/clack.js` (`MATERIALS.none`, `MATERIALS.glass`, the `level` field; not `RECORDING` or `restored()`), `src/boot/sound.js` (`materialOf`, its three callers, priming), `src/i18n/en-us/usage.md` ("Sound")
- Test: `tests/e2e/piece-sounds.spec.js`

**Interfaces:**

- Consumes: `effectiveMaterialSet`, `resolveMaterials`, `soundMaterial` (Task 2); `getBoardView` (`src/utils/boardView.js`); `parseHexRgba` (`src/themes.js`).
- Produces:

```js
// clack.js. A material may carry `level` (dB, default 0), added to the
// sound's level in finish(): stone, wood and metal have none, so their
// output is unchanged.
// "none": stone on a table under a tablecloth: the cloth soaks up the top
// (tilt -3 dB/octave), stops the ringing sooner (length 0.55), softens the
// contact (2.2) and the whole sound (-4 dB), and drops the pitch a touch
MATERIALS.none = {
  pitch: 0.95,
  tilt: -3,
  length: 0.55,
  contact: 2.2,
  level: -4,
};
// "glass" (planner's numbers, for Craig's ear): a thick glass piece on a
// board: higher (pitch 1.3, above metal's 1.15), brighter (tilt +3 dB/octave,
// above metal's +2), rings a little longer than stone (length 1.15, under
// metal's 1.2), a harder contact than stone (0.7; metal 0.6)
MATERIALS.glass = { pitch: 1.3, tilt: 3, length: 1.15, contact: 0.7 };

// boot/sound.js
// The material a player's piece of `kind` ("flat" | "wall" | "cap") sounds:
// in the 3D view soundMaterial(resolveMaterials(effectiveMaterialSet(ui)),
// player, kind, alphas of ui.theme.colors' playerNflat and playerNspecial);
// "stone" in 2D and 2.5D
export const materialOf = (state, player, (kind = "flat")); // → TEXTURES value
// A landing's kind: landingOf's top piece (isCapstone → "cap", isStanding →
// "wall", else "flat"); a ply landing's from its sound name (cap, capStack,
// smash → "cap"; wall, wallStack → "wall"; else "flat")
```

The landing piece decides, on the board and on a stack alike (what it lands on doesn't change the material, as the spec decided). A flattened wall is the capstone's material. All three callers pass the kind: pieces set down by taps or by the move hotkeys (`game/SELECT_DROP_PIECES`), pieces called back, and a ply's landings. Sounds are made ahead for the materials in use: whenever the set of `materialOf` values for both players' flat, wall and cap changes while sound is on (checked on `ui/SET_UI` and `ui/SET_THEME` mutations, and when sound turns on), `player.prime(material)` for each new one.

- [ ] **Step 1: Record today's sounds.** At the commit this task starts from, run in the page, for every name in `Object.keys(clack.SOUNDS)` and each of stone, wood, metal at seed 3, the spec's `stats` (`[samples, peak, rms, sample 300, sample 1500]`), and write them into the spec as `BEFORE`.
- [ ] **Step 2: Write the failing tests** in `piece-sounds.spec.js`:
  - "stone, wood and metal sound as they did": every `BEFORE` row matches `stats` (samples exact, the rest to 5 digits); "a sound is made in its material" passes untouched (6774, 6363, 7596).
  - "none is the stone sound, muted": for every name at seed 3: `none` has fewer samples than `stone`; its peak over stone's is close to `10 ** (-4 / 20)` (0.63096, 4 digits); its zero-crossings per sample are fewer.
  - "glass rings brighter and a little longer than stone": for every name at seed 3: more samples than stone and fewer than metal; peak equal to stone's (4 digits); more zero-crossings per sample than stone's.
  - "a move in 3D sounds its pieces' material": board view 3d (flags set in the store; no scene needed), global set with `players.sync` false, player 1 flat wood, player 2 flat metal, player 1 cap stone; play `1. a1 e5 2. Cc3`: `history` materials `["metal", "wood", "stone"]` (ply 1 places player 2's flat).
  - "untextured pieces sound none in 3D, stone in 2D and 2.5D": default set, classic; the same moves in 3d → all "none"; in 2d and 2.5d → all "stone".
  - "see-through pieces sound glass in 3D": a saved copy of classic with `player1flat` at alpha `80`: player 1's flat → "glass", its capstone "none" (`player1special` opaque); with `players[1].flat` wood → "wood"; in 2d → "stone".
  - "the face decides": player 1 flat none, flatEdge wood, flatBorder metal: a player 1 flat or wall landing is "none".
  - "a theme's materials sound unless mine are on top": a saved theme whose `materials.all.texture` is "wood" → "wood"; `board3DMaterialsOverTheme` true with the global set at defaults → "none".
  - "pieces set down by taps or hotkeys, or called back, sound their material": in 3d with every flat wood: the existing "a stack spread by taps sounds each piece as it is set down", "a stack move made by hotkeys sounds as the same move by taps" and "a stack move called back sounds its pieces returning" sequences give `history` materials all "wood".
  - "the materials in use are made ahead": in 3d with player 1's flats wood and sound on, `player.ready("flat", "wood")` reaches 2 (poll); then a see-through `player1flat`: `ready("flat", "glass")` reaches 2.
- [ ] **Step 3:** Run: they fail (no `none` or `glass`; every material "stone").
- [ ] **Step 4:** Implement. `usage.md` "Sound": add "In 3D, pieces sound like their material; pieces with no texture land with a softer clack, glass ones with a brighter one."
- [ ] **Step 5:** `piece-sounds.spec.js` passes.
- [ ] **Step 6: Listen.** Play, with a throwaway page or the app on 8083, ten flats and five capstones landing in each of none, stone, wood, metal, glass, on the board and on stacks. Say whether "none" sounds like stone on a tablecloth (a little duller and shorter, not a different object) and whether it is too quiet beside the others, and whether glass reads as glass and not as metal. Do not change their numbers without Craig.
- [ ] **Step 7:** Prettier; commit "Sound each 3D piece's material, and a muted sound for no texture".

---

### Task 8: Quality tiers (changed)

**Files:**

- Create: `src/utils/quality.js`, `tests/e2e/scene-quality.spec.js`
- Modify: `src/scene3d/scene.js` (`quality` option, `setQuality`, `precompile`, `motionIntervals`, `setFillShadowsMoving`, stats), `src/scene3d/materials.js`, `src/scene3d/textures.js` (`OCTAVES` from the tier), `src/scene3d/lights.js` (map sizes per tier), `src/components/board/BoardScene.vue`, `src/components/board/SceneTuning.vue` (readout, switch), `src/store/ui/state.js`, `src/settings/registry.js`, `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md`
- Test: also `tests/e2e/settings-backup.spec.js`, `scene-tuning.spec.js`

**Interfaces:**

- Produces:

```js
// src/utils/quality.js — plain
// Resolution is capped at min(devicePixelRatio, pixelRatio); shadowSize is
// the key lamp's map, the fill lamps' half (never under 256); layers: sheen
// and clearcoat compiled; glass: how see-through pieces are drawn (Task 9:
// "today" as the branch head draws them, "fake", "screen"). Medium is today's
// scene but for glass. Shadows are redrawn in every frame pieces move, at
// every tier: Low's smaller maps are what make those frames cheaper there.
export const QUALITY = {
  low:    { pixelRatio: 1,   octaves: 2, shadowSize: 512,  layers: false, glass: "today" },
  medium: { pixelRatio: 1.5, octaves: 3, shadowSize: 1024, layers: true,  glass: "fake" },
  high:   { pixelRatio: 2,   octaves: 4, shadowSize: 2048, layers: true,  glass: "screen" },
};
// Auto's thresholds. Provisional: Craig's devices decide them (Step 7).
//   slowMs:   a check is slow when the median moving interval is above it
//   keepPace: a check is fast when the 75th percentile is at most keepPace ×
//             the period, the 10th percentile (the display's frame period as
//             this device reaches it) …
//   periodMax: … and the period is at most periodMax (a 60 Hz display or faster)
//   checks:   fast checks in a row before stepping up
//   minIntervals: fewer intervals than this change nothing
export const AUTO = { slowMs: 25, keepPace: 1.2, periodMax: 17.5, checks: 3, minIntervals: 30 };
// The tier in use: board3DQuality unless "auto"; then board3DAutoQuality or "medium"
export function qualityTier(ui)
// One check: "slow" | "fast" | "between" | null (too few intervals)
export function judge(intervals)
// One check of Auto, after a move settles. Pure: takes Auto's state and gives
// the next. `intervals`: ms between frames drawn while pieces moved since the
// last check, the last ≤ 60 (every one of them redrew the shadows).
//   state = { tier, streak, trial, refused }
//     tier:    the tier in use
//     streak:  consecutive fast checks at this tier (0 after any step)
//     trial:   true while `tier` was stepped up to and has not yet held
//     refused: tiers that ran slow on trial this session (never tried again
//              until the page is reloaded)
// Slow: one tier down (stay at low); if `trial`, the tier left joins
//   `refused`; streak 0, trial false.
// Fast: streak + 1; at streak AUTO.checks, when the next tier up exists and
//   is not refused: step up, streak 0, trial true.
// Between: streak 0.
// A check that is not slow ends a trial (trial false): the tier has held.
// `remember` in the result is the tier to store, or null: a tier stepped
// down to is remembered at once; a tier stepped up to only when its trial
// ends without being slow. So the stored tier is always the last that held.
export function autoQuality(state, intervals)
// → { tier, streak, trial, refused, remember, verdict }

// store: ui.board3DQuality "auto" (sync "board3D"); ui.board3DAutoQuality null
//   (UNLISTED, "never": a measurement of this device, never exported)
// registry: ui("board3DQuality", { label: "Quality", control: "select",
//   options: Auto, Low, Medium, High (values auto, low, medium, high),
//   category: "board", section: "scene3d", disabledWhen: not 3D,
//   disabledHint: "settings.requires3D", sync: "board3D" })

// scene.js
createScene(canvas, { quality = "medium", … }) // tests' shadowSize etc. still override
setQuality(tier)      // pixel ratio, shadow maps (disposed and remade), octaves,
                      // layers and glass mode (one recompile); shadows redrawn;
                      // one frame
precompile()          // compiles, in the real scene with its lights
                      // (renderer.compile), every program a piece or surface can
                      // take at this tier: each piece material opaque and
                      // see-through (and from Task 9 its glass variant, far
                      // faces and stand-in), faded, near, inner, see-through
                      // shadow, and the surfaces; with one throwaway mesh per variant
motionIntervals()     // the last ≤ 60 frame intervals (ms) drawn while pieces moved
// Developer's switch, for measuring only (not a setting, not saved, default
// on): off, the fill lamps cast no shadow in frames where pieces move (the
// key lamp still does), and cast again when they settle
setFillShadowsMoving(on)
// stats() gains quality: { tier, pixelRatio, octaves, shadowSize, layers, glass }

// BoardScene.vue: creates the scene with qualityTier(ui); calls precompile()
// before its first render (behind Board.vue's sceneLoading spinner); watches
// qualityTier → setQuality (the spinner shows while it compiles), then gives
// the size again; on `settled`, when board3DQuality is "auto", calls
// autoQualityCheck(scene.motionIntervals()):
autoQualityCheck(intervals) // runs autoQuality on Auto's state, kept on the
                            // component for the session ({ tier: the stored or
                            // medium, streak 0, trial false, refused [] } at
                            // first); applies a changed tier with setQuality
                            // and dispatches SET_UI board3DAutoQuality with
                            // `remember` when it is not null. While on trial
                            // the tier in use can differ from the stored one.
                            // Choosing a tier by hand, then Auto again, starts
                            // from the stored tier with a fresh state.
// SceneTuning.vue (?tune3d): a readout "Quality <tier> · moving median <ms>,
// p75 <ms>, period <ms> · <verdict>" updated on every check (also when the
// tier is chosen by hand), and a switch "Fill shadows while moving"
// (setFillShadowsMoving)
```

- [ ] **Step 1: Write the failing tests.**
  - `scene-quality.spec.js` (plain, `require("../../src/utils/quality.js")`):
    - "the tiers": `QUALITY` and `AUTO` deep-equal the tables above.
    - "the tier in use": `qualityTier({ board3DQuality: "auto", board3DAutoQuality: null })` "medium"; with `board3DAutoQuality: "low"` "low"; `{ board3DQuality: "high", board3DAutoQuality: "low" }` "high".
    - "a check judges whether moving frames keep pace": `judge(Array(30).fill(16.7))` "fast"; `Array(30).fill(8.3)` (120 Hz) "fast"; 27 × 16.7 and 3 × 33.4 "fast" (a few dropped frames); 16 × 16.7 and 14 × 33.4 "between" (p75 is 33.4); `Array(30).fill(20)` "between" (period over 17.5); `Array(30).fill(30)` "slow"; 29 intervals → null.
    - "Auto's step", with `fast = Array(30).fill(16.7)`, `slow = Array(30).fill(30)`, `mid = Array(30).fill(20)` and a fresh state `{ tier: "medium", streak: 0, trial: false, refused: [] }`:
      - slow → tier "low", remember "low"; 29 slow intervals → the state unchanged, remember null; slow at low → tier "low", remember null.
      - fast three times → after the first two tier "medium" with streak 1 then 2 and remember null; after the third tier "high", streak 0, trial true, remember null.
      - fast, fast, mid, fast → still "medium", streak 1 (a middling check resets the streak).
      - from that trial at high: mid → tier "high", trial false, remember "high" (it held); instead slow → tier "medium", refused ["high"], trial false, remember "medium".
      - with refused ["high"] at medium, fast three times → stays "medium", remember null (no flapping).
      - from `{ tier: "low", … }` (a device that had one bad start): fast three times → "medium" on trial; then mid → remember "medium" (it recovers).
      - slow at a held high → tier "medium", refused unchanged ([]), remember "medium".
  - `board-3d-materials.spec.js`:
    - "each tier sets resolution, detail, shadows and glass": for low, medium, high via `board3DQuality`: `stats().quality` deep-equals `{ tier, pixelRatio: Math.min(devicePixelRatio, cap), octaves, shadowSize, layers, glass }`; the key lamp's `shadow.mapSize.x` equals `shadowSize` (read through the scene for tests).
    - "moving frames redraw the shadows at every tier": at each tier, a move that arcs: `shadowFrames` grows by the frames drawn while `moving > 0` (no frame skipped).
    - "the first frames compile every program a piece can need": at each tier, after `ready`, record `stats().programs`; then show a see-through theme (Bubbletron), a faded pile, the inner sides (an opaque-sided see-through flat), every texture in every slot (glass included), sheen and clearcoat at 1: `programs` never grows.
    - "Sheen and clearcoat cost nothing at Low": at low, setting sheen 1 changes no pixel by more than 1 level and `programs` stays.
    - "Auto steps down after slow moves and remembers it": `BoardScene.autoQualityCheck(Array(30).fill(40))` → `board3DAutoQuality` "low" and `stats().quality.tier` "low"; after a reload in 3D, `stats().quality.tier` is "low".
    - "Auto climbs to High and keeps it once it holds": from a fresh profile, `autoQualityCheck(Array(30).fill(16.7))` three times → `stats().quality.tier` "high" while `board3DAutoQuality` is still null; once more with `Array(30).fill(20)` → `board3DAutoQuality` "high"; after a reload in 3D the tier is "high".
    - "a tier that fails its trial is dropped for the session": climb to high as above, then `autoQualityCheck(Array(30).fill(40))` → tier "medium", `board3DAutoQuality` "medium"; three more fast checks leave it at "medium".
    - "the fill lamps' shadows can rest while pieces move": `setFillShadowsMoving(false)`, a move that arcs: in its moving frames the fill lamps' `castShadow` is false and the key lamp's true; after `settled` all cast; with the switch on (default) all cast throughout.
    - "a restored context keeps the materials and the tier": High, wood flats; lose and restore the context (`WEBGL_lose_context`): `stats().quality.tier` "high" and the d3 top's patch mean within 1 level of before.
  - `scene-tuning.spec.js`: with `?tune3d`, after a move settles the readout shows the tier and three numbers; the switch "Fill shadows while moving" is on by default.
  - `settings.spec.js`: the new keys are listed once (existing test). `settings-backup.spec.js`: `ui:board3DQuality` is among the device's own (`DEVICE_IDS`), `ui:board3DAutoQuality` is not in `BACKUP_IDS`.
- [ ] **Step 2:** Run: fail.
- [ ] **Step 3:** Implement. The tier's pixel ratio replaces `createScene`'s `Math.min(devicePixelRatio, 1.5)` default; `PROC_OCTAVES`, `layers` and the glass mode come from the tier (every mode draws as "today" until Task 9). `usage.md` "3D Settings": "**Quality** sets how finely the 3D view is drawn: Auto (the default) adjusts it to how smoothly pieces move on this device; Low, Medium and High fix it. Glass looks most like glass at High." "Backing Up Settings": the device bullet becomes "The board view, the 3D view's zoom, how it is turned, and its Quality."
- [ ] **Step 4:** `scene-quality.spec.js`, `board-3d-materials.spec.js`, `board-3d.spec.js`, `settings.spec.js`, `settings-backup.spec.js`, `scene-tuning.spec.js`, `no-page-errors.spec.js`: pass on the GPU and in software.
- [ ] **Step 5: Look and time.** On the GPU at 1280×800 with CPU throttling 4× (CDP `Emulation.setCPUThrottlingRate`): enter 3D at each tier with wood everywhere; note the time from choosing 3D to `ready`, and the median and p75 frame interval of a 5-ply sequence of moves, at Low also with "Fill shadows while moving" off. Screenshot each tier at `[0, 0.65]`. Judge: Low still looks like the same material, only coarser; entering 3D shows the spinner for the whole compile, with no hitch on the first faded pile or see-through theme afterwards. Report the numbers.
- [ ] **Step 6:** Prettier; commit "Add Low, Medium, High and Auto quality to the 3D view".
- [ ] **Step 7: Real-device numbers (Craig).** Ask Craig to open the preview on the device that showed the shadow flicker (and any phone he uses), with `?tune3d`, at each tier, play a few moves and send the readout (and, at Low, with "Fill shadows while moving" off). From those: set `AUTO.slowMs` so his flicker device steps down from a tier it cannot hold, and say whether Low should drop the fill lamps' shadows while moving (that becomes a tier field only on his yes). Until then `AUTO` stays provisional; record its state in the report.

---

### Task 9: Glass at Medium and High (new)

**Files:**

- Create: `src/scene3d/glass.js`, `tests/e2e/board-3d-glass.spec.js`
- Modify: `src/scene3d/materials.js` (glass variants share the piece material's uniforms), `src/scene3d/scene.js` (glass in the main pass, stand-ins, the frame copy, `precompile`, stats), `src/scene3d/contact.js` (lighter contact under glass), `src/scene3d/tuning.js`, `src/components/board/SceneTuning.vue` (`glassReflection`), `tests/e2e/board-3d.spec.js` (see-through tests pinned to a tier)

**Interfaces:**

- Consumes: `pieceLooks` (`glass`, `frost` per surface), `lowFrost` (Task 3); `packMaterial` (Task 3); `QUALITY[tier].glass`, `setQuality`, `precompile` (Task 8).
- Produces:

```js
// glass.js — follows the spike (712d470b: materials.js GLASS_HEAD,
// GLASS_COMPOSE, glassBackMaterial; scene.js applyGlass, copyFrame); no
// transmission, no URL options, no bench
export const GLASS_IOR = 1.5;
export const GLASS_ROUGHNESS = 0.06, GLASS_FROST_ROUGHNESS = 0.45; // + 0.45 × frost
export const GLASS_SPECULAR = 0.5;     // specularIntensity of glass (pieces 0.2)
export const GLASS_SHADOW = 0.6;       // shadow and contact shade under glass, × today's
export const GLASS_BLUR = 0.02;        // High: frost 1 blurs over 2% of the buffer's height
export const GLASS_REFLECTION;         // the environment's reflection on glass, × three's:
                                       // the value Step 4 settles (tuning value
                                       // glassReflection, TUNING_DEFAULTS)
// The glass variant of a piece material ("fake" | "screen"): three's PHYSICAL
// defines kept, GLASS_FAKE or GLASS_SCREEN defined, the piece material's
// uniforms shared, premultiplied output as the spike's GLASS_COMPOSE
export function glassMaterial(material, mode)
// Its far inner faces (BackSide twin, renderOrder 0.85): a faint tinted sheet
// and a soft reflection; a fragment of an opaque surface is discarded (the
// inner-sides mesh draws those, as today)
export function glassBackMaterial(material, mode)
// The depth-only stand-in a glass mesh leaves in the front pass (renderOrder
// −1, colorWrite off, the same geometry and instances)
export function glassStandIn(mesh)
// High: the frame copied once per frame before the glass (a hook at
// renderOrder 0.92 calling copyFramebufferToTexture), RGBA8 at the drawing
// buffer's size, mipmapped only while a shown glass surface has frost > 0;
// made when glass first shows, disposed on leaving High, on dispose and on
// context loss (remade on restore)
export function createFrameCopy(renderer) // → { hook, texture, bytes(), dispose() }

// scene.js
// stats() gains glass: { mode: "today" | "fake" | "screen", meshes (glass
// meshes shown), copyBytes (0 without a copy) }
```

Glass, decided:

- **Which meshes:** a piece mesh is glass when any of its surfaces is (`pieceLooks(…).glass`), the same meshes that are see-through today. Opaque surfaces of a glass mesh draw opaque (T = 0). Faded pieces are drawn as today's faded pieces at every tier (front pass, 1.4/1.5), from the alpha `pieceLooks` gives; mini pieces are glass like any piece.
- **Low (`today`):** exactly the branch head's see-through drawing, plus `lowFrost`. No new programs, passes or memory.
- **Medium (`fake`):** the spike's fake glass: Schlick Fresnel at `GLASS_IOR`; the path through the piece traced in its own frame (box for flats and walls, cylinder for capstones, orthographic handled); `T = (1 − alpha)^(L / L0)` with L0 the thickness the alpha means (a flat face-on, a capstone's height), L/L0 clamped to 0.6..6; highlights and reflections not dimmed by alpha; far inner faces; roughness `GLASS_ROUGHNESS + GLASS_FROST_ROUGHNESS × frost`; frost raises the cover by 0.5 × frost and whitens by 0.2 × frost × (1 − alpha) in the shader (`lowFrost` is not applied). No refraction: what is behind is blended, not bent.
- **High (`screen`):** Medium plus the frame copy: the refracted ray (1/ior) walked the traced path, the exit point projected and the copy sampled there (sRGB-decoded, clamped at the screen's edges), output opaque; frost samples the copy at lod `log2(max(1, frost × GLASS_BLUR × height px))`. Through glass shows what the main pass drew before it: board, opaque pieces, contact shades, marks, other glass pieces' far faces; not their near faces, faded pieces or counts (accepted, as the spike found).
- **Where glass is drawn (Medium, High):** in the main pass, with `glassStandIn` in the front pass, so pieces behind glass stay hidden in front and the main pass shows through the hole. **Known change:** the DOM between the two canvases (the board's header, player bars, move number, coordinates) now draws over glass pieces where they overlap it (a tall stack on the far row when tilted, a piece arcing over the header, the whole board while it turns); opaque and faded pieces are unchanged, and Low keeps today's order. The last move's outline stays in the front pass at 1.2; the stand-in's depth hides its far side behind a glass piece, as the near pre-pass does today.
- **Shadows:** under glass, the dithered see-through shadow and the contact shade are `GLASS_SHADOW` × today's, untinted (the shadow maps are depth only; a tinted shadow is not built). Low keeps today's.
- **Readable colour:** the environment's near-white flare on the nearest glass flat must not hide its colour: glass's environment reflection is scaled by `GLASS_REFLECTION`, settled in Step 4 so that "the nearest glass flat keeps its colour" and the top-view parity pass.
- **Budgets** (the spike's, RTX 3090, all pieces glass): GPU per frame today 0.62-0.94 ms, fake 1.16-1.31, screen 1.10-1.49; software desk 1095 / 1395 / 1340 ms. New programs on first use: Medium +4, High +5, compiled by `precompile()` behind the spinner (about 100 ms on the 3090, 136-178 ms at a phone load, +1.3-1.7 s in software). Calls with every piece glass: 29 → 41 (Medium), 42 (High). High's copy: 4 B/px, +1/3 with mips: with High's pixel ratio cap of 2 and the spike's loads, 1280×800 at DSF 1 (buffer 1280×582) about 3.0 MB (4.0 with mips), 412×915 at DSF 2.625 (buffer about 824×1393) about 4.6 MB (6.1), 1920×1080 at DSF 2 (buffer about 3840×1724) about 26.5 MB (35); nothing without glass shown.

- [ ] **Step 1: Write the failing tests** in `board-3d-glass.spec.js` (`useWebGLArgs(test)`, 180 s, skip without WebGL; full quality; `GLASS = ` a saved copy of classic with `player1flat`, `player2flat`, `player1special`, `player2special` at alpha `80`, as the spike's S1):
  - "glass draws by tier": GLASS on the spike's 6×6 position (NOTES.md "Position"): at low, `stats().glass` `{ mode: "today", copyBytes: 0 }` and `calls` equal the branch head's (record it at the parent commit); at medium `mode` "fake", `calls` grow by 2 per glass mesh shown over Low's; at high `mode` "screen", `copyBytes` 4 × the drawing buffer's pixels (× 4/3 once a slot has frost 0.5), and 0 after switching to classic.
  - "from straight above, glass is the 2D board's colour at every tier": Task 5's parity test (Bubbletron, d3) at low, medium and high, the 3D side against the composite.
  - "a see-through border shows the fill at every tier": Task 3's border test at medium and high.
  - "frost blurs what is behind at High, and only whitens at Medium and Low": a glass flat (`players[1].flat` glass opacity 0.3) on c3 of aer (checkered), seen at `[0, 0.65]` so a square edge lies behind it: the `sd` of the patch over the edge, frost 1 against frost 0: at high lower by ≥ 2 levels; at medium and low within 1 level; the patch's mean at frost 1 lighter than at frost 0 by ≥ 3 levels at every tier.
  - "the nearest glass flat keeps its colour": GLASS, the spike's position at `[0, 0.65]`, 1280×800, medium and high: over the top of the flat on d1 (half 0.2), the mean is nearer (in linear light) to `player1flat` laid over its square than to white, and fewer than 20% of its pixels are above 245 in every channel.
  - "shadows under glass are lighter, not tinted": classic and GLASS, a lone capstone on c3, medium: how much its shadow (a spot 0.3 beyond it, away from the key lamp) darkens the square is 0.6 ± 0.1 of the opaque capstone's, and its colour's channel ratios equal the square's within 2 levels; at low, as today's see-through shadow.
  - "glass lies under the interface at Medium and High, over it at Low": GLASS, the front canvas (its 2D context's `getImageData`) at a glass flat's centre: alpha > 0 at low, 0 at medium and high; at an opaque piece's centre (classic) > 0 at every tier.
  - "the outline is the same round glass": GLASS at medium, after `1. a1`: `stats().outlines` equals classic's, and the outline's pixels round a1 differ from the square behind by ≥ 6 levels, as the outline tests read them.
  - "faded and mini glass pieces": GLASS, `[Size "5"]` with an 8-stack, medium: `stats().faded` > 0 and the faded pieces lie in the front canvas (alpha > 0 there); `board3DBuried` "mini": the mini pieces count in `stats().glass.meshes`.
  - "a slot turned to glass mid-move keeps the move and compiles nothing": medium, classic, `setTimeScale(0.25)`, a move that arcs; set `players[1].flat` to glass while `moving > 0`: the move ends with `snapshot().pieces` equal to a run without the change; `programs` unchanged.
  - "a restored context keeps glass": high, GLASS with frost 0.5; lose and restore the context: `stats().glass.mode` "screen", `copyBytes` as before, the d3 patch within 1 level of before.
  - `board-3d.spec.js`: the existing see-through tests that read today's drawing ("a see-through piece shows the board through its fill" and those of the near pre-pass, inner sides and see-through shadow) set `board3DQuality` "low" before they look; the top-view ones also run at medium and high (above).
- [ ] **Step 2:** Run: they fail (every tier draws today's).
- [ ] **Step 3:** Implement from the spike, without its URL options, bench, transmission path or debug branches. Every `.replace` of a three.js chunk throws if the chunk is missing.
- [ ] **Step 4: Settle `GLASS_REFLECTION`.** With `?tune3d`'s `glassReflection` slider on the spike's position and GLASS, take the largest value at which "the nearest glass flat keeps its colour" and the parity test pass on the GPU; write it into `TUNING_DEFAULTS` and `GLASS_REFLECTION` with a comment saying how it was found. If none passes, report the measurements instead of loosening the tests.
- [ ] **Step 5:** `board-3d-glass.spec.js`, `board-3d.spec.js`, `board-3d-materials.spec.js`, `board-3d-play.spec.js`, `board-3d-vertical.spec.js`, `scene-tuning.spec.js`: pass on the GPU and in software.
- [ ] **Step 6: Look and time.** Sheets at 2× DSF like the spike's (`sheet-frost0.png`, `closeups-S1.png`, `flight-S1.png` in `.superpowers/shots/glass/`): GLASS, Bubbletron and the spike's S3 at each tier, frost 0 and 0.6; a piece arcing over the header and a board turn (slow motion), in the vertical layout too. Judge against the spike's: Medium reads as glass; High's frost blurs; the nearest flat's colour reads; the DOM over glass reads as acceptable where it happens. Time entering 3D at each tier with GLASS (to `ready`) and a 5-ply move sequence's median and p75 interval on the GPU and with 4× CPU throttling. Report the numbers beside the spike's.
- [ ] **Step 7:** Prettier; commit "Draw see-through pieces as glass at Medium and High quality".

---

### Task 10: The materials editor in Settings (changed: glass, docs, sync)

**Files:**

- Create: `src/components/settings/MaterialEditor.vue`, `src/components/settings/SettingMaterials.vue`, `src/dialogs/MaterialsConfig.vue`, `tests/e2e/materials-editor.spec.js`
- Modify: `src/router/routes.js` (`materials`, path `/materials`), `src/settings/registry.js` (rows), `src/components/settings/SettingRow.vue` (registers `SettingMaterials`), `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md`

**Interfaces:**

- Consumes: Task 2's edits (`setSlot`, `setSync`, `copyPlayer`, `slotSource`, `resolveMaterials`, `slotLook`, `hasMaterials`, `normalizeMaterialSet`, `SURFACE_TEXTURES`), `qualityTier` (Task 8).
- Produces:

```js
// MaterialEditor.vue — edits one MaterialSet; never touches the store itself
props: { value: Object /* MaterialSet */, dark: Boolean,
  colors: Object /* the theme's colours, for glass's starting opacity and captions */ }
emits: input(MaterialSet)  // a new set on every change (the edits are pure)
// registry
ui("board3DMaterials", { label: "Materials", control: "component",
  component: "SettingMaterials", category: "board", section: "scene3d",
  keywords: ["texture", "wood", "stone", "metal", "glass", "frost", "sheen", "clearcoat"],
  sync: "always" })
ui("board3DMaterialsOverTheme", { label: "Use My Materials Over the Theme's",
  dependsOn: "ui:board3DMaterials", category: "board", section: "scene3d",
  sync: "always" })   // both removed from UNLISTED
```

The editor, decided:

- **Slot picker:** a dropdown of every slot, grouped: Everything; Pieces (or Player 1 and Player 2 when not in sync): Flats, Flat Edges, Flat Borders, Capstones, Capstone Borders; Board: Board, Light Squares, Dark Squares, Rings, Unplayed Pieces; Frame; Table. Each option's caption is its `slotSource`: "Own material", "Uses Flats", "Uses Everything", "Default", or for Rings "Uses each square's". A piece slot at "Default" whose colour (in `colors`) is see-through says "Default: glass".
- **Players:** a toggle row "Same Materials for Both Players" (`setSync`); while off, two buttons "Copy Player 1 to Player 2" and "Copy Player 2 to Player 1" (`copyPlayer`), each with a `<hint>`.
- **Fields:** setting rows (`SettingRow` through `configScope` with local entries `material:texture`, `material:pattern`, …) for the chosen slot's resolved material. Texture: None, Stone, Wood, Brushed Metal, Glass for Everything and piece slots; without Glass for the board's slots, Frame and Table (`SURFACE_TEXTURES`). Everything's Glass has the hint "Glass applies to pieces; the board, frame and table stay untextured". Under Glass: Opacity and Frost (sliders 0-1 step 0.05), nothing else. Under the other textures: Pattern, Uniqueness, Roughness, Metalness, Sheen, Clearcoat, Bump (sliders 0-1 step 0.05). Pattern, Uniqueness and Bump are disabled under texture None (hint "Needs a texture"); Sheen and Clearcoat under the Low tier (hint "Not drawn at Low quality"); Frost on a border slot (hint "A border takes the frost of the piece under it"). Where a slot's Opacity differs from its colour's alpha, a caption under Opacity: "2D and 2.5D show the theme's own opacity".
- **Adding and removing an override:** editing any field of a slot that isn't its own makes it its own (`setSlot` with the resolved material and the change). An own slot shows a button "Use ⟨its source⟩" (e.g. "Use Flats", "Use Everything", "Use Default") that clears it (`setSlot(…, null)`). Choosing Brushed Metal for a slot whose metalness and roughness are its defaults sets metalness 1 and roughness 0.35. Choosing Glass sets Opacity to the slot's colour's alpha when that is below 1 (player 1's colour while in sync; `playerNflat` for Flats, `playerNspecial` for Flat Edges and Capstones, `playerNborder` for borders), else 0.5; Everything starts at 0.5. Choosing any other texture from Glass makes the slot opaque (the model's rule; nothing to set).
- **SettingMaterials row:** "Edit Materials" (opens `/materials`) and "Copy the Theme's Materials" (enabled when the current theme `hasMaterials`; sets `board3DMaterials` to a normalised copy). Under it the switch row. A caption under the row says "The theme's materials are shown" while the theme's set is the effective one, and "Materials show in the 3D view" outside 3D.
- **MaterialsConfig dialog:** a `small-dialog` like `ThemeConfig` (the same hold-to-see-through header button), with `MaterialEditor` bound to `ui.board3DMaterials` and `colors` the current theme's; each `input` dispatches `ui/SET_UI ["board3DMaterials", set]`, throttled to 50 ms: the board behind is the live preview. A Reset button sets `emptyMaterialSet()` after a confirm.
- **Docs:** `usage.md` "3D Settings" gains "**Materials** opens the materials editor (see Materials)" and "**Use My Materials Over the Theme's** shows your materials even with a theme that has its own"; a new "### Materials" after "3D Settings": the slots and how they inherit, the textures and their numbers, glass (a see-through theme colour is glass unless the part has a material of its own; Glass's Opacity overrides the colour's in 3D, while 2D and 2.5D keep the theme's; Frost; how it looks at each Quality), copying between players and from the theme.

i18n, alphabetical in place: top level "Copy Player 1 to Player 2", "Copy Player 2 to Player 1", "Copy the Theme's Materials", "Edit Materials", "Materials", "Same Materials for Both Players", "Use My Materials Over the Theme's"; a new category `materials`: `board`, `board1` ("Light Squares"), `board2` ("Dark Squares"), `cap` ("Capstones"), `capBorder` ("Capstone Borders"), `default` ("Default"), `defaultGlass` ("Default: glass"), `everything` ("Everything"), `fields` { `bump`, `clearcoat`, `frost`, `metalness`, `opacity`, `pattern`, `roughness`, `sheen`, `texture`, `uniqueness` }, `flat` ("Flats"), `flatBorder` ("Flat Borders"), `flatEdge` ("Flat Edges"), `frame`, `own` ("Own material"), `panel` ("Unplayed Pieces"), `player` ("Player {n}"), `rings`, `squares` ("Uses each square's"), `table`, `textures` { `glass`: "Glass", `metal`: "Brushed Metal", `none`: "None", `stone`: "Stone", `wood`: "Wood" }, `use` ("Use {name}"), `uses` ("Uses {name}"); `hint`: `borderFrost`, `glassForPieces`, `materialNeedsTexture`, `materialsFromTheme`, `materialsIn3D`, `notAtLowQuality`, `opacityIn2D`.

- [ ] **Step 1: Write the failing tests** in `materials-editor.spec.js` (no WebGL except the last):
  - "editing an inherited slot makes it its own": open `/materials`, choose Flats, set Texture to Wood: `board3DMaterials.players[1].flat` is `{ texture: "wood", roughness: 0.5, … }` (the defaults otherwise), `all` null; Flats' caption reads "Own material"; Flat Edges' reads "Uses Flats".
  - "Use … clears an override": then press "Use Default": `players[1].flat` null.
  - "Everything reaches what has no material of its own": on Everything set Texture Stone: `ui/materials` getter's `board1`, `frame`, `pieces[2].cap` textures are "stone"; Flats (own wood from before, if kept) stays wood.
  - "glass shows only its own fields": on Flats choose Glass: the rows are Texture, Opacity, Frost; Opacity reads 0.5 with classic; with a saved theme whose `player1flat` has alpha `4d` (0.3): 0.3; choosing Wood again: the Pattern … Bump rows are back and `slotLook` of the resolved flat at that alpha is opaque.
  - "glass is offered only where it can be": the Texture options for Light Squares, Frame and Table have no Glass; Everything's has it, with its hint.
  - "a border's glass takes its piece's frost": on Flat Borders choose Glass: Frost is disabled with its hint.
  - "the players can share, copy, or differ": turn "Same Materials for Both Players" off: player 2's slots deep-equal player 1's; set player 2's Flats metal; "Copy Player 2 to Player 1": player 1's Flats metal.
  - "a field that needs a texture is off without one": with texture None, the Pattern, Uniqueness and Bump rows are disabled; with Wood, enabled. At Low quality, Sheen and Clearcoat rows are disabled.
  - "Brushed Metal suggests metal": on a default slot choose Brushed Metal: metalness 1, roughness 0.35; on a slot with roughness 0.7 set first: roughness stays 0.7.
  - "Copy the Theme's Materials": disabled with classic; with a saved theme carrying `materials.all.texture "wood"` chosen: enabled, and pressing it makes `board3DMaterials.all.texture` "wood".
  - "the switch chooses whose materials show": that theme chosen, global all metal: getter `board1.texture` "wood"; switch on: "metal".
  - "the 3D section shows the rows": Settings → Board → 3D lists Materials, Use My Materials Over the Theme's, Stacking, Quality, in that order after the existing rows.
  - `settings-backup.spec.js`, "a backup carries 3D preferences, not the device's view": also carries `ui:board3DMaterials` and `ui:board3DMaterialsOverTheme`.
  - "editing draws the board live" (WebGL; skip without): in 3D with `/materials` open, set Everything's metalness to 1: `stats().frames` grows, `shadowFrames` and `programs` don't.
- [ ] **Step 2:** Run: fail.
- [ ] **Step 3:** Implement, with the docs.
- [ ] **Step 4:** `materials-editor.spec.js`, `settings.spec.js`, `settings-backup.spec.js`, `settings-mobile-back.spec.js`: pass.
- [ ] **Step 5: Look.** Screenshots at 1280×800 and 390×844 (the vertical layout): Settings › Board › 3D; the Materials dialog with Flats chosen, with Glass chosen, with sync off showing the copy buttons, and with Rings chosen; the dialog held see-through over a wood board and over a glass one. Judge: the slot list is readable on a phone, captions fit, and it is clear which slots have their own material.
- [ ] **Step 6:** Prettier; commit "Edit the 3D materials in Settings, for everything or part by part".

---

### Task 11: A theme's own materials (changed: glass is a texture)

**Files:**

- Modify: `src/dialogs/ThemeConfig.vue`, `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md` ("Themes")
- Test: `tests/e2e/theme-import.spec.js`, `tests/e2e/materials-editor.spec.js`

**Interfaces:**

- Consumes: `MaterialEditor` (Task 10), `emptyMaterialSet`, `hasMaterials`, `normalizeMaterialSet` (Task 2), `parseImportedTheme`'s normalising (Task 2).
- Produces: in `ThemeConfig`, an expansion item "3D Materials" (group "theme", icon as the 3D section's) holding `MaterialEditor` bound to `theme.materials` (an `emptyMaterialSet()` until the first edit) with `colors` the edited theme's, and two buttons: "Use My Materials" (sets `theme.materials` to a normalised copy of `ui.board3DMaterials`) and "Remove Materials" (deletes `theme.materials`; disabled without them). Every change calls the editor's existing `preview()`. `importTheme` (loading code into the editor) normalises `materials` as `parseImportedTheme` does. Save, Share and Reset need no change: they carry the whole theme. New strings: top level "3D Materials", "Remove Materials", "Use My Materials". `usage.md` "Themes": a custom theme can carry 3D materials, shared in its code; "Use My Materials Over the Theme's" decides which show.

- [ ] **Step 1: Write the failing tests.**
  - `theme-import.spec.js`, "a theme's materials go out in its code and come back": a saved theme with `materials.players[1].flat` `{ texture: "glass", opacity: 0.3, frost: 0.6 }`; `themeForExport` of it has the same `materials`; `IMPORT_THEME` of that JSON gives a theme whose `materials` deep-equal the original's.
  - `theme-import.spec.js`, "importing a theme repairs its materials": `IMPORT_THEME` with `materials: { all: { texture: "plastic", roughness: 3 }, extra: 1 }` → `all` `{ texture: "none", roughness: 1, … }`, no `extra`; with `materials: 7` → no `materials`.
  - `theme-import.spec.js`, "image export leaves materials out": `themeForExport(theme, true)` has no `materials`.
  - `materials-editor.spec.js`, "a theme saved with materials keeps them": open `/theme`, rename to "Woody", open 3D Materials, set Everything to Wood, Save: `state.ui.themes[0].materials.all.texture` "wood"; the getter shows wood.
  - "Use My Materials and Remove Materials": with global flats metal, "Use My Materials" makes the edited theme's `materials` deep-equal the global set; "Remove Materials" deletes it; Cancel restores the theme as saved (the existing `restore`).
  - "built-in themes have no materials": every `THEMES` entry `hasMaterials` false.
- [ ] **Step 2:** Run: the editor tests fail; the import tests pass already from Task 2 except the repair through `IMPORT_THEME` if it differs: note which.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `theme-import.spec.js`, `materials-editor.spec.js`, `embed-api-theme.spec.js` (needs :8081; if it is down, say so and run its theme-parsing tests only): pass.
- [ ] **Step 5: Look.** Screenshot the theme editor with 3D Materials open on a phone width (390×844) and at 1280×800, held see-through over a 3D board in that theme. Judge: the editor fits the theme dialog's 320 px; it is clear these are the theme's, not the global ones.
- [ ] **Step 6:** Prettier; commit "Save 3D materials with a theme, and copy them to or from mine".

---

### After the last task

- [ ] Full suite on the GPU: `WEBGL_ARGS="--use-angle=gl" npx playwright test -c playwright.worktree.config.js --trace off`; then `board-3d*.spec.js`, `scene-*.spec.js`, `materials-*.spec.js`, `piece-sounds.spec.js` in software. Known failures not ours: `playtak-resync`, `playtak-undo`, and the specs that need :8081 (`playtak-smash`, `embed-api-theme`) when Craig's server is down.
- [ ] Report Task 8 Step 7's state (Craig's device numbers in, `AUTO` settled, or still provisional), and the Listen step's verdicts on "none" and "glass".

## Proposed changelog wording (for Craig to approve; implementers write none)

The 3D board is not released yet (`changelog/unreleased/board-views.json` describes it), so its new abilities are lines added to that file and its own lamp fixes need none. The wording change is released app-wide and gets its own file.

`changelog/unreleased/board-views.json`, added lines (`bump` stays `minor`):

- added: "Give the 3D board a material: stone, wood or brushed metal in your theme's colours, with how strong the pattern is, how much each piece differs, roughness, metalness, sheen, clearcoat and bump."
- added: "Glass pieces: a see-through theme colour is drawn as glass in 3D, or choose Glass for any piece, with its own opacity and frost."
- added: "Set one material for everything, then give flats, capstones, their edges and borders, light or dark squares, rings, the unplayed pieces, the frame or the table their own. Keep both players alike, or copy one to the other."
- added: "Save materials with a custom theme and share them in its code; choose whether a theme's materials or your own are shown."
- added: "In 3D, pieces sound like their material; pieces with no texture land with a softer, muffled clack, and glass with a brighter one."
- added: "Stacking setting: 3D pieces can sit a little askew on each other, as if placed by hand."
- added: "Quality setting for the 3D view: Auto, Low, Medium or High. Glass refracts and frosts at High."

`changelog/unreleased/piece-wording.json` (`bump` `patch`):

- changed: "The app now says piece where it said stone: Player 1 Flat, Piece Border Width, Disable Piece Cycling."

## Planner's calls

Marked **[confirmed]** or **[overruled]** where Craig has ruled since the first draft, **[new]** or **[changed]** where this revision decided.

- **A material is whole, not per field:** a slot's own material replaces everything it inherits; field-by-field inheritance would make "what am I editing" unclear when parents differ.
- **Inheritance:** flat edges and flat borders take the flats', capstone borders the capstones', light and dark squares and the unplayed pieces the board's, and every top slot Everything's, then today's defaults; rings left empty keep each square's own.
- **Walls take the flats' slots, a capstone is one material all over** (plus its border), matching how colours already map.
- **One material per square:** a styled board's ground and shape share their square's material, light squares (and every square of an unchecked board) `board1`, dark squares of a checkered theme `board2`; rings replace it outright, with no blend of materials.
- **[changed] Global set in `ui.board3DMaterials`, a personal setting (`always`)**, carried by backups with the switch and Stacking (first draft: `board3D`, which backups treat as the device's).
- **A theme carries an optional `materials` field**, normalised on import; today's and older apps keep it and ignore it, because they already carry unknown theme fields through import, editing, saving and sharing; image export drops it.
- **Precedence is whole-set:** the theme's materials show when it has any, unless "Use My Materials Over the Theme's" is on; mixing slot by slot across two sets would be hard to read.
- **Editor in both places, one component:** a `/materials` dialog from Settings › 3D (room for the editor, see-through preview like the theme editor) and a "3D Materials" section in the theme editor.
- **Overrides are made by editing** an inherited slot and removed with "Use ⟨source⟩", so there is no separate add step.
- **Sync off copies player 1's slots to player 2** so nothing changes on screen at the moment of the switch.
- **Brushed Metal suggests metalness 1 and roughness 0.35** when those are still at their defaults; brushed plastic in the theme colour is not what anyone choosing "metal" expects.
- **Uniqueness moves the pattern only, never the tone,** so every single piece stays its theme colour from above.
- **Pattern amplitude is capped by headroom** (`1/max(c) − 1`), so nothing clips and the mean holds.
- **[confirmed] Glass is automatic for see-through colours**, in the form Craig gave: unset slot + see-through colour = glass at the colour's alpha; Glass's Opacity overrides; any other texture is opaque.
- **[new] "Unset" means unset all the way to the defaults (`auto`):** a slot that inherits Wood from Everything is wood, and an explicit None is opaque, so that switching a slot from Glass to anything, None included, makes it opaque as Craig asked.
- **[new] Glass is for pieces only:** the board's slots, Frame and Table don't offer it, and a Glass Everything leaves them untextured; a glass board would show the table, which nobody asked for.
- **[new] Glass's fields are Opacity and Frost only:** roughness comes from Frost (0.06 + 0.45 × frost), metalness, sheen and clearcoat are 0, and glass has no pattern, uniqueness or bump; each of those would fight the glass look or the colour from above.
- **[new] A glass border is the border colour laid at its Opacity over the fill**, never a window to the board (as today); its Frost is its piece's.
- **[new] Two-toned glass:** each surface of a piece is glass or opaque on its own (face, edge, rim); a glass mesh draws its opaque surfaces opaque, and today's inner-sides mesh still shows opaque edges through glass faces.
- **[new] Faded buried pieces stay as today's faded pieces at every tier**, faded from the glass alpha; mini pieces are glass like any piece.
- **[new] Frost at Low** whitens and thickens the colour by uniforms only (`lowFrost`), the same amounts the Medium shader uses, so Frost does something at every tier without new programs.
- **[new] Choosing Glass starts Opacity at the slot's colour's alpha** when that is see-through, else 0.5, so choosing Glass on a see-through theme changes nothing at first.
- **[new] Glass sound = stone with pitch 1.3, tilt +3 dB/oct, length 1.15, contact 0.7**: higher and brighter than metal, rings a little longer than stone but shorter than metal, a hard onset. By ear to be confirmed (Task 7 Step 6).
- **[confirmed] The sound:** the landing piece's face slot decides (flats and walls the flats', capstones and flattening the capstone's), on board and stack alike; untextured pieces play "none" in 3D (Craig, 2026-11-15). 2D and 2.5D stay stone for now (open question below).
- **"None" sound = stone with pitch 0.95, tilt −3 dB/oct, length 0.55, contact 2.2, level −4 dB:** duller, shorter, softer onset and quieter, the cloth's effects, by ear to be confirmed (Task 7 Step 6).
- **[new] The sound tests record today's values first** (`BEFORE`), since dev removed the golden-value tests rather than re-pinning them.
- **Shader:** one piece material per player and kind as today; the texture is a uniform, three slots per material in `uMatA`/`uMatB` arrays; only the board needs a per-instance slot (`aSquare`), pieces need only a seed (`aPiece`); so draw calls don't change and materials never compile.
- **Sheen and clearcoat are three.js's own layers** on the existing `MeshPhysicalMaterial`, switched on per tier and set per fragment after `lights_physical_fragment`; at 0 they are exactly today's output.
- **[changed] Program bound:** fixed by the tier: Low 10 (pieces: box opaque, see-through, faded, inner; capstone opaque, see-through, faded; surfaces: instanced squares, plain surfaces, table), Medium about 14 (+ glass box and capstone and their far faces), High about 15 (+ the screen variant), as the spike counted; the tests pin what `precompile()` reaches, not these numbers.
- **[confirmed] Glass by tier:** Low today's drawing, Medium fake, High screen; three's transmission in no tier (Craig accepted the spike's recommendation, 2026-11-15).
- **[new] At Medium and High glass is drawn under the interface:** the DOM header and coordinates draw over glass pieces where they overlap; accepted as the price of drawing glass where the board's colour is, and Low keeps today's order.
- **[new] Glass's environment reflection is scaled down** (`GLASS_REFLECTION`, settled by test) rather than changing the room, so the nearest flat keeps its colour and the parity test holds.
- **[changed] Tiers:** Low 1×, 2 octaves, 512 shadow maps, no sheen or clearcoat, today's glass; Medium 1.5×, 3, 1024, layers on, fake glass; High 2×, 4, 2048, layers on, screen glass. Auto starts at Medium (or the tier it last remembered); steps down when the moving frames' median passes 25 ms; steps up after three checks in a row that keep pace with the display (p75 within 1.2 × the frame period, period at most 17.5 ms), on trial: a tier that runs slow on trial is dropped for the session, one that holds is remembered. So Auto can reach High, recovers from a bad first impression, and cannot flap. (Craig asked for the trial in place of a one-shot step up, 2026-11-15 [confirmed]; the "keeps pace" test replaces "median under 12 ms", which a 60 Hz display never shows.) The thresholds are provisional until Craig's device numbers (Task 8 Step 7).
- **[new] Shadows in every moving frame at every tier** (the governor stays removed, 2026-11-17 ruling); Low's 512/256 maps are the mitigation; dropping the fill lamps' shadows while pieces move is only a developer's switch to measure.
- **[changed] Quality is the device's (`board3D`)**: carried in a backup but only filled in where the importing device hasn't chosen; Auto's remembered tier is never exported (`never`): it measures this device.
- **The lamp lift is cured by soft lamps, not by changing materials:** the lamps widen every specular lobe (α + 0.25 at the middle), as an area light would, which keeps every default material at today's numbers.
- **Fill lamps' shadow near planes** are each set to clear the key lamp's ceiling over the hole, at the key lamp's turn `raise` too, so no lamp loses a tall stack's or a flying piece's shadow before the key lamp does.
- **Stacking:** at most 0.03 squares off and 4° turned, played pieces only (the reserve's flats are 0.5 apart on a 3×3 and would touch), seeded by the piece's id; a piece reaches at most 0.297 from its square's centre, leaving 0.40 to its neighbour; arcs, slides, flips and the turn lift clear the extra 0.047; default 0.
- **Stacking is a 3D setting, not part of a material:** it is how pieces are placed, not what they are made of.
- **[changed] The see-through parity test** compares the 3D side with the theme composite on both renderers and the 2D pixel only on the GPU, where software rendering draws 2D's see-through flat differently (41,48,87 vs 35,40,73).
- **Changelog:** new 3D abilities are lines in the unreleased `board-views.json`; the wording change is its own patch entry.

## Open questions for the user

- **2D and 2.5D's default sound:** keep the measured stone sound (as planned), or play "none" for untextured pieces there too, as 3D does?
- **Glass Opacity and 2D:** the slider overrides the colour's alpha in 3D only, so 2D and 2.5D still show the theme's own opacity. Should it instead write the theme colour's alpha (then 2D matches, but a global setting would edit a theme, and Opacity could not differ between slots that share a colour)?
- **Explicit None on a see-through colour is opaque:** that follows from "switching from glass makes it opaque", but means a theme's see-through flats turn opaque the moment someone sets Flats to None. Is that what you want, or should None behave like "unset"?
- **Glass for the board, frame and table:** not offered (see Planner's calls). Wanted?
- **The glass and "none" sounds' numbers**, by ear (Task 7 Step 6).
- **The DOM over glass at Medium and High** (header, coordinates over a glass piece that overlaps them): acceptable as planned, or should glass pieces that reach the header fall back to Low's drawing?
- **Auto's thresholds and Low's fill shadows:** need the `?tune3d` readout from the device that showed the shadow flicker (Task 8 Step 7). Asked before (on-device bench) and not yet answered.
- **Quality in a backup:** the device's (filled in only where unset) as planned, or never exported at all?
