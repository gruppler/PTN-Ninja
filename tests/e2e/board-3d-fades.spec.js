// @ts-check
// What fades in the 3D scene: its materials, pool of light and disorder as
// it takes over from the 2D or 2.5D board and hands back to it, which have
// none (scene.js setPlain); and the last move's outline round its pieces, as
// the squares' marks do.
const { test, expect, loadPTN } = require("./helpers");
const { emptyMaterialSet } = require("../../src/utils/materials.js");
const {
  setUI,
  sceneQuality,
  resetView3D,
  useWebGLArgs,
  hasWebGL,
  sceneAtRest,
  setMaterials,
  choose,
  find,
  showing,
} = require("./scene-helpers");

useWebGLArgs(test);
// Software rendering can take seconds to draw a frame
test.describe.configure({ timeout: 180000 });

const POSITION =
  '[Size "5"]\n[TPS "x5/x,2,12,x2/x2,1S,2C,x/x,1,x3/1C,x4 1 9"]\n\n9. a5 e5 10. d4';
const LOOKS = {
  wood: { texture: "wood", pattern: 1, bump: 1, sheen: 1 },
  metal: { texture: "metal", pattern: 1, bump: 0.6, clearcoat: 1 },
};
const all = (look) => ({ ...emptyMaterialSet(), all: look });

test.beforeEach(async ({ page }) => {
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await sceneQuality(page, { tier: "medium" });
  await resetView3D(page);
  await setUI(page, "showPTN", false);
  // (four times as slow, so that slow frames see it on its way)
  await setUI(page, "animationSpeed", 0.25);
  await setUI(page, "board3DSpotlight", 1);
  await loadPTN(page, POSITION);
});
test.afterEach(async ({ page }) => {
  await setUI(page, "board3D", false);
  await setUI(page, "board25D", false);
  await setUI(page, "board3DMaterials", emptyMaterialSet());
});

const enter3D = async (page) => {
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
  await find(page, "Board");
  await find(page, "BoardScene");
  await sceneAtRest(page);
};

// Chooses `view` and gives each frame until the board has come to rest in it
const switchTo = (page, view) =>
  page.evaluate(async (view) => {
    const { Board, BoardScene } = window.__vm;
    const registry = window.app.$settingsRegistry;
    const { scene } = BoardScene;
    const programs = scene.stats().programs;
    const frames = [];
    registry.setValue(
      window.app.$store.dispatch,
      registry.byId("ui:board3D"),
      view
    );
    let still = 0;
    while (still < 5) {
      await new Promise((then) =>
        requestAnimationFrame(() => setTimeout(then, 0))
      );
      const shows = Board.sceneShowing;
      const { plain } = scene.snapshot();
      const { pool } = scene.stats();
      frames.push({ shows, plain, pool: pool.fall[0] });
      const there = view === "3d" ? shows && plain === 0 : !shows;
      still = there ? still + 1 : 0;
    }
    return { frames, made: scene.stats().programs - programs };
  }, view);

for (const view of ["2d", "2.5d"]) {
  test(`the materials and pool of light fade out into ${view} and in from it`, async ({
    page,
  }) => {
    await enter3D(page);
    await setMaterials(page, all(LOOKS.wood));
    for (const to of [view, "3d", view, "3d"]) {
      const { frames, made } = await switchTo(page, to);
      const shown = frames.filter(({ shows }) => shows);
      const list = JSON.stringify(shown);
      const way = to === "3d" ? -1 : 1;
      const first = shown[0].plain;
      const last = shown[shown.length - 1].plain;
      // The scene takes over plain, and hands back plain
      expect(to === "3d" ? first : last, list).toBeGreaterThan(0.9);
      expect(to === "3d" ? last : first, list).toBeLessThan(0.1);
      // On its way, one way
      expect(
        shown.filter(({ plain }) => plain > 0.05 && plain < 0.95).length,
        list
      ).toBeGreaterThan(1);
      shown.slice(1).forEach(({ plain }, i) => {
        expect((plain - shown[i].plain) * way, list).toBeGreaterThanOrEqual(0);
      });
      // and the pool of light with it
      const full = Math.max(...shown.map(({ pool }) => pool));
      expect(full, list).toBeGreaterThan(0);
      shown.forEach(({ plain, pool }) =>
        expect(pool / full, list).toBeCloseTo(
          (1 - plain) / (1 - (to === "3d" ? last : first)),
          1
        )
      );
      expect(made, "programs made").toBe(0);
    }
  });
}

test("a plain scene is drawn alike whatever its materials", async ({
  page,
}) => {
  await enter3D(page);
  const shot = async (look, plain) => {
    await setMaterials(page, all(look));
    await page.evaluate((plain) => {
      window.__vm.BoardScene.scene.setPlain(plain);
    }, plain);
    await sceneAtRest(page);
    return page.evaluate(async () => {
      const canvas = document.createElement("canvas");
      const { scene } = window.__vm.BoardScene;
      const from = document.querySelector("canvas.board-scene-canvas");
      canvas.width = from.width;
      canvas.height = from.height;
      const context = canvas.getContext("2d");
      scene.drawNow();
      context.drawImage(from, 0, 0);
      const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
      return Array.from(data).filter((_, i) => i % 4 === 1 && i % 28 === 1);
    });
  };
  const apart = (a, b) =>
    a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length;
  const wood = await shot(LOOKS.wood, 0);
  const metal = await shot(LOOKS.metal, 0);
  const plainMetal = await shot(LOOKS.metal, 1);
  const plainWood = await shot(LOOKS.wood, 1);
  await page.evaluate(() => window.__vm.BoardScene.scene.setPlain(0));
  console.log(
    `wood and metal ${apart(wood, metal).toFixed(
      2
    )} levels apart; plain, ${apart(plainWood, plainMetal).toFixed(3)}`
  );
  expect(apart(wood, metal)).toBeGreaterThan(1);
  expect(apart(plainWood, plainMetal)).toBeLessThan(0.1);
});

test("the last move's outline fades in and out with its square's mark", async ({
  page,
}) => {
  await setUI(page, "highlightPieces", true);
  await enter3D(page);
  const { was, now, frames } = await page.evaluate(async () => {
    const { scene } = window.__vm.BoardScene;
    const was = scene.snapshot().outlined;
    await window.app.$store.dispatch("game/PREV", {});
    await window.app.$nextTick();
    const frames = [];
    // (until the move has come to the scene, and has ended)
    let moving = true;
    while (moving || String(scene.snapshot().outlined) === String(was)) {
      await new Promise((then) =>
        requestAnimationFrame(() => setTimeout(then, 0))
      );
      const { outlineShares } = scene.snapshot();
      const { fading, animating } = scene.stats();
      frames.push(outlineShares);
      moving = fading || animating;
    }
    return { was, now: scene.snapshot().outlined, frames };
  });
  const list = JSON.stringify({ was, now, frames });
  expect(was.length, list).toBeGreaterThan(0);
  expect(now.length, list).toBeGreaterThan(0);
  expect(now, list).not.toEqual(was);
  const check = (id, way) => {
    const shares = frames.map((frame) => frame[id] || 0);
    expect(shares.filter((s) => s > 0.02 && s < 0.98).length, list).not.toBe(0);
    shares.slice(1).forEach((share, i) => {
      expect((share - shares[i]) * way, list).toBeGreaterThanOrEqual(0);
    });
    expect(shares[shares.length - 1], list).toBe(way > 0 ? 1 : 0);
  };
  was.filter((id) => !now.includes(id)).forEach((id) => check(id, -1));
  now.filter((id) => !was.includes(id)).forEach((id) => check(id, 1));
});
