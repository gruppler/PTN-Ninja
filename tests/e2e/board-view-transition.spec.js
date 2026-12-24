const { test, expect } = require("@playwright/test");
const { openApp, loadPTN } = require("./helpers");
const {
  choose,
  find,
  hasWebGL,
  setUI,
  showing,
  useWebGLArgs,
} = require("./scene-helpers");

useWebGLArgs(test);

const PTN =
  '[Size "5"]\n[TPS "x2,1,x2/x,2,1212C,1,x/x,1,2,21S,x/x,12,x,2,x/x5 1 12"]\n\n';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 640, height: 480 });
  await openApp(page);
  await loadPTN(page, PTN);
});

// The board as it is drawn, once the change just made has been rendered
const drawn = (page) =>
  page.evaluate(async () => {
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    const container = document.querySelector(".board-container");
    const moving = container
      .getAnimations({ subtree: true })
      .filter((a) => a.transitionProperty === "transform");
    return {
      perspective: getComputedStyle(container.parentNode).perspective,
      style: getComputedStyle(container).transformStyle,
      pieces: getComputedStyle(document.querySelector(".pieces"))
        .transformStyle,
      moving: moving.length,
    };
  });

test("from 2.5D to 2D, the board keeps its depth until it lies flat", async ({
  page,
}) => {
  await choose(page, "2.5d");
  await expect.poll(async () => (await drawn(page)).moving).toBe(0);
  const tilted = await drawn(page);
  expect(tilted.perspective).not.toBe("none");
  // (held on its way for as long as it is looked at)
  const held = await page.addStyleTag({
    content:
      ".board-container, .piece { transition-duration: 1000s !important }",
  });
  await choose(page, "2d");
  const during = await drawn(page);
  expect(during.moving).toBeGreaterThan(1);
  expect(during).toEqual({ ...tilted, moving: during.moving });
  await held.evaluate((style) => style.remove());
  await page.evaluate(() =>
    document
      .querySelector(".board-container")
      .getAnimations({ subtree: true })
      .forEach((a) => a.finish())
  );
  await expect
    .poll(() => drawn(page))
    .toEqual({ perspective: "none", style: "flat", pieces: "flat", moving: 0 });
});

test("with the board's animations off, 2.5D is left at once", async ({
  page,
}) => {
  await setUI(page, "animateBoard", false);
  await choose(page, "2.5d");
  await choose(page, "2d");
  expect((await drawn(page)).perspective).toBe("none");
});

// Notes each view the scene is drawn with while it shows
const noteViews = (page) =>
  page.evaluate(() => {
    const { BoardScene } = window.__vm;
    window.__views = [];
    const setCamera = BoardScene.scene.setCamera;
    BoardScene.scene.setCamera = (camera) => {
      if (BoardScene.showing) {
        const { shown, scene, placeShown } = BoardScene;
        window.__views.push([...shown.turntable]);
        window.__last = {
          flat: shown.flat,
          perspective: getComputedStyle(BoardScene.container().parentNode)
            .perspective,
          panel: scene.layoutShown().panel,
          unit: placeShown.unit,
          pool: scene.tuning().falloff,
          pieces: scene
            .snapshot()
            .pieces.map(({ id, x, z, yaw }) => ({ id, x, z, yaw })),
        };
      }
      return setCamera(camera);
    };
  });

// Where the 2D board has each piece, in squares from the board's middle
const flatBoard = (page) =>
  page.evaluate(() => {
    const { Board } = window.__vm;
    const rect = document.querySelector(".board .squares");
    const board = rect.getBoundingClientRect();
    const unit = board.width / Board.config.size;
    const pieces = {};
    Object.keys(Board.board.pieces).forEach((id) => {
      const at = Board.$refs[id][0].$refs.stone.getBoundingClientRect();
      pieces[id] = {
        x: (at.left + at.width / 2 - board.left - board.width / 2) / unit,
        z: (at.top + at.height / 2 - board.top - board.height / 2) / unit,
      };
    });
    return { unit, pieces };
  });

for (const vertical of [false, true]) {
  test(`${
    vertical ? "under the board (Compact)" : "beside the board"
  }, the scene hands the reserves back where the 2D board has them`, async ({
    page,
  }) => {
    test.setTimeout(240000);
    test.skip(!(await hasWebGL(page)), "no WebGL");
    if (vertical) await page.setViewportSize({ width: 360, height: 640 });
    await setUI(page, "board3DQuality", "low");
    await setUI(page, "verticalLayout", vertical);
    // Everything the 2D board has none of
    await setUI(page, "board3DStacking", 1);
    await setUI(page, "board3DSpotlight", 1);
    await choose(page, "3d");
    await expect(showing(page)).toHaveCount(1, { timeout: 90000 });
    await find(page, "Board");
    await find(page, "BoardScene");
    await page.waitForFunction(
      () => {
        const { Board, BoardScene } = window.__vm;
        return (
          !Board.sceneLies &&
          !BoardScene.viewEasing() &&
          !BoardScene.layoutEasing()
        );
      },
      null,
      { timeout: 60000 }
    );
    // A turn off the nearest eighth: the walls lean by one, the rest by none
    const askew = (pieces) =>
      Math.max(
        ...pieces.map(({ yaw = 0 }) =>
          Math.abs(yaw - (Math.PI / 4) * Math.round(yaw / (Math.PI / 4)))
        )
      );
    const before = await page.evaluate(() => {
      const { scene } = window.__vm.BoardScene;
      return {
        pool: scene.tuning().falloff,
        pieces: scene.snapshot().pieces.map(({ yaw }) => ({ yaw })),
      };
    });
    expect(before.pool).toBe(1);
    expect(askew(before.pieces)).toBeGreaterThan(0.01);
    await noteViews(page);
    await choose(page, "2d");
    await expect(showing(page)).toHaveCount(0, { timeout: 60000 });
    const last = await page.evaluate(() => window.__last);
    expect(last.flat).toBe(1);
    expect(last.perspective).toBe("none");
    expect(last.pool).toBe(0);
    expect(askew(last.pieces)).toBeLessThan(1e-6);
    if (vertical) {
      expect(last.panel.z1 - last.panel.z0).toBeCloseTo(1, 1);
    }
    await expect.poll(async () => (await drawn(page)).moving).toBe(0);
    const flat = await flatBoard(page);
    expect(Math.abs(last.unit - flat.unit)).toBeLessThan(0.5);
    expect(last.pieces.length).toBeGreaterThan(40);
    last.pieces.forEach(({ id, x, z }) => {
      expect(Math.abs(x - flat.pieces[id].x), `${id} x`).toBeLessThan(0.05);
      expect(Math.abs(z - flat.pieces[id].z), `${id} z`).toBeLessThan(0.05);
    });
    // Board.vue's own perspective is given back
    await choose(page, "2.5d");
    expect((await drawn(page)).perspective).not.toBe("none");
  });
}

test("between 2D and 3D, the scene takes over and hands back lying flat", async ({
  page,
}) => {
  test.setTimeout(240000);
  test.skip(!(await hasWebGL(page)), "no WebGL");
  await setUI(page, "board3DQuality", "low");
  await setUI(page, "board3DTurntable", [40, 45]);
  const settled = () =>
    page.waitForFunction(
      () => {
        const { Board, BoardScene } = window.__vm;
        return !Board.sceneFlat && !BoardScene.viewEasing();
      },
      null,
      { timeout: 60000 }
    );
  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 90000 });
  await find(page, "Board");
  await find(page, "BoardScene");
  await settled();
  await noteViews(page);

  // How flat it lies in the last frame of it on the screen: as each frame
  // begins, what the last one left there
  await page.evaluate(() => {
    const { BoardScene } = window.__vm;
    const note = () => {
      if (!BoardScene.showing) return;
      window.__onScreen = BoardScene.shown.flat;
      requestAnimationFrame(note);
    };
    requestAnimationFrame(note);
  });
  await choose(page, "2d");
  await expect(showing(page)).toHaveCount(0, { timeout: 60000 });
  expect(await page.evaluate(() => window.__onScreen)).toBe(1);
  const out = await page.evaluate(() => window.__views.splice(0));
  expect(out[out.length - 1]).toEqual([0, 0]);

  await choose(page, "3d");
  await expect(showing(page)).toHaveCount(1, { timeout: 60000 });
  await settled();
  const into = await page.evaluate(() => window.__views.splice(0));
  expect(into[0]).toEqual([0, 0]);
  expect(into[into.length - 1]).toEqual([40, 45]);

  // Chosen again before it lies flat, 3D is never left
  const left = await page.evaluate(async () => {
    const { Board } = window.__vm;
    const registry = window.app.$settingsRegistry;
    const set = (view) =>
      registry.setValue(
        window.app.$store.dispatch,
        registry.byId("ui:board3D"),
        view
      );
    await set("2d");
    await Board.$nextTick();
    const during = [Board.sceneLeaving, Board.sceneShowing];
    await set("3d");
    await Board.$nextTick();
    return [...during, Board.sceneLeaving, Board.sceneShowing];
  });
  expect(left).toEqual([true, true, false, true]);
  await settled();
  expect(
    await page.evaluate(() => [...window.__vm.BoardScene.shown.turntable])
  ).toEqual([40, 45]);
});
