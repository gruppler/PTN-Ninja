// @ts-check
// Helpers for the 3D board's specs. Not a spec itself.
const { expect, openApp } = require("./helpers");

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

// The 3D board drawn cheaply, for tests that measure nothing it changes:
// smaller shadow maps with fewer samples across their blur, and no
// multisampling. BoardScene reads window.__sceneTest once, as it makes the
// scene, which it then keeps for the page; the app never sets it.
const CHEAP_SCENE = { shadowSize: 256, shadowSamples: 4, antialias: false };
// Has the page's scene drawn cheaply, or with `full` as the app draws it.
// Set before the scene is made; a page whose scene was made the other way
// is opened again, for a scene made anew.
const sceneQuality = async (page, { full = false } = {}) => {
  const wanted = full ? null : CHEAP_SCENE;
  const { made, current } = await page.evaluate(() => {
    const walk = (vm) =>
      vm.$options.name === "BoardScene"
        ? vm
        : vm.$children.map(walk).find(Boolean);
    const scene = walk(window.app);
    return {
      made: Boolean(scene && scene.scene),
      current: window.__sceneTest || null,
    };
  });
  if (made && JSON.stringify(current) !== JSON.stringify(wanted)) {
    await openApp(page, { timeout: 120000 });
  }
  await page.evaluate((options) => (window.__sceneTest = options), wanted);
};

// In each test that measures the scene's shadows or exact levels: its scene
// is drawn as the app draws it, multisampled, so that a renamed test can't
// drop to the cheap scene unseen
const expectFullQuality = async (page) =>
  expect(
    await page.evaluate(
      () =>
        document
          .querySelector(".board-scene-canvas")
          .getContext("webgl2")
          .getContextAttributes().antialias
    ),
    "the scene drawn at full quality"
  ).toBe(true);

/**
 * Put the board's view back as a fresh app has it, in 2D, for a page the
 * worker's tests share: the board view, the tilt (stored, and Board's own
 * copy, which a test may set alone), the zoom, the rotation mode and the
 * turntable's view, the transform, the projection, board animation, the 3D
 * settings, and the tuning panel's overrides. A scene already made keeps its
 * context but has its clock and tuning set back. Call it in `beforeEach`, so
 * that no test depends on what ran before it.
 */
async function resetView3D(page) {
  await page.evaluate(async () => {
    try {
      localStorage.removeItem("tune3d");
      localStorage.removeItem("tune3d-values");
    } catch (error) {
      // No storage: nothing was saved
    }
    const { state, dispatch } = window.app.$store;
    const defaults = state.ui.defaults;
    // Out of 3D first, so that nothing below is animated
    for (const key of ["board3D", "board25D"]) {
      await dispatch("ui/SET_UI", [key, defaults[key]]);
    }
    for (const key of [
      "boardRotation",
      "board3DZoom",
      "board3DRotation",
      "board3DTurntable",
      "boardTransform",
      "orthographic",
      "perspective",
      "animateBoard",
      "board3DFadeBuried",
      "board3DFadeBuriedOpacity",
      "board3DPieceBorders",
    ]) {
      const value = defaults[key];
      await dispatch("ui/SET_UI", [
        key,
        Array.isArray(value) ? [...value] : value,
      ]);
    }
    const walk = (name) => {
      const find = (vm) =>
        vm.$options.name === name ? vm : vm.$children.map(find).find(Boolean);
      return find(window.app);
    };
    const board = walk("Board");
    if (board) {
      board.boardRotation = [...defaults.boardRotation];
    }
    const boardScene = walk("BoardScene");
    if (boardScene && boardScene.scene) {
      boardScene.scene.setTimeScale(1);
      boardScene.scene.setTuning({});
    }
  });
}

// Tests that need a WebGL context skip where there is none. Where headless
// Chromium only has software rendering, WEBGL_ARGS="--use-angle=gl" runs them
// on the GPU: a spec calls this with its `test` at its top.
const useWebGLArgs = (test) => {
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
};

const hasWebGL = (page) =>
  page.evaluate(() =>
    Boolean(document.createElement("canvas").getContext("webgl2"))
  );

// Chooses the board view ("2d", "2.5d" or "3d") as the setting does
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

module.exports = {
  setUI,
  A,
  expectClose,
  CHEAP_SCENE,
  sceneQuality,
  expectFullQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  choose,
  find,
  showing,
};
