# Static 3D Board Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Choosing the 3D view shows a lit, shadowed WebGL board that displays any position in the current theme's colors, laid out as the 2D board and tilted as the 2.5D board; wherever it can't run, the 2.5D board shows instead.

**Architecture:** three.js and everything that uses it live in one lazy chunk, `scene3d`, reached through a single loader, `Vue.prototype.$scene3d`. Inside it, layout, camera and theme translation are plain functions with no GPU in them; `createScene` wraps three.js behind a handful of setters; `BoardScene.vue` reads Vuex and feeds the setters. `Board.vue` puts the canvas under `.board-container`, which keeps its grid, its header and its CSS transform; the camera is the inverse of that element's computed transform, so the DOM above the canvas and the scene below it cannot drift apart.

**Tech Stack:** Vue 2.6, Quasar 1, Vuex 3, webpack 4, three.js 0.187.0, Playwright e2e (`tests/e2e`). There is no unit-test runner; plain functions are tested in the page through `window.app.$scene3d()`.

**Spec:** `docs/superpowers/specs/2026-11-12-photoreal-3d-board-design.md`, sections 1-6 and 8, and step 2 of "Order of work". This is plan 2 of 6. Plan 1 (`2026-11-12-board-views.md`) is built on this branch; plan 5 (`2026-11-12-piece-sounds.md`) is merged.

**The prototype:** `/home/gruppler/Projects/PTN-Ninja/public/prototype-3d/main.js` (read it from that absolute path; it exists only in the main checkout, untracked). Its geometry, layout, camera mapping and light rig were approved; its shaders and constants are a starting point. Never copy the folder, or its vendored three.js, into the app.

### What this plan leaves to later plans

| Left out here                                                                                                                                                                                   | Plan         | What step 2 does meanwhile                                                                        |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------------------- |
| Pointer input, selection lift, square highlights, roads, last-move outline, arcs, landing sounds timed from arcs, quality tiers, stack counts on hover and during a move, shadows during motion | 3 (play)     | The 3D board is display only. Pieces jump to their places. Quality is fixed at Medium.            |
| Stone, wood and metal, pattern, uniqueness, sheen, the stacking setting, the light-rig setting, the material's sound                                                                            | 4 (textures) | Plain lit colors, pieces placed squarely, the Soft rig.                                           |
| Rings; the evaluation bar as the panel's surface; the analysis overlay; vertical layout; view transitions                                                                                       | 6 (the rest) | No ring tints. No eval bar or overlay in 3D. Vertical layout shows 2.5D. The switch is immediate. |

Board styles (blank, diamonds, grid) are step 6 in the design's order but are drawn here, in Task 8: without them thirteen of the eighteen built-in themes would show a board with no visible squares.

### Established before writing (and how)

- **Bundling, by a spike** in a scratch worktree (since removed), `quasar build -m spa` and `-m pwa`:
  - webpack 4 cannot parse `three/build/three.core.js` (class static blocks, a private method). Two Babel plugins fix it; a third is listed for the fields they emit. Nothing else in three.js needs transpiling.
  - webpack 4 ignores the package's `exports` map, so `three/addons/…` does not resolve. Addons are imported as `three/examples/jsm/…`.
  - **Quasar puts every `node_modules` module in `vendor.js`, even one imported only lazily.** Without `vendor.remove`, three.js went into the vendor script the page loads first (2.77 MB instead of 2.17 MB). With it, three.js rides in the lazy chunk.
  - The lazy chunk (three.js plus a small test scene) was 580 KB, 143 KB gzipped. It is in the service worker's precache list (so 3D works offline), is not an entrypoint file, and the PWA build's precache check passes.
  - The built chunk was loaded in a browser on demand, reported revision `187`, and drew a shadowed scene.
  - `yarn install --frozen-lockfile` accepts the `package.json` and `yarn.lock` edits of Task 1 (run on copies, in a scratch directory).
  - Not checked: the dev server's own build of the chunk. Task 1's test is that check.
- **The 2D board's layout can be read exactly** from `getComputedStyle(.board-container)`: `gridTemplateColumns`/`Rows` give the used track sizes in fractional px, and the container's untransformed top-left is `((space width − width) / 2, margin-top)`. Measured against `getBoundingClientRect` in 2D at 1280×800, 1000×500 and 390×844: agreement within 0.01 px.
- **The 2.5D picture is fully described** by the container's CSS matrix about its own center, plus a perspective of `screen height × 3^(1 − perspective/10)` px from the center of `.board-space`. Projecting `.board`'s corners that way matched the DOM within 0.01 px at five tilts, three perspective settings and orthographic.
- **`scale(s)` scales only x and y.** The 2.5D transform therefore is not a rigid view of a solid board, and no camera can match it. The 3D view writes the same transform with `scale3d(s, s, s)`, which a camera matches exactly (2e-13 px in a reference implementation; 0.01 px against a real element given that transform).
- **The reserve arrangement** in `pieceTransforms` (Task 2) was checked against the 2.5D board's `--x`/`--y`/`--z` for 1,992 pieces: sizes 3-8, custom piece counts, the no-swap and double-black-stack openings, four board transforms. Exact.
- **Reference numbers** in the tests of Tasks 2-4 were computed with a reference implementation of the functions as specified here, not guessed.
- **How the 2D board draws each board style**, read from `Square.vue:482-547` and confirmed in the running app from the computed styles of a light and a dark square and their `::before`, for all seven styles with and without checker, with `board1` red and `board2` blue: the table in Task 4. All eighteen built-in themes then have squares that can be told apart as data (computed, not rendered).
- **WebGL in headless Chromium:** on this machine a context exists even without flags, but it is SwiftShader (software): the prototype took 1.5 s a frame. With `--use-angle=gl` it is the GPU.

## Global Constraints

- **Nothing for people who never open 3D.** No three.js in any script the page loads at the start; no new work on the 2D or 2.5D paths. While the 3D view is not chosen, the only new code that runs is the check of whether it is: the computed `sceneWanted` (a getter and a boolean), and watchers and handlers that read it, or `sceneShowing`, and return at once. Nothing is measured, laid out, loaded, followed or drawn for the scene unless the 3D view is chosen (Task 6 lists each watcher and handler).
- **A board at rest draws nothing.** No animation-frame loop runs while nothing changes. Shadow maps are redrawn only when a piece, the layout or the theme changes, never for a tilt.
- **No post-processing passes.** Neutral white light, no tone curve (`NoToneMapping`).
- **Everything the scene loads is same-origin** and generated: no CDN, no image or font files added. The app is cross-origin isolated.
- 2D and 2.5D behave exactly as they do now. `board3D` stays true in both tilted views, so `.board-space.board-3D` is present in 2.5D and 3D alike; "the scene is showing" is the new class `.board-space.board-scene`.
- Read state from the Vuex store and change it through Vuex actions. Never touch or listen to a Game object.
- New i18n strings go in `src/i18n/en-us/index.js` in alphabetical order within their category.
- three.js is pinned at `0.187.0`. Import the core from `"three"` and addons from `"three/examples/jsm/…"`.
- Run `npx prettier --write` on every file you modify. The build lints `src/` with Prettier's rules, and a formatting error fails it.
- **Dependencies:** this worktree's `node_modules` is hard-linked to the main checkout's. Never run `yarn add`, `yarn install` or `npm install` here. Task 1 says how the one new package is added.
- **Servers:** a dev server for this worktree runs on `http://localhost:8083`, hot-reloads, and rebuilds itself when `quasar.conf.js` changes. Never start, stop or restart a server. Never use port 8081. Never run `quasar build` in this worktree (it shares `.quasar/` with the running dev server).
- **Tests:** `cd /home/gruppler/Projects/PTN-Ninja/.worktrees/board-views/tests && npx playwright test -c playwright.worktree.config.js e2e/<spec> --trace off`. That config is local and uncommitted; do not commit it or edit the committed one.
- **Tests and WebGL:** a committed test may use a WebGL context only after `test.skip(!(await hasWebGL(page)), "no WebGL")`, and must not depend on speed (software rendering takes seconds a frame: poll with a 30 s timeout, never assert a frame time). To run those tests on the GPU here, prefix the command with `WEBGL_ARGS="--use-angle=gl"`, which `board-3d.spec.js` reads. Never assert exact pixel values.
- **Looking at the real thing:** where a step says "look", write a throwaway script outside the repository that requires `/home/gruppler/Projects/PTN-Ninja/tests/node_modules/@playwright/test`, launches `chromium` with `args: ["--disable-web-security", "--use-angle=gl"]`, opens `http://localhost:8083/` in a context with `deviceScaleFactor: 2`, sets up the view, and saves a screenshot. Read the image and say in your report what you saw. Do not commit the script or the image.
- **Commits:** plain `git add <files>` and `git commit` on `board-views`, subject in plain words under 72 characters, no `Co-Authored-By` or other trailers. Never push. Never use the project's `commit-and-push` skill. Never edit `src/changelog.json`, the `package.json` version, or `changelog/unreleased/board-views.json`.

## Review Focus

- **A browser with no WebGL** (some embedded browsers): choosing 3D shows the 2.5D board with its pieces, throws nothing, and says so once. Task 6, tests "without WebGL the 2.5D board shows, and says so once" and "an embed without WebGL shows 2.5D".
- **Someone who never chooses 3D** pays nothing: the chunk is not requested, and a build that lets three.js into an initial script fails. Task 1, test "the scene's code isn't fetched until it's asked for", and the build guard; Task 6, tests "choosing 3D is what loads the scene" and "out of 3D nothing is measured or followed for the scene".
- **A phone held upright** (vertical layout, the default there): 3D shows 2.5D until plan 6, without loading the scene or erroring. Task 6, test "a vertical layout shows the 2.5D board".
- **A position reached by navigating**, a different game, a different board size, custom piece counts, a stack far over the carry limit: every piece is drawn where it is, with none left over from before. Task 2, tests "pieces sit where the 2.5D board puts them" and "odd games still place every piece"; Task 6, test "the scene follows the position".
- **A theme whose squares are all one color** (thirteen of the eighteen built-in themes: a grid or diamond style and no checker): every square still shows, as its style's shape on the other board color. Task 4, tests "each board style is the 2D board's" and "every built-in theme's squares can be told apart"; Task 8, "each square shows its theme's shape".
- **A rotated or flipped board** (`boardTransform`): pieces, square colors and coordinates all follow. Task 2, the transforms in "pieces sit where the 2.5D board puts them" and "squares follow the board transform"; Task 7, "coordinates follow the board transform".
- **The top view on any screen**, and the tilt at its extremes (dragged past the end, orthographic, perspective 0 and 10): the scene is where the DOM is. Task 3, tests "from straight above it is the 2D board", "the camera sees what the browser draws"; Task 6, "the DOM over the canvas lines up with the scene".
- **A lost graphics context** (a GPU reset, a tab the phone put to sleep): 2.5D shows, and the scene returns when the context does. Task 6, test "a lost context falls back and comes back".

## File map

| File                                    | Responsibility                                                                                        |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `src/scene3d/index.js`                  | The lazy chunk's entry: everything below, re-exported.                                                |
| `src/scene3d/dimensions.js`             | Sizes of pieces and frame, in squares. No imports.                                                    |
| `src/scene3d/layout.js`                 | Plain functions: measure the 2D board, lay out board, panel and frame, place squares, pieces, labels. |
| `src/scene3d/camera.js`                 | Plain functions: the tilt as a CSS transform and matrix, the camera that matches it, the fit.         |
| `src/scene3d/theme.js`                  | Plain function: a theme's colors as the scene uses them.                                              |
| `src/scene3d/geometry.js`               | three.js: piece shapes, frame, board, panel, table.                                                   |
| `src/scene3d/materials.js`              | three.js: the lit materials. Plan 4 adds textures here.                                               |
| `src/scene3d/lights.js`                 | three.js: the Single and Soft rigs, the fill light.                                                   |
| `src/scene3d/labels.js`                 | three.js: the coordinates on the frame.                                                               |
| `src/scene3d/scene.js`                  | three.js: `createScene`, which owns renderer, scene graph and frame scheduling.                       |
| `src/components/board/BoardScene.vue`   | The canvas. Reads Vuex, calls the scene's setters, keeps the camera on the DOM's transform.           |
| `src/components/board/SceneOverlay.vue` | DOM over the canvas: stack counts and in-board coordinates.                                           |
| `src/components/board/Board.vue`        | Decides whether the scene shows, loads it, measures for it, hides its own squares and pieces.         |

Plan 3 adds pointer picking and animation to `scene.js` and `BoardScene.vue`, and highlight layers beside the squares in `geometry.js`; plan 4 adds to `materials.js` and `lights.js`; plan 6 extends `layout.js` for the vertical layout and draws rings on the squares' shapes.

---

### Task 1: three.js in a chunk of its own

**Files:**

- Modify: `package.json`, `yarn.lock`, `quasar.conf.js`
- Create: `src/scene3d/index.js`
- Modify: `src/boot/globalComponents.js` (beside `Vue.prototype.$sound`)
- Test: `tests/e2e/board-3d.spec.js` (new)

**Interfaces:**

- Consumes: nothing.
- Produces:

  - `Vue.prototype.$scene3d: () => Promise<module>`, the only `import()` of the scene in the app, with `/* webpackChunkName: "scene3d" */`. Tests call `window.app.$scene3d()`.
  - `src/scene3d/index.js` exporting `THREE_REVISION` (the string `"187"`). Later tasks add exports.

- [ ] **Step 1: Put the package in `node_modules` by hand**

```bash
T=$(mktemp -d) && cd "$T" && npm pack three@0.187.0 && tar xzf three-0.187.0.tgz \
  && cp -r package /home/gruppler/Projects/PTN-Ninja/.worktrees/board-views/node_modules/three
```

Expected: `node_modules/three/build/three.module.js` exists. (A new directory is not hard-linked, so the main checkout is untouched.)

- [ ] **Step 2: Write the failing test**

`tests/e2e/board-3d.spec.js`. Later tasks add to this file; its head is:

```js
// @ts-check
const { test, expect, openApp } = require("./helpers");

// Tests that need a WebGL context skip where there is none. Where headless
// Chromium only has software rendering, WEBGL_ARGS="--use-angle=gl" runs them
// on the GPU.
if (process.env.WEBGL_ARGS) {
  test.use({
    launchOptions: async ({ launchOptions }, use) =>
      use({
        ...launchOptions,
        args: [
          ...(launchOptions.args || []),
          ...process.env.WEBGL_ARGS.split(" "),
        ],
      }),
  });
}

const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );
const sceneRequests = (page) =>
  page.evaluate(
    () =>
      performance
        .getEntriesByType("resource")
        .filter((entry) => /scene3d/.test(entry.name)).length
  );

test.afterEach(async ({ page }) => {
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
});

test("the scene's code isn't fetched until it's asked for", async ({
  page,
}) => {
  await setUI(page, "board3D", false);
  await openApp(page); // a fresh document, in 2D
  expect(await sceneRequests(page)).toBe(0);
  expect(
    await page.evaluate(
      async () => (await window.app.$scene3d()).THREE_REVISION
    )
  ).toBe("187");
  expect(await sceneRequests(page)).toBeGreaterThan(0);
});
```

- [ ] **Step 3: Run it to see it fail**

Run: `npx playwright test -c playwright.worktree.config.js e2e/board-3d.spec.js --trace off`
Expected: FAIL, `window.app.$scene3d is not a function`.

- [ ] **Step 4: Declare the dependency**

`package.json`: add `"three": "0.187.0"` to `dependencies`, and to `devDependencies` `"@babel/plugin-transform-class-properties": "^7.29.7"`, `"@babel/plugin-transform-class-static-block": "^7.29.7"` and `"@babel/plugin-transform-private-methods": "^7.29.7"`, each in alphabetical place. (All three are already installed and already in `yarn.lock` under exactly those patterns, as dependencies of `@babel/preset-env`.)

`yarn.lock`: insert this stanza between `"thenify@>= 3.1.0 < 4":` and `through2@^2.0.0, through2@^2.0.1:`, with one blank line on each side:

```
three@0.187.0:
  version "0.187.0"
  resolved "https://registry.yarnpkg.com/three/-/three-0.187.0.tgz#face29ee2de9bcc31a1b573a76f224e35e0b2894"
  integrity sha512-Qiu7R+Cmh8CstZsY1uJOSWnVlfo7ZtNLV7mF8Jltk3LB3AtDu9cRZlcnRKkAk8Y4z6KKw35z7Y7Urd7jWY8etA==
```

- [ ] **Step 5: Teach the build about three.js**

Three edits to `quasar.conf.js`, each with a comment saying why, as the file's other settings have.

After `extras`:

```js
    // Quasar puts everything from node_modules in the vendor script, which the
    // page loads first. three.js is only for the 3D board, so it's kept out
    // and travels with the scene's own chunk.
    vendor: {
      remove: ["[\\\\/]node_modules[\\\\/]three[\\\\/]"],
    },
```

In `extendWebpack`, before `cfg.module.rules.push(`:

```js
// three.js is for the 3D board alone: fail the build if it ends up in
// a script the page loads at the start
cfg.plugins.push({
  apply(compiler) {
    compiler.hooks.emit.tap("ThreeStaysLazy", (compilation) => {
      const isThree = (module) =>
        /[\\/]node_modules[\\/]three[\\/]/.test(module.resource || "") ||
        (module.modules || []).some(isThree);
      compilation.chunks.forEach((chunk) => {
        if (
          chunk.canBeInitial() &&
          Array.from(chunk.modulesIterable).some(isThree)
        ) {
          compilation.errors.push(
            new Error(
              `three.js is in "${chunk.name}", which the page loads at the start. It must stay in the 3D scene's own chunk.`
            )
          );
        }
      });
    });
  },
});
```

As a third rule in that `push(`:

```js
          // three.js uses class syntax that webpack 4 can't parse
          {
            test: /\.js$/,
            include: /[\\/]node_modules[\\/]three[\\/]/,
            loader: "babel-loader",
            options: {
              babelrc: false,
              configFile: false,
              compact: false,
              plugins: [
                "@babel/plugin-transform-class-static-block",
                "@babel/plugin-transform-private-methods",
                "@babel/plugin-transform-class-properties",
              ],
            },
          }
```

(The spike confirmed all three: the guard failed a build with `vendor.remove` taken out, naming `vendor`, and passed with it in.)

- [ ] **Step 6: The entry and the loader**

`src/scene3d/index.js`: `export { REVISION as THREE_REVISION } from "three";` under a comment saying this module is the 3D board's lazy chunk and must only ever be imported through `$scene3d`.

`src/boot/globalComponents.js`: `Vue.prototype.$scene3d = () => import(/* webpackChunkName: "scene3d" */ "../scene3d");`

- [ ] **Step 7: Run the tests**

The dev server rebuilds on the `quasar.conf.js` change; wait until `http://localhost:8083` answers again.
Run: `npx playwright test -c playwright.worktree.config.js e2e/board-3d.spec.js e2e/no-page-errors.spec.js --trace off`
Expected: PASS. If the app no longer loads, read the dev server's error: the guard of Step 5 reports three.js in an initial chunk.

- [ ] **Step 8: Commit**

```bash
npx prettier --write quasar.conf.js package.json src/scene3d/index.js src/boot/globalComponents.js tests/e2e/board-3d.spec.js
git add package.json yarn.lock quasar.conf.js src/scene3d/index.js src/boot/globalComponents.js tests/e2e/board-3d.spec.js
git commit -m "Bundle three.js in a chunk of its own"
```

---

### Task 2: Layout as plain functions

**Files:**

- Create: `src/scene3d/dimensions.js`, `src/scene3d/layout.js`
- Modify: `src/scene3d/index.js`
- Test: `tests/e2e/scene-layout.spec.js` (new), `tests/e2e/scene-helpers.js` (new: helpers shared by the scene's specs, not a spec), `tests/e2e/board-3d.spec.js` (its `setUI` moves to `scene-helpers.js`)

**Interfaces:**

- Consumes: `window.app.$scene3d()` (Task 1); `transformBoardXY(x, y, size, transform)` from `src/utils/boardTransform.js`, which gives the column and row a square is drawn at, exactly as `Piece.vue:239-259` computes them.
- Produces, from `src/scene3d/index.js`: `export * as dimensions from "./dimensions"; export * as layout from "./layout";`
- Produces, from `tests/e2e/scene-helpers.js`: `setUI(page, key, value)`, `A` (a measured `Metrics`) and `expectClose(actual, expected, digits, label)`. Every later spec that needs one of these requires it from there and never writes it out again.

**World coordinates** (all later tasks): one square is 1. The origin is the board's center on its top surface. `x` runs to the right of the screen, `z` toward the bottom of the screen, `y` up out of the board. A rect is `{ x0, z0, x1, z1 }`.

`dimensions.js`:

| Name                                                | Value                                   | From                                                  |
| --------------------------------------------------- | --------------------------------------- | ----------------------------------------------------- |
| `FLAT_SIZE`, `FLAT_THICKNESS`, `FLAT_RADIUS`        | `0.5`, `0.1875`, `0.05`                 | Design §2: the 2D stone, the 2D wall's width          |
| `CAP_DIAMETER`, `CAP_HEIGHT`, `CAP_RADIUS`          | `0.5`, `0.5`, `0.05`                    | Design §2, prototype                                  |
| `PIECE_HEIGHT`                                      | `{ flat: 0.1875, wall: 0.5, cap: 0.5 }` | How far a piece's top is above its base               |
| `WALL_YAW`                                          | `{ 1: Math.PI / 4, 2: -Math.PI / 4 }`   | `Piece.vue:584,599`: player 1 leans `\`, player 2 `/` |
| `LIP`, `FRAME_DEPTH`, `FRAME_CORNER`, `FRAME_BEVEL` | `0.05`, `0.3`, `0.16`, `0.025`          | Prototype                                             |
| `FRAME_MARGIN`, `FRAME_GAP_PX`                      | `0.3`, `6`                              | Prototype; the gap is the planner's call              |

`layout.js`:

- `measure(space: HTMLElement, container: HTMLElement) => Metrics`. `space` is `.board-space`, `container` is `.board-container`. Reads only layout, never the transform:

  ```js
  {
    space: { width, height },   // space.getBoundingClientRect()
    width, height,              // parseFloat of the container's computed width and height
    origin: { x, y },           // the container's center in the space: x = space.width / 2,
                                //   y = parseFloat(computed marginTop) + height / 2
    cols: [c1, c2, c3],         // computed gridTemplateColumns, as numbers
    rows: [r1, r2, r3, r4, r5], // computed gridTemplateRows
    em,                         // parseFloat(computed fontSize)
  }
  ```

- `boardLayout(metrics, { size }) => Layout | null` (null when `cols[1]` is 0). Horizontal layout only: the panel is the third column. With `w`, `h` the container's size and `S` the board size:

  | Field         | Value                                                                                                                                                          |
  | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `size`        | `S`                                                                                                                                                            |
  | `unit`        | `cols[1] / S` (px per square)                                                                                                                                  |
  | `board`       | `{ x: cols[0] + cols[1] / 2 − w / 2, y: rows[0] + rows[1] + rows[2] / 2 − h / 2 }`: the board's center from the container's, px                                |
  | `bounds`      | the container's box in squares: `x0 = (−w / 2 − board.x) / unit`, and so on                                                                                    |
  | `panel`       | `{ x0: S / 2, z0: −S / 2, x1: S / 2 + cols[2] / unit, z1: S / 2 }`, or `null` when `cols[2]` is 0                                                              |
  | `hole`        | the board and the panel together: what the frame leaves open                                                                                                   |
  | `panelRadius` | `0.35 × em / unit` (`$radius` in `Board.vue:898`)                                                                                                              |
  | `margin`      | `max(0, min(FRAME_MARGIN × unit, gap − FRAME_GAP_PX)) / unit`, where `gap` is the smallest of the four distances from the container's box to the space's edges |
  | `frame`       | `bounds` grown by `margin` on every side                                                                                                                       |
  | `center`      | `{ x, z }`, the middle of `bounds`: where the lights hang                                                                                                      |

- `squares({ size, transform }) => [{ coord, x, z, dark }]`, one per square. `(col, row) = transformBoardXY(file, rank, size, transform)`, `x = col − (size − 1) / 2`, `z = (size − 1) / 2 − row`, `dark = file % 2 === rank % 2` (`src/Game/Board/Square.js:47`; a1 is dark).

- `pieceTransforms({ pieces, config, transform, showUnplayed }) => [{ id, color, kind, x, y, z, yaw }]`. `pieces` is `state.game.board.pieces`, `config` is `state.game.config`, `transform` is `state.ui.boardTransform`, `showUnplayed` is `state.ui.unplayedPieces`. `kind` is `"cap"` if `piece.isCapstone`, else `"wall"` if `piece.isStanding`, else `"flat"`. `y` is the height of the piece's **base**. `yaw` is `WALL_YAW[color]` for a wall, else `0`. `x` and `z` come from a column and row as in `squares`.

  - On the board (`piece.square` set): `(col, row) = transformBoardXY(piece.x, piece.y, …)`, `y = piece.z × FLAT_THICKNESS`. `isSelected` and `isImmovable` change nothing.
  - Unplayed, when `showUnplayed` is false: left out.
  - Unplayed otherwise, as `Piece.vue` arranges them for the tilted board (`stackColor` 62-72, `stackIndex` 73-87, `unplayedX` 321, `unplayedY` 349-373, `unplayedZ` 433-438), with `dbs = config.openingDoubleBlackStack ? 1 : 0` and `counts = config.pieceCounts[stackColor]`:

    ```js
    const slot = counts[piece.type] - stackIndex - 1 + dbs;
    col = size + (stackColor === 2 ? 0.75 : 0);
    if (piece.isCapstone) {
      row = size - 1;
      // A capstone can't float: no dbs here, unlike the 2.5D board
      y = ((counts.cap - piece.index - 1) % size) * CAP_HEIGHT;
    } else {
      const groups =
        Math.ceil((counts.flat + dbs) / size) - (counts.cap ? 0 : 1);
      row = ((size - 1) * Math.floor(slot / size)) / (groups || 1);
      y = (slot % size) * FLAT_THICKNESS;
    }
    ```

- [ ] **Step 1: Write the failing tests**

First the shared helpers, `tests/e2e/scene-helpers.js`:

```js
// @ts-check
// Helpers for the 3D board's specs. Not a spec itself.
const { expect } = require("./helpers");

const setUI = (page, key, value) =>
  page.evaluate(
    ([key, value]) => window.app.$store.dispatch("ui/SET_UI", [key, value]),
    [key, value]
  );

// The 2D board as measure() reads it at 1280 x 582
const A = {
  space: { width: 1280, height: 582 },
  origin: { x: 640, y: 291 },
  width: 615.938,
  height: 523.7815,
  cols: [0, 476.844, 139.094],
  rows: [0, 46.9375, 476.844, 0, 0],
  em: 20.8687,
};

// Walks `expected`: toBeCloseTo for a number, itself for each entry of an
// array or object, toBe for anything else (null, booleans)
const expectClose = (actual, expected, digits, label = "") => {
  if (typeof expected === "number") {
    expect(actual, label).toBeCloseTo(expected, digits);
  } else if (expected && typeof expected === "object") {
    expect(actual, label).toBeTruthy();
    Object.keys(expected).forEach((key) =>
      expectClose(actual[key], expected[key], digits, `${label}.${key}`)
    );
  } else {
    expect(actual, label).toBe(expected);
  }
};

module.exports = { setUI, A, expectClose };
```

In `tests/e2e/board-3d.spec.js`, delete its own `setUI` and require it instead: `const { setUI } = require("./scene-helpers");` under the `./helpers` line.

Then `tests/e2e/scene-layout.spec.js`, using `test`, `expect`, `openApp` and `loadPTN` from `./helpers`, and `setUI`, `A` and `expectClose` from `./scene-helpers`. A `beforeEach` opens the app in 2D; an `afterEach` restores `board3D`, `board25D`, `boardTransform` (`[0, 0]`), `axisLabelsSmall` (`true`) and `unplayedPieces` (`true`).

```js
// Coordinates on the frame, and one with no panel, 4px from the top of the space
const B = {
  space: { width: 1280, height: 502 },
  origin: { x: 640, y: 251 },
  width: 526.7811,
  height: 451.7656,
  cols: [25.4531, 388.125, 113.203],
  rows: [0, 38.1875, 388.125, 0, 25.4531],
  em: 16.975,
};
const C = {
  ...B,
  origin: { x: 640, y: 229.8828 },
  width: 413.5781,
  cols: [25.4531, 388.125, 0],
};
const EXPECTED = {
  A: {
    unit: 79.474,
    board: { x: -69.547, y: 23.4688 },
    bounds: { x0: -3, z0: -3.5906, x1: 4.7502, z1: 3 },
    panel: { x0: 3, z0: -3, x1: 4.7502, z1: 3 },
    hole: { x0: -3, z0: -3, x1: 4.7502, z1: 3 },
    panelRadius: 0.0919,
    margin: 0.2908,
    frame: { x0: -3.2908, z0: -3.8814, x1: 5.041, z1: 3.2908 },
    center: { x: 0.8751, z: -0.2953 },
  },
  B: {
    unit: 64.6875,
    board: { x: -43.875, y: 6.3672 },
    bounds: { x0: -3.3935, z0: -3.5903, x1: 4.75, z1: 3.3935 },
    margin: 0.2955,
    frame: { x0: -3.689, z0: -3.8859, x1: 5.0455, z1: 3.689 },
    center: { x: 0.6783, z: -0.0984 },
  },
  C: {
    board: { x: 12.7266, y: 6.3672 },
    bounds: { x0: -3.3935, z0: -3.5903, x1: 3, z1: 3.3935 },
    panel: null,
    hole: { x0: -3, z0: -3, x1: 3, z1: 3 },
    margin: 0,
  },
};

test("a measured board is laid out in squares", async ({ page }) => {
  const actual = await page.evaluate(
    async (all) => {
      const { layout } = await window.app.$scene3d();
      return all.map((metrics) => layout.boardLayout(metrics, { size: 6 }));
    },
    [A, B, C]
  );
  // Every number in EXPECTED, to 3 decimal places; null where it says null
  ["A", "B", "C"].forEach((name, i) =>
    expectClose(actual[i], EXPECTED[name], 3, name)
  );
  expect(actual[2].frame).toEqual(actual[2].bounds);
});
```

```js
test("the layout lands on the 2D board", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  for (const [small, unplayed] of [
    [true, true],
    [false, true],
    [true, false],
  ]) {
    await setUI(page, "axisLabelsSmall", small);
    await setUI(page, "unplayedPieces", unplayed);
    await page.waitForTimeout(600); // the board's width transition
    const worst = await page.evaluate(async () => {
      const { layout } = await window.app.$scene3d();
      const space = document.querySelector(".board-space");
      const m = layout.measure(
        space,
        document.querySelector(".board-container")
      );
      const L = layout.boardLayout(m, { size: 6 });
      const s = space.getBoundingClientRect();
      const px = (r) => [
        s.left + m.origin.x + L.board.x + L.unit * r.x0,
        s.top + m.origin.y + L.board.y + L.unit * r.z0,
        s.left + m.origin.x + L.board.x + L.unit * r.x1,
        s.top + m.origin.y + L.board.y + L.unit * r.z1,
      ];
      const off = (r, selector) => {
        const b = document.querySelector(selector).getBoundingClientRect();
        return Math.max(
          ...px(r).map((v, i) =>
            Math.abs(v - [b.left, b.top, b.right, b.bottom][i])
          )
        );
      };
      return Math.max(
        off(L.bounds, ".board-container"),
        off({ x0: -3, z0: -3, x1: 3, z1: 3 }, ".board"),
        L.panel ? off(L.panel, ".unplayed-bg") : 0
      );
    });
    expect(worst, `small ${small}, unplayed ${unplayed}`).toBeLessThan(0.1);
  }
});

test("squares follow the board transform", async ({ page }) => {
  const at = (transform, coord) =>
    page.evaluate(
      async ([transform, coord]) => {
        const { layout } = await window.app.$scene3d();
        return layout
          .squares({ size: 6, transform })
          .find((s) => s.coord === coord);
      },
      [transform, coord]
    );
  expect(await at([0, 0], "a1")).toEqual({
    coord: "a1",
    x: -2.5,
    z: 2.5,
    dark: true,
  });
  expect(await at([0, 0], "b1")).toEqual({
    coord: "b1",
    x: -1.5,
    z: 2.5,
    dark: false,
  });
  expect(await at([1, 0], "a1")).toEqual({
    coord: "a1",
    x: -2.5,
    z: -2.5,
    dark: true,
  });
  expect(await at([0, 1], "a1")).toEqual({
    coord: "a1",
    x: 2.5,
    z: 2.5,
    dark: true,
  });
});
```

"pieces sit where the 2.5D board puts them" compares each piece with its own element on the 2.5D board, so it needs no precomputed numbers. The 2.5D board gives each `.piece` element the inline variables `--x` (`100 × col` %), `--y` (`−100 × row` %) and `--z` (`level / 5` em: a played piece at level 0 has `0.0001em`, which rounds to 0); the element is `board.$refs[id][0].$el`, where `board` is the component named `Board`. (Checked against the running app: all three variables are set on every piece, played or not, under every transform, and `$refs` holds every key of `state.game.board.pieces`.)

```js
const MIDGAME =
  '[Size "6"]\n\n1. a1 f6 2. c3 d4 3. c4 c5 4. Cb2 Sd3 5. c3+ c3 6. 2c4+ b5';

test("pieces sit where the 2.5D board puts them", async ({ page }) => {
  const CASES = [
    // Stacks of two and three, a capstone and a wall, under each transform
    [MIDGAME, [0, 0]],
    [MIDGAME, [1, 0]],
    [MIDGAME, [2, 1]],
    [MIDGAME, [3, 1]],
    ['[Size "3"]\n\n1. a1 c3 2. b2', [0, 0]], // no capstones
    ['[Size "8"]\n\n1. a1 h8 2. Cd4 Ce5', [1, 0]], // two capstones each
    ['[Size "6"]\n[Opening "no-swap"]\n\n1. a1 f6 2. b2', [0, 0]],
    ['[Size "6"]\n[Opening "double black stack"]\n\n1. a1', [2, 1]],
  ];
  await setUI(page, "unplayedPieces", true);
  await setUI(page, "board25D", true);
  await setUI(page, "board3D", true);
  for (const [ptn, transform] of CASES) {
    const label = `${ptn.split("\n\n")[0]} ${transform}`;
    await loadPTN(page, ptn);
    await setUI(page, "boardTransform", transform);
    const result = await page.evaluate(async () => {
      const { layout, dimensions } = await window.app.$scene3d();
      const { state } = window.app.$store;
      const { pieces } = state.game.board;
      const { config } = state.game;
      const S = config.size;
      const dbs = config.openingDoubleBlackStack ? 1 : 0;
      const walk = (vm) =>
        vm.$options.name === "Board"
          ? vm
          : vm.$children.map(walk).find(Boolean);
      const board = walk(window.app);
      const list = layout.pieceTransforms({
        pieces,
        config,
        transform: state.ui.boardTransform,
        showUnplayed: true,
      });
      const wrong = [];
      for (const p of list) {
        const piece = pieces[p.id];
        const style = board.$refs[p.id][0].$el.style;
        const [x, y, z] = ["--x", "--y", "--z"].map((name) =>
          parseFloat(style.getPropertyValue(name))
        );
        const col = x / 100,
          row = -y / 100,
          level = Math.round(z * 5);
        // An unplayed capstone stands CAP_HEIGHT on the one below it, and
        // never floats the extra level 2.5D gives it in a double black stack
        const height =
          !piece.square && piece.isCapstone
            ? ((level - dbs + S) % S) * dimensions.CAP_HEIGHT
            : level * dimensions.FLAT_THICKNESS;
        const off = Math.max(
          Math.abs(p.x + (S - 1) / 2 - col),
          Math.abs((S - 1) / 2 - p.z - row),
          Math.abs(p.y - height)
        );
        if (!(off < 1e-9) || p.color !== piece.color) {
          wrong.push({ ...p, col, row, level });
        }
      }
      return {
        ids: list.map((p) => p.id).sort(),
        keys: Object.keys(pieces).sort(),
        wrong,
      };
    });
    expect(result.keys.length, label).toBeGreaterThan(0);
    expect(result.ids, label).toEqual(result.keys); // each piece once
    expect(result.wrong, label).toEqual([]);
  }
});
```

```js
test("odd games still place every piece", async ({ page }) => {
  await loadPTN(page, '[Size "5"]\n[Flats "12"]\n[Caps "3"]\n\n1. a1 e5');
  const list = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    const args = {
      pieces: state.game.board.pieces,
      config: state.game.config,
      transform: [0, 0],
    };
    return {
      all: layout.pieceTransforms({ ...args, showUnplayed: true }),
      played: layout.pieceTransforms({ ...args, showUnplayed: false }),
    };
  });
  expect(list.all).toHaveLength(30);
  expect(
    list.all.every((p) => [p.x, p.y, p.z, p.yaw].every(Number.isFinite))
  ).toBe(true);
  // Three capstones stand on each other at the far end of white's column
  expect(
    list.all
      .filter((p) => p.kind === "cap" && p.color === 1)
      .map((p) => [p.x, p.y, p.z])
      .sort((a, b) => a[1] - b[1])
  ).toEqual([
    [3, 0, -2],
    [3, 0.5, -2],
    [3, 1, -2],
  ]);
  expect(list.played.map((p) => p.id).sort()).toEqual(["1f1", "2f1"]);
});

test("walls lean each player's way, and a tall stack is simply tall", async ({
  page,
}) => {
  await loadPTN(page, '[Size "3"]\n\n1. a1 c3 2. b2 Sa3');
  const list = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const { state } = window.app.$store;
    // A stack no size-3 game could carry: seven of white's flats on b2
    const pieces = { ...state.game.board.pieces };
    Object.keys(pieces)
      .filter((id) => /^1f/.test(id))
      .slice(0, 7)
      .forEach(
        (id, z) =>
          (pieces[id] = {
            ...pieces[id],
            square: "b2",
            x: 1,
            y: 1,
            z,
            isImmovable: z < 4,
          })
      );
    return layout.pieceTransforms({
      pieces,
      config: state.game.config,
      transform: [0, 0],
      showUnplayed: false,
    });
  });
  const wall = list.find((p) => p.kind === "wall");
  expect(wall).toMatchObject({
    color: 2,
    x: -1,
    z: -1,
    y: 0,
    yaw: -Math.PI / 4,
  });
  expect(
    list
      .filter((p) => p.x === 0 && p.z === 0)
      .map((p) => p.y)
      .sort((a, b) => a - b)
  ).toEqual([0, 0.1875, 0.375, 0.5625, 0.75, 0.9375, 1.125]);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx playwright test -c playwright.worktree.config.js e2e/scene-layout.spec.js --trace off`
Expected: FAIL, `Cannot read properties of undefined (reading 'boardLayout')`.

- [ ] **Step 3: Write `dimensions.js`** with the table's constants, each with a one-line comment saying what it is.

- [ ] **Step 4: Write `measure` and `boardLayout`** as specified, and export both namespaces from `index.js`.

- [ ] **Step 5: Write `squares` and `pieceTransforms`** as specified. Port `stackColor` and `stackIndex` from `Piece.vue:62-87` unchanged; do not import from or edit `Piece.vue`.

- [ ] **Step 6: Run the tests**

Run: `npx playwright test -c playwright.worktree.config.js e2e/scene-layout.spec.js --trace off`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/scene3d/dimensions.js src/scene3d/layout.js src/scene3d/index.js tests/e2e/scene-layout.spec.js tests/e2e/scene-helpers.js tests/e2e/board-3d.spec.js
git commit -m "Lay out the 3D board from the 2D board's measurements"
```

---

### Task 3: The camera is the 2.5D transform

**Files:**

- Create: `src/scene3d/camera.js`
- Modify: `src/scene3d/index.js`
- Test: `tests/e2e/scene-camera.spec.js` (new)

**Interfaces:**

- Consumes: `Metrics` and `Layout` from Task 2 (`layout.measure`, `layout.boardLayout`); `dimensions.LIP`, `FRAME_DEPTH`, `FLAT_THICKNESS`; `setUI`, `A` and `expectClose` from `tests/e2e/scene-helpers.js` (Task 2). three.js's `Matrix4`, `Vector3`, `Quaternion` for the arithmetic (they need no GPU).
- Produces, from `src/scene3d/index.js`: `export * as camera from "./camera";` with:

  - `perspectiveDistance({ screenHeight, perspective, orthographic }) => number`: `0` when orthographic, else `screenHeight × 3^(1 − perspective / 10)` (`Board.vue:397-400`).
  - `cssTransform({ rotation: [rx, ry], scale = 1, x = 0, y = 0 }) => string`, exactly:
    `` `translate(${x}px, ${y}px) scale3d(${scale}, ${scale}, ${scale}) rotateZ(${-rx * ry * 45}deg) rotate3d(${ry}, ${rx}, 0, ${Math.hypot(rx, ry) * 30}deg)` ``
    This is `Board.vue:543-557` with `scale3d` in place of `scale`.
  - `cssMatrix(same) => number[16]`, the same transform as a column-major matrix in CSS's space (x right, y down, z toward the viewer).
  - `cameraFor({ matrix, metrics, layout, perspective }) => Camera`. `matrix` is the container's CSS transform, column-major; `perspective` is `perspectiveDistance`'s result.
    `Camera = { position: [x, y, z], quaternion: [x, y, z, w], orthographic, fov, aspect, halfHeight, near, far, width, height }`: `fov` is vertical, in degrees (0 when orthographic); `halfHeight` is half the view's height in squares; `width`, `height` are the space's px.
  - `project(camera, [x, y, z]) => [px, py]`: where a world point is drawn, in px from `.board-space`'s top-left.
  - `fitPoints(layout) => [x, y, z][]`: twelve points. The four corners of `layout.frame` at `y = LIP` and again at `y = LIP − FRAME_DEPTH`; the four corners of `layout.hole` at `y = layout.size × FLAT_THICKNESS` (the allowance for a stack one board-size tall).
  - `fit({ rotation, metrics, layout, perspective }) => { scale, x, y }`.

**How the camera is found.** CSS draws a world point `p` at `origin + M·B·p` and views it from an eye at the center of the space, `perspective` px in front of the screen, where

```
M = matrix
B = | unit   0     0    board.x |     world y (up) is CSS z (toward the viewer)
    |  0     0    unit  board.y |
    |  0    unit   0      0     |
    |  0     0     0      1     |
k = unit × (length of M's first column)                    px per square on screen
D = perspective, or 100 × k when orthographic
view = scale(1/k) · scale(1, −1, 1) · translate(origin.x − space.width/2, origin.y − space.height/2, −D) · M · B
```

`view` is rigid. The camera's world matrix is its inverse: decompose that into `position` and `quaternion`. `fov = 2·atan(space.height / 2 / perspective)`, `aspect = space.width / space.height`, `halfHeight = space.height / 2 / k`. `near`/`far`: with `d = D / k`, `near = max(0.5, d / 20)`, `far = 12 × d + 50`; orthographic `near = 1`, `far = 400`. _(planner's call; widen if the table clips or the board z-fights.)_

**How the fit is found.** _(Design §3: under tilt, 3D fits its own layout; at no tilt the 2D board governs; the fit never looks at the stacks. The blend and its width are the planner's call.)_

```js
const w = smoothstep(0, 0.3, Math.hypot(rx, ry)); // t * t * (3 - 2 * t), clamped
if (w === 0) return { scale: 1, x: 0, y: 0 };
const pad = Math.min(space.width, space.height) * 0.1; // as zoomFit, Board.vue:801
let scale = 1,
  x = 0,
  y = 0;
for (let i = 0; i < 20; i++) {
  // box: the bounds of fitPoints(layout), each projected through
  //      cameraFor({ matrix: cssMatrix({ rotation, scale, x, y }), ... })
  const k = Math.min(
    (space.width - pad) / box.width,
    (space.height - pad) / box.height
  );
  const dx = space.width / 2 - box.centerX,
    dy = space.height / 2 - box.centerY;
  if (Math.abs(k - 1) < 1e-4 && Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05)
    break;
  scale *= k;
  x = (x + dx) * k;
  y = (y + dy) * k;
}
return { scale: 1 + (scale - 1) * w, x: x * w, y: y * w };
```

- [ ] **Step 1: Write the failing tests**

`tests/e2e/scene-camera.spec.js`, with the same `require` lines, `beforeEach` and `afterEach` as `scene-layout.spec.js`: `setUI`, `A` and `expectClose` come from `./scene-helpers`, not written out again. `TILTS` is `[[0, 0], [0, 0.65], [0.5, 0.7], [-1, 1], [1.3, 1.2]]` (the last is a drag past the end).

```js
test("the transform and its matrix are what the browser makes of them", async ({
  page,
}) => {
  const worst = await page.evaluate(async (TILTS) => {
    const { camera } = await window.app.$scene3d();
    let worst = 0;
    for (const rotation of TILTS) {
      const args = { rotation, scale: 0.8, x: 12, y: -30 };
      const dom = new DOMMatrix(camera.cssTransform(args)).toFloat64Array();
      camera
        .cssMatrix(args)
        .forEach((v, i) => (worst = Math.max(worst, Math.abs(v - dom[i]))));
    }
    return worst;
  }, TILTS);
  expect(worst).toBeLessThan(1e-9);
  expect(
    await page.evaluate(async () =>
      (await window.app.$scene3d()).camera.cssTransform({ rotation: [0, 0] })
    )
  ).toBe(
    "translate(0px, 0px) scale3d(1, 1, 1) rotateZ(0deg) rotate3d(0, 0, 0, 0deg)"
  );
});

test("the camera sees what CSS draws", async ({ page }) => {
  // CSS's own arithmetic, written out with DOMMatrix: transform about the
  // container's center, then perspective from the center of the space
  const worst = await page.evaluate(
    async ([A, TILTS]) => {
      const { layout, camera } = await window.app.$scene3d();
      const L = layout.boardLayout(A, { size: 6 });
      let worst = 0;
      for (const rotation of TILTS)
        for (const scale of [0.7, 1, 1.2])
          for (const d of [0, 800, 1385.6406, 2400]) {
            const args = { rotation, scale, x: 9, y: -14 };
            const M = new DOMMatrix(camera.cssTransform(args));
            const cam = camera.cameraFor({
              matrix: camera.cssMatrix(args),
              metrics: A,
              layout: L,
              perspective: d,
            });
            for (const p of [
              [-3, 0, -3],
              [3, 0, 3],
              [0, 1.5, 0],
              [L.panel.x1, 0.5, -3],
              [L.frame.x0, 0.05, L.frame.z1],
            ]) {
              const q = M.transformPoint(
                new DOMPoint(
                  L.board.x + L.unit * p[0],
                  L.board.y + L.unit * p[2],
                  L.unit * p[1]
                )
              );
              const k = d ? d / (d - q.z) : 1;
              const css = [
                640 + (A.origin.x + q.x - 640) * k,
                291 + (A.origin.y + q.y - 291) * k,
              ];
              const mine = camera.project(cam, p);
              worst = Math.max(
                worst,
                Math.abs(css[0] - mine[0]),
                Math.abs(css[1] - mine[1])
              );
            }
          }
      return worst;
    },
    [A, TILTS]
  );
  expect(worst).toBeLessThan(0.01);
});

test("the camera's numbers", async ({ page }) => {
  const [persp, ortho, distance] = await page.evaluate(async (A) => {
    const { layout, camera } = await window.app.$scene3d();
    const L = layout.boardLayout(A, { size: 6 });
    const matrix = camera.cssMatrix({ rotation: [0, 0] });
    return [
      camera.cameraFor({
        matrix,
        metrics: A,
        layout: L,
        perspective: 1385.6406,
      }),
      camera.cameraFor({ matrix, metrics: A, layout: L, perspective: 0 }),
      [
        camera.perspectiveDistance({
          screenHeight: 800,
          perspective: 5,
          orthographic: false,
        }),
        camera.perspectiveDistance({
          screenHeight: 800,
          perspective: 5,
          orthographic: true,
        }),
        camera.perspectiveDistance({
          screenHeight: 800,
          perspective: 10,
          orthographic: false,
        }),
      ],
    ];
  }, A);
  // Straight above the board's center, looking down, the top of the screen
  // toward -z. A quaternion and its negation are the same turn.
  persp.quaternion = persp.quaternion.map(
    (v) => v * Math.sign(persp.quaternion[3])
  );
  expectClose(
    persp,
    {
      position: [0.8751, 17.4351, -0.2953],
      quaternion: [-0.7071, 0, 0, 0.7071],
      fov: 23.7208,
      aspect: 2.1993,
      orthographic: false,
      width: 1280,
      height: 582,
    },
    3
  );
  expect(ortho.orthographic).toBe(true);
  expect(ortho.halfHeight).toBeCloseTo(3.6616, 3);
  expectClose(distance, [1385.6406, 0, 800], 3);
});

test("from straight above it is the 2D board", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  const viewport = page.viewportSize();
  for (const size of [viewport, { width: 740, height: 400 }]) {
    await page.setViewportSize(size);
    await page.waitForTimeout(600);
    const worst = await page.evaluate(async () => {
      const { layout, camera } = await window.app.$scene3d();
      const space = document.querySelector(".board-space");
      const metrics = layout.measure(
        space,
        document.querySelector(".board-container")
      );
      const L = layout.boardLayout(metrics, { size: 6 });
      const cam = camera.cameraFor({
        matrix: camera.cssMatrix({ rotation: [0, 0] }),
        metrics,
        layout: L,
        perspective: camera.perspectiveDistance({
          screenHeight: window.innerHeight,
          perspective: 5,
          orthographic: false,
        }),
      });
      const s = space.getBoundingClientRect();
      const off = (rect, selector) => {
        const b = document.querySelector(selector).getBoundingClientRect();
        const [x0, y0] = camera.project(cam, [rect.x0, 0, rect.z0]),
          [x1, y1] = camera.project(cam, [rect.x1, 0, rect.z1]);
        return Math.max(
          Math.abs(s.left + x0 - b.left),
          Math.abs(s.top + y0 - b.top),
          Math.abs(s.left + x1 - b.right),
          Math.abs(s.top + y1 - b.bottom)
        );
      };
      const square = (coord) => {
        const q = layout
          .squares({ size: 6, transform: [0, 0] })
          .find((q) => q.coord === coord);
        return { x0: q.x - 0.5, z0: q.z - 0.5, x1: q.x + 0.5, z1: q.z + 0.5 };
      };
      return Math.max(
        off(square("a1"), '.square[data-coord="a1"]'),
        off(square("f6"), '.square[data-coord="f6"]'),
        off(L.panel, ".unplayed-bg"),
        off(L.bounds, ".board-container")
      );
    });
    expect(worst, JSON.stringify(size)).toBeLessThan(0.1);
  }
  await page.setViewportSize(viewport);
});

test("the camera sees what the browser draws", async ({ page }) => {
  // A real element: give the 2.5D board the scene's transform for a moment
  // and compare where its .board lands with the camera's projection
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await setUI(page, "board25D", true);
  await setUI(page, "board3D", true);
  await page.waitForTimeout(600);
  const worst = await page.evaluate(async (TILTS) => {
    const { layout, camera } = await window.app.$scene3d();
    const space = document.querySelector(".board-space"),
      el = document.querySelector(".board-container");
    const metrics = layout.measure(space, el);
    const L = layout.boardLayout(metrics, { size: 6 });
    const perspective = parseFloat(getComputedStyle(space).perspective);
    const s = space.getBoundingClientRect();
    const before = [el.style.transition, el.style.transform];
    let worst = 0;
    for (const rotation of TILTS) {
      const args = { rotation, scale: 0.85, x: 6, y: -9 };
      el.style.transition = "none";
      el.style.transform = camera.cssTransform(args);
      const cam = camera.cameraFor({
        matrix: camera.cssMatrix(args),
        metrics,
        layout: L,
        perspective,
      });
      const pts = [
        [-3, -3],
        [3, -3],
        [-3, 3],
        [3, 3],
      ].map(([x, z]) => camera.project(cam, [x, 0, z]));
      const b = document.querySelector(".board").getBoundingClientRect();
      const xs = pts.map((p) => s.left + p[0]),
        ys = pts.map((p) => s.top + p[1]);
      worst = Math.max(
        worst,
        Math.abs(Math.min(...xs) - b.left),
        Math.abs(Math.max(...xs) - b.right),
        Math.abs(Math.min(...ys) - b.top),
        Math.abs(Math.max(...ys) - b.bottom)
      );
    }
    [el.style.transition, el.style.transform] = before;
    return worst;
  }, TILTS);
  expect(worst).toBeLessThan(0.05);
});

test("the fit fills the space under tilt and is the 2D position without", async ({
  page,
}) => {
  const CASES = [
    [[0, 0], 1385.6406, { scale: 1, x: 0, y: 0 }],
    [[0, 0.65], 1385.6406, { scale: 0.9656, x: 0, y: -17.88 }],
    [[0.5, 0.7], 1385.6406, { scale: 0.7988, x: -4.03, y: -28.87 }],
    [[-1, 1], 800, { scale: 0.7487, x: -6.73, y: -57.35 }],
    [[0.4, 0.9], 0, { scale: 0.8159, x: 0.43, y: -3.17 }],
    [[0, 0.15], 1385.6406, { scale: 0.9597, x: 0, y: -1.8 }], // half way to the 2D position
  ];
  const results = await page.evaluate(
    async ([A, CASES]) => {
      const { layout, camera } = await window.app.$scene3d();
      const L = layout.boardLayout(A, { size: 6 });
      return CASES.map(([rotation, perspective]) => {
        const f = camera.fit({ rotation, metrics: A, layout: L, perspective });
        const cam = camera.cameraFor({
          matrix: camera.cssMatrix({ rotation, ...f }),
          metrics: A,
          layout: L,
          perspective,
        });
        const pts = camera.fitPoints(L).map((p) => camera.project(cam, p));
        const xs = pts.map((p) => p[0]),
          ys = pts.map((p) => p[1]);
        return {
          f,
          box: [
            Math.min(...xs),
            Math.min(...ys),
            Math.max(...xs),
            Math.max(...ys),
          ],
          points: pts.length,
        };
      });
    },
    [A, CASES]
  );
  results.forEach(({ f, box, points }, i) => {
    const [rotation, , expected] = CASES[i];
    expect(points).toBe(12);
    expect(f.scale, `${rotation} scale`).toBeCloseTo(expected.scale, 2);
    expect(Math.abs(f.x - expected.x), `${rotation} x`).toBeLessThan(0.3);
    expect(Math.abs(f.y - expected.y), `${rotation} y`).toBeLessThan(0.3);
    if (Math.hypot(...rotation) >= 0.3) {
      // Inside the space less 5% of its shorter side all round, touching top and bottom, centered
      expect(box[0]).toBeGreaterThan(29.1 - 0.5);
      expect(box[2]).toBeLessThan(1250.9 + 0.5);
      expect(box[1]).toBeCloseTo(29.1, 0);
      expect(box[3]).toBeCloseTo(552.9, 0);
      expect((box[0] + box[2]) / 2).toBeCloseTo(640, 0);
    }
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx playwright test -c playwright.worktree.config.js e2e/scene-camera.spec.js --trace off`
Expected: FAIL, `Cannot read properties of undefined (reading 'cssTransform')`.

- [ ] **Step 3: Write `perspectiveDistance`, `cssTransform` and `cssMatrix`**

Build the matrix as `translate · scale · rotateZ · rotateAxis` with three.js's `Matrix4` (`makeRotationAxis` needs a unit axis; skip the last factor when the rotation is `[0, 0]`). CSS's rotation matrices are the standard ones, so no sign changes are needed; the first test settles it.

- [ ] **Step 4: Write `cameraFor` and `project`** from "How the camera is found".

- [ ] **Step 5: Write `fitPoints` and `fit`** from "How the fit is found".

- [ ] **Step 6: Run the tests**

Run: `npx playwright test -c playwright.worktree.config.js e2e/scene-camera.spec.js --trace off`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/scene3d/camera.js src/scene3d/index.js tests/e2e/scene-camera.spec.js
git commit -m "Find the camera that matches the tilted board, and its fit"
```

---

### Task 4: A theme's colors, for the scene

**Files:**

- Create: `src/scene3d/theme.js`
- Modify: `src/scene3d/index.js`
- Test: `tests/e2e/scene-theme.spec.js` (new)

**Interfaces:**

- Consumes: `compositeColors(bgHex, fgHex)` and `isDark(hex)` from `src/themes.js`; `colors.lighten` from `quasar`. `state.ui.theme` has been through `computeMissing`, so `colors.player1flat`, `secondaryDark` and the rest are present; built-in themes come from the getter `ui/theme` (called with an id).
- Produces, from `src/scene3d/index.js`: `export * as theme from "./theme";` with `sceneTheme(theme) => SceneTheme`. Every color is `#rrggbb`: the scene has no translucent surfaces, so a theme color with alpha is laid over what the 2D board shows beneath it.

  | Field                    | Value _(design §5's table; the compositing is the planner's call)_                                                                                    |
  | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `frame`                  | `colors.secondary` with its alpha dropped: the page background                                                                                        |
  | `table`                  | `lighten(frame, -35)`                                                                                                                                 |
  | `squareShape`            | The shape `theme.boardStyle` insets on each square, in squares: `null` for `blank` or anything unknown, else `{ inset, radius }` from the table below |
  | `squares`                | `[light, dark]`: the color of a light and of a dark square's own face (the inset shape, or the whole square when there is none)                       |
  | `grounds`                | `[light, dark]`: what shows around the shape on a light and on a dark square; equal to `squares` when `squareShape` is `null`                         |
  | `panel`                  | `board3` over `frame`                                                                                                                                 |
  | `text`                   | `textLight` if `secondaryDark` (or, when that flag is absent, `isDark(secondary)`), else `textDark`, over `frame`                                     |
  | `pieces[1]`, `pieces[2]` | `{ flat, special, flatRim, specialRim }`: `player{n}flat` and `player{n}special` with alpha dropped; each rim is `player{n}border` over that color    |
  | `rimWidth`               | `vars["piece-border-width"] × 0.013` squares (`Piece.vue:531`), the var counting as `1` when it or `theme.vars` itself is absent                      |

  The 2D board draws a styled square as `board2` with the shape in `board1` over it; with the checker on, a dark square is instead bare (the board's own `board1` shows) with the shape in `board2` (`Square.vue:482-504`, `Board.vue:1052`). So, with `base` = `board1` over `frame`:

  | Style     | Checker | `squares`                                          | `grounds`                                           |
  | --------- | ------- | -------------------------------------------------- | --------------------------------------------------- |
  | blank     | off     | `[base, base]`                                     | the same                                            |
  | blank     | on      | `[base, board2 over base]`                         | the same                                            |
  | any other | off     | `[light, light]`, `light` = `board1` over `ground` | `[ground, ground]`, `ground` = `board2` over `base` |
  | any other | on      | `[light, board2 over base]`                        | `[ground, base]`                                    |

  | `boardStyle` | `inset` | `radius` | In `Square.vue`                                    |
  | ------------ | ------- | -------- | -------------------------------------------------- |
  | `diamonds1`  | `0`     | `0.1`    | `border-radius: 10%`                               |
  | `diamonds2`  | `0`     | `0.3`    | `30%`                                              |
  | `diamonds3`  | `0`     | `0.5`    | `50%`: a circle                                    |
  | `grid1`      | `0.01`  | `0`      | `margin: 1%`                                       |
  | `grid2`      | `0.03`  | `0.047`  | `margin: 3%`, `border-radius: 5%` of what is left  |
  | `grid3`      | `0.06`  | `0.132`  | `margin: 6%`, `border-radius: 15%` of what is left |

  Rings, `primary` and the road colors are not translated here: plans 6 and 3 add them.

- [ ] **Step 1: Write the failing tests**

```js
const EXPECTED = {
  classic: {
    frame: "#607d8b",
    table: "#3e515a",
    squares: ["#90a4ae", "#8a9faa"],
    grounds: ["#90a4ae", "#8a9faa"],
    squareShape: null,
    panel: "#78909c",
    text: "#dce1e4",
    rimWidth: 0.013,
    pieces: {
      1: {
        flat: "#cfd8dc",
        special: "#eceff1",
        flatRim: "#546e7a",
        specialRim: "#546e7a",
      },
      2: {
        flat: "#546e7a",
        special: "#455a64",
        flatRim: "#263238",
        specialRim: "#263238",
      },
    },
  },
  // board1 #b81f34aa, board2 #ab1d30aa, board3 #c72a4088 over #330721;
  // diamonds1 with the checker on
  ignis: {
    frame: "#330721",
    table: "#210515",
    squares: ["#b01e32", "#a11b2f"],
    grounds: ["#a11b2f", "#8c172e"],
    squareShape: { inset: 0, radius: 0.1 },
    panel: "#821a32",
    text: "#d6c7ae",
    rimWidth: 0.026,
    pieces: {
      1: {
        flat: "#f1ae4b",
        special: "#f6bd6f",
        flatRim: "#14000c",
        specialRim: "#14000c",
      },
      2: {
        flat: "#830f45",
        special: "#680132",
        flatRim: "#14000c",
        specialRim: "#14000c",
      },
    },
  },
  // Flats the color of the board, told apart only by a translucent border;
  // diamonds3 with no checker, so every square is the same circle
  bubbletron: {
    frame: "#282033",
    table: "#1a1521",
    squares: ["#202b59", "#202b59"],
    grounds: ["#282033", "#282033"],
    squareShape: { inset: 0, radius: 0.5 },
    panel: "#282033",
    text: "#d1cfd3",
    rimWidth: 0.026,
    pieces: {
      1: {
        flat: "#202b59",
        special: "#e055c3",
        flatRim: "#ba4dae",
        specialRim: "#e055c3",
      },
      2: {
        flat: "#202b59",
        special: "#50ffe1",
        flatRim: "#50ffe1",
        specialRim: "#50ffe1",
      },
    },
  },
};

test("themes translate to the scene's colors", async ({ page }) => {
  for (const [id, expected] of Object.entries(EXPECTED)) {
    const actual = await page.evaluate(async (id) => {
      const { theme } = await window.app.$scene3d();
      return theme.sceneTheme(window.app.$store.getters["ui/theme"](id));
    }, id);
    expect(actual.rimWidth, id).toBeCloseTo(expected.rimWidth, 6);
    expect({ ...actual, rimWidth: 0 }, id).toEqual({
      ...expected,
      rimWidth: 0,
    });
  }
});

test("every theme comes out opaque, and a bare one still translates", async ({
  page,
}) => {
  const all = await page.evaluate(async () => {
    const { theme } = await window.app.$scene3d();
    const bare = {
      colors: {
        secondary: "#fff",
        board1: "#ccc",
        board2: "#bbb",
        board3: "#aaa",
        textLight: "#fafafacd",
        textDark: "#212121cd",
        player1flat: "#eee",
        player1special: "#ddd",
        player1border: "#666",
        player2flat: "#333",
        player2special: "#222",
        player2border: "#000",
      },
    };
    return [...window.app.$store.getters["ui/themes"], bare].map((t) =>
      theme.sceneTheme(t)
    );
  });
  const flat = (t) => [
    t.frame,
    t.table,
    ...t.squares,
    ...t.grounds,
    t.panel,
    t.text,
    ...Object.values(t.pieces[1]),
    ...Object.values(t.pieces[2]),
  ];
  all.forEach((t) =>
    flat(t).forEach((c) => expect(c).toMatch(/^#[0-9a-f]{6}$/))
  );
  const bare = all[all.length - 1];
  expect(bare.rimWidth).toBeCloseTo(0.013, 6);
  expect(bare.squares).toEqual(["#cccccc", "#cccccc"]); // no checker
  expect(bare.grounds).toEqual(bare.squares); // no style
  expect(bare.squareShape).toBe(null);
  expect(bare.text).toBe("#4d4d4d"); // textDark, #212121cd, over white
});

const RED = "#ff0000",
  BLUE = "#0000ff";
const SHAPES = {
  blank: null,
  diamonds1: { inset: 0, radius: 0.1 },
  diamonds2: { inset: 0, radius: 0.3 },
  diamonds3: { inset: 0, radius: 0.5 },
  grid1: { inset: 0.01, radius: 0 },
  grid2: { inset: 0.03, radius: 0.047 },
  grid3: { inset: 0.06, radius: 0.132 },
};

test("each board style is the 2D board's", async ({ page }) => {
  // board1 red and board2 blue, so that the result says which went where
  const of = (boardStyle, boardChecker) =>
    page.evaluate(
      async ([boardStyle, boardChecker, RED, BLUE]) => {
        const { theme } = await window.app.$scene3d();
        const classic = window.app.$store.getters["ui/theme"]("classic");
        const { squares, grounds, squareShape } = theme.sceneTheme({
          ...classic,
          boardStyle,
          boardChecker,
          colors: { ...classic.colors, board1: RED, board2: BLUE },
        });
        return { squares, grounds, squareShape };
      },
      [boardStyle, boardChecker, RED, BLUE]
    );
  for (const [style, squareShape] of Object.entries(SHAPES)) {
    const styled = style !== "blank";
    expect(await of(style, false), style).toEqual({
      squares: [RED, RED],
      grounds: styled ? [BLUE, BLUE] : [RED, RED],
      squareShape,
    });
    expect(await of(style, true), style + ", checker").toEqual({
      squares: [RED, BLUE],
      grounds: styled ? [BLUE, RED] : [RED, BLUE],
      squareShape,
    });
  }
  expect((await of("no such style", false)).squareShape).toBe(null);
});

test("every built-in theme's squares can be told apart", async ({ page }) => {
  const all = await page.evaluate(async () => {
    const { theme } = await window.app.$scene3d();
    return window.app.$store.getters["ui/themes"]
      .filter((t) => t.isBuiltIn)
      .map((t) => ({ id: t.id, style: t.boardStyle, ...theme.sceneTheme(t) }));
  });
  expect(all).toHaveLength(18);
  for (const t of all) {
    // Neighbors differ in color, or each square shows a shape on its ground
    const checkered = t.squares[0] !== t.squares[1];
    const shaped =
      Boolean(t.squareShape) &&
      t.squares.every((color, i) => color !== t.grounds[i]);
    expect(checkered || shaped, t.id).toBe(true);
    expect(Boolean(t.squareShape), t.id).toBe(t.style !== "blank");
  }
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx playwright test -c playwright.worktree.config.js e2e/scene-theme.spec.js --trace off`
Expected: FAIL, `Cannot read properties of undefined (reading 'sceneTheme')`.

- [ ] **Step 3: Write `sceneTheme`** from the table. Expand 3- and 4-digit hex before dropping alpha (`#fff` is `#ffffff`; `#330721ff` is `#330721`).

- [ ] **Step 4: Run the tests**

Run: `npx playwright test -c playwright.worktree.config.js e2e/scene-theme.spec.js --trace off`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/scene3d/theme.js src/scene3d/index.js tests/e2e/scene-theme.spec.js
git commit -m "Translate a theme's colors for the 3D board"
```

---

### Task 5: The scene

**Files:**

- Create: `src/scene3d/geometry.js`, `src/scene3d/materials.js`, `src/scene3d/lights.js`, `src/scene3d/scene.js`
- Modify: `src/scene3d/index.js`
- Test: `tests/e2e/board-3d.spec.js`

**Interfaces:**

- Consumes: `Layout` and `squares()` and `pieceTransforms()` output (Task 2); `Camera` (Task 3); `SceneTheme` (Task 4); `dimensions` (Task 2). `RoundedBoxGeometry` from `three/examples/jsm/geometries/RoundedBoxGeometry.js`, `RoomEnvironment` from `three/examples/jsm/environments/RoomEnvironment.js`.
- Produces, from `src/scene3d/index.js`: `export { createScene } from "./scene";`
- Produces, in `tests/e2e/board-3d.spec.js` (Step 1), for Tasks 6 and 8: `hasWebGL`, `blockWebGL`, `buildScene`, `dropScene`, `luminance`.

  `createScene(canvas, { pixelRatio = Math.min(window.devicePixelRatio, 1.5), shadowSize = 1024, rig = "soft", onContextLost, onContextRestored } = {}) => Scene | null`

  Returns `null`, without throwing or logging, when `canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" })` returns nothing; otherwise hands that context to `WebGLRenderer` as `context`. The defaults are plan 3's Medium tier.

  | Method                           | Does                                                                                                                                   | Redraws shadows |
  | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
  | `setSize(width, height)`         | The canvas's CSS size.                                                                                                                 | no              |
  | `setLayout(layout)`              | Rebuilds frame, board, panel, table and lights.                                                                                        | yes             |
  | `setTheme(sceneTheme)`           | Every color, and the clear color (`table`).                                                                                            | yes             |
  | `setSquares(squares)`            | Which square is where, and which are dark.                                                                                             | no              |
  | `setPieces(pieces, pieceCounts)` | `pieceTransforms()`'s list; `pieceCounts` is `config.pieceCounts`, the capacity.                                                       | yes             |
  | `setCamera(camera)`              | From `cameraFor`.                                                                                                                      | no              |
  | `setPaused(paused)`              | While paused, `invalidate` does nothing. Unpausing invalidates.                                                                        | no              |
  | `invalidate()`                   | Asks for one frame at the next animation frame; many calls make one frame. Every setter calls it.                                      | -               |
  | `render()`                       | Draws one frame now, redrawing the shadow maps first if a setter marked them, and withdraws any frame `invalidate` had asked for.      | -               |
  | `stats()`                        | `{ frames, shadowFrames, calls, triangles }`: frames drawn, frames that redrew shadows, and the last frame's draw calls and triangles. | -               |
  | `readPixel(x, y)`                | Renders, then returns `[r, g, b]` (0-255) at a point in CSS px from the canvas's top-left. For tests and the builder's own checks.     | -               |
  | `dispose()`                      | Frees everything and cancels a pending frame.                                                                                          | -               |

  There is no frame loop: a frame is drawn only by `invalidate` or `render`. Plan 3 adds animation by calling `invalidate` from a clock; nothing here needs to change for it.

**What is in the scene** _(the prototype's `build()` and `buildLights()`, made general; read them first)_:

- **Pieces:** six `InstancedMesh`es, one per player and kind, so more pieces never cost more draw calls _(design §8)_. Flats and walls share one geometry, `RoundedBoxGeometry(FLAT_SIZE, FLAT_THICKNESS, FLAT_SIZE, 4, FLAT_RADIUS)`; capstones are the prototype's lathe profile (`CAP`, `main.js:291-299`) with the dimensions above. Flats use the player's `flat` color; walls and capstones `special`. Capacity is `pieceCounts[color].flat` for flats and walls and `.cap` for capstones; rebuild the meshes when the counts change. Each piece's matrix, from its record:
  - flat: center at `(x, y + FLAT_THICKNESS / 2, z)`.
  - wall: center at `(x, y + FLAT_SIZE / 2, z)`, turned on edge then by `yaw` about `y`: `Ry(yaw) · Rz(π/2)` (`main.js:369`).
  - cap: base at `(x, y, z)`.
    All cast and receive shadows.
- **The rim** _(design §5: "a darker rim on each piece"; the rule is the planner's call, the shader the builder's)_: in the piece's own coordinates, take the distances from the fragment to the faces of its bounding box (for a capstone: to its side, and to the nearer of top and base). Where the second-smallest is under `0.0146 + rimWidth`, the color is the rim color, with an edge a pixel soft. `0.0146` is that distance at the middle of a `0.05` rounded edge, so a border width of 0 gives no rim, 1 a line along every edge, 2 most of the rounding. Inject it into the material with `onBeforeCompile`, as the prototype injects its patterns.
- **Board:** one `InstancedMesh` of unit planes at `y = 0`, one per square, colored `squares[dark ? 1 : 0]` through instance colors (Task 8 adds each theme's board style to this). **Panel:** a plane over `layout.panel` at `y = 0`, when there is one. **Frame:** the prototype's extrusion (`main.js:467-475`): outer outline `layout.frame` with corners rounded by `FRAME_CORNER` (no more than half the frame's shorter side), a hole of `layout.hole` whose panel-side corners are rounded by `layout.panelRadius`, depth `FRAME_DEPTH`, bevel `FRAME_BEVEL`, top at `y = LIP`. **Table:** a plane 400 squares across at `y = LIP − FRAME_DEPTH`. Board, panel and table receive shadows; the frame casts and receives.
- **Materials** (`materials.js`): `MeshPhysicalMaterial` for pieces (roughness 0.5), `MeshStandardMaterial` for board and panel (0.8), frame (0.6) and table (0.9); all metalness 0. Set colors with `color.set("#rrggbb")` so three.js converts from sRGB.
- **Lights** (`lights.js`, `createLights(layout, { rig, shadowSize })`): both of the prototype's rigs, Soft by default _(the setting is plan 4's)_. Every lamp is white, `#ffffff`. With `H = 2.24 ×` half the diagonal of `layout.bounds` (12 for the prototype's board) and everything centered over `layout.center`:
  - Single: one spot at height `H`, intensity `3.47 × H² × LIGHT_SCALE`.
  - Soft: one at `H`, intensity `1.32 × H² × LIGHT_SCALE`, and four at height `0.958 H`, `0.217 H` out along both diagonals, each `0.569 × H² × LIGHT_SCALE`.
  - Each spot: angle `0.62`, penumbra `1`, decay `2`, aimed at the center; shadow camera near `0.667 H`, far `1.42 H`, radius `4`, `blurSamples` `12`, bias `-0.0005`; map size `shadowSize` for the center lamp and `max(256, shadowSize / 2)` for the ring.
  - Fill: `HemisphereLight("#ffffff", "#444444", 0.2)`, and `scene.environment` from `PMREMGenerator.fromScene(new RoomEnvironment(), 0.04)` at `environmentIntensity` `0.3`. Both generated, neither tinted.
- **The board never moves** in the world; only the camera does. Lights are fixed to the board, so a tilt cannot change a shadow _(design §3)_.
- **Renderer:** `shadowMap.enabled`, `shadowMap.type = VSMShadowMap`, `shadowMap.autoUpdate = false` (set `needsUpdate` for a frame that must redraw them), `toneMapping = NoToneMapping`. The camera is a `PerspectiveCamera` or an `OrthographicCamera` (`±halfHeight × aspect`, `±halfHeight`) given `position`, `quaternion`, `near`, `far`.
- **Context loss:** on the canvas's `webglcontextlost`, prevent the default and call `onContextLost`; on `webglcontextrestored`, mark shadows for redrawing and call `onContextRestored`.

- [ ] **Step 1: Write the failing tests**

In `tests/e2e/board-3d.spec.js`, add `loadPTN` to the `require("./helpers")` line, which becomes `const { test, expect, openApp, loadPTN } = require("./helpers");`, and add:

```js
const hasWebGL = (page) =>
  page.evaluate(() =>
    Boolean(document.createElement("canvas").getContext("webgl2"))
  );
// Run in a page before it loads, so that no WebGL context can be made there
const blockWebGL = () => {
  const getContext = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    return /webgl/.test(type) ? null : getContext.call(this, type, ...rest);
  };
};
// Builds a scene on a canvas of its own, 800 x 500, showing the current game
// from above and a little tilted. Leaves it at window.__scene with what was
// given to it, for the test to probe.
const buildScene = (page) =>
  page.evaluate(async () => {
    const s = await window.app.$scene3d();
    const { state, getters } = window.app.$store;
    const canvas = document.createElement("canvas");
    canvas.style.cssText =
      "position:fixed;left:0;top:0;width:800px;height:500px;z-index:9999";
    document.body.appendChild(canvas);
    const scene = s.createScene(canvas, { pixelRatio: 1, shadowSize: 256 });
    if (!scene) return false;
    const metrics = {
      space: { width: 800, height: 500 },
      origin: { x: 400, y: 250 },
      width: 465,
      height: 395.2,
      cols: [0, 360, 105],
      rows: [0, 35.2, 360, 0, 0],
      em: 15.75,
    };
    const layout = s.layout.boardLayout(metrics, { size: 6 });
    const camera = (rotation) =>
      s.camera.cameraFor({
        matrix: s.camera.cssMatrix({ rotation }),
        metrics,
        layout,
        perspective: 1200,
      });
    const pieces = () =>
      s.layout.pieceTransforms({
        pieces: state.game.board.pieces,
        config: state.game.config,
        transform: [0, 0],
        showUnplayed: true,
      });
    scene.setSize(800, 500);
    scene.setLayout(layout);
    scene.setTheme(s.theme.sceneTheme(getters["ui/theme"]("classic")));
    scene.setSquares(s.layout.squares({ size: 6, transform: [0, 0] }));
    scene.setPieces(pieces(), state.game.config.pieceCounts);
    scene.setCamera(camera([0, 0.3]));
    window.__scene = {
      scene,
      canvas,
      camera,
      pieces,
      project: (rotation, p) => s.camera.project(camera(rotation), p),
    };
    return true;
  });
const dropScene = (page) =>
  page.evaluate(() => {
    if (!window.__scene) return;
    window.__scene.scene.dispose();
    window.__scene.canvas.remove();
    window.__scene = null;
  });
const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

test("without WebGL there is no scene, and no error", async ({ page }) => {
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(blockWebGL);
  await openApp(fresh);
  expect(
    await fresh.evaluate(async () => {
      const { createScene } = await window.app.$scene3d();
      return createScene(document.createElement("canvas"));
    })
  ).toBe(null);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await fresh.close();
});

test("a position is drawn in the theme's colors", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  // After the swap a1 is black's and f6 white's; then white's b1, black's e6
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  const at = (point) =>
    page.evaluate((point) => {
      const { scene, project } = window.__scene;
      return scene.readPixel(...project([0, 0.3], point));
    }, point);
  // Each piece against the bare square beside it, on the side nearer the
  // lamp, where the light is the same and no shadow falls
  const whiteFlat = luminance(await at([-1.5, 0.19, 2.5])); // on top of b1
  const byWhite = luminance(await at([-0.5, 0, 2.5])); // c1
  const blackFlat = luminance(await at([1.5, 0.19, -2.5])); // on top of e6
  const byBlack = luminance(await at([0.5, 0, -2.5])); // d6
  const table = luminance(await at([-3.9, -0.25, 3.4])); // beyond the frame
  expect(whiteFlat).toBeGreaterThan(byWhite + 10);
  expect(byBlack).toBeGreaterThan(blackFlat + 10);
  expect(byWhite).toBeGreaterThan(table + 10);
  await dropScene(page);
});

test("frames are drawn on demand, and shadows only when the scene changes", async ({
  page,
}) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  const stats = () => page.evaluate(() => window.__scene.scene.stats());
  // All of buildScene's setters made one frame between them
  await expect
    .poll(async () => (await stats()).frames, { timeout: 30000 })
    .toBe(1);
  expect((await stats()).shadowFrames).toBe(1);
  await page.waitForTimeout(600);
  expect((await stats()).frames).toBe(1); // at rest, nothing is drawn
  await page.evaluate(() => {
    const { scene, camera } = window.__scene;
    scene.setCamera(camera([0.4, 0.8]));
    scene.render();
  });
  expect(await stats()).toMatchObject({ frames: 2, shadowFrames: 1 }); // a tilt
  await page.evaluate(() => {
    const { scene, pieces } = window.__scene;
    scene.setPieces(
      pieces().slice(2),
      window.app.$store.state.game.config.pieceCounts
    );
    scene.render();
  });
  expect(await stats()).toMatchObject({ frames: 3, shadowFrames: 2 }); // a move
  await page.evaluate(() => {
    const { scene } = window.__scene;
    scene.setPaused(true);
    scene.invalidate();
  });
  await page.waitForTimeout(300);
  expect((await stats()).frames).toBe(3);
  await dropScene(page);
});

test("more pieces don't cost more draws", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6 3. Cc3 Cd4 4. Sb2 Se5');
  expect(await buildScene(page)).toBe(true);
  // Every kind of piece is on the board either way; `fewer` leaves only the
  // bottom piece of each reserve stack
  const calls = (fewer) =>
    page.evaluate((fewer) => {
      const { scene, pieces } = window.__scene;
      const all = pieces();
      scene.setPieces(
        fewer ? all.filter((p) => p.y === 0 || p.x < 3) : all,
        window.app.$store.state.game.config.pieceCounts
      );
      scene.render();
      return scene.stats().calls;
    }, fewer);
  expect(await calls(false)).toBe(await calls(true));
  await dropScene(page);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx playwright test -c playwright.worktree.config.js e2e/board-3d.spec.js --trace off`
Expected: FAIL, `createScene is not a function`.

- [ ] **Step 3: Write `geometry.js` and `materials.js`**

`geometry.js` exports `flatGeometry()`, `capGeometry()`, `frameGeometry(layout)`; `materials.js` exports `pieceMaterial({ color, rim, rimWidth, shape })` (`shape` is `"box"` or `"cylinder"`) and `surfaceMaterial(color, roughness)`, with the colors changeable afterwards without recompiling.

- [ ] **Step 4: Write `lights.js`** with `LIGHT_SCALE = 0.8` to start.

- [ ] **Step 5: Write `scene.js`**, and export `createScene` from `index.js`.

- [ ] **Step 6: Run the tests**

Run: `WEBGL_ARGS="--use-angle=gl" npx playwright test -c playwright.worktree.config.js e2e/board-3d.spec.js --trace off`, then once more without `WEBGL_ARGS` (software rendering; slow, and it must still pass).
Expected: PASS both ways.

- [ ] **Step 7: Look, and settle the light**

With a throwaway script (see Global Constraints), build the scene as `buildScene` does, at 1280×800, in the themes `classic`, `bubbletron` and `paper`, on a position with flats, walls, capstones and a stack of five, from `[0, 0]`, `[0, 0.65]` and `[0.7, 0.9]`. Then:

- Adjust `LIGHT_SCALE` until `readPixel` on top of a classic white flat near the board's center is as close to `#cfd8dc` (207, 216, 220) as it gets with no channel at 255, and leave a comment beside it saying how it was set. _(Design §4: an untextured piece shows its theme color as closely as lighting allows.)_
- Report: the pixel you read for the white flat, a black flat (`#546e7a`) and a bare square (`#90a4ae`); whether shadows are soft and sit under the pieces; whether walls stand on edge at 45°, each player's the opposite way; whether the rim is visible on bubbletron's flats (which are the color of the board); anything that looks wrong.

- [ ] **Step 8: Commit**

```bash
git add src/scene3d/geometry.js src/scene3d/materials.js src/scene3d/lights.js src/scene3d/scene.js src/scene3d/index.js tests/e2e/board-3d.spec.js
git commit -m "Draw the board, pieces, light and shadow with three.js"
```

---

### Task 6: The 3D view shows the scene

**Files:**

- Create: `src/components/board/BoardScene.vue`
- Modify: `src/components/board/Board.vue`
- Modify: `src/scene3d/index.js`, `src/i18n/en-us/index.js`, `src/i18n/en-us/usage.md:188`
- Test: `tests/e2e/board-3d.spec.js`

**Interfaces:**

- Consumes: `this.$scene3d()` (Task 1); `layout.measure`, `layout.boardLayout`, `layout.squares`, `layout.pieceTransforms` (Task 2); `camera.perspectiveDistance`, `camera.cssTransform`, `camera.fit`, `camera.cameraFor` (Task 3); `theme.sceneTheme` (Task 4); `createScene` and its `Scene` (Task 5). The getter `ui/boardView` (`"2d" | "2.5d" | "3d"`). `this.notifyWarning(key)` (`src/boot/utilities.js`), which looks the key up under `warning` in i18n. In the tests: `setUI` (from `tests/e2e/scene-helpers.js`, Task 2), `sceneRequests` (Task 1), `hasWebGL` and `blockWebGL` (Task 5).
- Produces:
  - In `tests/e2e/board-3d.spec.js` (Step 1), for Tasks 7 and 8: `choose`, `find`, `showing`, `NOTICE`, and the `describe("with WebGL")` block, whose `beforeEach` leaves `window.__vm.Board` and `window.__vm.BoardScene` set.
  - `src/scene3d/index.js`: `export { default as BoardScene } from "../components/board/BoardScene.vue";`
  - `BoardScene.vue`, name `"BoardScene"`, root `<canvas class="board-scene-canvas">`. Props: `wanted: Boolean`, `metrics: Object`, `layout: Object`, `perspective: Number`, `transform: String`, `container: Function` (returns `.board-container`). Emits `ready` (after its first frame, and again after a restored context), `unavailable` (no WebGL), `lost` (context lost). Plain instance properties, set in `mounted`, not in `data`: `scene` (the `Scene`) and `camera` (the last `Camera` given to it). Tests and plan 3 read them.
  - `Board.vue`: data `scene3d` (`null`, then a frozen `{ BoardScene, layout, camera, dimensions }` from the module), `sceneState` (`"idle" | "loading" | "loaded" | "ready" | "lost" | "failed"`), `sceneMetrics`; computed `sceneWanted`, `sceneShowing`, `sceneLayout`, `scenePerspective`, `sceneFit`. The class `board-scene` on `.board-space` while `sceneShowing`.

**The rule.** The scene shows when all of these hold; otherwise the board is exactly the 2.5D board (`board3D` is true in both, so nothing else needs to know):

| Condition                                 | Otherwise                                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `ui/boardView` is `"3d"`                  | 2D or 2.5D, as chosen. The chunk is never requested.                                                       |
| The layout is not vertical (`isVertical`) | 2.5D. The chunk is not requested. _(Vertical layout is plan 6's.)_                                         |
| The chunk has loaded                      | 2.5D while it loads; 2.5D for good if it fails to load, silently.                                          |
| A WebGL2 context was made                 | 2.5D, and `notifyWarning("noWebGL")` once per page load. _(planner's call: once per load, not once ever.)_ |
| The context is not lost                   | 2.5D until it is restored.                                                                                 |
| The first frame has been drawn            | 2.5D until then.                                                                                           |

**`Board.vue`, what changes** (line numbers are today's):

- **Loading** (new method `loadScene`): if `sceneState` is `"idle"`, set `"loading"` and call `this.$scene3d()`; on success `this.scene3d = Object.freeze({ BoardScene, layout, camera, dimensions })` (frozen so Vue doesn't walk three.js) and `"loaded"`; on failure `"failed"`. The watcher on `sceneWanted`, `immediate`, calls it when true.
- **`sceneWanted`**: `this.$store.getters["ui/boardView"] === "3d" && !this.isVertical`.
- **`sceneShowing`**: `sceneWanted && sceneState === "ready" && Boolean(sceneLayout)`.
- **Measuring** (new method `measureScene`): returns at once unless `sceneWanted && scene3d`; else `this.sceneMetrics = Object.freeze(this.scene3d.layout.measure(this.$refs.wrapper, this.$refs.container))`. Called at the end of `resizeSquare`, `resizeBoard` and `resizeSpace` (640-656), on the next tick after `sceneWanted` turns true or `staticRatio` changes while `sceneWanted`, and when the chunk loads. `sceneLayout` is `boardLayout(sceneMetrics, { size: config.size })` while `sceneWanted`, else `null` (and `null` before either exists). `scenePerspective` (below) is likewise `0` unless `sceneWanted`.
- **Out of 3D, every new watcher and handler stops at the check**, so in 2D and 2.5D nothing is measured, laid out or followed (Global Constraints):

  | Watcher or handler                                   | When `sceneWanted` is false                                                                      |
  | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
  | watcher on `sceneWanted` (`immediate`)               | returns. When true: `loadScene()`, then `measureScene` on the next tick.                         |
  | watcher on `staticRatio`                             | returns. When true: `measureScene` on the next tick.                                             |
  | watcher on `sceneShowing`                            | never fires: `sceneShowing` stays `false`. It fires only on entering or leaving the scene.       |
  | `resizeSquare`, `resizeBoard`, `resizeSpace`         | their `measureScene()` call returns at once.                                                     |
  | `CSS3DTransform`, `zoomFit`                          | read `sceneShowing` (`false`) and go on as today.                                                |
  | `sceneShowing`, `sceneLayout`, `scenePerspective`    | `false`, `null`, `0`, without evaluating anything else (`sceneWanted` is tested first).          |
  | `BoardScene`'s computeds and watchers (once mounted) | `pieces`, `squares`, `colors` are `null`; its watchers, but the one on `wanted`, return at once. |

- **The transform** (`CSS3DTransform`, 543-557): when `sceneShowing`, return `scene3d.camera.cssTransform({ rotation: this.boardRotation, ...this.sceneFit })`, where `sceneFit` is `camera.fit({ rotation: boardRotation, metrics: sceneMetrics, layout: sceneLayout, perspective: scenePerspective })` and `scenePerspective` is `camera.perspectiveDistance({ screenHeight: this.$q.screen.height, perspective: this.$store.state.ui.perspective, orthographic: this.orthographic })`. Otherwise unchanged. The drag, the reset and the stored rotation are untouched: they only ever set `boardRotation`.
- **The 2.5D fit must not run on the scene:** `zoomFit` (784) starts with `if (this.sceneShowing) return;` (it measures stones that are not there). A watcher on `sceneShowing` calls `zoomFitAfterDelay()` when it turns false.
- **The switch is immediate:** when `sceneShowing` changes, the container's `transform` transition is off for that update (a class for one animation frame, as `rotating` does at 944), because the 2.5D and 3D transforms are not the same kind and must not be blended. _(Plan 6 replaces this with the cross-fade.)_
- **Template:**
  - First child of `.board-space` (before line 16): `<component :is="scene3d.BoardScene" v-if="scene3d" v-show="sceneShowing" :wanted="sceneWanted" :metrics="sceneMetrics" :layout="sceneLayout" :perspective="scenePerspective" :transform="CSS3DTransform" :container="() => $refs.container" @ready="sceneState = 'ready'" @lost="sceneState = 'lost'" @unavailable="sceneUnavailable" />`.
  - `.squares` (97), `.pieces` (100) and `<AnalysisOverlay />` (108) get `v-if="!sceneShowing"`; the `.evaluation` block (75-87) gets `&& !sceneShowing`. Everything else stays: the grid, the header, `.unplayed-bg`, `.board` with its resize observer, the axes.
- **Style**, under `.board-space.board-scene`: `.board-container { transition-property: transform; }` (its width must not ease, or the frame lags the header); `.board, .unplayed-bg { background: none; }`. And `.board-scene-canvas { position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; }`. The canvas comes before `.board-container`, which has `z-index: 0`, so the DOM is over it.
- **`sceneUnavailable`**: sets `sceneState = "failed"` and, the first time in this page load (a module-level flag), calls `this.notifyWarning("noWebGL")`.

**`BoardScene.vue`** (it imports from the files of `src/scene3d/` directly, never from its index, which imports it):

- Reads the store only while `wanted`: computed `pieces` (`pieceTransforms` of `state.game.board.pieces`, `state.game.config`, `state.ui.boardTransform`, `state.ui.unplayedPieces`), `squares` (`layout.squares` of the size and `boardTransform`) and `colors` (`sceneTheme(state.ui.theme)`) each return `null` when `wanted` is false, so that in 2D and 2.5D they depend on nothing and never recompute.
- `mounted`: `this.scene = createScene(this.$el, { onContextLost, onContextRestored })`. If `null`, emit `unavailable` and stop.
- Watchers hand each to its setter, exactly as Task 5 declares them, when it changes and is not `null`: `setLayout(layout)`, `setTheme(colors)`, `setSquares(squares)`, `setPieces(pieces, state.game.config.pieceCounts)`, and the canvas's size as `setSize(metrics.space.width, metrics.space.height)`. A watcher on `wanted` calls `setPaused(!wanted)`. When everything has been given once, `render()` and emit `ready`.
- **The camera follows the DOM.** Whenever `transform`, `metrics`, `layout` or `perspective` changes while `wanted` (the watchers return at once otherwise: in 2.5D `transform` changes with every tilt), start following: on each animation frame, read `new DOMMatrix(getComputedStyle(this.container()).transform).toFloat64Array()`; if it differs from the last one read, `this.camera = cameraFor({ matrix, metrics, layout, perspective })` and `scene.setCamera(this.camera)`; stop after two frames with no change. This is what keeps the canvas on the DOM during the tilt's CSS transition, and it is the only time frames follow one another.
- `onContextLost` emits `lost`; `onContextRestored` gives the scene everything again, renders, and emits `ready`.
- `beforeDestroy`: `scene.dispose()`.

The scene is made once and kept while `Board` lives; out of the 3D view it is paused and hidden, and costs no frames. _(planner's call: it keeps its GPU memory, in exchange for an instant return and for plan 6's cross-fade.)_

- [ ] **Step 1: Write the failing tests**

Add to `tests/e2e/board-3d.spec.js`, with `const { compressToEncodedURIComponent: compress } = require("lz-string");` at its head, as `board-view.spec.js:2` has:

```js
const choose = (page, value) =>
  page.evaluate((value) => {
    const r = window.app.$settingsRegistry;
    return r.setValue(window.app.$store.dispatch, r.byId("ui:board3D"), value);
  }, value);
// The component with this name, as window.__vm[name]
const find = (page, name) =>
  page.evaluate((name) => {
    const walk = (vm) =>
      vm.$options.name === name ? vm : vm.$children.map(walk).find(Boolean);
    window.__vm = { ...(window.__vm || {}), [name]: walk(window.app) };
    return Boolean(window.__vm[name]);
  }, name);
const showing = (page) => page.locator(".board-space.board-scene");
const NOTICE = /can't draw the 3D board/;

test("choosing 3D is what loads the scene", async ({ page }) => {
  await setUI(page, "board3D", false);
  await openApp(page);
  await choose(page, "2.5d");
  await page.waitForTimeout(500);
  expect(await sceneRequests(page)).toBe(0);
  await choose(page, "3d");
  await expect.poll(() => sceneRequests(page)).toBeGreaterThan(0);
});

test("without WebGL the 2.5D board shows, and says so once", async ({
  page,
}) => {
  const fresh = await page.context().newPage();
  const errors = [];
  fresh.on("pageerror", (error) => errors.push(error.message));
  await fresh.addInitScript(blockWebGL);
  await openApp(fresh);
  // Count the notices as they appear: one that has timed out still counts
  await fresh.evaluate((source) => {
    window.__notices = 0;
    new MutationObserver((records) =>
      records.forEach((record) =>
        record.addedNodes.forEach((node) => {
          if (node.nodeType === 1 && new RegExp(source).test(node.textContent))
            window.__notices++;
        })
      )
    ).observe(document.body, { childList: true, subtree: true });
  }, NOTICE.source);
  const notices = () => fresh.evaluate(() => window.__notices);
  await choose(fresh, "3d");
  await expect.poll(notices).toBe(1);
  await expect(
    fresh.locator(".q-notification", { hasText: NOTICE })
  ).toHaveCount(1);
  await expect(fresh.locator(".board-space.board-3D")).toHaveCount(1);
  await expect(showing(fresh)).toHaveCount(0);
  expect(
    await fresh.locator(".board-container .stone").count()
  ).toBeGreaterThan(0);
  expect(
    await fresh.locator(".board-container").evaluate((el) => el.style.transform)
  ).toContain("scale(");
  await choose(fresh, "2d");
  await choose(fresh, "3d");
  await fresh.waitForTimeout(500);
  expect(await notices()).toBe(1);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await choose(fresh, "2d");
  await fresh.close();
});

test("an embed without WebGL shows 2.5D", async ({ page }) => {
  const host = await page.context().newPage();
  const errors = [];
  host.on("pageerror", (error) => errors.push(error.message));
  await host.addInitScript(blockWebGL); // runs in the frame too
  await host.route("**/embed-host", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<iframe id="embed" style="width:900px;height:700px" src="/${compress(
        '[Size "5"]\n\n1. a1 e5'
      )}&board3D=true"></iframe>`,
    })
  );
  await host.goto("/embed-host");
  const frame = host.frameLocator("#embed");
  await expect(frame.locator(".board-space.board-3D")).toHaveCount(1);
  await expect(frame.locator(".board-container .stone").first()).toBeVisible();
  await expect(frame.locator(".board-space.board-scene")).toHaveCount(0);
  expect(errors.filter((message) => !/Game not found/.test(message))).toEqual(
    []
  );
  await host.close();
});

test("a vertical layout shows the 2.5D board", async ({ page }) => {
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 500, height: 800 });
  await setUI(page, "board3D", false);
  await openApp(page);
  await expect
    .poll(() => page.evaluate(() => window.app.$store.state.ui.isVertical))
    .toBe(true);
  await choose(page, "3d");
  await page.waitForTimeout(800);
  expect(await sceneRequests(page)).toBe(0);
  await expect(showing(page)).toHaveCount(0);
  expect(await page.locator(".board-container .stone").count()).toBeGreaterThan(
    0
  );
  await page.setViewportSize(viewport);
});

test.describe("with WebGL", () => {
  test.beforeEach(async ({ page }) => {
    test.skip(!(await hasWebGL(page)), "no WebGL");
    await setUI(page, "showPTN", false);
    await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6 3. b2 Sd3');
    await choose(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await find(page, "Board");
    await find(page, "BoardScene");
  });

  test("3D shows the scene in place of the DOM board", async ({ page }) => {
    await expect(page.locator(".board-scene-canvas")).toBeVisible();
    await expect(page.locator(".board-container .stone")).toHaveCount(0);
    await expect(page.locator(".board-container .square")).toHaveCount(0);
    await expect(page.locator(".turn-indicator")).toBeVisible();
    await expect(page.locator(".board-space.board-3D")).toHaveCount(1);
    expect(
      await page
        .locator(".board-container")
        .evaluate((el) => el.style.transform)
    ).toContain("scale3d(");
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().frames)
    ).toBeGreaterThan(0);
    // The canvas fills the space
    const box = (selector) =>
      page.locator(selector).evaluate((el) => {
        const b = el.getBoundingClientRect();
        return [b.left, b.top, b.width, b.height];
      });
    expect(await box(".board-scene-canvas")).toEqual(await box(".board-space"));
  });

  test("the DOM over the canvas lines up with the scene", async ({ page }) => {
    const worst = () =>
      page.evaluate(async () => {
        const { camera } = await window.app.$scene3d();
        const s = document
          .querySelector(".board-space")
          .getBoundingClientRect();
        const b = document.querySelector(".board").getBoundingClientRect();
        const pts = [
          [-3, -3],
          [3, -3],
          [-3, 3],
          [3, 3],
        ].map(([x, z]) =>
          camera.project(window.__vm.BoardScene.camera, [x, 0, z])
        );
        const xs = pts.map((p) => s.left + p[0]),
          ys = pts.map((p) => s.top + p[1]);
        return Math.max(
          Math.abs(Math.min(...xs) - b.left),
          Math.abs(Math.max(...xs) - b.right),
          Math.abs(Math.min(...ys) - b.top),
          Math.abs(Math.max(...ys) - b.bottom)
        );
      });
    for (const rotation of [
      [0, 0.65],
      [0.6, 0.8],
      [1.2, 1.1],
      [0, 0],
    ]) {
      await page.evaluate(
        (rotation) => (window.__vm.Board.boardRotation = rotation),
        rotation
      );
      // The tilt eases; the camera follows it to the end
      await expect
        .poll(worst, { timeout: 30000, message: String(rotation) })
        .toBeLessThan(0.5);
    }
    // After a resize, too
    await setUI(page, "showPTN", true);
    await page.waitForTimeout(800);
    await expect.poll(worst, { timeout: 30000 }).toBeLessThan(0.5);
    // At no tilt the board is where the 2D board is
    const scene = await page.locator(".board").evaluate((el) => {
      const b = el.getBoundingClientRect();
      return [b.left, b.top, b.width];
    });
    await choose(page, "2d");
    const flat = await page.locator(".board").evaluate((el) => {
      const b = el.getBoundingClientRect();
      return [b.left, b.top, b.width];
    });
    flat.forEach((v, i) => expect(Math.abs(v - scene[i])).toBeLessThan(0.5));
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
  });

  test("the scene follows the position", async ({ page }) => {
    // On top of b2, where white's third flat lands
    const b2 = () =>
      page.evaluate(async () => {
        const { camera } = await window.app.$scene3d();
        const { scene, camera: cam } = window.__vm.BoardScene;
        const [r, g, b] = scene.readPixel(
          ...camera.project(cam, [-1.5, 0.19, 1.5])
        );
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      });
    const withFlat = await b2();
    await page.evaluate(() => window.app.$store.dispatch("game/FIRST"));
    await expect
      .poll(async () => withFlat - (await b2()), { timeout: 30000 })
      .toBeGreaterThan(10);
    await page.evaluate(() => window.app.$store.dispatch("game/LAST"));
    await expect
      .poll(async () => Math.abs(withFlat - (await b2())), { timeout: 30000 })
      .toBeLessThan(3);
    // Another game, another size: the scene has that board, and nothing throws
    await loadPTN(page, '[Size "8"]\n\n1. a1 h8 2. Cd4');
    await expect
      .poll(() => page.evaluate(() => window.__vm.Board.sceneLayout.size))
      .toBe(8);
    await expect(showing(page)).toHaveCount(1);
  });

  test("a board at rest draws nothing, and a tilt leaves the shadows alone", async ({
    page,
  }) => {
    const stats = () =>
      page.evaluate(() => window.__vm.BoardScene.scene.stats());
    // Wait for it to come to rest: the same frame count half a second apart
    let last = -1;
    await expect
      .poll(
        async () => {
          const { frames } = await stats();
          const same = frames === last;
          last = frames;
          return same;
        },
        { timeout: 30000, intervals: [500] }
      )
      .toBe(true);
    const before = await stats();
    await page.waitForTimeout(800);
    expect((await stats()).frames).toBe(before.frames);
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0.3, 0.9]));
    await expect
      .poll(async () => (await stats()).frames, { timeout: 30000 })
      .toBeGreaterThan(before.frames);
    expect((await stats()).shadowFrames).toBe(before.shadowFrames);
    await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
    await expect
      .poll(async () => (await stats()).shadowFrames, { timeout: 30000 })
      .toBeGreaterThan(before.shadowFrames);
    await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
  });

  test("a lost context falls back and comes back", async ({ page }) => {
    const lose = await page.evaluate(() => {
      const gl = window.__vm.BoardScene.$el.getContext("webgl2");
      window.__lose = gl.getExtension("WEBGL_lose_context");
      if (window.__lose) window.__lose.loseContext();
      return Boolean(window.__lose);
    });
    test.skip(!lose, "this browser can't lose a context on request");
    await expect(showing(page)).toHaveCount(0);
    await expect(page.locator(".board-container .stone").first()).toBeVisible();
    await page.evaluate(() => window.__lose.restoreContext());
    await expect(showing(page)).toHaveCount(1, { timeout: 30000 });
    await expect(page.locator(".board-container .stone")).toHaveCount(0);
  });

  test("leaving 3D gives the 2.5D board back", async ({ page }) => {
    await choose(page, "2.5d");
    await expect(showing(page)).toHaveCount(0);
    await expect(page.locator(".board-scene-canvas")).toBeHidden();
    expect(
      await page.locator(".board-container .stone").count()
    ).toBeGreaterThan(0);
    await expect
      .poll(() =>
        page.locator(".board-container").evaluate((el) => el.style.transform)
      )
      .toContain("scale(");
    const frames = await page.evaluate(
      () => window.__vm.BoardScene.scene.stats().frames
    );
    await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
    await page.waitForTimeout(600);
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().frames)
    ).toBe(frames);
  });

  test("out of 3D nothing is measured or followed for the scene", async ({
    page,
  }) => {
    for (const view of ["2.5d", "2d"]) {
      await choose(page, view);
      await expect(showing(page)).toHaveCount(0);
      await page.evaluate(() => {
        const { Board, BoardScene } = window.__vm;
        window.__before = {
          metrics: Board.sceneMetrics,
          camera: BoardScene.camera,
        };
      });
      // A resize, a tilt and a move: in 3D each would measure or follow
      await setUI(page, "showPTN", true);
      await page.evaluate(() => (window.__vm.Board.boardRotation = [0.3, 0.9]));
      await page.evaluate(() => window.app.$store.dispatch("game/PREV", {}));
      await page.waitForTimeout(800);
      expect(
        await page.evaluate(() => {
          const { Board, BoardScene } = window.__vm;
          return [
            Board.sceneMetrics === window.__before.metrics, // measure never ran
            BoardScene.camera === window.__before.camera, // nothing followed
            Board.sceneLayout,
            Board.scenePerspective,
          ];
        }),
        view
      ).toEqual([true, true, null, 0]);
      await setUI(page, "showPTN", false);
      await page.evaluate(() => (window.__vm.Board.boardRotation = [0, 0.65]));
    }
  });
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx playwright test -c playwright.worktree.config.js e2e/board-3d.spec.js --trace off`
Expected: the new tests FAIL (no notice appears; `.board-space.board-scene` never appears). "an embed without WebGL shows 2.5D" and "a vertical layout shows the 2.5D board" already pass: they pin today's behavior.

- [ ] **Step 3: The string and the docs**

`src/i18n/en-us/index.js`, under `warning`, between `logIn` and `trimToBoard`:
`noWebGL: "This browser can't draw the 3D board, so the 2.5D board is shown instead.",`

`src/i18n/en-us/usage.md`, the first paragraph of "Board Views", becomes:

```md
While the 2D view gives a more analytical view of the board, the 2.5D view tilts it, and the 3D view shows it as a lit board with solid pieces, to offer some semblance of how the game might look on a physical board.
```

- [ ] **Step 4: Write `BoardScene.vue`** and export it from `src/scene3d/index.js`.

- [ ] **Step 5: Change `Board.vue`** as listed under "what changes".

- [ ] **Step 6: Run the tests**

Run: `WEBGL_ARGS="--use-angle=gl" npx playwright test -c playwright.worktree.config.js e2e/board-3d.spec.js e2e/board-view.spec.js e2e/highlight-pieces.spec.js e2e/stack-counts-hotkey.spec.js e2e/no-page-errors.spec.js --trace off`, then `e2e/board-3d.spec.js` once more without `WEBGL_ARGS`.
Expected: PASS.

- [ ] **Step 7: Look**

With a throwaway script, at 1280×800 and at 740×400, screenshot the app in 2D, 2.5D and 3D on a mid-game position (default tilt), and 3D at `[0, 0]` and with Orthographic on. Report: whether the board, panel and header in 3D at `[0, 0]` sit where the 2D screenshot has them; whether the header's bars meet the frame cleanly under tilt; whether anything of the 2D board shows through; the frame's width at each size; anything that looks wrong.

- [ ] **Step 8: Commit**

```bash
git add src/components/board/BoardScene.vue src/components/board/Board.vue src/scene3d/index.js src/i18n/en-us/index.js src/i18n/en-us/usage.md tests/e2e/board-3d.spec.js
git commit -m "Show the scene in the 3D view, and the 2.5D board where it can't run"
```

---

### Task 7: What sits on the frame and over the pieces

**Files:**

- Create: `src/components/board/SceneOverlay.vue`, `src/scene3d/labels.js`
- Modify: `src/scene3d/layout.js` (`axisLabels`, `frameLabels`), `src/scene3d/scene.js` (`setLabels`), `src/scene3d/index.js`, `src/components/board/BoardScene.vue`, `src/components/board/Board.vue`
- Test: `tests/e2e/scene-layout.spec.js`, `tests/e2e/board-3d.spec.js`

**Interfaces:**

- Consumes: everything Task 6 produced; `Layout`, `Metrics`, `squares()`, `pieceTransforms()` (Task 2); `dimensions.LIP`, `PIECE_HEIGHT`; `SceneTheme.text` and `.squares` (Task 4); `isDark` from `src/themes.js`.
- Produces:
  - `layout.axisLabels({ size, transform }) => { x: string[], y: string[] }`: the coordinates left to right and bottom to top, as `Board.vue`'s `xAxis` and `yAxis` (246-265) give them.
  - `layout.frameLabels(layout, metrics, labels) => [{ text, x, z, align }]`, for `labels` from `axisLabels`. A file's letter: `align: "center"`, `x` its column's center, `z = layout.size / 2 + (1.5 − 0.5) × em / unit` (the middle of a line one em high, sitting on the bottom of the band, as `.x-axis` aligns it). A rank's number: `align: "left"`, `x = bounds.x0` (the band's left edge), `z` its row's center. _(planner's call: letters are centered on their columns; the DOM's `space-around` puts a narrow letter up to 1.5 px off.)_
  - `Scene.setLabels(labels, { color, font, em })`: `labels` from `frameLabels` (or `[]`), `font` a CSS font-family, `em` in squares. Does not redraw shadows. `stats()` gains `labels`, the number drawn.
  - `SceneOverlay.vue`, name `"SceneOverlay"`, exported from `src/scene3d/index.js` and added to `Board.vue`'s frozen `scene3d`. No props: it reads the store, and computes `sceneTheme(state.ui.theme)` for itself. Root `<div class="scene-overlay">`.

**The layers** _(design §6)_:

| What                                                              | Where it is drawn                                                                    |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Header: flat counts, names, clocks, komi, move number, eval text  | Today's components, untouched, lifted to the frame's top: `translateZ(LIP squares)`. |
| Coordinates on the frame (`axisLabels` on, `axisLabelsSmall` off) | In the scene, lit, on the frame.                                                     |
| Coordinates in the board (`axisLabelsSmall` on)                   | `SceneOverlay`, on the board's surface.                                              |
| Stack counts                                                      | `SceneOverlay`: centered ones on top of the stack, corner ones on the board.         |

- **Header lift:** `.board-space` gains the style `'--frame-lip'`, `LIP × unit` in px, while `sceneShowing`; under `.board-space.board-scene`, `.turn-indicator`, `.game-timer-container:not(.inline)` and `.move-number-container` get `transform: translateZ(var(--frame-lip))`.
- **Frame coordinates** (`labels.js`): the prototype's `textPlane` (`main.js:409-424`): text drawn on a 2D canvas, used as the map of a transparent, shadow-receiving `MeshStandardMaterial` on a plane at `y = LIP + 0.0015`. One plane for the band under the board and one for the band beside it, redrawn when layout, labels or color change. Font: `400 ${em}px ${font}`, awaited with `document.fonts.load` before drawing; fill `color`; no text shadow. `BoardScene` passes `frameLabels(…)` when `state.ui.axisLabels && !state.ui.axisLabelsSmall`, else `[]`, with `colors.text`, the container's computed `fontFamily`, and `metrics.em / layout.unit`. In `Board.vue`, under `.board-space.board-scene`, `.x-axis, .y-axis { visibility: hidden; }`: they must keep their place in the grid, which the layout is measured from.
- **`SceneOverlay`** goes inside `.board`, after the `v-if`'d `.squares` and `.pieces`: `<component :is="scene3d.SceneOverlay" v-if="sceneShowing" />`. It fills `.board` (`position: absolute`, all four sides 0, `transform-style: preserve-3d`, `pointer-events: none`) and holds one `<div class="scene-square" :data-coord>` per square that has something to show, placed at `left: col / size`, `bottom: row / size`, one square in size, `font-size: var(--square-size)`:

  - `<span class="axis-label axis-row">` at the top left of each square in the left column, and `<span class="axis-label axis-col">` at the bottom right of each in the bottom row, when `axisLabels && axisLabelsSmall` (the texts are `axisLabels().y[row]` and `.x[col]`). Sizes and positions as `Square.vue:614-645`: font `min(0.15em, 15px)`, boxes `1.5em` square. Each `.scene-square` is `position: absolute`; each label is `position: absolute`, `.axis-row` with `left: 0; top: 0` and `.axis-col` with `right: 0; bottom: 0`, so that their computed offsets are lengths (Task 8's test reads `right` and `bottom`, and Task 8 moves them inward by changing these offsets).
  - A stack count, when `state.ui.stackCounts` is on, `game/disabledOptions` does not include `"stackCounts"`, and the square holds more than one piece: the number of pieces. Centered, `<span class="stack-count">`, when `centerStackCounts || (axisLabels && axisLabelsSmall)` (`Piece.vue:173-179`), with `transform: translateZ(calc(var(--square-size) * ${top}))`, where `top` is the top piece's `y + PIECE_HEIGHT[kind]`, and sized as `Piece.vue:662-675`; otherwise `<span class="stack-count-corner">` at the bottom right, on the board, `position: absolute; right: 0; bottom: 0`.
  - Colors: a centered count is `var(--q-color-textLight)` if the theme flag `player{color}{Special|Flat}Dark` of the top piece is set (special for walls and capstones), else `textDark` (`Piece.vue:223-232`). Axis labels and corner counts are `textLight` if `isDark` of the square's color in the scene (`sceneTheme(…).squares[dark ? 1 : 0]`), else `textDark`.
  - Hover and mid-move counts are plan 3's. Task 8 moves the labels inward, and recolors them, for board styles that need it.

- [ ] **Step 1: Write the failing tests**

Add to `tests/e2e/scene-layout.spec.js`:

```js
test("coordinates follow the board transform", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await setUI(page, "axisLabelsSmall", false);
  for (const transform of [
    [0, 0],
    [1, 0],
    [2, 1],
    [3, 1],
  ]) {
    await setUI(page, "boardTransform", transform);
    const [mine, dom] = await page.evaluate(async (transform) => {
      const { layout } = await window.app.$scene3d();
      const texts = (selector) =>
        [...document.querySelectorAll(selector)].map((el) =>
          el.textContent.trim()
        );
      // .y-axis is a reversed column: its first child is at the bottom
      return [
        layout.axisLabels({ size: 6, transform }),
        { x: texts(".x-axis div"), y: texts(".y-axis div") },
      ];
    }, transform);
    expect(mine, String(transform)).toEqual(dom);
  }
});

test("coordinates are placed where the 2D board has them", async ({ page }) => {
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6');
  await setUI(page, "axisLabelsSmall", false);
  await page.waitForTimeout(600);
  const worst = await page.evaluate(async () => {
    const { layout } = await window.app.$scene3d();
    const space = document.querySelector(".board-space");
    const m = layout.measure(space, document.querySelector(".board-container"));
    const L = layout.boardLayout(m, { size: 6 });
    const s = space.getBoundingClientRect();
    const px = (x, z) => [
      s.left + m.origin.x + L.board.x + L.unit * x,
      s.top + m.origin.y + L.board.y + L.unit * z,
    ];
    const list = layout.frameLabels(
      L,
      m,
      layout.axisLabels({ size: 6, transform: [0, 0] })
    );
    const els = [...document.querySelectorAll(".x-axis div, .y-axis div")];
    let worst = 0;
    for (const label of list) {
      const b = els
        .find((el) => el.textContent.trim() === label.text)
        .getBoundingClientRect();
      const [x, y] = px(label.x, label.z);
      worst = Math.max(
        worst,
        Math.abs(y - (b.top + b.height / 2)),
        Math.abs(x - (label.align === "left" ? b.left : b.left + b.width / 2))
      );
    }
    return [worst, list.length];
  });
  expect(worst[1]).toBe(12);
  expect(worst[0]).toBeLessThan(2);
});
```

Add to `tests/e2e/board-3d.spec.js`, inside `describe("with WebGL")`:

```js
test("counts and coordinates lie over the scene", async ({ page }) => {
  // b2 ends three high: white's flat, black's flat, black's wall
  await loadPTN(
    page,
    '[Size "6"]\n\n1. a1 f6 2. b2 c2 3. b1 c2< 4. a2 Sc2 5. a3 c2<'
  );
  await setUI(page, "stackCounts", true);
  const unit = await page.evaluate(() => window.__vm.Board.sceneLayout.unit);
  const z = (locator) =>
    locator.evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m43);
  // In the board (the default): the count sits on top of the stack
  const count = page.locator('.scene-overlay [data-coord="b2"] .stack-count');
  await expect(count).toHaveText("3");
  expect(await z(count)).toBeCloseTo((2 * 0.1875 + 0.5) * unit, 0);
  await expect(page.locator(".scene-overlay .stack-count")).toHaveCount(1);
  expect(
    await page
      .locator(".scene-overlay .axis-col")
      .allTextContents()
      .then((t) => t.map((s) => s.trim()).sort())
  ).toEqual(["a", "b", "c", "d", "e", "f"]);
  expect(await page.locator(".scene-overlay .axis-row").count()).toBe(6);
  // A cell of the overlay is on its square
  const off = await page.evaluate(async () => {
    const { camera } = await window.app.$scene3d();
    const s = document.querySelector(".board-space").getBoundingClientRect();
    const b = document
      .querySelector('.scene-overlay [data-coord="b2"]')
      .getBoundingClientRect();
    const pts = [
      [-2, 1],
      [-1, 1],
      [-2, 2],
      [-1, 2],
    ].map(([x, z]) => camera.project(window.__vm.BoardScene.camera, [x, 0, z]));
    const xs = pts.map((p) => s.left + p[0]),
      ys = pts.map((p) => s.top + p[1]);
    return Math.max(
      Math.abs(Math.min(...xs) - b.left),
      Math.abs(Math.max(...xs) - b.right),
      Math.abs(Math.min(...ys) - b.top),
      Math.abs(Math.max(...ys) - b.bottom)
    );
  });
  expect(off).toBeLessThan(1);
  // On the frame: coordinates move into the scene, counts to the corner
  await setUI(page, "axisLabelsSmall", false);
  await expect(
    page.locator('.scene-overlay [data-coord="b2"] .stack-count-corner')
  ).toHaveText("3");
  await expect(page.locator(".scene-overlay .axis-label")).toHaveCount(0);
  await expect
    .poll(
      () => page.evaluate(() => window.__vm.BoardScene.scene.stats().labels),
      { timeout: 30000 }
    )
    .toBe(12);
  expect(
    await page
      .locator(".x-axis")
      .evaluate((el) => [
        getComputedStyle(el).visibility,
        el.getBoundingClientRect().height > 0,
      ])
  ).toEqual(["hidden", true]);
  // The header rides on the frame
  expect(await z(page.locator(".turn-indicator"))).toBeCloseTo(0.05 * unit, 0);
  await setUI(page, "stackCounts", false);
  await setUI(page, "axisLabelsSmall", true);
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx playwright test -c playwright.worktree.config.js e2e/scene-layout.spec.js e2e/board-3d.spec.js --trace off`
Expected: the three new tests FAIL (`layout.axisLabels is not a function`; no `.scene-overlay`).

- [ ] **Step 3: Write `axisLabels` and `frameLabels`** in `layout.js`.

- [ ] **Step 4: Write `labels.js` and `Scene.setLabels`**, and pass the labels from `BoardScene.vue`.

- [ ] **Step 5: Write `SceneOverlay.vue`**, export it, and mount it from `Board.vue` with the header lift and the hidden axes.

- [ ] **Step 6: Run the tests**

Run: `WEBGL_ARGS="--use-angle=gl" npx playwright test -c playwright.worktree.config.js e2e/scene-layout.spec.js e2e/scene-camera.spec.js e2e/scene-theme.spec.js e2e/board-3d.spec.js e2e/board-view.spec.js e2e/settings.spec.js e2e/no-page-errors.spec.js --trace off`
Expected: PASS.

- [ ] **Step 7: Look**

With a throwaway script, screenshot 3D at the default tilt with stack counts on, once with coordinates in the board and once on the frame, in `classic` and `paper` (a light page background). Report: whether the frame's coordinates are readable and sit as the 2D board's do; whether a count sits on top of its stack at any tilt; whether the header's lower edge meets the board's far edge; anything that looks wrong.

- [ ] **Step 8: Commit**

```bash
git add src/components/board/SceneOverlay.vue src/scene3d/labels.js src/scene3d/layout.js src/scene3d/scene.js src/scene3d/index.js src/components/board/BoardScene.vue src/components/board/Board.vue tests/e2e/scene-layout.spec.js tests/e2e/board-3d.spec.js
git commit -m "Put coordinates on the frame and stack counts over the 3D board"
```

---

### Task 8: Each theme's board style

Moved forward from step 6 of the design's order: its section 5 table has `boardStyle` as "the same inset shape on each square". Rings stay in plan 6.

**Files:**

- Modify: `src/scene3d/geometry.js`, `src/scene3d/scene.js`, `src/components/board/SceneOverlay.vue`
- Test: `tests/e2e/board-3d.spec.js`

**Interfaces:**

- Consumes: `SceneTheme.squares`, `.grounds` and `.squareShape` (Task 4), which already say what each style is; `Scene.setTheme` and `Scene.setSquares` (Task 5); `SceneOverlay.vue` (Task 7); `buildScene` and the `with WebGL` block in `board-3d.spec.js` (Tasks 5 and 6).
- Produces:
  - `geometry.insetGeometry({ inset, radius }) => BufferGeometry`: a flat rounded square of side `1 − 2 × inset` and corner radius `radius`, centered on the origin, facing up.
  - The scene's board, in two layers: the unit planes of Task 5, now colored `grounds[dark ? 1 : 0]`; and, when `squareShape` is not `null`, one more `InstancedMesh` of `insetGeometry(squareShape)`, one per square at `y = 0.001`, colored `squares[dark ? 1 : 0]`, receiving shadows and casting none. `setTheme` rebuilds it when the shape changes; `setSquares` places both layers. With a `null` shape there is no second layer, and since `grounds` equals `squares` the board is exactly Task 5's.
  - `Scene.stats()` gains `insets`: the number of inset shapes drawn (0 for a blank style).
  - Plan 3's square highlights and plan 6's rings are drawn in this same shape (`Square.vue` gives `.hl` the shape's radius and margin).

**In `SceneOverlay.vue`**, as the 2D board does for its in-board labels and corner counts:

- They move inward from their corner by `0.5em` for `diamonds2` and `grid3` and by `0.25em` for `grid2`, the em being the label's own (`Square.vue:649-667`).
- Their color is chosen against the square's `grounds` color for `diamonds3` (they sit in the corners, outside the circle) and against its `squares` color otherwise (`Square.vue:118-163`).

- [ ] **Step 1: Write the failing tests**

Add to `tests/e2e/board-3d.spec.js`:

```js
// classic with another board style and a board2 far from board1
const styled = (page, boardStyle) =>
  page.evaluate(async (boardStyle) => {
    const classic = window.app.$store.getters["ui/theme"]("classic");
    return {
      ...classic,
      id: "styled",
      boardStyle,
      boardChecker: false,
      colors: { ...classic.colors, board2: "#263238" },
    };
  }, boardStyle);

test("each square shows its theme's shape", async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await loadPTN(page, '[Size "6"]\n\n1. a1 f6 2. b1 e6');
  expect(await buildScene(page)).toBe(true);
  expect(await page.evaluate(() => window.__scene.scene.stats().insets)).toBe(
    0
  ); // classic is blank
  const show = (theme) =>
    page.evaluate(async (theme) => {
      const s = await window.app.$scene3d();
      const { scene } = window.__scene;
      scene.setTheme(s.theme.sceneTheme(theme));
      scene.render();
      return scene.stats().insets;
    }, theme);
  const at = (point) =>
    page.evaluate((point) => {
      const { scene, project } = window.__scene;
      return scene.readPixel(...project([0, 0.3], point));
    }, point);
  // d3 is bare, and spans 0 to 1 in x and z
  const middle = [0.5, 0, 0.5];
  expect(await show(await styled(page, "diamonds3"))).toBe(36);
  // A circle: light in the middle, the dark ground in the corner
  expect(luminance(await at(middle))).toBeGreaterThan(
    luminance(await at([0.04, 0, 0.04])) + 10
  );
  expect(await show(await styled(page, "grid3"))).toBe(36);
  // A rounded square 0.06 in from each edge
  expect(luminance(await at(middle))).toBeGreaterThan(
    luminance(await at([0.5, 0, 0.02])) + 10
  );
  expect(luminance(await at([0.5, 0, 0.1]))).toBeGreaterThan(
    luminance(await at([0.5, 0, 0.02])) + 10
  );
  expect(await show(await styled(page, "blank"))).toBe(0);
  await dropScene(page);
});
```

And inside `describe("with WebGL")`:

```js
test("in-board labels keep clear of the board style", async ({ page }) => {
  const original = await page.evaluate(() =>
    JSON.parse(JSON.stringify(window.app.$store.state.ui.theme))
  );
  // How far in from its corner the bottom-row label of b1 sits, in its own ems
  const shift = () =>
    page
      .locator('.scene-overlay [data-coord="b1"] .axis-col')
      .evaluate((el) => {
        const style = getComputedStyle(el);
        return [
          parseFloat(style.right) / parseFloat(style.fontSize),
          parseFloat(style.bottom) / parseFloat(style.fontSize),
        ];
      });
  try {
    for (const [boardStyle, expected] of [
      ["blank", 0],
      ["diamonds1", 0],
      ["diamonds2", 0.5],
      ["diamonds3", 0],
      ["grid1", 0],
      ["grid2", 0.25],
      ["grid3", 0.5],
    ]) {
      const theme = await styled(page, boardStyle);
      await page.evaluate(
        (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
        theme
      );
      await expect
        .poll(async () => (await shift())[0], { message: boardStyle })
        .toBeCloseTo(expected, 2);
      expect((await shift())[1], boardStyle).toBeCloseTo(expected, 2);
      await expect
        .poll(
          () =>
            page.evaluate(() => window.__vm.BoardScene.scene.stats().insets),
          { timeout: 30000, message: boardStyle }
        )
        .toBe(boardStyle === "blank" ? 0 : 36);
    }
  } finally {
    await page.evaluate(
      (theme) => window.app.$store.dispatch("ui/SET_THEME", theme),
      original
    );
  }
});
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx playwright test -c playwright.worktree.config.js e2e/board-3d.spec.js --trace off`
Expected: the two new tests FAIL (`insets` is `undefined`; the label's shift is 0 for `diamonds2`).

- [ ] **Step 3: Write `insetGeometry`** in `geometry.js`: a `ShapeGeometry` of the rounded square, laid flat. A radius of half the side is a circle; a radius of 0 is a plain square.

- [ ] **Step 4: Draw both layers in `scene.js`** as under Produces, and count the insets in `stats()`.

- [ ] **Step 5: Shift and recolor the labels in `SceneOverlay.vue`.**

- [ ] **Step 6: Run the tests**

Run: `WEBGL_ARGS="--use-angle=gl" npx playwright test -c playwright.worktree.config.js e2e/board-3d.spec.js e2e/scene-theme.spec.js --trace off`, then `e2e/board-3d.spec.js` once more without `WEBGL_ARGS`.
Expected: PASS.

- [ ] **Step 7: Look**

With a throwaway script, at 1280×800, screenshot the board in 2D and in 3D at `[0, 0]` and at the default tilt, in `aaron` (grid2), `aether` (grid1, black), `bubbletron` (diamonds3), `fresh` (diamonds1) and `terra` (grid3 with checker), with coordinates in the board. Report, theme by theme: whether the squares in 3D have the shapes and colors of the 2D board's (rings aside, which plan 6 adds); whether any shape flickers or shows a seam against its ground under tilt; whether the labels sit as in 2D; anything that looks wrong.

- [ ] **Step 8: Commit**

```bash
git add src/scene3d/geometry.js src/scene3d/scene.js src/components/board/SceneOverlay.vue tests/e2e/board-3d.spec.js
git commit -m "Draw each theme's board style on the 3D board"
```

---

## After the last task (the controller, not an implementer)

- **The whole suite:** `npx playwright test -c playwright.worktree.config.js --trace off`, with and without `WEBGL_ARGS="--use-angle=gl"`.
- **The production build**, in a scratch worktree, never in this one: `git worktree add --detach` from `board-views`, hard-link `node_modules` (`cp -al`, then delete its `.cache`), copy `.env`, and run `NODE_OPTIONS=--openssl-legacy-provider npx quasar build -m pwa`. Expect: the build passes (the precache check and the three.js guard are both silent); `dist/pwa/js/scene3d.*.js` is about 0.6 to 0.7 MB; `dist/pwa/index.html` does not mention `scene3d`; `dist/pwa/service-worker.js` does; `vendor.*.js` is about 2.17 MB, as in the spike with `vendor.remove`, and nowhere near the 2.77 MB it reached with three.js inside it. Remove the worktree.
- **The changelog entry.** Implementers do not touch it. Proposed text for `changelog/unreleased/board-views.json`, for Craig to approve or reword (it describes the branch as it stands after this plan, and plans 3 and 6 will revise it):

  ```json
  {
    "bump": "minor",
    "changes": [
      {
        "type": "added",
        "description": "A 3D board view: a lit board with solid pieces and soft shadows, in your theme's colors, tilted the same way as before. For now it shows the game but can't be played on, and isn't available in the vertical layout."
      },
      {
        "type": "changed",
        "description": "The tilted board that used to be called 3D is now 2.5D. Choose between 2D, 2.5D and 3D with the new Board View setting."
      }
    ]
  }
  ```

## Planner's calls

Decided here because the design, the prototype and the code left room. None blocks the work; each is one line to change.

- **Board styles are drawn here, rings in plan 6.** The design's order has both in step 6; styles moved forward (Task 8) so that every theme shows its squares. Until plan 6 the eight built-in themes with rings (`aaron`, `aer`, `aqua`, `atlas`, `bubbletron`, `essence`, `ignis`, `luna`) lack their ring tints. `bubbletron` suffers most: its circles are nearly the color of their ground, and the rings are what give its board contrast. `aether`'s frame, table and panel are all black, as its page is, so only its grid lines and pieces show.
- **The 3D chunk is precached** by the service worker (about 145 KB gzipped, fetched in the background after install), so that 3D works offline. It is not in any script the page needs to start.
- **Vertical layout falls back to 2.5D** without a message, and does not load the chunk.
- **"Says so once"** is once per page load.
- **A chunk that fails to load** leaves 2.5D showing, silently, until the page is reloaded.
- **The scene is kept** once made, paused and hidden outside the 3D view.
- **The DOM squares and pieces are removed, not hidden,** while the scene shows, so the 3D board takes no taps at all in this step (design: "nothing is interactive"). Dragging around the board still tilts it, and right-click still resets the tilt.
- **Landing sounds** still play after the 2D transition's 0.3 s although pieces now jump; plan 3 times them from the arcs.
- **The evaluation bar** in the panel waits for plan 6 with the rest of the analysis display.
- **Capstones in the reserve** stand on each other when a player has several, as on the 2.5D board; in the double-black-stack opening they rest on the panel, where 2.5D floats them one level up.
- **Colors with alpha** are laid over what the 2D board shows beneath them; piece colors simply lose their alpha.
- **The rim** is drawn along each piece's rounded edges, its width from `piece-border-width`.
- **No tone mapping**, and one `LIGHT_SCALE` set by measurement in Task 5.
- **The fit eases into the 2D position** over the first 0.3 of tilt.
- **three.js is pinned exactly**, since the materials hook into its shader source by name.
