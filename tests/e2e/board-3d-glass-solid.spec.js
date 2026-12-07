// @ts-check
// Glass behind glass at Medium (scene3d/glass.js): a glass piece's solid
// surfaces (the opaque face or border of a piece some other part of which is
// glass: a flat whose edge is) are drawn opaque, with their depth, before the
// far glass. So, seen through the nearest glass, they show as they do seen
// straight, and hide what lies behind them; drawn only among the far glass,
// which writes no depth, they were left out where the nearest glass lies on
// them (its stack's rule), and painted over by what was drawn after them.
const { test, expect, loadPTN } = require("./helpers");
const { emptyMaterialSet } = require("../../src/utils/materials.js");
const {
  setUI,
  sceneQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  sceneAtRest,
  topView,
  saveTheme,
  expectFullQuality,
} = require("./scene-helpers");

useWebGLArgs(test);

// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 180000 });

// White's capstone on black's flat, on c3
const CAP_ON_FLAT = '[Size "6"]\n[TPS "x6/x6/x6/x2,21C,x3/x6/x6 1 3"]';
const SAVED = "glass-solid-test";

let viewport = null;
test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page, { full: true });
  await resetView3D(page);
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  viewport = page.viewportSize();
  await page.setViewportSize({ width: 1280, height: 800 });
});

test.afterEach(async ({ page }) => {
  await setUI(page, "board3DMaterials", emptyMaterialSet());
  await setUI(page, "themeID", "classic");
  await page.evaluate(async (saved) => {
    const { state, dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", [
      "themes",
      state.ui.themes.filter((theme) => !theme.id.startsWith(saved)),
    ]);
    for (const key of [
      "board3DRotation",
      "board3DTurntable",
      "board3DZoom",
      "board3DQuality",
    ]) {
      const value = state.ui.defaults[key];
      await dispatch("ui/SET_UI", [
        key,
        Array.isArray(value) ? [...value] : value,
      ]);
    }
  }, SAVED);
  await setUI(page, "board3D", false);
  if (viewport) {
    await page.setViewportSize(viewport);
  }
});

// Classic with the capstones and the flats' edges glass (both players'
// specials see-through) and black's flats' faces and borders `lower`,
// opaque, saved and selected
const saveGlass = async (page, lower) => {
  const theme = await page.evaluate(() =>
    JSON.parse(JSON.stringify(window.app.$store.getters["ui/theme"]("classic")))
  );
  await saveTheme(page, {
    ...theme,
    id: SAVED,
    name: "Glass solid test",
    isBuiltIn: false,
    colors: {
      ...theme.colors,
      player1special: "#eceff14d",
      player2special: "#455a644d",
      player2flat: lower,
      player2border: lower,
    },
  });
  await page.evaluate(() => new Promise((r) => window.app.$nextTick(r)));
  await sceneAtRest(page);
};

// The front canvas's pixels at points of the top of the flat on c3, inside
// the capstone's footprint on it (half its radius round its middle): seen
// from low down, through the capstone's side. Their mean colour,
// premultiplied (as the page composites them), and their least alpha.
const underCap = (page) =>
  page.evaluate(async () => {
    const { camera, dimensions: d } = await window.app.$scene3d();
    const vm = window.__vm.BoardScene;
    const flat = vm.scene
      .snapshot()
      .pieces.filter((p) => p.square === "c3")
      .sort((a, b) => a.y - b.y)[0];
    const half = (d.CAP_DIAMETER / 2 - d.CAP_FOOT) * 0.5;
    vm.scene.readPixel(0, 0);
    const front = vm.front();
    const ratio = front.width / front.getBoundingClientRect().width;
    const context = front.getContext("2d");
    const sum = [0, 0, 0];
    let alpha = 255;
    let n = 0;
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        if (Math.hypot(i, j) > 2) continue;
        const [x, y] = camera.project(vm.camera, [
          flat.x + (i / 2) * half,
          flat.y + d.FLAT_THICKNESS,
          flat.z + (j / 2) * half,
        ]);
        const [r, g, b, a] = context.getImageData(
          Math.floor(x * ratio),
          Math.floor(y * ratio),
          1,
          1
        ).data;
        [r, g, b].forEach((c, k) => (sum[k] += (c * a) / 255));
        alpha = Math.min(alpha, a);
        n++;
      }
    }
    return { mean: sum.map((c) => c / n), alpha };
  });

const lum = (rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];

test("an opaque face under a glass capstone shows through it at Medium", async ({
  page,
}) => {
  await setUI(page, "themeID", "classic");
  await loadPTN(page, CAP_ON_FLAT);
  await topView(page).enter3D();
  await expectFullQuality(page);
  await page.evaluate(async () => {
    const { dispatch } = window.app.$store;
    await dispatch("ui/SET_UI", ["board3DRotation", "turntable"]);
    window.__vm.Board.turntable = [0, 70];
    await dispatch("ui/SET_UI", ["board3DTurntable", [0, 70]]);
    await dispatch("ui/SET_UI", ["board3DZoom", 2.6]);
  });
  await setUI(page, "board3DQuality", "medium");
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          window.__vm.Board.sceneCompiling
            ? null
            : window.__vm.BoardScene.scene.stats().quality.tier
        ),
      { timeout: 60000 }
    )
    .toBe("medium");
  const found = [];
  for (const lower of ["#000000", "#ffffff"]) {
    await saveGlass(page, lower);
    expect(
      await page.evaluate(() => window.__vm.BoardScene.scene.stats().glass)
    ).toMatchObject({ mode: "fake" });
    found.push(await underCap(page));
  }
  // The flat's top, opaque, is what the capstone shows there: its colour
  // through the glass, and no pixel of the front see-through
  found.forEach(({ alpha }, i) =>
    expect(alpha, `lower ${i}: the front's least alpha`).toBe(255)
  );
  expect(
    lum(found[1].mean) - lum(found[0].mean),
    `on black ${found[0].mean}, on white ${found[1].mean}`
  ).toBeGreaterThan(60);
  // Every program was made before it was drawn
  expect(
    await page.evaluate(
      () => window.__vm.BoardScene.scene.stats().framePrograms
    )
  ).toBe(0);
});
