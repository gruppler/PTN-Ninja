// @ts-check
const { test, expect, openApp, loadPTN } = require("./helpers");
const { setUI } = require("./scene-helpers");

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
