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

module.exports = { setUI, A, expectClose, CHEAP_SCENE, sceneQuality };
